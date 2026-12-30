import { useEffect, useState, type RefObject } from 'react'
import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import { makeCanvas2D, meanLuminance } from '@/core/image'
import { liveHint, type LiveHint } from '@/core/liveGuide'
import { eulerFromMatrix } from '@/mediapipe/detect'
import { glanceFace } from '@/mediapipe/faceFinder'
import { getDetector } from '@/mediapipe/loader'

const EDGE = 480
/** 两次之间至少歇这么久；慢手机上歇得更久，不能让取景画面卡顿 */
const REST_MS = 350

/**
 * 取景时边看边提示。拿不到模型或中途出错就返回 null，
 * 界面退回固定文案 —— 提示是锦上添花，绝不能挡住拍照。
 */
export function useLiveHint(video: RefObject<HTMLVideoElement | null>, active: boolean): LiveHint | null {
  const [hint, setHint] = useState<LiveHint | null>(null)

  useEffect(() => {
    if (!active) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined

    void (async () => {
      const det = (await getDetector('face')) as FaceLandmarker
      const tick = () => {
        const v = video.current
        if (!alive || !v?.videoWidth) return
        const t0 = performance.now()
        const s = EDGE / Math.max(v.videoWidth, v.videoHeight)
        const { canvas, ctx } = makeCanvas2D(
          Math.round(v.videoWidth * s),
          Math.round(v.videoHeight * s),
          { willReadFrequently: true },
        )
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const face = glanceFace(det, canvas)
        setHint(
          liveHint({
            landmarks: face?.landmarks ?? null,
            width: canvas.width,
            height: canvas.height,
            luminance: meanLuminance(ctx.getImageData(0, 0, canvas.width, canvas.height)),
            pose: face?.transformMatrix ? eulerFromMatrix(face.transformMatrix) : null,
          }),
        )
        timer = setTimeout(tick, Math.max(REST_MS, (performance.now() - t0) * 3))
      }
      tick()
    })().catch(() => {
      if (alive) setHint(null)
    })

    return () => {
      alive = false
      clearTimeout(timer)
      setHint(null)
    }
  }, [active, video])

  return hint
}
