/**
 * 掌纹 Worker 的主线程封装。单例 Worker + 请求 id 配对。
 *
 * Worker 用不了时（应用刚更新、旧页面要的文件已经不在；或手机把线程杀了），
 * 就在主线程上算：界面会顿一两秒，但一定有结果。
 * 出过的错：Worker 加载失败后还留着那个死的，之后每次都干等到超时。
 */

import { inkOf, tracePalm, type TracedExtra, type TracedLine } from '@/modules/shouxiang/trace'
import type { PalmLineError, PalmLineResponse } from './palmline.worker'

interface Traced {
  lines: TracedLine[]
  extras: TracedExtra[]
  /** 显影：每个像素有多像掌纹，0–255 */
  ink: Uint8Array
  ms: number
}

/** 正常一两秒内就好；到这个时候还没回，多半是回不来了 */
const TIMEOUT_MS = 12000

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (r: Traced) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./palmline.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<PalmLineResponse | PalmLineError>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = () => drop('掌纹线程出错')
  }
  return worker
}

/** 坏掉的 Worker 不能留着，下次重新起一个 */
function drop(reason: string): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error(reason))
  pending.clear()
}

function inWorker(image: ImageData): Promise<Traced> {
  return new Promise((resolve, reject) => {
    const w = getWorker()
    const id = nextId++
    const timer = setTimeout(() => drop('掌纹线程没有回应'), TIMEOUT_MS)
    pending.set(id, {
      resolve: (r) => {
        clearTimeout(timer)
        resolve(r)
      },
      reject: (e) => {
        clearTimeout(timer)
        reject(e)
      },
    })
    w.postMessage({ id, image })
  })
}

export async function extractPalmLines(image: ImageData): Promise<Traced> {
  try {
    return await inWorker(image)
  } catch {
    const t0 = performance.now()
    const t = tracePalm(image)
    return { lines: t.lines, extras: t.extras, ink: inkOf(t.response), ms: Math.round(performance.now() - t0) }
  }
}
