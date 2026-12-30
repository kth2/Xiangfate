/**
 * 一眼看懂：把几十项特征收成「一句定性 + 最多两条长处 + 最多两条留意」。
 *
 * 全部从已算好的组合之象与断语里挑，不造新话、不经 AI ——
 * 所以没配 Key 的人也有一份能看的结果，且同一张照片每次都一样。
 *
 * ⚠️ 本文件属于 src/core，只放纯数据与纯函数。
 */

import { isEvidenceOnly } from './evidenceOnly'
import type {
  AnalysisEnvelope,
  GuxiangDerived,
  MianxiangDerived,
  TixiangDerived,
} from './types'
import { plainOf, plainOfLabel, type Plain } from './plain'
import { collectVerdicts } from './verdicts'

export interface DigestPoint {
  name: string
  /** 相书口气的原句 */
  text: string
  inferred: boolean
  /** 白话。没有对照的就退回 text */
  plain: Plain | null
}

export interface Digest {
  headline: string
  /** 标题里的脸型是什么意思。「由字脸」不是人人都懂 */
  gloss?: string
  strengths: DigestPoint[]
  cautions: DigestPoint[]
  /** 这次测量整体靠不靠得住 */
  reliability: { level: 'high' | 'medium' | 'low'; label: string }
}

const MAX_POINTS = 2

const COURT: Record<MianxiangDerived['courtDominance'], string> = {
  upper: '上停为重',
  middle: '中停为重',
  lower: '下停为重',
  balanced: '三停匀称',
}

function headlineOf(env: AnalysisEnvelope): string {
  switch (env.analysisType) {
    case 'mianxiang': {
      const d = env.derived as MianxiangDerived
      const el = d.fiveElements.primary
      // 没量到的就不写进标题 —— 额头被头发盖住时，不能还说「三停匀称」
      const seen = (id: string) => !env.unavailable.some((u) => u.id === id)
      return [
        seen('face.fiveElements') ? (el === '兼形' ? '五行兼形' : `${el}形`) : '',
        seen('face.shape') ? d.faceShape : '',
        seen('face.threeCourts') &&
        // 合看时 balanced 也可能只是「没说到一块去」，得真有那一条才算
        ((env.capture.photos ?? 1) === 1 ||
          d.courtDominance !== 'balanced' ||
          env.features.some((f) => f.id === 'face.threeCourts.balance'))
          ? COURT[d.courtDominance]
          : '',
      ]
        .filter(Boolean)
        .join(' · ') || ((env.capture.photos ?? 1) > 1 ? '脸型还定不下来' : '面相')
    }
    case 'shouxiang': {
      const has = (l: string) => env.features.some((f) => f.label === l)
      const at = (id: string) => env.features.find((f) => f.id === id)?.label
      return (
        [at('hand.type'), has('断掌') ? '断掌' : at('hand.line.head'), has('断掌') ? '' : at('hand.line.heart')]
          .filter(Boolean)
          .join(' · ') || at('hand.line.life') || at('hand.line.gap') || '手相'
      )
    }
    case 'guxiang': {
      const d = env.derived as GuxiangDerived
      return [d.headShape.value, d.boneThickness, d.boneFleshLabel].filter(Boolean).join(' · ')
    }
    case 'tixiang': {
      const d = env.derived as TixiangDerived
      return `${d.somatotype.primary} · ${d.posture.label}`
    }
  }
}

function glossOf(env: AnalysisEnvelope): string | undefined {
  if (env.analysisType !== 'mianxiang') return undefined
  const shape = env.features.find((f) => f.id === 'face.shape')
  return shape && plainOfLabel(shape.label)?.see.split('：')[1]
}

export interface RetakeTip {
  action: string
  labels: string[]
}

/** 「摘下眼镜」能多看哪几项。只收照着做就有用的，测不准的老毛病不在此列 */
export function retakeTips(env: AnalysisEnvelope): RetakeTip[] {
  const byAction = new Map<string, string[]>()
  for (const u of env.unavailable) {
    const action = u.detail.match(/([^。，]+)再拍就能看$/)?.[1]
    if (action) byAction.set(action, [...(byAction.get(action) ?? []), u.label])
  }
  return [...byAction]
    .map(([action, labels]) => ({ action, labels }))
    .sort((a, b) => b.labels.length - a.labels.length)
}

const COMMONPLACE = new Set(['骨肉相称'])

export function buildDigest(env: AnalysisEnvelope): Digest {
  const verdicts = collectVerdicts(env.features)
  const configs = env.configurations?.detected ?? []

  const pick = (tone: 'gui' | 'ji'): DigestPoint[] => {
    // 组合之象在前：几处合看的判断，比单看一处更有分量
    const fromConfigs = configs
      .filter((c) => c.tone === tone)
      .sort((a, b) => b.confidence - a.confidence)
    // 已经被组合讲过的部位不再单独占一条，免得两条说的是同一件事
    const covered = new Set(fromConfigs.flatMap((c) => c.chain.map((l) => l.featureId)))
    const points = [
      ...fromConfigs.map((c) => ({
        name: c.configuration,
        text: c.meaning,
        inferred: c.chain.some((l) => l.numeralRestricted),
        plain: plainOf(c.configuration, c.meaning),
      })),
      ...verdicts
        .filter((v) => v.tone === tone && !covered.has(v.featureId))
        .map((v) => ({
          name: v.name,
          text: v.text,
          inferred: v.inferred,
          plain: plainOf(v.name, v.text),
        })),
    ]
    // 六成人都有的象，有别的可说时就让位
    const rare = points.filter((p) => !COMMONPLACE.has(p.name))
    return [...rare, ...points.filter((p) => COMMONPLACE.has(p.name))].slice(0, MAX_POINTS)
  }

  return {
    headline: headlineOf(env),
    gloss: glossOf(env),
    strengths: pick('gui'),
    cautions: pick('ji'),
    reliability: reliabilityOf(env),
  }
}

function reliabilityOf(env: AnalysisEnvelope): Digest['reliability'] {
  const used = env.features.filter((f) => !isEvidenceOnly(f.id))
  const avg = used.length ? used.reduce((s, f) => s + f.confidence, 0) / used.length : 0
  const score = Math.min(avg, env.capture.quality.score)
  // 照片有明说的问题（在笑、偏色……）时，不能同时又告诉用户「测得较稳」
  // 几张合看之后，「稳不稳」看的是一致，不再是哪一张清不清楚
  const photos = env.capture.photos ?? 1
  if (photos > 1) return { level: 'high', label: `${photos} 张照片合看，只留说法一致的` }
  if (score >= 0.7 && !env.capture.quality.issues.length) return { level: 'high', label: '照片清楚，测得较稳' }
  if (score >= 0.5) return { level: 'medium', label: '大致可信，个别项仅供参考' }
  return { level: 'low', label: '照片条件一般，建议重拍再看' }
}

/** 分享／复制用的纯文本。末尾一律带免责声明，调用方省不掉 */
export function buildShareText(input: {
  title: string
  envelope: AnalysisEnvelope
  report: string
  disclaimer: string
  /** 放在要点之后的整段文字，如面相的直断 */
  extra?: string
}): string {
  const d = buildDigest(input.envelope)
  const line = (p: DigestPoint) => 
    p.plain ? `· ${p.plain.see}。相书说：${p.plain.say}` : `· ${p.name}：${p.text}`
  const plain = input.report
    .replace(/^#{1,6}\s+(.*)$/gm, '【$1】')
    .replace(/\*\*/g, '')
    .replace(/^\s*[-*]\s+/gm, '· ')
    .trim()
  return [
    `${input.title}｜${d.headline}`,
    d.strengths.length ? `长处\n${d.strengths.map(line).join('\n')}` : '',
    d.cautions.length ? `留意\n${d.cautions.map(line).join('\n')}` : '',
    input.extra ?? '',
    plain,
    `—— 相由\n${input.disclaimer}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
