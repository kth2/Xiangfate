/** 按相术挑对应的断法与合看方式。报告页与 prompt 都从这里取 */

import { mergeEnvelopes } from '@/core/consensus'
import type { Judgement } from '@/core/judge'
import type { AnalysisEnvelope, ShouxiangDerived } from '@/core/types'
import { neutralLabel } from './mianxiang/limits'
import { judge, masterBlock, opening } from './mianxiang/master'
import { handBlock, judgeHand, openHand } from './shouxiang/master'
import { neutralHandLabel } from './shouxiang/rules'

/**
 * 2026-12 之前的手相记录是旧管线读的（掌纹多半认错），不拿来断事，也不与新照片合看。
 * 新管线不判掌丘，七个丘一律 unavailable，据此认出来。
 */
const tracedPalm = (env: AnalysisEnvelope) =>
  env.analysisType === 'shouxiang' &&
  Object.values((env.derived as ShouxiangDerived).mountProfile).every((b) => b === 'unavailable')

/** 有直断、能再加照片的 */
export const hasReading = (env: AnalysisEnvelope) => env.analysisType === 'mianxiang' || tracedPalm(env)

export const judgementsOf = (env: AnalysisEnvelope): Judgement[] =>
  env.analysisType === 'mianxiang' ? judge(env) : tracedPalm(env) ? judgeHand(env) : []

export const openingOf = (env: AnalysisEnvelope): string =>
  env.analysisType === 'mianxiang' ? opening(env) : tracedPalm(env) ? openHand(env) : ''

export const readingBlock = (env: AnalysisEnvelope): string =>
  env.analysisType === 'mianxiang' ? masterBlock(env) : tracedPalm(env) ? handBlock(env) : ''

/** 合看的几张手掌照必须是同一只手 */
export function sameHand(a: AnalysisEnvelope, b: AnalysisEnvelope): boolean {
  if (a.analysisType !== 'shouxiang') return true
  return (a.derived as ShouxiangDerived).handsCaptured[0] === (b.derived as ShouxiangDerived).handsCaptured[0]
}

export function combinePhotos(photos: AnalysisEnvelope[]): AnalysisEnvelope {
  const first = photos[0]
  if (first.analysisType !== 'shouxiang') return mergeEnvelopes(photos, neutralLabel)
  const merged = mergeEnvelopes(photos, neutralHandLabel)
  // 第一次就拍了两只手的，后加的那张只有一只手，不能因此说「没有对照」
  const d = first.derived as ShouxiangDerived
  if (d.handsCaptured.length < 2) return merged
  // 合看之后已经不作数的项，两手对照里也不能再说
  const kept = new Set(merged.features.map((f) => neutralHandLabel(f.id)))
  const items = d.handContrast?.items.filter((i) => kept.has(i.topic)) ?? []
  return {
    ...merged,
    derived: { ...d, handContrast: d.handContrast && { ...d.handContrast, items } },
    unavailable: merged.unavailable.filter((u) => u.id !== 'hand.comparison'),
  }
}
