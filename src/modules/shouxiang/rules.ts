/**
 * 手相：度量 → FeatureItem。
 *
 * 内容策略（docs/07）：生命线长短绝不与寿命关联；不谈疾病；不分男女两套话。
 *
 * 2026-12 重做。撤掉的几样与原因：
 *   · 七大掌丘 —— 原来拿明暗当饱满，换盏灯就变
 *   · 线的深浅、断续、分叉 —— 照片上主要是光线与噪点
 *
 * 主线以外的纹（extras.ts）：程序描出来给人看，有没有由人说了算。
 *   · 拇指长短、食指与无名指之比 —— 手指张开的角度一变就变
 */

import {
  applyMargin,
  computeConfidence,
  partitionByConfidence,
  round,
  toBand,
  type BandSpec,
  type DraftFeature,
} from '@/core/band'
import type {
  Band,
  Classic,
  FeatureCategory,
  HandContrast,
  HandType,
  MountBand,
  MountName,
  PalmLineName,
  ShouxiangDerived,
  UnavailableItem,
} from '@/core/types'
import type { MountKey } from './landmarks'
import { EXTRAS } from './extras'
import type { HandMetrics } from './metrics'
import { palmTraits, type PalmLines, type PalmTraits } from './palmlines'
import { T } from './thresholds'
import { MAIN_LINES } from './trace'

export interface HandSaid {
  simian: boolean
  apart: boolean
  /** 主线以外、用户说有的纹（extras.ts 的 id） */
  extras: string[]
}

export interface HandRuleInput {
  m: HandMetrics
  lines: PalmLines
  said: HandSaid
  qualityFactor: number
  detectorScore: number
  dominantHand: 'left' | 'right' | null
  /** 另一只手。只用来做先天／后天对照，断语仍只出自主看的那只 */
  other?: { lines: PalmLines; said: HandSaid } | null
  handsCaptured: ('left' | 'right')[]
}

export interface HandRuleOutput {
  features: import('@/core/types').FeatureItem[]
  unavailable: UnavailableItem[]
  derived: ShouxiangDerived
}

const ALL_LINES: PalmLineName[] = ['生命线', '智慧线', '感情线', '命运线', '太阳线', '婚姻线']

type Pick3 = [low: string, mid: string, high: string]
const pick = (band: Band, [lo, mid, hi]: Pick3) =>
  band === 'low' || band === 'very_low' ? lo : band === 'high' || band === 'very_high' ? hi : mid

/** 只分三档：手头真手太少，再细分「极长」「极短」就是编的 */
const three = (b: Band): Band => (b === 'very_low' ? 'low' : b === 'very_high' ? 'high' : b)

interface TraitRule {
  key: keyof PalmTraits
  id: string
  spec: BandSpec
  labels: Pick3
  meanings: Pick3
  evidence: (v: number) => string
  source: Classic
  /** 是哪一类，不是多少，不进星级（平直与下斜没有高下） */
  kind?: true
  /** 要哪几条线 */
  needs: PalmLineName[]
}

const pct = (v: number) => `${Math.round(v * 100)}%`

const TRAITS: TraitRule[] = [
  {
    key: 'lifeEnd', id: 'hand.line.life', spec: T.lifeEnd, needs: ['生命线'],
    labels: ['生命线短', '生命线适中', '生命线长'],
    meanings: [
      '精力来得快去得也快，经不起长期硬撑（与寿命无关）',
      '精力平稳，张弛有度',
      '底子厚，耐得住消耗，累了恢复也快（与寿命无关）',
    ],
    evidence: (v) => `从指根到腕部，生命线走到 ${pct(v)} 的位置`, source: '神相全编',
  },
  {
    key: 'headDrop', id: 'hand.line.head', spec: T.headDrop, kind: true, needs: ['智慧线'],
    labels: ['智慧线平直', '智慧线微斜', '智慧线下斜'],
    meanings: [
      '讲实际，凡事算得清，不信虚的',
      '务实与想象兼有，想得到也做得来',
      '想象力强，心思细，也容易多想、情绪上头',
    ],
    evidence: (v) => `智慧线到中指下方时，往下落了掌长的 ${pct(v)}`, source: '神相全编',
  },
  {
    key: 'headEnd', id: 'hand.line.head.length', spec: T.headEnd, needs: ['智慧线'],
    labels: ['智慧线短', '智慧线长短适中', '智慧线长'],
    meanings: ['决断快，不爱绕弯，很少回头看', '想事有度，不拖不躁', '想得周全，钻得深，拿主意就慢'],
    evidence: (v) => `智慧线末端走到掌面横向 ${pct(v)} 处`, source: '水镜神相',
  },
  {
    key: 'heartRise', id: 'hand.line.heart', spec: T.heartRise, needs: ['感情线'],
    labels: ['感情线平直', '感情线适中', '感情线上扬'],
    meanings: ['感情上偏冷静，讲道理多过讲心情，不轻易开口', '收放有度，不冷不热', '热情外露，喜欢就说，付出也大方'],
    evidence: (v) => `感情线末端停在指根往下 ${pct(1 - v)} 处`, source: '神相全编',
  },
  {
    key: 'gap', id: 'hand.line.gap', spec: T.gap, needs: ['智慧线', '感情线'],
    labels: ['掌心逼仄', '掌心匀称', '掌心开阔'],
    meanings: ['拘谨，顾虑多，气量收着', '待人有分寸', '心胸开，不计较，主见也大'],
    evidence: (v) => `智慧线与感情线之间隔了掌长的 ${pct(v)}`, source: '水镜神相',
  },
]

export function applyHandRules(input: HandRuleInput): HandRuleOutput {
  const { m, lines, said, qualityFactor, detectorScore } = input
  const drafts: DraftFeature[] = []
  const unavailable: UnavailableItem[] = []
  const conf = (method: Parameters<typeof computeConfidence>[2]) => computeConfidence(qualityFactor, detectorScore, method)

  const push = (
    id: string, category: FeatureCategory, label: string, band: DraftFeature['band'], value: string | number,
    status: DraftFeature['status'], confidence: number, evidence: string, meaning: string, source: Classic | null, spec?: BandSpec,
  ) => drafts.push(applyMargin({ id, category, label, band, value, status, confidence, evidence, meaning, source }, spec))

  /* ---- 手型、小指：要掌面正对镜头 ---- */
  const type = classifyHandType(m)
  if (m.tilt <= T.tilt) {
    push(
      'hand.type', '手型', type.label, 'categorical', type.label, 'measured', conf('geometry'),
      `掌宽是掌长的 ${m.palmAspect.toFixed(2)} 倍，中指是掌长的 ${m.fingerPalmRatio.toFixed(2)} 倍`,
      type.meaning, type.source,
    )
    const b = three(toBand(m.pinkyReach, T.pinky))
    push(
      'hand.finger.little', '指形', pick(b, ['小指短', '小指适中', '小指长']), b, round(m.pinkyReach), 'measured', conf('geometry'),
      `小指尖与无名指第一节相差无名指长的 ${pct(Math.abs(m.pinkyReach))}`,
      pick(b, ['话少，吃亏在不会替自己说', '该说的说得清楚', '口才好，会谈条件，脑子转得快']), '神相全编', T.pinky,
    )
  } else {
    const d = `手掌斜了约 ${m.tilt}°，长短比例会失真。掌心正对镜头再拍就能看`
    unavailable.push(
      { id: 'hand.type', label: '手型', reason: 'low_confidence', detail: d },
      { id: 'hand.finger.little', label: '小指长短', reason: 'low_confidence', detail: d },
    )
  }

  /* ---- 三大主线 ---- */
  const traits = palmTraits(lines)
  for (const r of TRAITS) {
    const v = traits[r.key]
    if (v === undefined) continue
    const used = r.needs.map((n) => lines.get(n)!)
    const b = toBand(v, r.spec)
    const byUser = used.some((l) => l.corrected)
    // 看得越清楚越有把握；用户亲手对过的按清楚算
    const clear = Math.min(1, Math.min(...used.map((l) => l.clarity)) / 0.8)
    push(
      r.id, '掌线', pick(b, r.labels), r.kind ? 'categorical' : three(b), round(v, 3), 'measured', conf('palmline') * clear,
      r.evidence(v) + (byUser ? '（按你拖过的线量）' : ''), pick(b, r.meanings), r.source, r.spec,
    )
  }
  for (const name of MAIN_LINES) {
    if (lines.has(name) || (said.simian && name !== '生命线')) continue
    unavailable.push({
      id: lineFeatureId(name), label: name, reason: 'low_confidence',
      detail: `${name}在照片上不清楚。靠窗让光从侧面来再拍就能看`,
    })
  }

  /* ---- 人亲眼看的 ---- */
  const tell = (id: string, label: string, evidence: string, meaning: string, source: Classic | null) =>
    push(id, '掌线', label, 'categorical', label, 'self_reported', 0.8, evidence, meaning, source)
  if (said.simian) {
    tell('hand.said.simian', '断掌', '你核对时说，智慧线和感情线连成一条横线', '性烈执着，认定了就一条路走到底，成也大败也大', '神相全编')
  }
  if (said.apart && !said.simian) {
    tell('hand.said.apart', '两线分开', '你核对时说，生命线和智慧线起点不相连', '胆子大，独立早，不听劝，做了再说', '水镜神相')
  }

  for (const e of EXTRAS) {
    if (said.extras.includes(e.id)) tell(`hand.said.${e.id}`, e.label, `你核对时说，看得到${e.name}（${e.where}）`, e.meaning, e.source)
  }
  const none = EXTRAS.filter((e) => !said.extras.includes(e.id)).map((e) => e.name)
  if (none.length) {
    unavailable.push({
      id: 'hand.line.fine', label: none.join('、'), reason: 'out_of_scope',
      detail: '核对时没有点「有」，所以不讲。没有这些纹很平常，不算缺',
    })
  }

  /* ---- 照片给不了的 ---- */
  unavailable.push(
    { id: 'hand.mount', label: '掌丘厚薄', reason: 'out_of_scope', detail: '厚薄要用手摸，照片上看到的明暗多半是光线' },
    { id: 'hand.moisture', label: '干湿软硬', reason: 'out_of_scope', detail: '要用手摸，照片判断不了' },
  )
  if (input.handsCaptured.length < 2) {
    unavailable.push({ id: 'hand.comparison', label: '左右手对照', reason: 'not_captured', detail: '这次只拍了一只手' })
  }

  const { features, unavailable: low } = partitionByConfidence(drafts)

  const lineDetection = {} as ShouxiangDerived['lineDetection']
  for (const name of ALL_LINES) {
    const L = lines.get(name)
    const told = EXTRAS.some((e) => e.line === name && said.extras.includes(e.id))
    ;(lineDetection as Record<string, unknown>)[name] = {
      detected: Boolean(L) || told,
      matchScore: L ? L.clarity : 0,
      corrected: Boolean(L?.corrected) || told,
    }
  }

  return {
    features,
    unavailable: [
      ...unavailable,
      ...low.map((u) => ({ ...u, label: NEUTRAL[u.id] ?? u.label, detail: '这张照片上看不准，就不说了' })),
    ],
    derived: {
      handType: { primary: type.primary, score: m.tilt <= T.tilt ? type.score : 0, secondary: null, secondaryScore: null },
      dominantHand: input.dominantHand,
      handsCaptured: input.handsCaptured,
      lineDetection,
      handContrast: buildContrast(input),
      mountProfile: Object.fromEntries(MOUNT_KEYS.map((k) => [k, 'unavailable' as MountBand])) as Record<MountName, MountBand>,
    },
  }
}

/* ============================================================ */

/** 不带判断的名称 */
const NEUTRAL: Record<string, string> = {
  'hand.type': '手型',
  'hand.finger.little': '小指长短',
  'hand.line.life': '生命线长短',
  'hand.line.head': '智慧线走势',
  'hand.line.head.length': '智慧线长短',
  'hand.line.heart': '感情线走势',
  'hand.line.gap': '掌心宽窄',
}
export const neutralHandLabel = (id: string): string | undefined => NEUTRAL[id]

const LINE_ID: Record<PalmLineName, string> = {
  生命线: 'life', 智慧线: 'head', 感情线: 'heart', 命运线: 'fate', 太阳线: 'sun', 婚姻线: 'marriage',
}
const MOUNT_ID: Record<MountKey, string> = {
  木星丘: 'jupiter', 土星丘: 'saturn', 太阳丘: 'apollo', 水星丘: 'mercury', 金星丘: 'venus', 月丘: 'moon', 火星丘: 'mars',
}
const MOUNT_KEYS = Object.keys(MOUNT_ID) as MountKey[]

export const lineFeatureId = (name: PalmLineName): string => `hand.line.${LINE_ID[name]}`
export const mountFeatureId = (key: MountKey): string => `hand.mount.${MOUNT_ID[key]}`

/**
 * 先天／后天对照。惯用手 = 后天（行事之手），另一只 = 先天。
 * 比的是两只手各自读出来的说法，不比分数，也不评哪只更好。
 * 没答惯用手就不比：硬按左右分派会让左撇子拿到说反的报告。
 */
function buildContrast(input: HandRuleInput): HandContrast | null {
  const dominant = input.dominantHand
  if (!input.other || !dominant || input.handsCaptured.length < 2) return null
  const now = palmTraits(input.lines)
  const born = palmTraits(input.other.lines)
  const items = TRAITS.flatMap((r) => {
    const a = now[r.key]
    const b = born[r.key]
    if (a === undefined || b === undefined) return []
    const acquired = pick(toBand(a, r.spec), r.labels)
    const innate = pick(toBand(b, r.spec), r.labels)
    // 同一只手换张照片就能差出近一档，要差得比一整档还多才算真不同
    const notable = acquired !== innate && Math.abs(a - b) > r.spec.hi - r.spec.lo
    return [{ line: r.needs[0], topic: NEUTRAL[r.id], innate, acquired, notable }]
  })
  return items.length ? { dominant, innateSide: dominant === 'left' ? 'right' : 'left', items } : null
}

function classifyHandType(m: HandMetrics): { primary: HandType; label: string; meaning: string; source: Classic; score: number } {
  const palm = toBand(m.palmAspect, T.palmAspect)
  const finger = toBand(m.fingerPalmRatio, T.fingerPalm)
  const wide = pick(palm, ['窄', '中', '宽'])
  const long = pick(finger, ['短', '中', '长'])
  if (wide === '宽' && long === '短') {
    return { primary: '原始手', label: '掌厚指短', meaning: '实干，手上功夫好，不爱空谈，脾气直', source: '神相全编', score: 1 }
  }
  if (wide === '宽') {
    return { primary: '方形手', label: '方形手', meaning: '有条理，守规矩，做事按部就班，靠得住', source: '水镜神相', score: 1 }
  }
  if (wide === '窄' && long === '长') {
    return { primary: '精神手', label: '掌窄指长', meaning: '心思细，重感受，想得多做得少', source: '神相全编', score: 1 }
  }
  if (wide === '窄') {
    return { primary: '锥形手', label: '窄长手', meaning: '敏感，有审美，怕粗活也怕吵', source: '神相全编', score: 1 }
  }
  if (long === '长') {
    return { primary: '锥形手', label: '指长掌匀', meaning: '爱琢磨细节，慢工出细活', source: '神相全编', score: 0.6 }
  }
  if (long === '短') {
    return { primary: '方形手', label: '指短掌匀', meaning: '看大局，性子急，不耐烦细节', source: '水镜神相', score: 0.6 }
  }
  return { primary: '方形手', label: '手型匀称', meaning: '能文能武，适应得快', source: '水镜神相', score: 0.5 }
}
