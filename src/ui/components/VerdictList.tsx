import { useMemo } from 'react'
import { collectVerdicts } from '@/core/verdicts'
import type { FeatureItem } from '@/core/types'

/**
 * 断语卡。
 *
 * 这一栏**不经过 AI** —— 由 core/verdicts.ts 从已测特征查表算出，
 * 和报告正文里那段断语是同一份来源。模型若漏写或多写，这里仍是准的。
 */
export function VerdictList({ features }: { features: FeatureItem[] }) {
  const verdicts = useMemo(() => collectVerdicts(features), [features])

  if (!verdicts.length) {
    return (
      <section className="card p-4">
        <h2 className="font-title mb-3 text-sm tracking-[0.2em]">断语</h2>
        <p className="text-[13px] leading-relaxed text-muted">
          本次测到的各项都落在中和区间，未见有名目的吉格或忌处。
        </p>
      </section>
    )
  }

  const ji = verdicts.filter((v) => v.tone === 'ji')
  const gui = verdicts.filter((v) => v.tone === 'gui')

  return (
    <section className="card p-4">
      <h2 className="font-title mb-1 text-sm tracking-[0.2em]">断语</h2>
      <p className="mb-4 text-[12px] text-subtle">
        按测得的特征查相书得出，保留原书口气，未经 AI 改写
      </p>

      {gui.length > 0 && <Group items={gui} tag="贵" title="相书称道" color="var(--tone-gui)" />}
      {ji.length > 0 && (
        <Group items={ji} tag="忌" title="相书提醒" color="var(--tone-ji)" className={gui.length ? 'mt-5' : ''} />
      )}
    </section>
  )
}

function Group({
  items,
  tag,
  title,
  color,
  className = '',
}: {
  items: ReturnType<typeof collectVerdicts>
  tag: string
  title: string
  color: string
  className?: string
}) {
  return (
    <div className={className}>
      <h3 className="mb-2.5 text-[13px] text-subtle">{title}</h3>
      {items.map((v) => (
        <div key={`${v.featureId}-${v.name}`} className="mb-3 flex gap-2.5 last:mb-0">
          <span
            aria-hidden
            className="mt-[3px] shrink-0 self-start border px-1 text-[12px] leading-[18px]"
            style={{ borderColor: color, color, borderRadius: 2 }}
          >
            {tag}
          </span>
          <div className="min-w-0">
            <p className="text-[14px]" style={{ color }}>
              {v.name}
              {v.inferred && <span className="ml-1.5 text-[12px] text-subtle">推估</span>}
            </p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{v.text}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
