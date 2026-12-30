import { useMemo, useState } from 'react'
import { plainOf, plainOfLabel } from '@/core/plain'
import { collectVerdicts } from '@/core/verdicts'
import { isEvidenceOnly } from '@/core/evidenceOnly'
import type { AnalysisEnvelope, FaceShape, MianxiangDerived } from '@/core/types'

/**
 * 一张脸，点哪里看哪里。
 *
 * 原来的结果是几列断语，术语和部位对不上号，读的人不知道「山根」在哪。
 * 画的是示意脸，不是用户的照片（照片不保存），只有轮廓跟着脸型变。
 */

interface Zone {
  id: string
  name: string
  x: number
  y: number
  /** 归这个部位管的特征（前缀） */
  owns: string[]
}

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

const owns = (z: Zone, id: string) => z.owns.some((p) => id === p || id.startsWith(`${p}.`))

type Tone = 'gui' | 'ji' | 'plain' | 'none'

interface Line {
  key: string
  title: string
  say: string
  tone: Tone
  book?: string
}

const COLOR: Record<Tone, string> = {
  gui: 'var(--tone-gui)',
  ji: 'var(--tone-ji)',
  plain: 'var(--fg-muted)',
  none: 'var(--fg-subtle)',
}

export function FaceMap({ envelope }: { envelope: AnalysisEnvelope }) {
  const zones = useMemo(() => {
    const verdicts = new Map(collectVerdicts(envelope.features).map((v) => [v.featureId, v]))
    return [...ZONES, WHOLE].map((z) => {
      const lines: Line[] = envelope.features
        .filter((f) => owns(z, f.id) && !isEvidenceOnly(f.id) && f.id !== 'face.mole.none')
        .map((f) => {
          const v = verdicts.get(f.id)
          const p = v ? plainOf(v.name, v.text) : plainOfLabel(f.label)
          return {
            key: f.id,
            title: p?.see ?? f.label,
            say: p?.say ?? f.meaning,
            tone: v?.tone ?? ('plain' as const),
            book: v?.name,
          }
        })
        // 有说法的排前面
        .sort((a, b) => Number(a.tone === 'plain') - Number(b.tone === 'plain'))
      const missing = envelope.unavailable.filter(
        (u) => owns(z, u.id) || (u.id === 'face.threeCourts' && (z.id === 'forehead' || z.id === 'chin')),
      )
      const tone: Tone = !lines.length
        ? // 判过而没有说法，是平常；没判成，才是没看准
          missing.length
          ? 'none'
          : 'plain'
        : lines.some((l) => l.tone === 'ji')
          ? 'ji'
          : lines.some((l) => l.tone === 'gui')
            ? 'gui'
            : 'plain'
      return { ...z, lines, missing, tone }
    })
  }, [envelope])

  const [picked, setPicked] = useState<string | null>(null)
  // 没点过就先打开一处有说法的，让人看到「点了会怎样」
  const current =
    zones.find((z) => z.id === picked) ??
    zones.find((z) => z.tone === 'gui' || z.tone === 'ji') ??
    zones[0]
  const whole = zones[zones.length - 1]
  const shape = (envelope.derived as MianxiangDerived).faceShape

  return (
    <section className="card p-4">
      <h2 className="font-title text-base tracking-[0.12em]">点脸上的部位</h2>
      <p className="mt-1 text-[13px] text-subtle">
        <Dot tone="gui" /> 称道　<Dot tone="ji" /> 提醒　<Dot tone="plain" /> 平常　<Dot tone="none" /> 没看准
      </p>

      <div className="relative mx-auto mt-3 aspect-[4/5] w-full max-w-[280px]">
        <FaceOutline shape={shape} />
        {zones.slice(0, -1).map((z) => {
          const on = z.id === current.id
          return (
            <button
              key={z.id}
              type="button"
              aria-pressed={on}
              aria-label={`${z.name}，${{ gui: '有称道', ji: '有提醒', plain: '平常', none: '没看准' }[z.tone]}`}
              onClick={() => setPicked(z.id)}
              className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: `${z.x}%`, top: `${z.y}%` }}
            >
              <span
                className="block rounded-full border-2 transition-[width,height]"
                style={{
                  width: on ? 22 : 14,
                  height: on ? 22 : 14,
                  borderColor: COLOR[z.tone],
                  borderStyle: z.tone === 'none' ? 'dashed' : 'solid',
                  background: z.tone === 'gui' || z.tone === 'ji' ? COLOR[z.tone] : 'var(--bg-raised)',
                }}
              />
            </button>
          )
        })}
      </div>

      <div className="mt-1 flex justify-center">
        <button type="button" className="chip" aria-pressed={current.id === whole.id} onClick={() => setPicked(whole.id)}>
          整张脸
        </button>
      </div>

      <div className="mt-4 border-t pt-4" style={{ borderColor: 'var(--line)' }} aria-live="polite">
        <h3 className="font-title text-[17px]">{current.name}</h3>
        <ul className="mt-2 flex flex-col gap-3.5">
          {current.lines.map((l) => (
            <li key={l.key}>
              <p className="text-[15px] leading-relaxed" style={{ color: l.tone === 'plain' ? undefined : COLOR[l.tone] }}>
                {l.title}
                {l.book && l.book !== l.title && (
                  <span className="ml-2 text-[12px] text-subtle">{l.book}</span>
                )}
              </p>
              <p className="mt-0.5 text-[14px] leading-relaxed text-muted">相书说：{l.say}</p>
            </li>
          ))}
          {current.missing.map((u) => (
            <li key={u.id} className="text-[14px] leading-relaxed text-subtle">
              {u.label}：{u.detail}
            </li>
          ))}
          {!current.lines.length && !current.missing.length && (
            <li className="text-[14px] leading-relaxed text-muted">这里长得很平常，相书没有特别的说法。</li>
          )}
        </ul>
      </div>
    </section>
  )
}

function Dot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className="inline-block h-2.5 w-2.5 rounded-full border"
      style={{
        borderColor: COLOR[tone],
        borderStyle: tone === 'none' ? 'dashed' : 'solid',
        background: tone === 'gui' || tone === 'ji' ? COLOR[tone] : 'transparent',
      }}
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
