/**
 * 拍完当场告诉用户这张行不行。
 *
 * 质量判断本来就有（core/quality），但以前只在出完报告之后写进信封，
 * 界面从不显示 —— 用户看到的是「478 个关键点、偏转 3°」，
 * 却不知道自己在笑、光太暗、该重拍。这里把同一套判断提前到能补救的时候。
 */

import { isCutOff } from './faceCrop'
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
  /** 原图里脸没拍全。图被摆正、补边之后从坐标上看不出来，由找脸那一步告知 */
  cutOff?: boolean
}

/** Pose 的左右踝 */
const ANKLES = [27, 28]
const VISIBLE = 0.5

/** 脸宽低于此数，放大也没有细节可看 */
const TINY_FACE_PX = 140

/** 脸黑到看不清时说明原因。门槛压得很低，免得把肤色深误判成光线差 */
function faceLight(img: ImageData, lm: { x: number; y: number }[]): string | null {
  const xs = lm.map((p) => p.x * img.width)
  const ys = lm.map((p) => p.y * img.height)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  let face = 0
  let nf = 0
  let rest = 0
  let nr = 0
  const step = Math.max(2, Math.round(img.width / 200))
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const i = (y * img.width + x) * 4
      const v = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
      if (x > x0 && x < x1 && y > y0 && y < y1) {
        face += v
        nf++
      } else {
        rest += v
        nr++
      }
    }
  }
  if (!nf) return null
  const f = face / nf
  if (nr > 0 && f < 45 && rest / nr - f > 80) return '背光，脸是黑的，转个身让光照在脸上'
  return f < 25 ? '太暗了，脸看不清，换个亮一点的地方' : null
}

export function checkPhoto({ kind, img, landmarks, pose, blendshapes, cutOff }: PhotoCheckInput): PhotoCheck {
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
    ...(front ? { subjectBox: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } } : {}),
    // 侧面照本来就该偏转，姿态与表情只对正面照有意义
    ...(front && pose ? { pose } : {}),
    ...(front && blendshapes ? { blendshapes } : {}),
  })

  const issues = [...quality.issues]
  let faceUnusable = false
  if (front) {
    if (cutOff || isCutOff(landmarks)) {
      faceUnusable = true
      issues.unshift('脸没有拍全，退后一点，让额头和下巴都进来')
    } else if (w < TINY_FACE_PX) {
      faceUnusable = true
      // 质量门控那句「主体偏小」说的是同一件事，不重复
      const dup = issues.findIndex((i) => i.startsWith('主体在画面中偏小'))
      if (dup >= 0) issues.splice(dup, 1)
      issues.unshift('脸离得太远，细节看不清，靠近到一臂左右再拍')
    }
    const light = faceLight(img, landmarks)
    if (light) {
      faceUnusable = true
      issues.unshift(light)
    }
  }
  let feetMissing = false
  if (kind === 'full_body') {
    feetMissing = ANKLES.every((i) => {
      const p = landmarks[i]
      return !p || p.y > 1 || (p.visibility ?? 1) < VISIBLE
    })
    if (feetMissing) issues.unshift('脚没有拍进画面，上下身比例会测不出来，退后一点再拍')
  }

  if (!issues.length) return { level: 'good', title: '这张可以，清楚端正', issues }
  if (feetMissing || faceUnusable || qualityFactor < 0.7) return { level: 'poor', title: '建议重拍，会准很多', issues }
  return { level: 'fair', title: '能用，但有几处会影响准头', issues }
}
