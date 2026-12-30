/**
 * 掌纹追踪。跑在 Worker 里，约半秒，不能卡住界面。做法见 modules/shouxiang/trace.ts。
 */

import { inkOf, tracePalm, type TracedExtra, type TracedLine } from '@/modules/shouxiang/trace'

export interface PalmLineRequest {
  id: number
  /** 已经摆正到标准画布的掌图 */
  image: ImageData
}

export interface PalmLineResponse {
  id: number
  ok: true
  lines: TracedLine[]
  extras: TracedExtra[]
  ink: Uint8Array
  ms: number
}

export interface PalmLineError {
  id: number
  ok: false
  error: string
}

self.onmessage = (e: MessageEvent<PalmLineRequest>) => {
  const { id, image } = e.data
  const t0 = performance.now()
  const post = (m: PalmLineResponse | PalmLineError) => (self as unknown as Worker).postMessage(m)
  try {
    const { lines, extras, response } = tracePalm(image)
    post({ id, ok: true, lines, extras, ink: inkOf(response), ms: Math.round(performance.now() - t0) })
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : '掌纹追踪失败' })
  }
}
