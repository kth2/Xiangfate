/**
 * 取景时的实时提示：一次只说一件最该改的事。
 *
 * 拍完再说「没认出来」已经晚了 —— 距离、光线、角度这些，按快门之前就能改。
 */

import { boundsOf, faceRoll, type Pt } from './faceCrop'

export interface LiveHint {
  ok: boolean
  text: string
}

export interface LiveInput {
  /** 归一化坐标；没看到脸给 null */
  landmarks: Pt[] | null
  width: number
  height: number
  /** 画面平均亮度 0–255 */
  luminance: number
  pose?: { yaw: number; pitch: number } | null
}

/**
 * 门槛要比 core/quality 略严：这里说了「可以拍」，拍完就不该再嫌脸小、嫌角度偏。
 */
export function liveHint({ landmarks, width, height, luminance, pose }: LiveInput): LiveHint {
  const no = (text: string): LiveHint => ({ ok: false, text })
  if (luminance < 40) return no('太暗了，换个亮一点的地方')
  if (!landmarks) return no('还没看到脸，正对镜头，靠近一点')

  const b = boundsOf(landmarks)
  if (b.w > 0.85 || b.y0 < 0.01 || b.y1 > 0.99 || b.x0 < 0 || b.x1 > 1) {
    return no('退后一点，让额头和下巴都进来')
  }
  if ((b.w * width) / Math.min(width, height) < 0.38) return no('再靠近一点')
  if (Math.abs(b.cx - 0.5) > 0.18) return no('把脸挪到中间')
  if (pose && Math.abs(pose.yaw) > 14) return no('脸转正，看着镜头')
  if (pose && Math.abs(pose.pitch) > 14) return no('手机举到和眼睛一样高')
  if (Math.abs(faceRoll(landmarks.map((p) => ({ x: p.x * width, y: p.y * height })))) > 9) {
    return no('头摆正一点')
  }
  return { ok: true, text: '很好，保持不动，可以拍了' }
}
