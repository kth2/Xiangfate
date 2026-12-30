import type { AnalysisEnvelope, FaceShape, MianxiangDerived } from '@/core/types'
import { PartMap, type Zone } from './PartMap'

/** 坐标是百分比。相邻两点的距离要够手指分得开 */
const ZONES: Zone[] = [
  { id: 'forehead', name: '额头', x: 50, y: 16, owns: ['face.threeCourts.upper', 'face.threeCourts.upperWeak', 'face.threeCourts.balance'] },
  { id: 'brow', name: '眉毛', x: 27, y: 33, owns: ['face.brow'] },
  { id: 'glabella', name: '两眉之间', x: 50, y: 33, owns: ['face.palace.mingGong'] },
  { id: 'eye', name: '眼睛', x: 71, y: 41, owns: ['face.eye', 'face.innerGap', 'face.fiveEye', 'face.palace.tianzhai', 'face.palace.nannv'] },
  { id: 'nose', name: '鼻子', x: 50, y: 52, owns: ['face.nose', 'face.palace.caibo', 'face.threeCourts.middle', 'face.threeCourts.middleWeak'] },
  { id: 'fold', name: '法令纹', x: 28, y: 62, owns: ['face.nasolabial'] },
  { id: 'philtrum', name: '人中', x: 50, y: 66, owns: ['face.mouth.philtrum'] },
  { id: 'mouth', name: '嘴', x: 69, y: 73, owns: ['face.mouth.lip', 'face.mouth.corner', 'face.mouth.width'] },
  { id: 'chin', name: '下巴', x: 50, y: 87, owns: ['face.threeCourts.lower', 'face.threeCourts.lowerWeak'] },
]

const WHOLE: Zone = {
  id: 'whole', name: '整张脸', x: 0, y: 0,
  owns: ['face.shape', 'face.fiveElements', 'face.symmetry', 'face.complexion', 'face.mole'],
}

/** 一张脸，点哪里看哪里。只有轮廓跟着脸型变 */
export function FaceMap({ envelope }: { envelope: AnalysisEnvelope }) {
  return (
    <PartMap
      envelope={envelope}
      zones={ZONES}
      whole={WHOLE}
      title="点脸上的部位"
      aspect="4 / 5"
      outline={<FaceOutline shape={(envelope.derived as MianxiangDerived).faceShape} />}
    />
  )
}

/** [额半宽, 颧半宽, 颌半宽, 下巴半宽, 下巴 y] */
const SHAPE: Record<FaceShape, [number, number, number, number, number]> = {
  鹅蛋脸: [62, 74, 56, 22, 234],
  瓜子脸: [64, 73, 48, 13, 236],
  圆脸: [66, 80, 66, 32, 226],
  国字脸: [70, 76, 70, 38, 230],
  目字脸: [62, 67, 60, 28, 240],
  甲字脸: [73, 74, 48, 15, 234],
  由字脸: [55, 74, 72, 36, 230],
}

function FaceOutline({ shape }: { shape: FaceShape }) {
  const [f, z, j, c, y] = SHAPE[shape] ?? SHAPE['鹅蛋脸']
  const X = 100
  const side = (s: 1 | -1) =>
    `C ${X + s * f} 14, ${X + s * z} 48, ${X + s * z} 104 C ${X + s * z} 140, ${X + s * (j + 6)} 168, ${X + s * j} 188 C ${X + s * (j - 8)} 208, ${X + s * (c + 8)} ${y}, ${X} ${y}`
  return (
    <svg viewBox="0 0 200 250" aria-hidden className="h-full w-full" fill="none" stroke="var(--fg-subtle)" strokeWidth="1.4" strokeLinecap="round">
      <path d={`M ${X} 14 ${side(1)}`} />
      <path d={`M ${X} 14 ${side(-1)}`} />
      <g opacity="0.75">
        <path d="M 36 84 C 46 75 62 74 76 81 M 124 81 C 138 74 154 75 164 84" />
        <path d="M 42 103 C 50 95 66 95 74 104 C 66 109 50 109 42 103 Z M 126 104 C 134 95 150 95 158 103 C 150 109 134 109 126 104 Z" />
        <circle cx="58" cy="102" r="4" />
        <circle cx="142" cy="102" r="4" />
        <path d="M 93 96 C 92 114 90 126 84 138 C 86 146 94 147 100 147 C 106 147 114 146 116 138 C 110 126 108 114 107 96" />
        <path d="M 74 184 C 84 177 94 176 100 179 C 106 176 116 177 126 184 C 116 194 84 194 74 184 Z M 74 184 C 90 186 110 186 126 184" />
        <path d="M 72 146 C 64 156 60 166 59 176 M 128 146 C 136 156 140 166 141 176" opacity="0.6" />
      </g>
    </svg>
  )
}
