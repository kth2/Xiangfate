/**
 * 面相所有阈值集中于此。
 *
 * ── 校准来源（重要）──────────────────────────────────────
 * 初稿的阈值是按传统相术的**理想值**猜的（「五眼」就取 5.0、「三停均分」就取 1/3），
 * 结果被 __tests__/pipeline.test.ts 打脸：把 MediaPipe 官方的规范人脸网格
 * （canonical_face_model，一张标准化的参考脸）投影到图像坐标后实测，
 * 多数指标与理想值相差甚远。例如：
 *     鼻翼宽实测 0.40×IOD，初稿却写 0.58–0.72
 *     人中长实测 0.15×IOD，初稿却写 0.28–0.40
 *     眼距实测 1.43 个眼宽，初稿却写 0.9–1.15
 * 按初稿的阈值，几乎每个人都会被判成「鼻翼窄、人中短、眼距开阔」—— 系统性偏差。
 *
 * 现在改为：**以规范脸的实测值为「中和」的中心**，两侧按变异度给带宽。
 * 每个常量后面的注释就是规范脸的实测值。
 *
 * ⚠️ 仍需说明：规范脸是一张参考脸，不是人群分布（N=1）。带宽（±8% / ±15%）
 * 仍是工程判断，且所有指标统一用同一套百分比 —— 各指标真实离散度差异很大，
 * 这至少对其中一部分是错的。标了 CALIBRATE 的就是这些。
 *
 * 带宽相对真实离散度的大小，决定了**有多少比例的用户会拿到断语**：
 * 带宽偏窄则人人都有一堆忌相，偏宽则人人都是平淡报告。现在无法区分
 * 「这张脸确实中和」与「带宽定得太宽」—— 因为没有分布可比。
 *
 * 已做的缓解：贴线项降置信度（core/band.ts）、连拍取中位数（core/frames.ts）、
 * 像素类指标改对同脸对照区取比值、robustness.test.ts 的位姿扰动检查。
 * 仍要做的：离线跑公开数据集/人体测量学文献定分位。详见 docs/02 第 0.5 节。
 * ────────────────────────────────────────────────────────
 */

import type { BandSpec } from '@/core/band'

/**
 * ── 判线怎么来的（2026-12）─────────────────────────────────
 * 标「人群」的区间取自 33 人的实测：公开照片、表情平静、|yaw| < 25°，
 * 头转正后再量，每人取中位数。四条线是第 7 / 30 / 70 / 93 百分位，
 * 也就是约四成人落在中和档。汇总数见 tests/fixtures/face-population.json。
 *
 * ⚠️ 这 33 人以欧美面孔居多。眼距、眉眼间距、鼻翼、山根、准头几项
 * 已按常识往东亚脸放宽，但放多少是工程判断，有了更合适的样本应当重算。
 * 不许为了让某一张脸「读对」去挪线。
 *
 * 没标「人群」的仍是早先的工程判断，标 CALIBRATE 的待校准。
 * ────────────────────────────────────────────────────────
 */

/**
 * 发际线修正系数。
 *
 * landmark 10 是面部网格的顶端，**不是发际线** —— 规范脸上它算出的上停只占 18.4%，
 * 而中停 40.2%、下停 41.4%（中下几乎等长，符合传统 1:1）。
 * 若把规范脸视为「三停均衡」的基准，则上停需要放大 (0.402+0.414)/2 / 0.184 ≈ 2.22 倍。
 *
 * 这是一个**外推**，不是测量：真实发际线因人而异（额头高、发际后移者尤甚）。
 * 因此上停的 methodPrior 只给 0.65，且 evidence 里会注明「经发际线修正」。
 * 想要真值需要加载 ImageSegmenter 取头发/皮肤边界 —— 那是后续增强项。
 */
export const HAIRLINE_FACTOR = 2.22

/**
 * ── 人群参照（2026-12）─────────────────────────────────────
 * 下面凡写「人群」的判线，取自 122 张公开人脸照（33 位不同的人，表情自然、偏转 < 25°），
 * 先把脸转正（normalize.buildFaceFrame）再量，取 7 / 30 / 70 / 93 百分位作五档边界。
 * 于是中和档约占四成人，两端极端档各约 7%。
 *
 * 比「一张规范脸 ± 15%」可靠，但仍有明显局限：
 *   · 样本以欧美公众人物为主。眼距、眉眼间距、鼻翼、山根这几项东亚脸普遍不同，
 *     已按样本里的东亚脸把相应一侧放宽，免得一整个族群都被判成偏离。
 *   · 33 人仍然太少。换更大的样本时，照同一方法重取百分位即可。
 * 不得为了让某一张脸读起来「对」而单独挪动某条线。
 * ────────────────────────────────────────────────────────
 */

/** 用真实发际线量出的三停，多数人的样子（76 张，标准差约 0.018） */
export const COURT_TYPICAL = { upper: 0.3, middle: 0.335, lower: 0.36 } as const
/** 比多数人多／少这么多才算「盛」或「薄」，约一个标准差 */
export const COURT_DEV = 0.018

/** 轮廓四项的人群中位数与标准差，供脸型与五形换算成「比多数人宽多少」 */
export const CONTOUR_NORM = {
  fw: { mid: 0.85, sd: 0.035 },
  jc: { mid: 0.806, sd: 0.026 },
  fc: { mid: 0.709, sd: 0.018 },
  cr: { mid: 0.67, sd: 0.09 },
} as const

export const T = {
  /** 三停：修正后单停占比，理想各 1/3 */
  court: { veryLo: 0.26, lo: 0.30, hi: 0.37, veryHi: 0.41 } satisfies BandSpec,
  /**
   * 三停「平均」的判定：两两最大差值 ≤ 此值。
   *
   * 原值 0.05 下有 78% 的人判「三停平均」并拿到贵格断语 —— 传统里三停匀停
   * 本该是一件值得一提的事，不该是默认值。实测 maxDiff：规范脸 0.010、
   * 真人脸夹具 0.025，收到 0.03 让「三停平均」回到少数，
   * 同时让「天庭饱满/中停丰隆/地阁方圆」这一支真正有机会出现。CALIBRATE
   */
  courtBalanceTol: 0.03,

  /** 五眼：脸宽 ÷ 单眼宽。规范脸 5.98（传统理想 5.0，实际人脸更宽） */
  fiveEye: { veryLo: 4.88, lo: 5.08, hi: 5.5, veryHi: 5.9 } satisfies BandSpec, // 人群
  /** 两眼间距 ÷ 单眼宽。规范脸 1.43（传统理想 1.0） */
  innerGap: { veryLo: 1.11, lo: 1.2, hi: 1.37, veryHi: 1.47 } satisfies BandSpec, // 人群，上侧按东亚脸放宽

  /** 眉长（眉头→眉尾直线）÷ 同侧眼长。规范脸 1.74 */
  browLen: { veryLo: 1.56, lo: 1.62, hi: 1.73, veryHi: 1.82 } satisfies BandSpec, // 人群
  /** 「眉长过目」的判线：明显超过规范脸 */
  browOverEye: 1.77,
  /** 眉弯曲度（矢高÷弦长）。实测 0.124/0.148，收窄至约 ±15%。CALIBRATE */
  browCurve: { veryLo: 0.14, lo: 0.149, hi: 0.167, veryHi: 0.192 } satisfies BandSpec, // 人群
  browStraight: 0.135,
  browCrescentLo: 0.162,
  browCrescentHi: 0.22,
  /** 眉毛浓密度（眉区暗像素占比）。像素类指标，规范脸无参照，收窄至 ±15%。CALIBRATE */
  browDensity: { veryLo: 0.17, lo: 0.242, hi: 0.31, veryHi: 0.355 } satisfies BandSpec, // 人群
  /** 眉尾灰度标准差。人群 30 / 80 百分位，中间不下判断 */
  browTailTidy: 0.08,
  browTailLoose: 0.12,
  /**
   * 印堂宽 ÷ 单眼宽。
   *
   * ⚠️ 原值写的是 `around(0.53, ...)`，注释也标「规范脸 0.53」—— 这个数是错的。
   * metrics 里算的是**两眉头之间的整段距离**（BROW.inner 285 ↔ 55），
   * 规范脸实测 0.943、真人脸夹具实测 0.983；0.53 更接近单侧到中线的半距（0.47）。
   * 于是判线整体偏低约 1.8 倍，后果不是「偏一点」而是：
   *     每一个人都落在 very_high → 一律「印堂开阔」，
   *     「印堂宽广」（贵格）与「印堂偏窄」（忌相）两条断语都永不命中，
   *     且 very_high 在星级里按「过盛反损」计负（core/band.ts 的 BAND_DELTA），
   *     于是每个人的「才智思辨」「气度格局」都被同一条错判压低。
   * 见 src/dev/__tests__/differentiation.test.ts。
   *
   * 现按本文件既定方法（以规范脸实测值为中和中心）重设中心，带宽不变。
   */
  browGap: { veryLo: 0.87, lo: 0.915, hi: 1.0, veryHi: 1.05 } satisfies BandSpec, // 人群
  /** 「印堂偏窄」的硬判线，沿用原来相对中心的位置（0.44/0.53 ≈ 0.83） */
  browGapNarrow: 0.87,

  /** 眼纵横比 = 眼高 ÷ 眼长。规范脸 0.259 */
  eyeAspect: { veryLo: 0.246, lo: 0.275, hi: 0.363, veryHi: 0.41 } satisfies BandSpec, // 人群
  eyeRound: 0.39,
  eyeNarrow: 0.262,
  /** 外眦上扬角（度）。规范脸 1.74°。角度是绝对量，不按比例缩放 */
  canthalTilt: { veryLo: -0.6, lo: 1.1, hi: 4, veryHi: 7 } satisfies BandSpec, // 人群
  canthalUp: 4.5,
  canthalDown: -0.5,
  /** 巩膜暴露（三白眼判定）。CALIBRATE */
  scleraShow: 0.12,

  /**
   * 虹膜可见度 = 可见虹膜高 ÷ 虹膜直径（「眼神清明 / 含蓄」的判据）。
   *
   * 原判线写在 rules 里：lo=0.62、hi=0.85。那是照传统「目宜露神」的语感定的，
   * 不是照测量定的 —— 人的睑裂高普遍**小于**虹膜直径（虹膜约 11.7mm、
   * 睑裂高约 9–11mm），于是这个比值天然压在 0.6 上下：
   * 规范脸实测 0.588、真人脸夹具 0.587，两张都在中和档下沿之外。
   * 后果是凡是测过的人都判「眼神含蓄」，都拿到忌相「目光藏 —— 城府较深」，
   * 而贵格「目光清明」（需 ≥0.85）在解剖上几乎不可能达到。
   *
   * 之后按 N=2 重设过一次；现改用 33 人实测的百分位（中位 0.73）。
   */
  openness: { veryLo: 0.555, lo: 0.637, hi: 0.837, veryHi: 0.922 } satisfies BandSpec, // 人群

  /** 鼻长 ÷ IOD。规范脸 0.603 */
  noseLen: { veryLo: 0.508, lo: 0.542, hi: 0.585, veryHi: 0.615 } satisfies BandSpec, // 人群
  /** 鼻翼宽 ÷ IOD。规范脸 0.402 */
  alarWidth: { veryLo: 0.43, lo: 0.447, hi: 0.495, veryHi: 0.54 } satisfies BandSpec, // 人群，上侧按东亚脸放宽
  alarFull: 0.434,
  /** 鼻梁偏移 ÷ IOD。规范脸 ≈0（中轴上），此项是「越小越直」，不用 around */
  /**
   * ⚠️ 已不再用于判断。该项列入 core/evidenceOnly（判线离实测量级 11–52 倍），
   * 规则层只报数值。区间保留，供 differentiation 审计对照与将来重设参考。
   */
  bridgeDeviation: { veryLo: 0.004, lo: 0.01, hi: 0.025, veryHi: 0.045 } satisfies BandSpec,
  /** 山根深度突出，已在 metrics 中归一化到 0–1。实测 0.47/0.57，收窄至 ±15%。CALIBRATE */
  bridgeHeight: { veryLo: 0.21, lo: 0.3, hi: 0.445, veryHi: 0.5 } satisfies BandSpec, // 人群，下侧按东亚脸放宽
  /** 准头饱满度 0–1。实测 0.41/0.61，收窄至 ±15%。CALIBRATE */
  tipFullness: { veryLo: 0.24, lo: 0.3, hi: 0.388, veryHi: 0.42 } satisfies BandSpec, // 人群，下侧按东亚脸放宽
  /** 鼻孔暴露占比。收窄至 ±15%。CALIBRATE */
  nostrilShow: { veryLo: 0.075, lo: 0.095, hi: 0.13, veryHi: 0.16 } satisfies BandSpec,
  nostrilHidden: 0.1,
  nostrilExposed: 0.22,
  /** 鼻翼宽 ÷ 鼻长 */
  noseAspect: { veryLo: 0.71, lo: 0.77, hi: 0.87, veryHi: 0.94 } satisfies BandSpec, // 人群

  /** 口宽 ÷ 鼻翼宽。人群中位 1.248；同一人换张照片就变，见 limits.ts，目前不下判断 */
  mouthAlar: { veryLo: 1.12, lo: 1.2, hi: 1.29, veryHi: 1.38 } satisfies BandSpec, // 人群
  mouthWide: 1.29,
  mouthNarrow: 1.2,
  /** 上下唇合计厚度 ÷ IOD。规范脸 0.159 */
  lipThickness: { veryLo: 0.109, lo: 0.155, hi: 0.207, veryHi: 0.237 } satisfies BandSpec, // 人群
  lipThick: 0.207,
  lipThin: 0.155,
  /** 口角上扬量 ÷ 口宽。规范脸接近 0（中性表情），保持绝对阈值 */
  cornerLift: { veryLo: -0.05, lo: -0.02, hi: 0.03, veryHi: 0.06 } satisfies BandSpec,
  cornerUp: 0.03,
  cornerDown: -0.03,
  /** 人中长 ÷ IOD。规范脸 0.148 */
  philtrumLen: { veryLo: 0.148, lo: 0.17, hi: 0.203, veryHi: 0.222 } satisfies BandSpec, // 人群
  philtrumLong: 0.203,
  philtrumShort: 0.17,

  /**
   * 下颌角判线（度，越小越方硬）。
   *
   * 与骨相的 `guxiang/thresholds.ts` 里 gonialSquare / gonialSoft **是同一对数**，
   * 因为量的是同一个角：`angleAt(颧, 颌角, 下巴尖)`，两侧取平均。
   * 之所以在这里再写一遍而不是 import —— guxiang 已经 import 了 mianxiang/landmarks，
   * 反向再引会成环。`__tests__/thresholds-sync.test.ts` 钉住两边相等，不会各走各的。
   *
   * ⚠️ 这两条线本身仍是工程判断（骨相那边就没标校准来源），但它是**既有的**判断：
   * 三维那边原来另拍了一个 90°/160° 的区间，实测两张脸都挤在 0.21–0.28，
   * 刻度七十度的跨度里只用得到两成。改为沿用这一对，至少两处口径一致。
   */
  gonialSquare: 125,
  gonialSoft: 145,

  /** 对称性 */
  symmetryTol: 0.08,
  symmetryGood: 0.85,

  /** 十二宫饱满度（明暗+z 推导，0–1）。收窄至 ±15%。CALIBRATE */
  palaceFullness: { veryLo: 0.36, lo: 0.44, hi: 0.60, veryHi: 0.68 } satisfies BandSpec,
  /** 田宅宫：眉眼间距 ÷ 单眼宽。规范脸 0.498 */
  tianzhai: { veryLo: 0.237, lo: 0.292, hi: 0.47, veryHi: 0.55 } satisfies BandSpec, // 人群，上侧按东亚脸放宽

  /**
   * 卧蚕 / 泪堂（男女宫）。明暗起伏推断，受光照方向影响大，CALIBRATE
   * ridge：亮脊与其下暗沟的落差；hollow：眼下带比颊部暗多少
   */
  woCanRidge: { veryLo: 0.095, lo: 0.11, hi: 0.15, veryHi: 0.18 } satisfies BandSpec,
  woCanFull: 0.1, // 人群约前 7%
  tearTroughHollow: 0.36, // 人群约前 15%
  /** 相对同脸平颊起伏的倍数。有基线时以它为准 —— 绝对值里混着光照方向 */
  woCanRidgeRatio: 1.8,

  /**
   * 法令纹。depth 是沿线局部暗度的中位数，continuity 是测得到纹沟的采样点占比。
   * 两者都过线才算「法令深长」—— 只深不连多半是鼻侧阴影，CALIBRATE
   */
  nasolabial: { veryLo: 0.075, lo: 0.085, hi: 0.115, veryHi: 0.14 } satisfies BandSpec,
  nasolabialDeep: 0.15,
  nasolabialFaint: 0.06,
  nasolabialContinuity: 0.6,
  /** 笑的时候人人都有法令。深到这个程度才不是笑出来的 */
  nasolabialDeepSmiling: 0.3,
  /** 相对同脸平颊纹理的倍数。有基线时以它为准，绝对深度退为兜底 */
  nasolabialDeepRatio: 2.2,
  nasolabialFaintRatio: 1.3,

  /** 痣：相对周围肤色的暗度落差，低于此值不认为是痣。CALIBRATE */
  moleContrast: 0.16,
  /**
   * 「显痣」的判线：又大又深的才算，记 very_low；其余记 low。
   *
   * 传统相术里痣论轻重看的是「显」与「隐」—— 隐痣不作重断。
   * 两条都过线才算显，只深不大多半是痘印或色斑残留。CALIBRATE
   */
  moleProminentContrast: 0.26,
  /** 直径 ÷ IOD。约合成年人脸上 1.5mm 以上的痣 */
  moleProminentSize: 0.025,

  /** 气色。像素类指标，CALIBRATE */
  complexion: {
    ruddy: 0.5,
    pale: -0.8,
    yellow: 0.8,
    uneven: 0.7,
    uniformGood: 0.85,
    brightL: 62,
    darkL: 42,
  },

  /**
   * 五形分类判据。规范脸：面宽高比 0.877、颌颧比 0.775、额颧比 0.670。
   * 判线按规范脸左右偏移设置，避免所有人都落进同一形。
   */
  fiveElements: {
    wideFW: 0.92, // 明显宽于规范脸
    narrowFW: 0.83, // 明显窄于规范脸
    squareJC: 0.82,
    fullJC: 0.86,
    narrowJC: 0.73,
    wideFC: 0.72,
    /** 下颌轮廓曲率半径 ÷ IOD。CALIBRATE */
    sharpCR: 0.35,
    roundCR: 0.55,
    minScore: 0.55,
  },
} as const
