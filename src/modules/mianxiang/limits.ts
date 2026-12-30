/**
 * 这一张照片上，哪些项目不该下判断，以及为什么。
 *
 * 判据来自复测：拿同一个人的多张照片量同一项，看「人与人的差别」占总波动多少。
 * 122 张公开人脸里（15 组同人多张）——
 *   · 口角、口宽、左右对称：几乎全是照片之间的波动（占比 ≤ 0.1），等于掷骰子
 *   · 眉尾聚散：同一人两张照片结论相同的机会（40%），不比随便两个人高
 *   · 笑起来时：鼻翼变宽、法令人人都有、卧蚕被颧肌推出来、脸颊鼓起显得肉厚
 * 与其给一句随照片变的断语，不如直说「这项看不准」。
 *
 * ⚠️ 纯函数。
 */

export interface Limit {
  /** 中性名称，不带判断 —— 「口角」而不是「口角上扬」 */
  label: string
  detail: string
}

export type Limits = Record<string, Limit>

export interface LimitInput {
  blendshapes?: { categoryName: string; score: number }[]
  glasses?: boolean
  yaw?: number
}

export const SMILE = 0.3

export function smileOf(blendshapes: LimitInput['blendshapes']): number {
  const s = (n: string) => blendshapes?.find((b) => b.categoryName === n)?.score ?? 0
  return Math.max(s('mouthSmileLeft'), s('mouthSmileRight'))
}

export function faceLimits({ blendshapes, glasses, yaw = 0 }: LimitInput): Limits {
  const s = (n: string) => blendshapes?.find((b) => b.categoryName === n)?.score ?? 0
  const out: Limits = {}
  const add = (id: string, label: string, detail: string) => {
    out[id] ??= { label, detail }
  }

  const drift = '同一个人换一张照片，这项结果常常就变了，暂时不下判断'
  add('face.mouth.corner', '口角', drift)
  add('face.mouth.width', '口形宽窄', drift)
  add('face.symmetry', '五官对称', drift)
  add('face.brow.tail', '眉尾聚散', drift)

  if (glasses) {
    const d = '戴着眼镜，镜框会被误当成眉毛或眼下的阴影。摘下眼镜再拍就能看'
    add('face.brow.density', '眉毛浓淡', d)
    add('face.brow.tail', '眉尾聚散', d)
    add('face.palace.nannv', '卧蚕与泪堂', d)
  }
  if (smileOf(blendshapes) > SMILE) {
    const d = '你在笑，笑容会改变这个部位的形状。表情放松再拍就能看'
    add('face.mouth.philtrum', '人中', d)
    add('face.mouth.lip', '唇厚薄', d)
    add('face.nose.alar', '鼻翼', d)
    add('face3d.boneFlesh', '骨肉多寡', d)
    add('face.palace.nannv', '卧蚕与泪堂', d)
  }
  if (s('jawOpen') > 0.25) {
    const d = '嘴张着，下巴和嘴唇的比例都不准。合上嘴再拍就能看'
    add('face.mouth.lip', '唇厚薄', d)
    add('face.threeCourts', '三停', d)
  }
  if (s('browInnerUp') > 0.5 || s('browOuterUpLeft') > 0.5 || s('browOuterUpRight') > 0.5) {
    add('face.palace.tianzhai', '眉眼间距', '眉毛抬着，眉眼间距被拉大了。放松眉头再拍就能看')
  }
  if (Math.max(s('browDownLeft'), s('browDownRight')) > 0.3) {
    const d = '眉头压低，眉眼与印堂都比平时紧。放松眉头再拍就能看'
    add('face.palace.tianzhai', '眉眼间距', d)
    add('face.palace.mingGong', '印堂宽窄', d)
  }
  if (Math.abs(yaw) > 18) {
    const d = `脸侧了 ${Math.abs(yaw).toFixed(0)}°，轮廓只看得到一边。正对镜头再拍就能看`
    add('face.shape', '脸型', d)
    add('face.fiveElements', '五形', d)
    add('face.fiveEye', '五眼', d)
  }
  return out
}

/** 命中的限制；`face.threeCourts` 这类前缀管住它下面所有条目 */
export function limitFor(limits: Limits, id: string): Limit | undefined {
  if (limits[id]) return limits[id]
  const key = Object.keys(limits).find((k) => id.startsWith(`${k}.`))
  return key ? limits[key] : undefined
}

const NEUTRAL: Record<string, string> = {
  'face.threeCourts': '三停',
  'face.fiveEye': '五眼',
  'face.innerGap': '两眼间距',
  'face.brow.length': '眉长',
  'face.brow.shape': '眉形',
  'face.brow.density': '眉毛浓淡',
  'face.brow.tail': '眉尾聚散',
  'face.palace.mingGong': '印堂宽窄',
  'face.palace.caibo': '准头',
  'face.palace.tianzhai': '眉眼间距',
  'face.palace.nannv': '卧蚕与泪堂',
  'face.eye.shape': '眼形',
  'face.eye.openness': '眼神',
  'face.eye.sclera': '眼白',
  'face.nose.bridge': '鼻梁',
  'face.nose.root': '山根',
  'face.nose.alar': '鼻翼',
  'face.mouth.width': '口形宽窄',
  'face.mouth.corner': '口角',
  'face.mouth.lip': '唇厚薄',
  'face.mouth.philtrum': '人中',
  'face.symmetry': '五官对称',
  'face.complexion': '气色',
  'face.fiveElements': '五形',
  'face.shape': '脸型',
  'face.nasolabial': '法令纹',
  'face.mole': '痣',
}

/** 只说部位、不带判断的名称 */
export function neutralLabel(id: string): string | undefined {
  return NEUTRAL[id] ?? Object.entries(NEUTRAL).find(([k]) => id.startsWith(`${k}.`))?.[1]
}
