/**
 * 人脸识别的外层：先按最省事的办法看一眼，看不到再逐步加码。
 *
 * MediaPipe 自带的检测器是给「一臂距离、正着拿手机」设计的。
 * 实测（208 张模拟手机照）它单独跑会漏掉所有远处的小脸、倒着的照片和很暗的照片，
 * 而且只回一句「没找到人脸」。这里依次试：
 *
 *   原图 → 提亮 → 转 90/270/180° → 切块放大找小脸（两档）→ 加边框
 *
 * 找到之后还会摆正并裁到脸，**在裁好的图上重测一遍**：
 * 既让下游拿到正立、够大的脸，也顺带复核 —— 重测不出来的就是误报，丢掉继续找。
 */

import type { FaceLandmarker, FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import { faceRoll, faceTiles, isCutOff, pickMainFace, planFaceCrop, type Warp } from '@/core/faceCrop'
import { makeCanvas2D, meanLuminance, type AnyCanvas } from '@/core/image'
import { eulerFromMatrix, NoSubjectError, type DetectResult, type Landmark } from './detect'
import { getDetector, type ProgressHandler } from './loader'

type Source = ImageBitmap | AnyCanvas

export interface FoundFace {
  result: DetectResult
  /** 供下游测量的图。与传入的不是同一张时，调用方负责关掉旧的 */
  bitmap: ImageBitmap
  /** 自动做了什么，说给用户听 */
  notes: string[]
  /** 原图里脸没拍全 */
  cutOff: boolean
}

export interface FoundBurst extends FoundFace {
  /** 其余帧的结果，坐标系与 bitmap 一致 */
  extras: DetectResult[]
}

/** 找脸时每次送检的长边。检测器内部只看 128px，再大只是白费时间 */
const LOOK_EDGE = 1024
/** 交给下游的长边上限，与 loadImageFile 默认值一致 */
const OUT_EDGE = 1920
/** 整个搜索的时间上限。慢手机上宁可早点告诉用户重拍 */
const BUDGET_MS = 9000
const DARK = 70

const pause = () => new Promise<void>((r) => setTimeout(r, 0))

/** 在一张图上跑一次，返回所有脸 */
function look(det: FaceLandmarker, src: Source): DetectResult[] {
  const r: FaceLandmarkerResult = det.detect(src as ImageBitmap)
  return (r.faceLandmarks ?? [])
    .map((lm, i): DetectResult => ({
      detector: 'face',
      landmarks: lm as Landmark[],
      transformMatrix: r.facialTransformationMatrixes?.[i]?.data
        ? Array.from(r.facialTransformationMatrixes[i].data)
        : undefined,
      blendshapes: r.faceBlendshapes?.[i]?.categories?.map((c) => ({
        categoryName: c.categoryName,
        score: c.score,
      })),
      // Face Landmarker 不返回整体置信度；检测到即视为可用，
      // 实际质量由 core/quality 的姿态角与清晰度门控负责
      detectorScore: 1,
    }))
    .filter((f) => f.landmarks.length > 0)
}

/** 画一块源图到新画布；sx.. 可以超出图外，外面填平均色 */
function draw(src: Source, w: number, h: number, t: Omit<Warp, 'width' | 'height'>): AnyCanvas {
  const { canvas, ctx } = makeCanvas2D(w, h, { willReadFrequently: true })
  // 缩到 1×1 再铺开就是平均色：不会像黑边那样把亮度与色偏判断带歪
  const dot = makeCanvas2D(1, 1)
  dot.ctx.drawImage(src as CanvasImageSource, 0, 0, 1, 1)
  ctx.drawImage(dot.canvas as CanvasImageSource, 0, 0, w, h)
  ctx.setTransform(t.a, t.b, t.c, t.d, t.e, t.f)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src as CanvasImageSource, 0, 0)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return canvas
}

const ctxOf = (c: AnyCanvas) => c.getContext('2d') as CanvasRenderingContext2D

/** 只用于「找」：把暗图拉亮。测量仍用原像素，否则气色就成了我们自己画的 */
function brighten(c: AnyCanvas): AnyCanvas {
  const ctx = ctxOf(c)
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const hist = new Uint32Array(256)
  let n = 0
  for (let i = 0; i < d.length; i += 16) {
    hist[Math.max(d[i], d[i + 1], d[i + 2])]++
    n++
  }
  let top = 255
  for (let acc = 0; top > 8 && acc < n * 0.03; top--) acc += hist[top]
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.min(1, v / top) ** 0.6
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]]
    d[i + 1] = lut[d[i + 1]]
    d[i + 2] = lut[d[i + 2]]
  }
  const { canvas, ctx: out } = makeCanvas2D(c.width, c.height)
  out.putImageData(img, 0, 0)
  return canvas
}

interface Attempt {
  /** 源图像素 → 送检画布像素 */
  t: Warp
  bright: boolean
}

function* attempts(w: number, h: number, dark: boolean): Generator<Attempt> {
  const s = Math.min(1, LOOK_EDGE / Math.max(w, h))
  const W = Math.round(w * s)
  const H = Math.round(h * s)
  const full: Warp = { a: s, b: 0, c: 0, d: s, e: 0, f: 0, width: W, height: H }
  const turned: Warp[] = [
    { a: 0, b: s, c: -s, d: 0, e: H, f: 0, width: H, height: W },
    { a: 0, b: -s, c: s, d: 0, e: 0, f: W, width: H, height: W },
    { a: -s, b: 0, c: 0, d: -s, e: W, f: H, width: W, height: H },
  ]
  const tile = (fraction: number): Warp[] =>
    faceTiles(w, h, fraction).map((q) => {
      const k = Math.min(1.5, 512 / q.size)
      const n = Math.round(q.size * k)
      return { a: k, b: 0, c: 0, d: k, e: -q.x * k, f: -q.y * k, width: n, height: n }
    })
  // 贴脸拍、脸顶满画面时，四周补一圈，让检测器看得出这是一张脸
  const p = s * 0.6
  const padded: Warp = {
    a: p, b: 0, c: 0, d: p, e: (W - w * p) / 2, f: (H - h * p) / 2, width: W, height: H,
  }

  yield { t: full, bright: false }
  yield { t: full, bright: true }
  if (dark) {
    // 夜里的照片满是噪点，缩小一档等于先把噪点平均掉
    const q = s * 0.35
    yield {
      t: { a: q, b: 0, c: 0, d: q, e: 0, f: 0, width: Math.round(w * q), height: Math.round(h * q) },
      bright: true,
    }
  }
  for (const t of turned) yield { t, bright: dark }
  for (const t of tile(0.5)) yield { t, bright: dark }
  yield { t: padded, bright: dark }
  for (const t of tile(0.25)) yield { t, bright: dark }
}

/** 送检画布上的归一化坐标 → 源图归一化坐标 */
function toSource(lm: Landmark[], t: Warp, w: number, h: number): Landmark[] {
  const det = t.a * t.d - t.b * t.c
  // z 与 x 同尺度，按「画布宽 → 源图宽」一起换算
  const kz = t.width / Math.sqrt(Math.abs(det)) / w
  return lm.map((p) => {
    const x = p.x * t.width - t.e
    const y = p.y * t.height - t.f
    return {
      ...p,
      x: (t.d * x - t.c * y) / det / w,
      y: (t.a * y - t.b * x) / det / h,
      z: p.z * kz,
    }
  })
}

const rollOf = (lm: Landmark[], w: number, h: number) =>
  faceRoll(lm.map((p) => ({ x: p.x * w, y: p.y * h })))

interface Located {
  result: DetectResult
  warp: Warp | null
  notes: string[]
  cutOff: boolean
}

async function locate(
  det: FaceLandmarker,
  src: ImageBitmap,
  onSearch?: () => void,
): Promise<Located | null> {
  const { width: w, height: h } = src
  const small = draw(src, 160, Math.max(1, Math.round((160 * h) / w)), {
    a: 160 / w, b: 0, c: 0, d: 160 / w, e: 0, f: 0,
  })
  const dark = meanLuminance(ctxOf(small).getImageData(0, 0, small.width, small.height)) < DARK
  const started = performance.now()
  let tries = 0

  for (const a of attempts(w, h, dark)) {
    if (tries++ === 1) onSearch?.()
    if (tries > 1) {
      if (performance.now() - started > BUDGET_MS) break
      // 让出主线程，加载动画才动得起来
      await pause()
    }
    const plain = draw(src, a.t.width, a.t.height, a.t)
    const faces = look(det, a.bright ? brighten(plain) : plain)
    if (!faces.length) continue

    const mapped = faces.map((f) => ({ ...f, landmarks: toSource(f.landmarks, a.t, w, h) }))
    const main = mapped[pickMainFace(mapped.map((f) => f.landmarks), w / h)]
    const notes: string[] = []
    if (faces.length > 1) notes.push('画面里不止一张脸，取了最大、最居中的那张')

    const cutOff = isCutOff(main.landmarks)
    let plan = planFaceCrop(main.landmarks, w, h)
    if (!plan) return { result: main, warp: null, notes, cutOff }

    // 摆正、放大后重测。测不出来说明刚才是误报，继续找。
    // 横着的脸第一遍角度量不准，摆一次常常还剩十几度，所以允许再来一遍
    let best: Located | null = null
    for (let pass = 0; plan && pass < 3; pass++) {
      const { warp } = plan
      const crop = draw(src, warp.width, warp.height, warp)
      let again = look(det, a.bright ? brighten(crop) : crop)
      if (!again.length) again = look(det, a.bright ? crop : brighten(crop))
      if (!again.length) break
      const result = again[pickMainFace(again.map((f) => f.landmarks), warp.width / warp.height)]
      best = { result, warp, notes, cutOff }
      if (Math.abs(rollOf(result.landmarks, warp.width, warp.height)) <= 7) break
      plan = planFaceCrop(toSource(result.landmarks, warp, w, h), w, h)
    }
    if (!best) continue

    const roll = Math.abs(rollOf(main.landmarks, w, h))
    if (roll > 45) notes.push('照片是横着或倒着的，已经自动转正')
    else if (roll > 7) notes.push('头有点歪，已经自动摆正')
    else notes.push('脸在画面里偏小，已经自动放大')
    return best
  }
  return null
}

async function render(src: ImageBitmap, warp: Warp | null): Promise<ImageBitmap> {
  if (warp) return createImageBitmap(draw(src, warp.width, warp.height, warp) as ImageBitmapSource)
  const s = OUT_EDGE / Math.max(src.width, src.height)
  if (s >= 1) return src
  const w = Math.round(src.width * s)
  const h = Math.round(src.height * s)
  return createImageBitmap(
    draw(src, w, h, { a: s, b: 0, c: 0, d: s, e: 0, f: 0 }) as ImageBitmapSource,
  )
}

/** 越正、眼睛越睁开、表情越松，分越高。连拍里挑代表帧用 */
export function frameScore(r: DetectResult): number {
  const b = (n: string) => r.blendshapes?.find((x) => x.categoryName === n)?.score ?? 0
  const e = r.transformMatrix ? eulerFromMatrix(r.transformMatrix) : { yaw: 20, pitch: 20, roll: 20 }
  const tilt = (Math.abs(e.yaw) + Math.abs(e.pitch) + Math.abs(e.roll)) / 60
  return -(tilt + Math.max(b('eyeBlinkLeft'), b('eyeBlinkRight')) + b('mouthSmileLeft') * 0.5 + b('jawOpen') * 0.5)
}

/**
 * 认脸。给一张就是相册上传，给多张就是连拍。
 *
 * 连拍时先把每一帧都快速看一遍，挑最好的做代表 ——
 * 以前固定用第一帧，那一帧眨眼或糊了，后面四帧再清楚也直接报失败。
 */
export async function findFace(
  frames: ImageBitmap[],
  onProgress?: ProgressHandler,
): Promise<FoundBurst> {
  const det = (await getDetector('face', onProgress)) as FaceLandmarker
  const onSearch = () => onProgress?.({ detector: 'face', ratio: null, phase: 'search' })

  let main = 0
  if (frames.length > 1) {
    let best = -Infinity
    for (let i = 0; i < frames.length; i++) {
      const f = look(det, frames[i])[0]
      const s = f ? frameScore(f) : -Infinity
      if (s > best) {
        best = s
        main = i
      }
      await pause()
    }
  }

  const found = await locate(det, frames[main], onSearch)
  if (!found) throw new NoSubjectError('face')

  const bitmap = await render(frames[main], found.warp)
  const extras: DetectResult[] = []
  for (let i = 0; i < frames.length; i++) {
    if (i === main) continue
    // 其余帧套同一个变换，几何量才能放在一起取中位数
    const src = found.warp ? draw(frames[i], found.warp.width, found.warp.height, found.warp) : frames[i]
    const faces = look(det, src)
    if (faces.length) {
      extras.push(faces[pickMainFace(faces.map((f) => f.landmarks), src.width / src.height)])
    }
    await pause()
  }
  return { result: found.result, bitmap, notes: found.notes, cutOff: found.cutOff, extras }
}

/**
 * 用户手动转 180°。
 *
 * 完全颠倒的脸，模型有时会把下巴认成额头，而且自己看不出来 ——
 * 正着和倒着两边它都说「认到了」，没有可靠的办法自动分辨，所以留一个按钮。
 */
export async function flipUpsideDown(src: ImageBitmap): Promise<ImageBitmap> {
  const { width: w, height: h } = src
  return createImageBitmap(
    draw(src, w, h, { a: -1, b: 0, c: 0, d: -1, e: w, f: h }) as ImageBitmapSource,
  )
}

/** 取景时用：只看一眼，不加码 */
export function glanceFace(det: FaceLandmarker, src: Source): DetectResult | null {
  const faces = look(det, src)
  return faces.length
    ? faces[pickMainFace(faces.map((f) => f.landmarks), src.width / src.height)]
    : null
}
