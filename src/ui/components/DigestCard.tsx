import type { Digest, DigestPoint, RetakeTip } from '@/core/digest'

/** 报告第一屏：不用往下翻，也不用等 AI，就知道这次看出了什么 */
export function DigestCard({ digest, tips = [] }: { digest: Digest; tips?: RetakeTip[] }) {
  const empty = !digest.strengths.length && !digest.cautions.length
  return (
    <section className="card p-5">
      <p className="text-[13px] text-subtle">一眼看懂</p>
      <h2 className="font-title mt-1 text-xl leading-relaxed tracking-[0.06em]">{digest.headline}</h2>

      {empty && (
        <p className="mt-4 text-[15px] leading-relaxed text-muted">
          各项都在中和区间，没有特别突出的吉格或忌处。平实无奇，本身也是一种相。
        </p>
      )}
      <Points title="长处" color="var(--tone-gui)" items={digest.strengths} />
      <Points title="留意" color="var(--tone-ji)" items={digest.cautions} />

      <p
        className="mt-5 border-t pt-3 text-[13px] text-subtle"
        style={{ borderColor: 'var(--line)' }}
      >
        {digest.reliability.label}
      </p>
      {tips.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 text-[13px] leading-relaxed text-subtle">
          {tips.map((t) => (
            <li key={t.action}>
              {t.action}再拍，还能看{t.labels.join('、')}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Points({ title, color, items }: { title: string; color: string; items: DigestPoint[] }) {
  if (!items.length) return null
  return (
    <div className="mt-4">
      <h3 className="text-[14px]" style={{ color }}>
        {title}
      </h3>
      <ul className="mt-1.5 flex flex-col gap-2.5">
        {items.map((p) => (
          <li key={p.name} className="text-[15px] leading-relaxed">
            {p.text}
            {p.inferred && <span className="ml-1.5 text-[12px] text-subtle">推估</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
