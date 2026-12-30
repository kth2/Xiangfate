/**
 * 把「找到了的脸」整理成「好测量的照片」：摆正、放大到脸、挑主角。
 *
 * 下游的眉形、三停、气色都默认脸是正立的，且占画面不小的一块。
 * 横着的、歪着的、远处的脸即使检出来了，照原图测也会测偏。
 *
 * ⚠️ 纯函数，不碰 DOM。
 */

export interface Pt {
  x: number
  y: number
}

/** 源图像素 → 目标画布像素，参数与 canvas setTransform 同序 */
export interface Warp {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
  width: number
  height: number
}

const EYE_R = 33
const EYE_L = 263
const TOP = 10
const CHIN = 152

/** 歪过这个角度才重新摆正。再小的多半是人自然的姿态，不值得重采样一次 */
const LEVEL_DEG = 7
/** 脸宽占画面短边不到这么多就放大 */
const SMALL_FACE = 0.3
/** 裁切框宽 = 脸宽 × 此值。要留得下头发、耳朵和一点背景；脸本来就顶满画面时往下收 */
const CROP_MARGIN = 2.2
const CROP_MARGIN_MIN = 1.35
const OUT_WIDTH = 1440

/** 脸在画面里歪了多少度（顺时针为正，±180）。points 是像素坐标 */
export function faceRoll(px: Pt[]): number {
  const eye = { x: px[EYE_L].x - px[EYE_R].x, y: px[EYE_L].y - px[EYE_R].y }
  const axis = { x: px[CHIN].x - px[TOP].x, y: px[CHIN].y - px[TOP].y }
  const ratio = Math.hypot(eye.x, eye.y) / Math.max(1e-6, Math.hypot(axis.x, axis.y))
  // 侧脸时两眼几乎重叠，眼线方向全是噪声，改用额顶到下巴的中轴
  const rad = ratio > 0.35 ? Math.atan2(eye.y, eye.x) : Math.atan2(-axis.x, axis.y)
  return (rad * 180) / Math.PI
}

/** 脸有没有伸出画面（归一化坐标）。要在原图上判，摆正后四周补过边就看不出来了 */
export function isCutOff(landmarks: Pt[]): boolean {
  const b = boundsOf(landmarks)
  return b.y0 < 0 || b.y1 > 1 || b.x0 < -0.02 || b.x1 > 1.02
}

export function boundsOf(pts: Pt[]) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of pts) {
    if (p.x < x0) x0 = p.x
    if (p.x > x1) x1 = p.x
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
}

/** 这张脸需不需要摆正／放大；不需要就返回 null，原图原样用 */
export function planFaceCrop(
  landmarks: Pt[],
  width: number,
  height: number,
): { warp: Warp; leveled: boolean; zoomed: boolean } | null {
  const px = landmarks.map((p) => ({ x: p.x * width, y: p.y * height }))
  const roll = faceRoll(px)
  const leveled = Math.abs(roll) > LEVEL_DEG
  const rad = leveled ? (-roll * Math.PI) / 180 : 0
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  const box = boundsOf(px.map((p) => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos })))
  const zoomed = box.w < SMALL_FACE * Math.min(width, height)
  if (!leveled && !zoomed) return null

  const short = Math.min(width, height)
  const widest = Math.min(CROP_MARGIN, Math.max(CROP_MARGIN_MIN, (short * 1.05) / box.w))
  const frame = (margin: number) => {
    const cw = box.w * margin
    const ch = Math.max((cw * 4) / 3, box.h * 1.6)
    // 网格顶端只到额中，往上多留一点给头发
    return { cw, ch, x0: box.cx - cw / 2, y0: box.cy - box.h * 0.05 - ch / 2 }
  }
  let { cw, ch, x0, y0 } = frame(widest)
  if (leveled) {
    // 转正后四角会露出画面外的空白。留白多就把框收紧，别让大色块占着画面
    const blank = (g: ReturnType<typeof frame>) => {
      let out = 0
      for (let i = 0; i < 12; i++) {
        for (let k = 0; k < 12; k++) {
          const u = g.x0 + ((i + 0.5) / 12) * g.cw
          const v = g.y0 + ((k + 0.5) / 12) * g.ch
          const sx = u * cos + v * sin
          const sy = -u * sin + v * cos
          if (sx < 0 || sy < 0 || sx > width || sy > height) out++
        }
      }
      return out / 144
    }
    for (let m = widest; m > 1.6 && blank(frame(m)) > 0.06; m -= 0.1) {
      ;({ cw, ch, x0, y0 } = frame(m - 0.1))
    }
  }
  if (!leveled) {
    // 没有旋转就不必出现画面外的空白：框太大先缩，再整体推回图内
    cw = Math.min(cw, width)
    ch = Math.min(ch, height)
    x0 = Math.min(Math.max(0, x0), width - cw)
    y0 = Math.min(Math.max(0, y0), height - ch)
  }

  const s = Math.min(1, OUT_WIDTH / cw)
  return {
    leveled,
    zoomed,
    warp: {
      a: cos * s,
      b: sin * s,
      c: -sin * s,
      d: cos * s,
      e: -x0 * s,
      f: -y0 * s,
      width: Math.max(1, Math.round(cw * s)),
      height: Math.max(1, Math.round(ch * s)),
    },
  }
}

/** 多张脸时挑主角：大的优先，差不多大就取居中的。返回下标 */
export function pickMainFace(faces: Pt[][], aspect: number): number {
  let best = 0
  let bestScore = -1
  faces.forEach((lm, i) => {
    const b = boundsOf(lm.map((p) => ({ x: p.x * aspect, y: p.y })))
    const off = Math.hypot(b.cx / aspect - 0.5, b.cy - 0.5)
    const score = b.w * b.h * (1 - Math.min(0.6, off))
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  })
  return best
}

export interface Tile {
  x: number
  y: number
  size: number
}

/**
 * 找小脸用的滑窗。检测模型的输入只有 128×128，
 * 脸不到画面长边的一成就基本看不见 —— 切成小块逐块看，等于把脸放大。
 * 每块重叠一半，免得脸正好被切在缝上；从中上部往外排，人脸多半在那里。
 */
export function faceTiles(width: number, height: number, fraction: number): Tile[] {
  const size = Math.round(Math.min(Math.max(width, height) * fraction, Math.min(width, height)))
  const steps = (len: number) => {
    const n = Math.max(1, Math.ceil((len - size) / (size / 2)) + 1)
    return Array.from({ length: n }, (_, i) => (n === 1 ? 0 : Math.round(((len - size) * i) / (n - 1))))
  }
  const tiles = steps(height).flatMap((y) => steps(width).map((x) => ({ x, y, size })))
  const far = (t: Tile) =>
    Math.hypot((t.x + size / 2) / width - 0.5, (t.y + size / 2) / height - 0.35)
  return tiles.sort((p, q) => far(p) - far(q))
}
