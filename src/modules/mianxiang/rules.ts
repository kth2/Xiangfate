/**
 * 面相：度量 → FeatureItem。
 *
 * 这里是「数值先行，术语其次」原则的落点：先有可复现的几何数值，
 * 再映射到传统术语，evidence 里必须带上具体数字。
 *
 * ⚠️ meaning 文案按 docs/07 的硬边界写：不含寿夭断言、疾病指向、性别刻板、身材贬损。
 * 除此之外**照相书原意写**——忌相就是忌相，六亲缘薄就是六亲缘薄，不作好听的改写。
 */

import {
  applyMargin,
  computeConfidence,
  partitionByConfidence,
  round,
  toBand,
  type BandSpec,
  type DraftFeature,
} from '@/core/band'
import type {
  Classic,
  FaceShape,
  FeatureCategory,
  FiveElement,
  MianxiangDerived,
  Palace,
  UnavailableItem,
} from '@/core/types'
import type { ComplexionResult } from '@/core/color'
import { MOLE_SLUG, type EyeBagResult, type MolePosition, type MoleResult, type NasolabialResult } from './marks'
import type { FaceMetrics, Side } from './metrics'
import { limitFor, neutralLabel, type Limits } from './limits'
import { CONTOUR_NORM, COURT_DEV, COURT_TYPICAL, T } from './thresholds'

export interface RuleInput {
  m: FaceMetrics
  qualityFactor: number
  complexionFactor: number
  detectorScore: number
  complexion: ComplexionResult | null
  /** 眉毛像素度量，无图像时为 null */
  browPixels: Record<Side, { density: number; tailDispersion: number }> | null
  /** 额头是否被头发遮挡 —— 影响上停可信度 */
  foreheadOccluded: boolean
  /** 痣/斑检测结果，无图像时为 null */
  moles: MoleResult | null
  /** 卧蚕/泪堂，左右各一 */
  eyeBags: Record<Side, EyeBagResult> | null
  /** 法令纹，左右各一 */
  nasolabial: Record<Side, NasolabialResult> | null
  /** 这张照片上不该下判断的项目 */
  limits?: Limits
  /** 发际伸出画面，上停只知道「至少这么长」 */
  courtIsLowerBound?: boolean
  smiling?: boolean
  /** 痣是用户逐颗确认过的 */
  molesConfirmed?: boolean
}

export interface RuleOutput {
  features: import('@/core/types').FeatureItem[]
  unavailable: UnavailableItem[]
  derived: MianxiangDerived
}

/** 两侧取均值，减少单侧噪声 */
const bilateral = (l: number, r: number) => (l + r) / 2

export function applyFaceRules(input: RuleInput): RuleOutput {
  const { m, qualityFactor, complexionFactor, detectorScore, complexion, browPixels } = input
  const { moles, eyeBags, nasolabial, limits = {} } = input
  const drafts: DraftFeature[] = []
  const unavailable: UnavailableItem[] = []

  const conf = (method: Parameters<typeof computeConfidence>[2], q = qualityFactor) =>
    computeConfidence(q, detectorScore, method)

  const push = (
    id: string,
    category: FeatureCategory,
    label: string,
    band: DraftFeature['band'],
    value: string | number,
    status: DraftFeature['status'],
    confidence: number,
    evidence: string,
    meaning: string,
    source: Classic | null,
    /** 该项的分档区间。给了就顺带算判线余量，贴线时压低置信度并在证据里说明 */
    spec?: BandSpec,
  ) => drafts.push(applyMargin(
    { id, category, label, band, value, status, confidence, evidence, meaning, source },
    spec,
  ))

  /* ============ 三停 ============ */
  const c = m.threeCourts
  // 发际线取自网格顶端，本就不准；被头发遮挡时进一步下调
  const courtConf = conf(c.real > 0.5 ? 'contour' : 'meshHairline', input.foreheadOccluded ? qualityFactor * 0.8 : qualityFactor)
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`
  const courtsStr = `${pct(c.upper)} : ${pct(c.middle)} : ${pct(c.lower)}`

  const real = c.real > 0.5
  const typical = `多数人约 ${pct(COURT_TYPICAL.upper)} : ${pct(COURT_TYPICAL.middle)} : ${pct(COURT_TYPICAL.lower)}`
  const dominant = (['upper', 'middle', 'lower'] as const).reduce((a, b) => (c.dev[a] >= c.dev[b] ? a : b))
  const balanced = c.maxDiff <= T.courtBalanceTol && !input.courtIsLowerBound
  if (balanced) {
    push(
      'face.threeCourts.balance', '三停', '三停平均', 'balanced', courtsStr, 'measured', courtConf,
      real
        ? `三停 ${courtsStr}，与${typical}相近`
        : `上停 ${pct(c.upper)}，中停 ${pct(c.middle)}，下停 ${pct(c.lower)}，两两差值均不超过 ${pct(T.courtBalanceTol)}`,
      '一生运势平稳，各阶段无显著起落', '麻衣神相',
    )
  } else {
    const CFG = {
      upper: { label: '天庭饱满', meaning: '早年得势，偏思虑型，学习与规划见长', src: '麻衣神相' as Classic },
      middle: { label: '中停丰隆', meaning: '中年主运，意志与执行力居优', src: '神相全编' as Classic },
      lower: { label: '地阁方圆', meaning: '晚运厚实，重根基与长期积累', src: '麻衣神相' as Classic },
    }
    const cfg = CFG[dominant]
    push(
      `face.threeCourts.${dominant}`, '三停', cfg.label, 'high', courtsStr, 'measured', courtConf,
      real
        ? `${dominant === 'upper' ? '上' : dominant === 'middle' ? '中' : '下'}停占 ${input.courtIsLowerBound ? '至少 ' : ''}${pct(c[dominant])}，长过${typical}`
        : `${dominant === 'upper' ? '上' : dominant === 'middle' ? '中' : '下'}停占 ${pct(c[dominant])}，为三停之最（三停 ${courtsStr}）`,
      cfg.meaning, cfg.src,
    )
    const weakest = (['upper', 'middle', 'lower'] as const).reduce((a, b) => (c.dev[a] <= c.dev[b] ? a : b))
    // 上停只知道下限时，另两停的占比也只是上限，不拿来说「偏窄」
    if (!input.courtIsLowerBound && (real ? c.dev[weakest] <= -COURT_DEV : c[weakest] <= T.court.lo)) {
      const WCFG = {
        upper: { label: '上停偏窄', meaning: '传统主早年少荫庇，祖业父荫薄，须自立门户' },
        middle: { label: '中停平和', meaning: '传统主中年运势平平，进取之力稍逊，宜借外缘' },
        lower: { label: '下停偏窄', meaning: '传统主晚运偏薄，根基不厚，须早作积蓄' },
      }
      push(
        `face.threeCourts.${weakest}Weak`, '三停', WCFG[weakest].label, 'low', pct(c[weakest]),
        'measured', courtConf,
        `${weakest === 'upper' ? '上' : weakest === 'middle' ? '中' : '下'}停仅占 ${pct(c[weakest])}，${real ? `短于多数人的 ${pct(COURT_TYPICAL[weakest])}` : `低于均衡线 ${pct(T.court.lo)}`}`,
        WCFG[weakest].meaning, '柳庄相法',
      )
    }
  }

  /* ============ 五眼 ============ */
  const fiveBand = toBand(m.fiveEye, T.fiveEye)
  push(
    'face.fiveEye', '五眼',
    fiveBand === 'balanced' ? '五眼匀称' : fiveBand === 'high' || fiveBand === 'very_high' ? '面阔眼秀' : '眼大面秀',
    fiveBand, round(m.fiveEye), 'measured', conf('geometry'),
    `脸宽为单眼宽的 ${m.fiveEye.toFixed(2)} 倍（传统「五眼」以 5.0 为匀称）`,
    fiveBand === 'balanced'
      ? '五官格局端正，与人相处顺畅'
      : fiveBand === 'high' || fiveBand === 'very_high'
        ? '格局开阔，长于统观全局；然失于粗疏，细处不耐烦'
        : '面窄眼大，传统主气量偏局促、易为小事所困，然感受敏锐',
    '麻衣神相',
    T.fiveEye,
  )

  const gapBand = toBand(m.innerGap, T.innerGap)
  push(
    'face.innerGap', '五眼',
    gapBand === 'balanced' ? '两眼间距适中' : gapBand === 'low' || gapBand === 'very_low' ? '眼距紧凑' : '眼距开阔',
    gapBand, round(m.innerGap), 'measured', conf('geometry'),
    `两内眼角间距为单眼宽的 ${m.innerGap.toFixed(2)} 倍（1.0 为标准）`,
    gapBand === 'balanced'
      ? '心胸开阔，不计较小节'
      : gapBand === 'low' || gapBand === 'very_low'
        ? '传统主心量偏窄、易执着于眼前，心事不易放下'
        : '传统主心大而疏，思路发散，收束之力不足',
    '神相全编',
    T.innerGap,
  )

  /* ============ 眉 ============ */
  const browLen = bilateral(m.brow.left.lenRatio, m.brow.right.lenRatio)
  const browLenBand = toBand(browLen, T.browLen)
  // 只有偏低才叫短。原来「不是正中」一律判短，偏长而未过线的人也被说成兄弟缘薄
  const browShort = browLenBand === 'low' || browLenBand === 'very_low'
  push(
    'face.brow.length', '眉',
    browLen >= T.browOverEye ? '眉长过目' : browShort ? '眉短于目' : '眉与目齐',
    browLenBand, round(browLen), 'measured', conf('geometry'),
    `眉长为同侧眼长的 ${browLen.toFixed(2)} 倍（「眉长过目」的传统判线为 ${T.browOverEye}）`,
    browLen >= T.browOverEye
      ? '传统主兄弟朋友情深、助力较多'
      : browShort
        ? '传统主兄弟缘薄、六亲助力少，凡事多靠自己'
        : '人际关系平衡，亲疏有度',
    '麻衣神相',
    T.browLen,
  )

  // 眉形分类
  const curve = bilateral(m.brow.left.curvature, m.brow.right.curvature)
  const tilt = bilateral(m.brow.left.tilt, m.brow.right.tilt)
  const browShape = classifyBrow(curve, tilt)
  push(
    'face.brow.shape', '眉', browShape.label, 'categorical', browShape.label, 'measured', conf('geometry'),
    `眉弯曲度 ${curve.toFixed(3)}（矢高÷弦长），眉尾相对眉头倾角 ${tilt.toFixed(1)}°`,
    browShape.meaning, browShape.source,
  )

  // 印堂宽（命宫）
  const browGap = m.brow.left.gapRatio
  const gapB = toBand(browGap, T.browGap)
  // 原来中间那四成人也叫「印堂宽广」，算作贵格，于是六成多的人都有这条
  const gapWide = gapB === 'high' || gapB === 'very_high'
  push(
    'face.palace.mingGong', '十二宫',
    browGap < T.browGapNarrow ? '印堂偏窄' : gapWide ? '印堂宽广' : '印堂平正',
    gapB, round(browGap), 'measured', conf('geometry'),
    `两眉头间距为单眼宽的 ${browGap.toFixed(2)} 倍`,
    browGap < T.browGapNarrow
      ? '传统主心量狭窄、多思多虑，遇事易钻牛角尖，运途多滞'
      : gapWide
        ? '心胸开阔，遇事不易钻牛角尖'
        : '心量适中，想事有度',
    '麻衣神相',
    T.browGap,
  )

  // 眉毛浓密（像素推导）
  if (browPixels) {
    const density = bilateral(browPixels.left.density, browPixels.right.density)
    const dBand = toBand(density, T.browDensity)
    push(
      'face.brow.density', '眉',
      dBand === 'high' || dBand === 'very_high' ? '眉毛浓密' : dBand === 'balanced' ? '眉浓淡适中' : '眉毛疏朗',
      dBand, round(density), 'inferred', conf('density'),
      `眉部区域暗像素占比 ${(density * 100).toFixed(0)}%`,
      dBand === 'high' || dBand === 'very_high'
        ? '精力充沛，行动力与助力运皆佳；过浓则传统主性躁气盛，易与人争'
        : dBand === 'balanced'
          ? '张弛有度，做事有分寸'
          : '传统主兄弟缘薄、助力寡少，情性偏冷',
      '神相全编',
      T.browDensity,
    )

    const disp = bilateral(browPixels.left.tailDispersion, browPixels.right.tailDispersion)
    const tidy = disp < T.browTailTidy
    const loose = disp > T.browTailLoose
    push(
      'face.brow.tail', '眉', tidy ? '眉尾聚拢' : loose ? '眉尾疏散' : '眉尾平顺',
      tidy ? 'high' : loose ? 'low' : 'balanced',
      round(disp), 'inferred', conf('density'),
      `眉尾区域灰度标准差 ${disp.toFixed(3)}（越低越聚拢）`,
      tidy
        ? '做事有始有终，责任心强'
        : loose
          ? '传统称眉尾散乱，主有始无终、心志易移，财帛亦难聚'
          : '眉尾收放平常，此处无特别可说',
      '神相全编',
    )
  } else {
    unavailable.push({
      id: 'face.brow.density', label: '眉毛浓密度', reason: 'low_confidence',
      detail: '本次未能取得可用的眉部像素采样',
    })
  }

  /* ============ 眼 ============ */
  const eyeAspect = bilateral(m.eye.left.aspect, m.eye.right.aspect)
  const tiltAvg = bilateral(m.eye.left.canthalTilt, m.eye.right.canthalTilt)
  const eyeShape = classifyEye(eyeAspect, tiltAvg)
  push(
    'face.eye.shape', '眼', eyeShape.label, 'categorical', eyeShape.label, 'measured', conf('geometry'),
    `眼纵横比 ${eyeAspect.toFixed(3)}（眼高÷眼长），外眼角上扬 ${tiltAvg.toFixed(1)}°`,
    eyeShape.meaning, eyeShape.source,
  )

  const openness = bilateral(m.eye.left.openness, m.eye.right.openness)
  // 判线搬到 thresholds（原来硬写在这里，且是照语感定的而非照测量定的，见 T.openness）
  const opBand = toBand(openness, T.openness)
  push(
    'face.eye.openness', '眼',
    opBand === 'high' || opBand === 'very_high' ? '眼神清明' : opBand === 'balanced' ? '目光平和' : '眼神含蓄',
    opBand, round(openness), 'measured', conf('geometry'),
    `虹膜可见比例 ${(openness * 100).toFixed(0)}%（由 468–477 虹膜点测得）`,
    opBand === 'high' || opBand === 'very_high'
      ? '心地清明，是非分明，观察力佳'
      : opBand === 'balanced'
        ? '目光温和，待人有度'
        : '传统称目光藏而不露，主城府较深、心事不轻示人',
    '麻衣神相',
    T.openness,
  )

  // 三白眼
  const sclera = Math.max(
    bilateral(m.eye.left.scleraUpper, m.eye.right.scleraUpper),
    bilateral(m.eye.left.scleraLower, m.eye.right.scleraLower),
  )
  if (sclera > T.scleraShow) {
    push(
      'face.eye.sclera', '眼', '三白眼', 'categorical', round(sclera), 'measured', conf('geometry'),
      `虹膜上下方巩膜暴露达眼高的 ${(sclera * 100).toFixed(0)}%`,
      '传统列为忌相，主薄情寡义、六亲缘浅，性刚而执，行事以己意为先',
      '神相全编',
    )
  }

  /* ============ 鼻 ============ */
  const n = m.nose
  /**
   * 鼻梁弓度只报数，不判「挺直 / 欹曲」—— 该项已列入 core/evidenceOnly。
   *
   * 判线（挺直线 0.025）离实测量级 30 倍：规范脸 0.000、真人脸夹具 0.0008。
   * 于是 98% 的人判「鼻梁挺直」并领到贵格断语「梁柱端正」，
   * 那条断语因此等于报告模板的一部分，而不是关于这个人的话。
   * 光靠两张直鼻子定不出歪鼻子的线，所以在有偏曲样本之前不下判断。
   */
  push(
    'face.nose.bridge', '鼻', '鼻梁弓度', 'categorical',
    round(n.bridgeDeviation, 3), 'measured', conf('geometry'),
    `鼻梁各点相对「山根→鼻底」弦线的最大矢高为 IOD 的 ${(n.bridgeDeviation * 100).toFixed(2)}%`,
    '此项为数值依据：本次采集只能测出鼻梁相对自身弦线的弓度，尚无经真实人群校准的判线，故不作挺直或欹曲的论断',
    null,
  )

  const bhBand = toBand(n.bridgeHeight, T.bridgeHeight)
  push(
    'face.nose.root', '鼻',
    bhBand === 'high' || bhBand === 'very_high' ? '山根隆起' : bhBand === 'balanced' ? '山根平顺' : '山根偏平',
    bhBand, round(n.bridgeHeight), 'inferred', conf('shading'),
    `山根相对内眼角连线的深度突出量归一化后为 ${n.bridgeHeight.toFixed(2)}`,
    bhBand === 'high' || bhBand === 'very_high'
      ? '意志力强，中年主运，自我驱动足'
      : bhBand === 'balanced'
        ? '性情平和，进退有据'
        : '山根低陷，古法列为中年之忌，主意志易摇、根基不固，成事须仗外力',
    '神相全编',
    T.bridgeHeight,
  )

  const tfBand = toBand(n.tipFullness, T.tipFullness)
  push(
    'face.palace.caibo', '十二宫',
    tfBand === 'high' || tfBand === 'very_high' ? '准头丰圆' : tfBand === 'balanced' ? '准头端正' : '准头清秀',
    tfBand, round(n.tipFullness), 'inferred', conf('shading'),
    `鼻尖相对鼻翼的突出量归一化后为 ${n.tipFullness.toFixed(2)}`,
    tfBand === 'high' || tfBand === 'very_high'
      ? '财帛宫佳，善于积累，正财稳健'
      : tfBand === 'balanced'
        ? '用度有节，收支有数'
        : '准头尖薄，传统主财帛无根、聚散不定，重神而不重财',
    '麻衣神相',
    T.tipFullness,
  )

  const awBand = toBand(n.alarWidth, T.alarWidth)
  push(
    'face.nose.alar', '鼻',
    awBand === 'high' || awBand === 'very_high' ? '鼻翼丰满' : awBand === 'balanced' ? '鼻翼适中' : '鼻翼清秀',
    awBand, round(n.alarWidth), 'measured', conf('geometry'),
    `鼻翼宽为 IOD 的 ${(n.alarWidth * 100).toFixed(0)}%`,
    awBand === 'high' || awBand === 'very_high'
      ? '财库充实，守成有力'
      : awBand === 'balanced'
        ? '财库平稳，有进有守'
        : '鼻翼薄削，传统主财库不固、进易出难，守成之力偏弱',
    '神相全编',
    T.alarWidth,
  )

  /* ============ 口 ============ */
  const mo = m.mouth
  const mwBand = toBand(mo.widthOverAlar, T.mouthAlar)
  push(
    'face.mouth.width', '口',
    mo.widthOverAlar >= T.mouthWide ? '口阔' : mwBand === 'balanced' ? '口形端正' : '口形秀气',
    mwBand, round(mo.widthOverAlar), 'measured', conf('geometry'),
    `口宽为鼻翼宽的 ${mo.widthOverAlar.toFixed(2)} 倍（传统以口大于鼻翼为佳）`,
    mo.widthOverAlar >= T.mouthWide
      ? '心胸宽广，有包容力，敢于表达'
      : mwBand === 'balanced'
        ? '言行得体，进退有度'
        : '口小于鼻，传统主气量偏窄、食禄不丰，遇事怯于开口',
    '麻衣神相',
    T.mouthAlar,
  )

  const liftBand = toBand(mo.cornerLift, T.cornerLift)
  push(
    'face.mouth.corner', '口',
    mo.cornerLift >= T.cornerUp ? '口角上扬' : mo.cornerLift <= T.cornerDown ? '口角平缓' : '口角端平',
    liftBand, round(mo.cornerLift, 3), 'measured', conf('geometry'),
    `口角相对唇中线上扬量为口宽的 ${(mo.cornerLift * 100).toFixed(1)}%`,
    mo.cornerLift >= T.cornerUp
      ? '乐观开朗，人缘极佳'
      : mo.cornerLift <= T.cornerDown
        ? '口角下垂，传统主性情执拗、心多不平，与人相处失于亲和'
        : '神色平和，喜怒不形于色',
    '神相全编',
    T.cornerLift,
  )

  const ltBand = toBand(mo.lipThickness, T.lipThickness)
  push(
    'face.mouth.lip', '口',
    mo.lipThickness >= T.lipThick ? '唇厚' : mo.lipThickness <= T.lipThin ? '唇薄' : '唇厚适中',
    ltBand, round(mo.lipThickness), 'measured', conf('geometry'),
    `上下唇合计厚度为 IOD 的 ${(mo.lipThickness * 100).toFixed(0)}%`,
    mo.lipThickness >= T.lipThick
      ? '情感丰富，为人厚道'
      : mo.lipThickness <= T.lipThin
        ? '唇薄者传统主情性偏淡、待人少温，然言辞锋利、说理不让人'
        : '表达有分寸，情理兼顾',
    '麻衣神相',
    T.lipThickness,
  )

  const phBand = toBand(mo.philtrumLen, T.philtrumLen)
  push(
    'face.mouth.philtrum', '口',
    mo.philtrumLen >= T.philtrumLong ? '人中深长' : phBand === 'balanced' ? '人中端正' : '人中浅短',
    phBand, round(mo.philtrumLen), 'measured', conf('geometry'),
    `人中长度为 IOD 的 ${(mo.philtrumLen * 100).toFixed(0)}%`,
    mo.philtrumLen >= T.philtrumLong
      ? '传统主子女缘厚、晚年有依'
      : phBand === 'balanced'
        ? '家庭关系平顺'
        : '人中浅短，传统主六亲缘薄、晚景少依，家中之事多不由己',
    '柳庄相法',
    T.philtrumLen,
  )

  /* ============ 田宅宫 ============ */
  const tzBand = toBand(m.tianzhai, T.tianzhai)
  push(
    'face.palace.tianzhai', '十二宫',
    tzBand === 'high' || tzBand === 'very_high' ? '田宅宽阔' : tzBand === 'balanced' ? '田宅平正' : '田宅紧凑',
    tzBand, round(m.tianzhai), 'measured', conf('geometry'),
    `眉眼间距为单眼宽的 ${m.tianzhai.toFixed(2)} 倍`,
    tzBand === 'high' || tzBand === 'very_high'
      ? '传统主居处安稳、置业有福，性情也偏宽和'
      : tzBand === 'balanced'
        ? '家宅安宁，起居有序'
        : '田宅逼窄，传统主居处不安、田产难守，性亦偏急',
    '神相全编',
    T.tianzhai,
  )

  /* ============ 对称 ============ */
  push(
    'face.symmetry', '对称',
    m.symmetryScore >= T.symmetryGood ? '五官端正' : '五官偏侧',
    // ⚠️ 低档给 'low' 而不是 'balanced'。原来是后者，于是这一项成了单向棘轮：
    // 只能给「端正」加分，从不减分 —— 星级里它带权重 2，一律往上推，
    // 实测让 39% 的人拿到 5 星「气度格局」。对称本身有高有低，档位就该有上有下。
    // 顺带纠一处措辞：原释义「面部左右各有其势，个人特征鲜明」是把忌处写成好话，
    // 与本项目「相书说得难听的地方照原意讲」的口径相违。
    m.symmetryScore >= T.symmetryGood ? 'high' : 'low',
    round(m.symmetryScore), 'measured', conf('geometry'),
    `${15} 组镜像点的中位偏差换算后，对称度为 ${(m.symmetryScore * 100).toFixed(0)}%（端正线为 ${(T.symmetryGood * 100).toFixed(0)}%）`,
    m.symmetryScore >= T.symmetryGood
      ? '相貌宫端正，与人相处给人稳定可靠之感'
      : '传统称五官偏侧，主心绪不齐、行事易有偏执，待人亦难一以贯之',
    '麻衣神相',
  )

  /* ============ 气色 ============ */
  if (complexion && complexionFactor > 0) {
    const cx = describeComplexion(complexion)
    push(
      'face.complexion', '气色', cx.label, cx.band, cx.value, 'inferred',
      conf('complexion', complexionFactor),
      cx.evidence, cx.meaning, '麻衣神相',
    )
  } else {
    unavailable.push({
      id: 'face.complexion', label: '气色', reason: 'low_confidence',
      detail: complexion === null
        ? '面部采样区域不足，无法得出可靠的气色判断'
        : '画面存在明显色偏或光照异常，气色受白平衡干扰过大，本次不作判断',
    })
  }

  /* ============ 五形与脸型 ============ */
  const five = classifyFiveElements(m)
  push(
    'face.fiveElements', '五形',
    five.primary === '兼形' ? '兼形之相' : `${five.primary}形之相`,
    'categorical', five.primary, 'measured', conf('geometry'),
    `面宽高比 ${m.contour.fw.toFixed(2)}，颌颧比 ${m.contour.jc.toFixed(2)}，额颧比 ${m.contour.fc.toFixed(2)}，下颌角 ${m.contour.gonialAngle.toFixed(0)}°`,
    FIVE_MEANING[five.primary], five.primary === '兼形' ? '神相全编' : '麻衣神相',
  )

  const faceShape = classifyFaceShape(m)
  push(
    'face.shape', '脸型', faceShape, 'categorical', faceShape, 'measured', conf('geometry'),
    `脸宽为 IOD 的 ${(m.contour.faceWidth * 100).toFixed(0)}%，脸高 ${(m.contour.faceHeight * 100).toFixed(0)}%，下巴曲率半径 ${m.contour.chinRadius.toFixed(2)}`,
    FACE_SHAPE_MEANING[faceShape], '神相全编',
  )

  /* ============ 卧蚕 / 泪堂（男女宫）============ */
  if (eyeBags) {
    const ridge = bilateral(eyeBags.left.ridge, eyeBags.right.ridge)
    const hollow = bilateral(eyeBags.left.hollow, eyeBags.right.hollow)
    // 有同脸基线就用倍数判 —— 绝对落差里混着光照方向，跨照片没有可比性
    const ridgeRatio = bilateral(eyeBags.left.ridgeRatio, eyeBags.right.ridgeRatio)
    const hasBaseline = ridgeRatio > 0
    const full = ridge >= T.woCanFull && (!hasBaseline || ridgeRatio >= T.woCanRidgeRatio)
    const sunken = !full && hollow >= T.tearTroughHollow
    push(
      'face.palace.nannv', '十二宫',
      full ? '卧蚕丰隆' : sunken ? '泪堂深陷' : '泪堂平顺',
      full ? 'high' : sunken ? 'low' : 'balanced',
      round(ridge), 'inferred', conf('shading'),
      `下睑缘下方亮脊与暗沟的落差为 ${(ridge * 100).toFixed(0)}%${
        hasBaseline ? `，为同脸平颊起伏的 ${ridgeRatio.toFixed(1)} 倍` : '（本次未取到平颊基线，只能按绝对值判）'
      }，眼下带较颊部暗 ${(hollow * 100).toFixed(0)}%`,
      full
        ? '男女宫丰隆，传统主精神足、异性缘厚，子女宫亦佳'
        : sunken
          ? '泪堂深陷，传统主男女宫欠佳、心力多耗，情感上易劳神'
          : '男女宫平顺，情感上无大起落',
      '柳庄相法',
    )
  } else {
    unavailable.push({
      id: 'face.palace.nannv', label: '卧蚕（男女宫）', reason: 'low_confidence',
      detail: '眼下区域采样不足，无法判断卧蚕隆起与泪堂深浅',
    })
  }

  /* ============ 法令纹 ============ */
  if (nasolabial) {
    const depth = bilateral(nasolabial.left.depth, nasolabial.right.depth)
    const continuity = bilateral(nasolabial.left.continuity, nasolabial.right.continuity)
    const pastCorner = nasolabial.left.pastMouthCorner && nasolabial.right.pastMouthCorner
    const ratio = bilateral(nasolabial.left.depthRatio, nasolabial.right.depthRatio)
    const hasBaseline = ratio > 0
    const smiling = Boolean(input.smiling)
    // 沟要够深，也要连成一道；只深不连多半是鼻侧阴影
    const deep =
      depth >= (smiling ? T.nasolabialDeepSmiling : T.nasolabialDeep) &&
      continuity >= T.nasolabialContinuity
    const faint = depth < T.nasolabialFaint || continuity < 0.3
    const nBand = deep ? (pastCorner ? 'very_high' : 'high') : faint ? 'low' : 'balanced'

    if (smiling && !deep) {
      unavailable.push({
        id: 'face.nasolabial', label: '法令纹', reason: 'low_confidence',
        detail: '你在笑，笑的时候人人都有法令。表情放松再拍就能看',
      })
    } else push(
      'face.nasolabial', '纹痣',
      deep ? (pastCorner ? '法令过口' : '法令深长') : faint ? '法令浅淡' : '法令端正',
      nBand, round(depth), 'inferred', conf('shading'),
      `沿法令走向，纹沟比两侧皮肤暗 ${(depth * 100).toFixed(0)}%${
        hasBaseline ? `，为同脸平颊纹理的 ${ratio.toFixed(1)} 倍` : '（本次未取到平颊基线，只能按绝对值判）'
      }，${(continuity * 100).toFixed(0)}% 的位置连成一道${pastCorner ? '，且延伸过口角水平线' : ''}`,
      deep
        ? pastCorner
          ? '法令深长而过口角，传统称螣蛇入口，主威令虽行而晚景多阻，食禄上须留一分余地'
          : '法令深长，传统主威权已立、令行禁止，中晚年主事之相'
        : faint
          ? '法令浅淡，传统主威令未立、根基尚浅，做事易被人越过'
          : '法令端正，主分寸有度、职事平顺',
      '神相全编',
    )
  } else {
    unavailable.push({
      id: 'face.nasolabial', label: '法令纹', reason: 'low_confidence',
      detail: '鼻翼至口角区域采样不足，无法判断法令深浅',
    })
  }

  /* ============ 痣 ============ */
  /**
   * 按位置逐条出特征，不再压成一条 `face.mole`。
   *
   * 相理是按位置分的：印堂见痣主运途多阻、准头见痣主财帛易散、
   * 眼尾见痣主感情波折 —— 三件不同的事。压成一条 categorical 的后果是
   * 它在五维星级里根本没有权重（给任何一个维度都是丢掉位置之后瞎凑），
   * 于是测出来的东西到不了星级。拆开之后各归各的宫、各挂各的维度。
   *
   * 档位给偏离档而不是 categorical —— 传统相术里痣基本都作忌处论
   * （见 MOLE_MEANING，无一条是吉），categorical 在星级里是不参与的，
   * 那就等于测到了也不算。显痣（大而深）记 very_low，其余记 low。
   */
  if (moles && !moles.failed) {
    const solid = moles.moles.filter((mo) => input.molesConfirmed || mo.contrast >= T.moleContrast)
    if (solid.length) {
      // 同一位置可能有多颗，合成一条：取最明显的那颗定档，颗数写进证据
      const byPosition = new Map<MolePosition, typeof solid>()
      for (const mo of solid) {
        const list = byPosition.get(mo.position) ?? []
        list.push(mo)
        byPosition.set(mo.position, list)
      }

      for (const [position, group] of byPosition) {
        const strongest = group.reduce((a, b) => (b.contrast > a.contrast ? b : a))
        const prominent =
          strongest.contrast >= T.moleProminentContrast &&
          strongest.sizeRatio >= T.moleProminentSize
        push(
          `face.mole.${MOLE_SLUG[position]}`, '纹痣', `${position}见痣`,
          prominent ? 'very_low' : 'low',
          round(strongest.contrast), 'inferred', conf('density'),
          `${position}检出${group.length > 1 ? `${group.length} 颗痣，最明显的一颗` : '痣'}` +
            (input.molesConfirmed
              ? '，经你核对'
              : `直径约 IOD 的 ${(strongest.sizeRatio * 100).toFixed(1)}%，较周围肤色暗 ${(strongest.contrast * 100).toFixed(0)}%`) +
            `${prominent ? '，属显痣' : ''}`,
          MOLE_MEANING[position],
          '麻衣神相',
        )
      }
    } else {
      // 无痣是中和态：不承载偏离信号，因此也不进星级（见 core/scorecard.ts 的豁免说明）
      push(
        'face.mole.none', '纹痣', '面上无显痣', 'balanced', 0, 'inferred', conf('density'),
        input.molesConfirmed ? '核对时没有标出痣' : '面部皮肤区域未检出足够明显的深色斑点',
        '面无显痣，传统视为气色不受遮挡，各宫论断以本形为准',
        '麻衣神相',
      )
    }
  } else {
    unavailable.push({
      id: 'face.mole', label: '痣', reason: 'low_confidence',
      detail:
        moles?.failed === 'too_noisy'
          ? '面部检出过多深色斑点，多为雀斑、痘印或画质噪点，无法可靠区分出痣，本次不作判断'
          : '图像分辨率或采样区域不足，无法可靠检出痣',
    })
  }

  /* ============ 不可观测项 ============ */
  unavailable.push({
    id: 'face.ear', label: '耳相', reason: 'not_observable',
    detail: '正面照中双耳常被头发遮挡，且面部网格不含耳廓细节点，无法测量耳形与耳位',
  })
  unavailable.push({
    id: 'face.scar', label: '疤痕', reason: 'out_of_scope',
    detail: '疤痕与痣的像素特征相近，本版本不作区分，故不单独判定',
  })

  /* 这张照片上看不准的项目：撤下判断，改说原因。同一条限制只说一次 */
  const kept = drafts.filter((d) => !limitFor(limits, d.id))
  for (const [id, l] of Object.entries(limits)) {
    if (drafts.some((d) => d.id === id || d.id.startsWith(`${id}.`))) {
      unavailable.push({ id, label: l.label, reason: 'low_confidence', detail: l.detail })
    }
  }

  const split = partitionByConfidence(kept)
  const { features } = split
  // 看不准的项目只报名称，不把没站稳的判断（「山根偏平」）漏出去
  const lowConf = split.unavailable.map((u) => ({
    ...u,
    label: neutralLabel(u.id) ?? u.label,
    detail: '照片不够大或不够清楚，这一项看不准，就不说了',
  }))

  /* ============ derived ============ */
  const palaceScores: [Palace, number][] = []
  const byId = new Map(features.map((f) => [f.id, f]))
  const PALACE_MAP: [string, Palace][] = [
    ['face.palace.mingGong', '命宫'],
    ['face.palace.caibo', '财帛宫'],
    ['face.palace.tianzhai', '田宅宫'],
    ['face.brow.length', '兄弟宫'],
  ]
  for (const [id, palace] of PALACE_MAP) {
    const f = byId.get(id)
    if (!f) continue
    const v = f.band === 'high' ? 0.9 : f.band === 'very_high' ? 0.6 : f.band === 'balanced' ? 0.75 : 0.3
    palaceScores.push([palace, v])
  }
  palaceScores.sort((a, b) => b[1] - a[1])

  const derived: MianxiangDerived = {
    fiveElements: {
      primary: five.primary,
      primaryScore: round(five.primaryScore),
      secondary: five.secondary,
      secondaryScore: five.secondaryScore === null ? null : round(five.secondaryScore),
    },
    faceShape,
    courtDominance: balanced || limitFor(limits, 'face.threeCourts.x') ? 'balanced' : dominant,
    symmetryScore: m.symmetryScore,
    palaceHighlights: palaceScores.filter(([, v]) => v >= 0.75).slice(0, 3).map(([p]) => p),
    palaceCautions: palaceScores.filter(([, v]) => v < 0.5).slice(0, 2).map(([p]) => p),
    hairlineSource: real ? 'segmentation' : 'mesh_top',
  }

  return { features, unavailable: [...unavailable, ...lowConf], derived }
}

/* ============================================================
   分类器
   ============================================================ */

interface Shape {
  label: string
  meaning: string
  source: Classic
}

/** 眉形五分类。词表沿用 lincerely/Face-Reading */
function classifyBrow(curve: number, tilt: number): Shape {
  if (curve < T.browStraight) {
    if (tilt > 8) {
      return { label: '大刀眉', meaning: '有勇有谋，好胜心强；性偏刚烈，争胜之心重', source: '神相全编' }
    }
    return { label: '一字眉', meaning: '果决有胆识，然性情执拗，认定之事不容人劝', source: '麻衣神相' }
  }
  if (tilt < -3) {
    return { label: '八字眉', meaning: '外冷内热，为人豁达不拘小节，然做事失于疏懒', source: '柳庄相法' }
  }
  if (curve >= T.browCrescentLo && curve <= T.browCrescentHi) {
    return { label: '新月眉', meaning: '心思细腻，有艺术气质，考虑周到', source: '神相全编' }
  }
  return { label: '清秀眉', meaning: '眉形匀顺，才思清晰，性情温和', source: '麻衣神相' }
}

/** 眼形五分类 */
function classifyEye(aspect: number, tilt: number): Shape {
  if (aspect >= T.eyeRound) {
    return { label: '圆眼', meaning: '直率热情，反应敏捷；情绪外露，藏不住事', source: '神相全编' }
  }
  if (aspect <= T.eyeNarrow && tilt >= T.canthalUp) {
    return { label: '丹凤眼', meaning: '聪明灵巧，爱憎分明；心有城府，喜怒不轻示人', source: '麻衣神相' }
  }
  if (tilt <= T.canthalDown) {
    return { label: '垂眼', meaning: '心思缜密，性情柔顺；然优柔少断，事到临头易退', source: '柳庄相法' }
  }
  if (aspect >= 0.33 && aspect <= 0.4 && tilt >= 2 && tilt <= T.canthalUp) {
    return { label: '桃花眼', meaning: '才艺人缘俱佳，然多情而心易动，情事上常有波折', source: '神相全编' }
  }
  return { label: '端正眼', meaning: '眼形匀称，处事持中，观察细致', source: '麻衣神相' }
}

const FIVE_MEANING: Record<FiveElement | '兼形', string> = {
  金: '刚毅果断，重义守则；失之则过于严苛，不容人过',
  木: '仁厚耿直，有才；然性偏孤介，不合流俗',
  水: '智慧灵活，善交际周旋；失之则心多机巧、意志不专',
  火: '热情积极，行动力强；性急气盛，事到临头难耐',
  土: '稳重踏实，重承诺积累；失之则迟钝守旧，少变通',
  兼形: '兼具多形，可塑性强；然形不纯，气亦驳杂，主一生起落多端',
}

/**
 * 痣按宫位断，这是传统相法里断语最密的一块。
 * 与其他文案一样按原意写 —— 该说「多阻」就说「多阻」。
 */
const MOLE_MEANING: Record<MolePosition, string> = {
  印堂: '印堂见痣，传统主运途多阻、心事难解，三十前后尤须自持',
  额中: '额上见痣，传统主早年离祖、少得亲荫，凡事靠自己开局',
  额角: '迁移宫见痣，传统主奔波在外、居处多迁',
  眉: '眉中藏痣，传统称草里藏珠，主聪敏而有偏才，然兄弟之间易生嫌隙',
  眼尾: '奸门见痣，传统主感情多波折、外缘纷扰，情事上难得清静',
  眼下: '男女宫见痣，传统主为子女情事操心，泪堂有痣者心多牵挂',
  山根: '山根见痣，传统主中年一道坎，事业须防中途生变',
  鼻梁: '年寿见痣，传统主中年运滞、财路易断，宜守不宜进',
  准头: '准头见痣，传统主财帛易散、进多出亦多',
  鼻翼: '财库见痣，传统主守财不易，钱财上须防漏',
  颧: '颧上见痣，传统主权柄受挫、是非缠身，与人争位易招怨',
  人中: '人中见痣，传统主子息之事多操心，家中之事不由己',
  唇周: '口边见痣，传统主口福，亦主口舌是非，言多必失',
  法令: '法令见痣，传统主威令受阻、职事上多掣肘',
  地阁: '地阁见痣，传统主居所多迁、晚运奔波，田宅不易久守',
  腮: '腮上见痣，传统主性执而记怨，与下属部属之间易生龃龉',
  面颊: '颊上见痣，传统主人事纷扰，与人相处须留余地',
}

const FACE_SHAPE_MEANING: Record<FaceShape, string> = {
  圆脸: '亲和随顺，人缘佳；然失于任性，遇事怕硬',
  瓜子脸: '心思细腻，审美佳；然神弱骨轻，任事之力不足',
  由字脸: '根基扎实，后劲足；早年不得力，须晚成',
  国字脸: '格局方正，担当力强，可信赖；性亦刚，少回旋',
  鹅蛋脸: '五官匀停易配，性情温和周全；然少锋芒，决断处易随人',
  目字脸: '思虑深、耐得久；然性偏内敛，与人相处慢热',
  甲字脸: '思虑敏捷早慧，长于谋划；下停偏薄，晚运须早图',
}

function classifyFiveElements(m: FaceMetrics): {
  primary: FiveElement | '兼形'
  primaryScore: number
  secondary: FiveElement | null
  secondaryScore: number | null
} {
  /*
   * 每一形是一个方向，看这张脸往哪个方向偏得最多 —— 偏的是「比多数人」。
   * 旧版用固定门槛打勾，水形的三个勾里有两个几乎人人都中，
   * 于是 20 张不同的脸有 19 张判「水形」。
   */
  const z = contourZ(m)
  const scores: Record<FiveElement, number> = {
    // 金：方正 —— 颌宽、下巴方
    金: (z.jc - z.cr) / 1.41,
    // 木：瘦长 —— 脸窄，颌也不宽
    木: (-1.5 * z.fw - 0.5 * z.jc) / 1.58,
    // 水：圆润 —— 脸宽、下巴圆
    水: (z.fw + z.cr) / 1.41,
    // 火：上阔下尖 —— 额宽颌窄
    火: (z.fc - z.jc) / 1.41,
    // 土：敦厚 —— 脸宽、颌也宽
    土: (z.fw + z.jc) / 1.41,
  }

  const ranked = (Object.entries(scores) as [FiveElement, number][]).sort((a, b) => b[1] - a[1])
  const [top, second] = ranked
  /** 偏离 0–2 个标准差 → 0–1 */
  const to01 = (v: number) => Math.min(1, Math.max(0, v / 2))

  // 哪个方向都不突出：各形兼有
  if (top[1] < 0.5) {
    return { primary: '兼形', primaryScore: to01(top[1]), secondary: top[0], secondaryScore: to01(top[1]) }
  }
  return {
    primary: top[0],
    primaryScore: to01(top[1]),
    secondary: second[1] > 0.4 ? second[0] : null,
    secondaryScore: second[1] > 0.4 ? to01(second[1]) : null,
  }
}

/** 轮廓四项比多数人偏多少个标准差 */
function contourZ(m: FaceMetrics) {
  const { fw, jc, fc, chinRadius } = m.contour
  const N = CONTOUR_NORM
  const z = (v: number, n: { mid: number; sd: number }) =>
    Math.max(-2.5, Math.min(2.5, (v - n.mid) / n.sd))
  return { fw: z(fw, N.fw), jc: z(jc, N.jc), fc: z(fc, N.fc), cr: z(chinRadius, N.cr) }
}

function classifyFaceShape(m: FaceMetrics): FaceShape {
  const z = contourZ(m)
  const scores: [FaceShape, number][] = [
    ['国字脸', (z.fw * 0.5 + z.jc - z.cr) / 1.5],
    ['圆脸', (z.fw + z.cr) / 1.41],
    ['目字脸', (-1.5 * z.fw + 0.3 * z.jc) / 1.53],
    ['瓜子脸', (-0.7 * z.fw - z.jc - 0.5 * z.cr) / 1.32],
    ['甲字脸', (z.fc - z.jc) / 1.41],
    ['由字脸', (z.jc - z.fc) / 1.41],
  ]
  const [shape, v] = scores.reduce((a, b) => (b[1] > a[1] ? b : a))
  // 各项都贴近多数人，就是匀和的鹅蛋脸
  return v < 0.6 ? '鹅蛋脸' : shape
}

function describeComplexion(cx: ComplexionResult): {
  label: string
  band: DraftFeature['band']
  value: string
  evidence: string
  meaning: string
} {
  const C = T.complexion
  const ev = `颧部相对全脸红度 ${cx.aRel > 0 ? '+' : ''}${cx.aRel}，黄度 ${cx.bRel > 0 ? '+' : ''}${cx.bRel}，明度均匀度 ${cx.uniformity}，高光占比 ${(cx.gloss * 100).toFixed(0)}%`
  const value = `a*相对 ${cx.aRel}，均匀度 ${cx.uniformity}`

  if (cx.uniformity < C.uneven) {
    return {
      label: '气色欠匀', band: 'low', value, evidence: ev,
      meaning: '面部明暗不太均匀，近期宜规律作息、多休息',
    }
  }
  if (cx.aRel >= C.ruddy && cx.uniformity >= C.uniformGood) {
    return {
      label: '红润有光泽', band: 'high', value, evidence: ev,
      meaning: '气血调和，近期状态在线',
    }
  }
  if (cx.aRel <= C.pale) {
    return {
      label: '苍白少华', band: 'low', value, evidence: ev,
      meaning: '面色偏淡，宜注重休息与饮食均衡',
    }
  }
  if (cx.bRel >= C.yellow && cx.overall.L >= C.brightL) {
    return {
      label: '黄明透亮', band: 'high', value, evidence: ev,
      meaning: '传统主运势渐开，精神状态尚可',
    }
  }
  if (cx.overall.L >= C.brightL) {
    return {
      label: '白净明亮', band: 'balanced', value, evidence: ev,
      meaning: '传统称之清贵之气，神色清爽',
    }
  }
  return {
    label: '气色平和', band: 'balanced', value, evidence: ev,
    meaning: '面色平稳，无明显起伏',
  }
}
