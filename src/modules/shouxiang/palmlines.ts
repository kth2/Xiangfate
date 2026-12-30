/**
 * 掌线的度量：从追踪出来的（或用户拖过的）三条主线里，量出相法要看的几样。
 *
 * 只量走势与位置，不量深浅：深浅在照片上主要是光线，换盏灯就变。
 */

import type { P2 } from '@/core/geom'
import type { PalmLineName } from '@/core/types'
import { CANVAS } from './landmarks'
import type { MainLine } from './trace'

export interface LineMeasure {
  name: PalmLineName
  /** 清楚的程度 0–1。用户拖过或确认过的记 1 */
  clarity: number
  /** 长 ÷ 掌宽 */
  lengthRatio: number
  /** 画布像素坐标，起点 → 末端 */
  points: P2[]
  /** 用户动过 */
  corrected: boolean
}

export type PalmLines = Map<PalmLineName, LineMeasure>

const PALM_WIDTH_PX = CANVAS.W * 0.5

export function measureLine(name: PalmLineName, points: P2[], clarity: number, corrected: boolean): LineMeasure {
  let len = 0
  for (let i = 1; i < points.length; i++) len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  return { name, clarity: +clarity.toFixed(2), lengthRatio: +(len / PALM_WIDTH_PX).toFixed(2), points, corrected }
}

/** 线在某个横位上的高低（比例坐标） */
function yAt(pts: P2[], x: number): number {
  const X = x * CANVAS.W
  let best = pts[0]
  for (const p of pts) if (Math.abs(p.x - X) < Math.abs(best.x - X)) best = p
  return best.y / CANVAS.H
}

export interface PalmTraits {
  /** 生命线末端到了多低，0 指根 → 1 腕部 */
  lifeEnd?: number
  /** 智慧线从起处到中指下方偏右，往下落了多少 */
  headDrop?: number
  /** 智慧线末端到了哪里，0 拇指侧 → 1 小指侧 */
  headEnd?: number
  /** 感情线末端翘得多高，1 指根 → 0 腕部 */
  heartRise?: number
  /** 智慧线与感情线在中指下方的间距 */
  gap?: number
}

export function palmTraits(lines: PalmLines): PalmTraits {
  const get = (n: MainLine) => lines.get(n)?.points
  const life = get('生命线')
  const head = get('智慧线')
  const heart = get('感情线')
  const last = (p: P2[]) => p[p.length - 1]
  const t: PalmTraits = {}
  if (life) t.lifeEnd = last(life).y / CANVAS.H
  if (head) {
    t.headDrop = yAt(head, 0.58) - yAt(head, 0.3)
    t.headEnd = last(head).x / CANVAS.W
  }
  if (heart) t.heartRise = 1 - last(heart).y / CANVAS.H
  if (head && heart) t.gap = yAt(head, 0.5) - yAt(heart, 0.5)
  return t
}
