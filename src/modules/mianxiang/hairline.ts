/**
 * 真实发际线。
 *
 * 面部网格的顶端（landmark 10）只到额头中段，不是发际线。旧版给它乘一个固定系数 2.22，
 * 等于替所有人假设了同一个额头 —— 额头很高的人因此被判成「三停平均」。
 * 现在用头发分割图，沿面部中轴往上找皮肤与头发的交界。
 *
 * ⚠️ 纯函数，不碰 DOM。
 */

import { median, type P2, type P3 } from '@/core/geom'
import { CHIN_BOTTOM, FOREHEAD_TOP, IOD_PAIR, THREE_COURTS } from './landmarks'

/** 头发概率图，0–255，与照片同比例（分辨率通常低得多） */
export interface HairMask {
  width: number
  height: number
  data: Uint8Array
}

export interface Hairline {
  /**
   * measured 找到了；covered 刘海盖住；
   * unseen 往上到画面顶都没有头发（光头、发际很高或头顶没拍进来）
   */
  status: 'measured' | 'covered' | 'unseen'
  /** unseen 时：往上一直是皮肤、到画面边才断 —— 真实的额头只会更高，ratio 是可靠的下限 */
  bounded?: boolean
  /**
   * 眉线 → 发际的距离 ÷ 眉线 → 网格顶的距离。
   * 用比值而不是像素，才能搬到转正之后的坐标里用。unseen 时是「至少这么高」。
   */
  ratio: number
  /** 发际点，归一化坐标，供界面画线。covered 时无意义 */
  point: P2
}

const HAIR = 128

export function hairAt(m: HairMask, p: P2): number {
  const x = Math.floor(p.x * m.width)
  const y = Math.floor(p.y * m.height)
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return 0
  return m.data[y * m.width + x]
}

/** 附近（半径 r，按图宽归一）有没有头发 */
export function hairNear(m: HairMask, p: P2, r: number): boolean {
  const ry = (r * m.width) / m.height
  return (
    hairAt(m, p) > 90 ||
    hairAt(m, { x: p.x - r, y: p.y }) > 90 ||
    hairAt(m, { x: p.x + r, y: p.y }) > 90 ||
    hairAt(m, { x: p.x, y: p.y - ry }) > 90 ||
    hairAt(m, { x: p.x, y: p.y + ry }) > 90
  )
}

/** 从额头取一个肤色，返回「这一点还像不像额头皮肤」 */
function skinLike(img: ImageData, refs: P2[]): (p: P2) => boolean {
  const rgb = (p: P2) => {
    const x = Math.floor(p.x * img.width)
    const y = Math.floor(p.y * img.height)
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null
    const i = (y * img.width + x) * 4
    return [img.data[i], img.data[i + 1], img.data[i + 2]]
  }
  const s = refs.map(rgb).filter((v): v is number[] => v !== null)
  if (!s.length) return () => false
  const ref = [0, 1, 2].map((k) => median(s.map((v) => v[k])))
  const sum = ref[0] + ref[1] + ref[2] || 1
  return (p) => {
    const v = rgb(p)
    if (!v) return false
    const t = v[0] + v[1] + v[2] || 1
    const hue = Math.abs(v[0] / t - ref[0] / sum) + Math.abs(v[2] / t - ref[2] / sum)
    return hue < 0.09 && t > sum * 0.4 && t < sum * 1.8
  }
}

export function findHairline(
  mask: HairMask,
  lm: P3[],
  imgW: number,
  imgH: number,
  img?: ImageData,
): Hairline {
  const px = (i: number): P2 => ({ x: lm[i].x * imgW, y: lm[i].y * imgH })
  const [bl, br] = THREE_COURTS.browLine.map(px)
  const brow = { x: (bl.x + br.x) / 2, y: (bl.y + br.y) / 2 }
  const top = px(FOREHEAD_TOP)
  const chin = px(CHIN_BOTTOM)
  const axisLen = Math.hypot(top.x - chin.x, top.y - chin.y) || 1
  const up = { x: (top.x - chin.x) / axisLen, y: (top.y - chin.y) / axisLen }
  // 眉线到网格顶，沿中轴的长度
  const unit = Math.max(1, (top.x - brow.x) * up.x + (top.y - brow.y) * up.y)
  const [a, b] = IOD_PAIR.map(px)
  const iod = Math.hypot(a.x - b.x, a.y - b.y)
  const step = Math.max(1, unit / 40)
  const limit = unit * 3.2

  const at = (side: number, d: number): P2 => ({
    x: (brow.x + up.x * d - up.y * side) / imgW,
    y: (brow.y + up.y * d + up.x * side) / imgH,
  })

  const skin = img
    ? skinLike(img, [0.35, 0.5, 0.65, 0.8].map((t) => at(0, unit * t)))
    : null
  let offSkin = 0

  const hits: number[] = []
  let reached = Infinity
  // 中间五列取中位数：美人尖、分缝、一两缕碎发都不至于带偏
  for (const k of [-0.2, -0.1, 0, 0.1, 0.2]) {
    let run = 0
    let hit: number | null = null
    let d = unit * 0.15
    for (; d < limit; d += step) {
      const p = at(k * iod, d)
      if (p.x < 0 || p.x > 1 || p.y < 0) break
      run = hairAt(mask, p) >= HAIR ? run + 1 : 0
      if (skin && k === 0 && !skin(p)) offSkin++
      if (run === 3) {
        hit = d - step * 2
        break
      }
    }
    if (hit === null) reached = Math.min(reached, d)
    else hits.push(hit)
  }

  if (hits.length < 3) {
    const d = Number.isFinite(reached) ? reached : limit
    return {
      status: 'unseen',
      ratio: +(d / unit).toFixed(3),
      point: at(0, d),
      // 光头的人这条线会一路走到头顶外的背景里，那不叫额头高
      bounded: skin !== null && d < limit && (offSkin * step) / unit < 0.15,
    }
  }
  const d = median(hits)
  return {
    // 头发压到网格顶以下很多，说明是刘海，不是发际
    // 76 张露额的照片里，最低的 5% 是 1.5 倍；不到 1.25 倍就是头发盖住了
    status: d < unit * 1.25 ? 'covered' : 'measured',
    ratio: +(d / unit).toFixed(3),
    point: at(0, d),
  }
}

/** 用户拖动发际线之后，由屏幕上的 y（归一化）换回比值 */
export function hairlineFromY(y: number, lm: P3[]): Hairline {
  const browY = (lm[THREE_COURTS.browLine[0]].y + lm[THREE_COURTS.browLine[1]].y) / 2
  const unit = Math.max(1e-4, browY - lm[FOREHEAD_TOP].y)
  return {
    status: 'measured',
    ratio: +Math.max(0.5, (browY - y) / unit).toFixed(3),
    point: { x: lm[FOREHEAD_TOP].x, y },
  }
}
