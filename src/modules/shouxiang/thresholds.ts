/**
 * 手相判线。
 *
 * 来自 21 张公开手掌照（7 只手，其中两只各有 10 张、5 张）与 4 张用户实拍的实测：
 * 中间一档取手与手之间的中部，且宽过同一只手换张照片的波动。
 *
 * ⚠️ 只有 7 只手，人数更少。这里的线只够把明显的两头分出来，
 * 拿到更多真手后应当重算。不许为了让某一只手「读对」去挪线。
 */

import type { BandSpec } from '@/core/band'

export const T = {
  /** 掌宽（食指根—小指根）÷ 掌长（腕—中指根）。掌面正对镜头时量。
   * 同一个人两只手也会量出 0.58 与 0.65（拍摄角度），中间必须宽过这个差 */
  palmAspect: { veryLo: 0.53, lo: 0.57, hi: 0.69, veryHi: 0.73 } satisfies BandSpec,
  /** 中指长 ÷ 掌长 */
  fingerPalm: { veryLo: 0.74, lo: 0.79, hi: 0.9, veryHi: 0.96 } satisfies BandSpec,
  /** 小指尖比无名指第一节高出多少（÷ 无名指长），一般是负的 */
  pinky: { veryLo: -0.27, lo: -0.21, hi: -0.08, veryHi: -0.02 } satisfies BandSpec,

  /**
   * 生命线末端。多数手量到 0.86 上下，同一只手波动 0.067，比手与手之间（0.054）还大，
   * 所以只有真正的两头才说长短，其余都是适中
   */
  lifeEnd: { veryLo: 0.54, lo: 0.6, hi: 0.95, veryHi: 0.98 } satisfies BandSpec,
  /** 智慧线下落。同一只手波动 0.024 */
  headDrop: { veryLo: 0.05, lo: 0.085, hi: 0.145, veryHi: 0.18 } satisfies BandSpec,
  /** 智慧线末端。同一只手波动 0.045 */
  headEnd: { veryLo: 0.5, lo: 0.55, hi: 0.69, veryHi: 0.74 } satisfies BandSpec,
  /** 感情线末端高低，越大越靠近指根。同一只手波动 0.013 */
  heartRise: { veryLo: 0.75, lo: 0.785, hi: 0.825, veryHi: 0.86 } satisfies BandSpec,
  /** 智慧线与感情线间距。同一只手波动 0.011 */
  gap: { veryLo: 0.08, lo: 0.105, hi: 0.142, veryHi: 0.165 } satisfies BandSpec,

  /** 沿线清晰度低于此，视为没看清。纯噪点与糊掉的照片都在 0.5 以下 */
  clarity: 0.65,
  /** 主线以外的细纹，要更清楚才敢说「像是有」。0.65 上下会把手掌轮廓认成旅行线 */
  extra: 0.7,
  /** 掌面偏离镜头超过这个角度，长短比例就不能信（实测 10° 内同一只手才稳） */
  tilt: 10,
} as const
