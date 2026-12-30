/**
 * 手相全链路：摆正手掌 → 追踪三条主线（Worker）→ 用户核对 → 出结果。
 */

import { round } from '@/core/band'
import { toImageData } from '@/core/image'
import { assessQuality } from '@/core/quality'
import { computeScorecard } from '@/core/scorecard'
import {
  DEFAULT_FORBID_TOPICS,
  SCHEMA_VERSION,
  type AnalysisEnvelope,
  type ShotKind,
  type Subject,
} from '@/core/types'
import type { P3 } from '@/core/geom'
import type { Matrix3 } from '@/cv/homography'
import type { DetectResult } from '@/mediapipe/detect'
import { extractPalmLines } from '@/workers/palmline.client'
import { computeHandMetrics } from './metrics'
import { normalizePalm } from './normalize'
import { palmTraits } from './palmlines'
import { acceptedLines, proposePalmReview, saidExtras, type PalmReview } from './review'
import { applyHandRules, type HandSaid } from './rules'
import type { TracedLine } from './trace'

export interface HandShot {
  detection: DetectResult
  bitmap: ImageBitmap
  review: PalmReview
}

export interface BuildHandInput {
  shots: HandShot[]
  subject?: Subject
  dominantHand?: 'left' | 'right' | null
}

/** 摆正后的掌图与追踪结果，核对界面要用 */
export interface PalmAnalysis {
  normalized: ImageData
  traced: TracedLine[]
  /** 显影：每个像素有多像掌纹，0–255 */
  ink: Uint8Array
  /** 原图 → 标准画布。报告页要用它的逆把描线映回原照片 */
  H: Matrix3
  mirrored: boolean
  /** 照片里拇指在右边。摆正后的掌图一律拇指在左，给人看时要翻回来 */
  thumbRight: boolean
  srcWidth: number
  srcHeight: number
  ms: number
}

/** 第一步：摆正并追踪（异步，跑 Worker） */
export async function analyzePalm(
  detection: DetectResult,
  bitmap: ImageBitmap,
): Promise<{ analysis: PalmAnalysis; review: PalmReview }> {
  const src = toImageData(bitmap)
  const label = detection.handedness?.label ?? 'Right'
  const { image, H, mirrored } = normalizePalm(src, detection.landmarks as P3[], label)
  const [w, i5, i17] = [0, 5, 17].map((i) => detection.landmarks[i])
  const cross = (i5.x - w.x) * (i17.y - w.y) - (i5.y - w.y) * (i17.x - w.x)
  const { lines, extras, ink, ms } = await extractPalmLines(image)
  return {
    analysis: { normalized: image, traced: lines, ink, H, mirrored, thumbRight: cross < 0, srcWidth: src.width, srcHeight: src.height, ms },
    review: proposePalmReview(lines, label === 'Left' ? 'left' : 'right', extras),
  }
}

/**
 * 断语出自哪只手。
 *
 * 取**惯用手**（行事之手，相书所谓后天），这样报告正文讲的是「你现在的样子」。
 * 用户没答惯用手，或答的那只这次没拍到，就退回第一张 ——
 * 退回时 handContrast 会是 null，报告里如实说对照暂缺，不硬分先天后天。
 *
 * ⚠️ 这里原先写的是 `input.dominantHand ?? analyses[0].side`，
 * 而调用方传的 dominantHand 恰恰就是 `handShots[0].side` —— 于是「惯用手」
 * 永远等于第一张照片那只手。左撇子会被当成右利手处理，且毫无提示。
 * 抽成导出函数是为了让这条能被测试钉住，不必造位图。
 */
export function pickPrimaryIndex(
  analyses: { side: 'left' | 'right' }[],
  dominantHand: 'left' | 'right' | null,
): number {
  if (!dominantHand) return 0
  const i = analyses.findIndex((a) => a.side === dominantHand)
  return i >= 0 ? i : 0
}

/** 第二步：把核对过的结果拼成 envelope */
export function buildShouxiangEnvelope(input: BuildHandInput): AnalysisEnvelope {
  if (!input.shots.length) throw new Error('缺少手掌照')
  const sides = input.shots.map((s) => ({ side: s.review.side }))
  if (sides.length === 2 && sides[0].side === sides[1].side) {
    throw new Error(`两张都标成了${sides[0].side === 'left' ? '左手' : '右手'}，回上一步改一下是哪只手`)
  }
  const at = pickPrimaryIndex(sides, input.dominantHand ?? null)
  const main = input.shots[at]
  const other = input.shots.find((_, i) => i !== at) ?? null
  const lm = main.detection.landmarks as P3[]

  const xs = lm.map((p) => p.x)
  const { quality, qualityFactor } = assessQuality({
    img: toImageData(main.bitmap),
    subjectWidthPx: (Math.max(...xs) - Math.min(...xs)) * main.bitmap.width,
    occlusion: [],
  })
  const m = computeHandMetrics(lm, main.bitmap.width, main.bitmap.height)
  const lines = acceptedLines(main.review)
  const handsCaptured = sides.map((s) => s.side)

  const { features, unavailable, derived } = applyHandRules({
    m,
    lines,
    said: saidOf(main.review),
    qualityFactor,
    detectorScore: main.detection.detectorScore,
    dominantHand: input.dominantHand ?? null,
    other: other && { lines: acceptedLines(other.review), said: saidOf(other.review) },
    // 主看的那只排第一，再加照片时要认得是哪只手
    handsCaptured: [main.review.side, ...handsCaptured.filter((s) => s !== main.review.side)],
  })

  const shots: ShotKind[] = sides.map((s) => (s.side === 'left' ? 'left_palm' : 'right_palm'))
  return {
    schemaVersion: SCHEMA_VERSION,
    analysisType: 'shouxiang',
    analysisId: crypto.randomUUID(),
    capturedAt: new Date().toISOString(),
    locale: 'zh-CN',
    ...(input.subject ? { subject: input.subject } : {}),
    capture: { shots, quality },
    features,
    derived,
    raw: {
      normalizer: { type: 'PW', valuePx: 256 },
      metrics: {
        掌宽掌长比: round(m.palmAspect, 3),
        中指掌长比: round(m.fingerPalmRatio, 3),
        掌面倾斜度: m.tilt,
        ...Object.fromEntries(Object.entries(palmTraits(lines)).map(([k, v]) => [TRAIT_NAME[k] ?? k, round(v as number, 3)])),
      },
    },
    unavailable,
    scorecard: computeScorecard(features),
    policy: { disclaimerRequired: true, forbidTopics: [...DEFAULT_FORBID_TOPICS] },
  }
}

export const saidOf = (r: PalmReview): HandSaid => ({ simian: r.simian, apart: r.apart, extras: saidExtras(r).map((e) => e.id) })

const TRAIT_NAME: Record<string, string> = {
  lifeEnd: '生命线末端',
  headDrop: '智慧线下落',
  headEnd: '智慧线末端',
  heartRise: '感情线末端高度',
  gap: '两线间距',
}
