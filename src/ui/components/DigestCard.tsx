import type { Digest, DigestPoint, RetakeTip } from '@/core/digest'

/** 报告第一屏：不用往下翻，也不用等 AI，就知道这次看出了什么 */
export function DigestCard({
  digest,
  tips = [],
  photos = 1,
  brief = false,
}: {
  digest: Digest
  tips?: RetakeTip[]
  photos?: number
  /** 下面紧跟着直断时，这里只各留一条最要紧的 */
  brief?: boolean
}) {
  const max = brief ? 1 : undefined
  const empty = !digest.strengths.length && !digest.cautions.length
  return (
    <section className="card p-5">
      <p className="text-[13px] text-subtle">一眼看懂</p>
      <h2 className="font-title mt-1 text-xl leading-relaxed tracking-[0.06em]">{digest.headline}</h2>
      {digest.gloss && <p className="mt-0.5 text-[14px] text-muted">{digest.gloss}</p>}

      {empty && (
        <p className="mt-4 text-[15px] leading-relaxed text-muted">
          {photos > 1
            ? '几张照片都同意的，是些平常的地方，没有特别突出的。'
            : '各处都长得平常，相书没有特别的称道，也没有特别的提醒。'}
        </p>
      )}
      <Points title="长处" color="var(--tone-gui)" items={digest.strengths.slice(0, max)} />
      <Points title="留意" color="var(--tone-ji)" items={digest.cautions.slice(0, max)} />

      <p
        className="mt-5 border-t pt-3 text-[13px] text-subtle"
        style={{ borderColor: 'var(--line)' }}
      >
        {digest.reliability.label}
      </p>
      {tips.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 text-[13px] leading-relaxed text-subtle">
          {/* 最多两条，其余在「再加一张」那页会提 */}
          {tips.slice(0, 2).map((t) => (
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
          <li key={p.name}>
            <p className="text-[16px] leading-relaxed">
              {p.plain?.see ?? p.name}
              {p.inferred && <span className="ml-1.5 text-[12px] text-subtle">推估</span>}
            </p>
            <p className="mt-0.5 text-[14px] leading-relaxed text-muted">
              相书说：{p.plain?.say ?? p.text}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
