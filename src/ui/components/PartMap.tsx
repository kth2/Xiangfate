import { useMemo, useState } from 'react'
import { plainOf, plainOfLabel } from '@/core/plain'
import { collectVerdicts } from '@/core/verdicts'
import { isEvidenceOnly } from '@/core/evidenceOnly'
import type { AnalysisEnvelope } from '@/core/types'

/**
 * 点哪里看哪里。面相、手相共用。
 *
 * 原来的结果是几列断语，术语和部位对不上号，读的人不知道「山根」在哪。
 * 画的是示意图，不是用户的照片（照片不保存）。
 */

export interface Zone {
  id: string
  name: string
  x: number
  y: number
  /** 归这个部位管的特征（前缀） */
  owns: string[]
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

export function PartMap({
  envelope,
  zones: parts,
  whole: rest,
  title,
  outline,
  aspect,
  hideEmpty = false,
}: {
  envelope: AnalysisEnvelope
  zones: Zone[]
  whole: Zone
  title: string
  outline: React.ReactNode
  /** 宽 / 高 */
  aspect: string
  /** 没判过的部位不画（手相里没说有断掌，就不该冒出一个断掌的点） */
  hideEmpty?: boolean
}) {
  const zones = useMemo(() => {
    const verdicts = new Map(collectVerdicts(envelope.features).map((v) => [v.featureId, v]))
    const all = [...parts, rest].map((z) => {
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
    return all.filter((z) => !hideEmpty || z.id === rest.id || z.lines.length || z.missing.length)
  }, [envelope, parts, rest, hideEmpty])

  const [picked, setPicked] = useState<string | null>(null)
  // 没点过就先打开一处有说法的，让人看到「点了会怎样」
  const current =
    zones.find((z) => z.id === picked) ??
    zones.find((z) => z.tone === 'gui' || z.tone === 'ji') ??
    zones[0]
  const whole = zones[zones.length - 1]

  return (
    <section className="card p-4">
      <h2 className="font-title text-base tracking-[0.12em]">{title}</h2>
      <p className="mt-1 text-[13px] text-subtle">
        <Dot tone="gui" /> 称道　<Dot tone="ji" /> 提醒　<Dot tone="plain" /> 平常　<Dot tone="none" /> 没看准
      </p>

      <div className="relative mx-auto mt-3 w-full max-w-[280px]" style={{ aspectRatio: aspect }}>
        {outline}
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
          {whole.name}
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
            <li className="text-[14px] leading-relaxed text-muted">这里很平常，相书没有特别的说法。</li>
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

