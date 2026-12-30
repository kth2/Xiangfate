/**
 * 几张合看：同一个人的几张照片，只留说法一致的结论。
 *
 * 为什么值得做 —— 122 张公开人脸里，同一个人两张照片逐项结论相同的只有 49%，
 * 随便两个人也有 38%。改成「两张都这么说才算」之后，是 80% 对 43%：
 * 剩下的结论少了一半多，但换一批照片大多还在。
 *
 * ⚠️ 纯函数。只吃算好的 envelope（数字与文字），不碰照片。
 */

import { computeScorecard } from './scorecard'
import { round } from './band'
import type { AnalysisEnvelope, FeatureItem, MianxiangDerived, UnavailableItem } from './types'

export const MAX_PHOTOS = 5

/** 三停、痣这类一项拆成几条的，按前缀归成一项看「这张照片判没判」 */
function topicOf(id: string): string {
  if (id.startsWith('face.threeCourts')) return 'face.threeCourts'
  if (id.startsWith('face.mole')) return 'face.mole'
  return id
}

const TOPIC_LABEL: Record<string, string> = { 'face.threeCourts': '三停' }

/** 判过的照片里，超过一半、且至少两张说法相同 */
const needed = (judged: number) => Math.max(2, Math.floor(judged / 2) + 1)

/** 同一张照片加两遍，什么都没核对到，却会显得「两张一致」 */
export function isSamePhoto(a: AnalysisEnvelope, b: AnalysisEnvelope): boolean {
  return Boolean(a.raw?.metrics) && JSON.stringify(a.raw?.metrics) === JSON.stringify(b.raw?.metrics)
}

export function mergeEnvelopes(photos: AnalysisEnvelope[], neutral: (id: string) => string | undefined): AnalysisEnvelope {
  const first = photos[0]
  if (photos.length < 2) return first

  /* ---- 逐条计票 ---- */
  const votes = new Map<string, FeatureItem[]>()
  const judged = new Map<string, number>()
  for (const p of photos) {
    for (const t of new Set(p.features.map((f) => topicOf(f.id)))) judged.set(t, (judged.get(t) ?? 0) + 1)
    for (const f of p.features) {
      const k = `${f.id}|${f.label}`
      votes.set(k, [...(votes.get(k) ?? []), f])
    }
  }

  const features: FeatureItem[] = []
  for (const same of votes.values()) {
    const f = same[0]
    const topic = topicOf(f.id)
    const n = judged.get(topic)!
    // 痣是用户亲手点的，点过就算；没点不等于没有
    const isMole = (topic === 'face.mole' && f.id !== 'face.mole.none') || f.id.startsWith('hand.said.')
    const ok = isMole ? true : f.id === 'face.mole.none' ? same.length === n : same.length >= needed(n)
    if (!ok) continue
    // 数值与依据取把握最大的那张；把握取平均，不因为多拍就吹高
    const best = same.reduce((a, b) => (b.confidence > a.confidence ? b : a))
    features.push({ ...best, confidence: round(same.reduce((s, x) => s + x.confidence, 0) / same.length) })
  }

  /* ---- 没留下的，说清楚为什么 ---- */
  const kept = new Set(features.map((f) => topicOf(f.id)))
  const unavailable = new Map<string, UnavailableItem>()
  for (const p of photos) {
    for (const u of p.unavailable) {
      const t = topicOf(u.id)
      if (kept.has(t) || t === 'face.mole') continue
      // 有「怎么重拍就能看」的优先留，对用户最有用
      const prev = unavailable.get(t)
      if (!prev || (!prev.detail.endsWith('就能看') && u.detail.endsWith('就能看'))) unavailable.set(t, u)
    }
  }
  for (const [t, n] of judged) {
    if (kept.has(t) || t === 'face.mole' || t.startsWith('face3d.') || t.startsWith('hand.said.')) continue
    const label = TOPIC_LABEL[t] ?? neutral(t) ?? t
    if (n >= 2) {
      unavailable.set(t, { id: t, label, reason: 'low_confidence', detail: '几张照片说法不一样，这一项就不说了' })
    } else if (!unavailable.get(t)?.detail.endsWith('就能看')) {
      unavailable.set(t, { id: t, label, reason: 'low_confidence', detail: '只有一张照片看得清，再加一张才能确定' })
    }
  }

  /* ---- 合看之象同样要过半 ---- */
  const seen = photos.flatMap((p) => p.configurations?.detected ?? [])
  const has = (id: string) => features.some((f) => f.id === id)
  const detected = [...new Map(seen.map((c) => [`${c.id}|${c.configuration}`, c])).values()].filter((c) => {
    const said = seen.filter((x) => x.id === c.id)
    const same = said.filter((x) => x.configuration === c.configuration).length
    // 二维依据没留下来的象，不能单独留
    return same >= needed(said.length) && c.chain.every((l) => l.featureId.startsWith('face3d.') || has(l.featureId))
  })
  const names = new Set(detected.map((c) => c.configuration))
  const contradictions = photos
    .flatMap((p) => p.configurations?.contradictions ?? [])
    .filter((c, i, all) => c.between.every((b) => names.has(b)) && all.findIndex((x) => x.between.join() === c.between.join()) === i)

  /* ---- 标题用的几样，跟着留下来的那条走 ---- */
  const from = (id: string) => {
    const f = features.find((x) => x.id === id)
    return photos.find((p) => p.features.some((x) => x.id === id && x.label === f?.label)) ?? first
  }
  const d = (p: AnalysisEnvelope) => p.derived as MianxiangDerived
  // 说法不过半就落回 balanced；标题只在「三停平均」那条真的留下时才写匀称（digest.ts）
  const dominance = photos.map((p) => d(p).courtDominance)
  const court = dominance.find((c) => dominance.filter((x) => x === c).length >= needed(photos.length))
  const derived: AnalysisEnvelope['derived'] = first.analysisType !== 'mianxiang' ? first.derived : {
    ...d(first),
    fiveElements: d(from('face.fiveElements')).fiveElements,
    faceShape: d(from('face.shape')).faceShape,
    courtDominance: court ?? 'balanced',
  }

  const best = photos.reduce((a, b) => (b.capture.quality.score > a.capture.quality.score ? b : a))
  return {
    ...first,
    // 单张的原始数值不代表合看的结果，也不能让 AI 引用已经撤下的项
    raw: undefined,
    capture: {
      ...first.capture,
      photos: photos.length,
      quality: {
        ...best.capture.quality,
        // 每张都有的毛病才算毛病
        issues: best.capture.quality.issues.filter((i) => photos.every((p) => p.capture.quality.issues.includes(i))),
      },
    },
    features,
    derived,
    unavailable: [...unavailable.values()],
    scorecard: computeScorecard(features),
    ...(first.configurations && {
      configurations: { ...first.configurations, detected, contradictions },
    }),
  }
}
