import { useState } from 'react'
import type { Tone } from '@/core/judge'
import { nominalAge, readStages, spotAt, type Luck, type StageLuck } from '@/modules/mianxiang/master'
import { judgementsOf, openingOf } from '@/modules/reading'
import type { AnalysisEnvelope } from '@/core/types'

const COLOR: Record<Tone, string> = {
  gui: 'var(--tone-gui)',
  ji: 'var(--tone-ji)',
  plain: 'var(--fg-muted)',
}

/** 直断：按人问的事说，不按部位说 */
export function Judgements({ envelope }: { envelope: AnalysisEnvelope }) {
  const items = judgementsOf(envelope)
  const open = openingOf(envelope)
  if (!items.length) return null
  return (
    <section className="card p-5">
      <h2 className="font-title text-[17px] tracking-[0.12em]">直断</h2>
      <p className="mt-1 text-[13px] text-subtle">照相书的口径说，好坏都不绕弯</p>
      {open && <p className="font-title mt-4 text-[17px] leading-relaxed">{open}</p>}
      <dl className="mt-4 flex flex-col gap-4">
        {items.map((j) => (
          <div key={j.topic} className="flex gap-4 border-t pt-4" style={{ borderColor: 'var(--line)' }}>
            <dt className="font-title w-9 shrink-0 text-[15px] leading-relaxed" style={{ color: COLOR[j.tone] }}>
              {j.topic}
            </dt>
            <dd className="min-w-0 flex-1">
              {j.lines.map((l) => (
                <p key={l.say} className="mb-2 text-[16px] leading-relaxed last:mb-0">
                  {l.say}。<span className="text-[12px] whitespace-nowrap text-subtle">看{l.look}</span>
                </p>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

const LUCK: Record<Luck, { name: string; color: string }> = {
  good: { name: '顺', color: 'var(--tone-gui)' },
  mixed: { name: '起伏', color: 'var(--fg-base)' },
  plain: { name: '平', color: 'var(--fg-muted)' },
  bad: { name: '阻', color: 'var(--tone-ji)' },
  unknown: { name: '未断', color: 'var(--fg-subtle)' },
}

const range = (s: StageLuck) => (s.from === s.to ? `${s.from} 岁` : `${s.from}–${s.to} 岁`)

/**
 * 流年：问岁数，看运走到哪个部位；先断过去，让人自己对。
 *
 * 「验前事」是相士的老规矩 —— 过去说得准，后面的才值得听。
 * 这里照做，也照实说：好坏二选一，随口猜也能中一半。
 */
export function YearLuck({
  envelope,
  birthYear,
  checks,
  onBirthYear,
  onCheck,
}: {
  envelope: AnalysisEnvelope
  birthYear?: number
  checks: Record<number, boolean>
  onBirthYear: (y: number | undefined) => void
  onCheck: (from: number, ok: boolean) => void
}) {
  const [draft, setDraft] = useState('')
  const thisYear = new Date().getFullYear()

  if (!birthYear) {
    return (
      <section className="card p-5">
        <h2 className="font-title text-[17px] tracking-[0.12em]">流年</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          相书把一生的运排在脸上，几岁走哪个部位都有定数。告诉我这个人哪年出生，就看眼下走到哪里。
        </p>
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft) onBirthYear(Number(draft))
          }}
        >
          <select
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="出生年份"
            className="h-12 min-w-0 flex-1 border bg-transparent px-3 text-[16px]"
            style={{ borderColor: 'var(--line-strong)', borderRadius: 2, backgroundColor: 'var(--bg-raised)' }}
          >
            <option value="">出生年份</option>
            {/* 本应用不面向未成年人，所以从十八岁起 */}
            {Array.from({ length: 80 }, (_, i) => thisYear - 18 - i).map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
          <button type="submit" disabled={!draft} className="btn-seal h-12 shrink-0 px-6 text-[16px]">
            看流年
          </button>
        </form>
        <p className="mt-2 text-[12px] leading-relaxed text-subtle">存在这台手机里。用 AI 写解读时会带上岁数。</p>
      </section>
    )
  }

  const age = nominalAge(birthYear)
  const stages = readStages(envelope)
  const at = stages.findIndex((s) => age >= s.from && age <= s.to)
  const now = stages[at]
  // 过去只挑断得出、又有好坏可对的；平平无事的没什么好对
  const past = stages
    .slice(0, Math.max(0, at))
    .filter((s) => s.luck === 'good' || s.luck === 'bad' || s.luck === 'mixed')
    .slice(-3)
  const next = stages.slice(at + 1).filter((s) => s.luck !== 'unknown').slice(0, 2)
  const answered = past.filter((s) => s.from in checks)
  const hit = answered.filter((s) => checks[s.from]).length

  return (
    <section className="card p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="font-title text-[17px] tracking-[0.12em]">流年</h2>
        <button
          type="button"
          onClick={() => onBirthYear(undefined)}
          className="min-h-11 text-[13px] text-subtle underline underline-offset-4"
        >
          虚岁 {age}，改
        </button>
      </div>

      {past.length > 0 && (
        <>
          <h3 className="mt-2 text-[14px] text-subtle">先对过去</h3>
          <ul>
            {past.map((s) => (
              <li key={s.from} className="border-b py-3" style={{ borderColor: 'var(--line)' }}>
                <StageLine s={s} past />
                <div className="mt-2 flex gap-2" role="group" aria-label={`${range(s)}说得准吗`}>
                  {(
                    [
                      [true, '说中了'],
                      [false, '不对'],
                    ] as const
                  ).map(([v, name]) => (
                    <button
                      key={name}
                      type="button"
                      className="chip"
                      aria-pressed={checks[s.from] === v}
                      onClick={() => onCheck(s.from, v)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {answered.length > 0 && (
            <p className="mt-3 text-[13px] leading-relaxed text-subtle">
              {answered.length} 段里说中 {hit} 段。好坏二选一，随口猜也能中一半左右。
            </p>
          )}
        </>
      )}

      {now && (
        <div className="mt-4 rounded-lg p-4" style={{ background: 'var(--bg-sunken)' }}>
          <p className="text-[13px] text-subtle">
            今年走{spotAt(age) ? `「${spotAt(age)}」，在` : ''}{now.place}，{range(now)}
          </p>
          <p className="font-title mt-1 text-[18px] leading-relaxed" style={{ color: LUCK[now.luck].color }}>
            {now.say}
          </p>
        </div>
      )}

      {next.length > 0 && (
        <>
          <h3 className="mt-5 text-[14px] text-subtle">往后</h3>
          <ul>
            {next.map((s) => (
              <li key={s.from} className="py-2.5">
                <StageLine s={s} />
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-[12px] leading-relaxed text-subtle">
        部位配岁数依《流年运气部位歌》。只看长相，不看当下气色，所以只说大势，不说哪天出什么事。
      </p>
    </section>
  )
}

const PAST_SAY: Partial<Record<Luck, string>> = {
  good: '那几年比较顺，有人帮，事情推得动',
  bad: '那几年不顺，碰壁多，事情常常卡住',
  mixed: '那几年起伏大，有得也有失',
}

function StageLine({ s, past = false }: { s: StageLuck; past?: boolean }) {
  return (
    <div className="flex gap-3">
      <span className="font-title w-9 shrink-0 text-[15px] leading-relaxed" style={{ color: LUCK[s.luck].color }}>
        {LUCK[s.luck].name}
      </span>
      <p className="min-w-0 flex-1 text-[15px] leading-relaxed">
        {range(s)}走{s.place}。{past ? PAST_SAY[s.luck] : s.say}。
      </p>
    </div>
  )
}
