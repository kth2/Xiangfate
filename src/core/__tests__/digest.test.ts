import { describe, expect, it } from 'vitest'
import { FOCUS_OPTIONS } from '@/copy/focus.zh-CN'
import { buildDigest, buildShareText } from '../digest'
import { TOPIC_POOL } from '../outline'
import { checkPhoto } from '../photoCheck'
import type { AnalysisEnvelope, FeatureItem } from '../types'

const feat = (id: string, label: string, confidence = 0.8): FeatureItem => ({
  id,
  category: '鼻',
  label,
  band: 'high',
  value: 1,
  status: 'measured',
  confidence,
  evidence: 'e',
  meaning: 'm',
  source: null,
})

function env(patch: Partial<AnalysisEnvelope> = {}): AnalysisEnvelope {
  return {
    schemaVersion: '2.0.0',
    analysisType: 'mianxiang',
    analysisId: 'x',
    capturedAt: '',
    locale: 'zh-CN',
    capture: {
      shots: ['front'],
      quality: { score: 0.9, resolution: 'ok', lighting: 'ok', sharpness: 'ok', occlusion: [], issues: [] },
    },
    features: [
      feat('face.nose.root', '山根隆起'),
      feat('face.mouth.width', '口阔'),
      feat('face.palace.mingGong', '印堂宽广', 0.9),
      feat('face.mouth.lip', '唇薄'),
    ],
    derived: {
      fiveElements: { primary: '水', primaryScore: 0.6 },
      faceShape: '由字脸',
      courtDominance: 'balanced',
      symmetryScore: 0.9,
    },
    unavailable: [],
    scorecard: { 气度格局: 3, 才智思辨: 3, 人际情感: 3, 执行意志: 3, 根基福泽: 3 },
    policy: { disclaimerRequired: true, forbidTopics: [] },
    ...patch,
  }
}

describe('一眼看懂', () => {
  it('长处与留意各最多两条，且不会混', () => {
    const d = buildDigest(env())
    expect(d.headline).toBe('水形 · 由字脸 · 三停匀称')
    expect(d.strengths).toHaveLength(2)
    expect(d.strengths[0].name).toBe('印堂宽广')
    expect(d.cautions.map((c) => c.name)).toEqual(['唇薄'])
  })

  it('组合排在前面，且它用过的部位不再单独占一条', () => {
    const link = {
      featureId: 'face.palace.mingGong',
      label: '印堂宽广',
      band: 'high' as const,
      value: 1,
      evidence: '',
      requirement: '',
      numeralRestricted: false,
    }
    const d = buildDigest(
      env({
        configurations: {
          detected: [
            { id: 'c', name: 'n', domain: '才智', configuration: '印堂开而山根连', tone: 'gui', meaning: 'x', source: '麻衣神相', basis: '', confidence: 0.4, chain: [link] },
          ],
          unmet: [],
          contradictions: [],
        },
      }),
    )
    expect(d.strengths[0].name).toBe('印堂开而山根连')
    expect(d.strengths.map((s) => s.name)).not.toContain('印堂宽广')
  })

  it('照片差时直说，不因为单项置信度高就报「较稳」', () => {
    const e = env()
    e.capture.quality.score = 0.4
    expect(buildDigest(e).reliability.level).toBe('low')
    e.capture.quality.score = 0.9
    expect(buildDigest(e).reliability.level).toBe('high')
    e.capture.quality.issues = ['在笑']
    expect(buildDigest(e).reliability.level).toBe('medium')
  })

  it('分享文本去掉 Markdown 记号，末尾一定带免责声明', () => {
    const t = buildShareText({ title: '面相', envelope: env(), report: '## 断语\n- **口阔**：好', disclaimer: '仅供娱乐' })
    expect(t).toContain('【断语】\n· 口阔：好')
    expect(t).not.toMatch(/\*\*|##/)
    expect(t.endsWith('仅供娱乐')).toBe(true)
  })
})

describe('关注方向', () => {
  it('每个选项都真能命中一个专题，否则选了等于没选', () => {
    for (const o of FOCUS_OPTIONS) {
      expect(TOPIC_POOL.some((t) => t.focusWords.some((w) => o.value.includes(w))), o.label).toBe(true)
    }
  })
})

describe('照片检查', () => {
  /** 明暗交错的图：清晰度够、亮度居中、无偏色 */
  const img = (() => {
    const w = 600
    const h = 600
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const v = (((i % w) >> 1) + (Math.floor(i / w) >> 1)) % 2 ? 170 : 120
      data.set([v, v, v, 255], i * 4)
    }
    return { width: w, height: h, data, colorSpace: 'srgb' } as unknown as ImageData
  })()
  const box = [{ x: 0.1, y: 0.05 }, { x: 0.9, y: 0.95 }]
  const smile = [{ categoryName: 'mouthSmileLeft', score: 0.8 }]

  it('端正清楚的照片直接放行', () => {
    expect(checkPhoto({ kind: 'front', img, landmarks: box }).level).toBe('good')
  })
  it('正面照在笑要提醒', () => {
    const r = checkPhoto({ kind: 'front', img, landmarks: box, blendshapes: smile })
    expect(r.level).toBe('fair')
    expect(r.issues.join()).toContain('在笑')
  })
  it('侧面照本来就该偏转，不能拿正面的姿态要求它', () => {
    const pose = { yaw: 80, pitch: 0, roll: 0 }
    expect(checkPhoto({ kind: 'profile', img, landmarks: box, pose }).level).toBe('good')
    expect(checkPhoto({ kind: 'front', img, landmarks: box, pose }).level).toBe('poor')
  })
  it('全身照没拍到脚要重拍', () => {
    const body = Array.from({ length: 33 }, (_, i) => ({ x: 0.5, y: i / 33, visibility: i > 26 ? 0.1 : 0.9 }))
    const r = checkPhoto({ kind: 'full_body', img, landmarks: body })
    expect(r.level).toBe('poor')
    expect(r.issues[0]).toContain('脚')
  })
})
