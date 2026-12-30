import { useMemo } from 'react'
import { LINE_COLORS } from '@/modules/shouxiang/palette'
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
  { id: 'fate', name: '命运线', x: 58, y: 88, owns: ['hand.said.fate'] },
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
      outline={<HandOutline flip={right} simian={said('hand.said.simian')} fate={said('hand.said.fate')} />}
    />
  )
}

function HandOutline({ flip, simian, fate }: { flip: boolean; simian: boolean; fate: boolean }) {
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
        {fate && <path d="M 114 228 C 110 196 104 160 100 124" stroke={LINE_COLORS.命运线} />}
      </g>
    </svg>
  )
}
