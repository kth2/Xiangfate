/** 掌纹线程用不了时，也必须给出结果，不能干等 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/modules/shouxiang/trace', () => ({ tracePalm: vi.fn(() => ({ lines: [{ name: '生命线' }], extras: [], response: [] })), inkOf: () => new Uint8Array() }))

const image = {} as ImageData
let made = 0
let behave: (w: FakeWorker, id: number) => void

class FakeWorker {
  onmessage?: (e: unknown) => void
  onerror?: () => void
  terminate = vi.fn()
  constructor() {
    made++
  }
  postMessage(m: { id: number }) {
    behave(this, m.id)
  }
}

beforeEach(() => {
  made = 0
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('Worker', FakeWorker)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('线程加载失败：改在页面上算；下一次会重新起线程', async () => {
  const { extractPalmLines } = await import('../palmline.client')
  behave = (w) => queueMicrotask(() => w.onerror?.())
  expect((await extractPalmLines(image)).lines).toHaveLength(1)
  behave = (w, id) => queueMicrotask(() => w.onmessage?.({ data: { id, ok: true, lines: [], ms: 5 } }))
  expect(await extractPalmLines(image)).toMatchObject({ lines: [], ms: 5 })
  expect(made).toBe(2)
})

it('线程没有回应：到时限就改在页面上算', async () => {
  const { extractPalmLines } = await import('../palmline.client')
  behave = () => {}
  const r = extractPalmLines(image)
  await vi.advanceTimersByTimeAsync(13000)
  expect((await r).lines).toHaveLength(1)
})
