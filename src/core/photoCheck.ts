/**
 * 拍完当场告诉用户这张行不行。
 *
 * 质量判断本来就有（core/quality），但以前只在出完报告之后写进信封，
 * 界面从不显示 —— 用户看到的是「478 个关键点、偏转 3°」，
 * 却不知道自己在笑、光太暗、该重拍。这里把同一套判断提前到能补救的时候。
 */

import { assessQuality, type QualityInput } from './quality'
import type { ShotKind } from './types'

export interface PhotoCheck {
  level: 'good' | 'fair' | 'poor'
  title: string
  issues: string[]
}

export interface PhotoCheckInput {
  kind: ShotKind
  img: ImageData
  landmarks: { x: number; y: number; visibility?: number }[]
  pose?: QualityInput['pose'] | null
  blendshapes?: QualityInput['blendshapes']
}

/** Pose 的左右踝 */
const ANKLES = [27, 28]
const VISIBLE = 0.5

export function checkPhoto({ kind, img, landmarks, pose, blendshapes }: PhotoCheckInput): PhotoCheck {
  const xs = landmarks.map((p) => p.x)
  const ys = landmarks.map((p) => p.y)
  const w = (Math.max(...xs) - Math.min(...xs)) * img.width
  const h = (Math.max(...ys) - Math.min(...ys)) * img.height
  const front = kind === 'front'
  // 侧脸与站姿本来就窄，拿宽度去卡「主体太小」会冤枉人
  const narrow = kind === 'profile' || kind === 'full_body' || kind === 'half_body'

  const { quality, qualityFactor } = assessQuality({
    img,
    subjectWidthPx: narrow ? Math.max(w, h) : w,
    // 侧面照本来就该偏转，姿态与表情只对正面照有意义
    ...(front && pose ? { pose } : {}),
    ...(front && blendshapes ? { blendshapes } : {}),
  })

  const issues = [...quality.issues]
  let feetMissing = false
  if (kind === 'full_body') {
    feetMissing = ANKLES.every((i) => {
      const p = landmarks[i]
      return !p || p.y > 1 || (p.visibility ?? 1) < VISIBLE
    })
    if (feetMissing) issues.unshift('脚没有拍进画面，上下身比例会测不出来，退后一点再拍')
  }

  if (!issues.length) return { level: 'good', title: '这张可以，清楚端正', issues }
  if (feetMissing || qualityFactor < 0.7) return { level: 'poor', title: '建议重拍，会准很多', issues }
  return { level: 'fair', title: '能用，但有几处会影响准头', issues }
}
