/** 核对步骤背后的几件事：发际线、看不准就不说、用户点痣、重拍提示 */

import { describe, expect, it } from 'vitest'
import { retakeTips } from '@/core/digest'
import type { AnalysisEnvelope } from '@/core/types'
import type { P3 } from '@/core/geom'
import { findHairline, hairlineFromY, type HairMask } from '../hairline'
import { CHIN_BOTTOM, FOREHEAD_TOP, THREE_COURTS } from '../landmarks'
import { faceLimits, limitFor } from '../limits'
import { moleAt } from '../marks'
import { computeFrontalMetrics } from '../metrics'
import { applyFaceRules } from '../rules'
import { IMG_H, IMG_W, projectCanonical } from './canonical'

const LM = projectCanonical()
const browY = (LM[THREE_COURTS.browLine[0]].y + LM[THREE_COURTS.browLine[1]].y) / 2
const unit = browY - LM[FOREHEAD_TOP].y

/** 某条水平线以上全是头发 */
function hairAbove(y: number): HairMask {
  const width = 200
  const height = Math.round((200 * IMG_H) / IMG_W)
  const data = new Uint8Array(width * height)
  data.fill(255, 0, Math.max(0, Math.round(y * height)) * width)
  return { width, height, data }
}

const run = (over: Partial<Parameters<typeof applyFaceRules>[0]> = {}, lm: P3[] = LM, ratio?: number) =>
  applyFaceRules({
    m: computeFrontalMetrics(lm, IMG_W, IMG_H, undefined, ratio),
    qualityFactor: 1,
    complexionFactor: 0,
    detectorScore: 1,
    complexion: null,
    browPixels: null,
    foreheadOccluded: false,
    moles: null,
    eyeBags: null,
    nasolabial: null,
    ...over,
  })

describe('发际线', () => {
  it.each([1.4, 1.6, 1.8])('头发从 %s 倍处开始，就量出这个数', (k) => {
    const h = findHairline(hairAbove(browY - unit * k), LM, IMG_W, IMG_H)
    expect(h.status).toBe('measured')
    expect(h.ratio).toBeGreaterThan(k - 0.08)
    expect(h.ratio).toBeLessThan(k + 0.08)
  })

  it('刘海压到眉上，算盖住，不算额头低', () => {
    expect(findHairline(hairAbove(browY - unit * 0.7), LM, IMG_W, IMG_H).status).toBe('covered')
  })

  it('整张没有头发，不硬编一条线', () => {
    expect(findHairline(hairAbove(0), LM, IMG_W, IMG_H).status).toBe('unseen')
  })

  it('拖动发际线会改变上停，拖得越高上停越长', () => {
    const upper = (k: number) =>
      computeFrontalMetrics(LM, IMG_W, IMG_H, undefined, hairlineFromY(browY - unit * k, LM).ratio)
        .threeCourts.upper
    expect(upper(2.2)).toBeGreaterThan(upper(1.8))
    expect(upper(1.8)).toBeGreaterThan(upper(1.4))
  })
})

describe('看不准就不说', () => {
  const smile = [
    { categoryName: 'mouthSmileLeft', score: 0.9 },
    { categoryName: 'mouthSmileRight', score: 0.9 },
  ]

  it('同一人换张照片就变的三项，永远不判', () => {
    const { features, unavailable } = run({ limits: faceLimits({}) })
    for (const id of ['face.mouth.corner', 'face.mouth.width', 'face.symmetry']) {
      expect(features.some((f) => f.id === id)).toBe(false)
      expect(unavailable.some((u) => u.id === id)).toBe(true)
    }
  })

  it('在笑：人中、唇、鼻翼不判；戴眼镜：眉的浓淡聚散不判', () => {
    const s = faceLimits({ blendshapes: smile })
    for (const id of ['face.mouth.philtrum', 'face.mouth.lip', 'face.nose.alar']) expect(limitFor(s, id)).toBeTruthy()
    const g = faceLimits({ glasses: true })
    for (const id of ['face.brow.density', 'face.brow.tail']) expect(limitFor(g, id)).toBeTruthy()
    expect(limitFor(faceLimits({}), 'face.brow.density')).toBeFalsy()
  })

  it('因置信度不够而不判的，名称里不带判断', () => {
    const { unavailable } = run({ qualityFactor: 0.3 })
    expect(unavailable.length).toBeGreaterThan(3)
    for (const u of unavailable) expect(u.label).not.toMatch(/偏|过|低陷|隆起|丰|端正|平/)
  })

  it('重拍提示按能多看几项排序，测不准的老毛病不列', () => {
    const limits = faceLimits({ blendshapes: smile, glasses: true })
    const tips = retakeTips(run({ limits, browPixels: { left: { density: 0.3, tailDispersion: 0.1 }, right: { density: 0.3, tailDispersion: 0.1 } } }) as unknown as AnalysisEnvelope)
    expect(tips.map((t) => t.action)).toEqual(expect.arrayContaining(['摘下眼镜', '表情放松']))
    expect(tips.flatMap((t) => t.labels)).not.toContain('口角')
  })
})

describe('用户点的痣', () => {
  it('点在下巴就是下巴，且记为用户确认', () => {
    const chin = LM[CHIN_BOTTOM]
    const m = moleAt({ x: chin.x, y: chin.y - 0.02 }, LM, IMG_W, IMG_H)
    expect(m.byUser).toBe(true)
    expect(m.position).toMatch(/颏|下巴|地阁|承浆/)
  })
})
