/**
 * 断事的引擎：一件事按顺序试规则，合看的在前，单看的在后，平常的垫底。
 * 面相、手相各带各的规则表。纯函数。
 */

import type { AnalysisEnvelope } from './types'

export type Tone = 'gui' | 'ji' | 'plain'

export interface JudgeRule {
  topic: string
  /** 这些 label 同时在，才算 */
  when: string[]
  tone: Tone
  say: string
  /** 看的是哪里，给人对照 */
  look: string
}

export interface Judgement {
  topic: string
  tone: Tone
  /** 最多两句 */
  lines: { say: string; look: string; tone: Tone }[]
}

export const labelsOf = (env: AnalysisEnvelope) => new Set(env.features.map((f) => f.label))

/** 某件事没有一处测得准，就不出现 */
export function judgeWith(env: AnalysisEnvelope, topics: readonly string[], rules: JudgeRule[]): Judgement[] {
  const have = labelsOf(env)
  return topics.flatMap((topic) => {
    const used = new Set<string>()
    const lines: Judgement['lines'] = []
    for (const r of rules) {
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
