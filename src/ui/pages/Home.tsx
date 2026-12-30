import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ALL_TYPES, TYPE_SPECS, type TypeSpec } from '@/core/registry'
import { formatMb, isModelCached, totalBytes } from '@/mediapipe/loader'
import { listRecords, type HistoryRecord } from '@/db/idb'
import { buildDigest } from '@/core/digest'
import { useAnalysis } from '@/store/analysis.store'
import { useIsConfigured } from '@/store/settings.store'
import { Seal } from '../components/Seal'
import { TypeGlyph } from '../components/TypeGlyph'

const face = TYPE_SPECS.mianxiang
const OTHERS = ALL_TYPES.filter((t) => t !== 'mianxiang')

export function Home() {
  const navigate = useNavigate()
  const start = useAnalysis((s) => s.start)
  const configured = useIsConfigured()
  const [cached, setCached] = useState<Record<string, boolean>>({})
  const [latest, setLatest] = useState<HistoryRecord | null>(null)

  useEffect(() => {
    let alive = true
    // 读不到历史（无痕模式）就当没有，首页照常
    listRecords().then(
      (r) => {
        if (alive) setLatest(r[0] ?? null)
      },
      () => {},
    )
    return () => {
      alive = false
    }
  }, [])

  // 首页展示各类型模型是否已就绪，避免用户点进去才发现要下 8MB
  useEffect(() => {
    let alive = true
    void (async () => {
      const entries = await Promise.all(
        ALL_TYPES.map(async (t) => {
          const spec = TYPE_SPECS[t]
          const all = await Promise.all(spec.detectors.map(isModelCached))
          return [t, all.every(Boolean)] as const
        }),
      )
      if (alive) setCached(Object.fromEntries(entries))
    })()
    return () => {
      alive = false
    }
  }, [])

  function onPick(spec: TypeSpec) {
    start(spec.type)
    void navigate(`/capture/${spec.type}`)
  }

  return (
    <div className="page px-6 pb-16">
      <header className="flex items-start justify-between pt-8">
        <div>
          <h1 className="font-title text-[2rem] leading-tight tracking-[0.2em]">相由</h1>
          <p className="mt-2 text-[14px] tracking-[0.15em] text-subtle">
            相由心生 · 命由己造
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to="/history"
            className="nav-link font-title px-1 text-[15px] text-muted"
            aria-label="历史记录"
          >
            往迹
          </Link>
          <Link
            to="/settings"
            className="nav-link font-title px-1 text-[15px] text-muted"
            aria-label="设置"
          >
            设置
          </Link>
        </div>
      </header>

      <div className="rule-gold mt-6 mb-8" />

      {latest && (
        <Link
          to={`/report/${latest.id}`}
          className="card mb-6 flex items-center gap-3 px-4 py-3.5"
          style={{ borderColor: 'var(--line-strong)' }}
        >
          <TypeGlyph type={latest.type} size={32} color={TYPE_SPECS[latest.type].accent} />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-subtle">上次看的</p>
            <p className="truncate text-[15px]">
              {latest.label || TYPE_SPECS[latest.type].name} · {buildDigest(latest.envelope).headline}
            </p>
          </div>
          <span aria-hidden className="text-subtle">
            →
          </span>
        </Link>
      )}

      <button
        type="button"
        onClick={() => onPick(face)}
        className="card flex w-full flex-col items-center px-6 pt-7 pb-6 text-center transition-transform active:scale-[0.99]"
        style={{ borderColor: 'var(--line-strong)' }}
      >
        <TypeGlyph type="mianxiang" size={92} color={face.accent} />
        <h2 className="font-title mt-3 text-[1.6rem] tracking-[0.2em]">看面相</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          拍一张正脸，看额头、五官和脸型在相书里怎么说
        </p>
        <span className="btn-seal mt-5 h-12 w-full text-[16px]">开始</span>
        {cached.mianxiang === false && (
          <span className="mt-2.5 text-[12px] text-subtle">
            第一次要下载 {formatMb(totalBytes(face.detectors))}，之后离线也能用
          </span>
        )}
      </button>

      <h2 className="mt-8 mb-2 text-[14px] text-subtle">也可以看</h2>
      <ul>
        {OTHERS.map((t) => {
          const spec = TYPE_SPECS[t]
          return (
            <li key={t} className="border-b" style={{ borderColor: 'var(--line)' }}>
              <button
                type="button"
                onClick={() => onPick(spec)}
                className="flex min-h-16 w-full items-center gap-4 py-3 text-left"
              >
                <TypeGlyph type={t} size={34} color={spec.accent} />
                <span className="min-w-0 flex-1">
                  <span className="font-title block text-[17px] tracking-[0.12em]">{spec.name}</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-subtle">
                    {spec.summary}
                    {photoCount(spec)}
                    {cached[t] === false && `，首次下载 ${formatMb(totalBytes(spec.detectors))}`}
                  </span>
                </span>
                <span aria-hidden className="text-subtle">
                  →
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {!configured && (
        <p className="mt-5 text-[14px] leading-relaxed text-muted">
          现在就能用，结果在手机里直接算出来。想要 AI 写成连贯的解读，可以
          <Link
            to="/settings"
            state={{ from: '/' }}
            className="mx-0.5 inline-block py-1 text-[var(--tone-gui)] underline underline-offset-4"
          >
            接上自己的 AI
          </Link>
          。
        </p>
      )}

      <div className="rule-gold mt-10 mb-6" />

      <section className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <Seal size={34} text="私" />
          <div>
            <p className="text-[14px]">照片不离开你的设备</p>
            <p className="mt-1 text-[13px] leading-relaxed text-subtle">
              照片只在手机里看一遍，看完就丢。用 AI 写解读时，也只发算出来的数字，不发照片。
            </p>
          </div>
        </div>
      </section>

      <footer className="mt-10 flex flex-col items-center gap-3">
        <p className="text-center text-[12px] leading-relaxed text-subtle">
          仅供娱乐与传统文化参考，不构成任何决策建议
        </p>
        <Link to="/about" className="font-title text-[13px] tracking-[0.1em] text-muted">
          关于 · 知识来源
        </Link>
      </footer>
    </div>
  )
}

function photoCount(spec: TypeSpec): string {
  const required = spec.shots.filter((x) => x.required).length
  const optional = spec.shots.length - required
  return `${required} 张照片${optional ? `，可再加 ${optional} 张` : ''}`
}
