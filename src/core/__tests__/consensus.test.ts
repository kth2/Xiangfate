/** 几张合看，以及白话对照 */

import { describe, expect, it } from 'vitest'
import { combinePhotos } from '@/modules/mianxiang/combine'
import { FACE_CONFIGURATIONS } from '@/modules/mianxiang/configurations'
import { buildDigest, retakeTips } from '../digest'
import { plainOf, plainOfLabel } from '../plain'
import { isSamePhoto } from '../consensus'
import { TABLE } from '../verdicts'
import type { AnalysisEnvelope, FeatureItem } from '../types'

const feat = (id: string, label: string, confidence = 0.8): FeatureItem => ({
  id, label, confidence, category: '鼻', band: 'high', value: 1, status: 'measured', evidence: '', meaning: '', source: null,
})

function photo(features: FeatureItem[], over: Partial<AnalysisEnvelope> = {}): AnalysisEnvelope {
  return {
    schemaVersion: '2.0.0',
    analysisType: 'mianxiang',
    analysisId: 'a',
    capturedAt: '',
    locale: 'zh-CN',
    capture: {
      shots: ['front'],
      quality: { score: 0.8, resolution: 'ok', lighting: 'ok', sharpness: 'ok', occlusion: [], issues: [] },
    },
    features,
    derived: {
      fiveElements: { primary: '木', primaryScore: 1 },
      faceShape: '圆脸',
      courtDominance: 'balanced',
      symmetryScore: 1,
    },
    raw: { metrics: { 鼻长: 1 } },
    unavailable: [],
    scorecard: {} as never,
    policy: { disclaimerRequired: true, forbidTopics: [] },
    ...over,
  }
}

const labels = (e: AnalysisEnvelope) => e.features.map((f) => f.label)
const why = (e: AnalysisEnvelope, id: string) => e.unavailable.find((u) => u.id === id)?.detail

describe('几张合看', () => {
  it('只有一张时原样返回', () => {
    const p = photo([feat('face.nose.root', '山根隆起')])
    expect(combinePhotos([p])).toBe(p)
  })

  it('两张都这么说才留，说法不一的撤下并说明', () => {
    const e = combinePhotos([
      photo([feat('face.nose.root', '山根隆起'), feat('face.mouth.lip', '唇薄')]),
      photo([feat('face.nose.root', '山根隆起'), feat('face.mouth.lip', '唇厚')]),
    ])
    expect(labels(e)).toEqual(['山根隆起'])
    expect(why(e, 'face.mouth.lip')).toContain('说法不一样')
    expect(e.unavailable.find((u) => u.id === 'face.mouth.lip')?.label).toBe('唇厚薄')
    expect(e.capture.photos).toBe(2)
  })

  it('三张里两张一致就留；四张要三张', () => {
    const a = photo([feat('face.nose.root', '山根隆起')])
    const b = photo([feat('face.nose.root', '山根平顺')])
    expect(labels(combinePhotos([a, b, a]))).toEqual(['山根隆起'])
    expect(labels(combinePhotos([a, a, b, b]))).toEqual([])
    expect(labels(combinePhotos([a, a, a, b]))).toEqual(['山根隆起'])
  })

  it('只有一张看得清的不下结论，且优先说怎么重拍', () => {
    const e = combinePhotos([
      photo([feat('face.brow.density', '眉毛浓密'), feat('face.nose.alar', '鼻翼丰满')]),
      photo([], {
        unavailable: [
          { id: 'face.brow.density', label: '眉毛浓淡', reason: 'low_confidence', detail: '戴着眼镜。摘下眼镜再拍就能看' },
        ],
      }),
    ])
    expect(labels(e)).toEqual([])
    expect(retakeTips(e)).toEqual([{ action: '摘下眼镜', labels: ['眉毛浓淡'] }])
    expect(why(e, 'face.nose.alar')).toContain('再加一张')
  })

  it('用户点过的痣，点一次就算', () => {
    const e = combinePhotos([
      photo([feat('face.mole.yintang', '印堂见痣')]),
      photo([feat('face.mole.none', '面上无显痣')]),
    ])
    expect(labels(e)).toEqual(['印堂见痣'])
  })

  it('把握取平均，不因为多拍就吹高；单张的原始数值不带过去', () => {
    const e = combinePhotos([
      photo([feat('face.nose.root', '山根隆起', 0.9)]),
      photo([feat('face.nose.root', '山根隆起', 0.5)]),
    ])
    expect(e.features[0].confidence).toBeCloseTo(0.7)
    expect(e.raw).toBeUndefined()
  })

  it('认得出同一张照片加了两遍', () => {
    const a = photo([])
    expect(isSamePhoto(a, photo([]))).toBe(true)
    expect(isSamePhoto(a, photo([], { raw: { metrics: { 鼻长: 2 } } }))).toBe(false)
    expect(isSamePhoto(photo([], { raw: undefined }), photo([], { raw: undefined }))).toBe(false)
  })

  it('脸型、三停说不到一块去时，标题不提', () => {
    const e = combinePhotos([
      photo([feat('face.shape', '圆脸'), feat('face.threeCourts.upper', '天庭饱满')]),
      photo([feat('face.shape', '瓜子脸'), feat('face.threeCourts.balance', '三停平均')]),
    ])
    expect(buildDigest(e).headline).not.toMatch(/脸 |圆脸|瓜子脸|三停|上停/)
  })
})

describe('白话对照', () => {
  it('每一条断语、每一个面相的象都有白话', () => {
    const names = [
      ...Object.values(TABLE).map((t) => t.name),
      ...FACE_CONFIGURATIONS.flatMap((c) => c.branches.map((b) => b.configuration)),
    ]
    expect(names.filter((n) => !plainOf(n, ''))).toEqual([])
  })

  it('五形与脸型都有白话', () => {
    for (const l of ['金', '木', '水', '火', '土', '兼']) expect(plainOfLabel(`${l}形之相`), l).toBeTruthy()
    for (const l of ['由字脸', '国字脸', '瓜子脸', '鹅蛋脸', '甲字脸', '圆脸', '目字脸']) expect(plainOfLabel(l), l).toBeTruthy()
  })

  it('白话里不剩相书腔', () => {
    for (const t of Object.values(TABLE)) {
      const p = plainOf(t.name, '')!
      expect(p.see + p.say, t.name).not.toMatch(/田宅|印堂|山根|准头|地阁|天庭|六亲|财帛|威令/)
    }
  })
})
