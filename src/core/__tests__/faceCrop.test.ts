import { describe, expect, it } from 'vitest'
import fixture from '../../../tests/fixtures/real-face-landmarks.json'
import { eulerFromMatrix } from '@/mediapipe/detect'
import { faceRoll, faceTiles, isCutOff, pickMainFace, planFaceCrop, type Pt } from '../faceCrop'
import { liveHint } from '../liveGuide'
import { checkPhoto } from '../photoCheck'

const W = 1080
const H = 1440
const base = (fixture.landmarks as number[][]).map(([x, y]) => ({
  x: x * fixture.width,
  y: y * fixture.height,
}))
const cx = (Math.min(...base.map((p) => p.x)) + Math.max(...base.map((p) => p.x))) / 2
const cy = (Math.min(...base.map((p) => p.y)) + Math.max(...base.map((p) => p.y))) / 2
const bw = Math.max(...base.map((p) => p.x)) - Math.min(...base.map((p) => p.x))

/** 把真实人脸放到画面里：宽占 fw，转 deg 度，中心在 (x, y) */
function face(fw: number, deg = 0, x = 0.5, y = 0.5): Pt[] {
  const s = (fw * W) / bw
  const r = (deg * Math.PI) / 180
  return base.map((p) => {
    const dx = (p.x - cx) * s
    const dy = (p.y - cy) * s
    return {
      x: (x * W + dx * Math.cos(r) - dy * Math.sin(r)) / W,
      y: (y * H + dx * Math.sin(r) + dy * Math.cos(r)) / H,
    }
  })
}
const px = (lm: Pt[]) => lm.map((p) => ({ x: p.x * W, y: p.y * H }))

describe('摆正与放大', () => {
  it('正常自拍原样放行，不无谓重采样', () => {
    expect(planFaceCrop(face(0.45), W, H)).toBeNull()
  })

  it.each([90, -90, 180, 30, -45])('转了 %i° 的脸，套上变换后是正的', (deg) => {
    const lm = face(0.4, deg)
    const plan = planFaceCrop(lm, W, H)!
    expect(plan.leveled).toBe(true)
    const t = plan.warp
    const out = px(lm).map((p) => ({ x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f }))
    expect(Math.abs(faceRoll(out))).toBeLessThan(0.5)
    expect(isCutOff(out.map((p) => ({ x: p.x / t.width, y: p.y / t.height })))).toBe(false)
  })

  it('远处的小脸放大到占画面三成以上，且不裁出图外', () => {
    const lm = face(0.07, 0, 0.1, 0.1)
    const plan = planFaceCrop(lm, W, H)!
    expect(plan.zoomed).toBe(true)
    const { warp: t } = plan
    expect(-t.e / t.a).toBeGreaterThanOrEqual(-0.01)
    expect(-t.f / t.a).toBeGreaterThanOrEqual(-0.01)
    expect((0.07 * W * t.a) / t.width).toBeGreaterThan(0.3)
  })
})

describe('找小脸的滑窗', () => {
  it.each([0.5, 0.25])('边长 %f：盖满全图，且不越界', (f) => {
    const tiles = faceTiles(W, H, f)
    for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1], [W / 2, H / 2]]) {
      expect(tiles.some((t) => x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size)).toBe(true)
    }
    for (const t of tiles) {
      expect(t.x + t.size).toBeLessThanOrEqual(W)
      expect(t.y + t.size).toBeLessThanOrEqual(H)
    }
  })
})

it('多张脸时取大的，不取背景里的路人', () => {
  expect(pickMainFace([face(0.1, 0, 0.5, 0.5), face(0.4, 0, 0.6, 0.5)], W / H)).toBe(1)
})

describe('姿态角', () => {
  const rad = (20 * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  // 列主序
  it('左右转头报在 yaw', () => {
    expect(eulerFromMatrix([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])).toEqual({ yaw: 20, pitch: 0, roll: 0 })
  })
  it('点头报在 pitch', () => {
    expect(eulerFromMatrix([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])).toEqual({ yaw: -0, pitch: 20, roll: 0 })
  })
  it('歪头报在 roll —— 这一条以前报成了左右偏转', () => {
    expect(eulerFromMatrix([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])).toEqual({ yaw: -0, pitch: 0, roll: 20 })
  })
})

describe('取景提示', () => {
  const at = (landmarks: Pt[] | null, extra = {}) =>
    liveHint({ landmarks, width: W, height: H, luminance: 120, ...extra })
  it('距离、位置、角度都合适才放行', () => {
    expect(at(face(0.45)).ok).toBe(true)
  })
  it.each([
    ['太远', at(face(0.15)), '靠近'],
    ['太近', at(face(1)), '退后'],
    ['偏了', at(face(0.4, 0, 0.25)), '中间'],
    ['歪头', at(face(0.45, 20)), '摆正'],
    ['侧脸', at(face(0.45), { pose: { yaw: 30, pitch: 0 } }), '转正'],
    ['太暗', at(face(0.45), { luminance: 20 }), '太暗'],
    ['没有脸', at(null), '没看到脸'],
  ])('%s', (_, h, word) => {
    expect(h.ok).toBe(false)
    expect(h.text).toContain(word)
  })
})

describe('拍后检查：认出来了不等于能用', () => {
  const img = (faceV: number, bg: number) => {
    const w = 600
    const h = 800
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const x = (i % w) / w
      const y = Math.floor(i / w) / h
      const inFace = x > 0.25 && x < 0.75 && y > 0.25 && y < 0.75
      const v = (inFace ? faceV : bg) + (((i % w) >> 1) % 2 ? 8 : 0)
      data.set([v, v, v, 255], i * 4)
    }
    return { width: w, height: h, data, colorSpace: 'srgb' } as unknown as ImageData
  }
  const run = (i: ImageData, lm: Pt[], cutOff = false) => checkPhoto({ kind: 'front', img: i, landmarks: lm, cutOff })
  it('背光、太暗、太远、没拍全，都建议重拍并说出原因', () => {
    expect(run(img(15, 230), face(0.45)).issues[0]).toContain('背光')
    expect(run(img(12, 12), face(0.45)).issues[0]).toContain('太暗')
    expect(run(img(130, 130), face(0.15)).issues[0]).toContain('太远')
    expect(run(img(130, 130), face(0.45), true).issues[0]).toContain('没有拍全')
    expect(run(img(15, 230), face(0.45)).level).toBe('poor')
  })
  it('肤色深、光线正常的脸不算背光', () => {
    expect(run(img(60, 200), face(0.45)).issues.join()).not.toMatch(/背光|太暗/)
  })
})
