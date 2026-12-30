import { mergeEnvelopes } from '@/core/consensus'
import type { AnalysisEnvelope } from '@/core/types'
import { neutralLabel } from './limits'

/** 面相的几张合看 */
export const combinePhotos = (photos: AnalysisEnvelope[]) => mergeEnvelopes(photos, neutralLabel)
