/**
 * 相士断法：定格局 → 断事 → 对流年。
 *
 * 规则层回答「这个部位长什么样、相书怎么说」，一条一句，散的。
 * 相士坐下来不是这么讲的：先看整体定一句，再按人问的事（性情、财、业、情、亲、晚景）
 * 把几个部位合起来断，最后问岁数，看眼下的运走到哪个部位。这一层做后面这几件事。
 *
 * 口气是直断，不绕弯子，也不替人说好话。但三条不变：
 *   · 每一断都挂着「看的是哪里」，那里没测到就不断
 *   · 说的是相书的话，界面与 prompt 都这样冠名
 *   · 不断寿夭、不断病、不把配偶子女的祸福算在此人头上（docs/07 第一节）
 *
 * ⚠️ 纯函数。
 */

import type { AnalysisEnvelope, MianxiangDerived } from '@/core/types'

export type Tone = 'gui' | 'ji' | 'plain'

export const TOPICS = ['性情', '财运', '事业', '感情', '家人', '晚年'] as const
export type Topic = (typeof TOPICS)[number]

interface Rule {
  topic: Topic
  /** 这些 label 同时在，才算 */
  when: string[]
  tone: Tone
  say: string
  /** 看的是哪里，给人对照镜子 */
  look: string
}

/** 同一件事按顺序试：合看的在前，单看的在后，平常的垫底 */
const RULES: Rule[] = [
  /* ---- 性情 ---- */
  { topic: '性情', when: ['三白眼'], tone: 'ji', say: '性子硬，认死理，人情看得淡，翻脸也快', look: '黑眼珠下露白' },
  { topic: '性情', when: ['印堂偏窄', '眼神含蓄'], tone: 'ji', say: '心事重，城府深，一件小事能在心里磨很久', look: '眉间窄、眼神收' },
  { topic: '性情', when: ['眼神含蓄', '印堂宽广'], tone: 'plain', say: '有城府，心眼却不小。话不说满，但不记仇', look: '眼神收、眉间宽' },
  { topic: '性情', when: ['田宅紧凑', '印堂宽广'], tone: 'plain', say: '火气来得快，去得也快，吵完就忘', look: '眉眼近、眉间宽' },
  { topic: '性情', when: ['印堂偏窄'], tone: 'ji', say: '心眼窄，想不开，容易自己跟自己过不去', look: '眉间' },
  { topic: '性情', when: ['眼神含蓄'], tone: 'ji', say: '城府深，话只说三分，别人摸不透你', look: '眼神' },
  { topic: '性情', when: ['一字眉'], tone: 'ji', say: '倔。认定的事谁劝都没用，吃亏也吃在这上头', look: '眉形' },
  { topic: '性情', when: ['田宅紧凑'], tone: 'ji', say: '性子急，火气上来压不住，话出口才后悔', look: '眉眼之间' },
  { topic: '性情', when: ['眼神清明'], tone: 'gui', say: '心里藏不住奸，是非分得清，不做亏心事', look: '眼神' },
  { topic: '性情', when: ['八字眉'], tone: 'plain', say: '外冷内热，散漫，不爱被人管', look: '眉形' },
  { topic: '性情', when: ['丹凤眼'], tone: 'plain', say: '精明，爱恨分明，心里有数却不说破', look: '眼形' },
  { topic: '性情', when: ['垂眼'], tone: 'plain', say: '心软，临到拿主意就退', look: '眼形' },
  { topic: '性情', when: ['圆眼'], tone: 'plain', say: '直肠子，高兴不高兴都写在脸上', look: '眼形' },
  { topic: '性情', when: ['金形之相'], tone: 'plain', say: '刚硬，说一不二，眼里容不得沙子', look: '五形属金' },
  { topic: '性情', when: ['木形之相'], tone: 'plain', say: '耿直，有才也有傲气，不肯随大流', look: '五形属木' },
  { topic: '性情', when: ['水形之相'], tone: 'plain', say: '脑子活，会做人，心思也多，未必专一', look: '五形属水' },
  { topic: '性情', when: ['火形之相'], tone: 'plain', say: '急性子，说干就干，热得快也凉得快', look: '五形属火' },
  { topic: '性情', when: ['土形之相'], tone: 'plain', say: '稳，说到做到，就是守旧，转弯慢', look: '五形属土' },
  { topic: '性情', when: ['印堂宽广'], tone: 'gui', say: '心宽，不记仇，过了就过了', look: '眉间' },

  /* ---- 财运 ---- */
  { topic: '财运', when: ['准头清秀', '鼻翼清秀'], tone: 'ji', say: '财薄。来得慢去得快，有破财之象，投机的钱别碰', look: '鼻头、鼻翼' },
  { topic: '财运', when: ['准头丰圆', '鼻翼清秀'], tone: 'ji', say: '赚得到，守不住，钱过手就散', look: '鼻头有肉、鼻翼窄' },
  { topic: '财运', when: ['准头丰圆', '鼻翼丰满'], tone: 'gui', say: '财星有库。正财厚，进得来也收得住', look: '鼻头、鼻翼' },
  { topic: '财运', when: ['准头清秀', '鼻翼丰满'], tone: 'ji', say: '胆子大，敢去搏，可根子浅，大进也大出', look: '鼻翼张、鼻头少肉' },
  { topic: '财运', when: ['准头丰圆'], tone: 'gui', say: '正财稳，靠本事吃饭，手里聚得起钱', look: '鼻头' },
  { topic: '财运', when: ['准头清秀'], tone: 'ji', say: '财无根，聚散不定，不是大富的相', look: '鼻头' },
  { topic: '财运', when: ['鼻翼清秀'], tone: 'ji', say: '库门漏，留不住钱，借出去的多半难讨', look: '鼻翼' },
  { topic: '财运', when: ['鼻翼丰满'], tone: 'gui', say: '守财，钱到手里不轻易放', look: '鼻翼' },
  { topic: '财运', when: ['田宅宽阔'], tone: 'gui', say: '有置业之福，房产上能留得住', look: '眉眼之间' },
  { topic: '财运', when: ['田宅紧凑'], tone: 'ji', say: '产业难守，祖上留的也不易留住', look: '眉眼之间' },
  { topic: '财运', when: ['准头端正'], tone: 'plain', say: '中等之财。饿不着，也不是横财命', look: '鼻头' },
  { topic: '财运', when: ['鼻翼适中'], tone: 'plain', say: '进出相抵，日子过得去', look: '鼻翼' },

  /* ---- 事业 ---- */
  { topic: '事业', when: ['中停丰隆', '山根偏平'], tone: 'plain', say: '运在中年，坎也在中年。四十上下先跌一跤，爬起来才真正发力', look: '眉到鼻底、鼻梁起处' },
  { topic: '事业', when: ['中停丰隆', '法令浅淡'], tone: 'plain', say: '中年闯得出来，只是威不立，功劳要自己开口争', look: '眉到鼻底、法令纹' },
  { topic: '事业', when: ['法令深长', '山根隆起'], tone: 'gui', say: '掌事的相。自己立得起门户，底下人也服', look: '法令纹、鼻梁起处' },
  { topic: '事业', when: ['山根偏平', '法令浅淡'], tone: 'ji', say: '中年有坎，又没人听你号令，单打独斗吃亏，要靠贵人', look: '鼻梁起处、法令纹' },
  { topic: '事业', when: ['中停丰隆'], tone: 'gui', say: '运在中年，靠自己闯得出来', look: '眉到鼻底' },
  { topic: '事业', when: ['法令深长'], tone: 'gui', say: '有威，能管人，中年以后说话算数', look: '法令纹' },
  { topic: '事业', when: ['山根隆起'], tone: 'gui', say: '骨头硬，敢扛事，适合自己做主', look: '鼻梁起处' },
  { topic: '事业', when: ['山根偏平'], tone: 'ji', say: '四十上下有一道坎，根基容易动，别在那时候孤注一掷', look: '鼻梁起处' },
  { topic: '事业', when: ['天庭饱满'], tone: 'gui', say: '靠脑子吃饭，年轻时就有人提携', look: '额头' },
  { topic: '事业', when: ['上停偏窄'], tone: 'ji', say: '没有祖荫，白手起家，年轻时碰壁多', look: '额头' },
  { topic: '事业', when: ['法令浅淡'], tone: 'ji', say: '威不立，容易替人做嫁衣，功劳让别人拿走', look: '法令纹' },
  { topic: '事业', when: ['中停平和'], tone: 'ji', say: '中年平平，替人做事比自己当老板稳', look: '眉到鼻底' },
  { topic: '事业', when: ['眉短于目'], tone: 'ji', say: '贵人少，路多半自己一步步走', look: '眉毛' },
  { topic: '事业', when: ['眉长过目'], tone: 'gui', say: '有朋友抬举，合伙比单干强', look: '眉毛' },
  { topic: '事业', when: ['山根平顺'], tone: 'plain', say: '不上不下，稳扎稳打，没有大跌也难暴起', look: '鼻梁起处' },
  { topic: '事业', when: ['法令端正'], tone: 'plain', say: '本分做事，职位慢慢往上走', look: '法令纹' },

  /* ---- 感情 ---- */
  { topic: '感情', when: ['桃花眼', '唇薄'], tone: 'ji', say: '招桃花却不肯交心，情来得快去得也快，姻缘多离合', look: '眼形、嘴唇' },
  { topic: '感情', when: ['唇厚', '眉毛疏朗'], tone: 'plain', say: '心里重情，面上冷，对方要处久了才知道', look: '嘴唇厚、眉毛淡' },
  { topic: '感情', when: ['唇厚', '眼神含蓄'], tone: 'plain', say: '用情深，却不肯说，常让人误会', look: '嘴唇厚、眼神收' },
  { topic: '感情', when: ['三白眼'], tone: 'ji', say: '对枕边人也硬，冷起来伤人，姻缘易生离合', look: '黑眼珠下露白' },
  { topic: '感情', when: ['桃花眼'], tone: 'ji', say: '桃花重，招人，自己也容易动心，婚前婚后都多波折', look: '眼形' },
  { topic: '感情', when: ['泪堂深陷'], tone: 'ji', say: '为情所累，付出多，得回来的少', look: '眼睛下面' },
  { topic: '感情', when: ['唇薄'], tone: 'ji', say: '情薄，嘴又利，吵起来专挑痛处说', look: '嘴唇' },
  { topic: '感情', when: ['卧蚕丰隆'], tone: 'gui', say: '异性缘好，不愁没人喜欢', look: '眼睛下面' },
  { topic: '感情', when: ['唇厚'], tone: 'gui', say: '重情，对人掏心掏肺，也容易被情字拖住', look: '嘴唇' },
  { topic: '感情', when: ['眉毛疏朗'], tone: 'ji', say: '情淡，热不起来，对方常觉得你心不在', look: '眉毛' },
  { topic: '感情', when: ['眼神含蓄'], tone: 'ji', say: '心事不说，两个人容易越过越远', look: '眼神' },
  { topic: '感情', when: ['泪堂平顺'], tone: 'plain', say: '平顺，没有大风浪，也不算热烈', look: '眼睛下面' },
  { topic: '感情', when: ['唇厚适中'], tone: 'plain', say: '有情有理，过日子的相', look: '嘴唇' },
  { topic: '感情', when: ['眼神清明'], tone: 'gui', say: '用情干净，不脚踏两条船', look: '眼神' },
  { topic: '感情', when: ['目光平和'], tone: 'plain', say: '温吞，不会说好听的，胜在长久', look: '眼神' },

  /* ---- 家人 ---- */
  { topic: '家人', when: ['上停偏窄', '眉短于目'], tone: 'ji', say: '六亲少靠。父母帮不上，兄弟各顾各，早早离家自立', look: '额头、眉毛' },
  { topic: '家人', when: ['天庭饱满', '眉长过目'], tone: 'gui', say: '上有父母荫，旁有兄弟帮，出身不差', look: '额头、眉毛' },
  { topic: '家人', when: ['上停偏窄'], tone: 'ji', say: '祖荫薄，父母能给的有限，早早要自己打算', look: '额头' },
  { topic: '家人', when: ['眉短于目'], tone: 'ji', say: '兄弟缘薄，各管各的，借不上力', look: '眉毛' },
  { topic: '家人', when: ['人中浅短'], tone: 'ji', say: '子女缘薄，老来别把指望都放在儿女身上', look: '人中' },
  { topic: '家人', when: ['天庭饱满'], tone: 'gui', say: '得父母荫，小时候没吃大苦', look: '额头' },
  { topic: '家人', when: ['眉长过目'], tone: 'gui', say: '兄弟姐妹得力，有事肯出手', look: '眉毛' },
  { topic: '家人', when: ['人中深长'], tone: 'gui', say: '子女缘厚，老来有人靠', look: '人中' },
  { topic: '家人', when: ['眉毛疏朗'], tone: 'ji', say: '跟家里人不亲，话少，来往也少', look: '眉毛' },
  { topic: '家人', when: ['人中端正'], tone: 'plain', say: '家里平顺，没有大恩怨', look: '人中' },
  { topic: '家人', when: ['眉与目齐'], tone: 'plain', say: '兄弟不亲不疏，有事能商量', look: '眉毛' },

  /* ---- 晚年 ---- */
  { topic: '晚年', when: ['地阁方圆'], tone: 'gui', say: '晚景好，越老越稳，有产有人', look: '下巴' },
  { topic: '晚年', when: ['下停偏窄', '人中浅短'], tone: 'ji', say: '晚景清冷。底子薄，儿女又靠不上，钱要早早备下', look: '下巴、人中' },
  { topic: '晚年', when: ['下停偏窄'], tone: 'ji', say: '晚运走低，老来还得操劳，四五十岁就要把钱存够', look: '下巴' },
  { topic: '晚年', when: ['人中深长'], tone: 'gui', say: '晚年有依靠，儿孙绕膝', look: '人中' },
  { topic: '晚年', when: ['人中浅短'], tone: 'ji', say: '晚年偏冷清，朋友比儿女靠得住', look: '人中' },
  { topic: '晚年', when: ['三停平均'], tone: 'gui', say: '一路平着走到老，不大起也不大落', look: '三停' },
  { topic: '晚年', when: ['中停丰隆'], tone: 'plain', say: '中年是最高处，往后是守，别再大动', look: '三停' },
  { topic: '晚年', when: ['天庭饱满'], tone: 'plain', say: '好运在前半生，老来靠的是前头攒下的', look: '三停' },
]

export interface Judgement {
  topic: Topic
  tone: Tone
  /** 最多两句 */
  lines: { say: string; look: string; tone: Tone }[]
}

const labelsOf = (env: AnalysisEnvelope) => new Set(env.features.map((f) => f.label))

/** 断六事。某件事没有一处测得准，就不出现 */
export function judge(env: AnalysisEnvelope): Judgement[] {
  const have = labelsOf(env)
  return TOPICS.flatMap((topic) => {
    const used = new Set<string>()
    const lines: Judgement['lines'] = []
    for (const r of RULES) {
      if (r.topic !== topic || !r.when.every((w) => have.has(w))) continue
      // 已经合看过的部位不再单说一遍
      if (r.when.some((w) => used.has(w))) continue
      // 前面已经有实断了，就不拿平常话凑数
      if (lines.length && (lines.length === 2 || r.tone === 'plain')) continue
      r.when.forEach((w) => used.add(w))
      lines.push({ say: r.say, look: r.look, tone: r.tone })
    }
    if (!lines.length) return []
    const tones = new Set(lines.map((l) => l.tone))
    const tone: Tone = tones.has('ji') ? 'ji' : tones.has('gui') ? 'gui' : 'plain'
    return [{ topic, tone, lines }]
  })
}

/* ============================================================
   定格局：坐下来先说的那一句
   ============================================================ */

const COURT_OPEN: Record<MianxiangDerived['courtDominance'], string> = {
  upper: '好运来得早，前半生是高处',
  middle: '运在中年，三十到五十是关键',
  lower: '先苦后甜，好运在后头',
  balanced: '三停匀称，一生没有大起大落',
}

export function opening(env: AnalysisEnvelope): string {
  const have = labelsOf(env)
  const parts: string[] = []
  const el = ['金', '木', '水', '火', '土'].find((e) => have.has(`${e}形之相`))
  if (el) parts.push(`${el}形人`)
  else if (have.has('兼形之相')) parts.push('五行兼杂，不成一格，一生起落多')

  if (have.has('眼神清明')) parts.push('眼里有神')
  else if (have.has('眼神含蓄')) parts.push('神藏在里面，不露')
  else if (have.has('目光平和')) parts.push('神定')

  const court = (env.derived as MianxiangDerived).courtDominance
  const courtSeen = env.features.some((f) => f.id.startsWith('face.threeCourts'))
  if (courtSeen && (court !== 'balanced' || have.has('三停平均'))) parts.push(COURT_OPEN[court])
  return parts.length ? `${parts.join('，')}。` : ''
}

/* ============================================================
   流年：运走到哪个部位
   ============================================================ */

export interface Stage {
  from: number
  to: number
  /** 流年部位名 */
  spots: string
  /** 平白的位置 */
  place: string
  /** 这一段看哪些特征（id 前缀） */
  owns: string[]
}

/**
 * 《流年运气部位歌》（传《麻衣神相》）按岁数配部位，一岁一处；这里把相邻同区的并成一段。
 * 岁数一律虚岁。原歌男左女右，本应用左右两边合起来量，所以不分。
 * 1–14 看耳、46–47 看颧、58–59 看虎耳：正面照测不准，如实留白。
 */
export const STAGES: Stage[] = [
  { from: 1, to: 14, spots: '天轮至地轮', place: '耳朵', owns: [] },
  { from: 15, to: 27, spots: '火星、天中、天庭、司空、中正', place: '额头', owns: ['face.threeCourts.upper', 'face.threeCourts.upperWeak', 'face.threeCourts.balance'] },
  { from: 28, to: 28, spots: '印堂', place: '两眉之间', owns: ['face.palace.mingGong'] },
  { from: 29, to: 30, spots: '山林', place: '额角', owns: ['face.threeCourts.upper', 'face.threeCourts.upperWeak', 'face.threeCourts.balance'] },
  { from: 31, to: 34, spots: '凌云、紫气、繁霞、彩霞', place: '眉毛', owns: ['face.brow'] },
  { from: 35, to: 40, spots: '太阳、太阴、中阳、中阴、少阳、少阴', place: '眼睛', owns: ['face.eye', 'face.palace.nannv'] },
  { from: 41, to: 43, spots: '山根、精舍、光殿', place: '鼻梁起处', owns: ['face.nose.root'] },
  { from: 44, to: 45, spots: '年上、寿上', place: '鼻梁中段', owns: ['face.threeCourts.middle', 'face.threeCourts.middleWeak'] },
  { from: 46, to: 47, spots: '两颧', place: '颧骨', owns: [] },
  { from: 48, to: 50, spots: '准头、兰台、廷尉', place: '鼻头和鼻翼', owns: ['face.palace.caibo', 'face.nose.alar'] },
  { from: 51, to: 55, spots: '人中、仙库、食仓、禄仓', place: '人中一带', owns: ['face.mouth.philtrum'] },
  { from: 56, to: 57, spots: '法令', place: '法令纹', owns: ['face.nasolabial'] },
  { from: 58, to: 59, spots: '虎耳', place: '脸颊外侧', owns: [] },
  { from: 60, to: 60, spots: '水星', place: '嘴', owns: ['face.mouth.lip'] },
  { from: 61, to: 75, spots: '承浆、地库至地阁、腮骨', place: '下巴', owns: ['face.threeCourts.lower', 'face.threeCourts.lowerWeak', 'face.threeCourts.balance'] },
  { from: 76, to: 99, spots: '子位至亥位', place: '脸的外圈', owns: [] },
]

const GOOD = new Set([
  '天庭饱满', '三停平均', '印堂宽广', '眉长过目', '眼神清明', '卧蚕丰隆', '山根隆起',
  '中停丰隆', '准头丰圆', '鼻翼丰满', '人中深长', '法令深长', '唇厚', '地阁方圆',
])
const BAD = new Set([
  '上停偏窄', '印堂偏窄', '眉短于目', '眉毛疏朗', '眼神含蓄', '三白眼', '泪堂深陷', '山根偏平',
  '中停平和', '准头清秀', '鼻翼清秀', '人中浅短', '法令浅淡', '唇薄', '下停偏窄',
])

export type Luck = 'good' | 'mixed' | 'plain' | 'bad' | 'unknown'

const LUCK_SAY: Record<Luck, string> = {
  good: '这处生得好，运顺，该进就进',
  mixed: '这处有好有坏，机会和麻烦一起来',
  plain: '这处平常，平着过，不好不坏',
  bad: '这处有缺，阻力大，宜守不宜攻',
  unknown: '这处没看准，不断',
}

/** 一岁一处，自十五岁起。《流年运气部位歌》 */
const SPOTS =
  '火星 天中 日角 月角 天庭 辅角 辅角 司空 边城 边城 中正 丘陵 冢墓 印堂 山林 山林 凌云 紫气 繁霞 彩霞 ' +
  '太阳 太阴 中阳 中阴 少阳 少阴 山根 精舍 光殿 年上 寿上 颧骨 颧骨 准头 兰台 廷尉 人中 仙库 仙库 食仓 禄仓 ' +
  '法令 法令 虎耳 虎耳 水星 承浆 地库 地库 陂池 鹅鸭 金缕 金缕 归来 归来 颂堂 地阁 奴仆 奴仆 腮骨 腮骨'

/** 这一岁走哪一处。十五岁前看耳，七十五岁后看脸外圈，不细分 */
export const spotAt = (age: number): string | undefined => SPOTS.split(' ')[age - 15]

export interface StageLuck extends Stage {
  luck: Luck
  say: string
  /** 按哪几条断的 */
  because: string[]
}

export function readStages(env: AnalysisEnvelope): StageLuck[] {
  return STAGES.map((s) => {
    const fs = env.features.filter((f) => s.owns.some((p) => f.id === p || f.id.startsWith(`${p}.`)))
    const good = fs.filter((f) => GOOD.has(f.label))
    const bad = fs.filter((f) => BAD.has(f.label))
    // 三停那几段只在偏离时才有特征；判过而没偏离，就是平常
    const courtsRead = env.features.some((f) => f.id.startsWith('face.threeCourts'))
    const judged = fs.length > 0 || (courtsRead && s.owns.some((p) => p.startsWith('face.threeCourts')))
    const luck: Luck = !judged
      ? 'unknown'
      : good.length && bad.length
        ? 'mixed'
        : good.length
          ? 'good'
          : bad.length
            ? 'bad'
            : 'plain'
    return { ...s, luck, say: LUCK_SAY[luck], because: [...good, ...bad].map((f) => f.label) }
  })
}

/** 虚岁：生下来就一岁，过一个年长一岁。按公历年算，正月前后可能差一岁 */
export const nominalAge = (birthYear: number, now = new Date()) => now.getFullYear() - birthYear + 1

/* ============================================================
   给 AI 的那一份
   ============================================================ */

export function masterBlock(env: AnalysisEnvelope): string {
  const birthYear = env.subject?.birthYear
  const js = judge(env)
  const open = opening(env)
  if (!js.length && !open) return ''
  const lines = [
    '【相士断法 —— 由规则算出，直接采用，不要改软】',
    open && `定格局：${open}`,
    ...js.map((j) => `  · ${j.topic}：${j.lines.map((l) => `${l.say}（看${l.look}）`).join('；')}`),
  ]
  if (birthYear) {
    const age = nominalAge(birthYear)
    const i = STAGES.findIndex((s) => age >= s.from && age <= s.to)
    const all = readStages(env)
    const at = all[i]
    if (at) {
      const next = all.slice(i + 1).find((s) => s.luck !== 'unknown')
      lines.push(
        `流年：虚岁 ${age}，行运在${spotAt(age) ?? at.spots}（${at.place}，这一段是 ${at.from}–${at.to} 岁）。${at.say}。`,
        ...(next ? [`下一段：${next.from}–${next.to} 岁走${next.place}，${next.say}。`] : []),
        '流年只许复述上面这两句，写成「流年行至……」，不得另编某年某月会发生什么事。',
      )
    }
  }
  return lines.filter(Boolean).join('\n')
}
