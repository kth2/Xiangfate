/** 核对步骤的数据：机器先描，人看一眼，不准就拖 */

import type { P2 } from '@/core/geom'
import { CANVAS } from './landmarks'
import { measureLine, type PalmLines } from './palmlines'
import { smooth, TEMPLATE, type MainLine, type TracedLine } from './trace'
import { T } from './thresholds'

export interface ReviewLine {
  points: P2[]
  clarity: number
  moved: boolean
  /** 用户说看不清 / 没有这条 */
  off: boolean
}

export interface PalmReview {
  side: 'left' | 'right'
  lines: Record<MainLine, ReviewLine>
  /** 下面三样照片难判，人一眼就知道，所以由人来点 */
  simian: boolean
  fate: boolean
  apart: boolean
}

export function proposePalmReview(lines: TracedLine[], side: 'left' | 'right'): PalmReview {
  const one = (name: MainLine): ReviewLine => {
    const l = lines.find((x) => x.name === name)
    return l
      ? { points: l.points, clarity: l.clarity, moved: false, off: false }
      : { points: smooth(TEMPLATE[name].map((p) => ({ x: p.x * CANVAS.W, y: p.y * CANVAS.H }))), clarity: 0, moved: false, off: false }
  }
  return {
    side,
    lines: { 生命线: one('生命线'), 智慧线: one('智慧线'), 感情线: one('感情线') },
    simian: false,
    fate: false,
    apart: false,
  }
}

/** 抓着线上的一点拖：附近跟着走，远处不动 */
export function dragLine(points: P2[], index: number, to: P2): P2[] {
  const dx = to.x - points[index].x
  const dy = to.y - points[index].y
  const reach = points.length * 0.16
  return points.map((p, i) => {
    const w = Math.exp(-(((i - index) / reach) ** 2))
    return {
      x: Math.min(CANVAS.W, Math.max(0, p.x + dx * w)),
      y: Math.min(CANVAS.H, Math.max(0, p.y + dy * w)),
    }
  })
}

/** 这次实际采信的线：看不清又没人动过的，不要 */
export function acceptedLines(r: PalmReview): PalmLines {
  const out: PalmLines = new Map()
  for (const [name, l] of Object.entries(r.lines) as [MainLine, ReviewLine][]) {
    if (l.off || (!l.moved && l.clarity < T.clarity)) continue
    // 断掌只有一条横线，智慧线与感情线无从分开量
    if (r.simian && name !== '生命线') continue
    out.set(name, measureLine(name, l.points, l.moved ? 1 : l.clarity, l.moved))
  }
  return out
}
