/**
 * 暗谷响应：掌纹是比周围暗的细谷。
 *
 * 用高斯平滑后的二阶导（Hessian）最大特征值，三个尺度取最大。
 * 先做局部对比归一，所以阴影与肤色深浅影响不大。
 */

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3)
  const k = new Float32Array(2 * r + 1)
  let sum = 0
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma))
  for (let i = 0; i < k.length; i++) k[i] /= sum
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0
      for (let i = -r; i <= r; i++) v += src[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r]
      tmp[y * w + x] = v
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0
      for (let i = -r; i <= r; i++) v += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r]
      out[y * w + x] = v
    }
  }
  return out
}

/** @returns 与图同大的响应，约 0–1；1 相当于掌心里最清楚的那 2% */
export function valleyResponse(gray: Float32Array, w: number, h: number, inside: Uint8Array): Float32Array {
  // 掌外填成掌内的平均，免得手的轮廓冒出一圈强响应
  let sum = 0
  let n = 0
  for (let i = 0; i < gray.length; i++) if (inside[i]) { sum += gray[i]; n++ }
  const mean = n ? sum / n : 128
  const g = new Float32Array(gray.length)
  const m = new Float32Array(gray.length)
  for (let i = 0; i < g.length; i++) {
    m[i] = inside[i]
    g[i] = inside[i] ? gray[i] - mean : 0
  }
  const bg = blur(g, w, h, 14)
  const bw = blur(m, w, h, 14)
  const d = new Float32Array(g.length)
  for (let i = 0; i < d.length; i++) d[i] = inside[i] ? g[i] - bg[i] / Math.max(0.05, bw[i]) : 0
  const sq = blur(d.map((v) => v * v), w, h, 20)
  for (let i = 0; i < d.length; i++) d[i] /= Math.sqrt(sq[i] / Math.max(0.05, bw[i])) + 2

  const out = new Float32Array(g.length)
  for (const s of [2, 3, 4]) {
    const b = blur(d, w, h, s)
    const k = s * s
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (!inside[i]) continue
        const xx = b[i - 1] - 2 * b[i] + b[i + 1]
        const yy = b[i - w] - 2 * b[i] + b[i + w]
        const xy = (b[i - w - 1] - b[i - w + 1] - b[i + w - 1] + b[i + w + 1]) / 4
        const v = k * ((xx + yy) / 2 + Math.hypot((xx - yy) / 2, xy))
        if (v > out[i]) out[i] = v
      }
    }
  }
  const vals: number[] = []
  for (let i = 0; i < out.length; i += 5) if (inside[i]) vals.push(out[i])
  vals.sort((a, b) => a - b)
  const top = vals[Math.floor(vals.length * 0.98)] || 1
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i] / top)
  return out
}
