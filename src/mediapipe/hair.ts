/**
 * 头发分割：给面相找真实发际线，也用来认刘海、避开发丝。
 *
 * 模型 0.8 MB，随站点一起发布（public/models），不依赖外部域名。
 * 来源：Google MediaPipe HairSegmenter，Apache-2.0，
 * sha256 2628cf3ce5f695f604cbea2841e00befcaa3624bf80caf3664bef2656d59bf84
 */

import type { ImageSegmenter } from '@mediapipe/tasks-vision'
import type { HairMask } from '@/modules/mianxiang/hairline'
import { getFileset } from './loader'

const URL = `${import.meta.env.BASE_URL}models/hair_segmenter.tflite`.replace(/\/{2,}/g, '/')

let segmenter: Promise<ImageSegmenter> | null = null

function getSegmenter(): Promise<ImageSegmenter> {
  segmenter ??= (async () => {
    const [{ ImageSegmenter }, fileset, res] = await Promise.all([
      import('@mediapipe/tasks-vision'),
      getFileset(),
      fetch(URL),
    ])
    if (!res.ok) throw new Error(`hair model ${res.status}`)
    return ImageSegmenter.createFromOptions(fileset as never, {
      baseOptions: { modelAssetBuffer: new Uint8Array(await res.arrayBuffer()), delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    })
  })().catch((e) => {
    segmenter = null
    throw e
  })
  return segmenter
}

/** 拿不到就返回 null：额头那一项改为「看不清」，其余照常 —— 绝不因此挡住整份报告 */
export async function segmentHair(bitmap: ImageBitmap): Promise<HairMask | null> {
  try {
    const s = await getSegmenter()
    const r = s.segment(bitmap)
    const m = r.confidenceMasks?.at(-1)
    if (!m) return null
    const f = m.getAsFloat32Array()
    const data = new Uint8Array(f.length)
    for (let i = 0; i < f.length; i++) data[i] = Math.round(f[i] * 255)
    const out = { width: m.width, height: m.height, data }
    r.close()
    return out
  } catch {
    return null
  }
}
