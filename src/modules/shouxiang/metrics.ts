/**
 * 手型 / 指形度量，来自 21 个关节点。
 *
 * 拇指长短、食指与无名指之比**不量**：同一只手张开与并拢，
 * 拇指比例从 0.55 变到 0.68，比人与人之间的差还大。
 */

import { dist, type P2, type P3 } from '@/core/geom'
import { FINGERS, HAND } from './landmarks'

export interface HandMetrics {
  /** 掌宽 ÷ 掌长，越大越方阔 */
  palmAspect: number
  /** 中指长 ÷ 掌长 */
  fingerPalmRatio: number
  /** 小指尖比无名指第一节高出多少 ÷ 无名指长。沿手的方向量，照片横着竖着都一样 */
  pinkyReach: number
  /** 掌面法线与镜头方向的夹角（度） */
  tilt: number
}

export function computeHandMetrics(landmarks: P3[], imgW: number, imgH: number): HandMetrics {
  const aspect = imgW / imgH
  const Q = (i: number): P2 => ({ x: landmarks[i].x * aspect, y: landmarks[i].y })
  const seg = (idx: readonly number[]) => {
    let L = 0
    for (let i = 1; i < idx.length; i++) L += dist(Q(idx[i - 1]), Q(idx[i]))
    return L
  }
  const wrist = Q(HAND.wrist)
  const mid = Q(HAND.middleMcp)
  const palmLen = dist(wrist, mid) || 1e-9
  const up = { x: (mid.x - wrist.x) / palmLen, y: (mid.y - wrist.y) / palmLen }
  const tip = Q(HAND.pinkyTip)
  const dip = Q(HAND.ringDip)

  const V = (i: number) => {
    const a = landmarks[i]
    const b = landmarks[HAND.wrist]
    return [(a.x - b.x) * aspect, a.y - b.y, ((a.z ?? 0) - (b.z ?? 0)) * aspect]
  }
  const [a, b] = [V(HAND.indexMcp), V(HAND.pinkyMcp)]
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const tilt = (Math.acos(Math.min(1, Math.abs(n[2]) / (Math.hypot(...n) || 1))) * 180) / Math.PI

  return {
    palmAspect: dist(Q(HAND.indexMcp), Q(HAND.pinkyMcp)) / palmLen,
    fingerPalmRatio: seg(FINGERS.middle) / palmLen,
    pinkyReach: ((tip.x - dip.x) * up.x + (tip.y - dip.y) * up.y) / (seg(FINGERS.ring) || 1e-9),
    tilt: Math.round(tilt),
  }
}
