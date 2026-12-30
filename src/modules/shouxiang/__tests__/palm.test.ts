/** 手相：描线、核对、判线、直断、两手对照、几张合看 */

import { describe, expect, it } from 'vitest'
import type { P2 } from '@/core/geom'
import type { AnalysisEnvelope, ShouxiangDerived } from '@/core/types'
import { computeScorecard } from '@/core/scorecard'
import { collectVerdicts } from '@/core/verdicts'
import { plainOf, plainOfLabel } from '@/core/plain'
import { DEFAULT_FORBID_TOPICS, SCHEMA_VERSION } from '@/core/types'
import { combinePhotos, hasReading, judgementsOf, openingOf, sameHand } from '@/modules/reading'
import { CANVAS } from '../landmarks'
import { HAND_RULES, judgeHand } from '../master'
import { computeHandMetrics } from '../metrics'
import { palmTraits } from '../palmlines'
import { EXTRAS } from '../extras'
import { pickPrimaryIndex, saidOf } from '../pipeline'
import { acceptedLines, dragLine, proposePalmReview, type PalmReview } from '../review'
import { applyHandRules, type HandRuleInput } from '../rules'
import { T } from '../thresholds'
import { MAIN_LINES, smooth, TEMPLATE, tracePalm, type MainLine } from '../trace'

const { W, H } = CANVAS

function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

/** 一片皮肤色，加噪点；给了线就画上暗纹 */
function skin(lines: P2[][], noise = 5): ImageData {
  const data = new Uint8ClampedArray(W * H * 4)
  const rand = rng(7)
  const dark = new Float32Array(W * H)
  for (const l of lines)
    for (let k = 1; k < l.length; k++)
      for (let t = 0; t < 1; t += 0.05) {
        const x = l[k - 1].x + t * (l[k].x - l[k - 1].x)
        const y = l[k - 1].y + t * (l[k].y - l[k - 1].y)
        for (let dy = -6; dy <= 6; dy++)
          for (let dx = -6; dx <= 6; dx++) {
            const i = Math.round(y + dy) * W + Math.round(x + dx)
            if (i >= 0 && i < dark.length) dark[i] = Math.max(dark[i], 45 * Math.exp(-(dx * dx + dy * dy) / 8))
          }
      }
  for (let i = 0; i < W * H; i++) {
    const n = (rand() - 0.5) * 2 * noise - dark[i]
    data.set([205 + n, 160 + n, 135 + n, 255], i * 4)
  }
  return { data, width: W, height: H, colorSpace: 'srgb' } as ImageData
}

const px = (n: MainLine, dy = 0) => smooth(TEMPLATE[n].map((p) => ({ x: p.x * W, y: (p.y + dy) * H })))

describe('描线', () => {
  it('画上去的三条线，都描得准', () => {
    const real = { 生命线: px('生命线', 0.02), 智慧线: px('智慧线', 0.03), 感情线: px('感情线', -0.02) }
    const { lines } = tracePalm(skin(Object.values(real)))
    for (const l of lines) {
      const off = l.points.map((p) => Math.min(...real[l.name].map((q) => Math.hypot(p.x - q.x, p.y - q.y))))
      expect(off.reduce((a, b) => a + b, 0) / off.length, l.name).toBeLessThan(6)
      expect(l.clarity, l.name).toBeGreaterThan(T.clarity)
    }
  })

  it('生命线绕得开的手，不会在半路被截短', () => {
    // 走势来自一只真手：下半段比多数人往掌心多绕 0.12
    const wide = smooth([[0.17, 0.3], [0.35, 0.31], [0.42, 0.385], [0.5, 0.49], [0.56, 0.62], [0.585, 0.75], [0.57, 0.87]].map(([x, y]) => ({ x: x * W, y: y * H })))
    const life = tracePalm(skin([wide, px('智慧线'), px('感情线')])).lines[0]
    const end = life.points[life.points.length - 1]
    expect(end.y / H).toBeGreaterThan(0.8)
    const off = life.points.map((p) => Math.min(...wide.map((q) => Math.hypot(p.x - q.x, p.y - q.y))))
    expect(off.reduce((x, y) => x + y, 0) / off.length).toBeLessThan(6)
  })

  it('没有掌纹的皮肤，三条都不算数', () => {
    for (const noise of [3, 8, 15]) {
      const r = proposePalmReview(tracePalm(skin([], noise)).lines, 'right')
      expect([...acceptedLines(r).keys()], `噪点 ${noise}`).toEqual([])
    }
  })
})

/* ---- 造一份核对结果 ---- */

function review(patch: Partial<PalmReview> = {}, dy: Partial<Record<MainLine, number>> = {}): PalmReview {
  const lines = MAIN_LINES.map((name) => ({ name, points: px(name, dy[name] ?? 0), clarity: 0.85, coverage: 0.9 }))
  return { ...proposePalmReview(lines, 'right'), ...patch }
}

/** 其他掌纹全说有 */
function allLines(patch: Partial<PalmReview> = {}, dy: Partial<Record<MainLine, number>> = {}): PalmReview {
  const r = review(patch, dy)
  for (const e of Object.values(r.extras)) e.on = true
  return r
}

const BASE = { palmAspect: 0.63, fingerPalmRatio: 0.85, pinkyReach: -0.14, tilt: 4 }

function rules(r: PalmReview, patch: Partial<HandRuleInput> = {}) {
  return applyHandRules({
    m: BASE, lines: acceptedLines(r), said: saidOf(r), qualityFactor: 1, detectorScore: 0.98,
    dominantHand: null, handsCaptured: [r.side], ...patch,
  })
}

function env(r: PalmReview, patch: Partial<HandRuleInput> = {}, id = 0): AnalysisEnvelope {
  const out = rules(r, patch)
  return {
    schemaVersion: SCHEMA_VERSION, analysisType: 'shouxiang', analysisId: String(id), capturedAt: '', locale: 'zh-CN',
    capture: { shots: ['right_palm'], quality: { score: 0.9, issues: [] } as never },
    ...out, raw: { normalizer: { type: 'PW', valuePx: 256 }, metrics: { id } },
    scorecard: computeScorecard(out.features),
    policy: { disclaimerRequired: true, forbidTopics: [...DEFAULT_FORBID_TOPICS] },
  }
}

const labels = (e: { features: { label: string }[] }) => e.features.map((f) => f.label)

describe('核对', () => {
  it('没看清的不算；拖过就算', () => {
    const r = review()
    r.lines.智慧线.clarity = T.clarity - 0.01
    expect([...acceptedLines(r).keys()]).toEqual(['生命线', '感情线'])
    r.lines.智慧线.moved = true
    expect(acceptedLines(r).get('智慧线')).toMatchObject({ clarity: 1, corrected: true })
    r.lines.智慧线.off = true
    expect(acceptedLines(r).has('智慧线')).toBe(false)
  })

  it('拖末端只动末端', () => {
    const p = px('感情线')
    const n = p.length - 1
    const q = dragLine(p, n, { x: p[n].x, y: p[n].y - 40 })
    expect(p[n].y - q[n].y).toBeCloseTo(40)
    expect(q[0].y).toBeCloseTo(p[0].y, 1)
  })

  it('拖完说法会跟着变', () => {
    const r = review({}, { 感情线: 0.03 })
    const p = r.lines.感情线.points
    const n = p.length - 1
    expect(labels(rules(r))).not.toContain('感情线上扬')
    r.lines.感情线 = { ...r.lines.感情线, points: dragLine(p, n, { x: p[n].x, y: 0.13 * H }), moved: true }
    expect(labels(rules(r))).toContain('感情线上扬')
  })

  it('断掌：不再分开讲智慧线与感情线', () => {
    const l = labels(rules(review({ simian: true })))
    expect(l).toContain('断掌')
    expect(l.some((x) => /智慧线|感情线|掌心/.test(x))).toBe(false)
  })
})

describe('其他掌纹', () => {
  it('画上命运线，描得到，但没点「有」就不算', () => {
    const e = EXTRAS.find((x) => x.id === 'fate')!
    const fate = smooth(e.path.map((p) => ({ x: p.x * W, y: p.y * H })))
    const t = tracePalm(skin([px('生命线'), px('智慧线'), px('感情线'), fate]))
    const got = t.extras.find((x) => x.id === 'fate')!
    expect(got.clarity).toBeGreaterThan(T.extra)
    const r = proposePalmReview(t.lines, 'right', t.extras)
    expect(labels(rules(r))).not.toContain('命运线可见')
    r.extras.fate.on = true
    expect(labels(rules(r))).toContain('命运线可见')
  })

  it('没有别的纹时，一条都不说像', () => {
    const t = tracePalm(skin([px('生命线'), px('智慧线'), px('感情线')]))
    expect(t.extras.filter((e) => e.clarity >= T.extra).map((e) => e.id)).toEqual([])
  })

  it('健康线说清楚不是诊断；没点的说一声没有很平常', () => {
    const f = rules(allLines()).features.find((x) => x.id === 'hand.said.health')!
    expect(f.meaning).toMatch(/不是诊断/)
    expect(rules(review()).unavailable.find((u) => u.id === 'hand.line.fine')!.label).toContain('太阳线')
  })
})

describe('判线', () => {
  it('手掌斜着拍，不讲手型和小指，并说怎么重拍', () => {
    const out = rules(review(), { m: { ...BASE, tilt: 20 } })
    expect(out.features.some((f) => f.id === 'hand.type' || f.id === 'hand.finger.little')).toBe(false)
    expect(out.unavailable.find((u) => u.id === 'hand.type')!.detail).toMatch(/再拍就能看$/)
  })

  it('手的量法与照片转向无关', () => {
    const lm = Array.from({ length: 21 }, (_, i) => ({ x: 0.3 + (i % 5) * 0.08, y: 0.9 - Math.floor(i / 5) * 0.12 - (i % 4) * 0.05, z: 0 }))
    const a = computeHandMetrics(lm, 1000, 1000)
    const b = computeHandMetrics(lm.map((p) => ({ x: 1 - p.y, y: p.x, z: 0 })), 1000, 1000)
    expect(b.pinkyReach).toBeCloseTo(a.pinkyReach, 6)
    expect(b.palmAspect).toBeCloseTo(a.palmAspect, 6)
  })

  it('不谈掌丘，不断寿命与病名', () => {
    const all = JSON.stringify([rules(review()).features, rules(allLines({ apart: true })).features])
    expect(all).not.toMatch(/丘|长寿|短命|寿数|肝|胃|肠|心脏|癌/)
  })

  it('每个说得出的 label 都有白话', () => {
    const shapes = [0.5, 0.63, 0.8].flatMap((palmAspect) => [0.7, 0.85, 1].map((fingerPalmRatio) => ({ palmAspect, fingerPalmRatio })))
    const seen = [
      ...shapes.flatMap((s, i) => rules(review(), { m: { ...BASE, ...s, pinkyReach: [-0.4, -0.14, 0.1][i % 3] } }).features),
      ...[-0.09, -0.05, 0, 0.05, 0.09].flatMap((d) => rules(allLines({ apart: true }, { 生命线: d, 智慧线: d, 感情线: d })).features),
      ...[-0.05, 0.05].flatMap((d) => rules(review({}, { 智慧线: d, 感情线: -d })).features),
      ...rules(review({ simian: true })).features,
    ]
    for (const f of seen) {
      const v = collectVerdicts([f])[0]
      expect(v ? plainOf(v.name, v.text) : plainOfLabel(f.label), f.label).toBeTruthy()
    }
  })
})

describe('直断', () => {
  it('规则表里的每个 label 都是规则层说得出的', () => {
    const known = new Set([
      ...EXTRAS.map((e) => e.label), '断掌', '两线分开', '掌心逼仄', '掌心匀称', '掌心开阔', '生命线短', '生命线适中', '生命线长',
      '智慧线平直', '智慧线微斜', '智慧线下斜', '智慧线短', '智慧线长', '感情线上扬', '感情线适中', '感情线平直',
      '小指短', '小指适中', '小指长', '掌厚指短', '方形手', '掌窄指长', '窄长手', '指长掌匀', '指短掌匀', '手型匀称',
    ])
    for (const r of HAND_RULES) for (const w of r.when) expect(known.has(w), w).toBe(true)
  })

  it('感情只说性子，不默认人家有对象', () => {
    const say = HAND_RULES.filter((r) => r.topic === '感情').map((r) => r.say).join()
    expect(say).not.toMatch(/对方|对象|姻缘|婚|另一半|伴|过日子|日子/)
  })

  it('不断寿夭、病、克人', () => {
    const say = HAND_RULES.map((r) => r.say).join()
    expect(say.replace('这说的是精力，不是寿命', '')).not.toMatch(/寿|短命|疾|病|克夫|克妻|克父|残/)
  })

  it('读得全的手，大多数事都有话', () => {
    const e = env(review())
    expect(judgeHand(e).length).toBeGreaterThanOrEqual(5)
    expect(openingOf(e)).toMatch(/。$/)
  })
})

describe('左右手与合看', () => {
  it('答了惯用手才分先天后天', () => {
    expect(pickPrimaryIndex([{ side: 'right' }, { side: 'left' }], 'left')).toBe(1)
    const other = { lines: acceptedLines(review({}, { 感情线: -0.05 })), said: saidOf(review()) }
    const both: Partial<HandRuleInput> = { other, handsCaptured: ['right', 'left'] }
    const flat = review({}, { 感情线: 0.06 })
    expect(rules(flat, both).derived.handContrast).toBeNull()
    const c = rules(flat, { ...both, dominantHand: 'right' }).derived.handContrast!
    expect(c.innateSide).toBe('left')
    expect(c.items.find((i) => i.topic === '感情线走势')).toMatchObject({ innate: '感情线上扬', acquired: '感情线平直', notable: true })
    // 一模一样的两只手，不该硬说有差别
    const same = rules(flat, { ...both, other: { lines: acceptedLines(flat), said: saidOf(flat) }, dominantHand: 'right' })
    expect(same.derived.handContrast!.items.some((i) => i.notable)).toBe(false)
  })

  it('两张都这么说的才留，亲口说的一次就算', () => {
    const a = env(allLines(), {}, 1)
    const b = env(review({}, { 感情线: 0.06 }), {}, 2)
    const m = combinePhotos([a, b])
    expect(m.capture.photos).toBe(2)
    expect(labels(m)).toContain('命运线可见')
    expect(m.features.some((f) => f.id === 'hand.line.heart')).toBe(false)
    expect(m.unavailable.find((u) => u.id === 'hand.line.heart')!.label).toBe('感情线走势')
    expect(m.features.some((f) => f.id === 'hand.line.life')).toBe(true)
    expect(judgementsOf(m).length).toBeGreaterThan(0)
  })

  it('合看撤下的项，左右手对照里也撤下', () => {
    const other = { lines: acceptedLines(review({}, { 感情线: -0.06 })), said: saidOf(review()) }
    const a = env(review({}, { 感情线: 0.06 }), { other, dominantHand: 'right', handsCaptured: ['right', 'left'] }, 1)
    const topics = (e: AnalysisEnvelope) => (e.derived as ShouxiangDerived).handContrast!.items.map((i) => i.topic)
    expect(topics(a)).toContain('感情线走势')
    const m = combinePhotos([a, env(review(), {}, 2)])
    expect(topics(m)).not.toContain('感情线走势')
    expect(topics(m)).toContain('生命线长短')
  })

  it('左右手不能混着合看', () => {
    expect(sameHand(env(review()), env(review({ side: 'left' })))).toBe(false)
  })

  it('旧管线的记录不拿来断事', () => {
    const old = env(review())
    ;(old.derived as unknown as { mountProfile: Record<string, string> }).mountProfile.金星丘 = 'high'
    expect(hasReading(old)).toBe(false)
    expect(judgementsOf(old)).toEqual([])
  })

  it('线的度量落在合理范围', () => {
    const t = palmTraits(acceptedLines(review()))
    for (const v of Object.values(t)) expect(v).toBeGreaterThan(0)
  })
})
