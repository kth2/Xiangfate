import { useMemo } from 'react'
import { EXTRAS, type ExtraSpec } from '@/modules/shouxiang/extras'
import { EXTRA_COLORS, LINE_COLORS } from '@/modules/shouxiang/palette'
import type { AnalysisEnvelope, ShouxiangDerived } from '@/core/types'
import { PartMap, type Zone } from './PartMap'

/** 按左手画（掌心对着自己，拇指在左）；右手整个翻过去 */
const ZONES: Zone[] = [
  { id: 'little', name: '小指', x: 76, y: 28, owns: ['hand.finger.little'] },
  { id: 'heart', name: '感情线', x: 68, y: 53, owns: ['hand.line.heart'] },
  { id: 'simian', name: '断掌', x: 56, y: 56, owns: ['hand.said.simian'] },
  { id: 'gap', name: '掌心宽窄', x: 50, y: 58.5, owns: ['hand.line.gap'] },
  { id: 'apart', name: '两线起点', x: 31, y: 56, owns: ['hand.said.apart'] },
  { id: 'head', name: '智慧线', x: 66, y: 70, owns: ['hand.line.head'] },
  { id: 'life', name: '生命线', x: 45, y: 80, owns: ['hand.line.life'] },
  { id: 'fate', name: '命运线', x: 57, y: 89, owns: ['hand.said.fate'] },
  { id: 'sun', name: '太阳线', x: 63, y: 46, owns: ['hand.said.sun'] },
  { id: 'marriage', name: '婚姻线', x: 78, y: 49, owns: ['hand.said.marriage'] },
  { id: 'children', name: '子女线', x: 72, y: 41, owns: ['hand.said.children'] },
  { id: 'health', name: '健康线', x: 70, y: 79, owns: ['hand.said.health'] },
  { id: 'noble', name: '贵人线', x: 35, y: 73, owns: ['hand.said.noble'] },
  { id: 'venus', name: '金星带', x: 47, y: 46, owns: ['hand.said.venus'] },
  { id: 'travel', name: '旅行线', x: 80, y: 71, owns: ['hand.said.travel'] },
  { id: 'cross', name: '神秘十字', x: 53, y: 57, owns: ['hand.said.cross'] },
  { id: 'jupiter', name: '木星环', x: 33, y: 47, owns: ['hand.said.jupiter'] },
  { id: 'wrist', name: '手腕线', x: 53, y: 96, owns: ['hand.said.wrist'] },
]
const WHOLE: Zone = { id: 'type', name: '手型', x: 0, y: 0, owns: ['hand.type'] }

export function HandMap({ envelope }: { envelope: AnalysisEnvelope }) {
  const right = (envelope.derived as ShouxiangDerived).handsCaptured[0] === 'right'
  const said = (id: string) => envelope.features.some((f) => f.id === id)
  const zones = useMemo(() => (right ? ZONES.map((z) => ({ ...z, x: 100 - z.x })) : ZONES), [right])
  return (
    <PartMap
      envelope={envelope}
      zones={zones}
      whole={WHOLE}
      title={`点手上的部位 · ${right ? '右手' : '左手'}`}
      aspect="4 / 5"
      hideEmpty
      outline={<HandOutline flip={right} simian={said('hand.said.simian')} extras={EXTRAS.filter((e) => said(`hand.said.${e.id}`))} />}
    />
  )
}

/** 示意图上的样子 */
const DRAW: Record<string, string> = {
  fate: 'M 114 228 C 110 196 104 160 100 124',
  sun: 'M 126 156 L 124 112',
  marriage: 'M 153 122 L 138 124',
  children: 'M 142 108 L 142 118 M 147 106 L 147 116',
  health: 'M 116 222 L 146 162',
  noble: 'M 62 162 C 78 176 84 196 82 216',
  venus: 'M 72 112 C 84 126 112 128 128 114',
  travel: 'M 152 178 L 134 180',
  cross: 'M 101 136 L 111 148 M 111 136 L 101 148',
  jupiter: 'M 56 112 C 58 122 70 122 74 112',
  wrist: 'M 80 240 C 98 245 116 245 132 240',
}

function HandOutline({ flip, simian, extras }: { flip: boolean; simian: boolean; extras: ExtraSpec[] }) {
  return (
    <svg
      viewBox="0 0 200 250"
      aria-hidden
      className="h-full w-full"
      fill="none"
      stroke="var(--fg-subtle)"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: flip ? 'scaleX(-1)' : undefined }}
    >
      <path d="M 78 244 C 74 226 62 214 50 198 C 38 182 24 166 13 151 C 6 141 15 131 25 138 C 37 146 46 154 56 160 C 57 144 55 128 53 112 L 46 52 C 45 39 61 37 64 50 L 76 105 L 77 28 C 78 15 95 15 96 28 L 101 104 L 111 34 C 113 22 129 24 128 37 L 126 108 L 145 58 C 149 47 163 52 160 64 L 150 122 C 154 150 154 176 148 198 C 143 216 136 228 134 244" />
      <g strokeWidth="3">
        {simian ? (
          <path d="M 57 140 C 84 138 118 140 150 144" stroke={LINE_COLORS.智慧线} />
        ) : (
          <>
            <path d="M 57 143 C 84 142 112 152 136 178" stroke={LINE_COLORS.智慧线} />
            <path d="M 150 136 C 130 134 106 132 88 116" stroke={LINE_COLORS.感情线} />
          </>
        )}
        <path d="M 57 145 C 82 152 98 178 92 224" stroke={LINE_COLORS.生命线} />
        {extras.map((e) => (
          <path key={e.id} d={DRAW[e.id]} stroke={EXTRA_COLORS[e.name]} />
        ))}
      </g>
    </svg>
  )
}
