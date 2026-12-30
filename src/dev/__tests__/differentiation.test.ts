/**
 * 差异化回归 —— 盯住「不同的人拿到的报告有多不一样」。
 *
 * 起因：多人试用后反馈「换个人测，结果差不多」。这一组测试把那句话拆成可测的量，
 * 并把当前的实测值**钉住**：数字只许往好的方向走，退步就红。
 *
 * 方法：按 33 人实测的中位数与离散度（tests/fixtures/face-population.json）
 * 合成一群「不同的人」。33 人不多，且以欧美面孔居多，只够回答「这一档能不能区分人」。
 *
 * 报告表格：`DIFF_REPORT=/tmp/x.txt npm test -- differentiation` 会把明细写出来。
 */

import { describe, expect, it } from 'vitest'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import type { P3 } from '@/core/geom'
import { round } from '@/core/band'
import { computeScorecard } from '@/core/scorecard'
import { SCHEMA_VERSION, SCORE_DIMENSIONS, type AnalysisEnvelope, type FeatureItem } from '@/core/types'
import { SYSTEM_PROMPT } from '@/prompts/system'
import { buildUserPrompt } from '@/prompts/user'
import { computeFrontalMetrics, type FaceMetrics } from '@/modules/mianxiang/metrics'
import { applyFaceRules } from '@/modules/mianxiang/rules'
import { faceLimits } from '@/modules/mianxiang/limits'
import { COURT_TYPICAL, T } from '@/modules/mianxiang/thresholds'
import { T as TH } from '@/modules/shouxiang/thresholds'
import { T as TG } from '@/modules/guxiang/thresholds'
import { T as TB } from '@/modules/tixiang/thresholds'
import { buildOutline } from '@/core/outline'
import { configurationBlock, detectConfigurations } from '@/core/configuration'
import { FACE_CONFIGURATIONS } from '@/modules/mianxiang/configurations'
import {
  auditBand,
  collectBandSpecs,
  featureConcentration,
  promptDivergence,
  outlineStats,
  scorecardStats,
  seededNormal,
  seededRandom,
  verdictStats,
} from '../differentiation'
import { IMG_H, IMG_W, projectCanonical } from '@/modules/mianxiang/__tests__/canonical'

/* ============================================================
   报告输出
   ============================================================ */

const REPORT = process.env.DIFF_REPORT
if (REPORT) writeFileSync(REPORT, '')
const say = (...a: unknown[]) => {
  if (REPORT) appendFileSync(REPORT, a.map(String).join(' ') + '\n')
}

/* ============================================================
   夹具
   ============================================================ */

const CANON = computeFrontalMetrics(projectCanonical(), IMG_W, IMG_H)

const realFixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../tests/fixtures/real-face-landmarks.json', import.meta.url)),
    'utf8',
  ),
) as { width: number; height: number; landmarks: [number, number, number][] }
const REAL = computeFrontalMetrics(
  realFixture.landmarks.map(([x, y, z]) => ({ x, y, z })) as P3[],
  realFixture.width,
  realFixture.height,
)

const POP = (
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../tests/fixtures/face-population.json', import.meta.url)),
      'utf8',
    ),
  ) as { stats: Record<string, [number, number]> }
).stats

/**
 * 合成一个「不同的人」：每个量按实测人群的中位数与离散度独立抽样。
 * 各量之间的相关性没有建模，所以它答得了「这一档分不分得开人」，答不了具体占比。
 */
function syntheticPerson(base: FaceMetrics, seed: number): FaceMetrics {
  const n = seededNormal(seededRandom(seed))
  const m = structuredClone(base)
  for (const [path, [median, sd]] of Object.entries(POP)) {
    const keys = path.split('.')
    const last = keys.pop()!
    const target = keys.reduce<Record<string, unknown>>(
      (o, k) => o[k] as Record<string, unknown>,
      m as unknown as Record<string, unknown>,
    )
    target[last] = median + n() * sd
  }
  for (const s of [m.eye.left, m.eye.right]) s.openness = Math.min(1, s.openness)

  const { upper, middle, lower } = m.threeCourts
  const sum = upper + middle + lower
  const c = { upper: upper / sum, middle: middle / sum, lower: lower / sum }
  m.threeCourts = {
    ...c,
    maxDiff: Math.max(...Object.values(c)) - Math.min(...Object.values(c)),
    dev: {
      upper: c.upper - COURT_TYPICAL.upper,
      middle: c.middle - COURT_TYPICAL.middle,
      lower: c.lower - COURT_TYPICAL.lower,
    },
    real: 1,
  }
  return m
}

function runRules(m: FaceMetrics) {
  return applyFaceRules({
    m,
    qualityFactor: 0.9,
    complexionFactor: 0.8,
    detectorScore: 0.95,
    complexion: null,
    browPixels: null,
    foreheadOccluded: false,
    moles: null,
    eyeBags: null,
    nasolabial: null,
    // 与线上一致：不管谁来，测不准的那几项都不判
    limits: faceLimits({}),
  })
}

const N = 200
const POPULATION = Array.from({ length: N }, (_, i) => runRules(syntheticPerson(CANON, 9973 + i * 7919)))
const FEATURE_SETS = POPULATION.map((r) => r.features.filter((f) => !f.id.startsWith('face3d.')))

/* ============================================================
   1. 阈值带宽：中和区相对人群离散度有多宽
   ============================================================ */

describe('阈值带宽审计', () => {
  const specs = [
    ...collectBandSpecs(T, '面相'),
    ...collectBandSpecs(TH, '手相'),
    ...collectBandSpecs(TG, '骨相'),
    ...collectBandSpecs(TB, '体相'),
  ]

  it('列出每一档在 CV=6% 人群下吃掉多少人', () => {
    const audits = specs
      .map(([name, s]) => auditBand(name, s))
      .filter((a): a is NonNullable<typeof a> => !!a)
      .sort((a, b) => b.relativeHalfWidth - a.relativeHalfWidth)

    say('===== 中和区带宽审计（半宽 ÷ 中心值）=====')
    say('阈值'.padEnd(28) + '半宽'.padStart(9) + '   CV=4%  CV=6%  CV=10% CV=15%')
    for (const a of audits) {
      say(
        a.name.padEnd(28) +
          `±${(a.relativeHalfWidth * 100).toFixed(1)}%`.padStart(9) +
          [0.04, 0.06, 0.1, 0.15]
            .map((cv) => `${(a.balancedShareAt(cv) * 100).toFixed(0)}%`.padStart(7))
            .join(''),
      )
    }

    // 半宽 > ±25% 的档，在任何可信的人群离散度下都吃掉九成以上的人 ——
    // 这些特征占着报告篇幅却不携带关于这个人的信息。
    const tooWide = audits.filter((a) => a.relativeHalfWidth > 0.25).map((a) => a.name)
    say(`\n半宽 > ±25%（几乎不可能区分人）的档：${tooWide.length} / ${audits.length}`)
    for (const t of tooWide) say('  ' + t)

    // 收窄后剩 3 个，且都不是真问题：
    // cornerLift / canthalTilt 中心在 0 附近，「半宽 ÷ 中心」对它们没有意义
    // （实测两张脸分别落 very_high / balanced，本来就能区分人）；
    // bridgeDeviation 已列入 core/evidenceOnly，不再下判断。
    // 手相的 pinky / headDrop 同理：是两个位置的差，中心近 0，
    // 真手实测人与人之差是同一只手波动的 1.3–1.6 倍。
    // 这个数只许下降。
    expect(tooWide.length).toBeLessThanOrEqual(5)
    expect(audits.length).toBeGreaterThan(35)
  })
})

/* ============================================================
   2. 特征分档集中度
   ============================================================ */

/**
 * 已知「对所有人给同一判断」的特征 —— 待校准的债，不是设计。
 *
 * 目前为空。face.symmetry 曾在这张表上：它原来只有 high / balanced 两种输出，
 * 也就是只能给「端正」加分、从不减分，在星级里带权重 2 一路往上推。
 * 现已改为 high / low 两档（见 mianxiang/rules.ts 的说明）。
 */
const KNOWN_DEGENERATE: string[] = []

describe('特征分档集中度', () => {
  const conc = featureConcentration(FEATURE_SETS)

  it('列出每条特征的集中度', () => {
    say('\n===== 特征分档集中度（合成人群 N=' + N + '）=====')
    say('覆盖率  最常见档占比  特征'.padEnd(30) + '  档数 术语数')
    for (const c of conc) {
      say(
        `${(c.coverage * 100).toFixed(0).padStart(4)}%  ${(c.topBandShare * 100).toFixed(0).padStart(9)}%  ` +
          `${c.id.padEnd(30)} ${String(c.distinctBands).padStart(4)} ${String(c.distinctLabels).padStart(5)}  ${c.topBand}/${c.label}`,
      )
    }
  })

  it('除已知待校准项外，没有哪条特征对所有人给同一个判断', () => {
    const degenerate = conc
      .filter((c) => c.coverage > 0.95 && c.distinctBands === 1 && c.topBand !== 'categorical')
      .map((c) => c.id)
    say(`\n对所有人同一判断的特征：${degenerate.join('、') || '（无）'}`)
    expect(degenerate.sort()).toEqual([...KNOWN_DEGENERATE].sort())
  })

  it('印堂宽（命宫）不再对所有人判 very_high —— 阈值中心修正的回归', () => {
    // 修正前 browGap 的中心写成 0.53，而实测值约 0.94，
    // 于是全人群 very_high、「印堂宽广」与「印堂偏窄」两条断语都永不命中。
    const ming = conc.find((c) => c.id === 'face.palace.mingGong')
    expect(ming).toBeDefined()
    expect(ming!.distinctBands).toBeGreaterThan(1)
    expect(ming!.topBandShare).toBeLessThan(0.95)
  })
})

describe('虹膜可见度（openness）的判线', () => {
  /**
   * openness = 可见虹膜高 ÷ 虹膜直径，天然不到 1。
   * 判线最初照「目宜露神」的语感定，凡是测过的人都判「眼神含蓄 / 城府较深」；
   * 之后按两张脸重设过一次；现在按 33 人的百分位定，这里守住「正中的人落在中和档」。
   */
  it('人群中位数落在中和档内', () => {
    for (const side of ['left', 'right']) {
      const [median] = POP[`eye.${side}.openness`]
      expect(median).toBeGreaterThan(T.openness.lo)
      expect(median).toBeLessThan(T.openness.hi)
    }
  })

  it('「目光藏」只有少数人命中', () => {
    const rate = verdictStats(FEATURE_SETS, 'mianxiang').hitRate.get('目光藏') ?? 0
    say(`  人群中「目光藏」命中率：${(rate * 100).toFixed(0)}%`)
    expect(rate).toBeLessThan(0.5)
  })
})

/* ============================================================
   3. 断语多样性
   ============================================================ */

describe('断语多样性', () => {
  const stats = verdictStats(FEATURE_SETS, 'mianxiang')

  it('列出命中率', () => {
    say('\n===== 断语命中率 =====')
    for (const [name, rate] of stats.hitRate) say(`${(rate * 100).toFixed(0).padStart(4)}%  ${name}`)
    say(`条数：均值 ${stats.meanCount.toFixed(1)}（${stats.minCount}–${stats.maxCount}）`)
    say(`两两 Jaccard 相似度：${(stats.meanJaccard * 100).toFixed(1)}%`)
    say(`不同的断语组合：${stats.distinctSets} 种 / ${N} 人`)
    say(`人人都有的断语（≥90%）：${stats.universal.join('、') || '（无）'}`)
  })

  it('没有人人都有的断语 —— 一条断语命中九成以上的人就等于没说', () => {
    // 修正前有两条：「梁柱端正」98%（bridgeDeviation 判线不可达）、
    // 「印堂宽广」95%（browGap 中心错了 1.8 倍）。
    expect(stats.universal).toEqual([])
  })

  it('断语组合足够多样', () => {
    expect(stats.distinctSets).toBeGreaterThan(N * 0.7)
    expect(stats.meanJaccard).toBeLessThan(0.3)
  })
})

/* ============================================================
   4. 星级多样性
   ============================================================ */

describe('星级多样性', () => {
  const cards = POPULATION.map((r) => computeScorecard(r.features))
  const stats = scorecardStats(cards)

  it('列出分布', () => {
    say('\n===== 五维星级分布 =====')
    for (const dim of SCORE_DIMENSIONS) {
      const d = stats.distribution[dim]
      say(
        `${dim}: ` +
          [1, 2, 3, 4, 5].map((s) => `${s}★=${((d.get(s) ?? 0) * 100).toFixed(0)}%`).join('  ') +
          `   最集中 ${(stats.topShare[dim] * 100).toFixed(0)}%`,
      )
    }
    say(`不同的五维组合：${stats.distinctCards} 种 / ${N} 人（上限 3125）`)
  })

  it('没有哪个维度对所有人给同一星数', () => {
    const stuck = SCORE_DIMENSIONS.filter((d) => stats.topShare[d] >= 0.99)
    say(`\n星数写死的维度：${stuck.join('、') || '（无）'}`)
    expect(stuck).toEqual([])
  })

  it('五维组合的种类数不至于寥寥可数', () => {
    // 用户眼前看到的就是这张星级卡。理论上限 5^5 = 3125。
    // 四个阶段：起初 19 种（旧映射，balanced 恒落 4.25 星）→ 阈值收窄后 34 →
    // 星级映射重写后 110 → 补齐权重表后 120。钉住现状，只许上升。
    // 改按实测人群抽样、并停判三项测不准的之后是 134。
    expect(stats.distinctCards).toBeGreaterThanOrEqual(130)
  })

  it('五档星数都有人拿到 —— 旧映射下 1 星与 2 星从无人拿到', () => {
    const seen = new Set<number>()
    for (const dim of SCORE_DIMENSIONS) {
      for (const [star, share] of stats.distribution[dim]) if (share > 0) seen.add(star)
    }
    say(`\n  人群中出现过的星数：${[...seen].sort().join('、')}`)
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('没有哪一维把过半的人压在同一星数上', () => {
    // 曾经的最集中项是「执行意志」70%，来由是权重表偏薄：
    // face.nose.bridge 转为只报数后，纯面相且无像素输入时它几乎只剩
    // face.nose.root 一条在撑。补齐权重表后该维从 10 条特征取值（7 条非像素），
    // 最集中降到 50%。覆盖审计见 core/__tests__/weights.test.ts。
    for (const dim of SCORE_DIMENSIONS) {
      expect(stats.topShare[dim], `${dim} 过于集中`).toBeLessThanOrEqual(0.55)
    }
  })
})

/* ============================================================
   5. 提纲多样性 —— 报告骨架是否随人而变
   ============================================================ */

describe('报告提纲多样性', () => {
  const outlines = FEATURE_SETS.map((f) => buildOutline(f).sections)
  const stats = outlineStats(outlines)

  it('列出分布', () => {
    say('\n===== 报告提纲 =====')
    say(`不同的段落序列：${stats.distinctOutlines} 种 / ${N} 人`)
    say(`段落集合两两 Jaccard 相似度：${(stats.meanJaccard * 100).toFixed(1)}%`)
    say('段数分布：' + [...stats.lengthHistogram].map(([k, v]) => `${k} 段 ${((v / N) * 100).toFixed(0)}%`).join('  '))
    say('各段入选率：')
    for (const [sec, rate] of stats.topicRate) say(`  ${(rate * 100).toFixed(0).padStart(4)}%  ${sec}`)
  })

  it('骨架不是所有人一样 —— 这是「读起来都一样」最直接的来由', () => {
    // 改造前骨架写死在 System Prompt 里：七段、顺序固定、每段还各有字数配额，
    // 于是 distinctOutlines 恒为 1。钉住现状，只许上升。
    expect(stats.distinctOutlines).toBeGreaterThanOrEqual(70)
    expect(stats.meanJaccard).toBeLessThan(0.85)
  })

  it('段数本身会变 —— 测到得多就多写一段，少就少写', () => {
    // 7 / 8 / 9 段约各占 2 : 4 : 4
    expect(stats.lengthHistogram.size).toBeGreaterThanOrEqual(3)
    expect(Math.max(...stats.lengthHistogram.values()) / N).toBeLessThan(0.6)
  })

  it('除核心段外，没有哪个专题段人人都有', () => {
    const core = ['特征识别', '断语', '性格特质', '状态提示', '发展建议']
    const alwaysOn = [...stats.topicRate]
      .filter(([sec, rate]) => rate >= 1 && !core.includes(sec))
      .map(([sec]) => sec)
    say(`\n  入选率 100% 的专题段：${alwaysOn.join('、') || '（无）'}`)
    expect(alwaysOn).toEqual([])
  })

  it('真人脸与规范脸拿到的骨架不同', () => {
    const a = buildOutline(runRules(REAL).features).sections
    const b = buildOutline(runRules(CANON).features).sections
    say(`\n  真人脸：${a.join(' → ')}`)
    say(`  规范脸：${b.join(' → ')}`)
    expect(a).not.toEqual(b)
  })

  it('关注方向会改变骨架 —— 它不再是 prompt 末尾的一句摆设', () => {
    const features = runRules(REAL).features
    const plain = buildOutline(features).sections
    const focused = buildOutline(features, ['想问格局与为人']).sections
    expect(focused).not.toEqual(plain)
  })
})

/* ============================================================
   6. 组合成象 —— 同一个测量值能否读出不同的象
   ============================================================ */

describe('组合成象的差异化', () => {
  const results = FEATURE_SETS.map((f) => detectConfigurations(f, FACE_CONFIGURATIONS))

  it('列出各象的命中率', () => {
    const hits = new Map<string, number>()
    for (const r of results) {
      for (const d of r.detected) hits.set(`${d.name} · ${d.configuration}`, (hits.get(`${d.name} · ${d.configuration}`) ?? 0) + 1)
    }
    say('\n===== 组合成象命中率 =====')
    for (const [k, v] of [...hits].sort((a, b) => b[1] - a[1])) {
      say(`${((v / N) * 100).toFixed(0).padStart(4)}%  ${k}`)
    }
    const counts = results.map((r) => r.detected.length)
    say(`每人成象数：均值 ${(counts.reduce((a, b) => a + b, 0) / N).toFixed(1)}（${Math.min(...counts)}–${Math.max(...counts)}）`)
    say(`不同的成象组合：${new Set(results.map((r) => r.detected.map((d) => d.configuration).sort().join('|'))).size} 种 / ${N} 人`)
  })

  it('人群里同一条组合会落到不同的分支上 —— 不是人人同一个象', () => {
    // 某条组合若在人群里只有一种分支命中，它就等于一句模板
    const bySpec = new Map<string, Set<string>>()
    for (const r of results) {
      for (const d of r.detected) {
        if (!bySpec.has(d.id)) bySpec.set(d.id, new Set())
        bySpec.get(d.id)!.add(d.configuration)
      }
    }
    const varying = [...bySpec].filter(([, set]) => set.size > 1)
    say(`\n  落到多个分支的组合：${varying.map(([id, s]) => `${id}(${s.size})`).join('、') || '（无）'}`)
    expect(varying.length).toBeGreaterThan(0)
  })

  /**
   * 与断语那条同一个道理：一条象命中九成以上的人，它就等于报告模板的一部分。
   *
   * 这条守卫是实测逼出来的 —— 初版的「五岳」与「骨肉」两条组合正是这样：
   * 判线建立在我对该度量自然取值的错误假设上，结果两张实测脸都命中同一支。
   * 两条已整体摘除（见 configurations.ts 头部的「暂不收录」），
   * 不是靠挪判线让它们看起来正常。
   *
   * ⚠️ 合成人群没有三维特征，因此这条只覆盖得到二维组合。
   * 三维组合仍需真实样本才谈得上校准。
   */
  it('没有哪一象命中九成以上的人 —— 那就成了模板', () => {
    const hits = new Map<string, number>()
    for (const r of results) for (const d of r.detected) hits.set(d.configuration, (hits.get(d.configuration) ?? 0) + 1)
    const nearUniversal = [...hits].filter(([, v]) => v / N >= 0.9).map(([k, v]) => `${k} ${((v / N) * 100).toFixed(0)}%`)
    say(`\n  命中率 ≥90% 的象：${nearUniversal.join('、') || '（无）'}`)
    expect(nearUniversal).toEqual([])
  })

  /**
   * 验收标准里最关键的一条：**同样的单项测量，因周边组合不同而读出不同的象。**
   *
   * 上面的 core/__tests__/configuration.test.ts 用构造夹具证过一次；
   * 这里在合成人群上再证一次 —— 从人群里真找出「某一项档位完全相同、
   * 而该项所属组合落在不同分支」的两个人。找不到就说明这一层没起作用。
   */
  it('人群中存在：同一项档位相同，而所属组合读出不同的象', () => {
    const spec = FACE_CONFIGURATIONS.find((c) => c.id === 'config.face.mingGongRoot')!
    const probe = 'face.palace.mingGong'

    // 按 probe 项的档位分组，看同组之内是否出现不同的象
    const groups = new Map<string, Map<string, number>>()
    FEATURE_SETS.forEach((fs, i) => {
      const p = fs.find((f) => f.id === probe)
      const d = results[i].detected.find((x) => x.id === spec.id)
      if (!p || !d) return
      if (!groups.has(p.band)) groups.set(p.band, new Map())
      const m = groups.get(p.band)!
      m.set(d.configuration, (m.get(d.configuration) ?? 0) + 1)
    })

    const split = [...groups].filter(([, m]) => m.size > 1)
    say('\n===== 同一档位读出不同象（印堂 → 印堂与山根）=====')
    for (const [band, m] of groups) {
      say(`  印堂 ${band}：` + [...m].map(([k, v]) => `${k} ${v} 人`).join('　'))
    }
    expect(
      split.length,
      '没有任何一个档位读出过不同的象 —— 组合层没有起到作用，等于又回到「一条特征一句话」',
    ).toBeGreaterThan(0)
  })

  it('组合段进 prompt 时不含任何 face3d 原始数值', () => {
    for (const r of results.slice(0, 20)) {
      expect(configurationBlock(r)).not.toContain('face3d.')
    }
  })
})

/* ============================================================
   6. prompt 差异率 —— AI 到底拿到了多少「这个人」的信息
   ============================================================ */

function envelopeOf(m: FaceMetrics): AnalysisEnvelope {
  const { features, unavailable, derived } = runRules(m)
  return {
    schemaVersion: SCHEMA_VERSION,
    analysisType: 'mianxiang',
    analysisId: 'diff-probe',
    capturedAt: '2026-01-01T00:00:00.000Z',
    locale: 'zh-CN',
    capture: {
      shots: ['front'],
      quality: { score: 0.9, resolution: 'ok', lighting: 'ok', sharpness: 'ok', occlusion: [], issues: [] },
    },
    features,
    derived,
    raw: {
      normalizer: { type: 'IOD', valuePx: round(m.iodPx, 1) },
      metrics: {
        三停: `${round(m.threeCourts.upper, 3)} / ${round(m.threeCourts.middle, 3)} / ${round(m.threeCourts.lower, 3)}`,
        五眼: round(m.fiveEye),
        眼距: round(m.innerGap),
        鼻长: round(m.nose.len),
        鼻翼宽: round(m.nose.alarWidth),
        口宽鼻翼比: round(m.mouth.widthOverAlar),
        对称度: m.symmetryScore,
        田宅: round(m.tianzhai),
      },
    },
    unavailable,
    scorecard: computeScorecard(features),
    policy: { disclaimerRequired: true, forbidTopics: [] },
  }
}

describe('prompt 差异率', () => {
  it('任意两个人，模型收到的输入有多少是不同的', () => {
    // 看二十对而不是一对：单独一对可能碰巧很像或很不像
    const pairs = Array.from({ length: 20 }, (_, i) =>
      promptDivergence(
        SYSTEM_PROMPT,
        buildUserPrompt(envelopeOf(syntheticPerson(CANON, 500 + i * 2))),
        buildUserPrompt(envelopeOf(syntheticPerson(CANON, 501 + i * 2))),
      ),
    )
    const mean = pairs.reduce((a, d) => a + d.divergenceRatio, 0) / pairs.length
    // 指令部分（写哪几段、重心落在哪）也要因人而异，而不只是数字不同
    const instructed = pairs.filter((d) =>
      d.onlyInA.concat(d.onlyInB ?? []).some((l) => l.startsWith('##') || l.startsWith('· ##')),
    ).length
    say('\n===== prompt 差异率（20 对）=====')
    say(`因人而异的部分平均 ${(mean * 100).toFixed(1)}%；指令也不同的有 ${instructed} / 20 对`)
    expect(mean).toBeGreaterThan(0.15)
    expect(instructed).toBeGreaterThanOrEqual(12)
  })

  it('真人脸与规范脸的特征标签不应大面积雷同', () => {
    const labels = (f: FeatureItem[]) =>
      new Map(f.filter((x) => !x.id.startsWith('face3d.')).map((x) => [x.id, x.label]))
    const a = labels(runRules(REAL).features)
    const b = labels(runRules(CANON).features)
    const shared = [...a].filter(([id, l]) => b.get(id) === l).length
    say(`\n两张脸共有的特征 id 中，术语相同的：${shared} / ${a.size}`)
    // 钉住现状（14/20）。校准推进后这个上限应当继续调低。
    expect(shared / a.size).toBeLessThanOrEqual(0.7)
  })
})
