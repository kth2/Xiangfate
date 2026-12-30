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
  ShouxiangDerived,
  TixiangDerived,
} from './types'
import { collectVerdicts } from './verdicts'

export interface DigestPoint {
  name: string
  text: string
  inferred: boolean
}

export interface Digest {
  headline: string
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
        seen('face.threeCourts') ? COURT[d.courtDominance] : '',
      ]
        .filter(Boolean)
        .join(' · ') || '面相'
    }
    case 'shouxiang': {
      const d = env.derived as ShouxiangDerived
      const seen = Object.values(d.lineDetection).filter((l) => l?.detected).length
      return `${d.handType.primary} · 辨出 ${seen} 条掌线`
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
      })),
      ...verdicts
        .filter((v) => v.tone === tone && !covered.has(v.featureId))
        .map((v) => ({ name: v.name, text: v.text, inferred: v.inferred })),
    ]
    // 六成人都有的象，有别的可说时就让位
    const rare = points.filter((p) => !COMMONPLACE.has(p.name))
    return [...rare, ...points.filter((p) => COMMONPLACE.has(p.name))].slice(0, MAX_POINTS)
  }

  return {
    headline: headlineOf(env),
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
}): string {
  const d = buildDigest(input.envelope)
  const line = (p: DigestPoint) => `· ${p.name}：${p.text}`
  const plain = input.report
    .replace(/^#{1,6}\s+(.*)$/gm, '【$1】')
    .replace(/\*\*/g, '')
    .replace(/^\s*[-*]\s+/gm, '· ')
    .trim()
  return [
    `${input.title}｜${d.headline}`,
    d.strengths.length ? `长处\n${d.strengths.map(line).join('\n')}` : '',
    d.cautions.length ? `留意\n${d.cautions.map(line).join('\n')}` : '',
    plain,
    `—— 相由\n${input.disclaimer}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
