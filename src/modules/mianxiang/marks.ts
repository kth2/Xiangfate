/**
 * 面部标记的像素级检测：痣/斑、卧蚕、法令纹。
 *
 * 这三项原来都不在特征库里 —— 痣标 out_of_scope，卧蚕与法令纹压根没做。
 * 而传统相法里它们恰恰是断语最多的地方（痣按十二宫位断、卧蚕主男女宫、
 * 法令主威权与晚运），缺了这块，报告只能停在骨架比例上。
 *
 * ⚠️ 三者都是**从像素推断**，不是几何测量：
 *   · 痣会与痘、雀斑、压缩噪点、镜框、胡茬混淆
 *   · 卧蚕与法令纹靠明暗起伏判断，受光照方向影响很大
 * 因此全部以 inferred 出具，且各自带一条「测不出来就明说」的退出路径：
 * 候选点过多（多半是雀斑或噪点）时整项作废，宁可标 unavailable 也不硬报。
 */

import { bounds, median, pointInPolygon, type P2, type P3 } from '@/core/geom'
import { hairNear, type HairMask } from './hairline'
import { BROW, EYE, FACE_OVAL, IOD_PAIR, MOUTH, NOSE } from './landmarks'

export interface Mole {
  /** 归一化坐标（0–1） */
  x: number
  y: number
  /** 直径 ÷ IOD */
  sizeRatio: number
  /** 相对周围肤色的暗度落差，0–1，越大越明显 */
  contrast: number
  position: MolePosition
  /** 用户自己点上去的 */
  byUser?: boolean
}

export type MolePosition =
  | '印堂'
  | '额中'
  | '额角'
  | '眉'
  | '眼尾'
  | '眼下'
  | '山根'
  | '鼻梁'
  | '准头'
  | '鼻翼'
  | '颧'
  | '人中'
  | '唇周'
  | '法令'
  | '地阁'
  | '腮'
  | '面颊'

/**
 * 位置 → id 片段。痣按位置拆成独立特征后，每个位置要有一个稳定的英文 id。
 *
 * 为什么要拆 —— 原来所有痣压成一条 `face.mole`（categorical，标签动态拼成
 * 「印堂、颧见痣」）。相理却是按位置分的：印堂见痣主运途多阻，准头见痣主财帛易散，
 * 眼尾见痣主感情波折 —— 三件不同的事，压成一条就没法各归各的维度，
 * 于是这一项在五维星级里干脆没有权重（给任何一个维度都是瞎凑）。
 * 拆开之后每个位置各挂各的维度，也各出各自的断语。
 *
 * ⚠️ 这张表必须与 MolePosition 一一对应；漏一个位置，那个位置的痣就没有 id。
 * src/core/__tests__/weights.test.ts 会检查每个 slug 都有权重。
 */
export const MOLE_SLUG: Record<MolePosition, string> = {
  印堂: 'yintang',
  额中: 'ezhong',
  额角: 'ejiao',
  眉: 'mei',
  眼尾: 'yanwei',
  眼下: 'yanxia',
  山根: 'shangen',
  鼻梁: 'biliang',
  准头: 'zhuntou',
  鼻翼: 'biyi',
  颧: 'quan',
  人中: 'renzhong',
  唇周: 'chunzhou',
  法令: 'faling',
  地阁: 'dige',
  腮: 'sai',
  面颊: 'mianjia',
}

export interface MoleResult {
  moles: Mole[]
  /** 检测不可用时给出原因，供 unavailable 如实说明 */
  failed: 'too_noisy' | 'roi_too_small' | null
}

export interface EyeBagResult {
  /** 卧蚕隆起：亮脊 + 其下暗沟的落差，0–1 */
  ridge: number
  /**
   * 相对同一张脸颊部起伏的倍数。理由同 NasolabialResult.depthRatio ——
   * 绝对落差里混着光照方向，除掉同脸的平颊基线才有可比性。
   * 0 表示没取到可用基线。
   */
  ridgeRatio: number
  /** 泪堂深陷：眼下带比颊部明显更暗的程度，0–1 */
  hollow: number
}

export interface NasolabialResult {
  /** 纹深：沿线各处的局部暗度中位数，0–1 */
  depth: number
  /**
   * 相对同一张脸颊部平肌肤的倍数。
   *
   * depth 的绝对值受光照硬度、镜头锐度、压缩强度影响很大 ——
   * 同一张脸窗边拍和室内灯下拍能差一倍，拿它去比固定阈值是不可靠的。
   * 这里再取一条**平行于法令、偏外侧落在平颊上**的对照线，测同样的统计量，
   * 相除之后光照与锐度基本抵消，剩下的才是「这道沟比这张脸的普通皮肤深多少」。
   */
  depthRatio: number
  /** 连续性：能测到清晰凹线的采样点占比，0–1 */
  continuity: number
  /** 是否延伸过口角水平线（传统「法令入口」的判定前提） */
  pastMouthCorner: boolean
}

/* ============================================================
   痣 / 斑点
   ============================================================ */

/** 用户在照片上点出来的痣 */
export function moleAt(p: P2, lm: P3[], w: number, h: number): Mole {
  return {
    x: +p.x.toFixed(4),
    y: +p.y.toFixed(4),
    sizeRatio: 0.02,
    contrast: 0.2,
    position: classifyPosition(p, lm, iodPx(lm, w), w, h),
    byUser: true,
  }
}

/** 一张脸上超过这个数，基本可以断定是雀斑、痘或噪点，而不是痣 */
const MAX_PLAUSIBLE_MOLES = 12

/** 痣约占 IOD 的 3%。双眼外眦不到这么多像素时，一颗痣只剩四五个像素，与噪点无从区分 */
const MOLE_MIN_IOD = 170

export interface MoleOptions {
  /** 头发概率图。刘海、鬓角、眉上碎发全是深色小团，不排除就全成了痣 */
  hair?: HairMask | null
  /** 戴眼镜时，眉眼到颧上缘一整片都不看 */
  glasses?: boolean
}

export function detectMoles(img: ImageData, lm: P3[], opts: MoleOptions = {}): MoleResult {
  const iod = iodPx(lm, img.width)
  if (iod < MOLE_MIN_IOD) return { moles: [], failed: 'roi_too_small' }

  const oval = FACE_OVAL.map((i) => pt(lm[i]))
  // 向内收一圈：轮廓边缘混着头发、耳朵与背景，误检最多
  const skin = shrinkPolygon(oval, 0.92)
  const b = bounds(skin)

  const x0 = Math.max(0, Math.floor(b.minX * img.width))
  const x1 = Math.min(img.width - 1, Math.ceil(b.maxX * img.width))
  const y0 = Math.max(0, Math.floor(b.minY * img.height))
  const y1 = Math.min(img.height - 1, Math.ceil(b.maxY * img.height))
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  if (w < 32 || h < 32) return { moles: [], failed: 'roi_too_small' }

  // 灰度 + 积分图：局部均值要在每个像素上算两次，没有积分图会慢一个量级
  const gray = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y + y0) * img.width + (x + x0)) * 4
      gray[y * w + x] = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
    }
  }
  const integral = buildIntegral(gray, w, h)

  // 痣的尺度：小窗取痣本体，大窗取周围肤色作基线
  const rs = Math.max(1, Math.round(iod * 0.008))
  const rl = Math.max(rs + 3, Math.round(iod * 0.05))

  const exclude = exclusionPolys(lm, iod, img.width, img.height)
  if (opts.glasses) exclude.push(eyewearPoly(lm, iod, img.width, img.height))
  const { hair } = opts
  const mask = new Uint8Array(w * h)

  for (let y = rl; y < h - rl; y++) {
    for (let x = rl; x < w - rl; x++) {
      const px = { x: (x + x0) / img.width, y: (y + y0) / img.height }
      if (!pointInPolygon(px, skin)) continue
      if (exclude.some((poly) => pointInPolygon(px, poly))) continue
      if (hair && hairNear(hair, px, (iod * 0.05) / img.width)) continue

      const small = boxMean(integral, w, x - rs, y - rs, x + rs, y + rs)
      const large = boxMean(integral, w, x - rl, y - rl, x + rl, y + rl)
      if (large <= 1) continue
      // 比周围肤色暗 13% 以上才算候选
      if ((large - small) / large > 0.13) mask[y * w + x] = 1
    }
  }

  const blobs = connectedBlobs(mask, w, h)
  const minArea = Math.max(2, Math.round(Math.PI * rs * rs * 0.4))
  const maxArea = Math.round(Math.PI * (iod * 0.035) ** 2)

  const moles: Mole[] = []
  for (const blob of blobs) {
    if (blob.area < minArea || blob.area > maxArea) continue
    const bw = blob.maxX - blob.minX + 1
    const bh = blob.maxY - blob.minY + 1
    // 痣是团状的：长条形（皱纹、镜框、发丝）与稀疏散点都排除
    if (bw / bh > 2.5 || bh / bw > 2.5) continue
    if (blob.area / (bw * bh) < 0.45) continue

    const cx = (blob.sumX / blob.area + x0) / img.width
    const cy = (blob.sumY / blob.area + y0) / img.height
    const around = boxMean(
      integral, w,
      blob.minX - rl, blob.minY - rl, blob.maxX + rl, blob.maxY + rl,
    )
    const inside = boxMean(integral, w, blob.minX, blob.minY, blob.maxX, blob.maxY)

    if (!isIsolated(integral, w, h, blob, inside, rs)) continue

    moles.push({
      x: +cx.toFixed(4),
      y: +cy.toFixed(4),
      sizeRatio: +(Math.max(bw, bh) / iod).toFixed(4),
      contrast: +Math.min(1, (around - inside) / Math.max(around, 1)).toFixed(3),
      position: classifyPosition({ x: cx, y: cy }, lm, iod, img.width, img.height),
    })
  }

  // 满脸「痣」= 雀斑/痘/噪点。这种情况下一个都不报，比报错更诚实
  if (moles.length > MAX_PLAUSIBLE_MOLES) return { moles: [], failed: 'too_noisy' }

  moles.sort((a, b) => b.contrast - a.contrast)
  return { moles: moles.slice(0, 6), failed: null }
}

/**
 * 痣四面都是亮皮肤。鼻孔边、皱纹、发丝、阴影交界都只有一两面亮 ——
 * 实测原来不做这一步时，20 张不同的脸里有 12 张「眉见痣」、10 张「准头见痣」。
 */
function isIsolated(
  integral: Float64Array, w: number, h: number, b: Blob, inside: number, rs: number,
): boolean {
  const cx = b.sumX / b.area
  const cy = b.sumY / b.area
  const R = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2 + rs * 2.5
  let bright = 0
  const N = 16
  for (let k = 0; k < N; k++) {
    const x = Math.round(cx + Math.cos((k / N) * 2 * Math.PI) * R)
    const y = Math.round(cy + Math.sin((k / N) * 2 * Math.PI) * R)
    if (x < rs || y < rs || x >= w - rs || y >= h - rs) return false
    if (boxMean(integral, w, x - rs, y - rs, x + rs, y + rs) > inside * 1.1) bright++
  }
  return bright >= N - 1
}

/** 眉上缘到颧上缘的一整片，镜框、镜腿、反光都在里面 */
function eyewearPoly(lm: P3[], iod: number, w: number, h: number): P2[] {
  const xs = [EYE.left.outer, EYE.right.outer].map((i) => lm[i].x)
  const top = Math.min(...[...BROW.left.all, ...BROW.right.all].map((i) => lm[i].y))
  const bottom = Math.max(lm[EYE.left.lower].y, lm[EYE.right.lower].y) + (iod * 0.42) / h
  const x0 = Math.min(...xs) - (iod * 0.4) / w
  const x1 = Math.max(...xs) + (iod * 0.4) / w
  return [{ x: x0, y: top }, { x: x1, y: top }, { x: x1, y: bottom }, { x: x0, y: bottom }]
}

/**
 * 痣的位置 → 传统宫位名。
 * 按优先级逐个多边形测试：小而具体的区域排前面，面颊兜底。
 */
function classifyPosition(p: P2, lm: P3[], iod: number, w: number, h: number): MolePosition {
  const r = iod / w // 归一化后的 IOD（x 方向）
  const ry = iod / h
  const near = (i: number, kx: number, ky = kx) =>
    Math.abs(p.x - lm[i].x) < r * kx && Math.abs(p.y - lm[i].y) < ry * ky

  if (near(9, 0.22, 0.18)) return '印堂'
  if (near(168, 0.16, 0.14)) return '山根'
  if (near(4, 0.2, 0.16)) return '准头'
  if (near(NOSE.alarLeft, 0.16) || near(NOSE.alarRight, 0.16)) return '鼻翼'
  if (near(6, 0.14, 0.22)) return '鼻梁'
  if (near(2, 0.14, 0.16) || near(164, 0.14, 0.14)) return '人中'

  const browPoly = [...BROW.left.all, ...BROW.right.all]
  if (browPoly.some((i) => near(i, 0.1, 0.12))) return '眉'
  if (near(EYE.left.outer, 0.28, 0.2) || near(EYE.right.outer, 0.28, 0.2)) return '眼尾'
  if (near(EYE.left.lower, 0.2, 0.3) || near(EYE.right.lower, 0.2, 0.3)) return '眼下'

  if (near(MOUTH.cornerLeft, 0.2) || near(MOUTH.cornerRight, 0.2)) return '唇周'
  if (near(MOUTH.upperOuter, 0.35, 0.2) || near(MOUTH.lowerOuter, 0.35, 0.2)) return '唇周'

  // 法令：鼻翼 → 口角连线附近
  for (const [alar, corner] of [
    [NOSE.alarLeft, MOUTH.cornerLeft],
    [NOSE.alarRight, MOUTH.cornerRight],
  ] as const) {
    if (distToSegment(p, pt(lm[alar]), pt(lm[corner])) < r * 0.18) return '法令'
  }

  if (near(152, 0.5, 0.3) || near(199, 0.45, 0.3)) return '地阁'
  if (near(234, 0.25, 0.35) || near(454, 0.25, 0.35)) return '腮'
  if (near(205, 0.3, 0.25) || near(425, 0.3, 0.25)) return '颧'
  if (near(21, 0.3, 0.25) || near(251, 0.3, 0.25)) return '额角'
  if (p.y < lm[9].y) return '额中'
  return '面颊'
}

/** 两侧鼻翼下缘 + 鼻小柱 */
const NOSTRIL_AREA = [64, 98, 97, 2, 326, 327, 294, 19, 218, 438, 239, 459] as const

/** 点集的凸包顶点（逆时针）。inflate 与 pointInPolygon 都要求顶点按边界顺序给 */
function hullIdx(lm: P3[], idxs: readonly number[]): number[] {
  const p = [...idxs].sort((a, b) => lm[a].x - lm[b].x || lm[a].y - lm[b].y)
  const cross = (o: number, a: number, b: number) =>
    (lm[a].x - lm[o].x) * (lm[b].y - lm[o].y) - (lm[a].y - lm[o].y) * (lm[b].x - lm[o].x)
  const half = (list: number[]) => {
    const out: number[] = []
    for (const i of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], i) <= 0) out.pop()
      out.push(i)
    }
    return out.slice(0, -1)
  }
  return [...half(p), ...half(p.reverse())]
}

/** 眼、眉、鼻孔、唇：这些天生就暗，全部排除，否则每张脸都能「测出」几十颗痣 */
function exclusionPolys(lm: P3[], iod: number, w: number, h: number): P2[][] {
  const pad = (idxs: readonly number[], k: number) =>
    inflate(idxs.map((i) => pt(lm[i])), (iod * k) / w, (iod * k) / h)

  return [
    pad([EYE.left.outer, EYE.left.upper, EYE.left.inner, EYE.left.lower], 0.16),
    pad([EYE.right.outer, EYE.right.upper, EYE.right.inner, EYE.right.lower], 0.16),
    pad(hullIdx(lm, BROW.left.all), 0.12),
    pad(hullIdx(lm, BROW.right.all), 0.12),
    pad([MOUTH.cornerLeft, MOUTH.upperOuter, MOUTH.cornerRight, MOUTH.lowerOuter], 0.1),
    // 鼻孔：鼻翼下缘到鼻小柱围成的一片。准头（4）在它上方，不受影响
    pad(hullIdx(lm, NOSTRIL_AREA), 0.04),
  ]
}

/* ============================================================
   卧蚕 / 泪堂（男女宫）
   ============================================================ */

/**
 * 卧蚕是下睑缘下方那道隆起：受光时呈「亮脊 + 其下暗沟」。
 * 泪堂深陷则相反 —— 整条眼下带比颊部更暗。两者各测一个量，分开出具。
 */
export function measureEyeBag(img: ImageData, lm: P3[], side: 'left' | 'right'): EyeBagResult {
  const e = EYE[side]
  const lid = pt(lm[e.lower])
  const inner = pt(lm[e.inner])
  const outer = pt(lm[e.outer])
  const iod = iodPx(lm, img.width)
  const stripH = (iod * 0.13) / img.height
  // 从睫毛根部再往下一点开始。直接从下睑点起算会把睫毛与眼线算成「泪堂暗沟」，
  // 于是人人都是「泪堂深陷」
  const start = lid.y + (iod * 0.045) / img.height

  const rowMean = (yNorm: number): number | null => {
    const y = Math.round(yNorm * img.height)
    if (y < 0 || y >= img.height) return null
    const xa = Math.round(Math.min(inner.x, outer.x) * img.width)
    const xb = Math.round(Math.max(inner.x, outer.x) * img.width)
    const vals: number[] = []
    for (let x = Math.max(0, xa); x <= Math.min(img.width - 1, xb); x++) {
      const i = (y * img.width + x) * 4
      vals.push(0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2])
    }
    return vals.length >= 6 ? median(vals) : null
  }

  const N = 12
  const nil: EyeBagResult = { ridge: 0, ridgeRatio: 0, hollow: 0 }

  /** 从 y0 起向下取一段的亮度剖面，返回「峰谷落差 ÷ 峰值」 */
  const reliefAt = (y0: number): number | null => {
    const profile: number[] = []
    for (let k = 0; k <= N; k++) {
      const v = rowMean(y0 + (stripH * k) / N)
      if (v === null) return null
      profile.push(v)
    }
    let peakIdx = 0
    for (let k = 1; k <= Math.floor(N / 2); k++) if (profile[k] > profile[peakIdx]) peakIdx = k
    let troughIdx = peakIdx
    for (let k = peakIdx; k <= N; k++) if (profile[k] < profile[troughIdx]) troughIdx = k
    const peak = profile[peakIdx]
    return peak > 1 ? Math.max(0, (peak - profile[troughIdx]) / peak) : 0
  }

  const ridge = reliefAt(start)
  if (ridge === null) return nil

  // 对照：再往下一整条带，那里是平颊，同样算峰谷落差 —— 光照方向的影响两边一样
  const control = reliefAt(start + stripH * 1.6)
  const ridgeRatio = control === null ? 0 : ridge / Math.max(control, 0.02)

  const cheek = rowMean(start + stripH * 1.9)
  const bandMin = Math.min(
    ...Array.from({ length: N + 1 }, (_, k) => rowMean(start + (stripH * k) / N) ?? Infinity),
  )
  const hollow = cheek && cheek > 1 && Number.isFinite(bandMin)
    ? Math.max(0, (cheek - bandMin) / cheek)
    : 0

  return {
    ridge: +Math.min(1, ridge).toFixed(3),
    ridgeRatio: +Math.min(20, ridgeRatio).toFixed(2),
    hollow: +Math.min(1, hollow).toFixed(3),
  }
}

/* ============================================================
   法令纹
   ============================================================ */

/** 法令的走向：鼻翼 → 颊沟 → 口角外侧 → 颏旁。沟在口角**外侧**，不是鼻翼到口角的直线 */
const FOLD_PATH = {
  left: [358, 423, 426, 436, 432],
  right: [129, 203, 206, 216, 212],
} as const

/**
 * 沿法令走向逐点横扫，找「两边都亮、中间一道暗」的沟。
 *
 * 旧版沿鼻翼到口角的直线扫、窗口又窄：深法令正好落在窗外、落进了拿来对照的那条线里，
 * 于是法令越深，算出来的倍数越小 —— 一位法令极深的长者被判成「法令浅淡」。
 *
 * 现在：路径用网格上颊沟那几个点；暗度取「沟底 vs 两侧较暗的那一侧」，
 * 单边的阴影渐变因此不算沟；相邻两点的沟底必须连得上，才算同一道纹。
 */
export function measureNasolabial(
  img: ImageData,
  lm: P3[],
  side: 'left' | 'right',
): NasolabialResult {
  const nil: NasolabialResult = { depth: 0, depthRatio: 0, continuity: 0, pastMouthCorner: false }
  const iod = iodPx(lm, img.width)
  if (iod < 60) return nil

  const px = (i: number): P2 => ({ x: lm[i].x * img.width, y: lm[i].y * img.height })
  const path = FOLD_PATH[side].map(px)
  const cornerY = px(side === 'left' ? MOUTH.cornerLeft : MOUTH.cornerRight).y
  const midX = px(NOSE.tip).x

  /** 小方块均值，压掉毛孔与压缩噪点 */
  const q = Math.max(1, Math.round(iod * 0.006))
  const gray = (x: number, y: number): number | null => {
    const cx = Math.round(x)
    const cy = Math.round(y)
    if (cx < q || cy < q || cx >= img.width - q || cy >= img.height - q) return null
    let sum = 0
    let n = 0
    for (let yy = cy - q; yy <= cy + q; yy++) {
      for (let xx = cx - q; xx <= cx + q; xx++) {
        const i = (yy * img.width + xx) * 4
        sum += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
        n++
      }
    }
    return sum / n
  }

  const M = 14
  const scan = (outward: number) => {
    const rows: { d: number; at: number; y: number }[] = []
    for (let s = 0; s < path.length - 1; s++) {
      const a = path[s]
      const b = path[s + 1]
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1
      let nx = -(b.y - a.y) / L
      let ny = (b.x - a.x) / L
      // 法向统一指向脸外侧
      if ((a.x + nx - midX) * Math.sign(a.x - midX) < Math.abs(a.x - midX)) {
        nx = -nx
        ny = -ny
      }
      for (let k = s === 0 ? 2 : 0; k < 6; k++) {
        const t = k / 6
        const ox = a.x + (b.x - a.x) * t + nx * iod * outward
        const oy = a.y + (b.y - a.y) * t + ny * iod * outward
        const v: number[] = []
        for (let j = -M; j <= M; j++) {
          const g = gray(ox + nx * iod * 0.13 * (j / M), oy + ny * iod * 0.13 * (j / M))
          if (g !== null) v.push(g)
        }
        if (v.length < 2 * M + 1) continue
        let best = { d: 0, at: 0 }
        for (let j = 3; j <= 2 * M - 3; j++) {
          const wall = Math.min(Math.max(...v.slice(0, j)), Math.max(...v.slice(j + 1)))
          const d = wall > 1 ? (wall - v[j]) / wall : 0
          if (d > best.d) best = { d, at: j }
        }
        rows.push({ ...best, y: oy })
      }
    }
    return rows
  }

  const main = scan(0)
  if (main.length < 8) return nil
  const joined = main.filter((r, i) => {
    if (r.d < 0.05) return false
    const near = (o?: { d: number; at: number }) => o && o.d >= 0.05 && Math.abs(o.at - r.at) <= 5
    return Boolean(near(main[i - 1]) || near(main[i + 1]))
  })
  // 对照：再往外的平颊，同样的算法，量的是这张照片本身的皮肤纹理与噪点
  const control = scan(0.3)
  const base = control.length >= 6 ? median(control.map((r) => r.d)) : null

  const depth = median(main.map((r) => r.d))
  const below = main.filter((r) => r.y > cornerY)
  return {
    depth: +Math.min(1, depth).toFixed(3),
    depthRatio: base === null ? 0 : +Math.min(20, depth / Math.max(base, 0.012)).toFixed(2),
    continuity: +(joined.length / main.length).toFixed(3),
    pastMouthCorner:
      below.length >= 3 && below.filter((r) => joined.includes(r)).length / below.length >= 0.6,
  }
}

/* ============================================================
   眼镜
   ============================================================ */

/**
 * 有没有戴（有框）眼镜，0–1。
 *
 * 看两处：鼻梁上横过的镜桥、眼睛下方的下框。裸脸上这两处都是平滑过渡，
 * 有框就是一道「两边亮、中间暗」的窄沟。无框与极细的金属框认不出来 ——
 * 所以界面上另留了一个让用户自己点的开关。
 */
export function eyewearScore(img: ImageData, lm: P3[]): number {
  const iod = iodPx(lm, img.width)
  if (iod < 50) return 0
  const px = (i: number): P2 => ({ x: lm[i].x * img.width, y: lm[i].y * img.height })
  const half = Math.max(1, Math.round(iod * 0.03))

  /** 从 a 到 b 的剖面上最深的一道窄沟 */
  const valley = (a: P2, b: P2): number => {
    const N = 36
    const v: number[] = []
    for (let k = 0; k <= N; k++) {
      const x = a.x + ((b.x - a.x) * k) / N
      const y = Math.round(a.y + ((b.y - a.y) * k) / N)
      let sum = 0
      let n = 0
      for (let xx = Math.round(x) - half; xx <= Math.round(x) + half; xx++) {
        if (xx < 0 || y < 0 || xx >= img.width || y >= img.height) continue
        const i = (y * img.width + xx) * 4
        sum += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
        n++
      }
      if (n) v.push(sum / n)
    }
    let best = 0
    for (let j = 2; j < v.length - 2; j++) {
      const wall = Math.min(Math.max(...v.slice(Math.max(0, j - 12), j)), Math.max(...v.slice(j + 1, j + 13)))
      best = Math.max(best, wall > 1 ? (wall - v[j]) / wall : 0)
    }
    return best
  }

  const bridge = valley(px(9), px(195))
  const rims = (['left', 'right'] as const).map((s) => {
    const lid = px(EYE[s].lower)
    return valley(
      { x: lid.x, y: lid.y + iod * 0.06 },
      { x: lid.x, y: lid.y + iod * 0.5 },
    )
  })
  return +((bridge + Math.min(...rims)) / 2).toFixed(3)
}

/* ============================================================
   小工具
   ============================================================ */

const pt = (p: P3 | P2): P2 => ({ x: p.x, y: p.y })

function iodPx(lm: P3[], width: number): number {
  const [a, b] = IOD_PAIR
  return Math.abs(lm[a].x - lm[b].x) * width
}

function buildIntegral(gray: Float32Array, w: number, h: number): Float64Array {
  const s = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let rowSum = 0
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x]
      s[(y + 1) * (w + 1) + (x + 1)] = s[y * (w + 1) + (x + 1)] + rowSum
    }
  }
  return s
}

/** 闭区间 [x0,x1]×[y0,y1] 的均值 */
function boxMean(
  integral: Float64Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const W = w + 1
  const a = Math.max(0, x0)
  const b = Math.max(0, y0)
  const c = Math.min(w - 1, x1)
  const d = Math.min(integral.length / W - 2, y1)
  if (c < a || d < b) return 0
  const sum =
    integral[(d + 1) * W + (c + 1)] -
    integral[b * W + (c + 1)] -
    integral[(d + 1) * W + a] +
    integral[b * W + a]
  return sum / ((c - a + 1) * (d - b + 1))
}

interface Blob {
  area: number
  sumX: number
  sumY: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** 四连通分量。用显式栈而不是递归 —— 大团块会把调用栈打爆 */
function connectedBlobs(mask: Uint8Array, w: number, h: number): Blob[] {
  const seen = new Uint8Array(w * h)
  const blobs: Blob[] = []
  const stack: number[] = []

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    stack.length = 0
    stack.push(start)
    seen[start] = 1
    const blob: Blob = {
      area: 0, sumX: 0, sumY: 0,
      minX: w, maxX: 0, minY: h, maxY: 0,
    }

    while (stack.length) {
      const idx = stack.pop()!
      const x = idx % w
      const y = (idx - x) / w
      blob.area++
      blob.sumX += x
      blob.sumY += y
      if (x < blob.minX) blob.minX = x
      if (x > blob.maxX) blob.maxX = x
      if (y < blob.minY) blob.minY = y
      if (y > blob.maxY) blob.maxY = y

      if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack.push(idx - 1) }
      if (x < w - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack.push(idx + 1) }
      if (y > 0 && mask[idx - w] && !seen[idx - w]) { seen[idx - w] = 1; stack.push(idx - w) }
      if (y < h - 1 && mask[idx + w] && !seen[idx + w]) { seen[idx + w] = 1; stack.push(idx + w) }
    }
    blobs.push(blob)
  }
  return blobs
}

function centroid(poly: P2[]): P2 {
  const n = poly.length || 1
  return {
    x: poly.reduce((s, p) => s + p.x, 0) / n,
    y: poly.reduce((s, p) => s + p.y, 0) / n,
  }
}

/** 向质心收缩，用来把轮廓边缘（头发、耳、背景）排除在外 */
function shrinkPolygon(poly: P2[], k: number): P2[] {
  const c = centroid(poly)
  return poly.map((p) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }))
}

/** 向外膨胀一圈，用于生成排除区 */
function inflate(poly: P2[], padX: number, padY: number): P2[] {
  const c = centroid(poly)
  return poly.map((p) => {
    const vx = p.x - c.x
    const vy = p.y - c.y
    const n = Math.hypot(vx, vy) || 1
    return { x: p.x + (vx / n) * padX, y: p.y + (vy / n) * padY }
  })
}

function distToSegment(p: P2, a: P2, b: P2): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const len2 = vx * vx + vy * vy
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2))
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t))
}
