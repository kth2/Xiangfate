import type { ConfigurationEnvelope } from '@/core/types'

const TONE = {
  gui: { label: '称道', color: 'var(--tone-gui)' },
  ji: { label: '提醒', color: 'var(--tone-ji)' },
  neutral: { label: '平', color: 'var(--fg-muted)' },
} as const

/**
 * 组合之象：几处合看得出的判断，附证据链。
 * 规则早就在算，也早就喂给了 AI，但界面从没显示过。
 */
export function ConfigurationList({ data }: { data: ConfigurationEnvelope }) {
  if (!data.detected.length) return null
  return (
    <section className="card p-4">
      <h2 className="font-title text-base tracking-[0.12em]">几处合看</h2>
      <p className="mt-1 mb-4 text-[13px] text-subtle">相书不单看一处，相邻部位配在一起才成象</p>

      <ul className="flex flex-col gap-5">
        {data.detected.map((c) => (
          <li key={c.id}>
            <p className="flex items-baseline gap-2">
              <span className="font-title text-[16px]" style={{ color: TONE[c.tone].color }}>
                {c.configuration}
              </span>
              <span className="text-[12px] text-subtle">{TONE[c.tone].label}</span>
            </p>
            <p className="mt-1 text-[15px] leading-relaxed text-muted">{c.meaning}</p>
            {c.caution && (
              <p className="mt-1 text-[14px] leading-relaxed text-subtle">反过来说：{c.caution}</p>
            )}
            <details className="mt-1">
              <summary className="cursor-pointer py-2 text-[13px] text-subtle">凭什么这么说</summary>
              <ul className="flex flex-col gap-2 pb-1 text-[13px] leading-relaxed text-muted">
                {c.chain.map((l) => (
                  <li key={l.featureId}>
                    {l.requirement}
                    <span className="block text-subtle">实测：{l.evidence}</span>
                  </li>
                ))}
                <li className="text-subtle">
                  《{c.source}》：{c.basis}
                </li>
              </ul>
            </details>
          </li>
        ))}
      </ul>

      {data.contradictions.length > 0 && (
        <div className="mt-5 border-t pt-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 text-[14px]">两面并见之处</h3>
          {data.contradictions.map((c) => (
            <p key={c.between.join()} className="text-[14px] leading-relaxed text-muted">
              {c.domain}上，「{c.between[0]}」与「{c.between[1]}」同时出现，两边都要看，不能互相抵消。
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
