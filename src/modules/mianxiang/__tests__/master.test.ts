/** 相士断法：断六事、定格局、流年 */

import { describe, expect, it } from 'vitest'
import { guardReport } from '@/core/guard'
import { WORD_LISTS } from '@/core/guard.rules'
import type { AnalysisEnvelope } from '@/core/types'
import { judge, masterBlock, nominalAge, opening, readStages, spotAt, STAGES } from '../master'

const env = (features: [string, string][], over: object = {}) =>
  ({
    features: features.map(([id, label]) => ({ id, label })),
    derived: { courtDominance: 'balanced' },
    ...over,
  }) as unknown as AnalysisEnvelope

const topic = (e: AnalysisEnvelope, t: string) => judge(e).find((j) => j.topic === t)

describe('断六事', () => {
  it('鼻头与鼻翼合看，合看过就不再单说', () => {
    const t = topic(env([['face.palace.caibo', '准头丰圆'], ['face.nose.alar', '鼻翼清秀']]), '财运')!
    expect(t.lines.map((l) => l.say)).toEqual(['赚得到，守不住，钱过手就散'])
    expect(t.tone).toBe('ji')
  })

  it('没测到就不断，不拿别的话填', () => {
    expect(judge(env([]))).toEqual([])
    expect(topic(env([['face.eye.shape', '桃花眼']]), '财运')).toBeUndefined()
  })

  it('有实断时不拿平常话凑数，每件事最多两句', () => {
    const e = env([
      ['a', '三白眼'], ['b', '印堂偏窄'], ['c', '一字眉'], ['d', '火形之相'],
    ])
    const t = topic(e, '性情')!
    expect(t.lines).toHaveLength(2)
    expect(t.lines.every((l) => l.tone !== 'plain')).toBe(true)
  })

  it('直断的每一句都过得了硬边界：不断寿夭、病、不归咎配偶', () => {
    const labels = [
      '三白眼', '印堂偏窄', '眼神含蓄', '准头清秀', '鼻翼清秀', '山根偏平', '法令浅淡', '桃花眼', '唇薄',
      '泪堂深陷', '上停偏窄', '眉短于目', '人中浅短', '下停偏窄', '田宅紧凑', '眉毛疏朗',
    ]
    // 逐个单给，保证每条单看的断语都露面
    const said = labels.flatMap((l) => judge(env([['x', l]])).flatMap((j) => j.lines.map((x) => x.say))).join('')
    for (const [, words] of WORD_LISTS) for (const w of words) expect(said).not.toContain(w)
  })
})

describe('定格局', () => {
  it('五形、神、三停合成一句', () => {
    const e = env([['x', '火形之相'], ['y', '眼神清明'], ['face.threeCourts.middle', '中停丰隆']], {
      derived: { courtDominance: 'middle' },
    })
    expect(opening(e)).toBe('火形人，眼里有神，运在中年，三十到五十是关键。')
  })

  it('三停没量到就不提', () => {
    expect(opening(env([['x', '火形之相']]))).toBe('火形人。')
  })
})

describe('流年', () => {
  it('一岁到九十九岁，不重不漏', () => {
    for (let a = 1; a <= 99; a++) expect(STAGES.filter((s) => a >= s.from && a <= s.to), `${a} 岁`).toHaveLength(1)
  })

  it('部位与《流年运气部位歌》一致', () => {
    const song: [number, string][] = [
      [15, '火星'], [19, '天庭'], [22, '司空'], [25, '中正'], [28, '印堂'], [31, '凌云'], [34, '彩霞'],
      [35, '太阳'], [39, '少阳'], [41, '山根'], [45, '寿上'], [48, '准头'], [50, '廷尉'], [51, '人中'],
      [55, '禄仓'], [57, '法令'], [59, '虎耳'], [60, '水星'], [61, '承浆'], [64, '陂池'], [71, '地阁'], [75, '腮骨'],
    ]
    for (const [age, spot] of song) expect(spotAt(age), `${age} 岁`).toBe(spot)
    expect(spotAt(14)).toBeUndefined()
    expect(spotAt(76)).toBeUndefined()
  })

  it('没测到的部位不断；测了而平常的说平', () => {
    const s = readStages(env([['face.nose.root', '山根偏平'], ['face.threeCourts.middle', '中停丰隆']]))
    const luck = (a: number) => s.find((x) => a >= x.from && a <= x.to)!.luck
    expect(luck(41)).toBe('bad')
    expect(luck(20)).toBe('plain') // 三停判过，额头没有偏离
    expect(luck(31)).toBe('unknown') // 眉没测到
    expect(luck(46)).toBe('unknown') // 颧骨正面照测不准
  })

  it('虚岁：出生那年算一岁', () => {
    expect(nominalAge(1988, new Date('2026-12-30'))).toBe(39)
  })

  it('没填出生年份，不给 AI 任何流年', () => {
    const f: [string, string][] = [['face.nose.root', '山根偏平']]
    expect(masterBlock(env(f))).not.toContain('流年：')
    expect(masterBlock(env(f, { subject: { birthYear: new Date().getFullYear() - 40 } }))).toContain('流年：虚岁 41')
  })
})

describe('流年与过滤', () => {
  const keeps = (line: string) => guardReport(`## 特征识别\n${line}`).text.includes(line)

  it('大势放行，编出来的事不放行', () => {
    expect(keeps('流年行至山根，41 岁主有阻力，宜守。')).toBe(true)
    expect(keeps('流年行至山根，41 岁会离婚。')).toBe(false)
    expect(keeps('明年会发财。')).toBe(false)
  })
})
