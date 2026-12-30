/**
 * 三大主线的追踪。
 *
 * 旧做法是先在整张图里找出所有细线，再猜哪条是哪条。实测 21 张真手照片，
 * 三条全对的一张都没有：手的边缘、腕纹、背景比掌纹清楚得多，总是它们先中。
 *
 * 现在反过来：手掌已经摆正到标准画布，每条主线大致走哪里是知道的。
 * 沿这条「大致走向」取一条窄带，把它拉直，在里面找一条最暗、又不乱跳的路
 * （动态规划）。掌外的东西从头到尾进不来。
 *
 * ⚠️ 动态规划在白纸上也能找出一条「最好」的路，所以找到不等于有。
 * 清不清楚另算（clarity），不够就说看不准。
 */

import type { P2 } from '@/core/geom'
import { valleyResponse } from '@/cv/ridge'
import { EXTRAS } from './extras'

export type MainLine = '生命线' | '智慧线' | '感情线'
export const MAIN_LINES: MainLine[] = ['生命线', '智慧线', '感情线']

/** 比例坐标：x 0 拇指侧 → 1 小指侧；y 0 指根 → 1 腕部。两头都放长，再按清晰度裁短 */
export const TEMPLATE: Record<MainLine, P2[]> = {
  生命线: [[0.17, 0.3], [0.27, 0.34], [0.36, 0.42], [0.43, 0.53], [0.465, 0.65], [0.46, 0.77], [0.42, 0.88]].map(P),
  智慧线: [[0.17, 0.3], [0.28, 0.305], [0.39, 0.335], [0.5, 0.385], [0.6, 0.45], [0.7, 0.52]].map(P),
  感情线: [[0.83, 0.315], [0.74, 0.31], [0.63, 0.285], [0.53, 0.25], [0.44, 0.205], [0.35, 0.17]].map(P),
}
function P([x, y]: number[]): P2 {
  return { x, y }
}

/**
 * 窄带往两边各放多宽（画布宽的比例）。
 * 生命线外侧要放得很开：有人贴着拇指根走，有人一直绕到掌心，
 * 放窄了，绕得开的手会在带边被截断，读成「短」。
 */
const REACH: Record<MainLine, { out: number; in: number }> = {
  生命线: { out: 0.17, in: 0.07 },
  智慧线: { out: 0.075, in: 0.075 },
  感情线: { out: 0.07, in: 0.07 },
}

const STEPS = 100
/** 相邻两步横移的代价：越大越直 */
const BEND = 0.09

export interface TracedLine {
  name: MainLine
  /** 画布像素坐标，从起点到末端 */
  points: P2[]
  /** 清楚的程度 0–1：沿线平均响应，再按真实深浅打折 */
  clarity: number
  /** 沿线有响应的比例 0–1 */
  coverage: number
}

/** 三大主线以外的一条：描到的样子与清楚程度 */
export interface TracedExtra {
  id: string
  points: P2[]
  clarity: number
}

export interface PalmTrace {
  lines: TracedLine[]
  extras: TracedExtra[]
  /** 暗谷响应 0–1 */
  response: Float32Array
}

/** 掌面遮罩：与掌心肤色相近、且与掌心连成一片，再往里收一圈 */
export function palmMask(img: ImageData): Uint8Array {
  const { width: w, height: h, data } = img
  const feat = (i: number) => {
    const r = data[i * 4] + 1
    const g = data[i * 4 + 1] + 1
    const b = data[i * 4 + 2] + 1
    // 颜色用比值，明暗用对数：阴影里的皮肤仍是皮肤
    return [Math.log(r / g), Math.log(g / b), Math.log(r + g + b)]
  }
  const S: number[][] = [[], [], []]
  for (let y = Math.round(h * 0.38); y < h * 0.68; y += 4)
    for (let x = Math.round(w * 0.34); x < w * 0.66; x += 4) feat(y * w + x).forEach((v, k) => S[k].push(v))
  const ref = S.map((a) => a.sort((p, q) => p - q)[a.length >> 1])
  const ok = new Uint8Array(w * h)
  for (let i = 0; i < ok.length; i++) {
    if (data[i * 4 + 3] < 128) continue
    const f = feat(i)
    const d = Math.hypot((f[0] - ref[0]) / 0.11, (f[1] - ref[1]) / 0.11, (f[2] - ref[2]) / 0.32)
    ok[i] = d < 2.6 ? 1 : 0
  }
  const c = (h >> 1) * w + (w >> 1)
  const grown = dilate(ok, w, h, 5)
  const inside = new Uint8Array(w * h)
  const stack = [c]
  inside[c] = 1
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < inside.length && !inside[j] && grown[j]) {
        inside[j] = 1
        stack.push(j)
      }
    }
  }
  // 收回膨胀的 5，再往里让 8：轮廓本身就是一道强边
  const outside = inside.map((v) => 1 - v) as Uint8Array
  const eaten = dilate(outside, w, h, 13)
  return eaten.map((v) => 1 - v) as Uint8Array
}

function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (a: Uint8Array, step: number, len: number, lines: number, jump: number) => {
    const out = new Uint8Array(a.length)
    for (let l = 0; l < lines; l++) {
      let last = -1e9
      for (let i = 0; i < len; i++) {
        if (a[l * jump + i * step]) last = i
        if (i - last <= r) out[l * jump + i * step] = 1
      }
      last = 1e9
      for (let i = len - 1; i >= 0; i--) {
        if (a[l * jump + i * step]) last = i
        if (last - i <= r) out[l * jump + i * step] = 1
      }
    }
    return out
  }
  return pass(pass(src, 1, w, h, w), w, h, w, 1)
}

/** 把模板均匀重采样，并给出每点的法向 */
function resample(t: P2[], n: number, w: number, h: number): { p: P2; nx: number; ny: number }[] {
  const px = smooth(t.map((q) => ({ x: q.x * w, y: q.y * h })))
  const acc = [0]
  for (let i = 1; i < px.length; i++) acc.push(acc[i - 1] + Math.hypot(px[i].x - px[i - 1].x, px[i].y - px[i - 1].y))
  const out: P2[] = []
  let k = 1
  for (let i = 0; i < n; i++) {
    const s = (acc[acc.length - 1] * i) / (n - 1)
    while (k < acc.length - 1 && acc[k] < s) k++
    const f = (s - acc[k - 1]) / (acc[k] - acc[k - 1] || 1)
    out.push({ x: px[k - 1].x + f * (px[k].x - px[k - 1].x), y: px[k - 1].y + f * (px[k].y - px[k - 1].y) })
  }
  return out.map((p, i) => {
    const a = out[Math.max(0, i - 2)]
    const b = out[Math.min(n - 1, i + 2)]
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { p, nx: -(b.y - a.y) / L, ny: (b.x - a.x) / L }
  })
}

/** Catmull-Rom，把折线磨成曲线 */
export function smooth(p: P2[], sub = 10): P2[] {
  const out: P2[] = []
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)]
    const b = p[i]
    const c = p[i + 1]
    const d = p[Math.min(p.length - 1, i + 2)]
    for (let k = 0; k < sub; k++) {
      const t = k / sub
      const f = (u: number, v: number, s: number, q: number) =>
        0.5 * (2 * v + (s - u) * t + (2 * u - 5 * v + 4 * s - q) * t * t + (3 * v - u - 3 * s + q) * t * t * t)
      out.push({ x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y) })
    }
  }
  out.push(p[p.length - 1])
  return out
}

/**
 * 纹比两旁暗多少（占亮度的比例），取沿线中位数。
 *
 * 响应是相对值：一片只有噪点的皮肤，归一之后照样有「最清楚的 2%」，
 * 动态规划总能串出一条 0.8 的路。所以还要看它实际暗了多少。
 * 实测纯噪点 ≤ 0.7%，糊掉的真手 ≤ 0.1%，看得见的掌纹 1.2%–12%。
 */
function depthAlong(g: Float32Array, w: number, h: number, pts: P2[]): number {
  const v: number[] = []
  for (let i = 4; i < pts.length - 4; i++) {
    const a = pts[i - 4]
    const b = pts[i + 4]
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const nx = -(b.y - a.y) / L
    const ny = (b.x - a.x) / L
    const mean = (o: number) => {
      let sum = 0
      let n = 0
      for (let j = i - 4; j <= i + 4; j++)
        for (let e = o - 1; e <= o + 1; e++) {
          const x = Math.round(pts[j].x + nx * e)
          const y = Math.round(pts[j].y + ny * e)
          if (x < 0 || y < 0 || x >= w || y >= h) continue
          sum += g[y * w + x]
          n++
        }
      return n ? sum / n : 0
    }
    const [l, r] = [mean(-9), mean(9)]
    v.push((Math.min(l, r) - mean(0)) / ((l + r) / 2 || 1))
  }
  v.sort((x, y) => x - y)
  return v[v.length >> 1] ?? 0
}

/** 暗到这个程度才算看得清 */
const DEPTH = 0.012

interface Course {
  name: string
  path: P2[]
  out: number
  in: number
  trim: number
  /** 至少留下多长才算一条 */
  keep: number
  /** 细纹常与主线相交：从上面跨过去可以，沿着走不行 */
  cross?: boolean
}

const main = (name: MainLine): Course => ({
  name, path: TEMPLATE[name], out: REACH[name].out, in: REACH[name].in, trim: TRIM[name], keep: 0.5,
})

function traceOne(course: Course, R: Float32Array, gray: Float32Array, w: number, h: number, avoid: Uint8Array) {
  const name = course.name
  const axis = resample(course.path, STEPS, w, h)
  const out = Math.round(course.out * w)
  const inn = Math.round(course.in * w)
  const K = out + inn + 1
  const gain = new Float32Array(STEPS * K)
  for (let i = 0; i < STEPS; i++) {
    for (let k = 0; k < K; k++) {
      const o = k - out
      const x = axis[i].p.x + axis[i].nx * o
      const y = axis[i].p.y + axis[i].ny * o
      const xi = Math.round(x)
      const yi = Math.round(y)
      let v = xi >= 0 && yi >= 0 && xi < w && yi < h ? R[yi * w + xi] : 0
      // 已经认给别的线的地方不许再用
      if (xi >= 0 && yi >= 0 && xi < w && yi < h && avoid[yi * w + xi]) v = course.cross ? Math.min(v, 0.15) : -0.5
      // 前段还挨着智慧线，放开了会被它带走；过了虎口才往外放
      const lim = name === '生命线' ? w * (0.09 + 0.08 * Math.min(1, Math.max(0, (i / STEPS - 0.3) / 0.25))) : out
      if (-o > lim) v = -1
      gain[i * K + k] = v - 0.18 * (o / (o < 0 ? out : inn)) ** 2
    }
  }
  const best = gain.slice(0, K)
  const from = new Int16Array(STEPS * K)
  for (let i = 1; i < STEPS; i++) {
    const prev = best.slice()
    for (let k = 0; k < K; k++) {
      let b = -1e9
      let at = k
      for (let j = Math.max(0, k - 4); j <= Math.min(K - 1, k + 4); j++) {
        const s = prev[j] - BEND * Math.abs(j - k)
        if (s > b) {
          b = s
          at = j
        }
      }
      best[k] = b + gain[i * K + k]
      from[i * K + k] = at
    }
  }
  let k = best.indexOf(Math.max(...best))
  const off = Array.from({ length: STEPS }, () => 0)
  for (let i = STEPS - 1; i >= 0; i--) {
    off[i] = k - out
    k = from[i * K + k]
  }
  const pts = off.map((o, i) => ({ x: axis[i].p.x + axis[i].nx * o, y: axis[i].p.y + axis[i].ny * o }))
  const val = pts.map((p) => {
    // 容一个像素的偏差
    let m = 0
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = Math.round(p.x) + dx
        const y = Math.round(p.y) + dy
        if (x >= 0 && y >= 0 && x < w && y < h) m = Math.max(m, R[y * w + x])
      }
    return m
  })
  const e = trimEnd(val, course.trim, course.keep)
  const kept = val.slice(0, e + 1)
  const points = relax(pts.slice(0, e + 1))
  const seen = Math.min(1, Math.max(0, depthAlong(gray, w, h, points) / DEPTH))
  return {
    name,
    points,
    clarity: (seen * kept.reduce((a, b) => a + b, 0)) / kept.length,
    coverage: kept.filter((v) => v > 0.35).length / kept.length,
  }
}

/** 低于这个就当作没有纹了。智慧线末端旁边细纹多，容易接到别的纹上，要求高一些 */
const TRIM: Record<MainLine, number> = { 生命线: 0.62, 智慧线: 0.7, 感情线: 0.62 }

/**
 * 只裁末端：起点在掌缘，各人差不多，而且那里细纹多，裁起点只会裁错。
 * 末端留到「响应减去门槛」累加最大的地方；至少留下一半，再短就交给用户拖。
 */
function trimEnd(v: number[], floor: number, keep: number): number {
  let sum = 0
  let best = -1e9
  let end = v.length - 1
  for (let i = 0; i < v.length; i++) {
    const a = v.slice(Math.max(0, i - 4), i + 5)
    sum += a.reduce((x, y) => x + y, 0) / a.length - floor
    if (i >= v.length * keep && sum > best) {
      best = sum
      end = i
    }
  }
  return end
}

/** 磨掉逐像素的毛刺 */
function relax(p: P2[]): P2[] {
  return p.map((_, i) => {
    const a = p.slice(Math.max(0, i - 3), i + 4)
    return { x: a.reduce((s, q) => s + q.x, 0) / a.length, y: a.reduce((s, q) => s + q.y, 0) / a.length }
  })
}

/** 已经认给别的线的地方，连同两旁一小圈 */
function near(lines: P2[][], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h)
  const r = Math.round(w * 0.022)
  for (const l of lines)
    for (const p of l)
      for (let y = Math.max(0, Math.round(p.y) - r); y <= Math.min(h - 1, Math.round(p.y) + r); y++)
        for (let x = Math.max(0, Math.round(p.x) - r); x <= Math.min(w - 1, Math.round(p.x) + r); x++)
          if (Math.hypot(x - p.x, y - p.y) < r) out[y * w + x] = 1
  return out
}

export function tracePalm(img: ImageData): PalmTrace {
  const { width: w, height: h, data } = img
  const gray = new Float32Array(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4 + 1]
  const R = valleyResponse(gray, w, h, palmMask(img))
  const life = { ...traceOne(main('生命线'), R, gray, w, h, near([], w, h)), name: '生命线' as const }
  const head = { ...traceOne(main('智慧线'), R, gray, w, h, near([life.points.filter((p) => p.x > w * 0.36)], w, h)), name: '智慧线' as const }
  const heart = { ...traceOne(main('感情线'), R, gray, w, h, near([head.points], w, h)), name: '感情线' as const }
  // 三条主线占了的地方不再认成别的
  const taken = near([life.points, head.points, heart.points], w, h)
  const extras = EXTRAS.map((e) => {
    if (!e.reach) return { id: e.id, points: e.path.map((p) => ({ x: p.x * w, y: p.y * h })), clarity: 0 }
    const t = traceOne({ name: e.name, path: e.path, out: e.reach, in: e.reach, trim: 0.62, keep: e.id === 'fate' ? 0.4 : 0.6, cross: true }, R, gray, w, h, taken)
    return { id: e.id, points: t.points, clarity: t.clarity }
  })
  return { lines: [life, head, heart], extras, response: R }
}

export const inkOf = (response: Float32Array): Uint8Array => Uint8Array.from(response, (v) => v * 255)
