import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { TYPE_SPECS } from '@/core/registry'
import { CrisisInterrupt, AnalysisSession, createProvider } from '@/ai/session'
import { friendlyError } from '@/ai/provider'
import { appendFollowUp, getRecord, saveRecordIfAbsent, updateRecord } from '@/db/idb'
import { buildDigest, buildShareText, retakeTips } from '@/core/digest'
import { useAnalysis } from '@/store/analysis.store'
import { useIsConfigured, useSettings } from '@/store/settings.store'
import { BANNER, CARE_CARD, FULL_DISCLAIMER, SHORT_DISCLAIMER } from '@/copy/disclaimer.zh-CN'
import { PRESET_HINT, presetsFor } from '@/copy/questions.zh-CN'
import type { AnalysisEnvelope, ShouxiangDerived } from '@/core/types'
import { Markdown } from '../components/Markdown'
import { ScoreCardView } from '../components/ScoreCard'
import { FeatureList } from '../components/FeatureList'
import { VerdictList } from '../components/VerdictList'
import { DigestCard } from '../components/DigestCard'
import { ConfigurationList } from '../components/ConfigurationList'
import { PalmChart } from '../components/PalmChart'
import { FaceMap } from '../components/FaceMap'
import { Judgements, YearLuck } from '../components/MasterReading'
import { HandMap } from '../components/HandMap'
import { PhotosCard } from '../components/PhotosCard'
import { combinePhotos, hasReading, judgementsOf, openingOf } from '@/modules/reading'

/**
 * local = 本地结果已经有了，AI 解读还没生成。
 * 这是一个**完整可看**的状态，不是错误 —— 没配 Key 的人就停在这里。
 */
type Stage = 'loading' | 'missing' | 'local' | 'streaming' | 'regenerating' | 'done' | 'error'

/**
 * 界面层的兜底停顿上限。比 provider 层的 45s 略长 ——
 * 正常情况下应当由下面那层先报出更准确的原因，这里只负责「无论如何都别干等」。
 */
const UI_STALL_MS = 60_000

export function Report() {
  const { id } = useParams()
  const navigate = useNavigate()

  const type = useAnalysis((s) => s.type)
  const envelopeFromStore = useAnalysis((s) => s.envelope)
  /**
   * 掌图只在本次会话内有效 —— 照片不落库，从历史记录打开就没有。
   * 那种情况下这一栏整块不出现，文字部分照常。
   */
  const palmOverlays = useAnalysis((s) => s.palmOverlays)
  const reset = useAnalysis((s) => s.reset)
  const configured = useIsConfigured()

  const { provider: providerId, configs } = useSettings()
  const cfg = configs[providerId]

  const [envelope, setEnvelope] = useState<AnalysisEnvelope | null>(null)
  const [report, setReport] = useState('')
  const [stage, setStage] = useState<Stage>('loading')
  const [error, setError] = useState<string | null>(null)
  const [followUps, setFollowUps] = useState<{ question: string; answer: string }[]>([])
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState('')
  const [showCare, setShowCare] = useState(false)
  // 追问的错误必须单独存：报告正文那块只在 stage === 'error' 时才渲染 error，
  // 而追问失败时 stage 一直是 'done' —— 于是错误被设进 state 却永远显示不出来，
  // 用户看到的就是「点了没反应」。
  const [askError, setAskError] = useState<string | null>(null)
  const [tab, setTab] = useState<'read' | 'basis'>('read')
  const [label, setLabel] = useState('')
  /** 每张照片各自的结果。空 = 没存进往迹，也就没法再加 */
  const [photos, setPhotos] = useState<AnalysisEnvelope[]>([])
  const [checks, setChecks] = useState<Record<number, boolean>>({})
  const [toast, setToast] = useState<string | null>(null)

  const sessionRef = useRef<AnalysisSession | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const startedRef = useRef(false)
  const tabsRef = useRef<HTMLDivElement>(null)
  /** 自动生成只试一次；失败后由用户点重试，免得来回烧额度 */
  const autoTriedRef = useRef(false)

  /* ---- 兜底看门狗 ----
   * provider 层已经有连接超时和流停顿超时了，这一层是**不依赖下面那层**的保险：
   * 只要界面处于「等待中」而迟迟没有任何动静，就中断并给出重试入口。
   * 这条的意义在于，无论下面出什么状况，用户都不会对着「正在推演」干等。
   */
  const [waited, setWaited] = useState(0)
  const lastBeatRef = useRef(Date.now())
  const beat = useCallback(() => {
    lastBeatRef.current = Date.now()
  }, [])

  const spec = envelope ? TYPE_SPECS[envelope.analysisType] : type ? TYPE_SPECS[type] : null
  const accent = spec?.accent ?? 'var(--color-gold-400)'

  // 预设问题：问过的就撤掉，免得点重复
  const asked = new Set(followUps.map((f) => f.question))
  const presets = envelope
    ? presetsFor(envelope.analysisType).filter((p) => !asked.has(p.text))
    : []

  /*
   * 载入。新分析先落库再说 —— 原来要等 AI 写完才存，
   * 于是没配 Key、断网、中途退出的人，照片白拍，什么都没留下。
   * 落库后地址换成 /report/:id，刷新也还在。
   */
  useEffect(() => {
    let alive = true
    void (async () => {
      if (!id) {
        if (!envelopeFromStore) {
          setStage('missing')
          return
        }
        try {
          await saveRecordIfAbsent({
            id: envelopeFromStore.analysisId,
            type: envelopeFromStore.analysisType,
            createdAt: Date.now(),
            envelope: envelopeFromStore,
            report: '',
            followUps: [],
          })
          if (alive) void navigate(`/report/${envelopeFromStore.analysisId}`, { replace: true })
        } catch {
          // 无痕模式等存不进去的情况：照样能看，只是留不下来
          if (!alive) return
          setEnvelope(envelopeFromStore)
          setStage('local')
        }
        return
      }
      const rec = await getRecord(id).catch(() => undefined)
      if (!alive) return
      if (!rec) {
        setStage('missing')
        return
      }
      setEnvelope(rec.envelope)
      setPhotos(rec.photos ?? [rec.envelope])
      setChecks(rec.checks ?? {})
      setReport(rec.report)
      setLabel(rec.label ?? '')
      setFollowUps(rec.followUps.map((f) => ({ question: f.question, answer: f.answer })))
      setStage(rec.report ? 'done' : 'local')
    })()
    return () => {
      alive = false
    }
  }, [id, envelopeFromStore, navigate])

  /** 是不是刚拍完的这一份。掌图与自动生成都只认它，不能串到别的旧记录上 */
  const fresh = Boolean(envelope && envelopeFromStore?.analysisId === envelope.analysisId)

  /* ---- 新分析：生成报告 ---- */
  const generate = useCallback(async () => {
    if (!envelope || startedRef.current) return
    startedRef.current = true

    let session: AnalysisSession
    try {
      session = new AnalysisSession(createProvider(providerId, cfg.apiKey, cfg.model, cfg.baseUrl), envelope)
    } catch (e) {
      startedRef.current = false
      setError(e instanceof Error ? e.message : '还没配置 API Key')
      setStage('error')
      return
    }
    sessionRef.current = session

    const ac = new AbortController()
    abortRef.current = ac
    setStage('streaming')
    setError(null)
    setReport('')

    try {
      for await (const ev of session.generateReport(ac.signal)) {
        beat()
        if (ev.delta) setReport((r) => r + ev.delta)
        if (ev.regenerating) {
          setStage('regenerating')
          setReport('')
        }
        if (ev.done) {
          setReport(ev.done.text)
          setStage('done')
          startedRef.current = false
          void updateRecord(envelope.analysisId, { report: ev.done.text }).catch(() => {})
        }
      }
    } catch (e) {
      // 中断也必须落到一个看得见的状态。
      // 原来这里是 `if (AbortError) return` —— 直接 return 会把 stage 留在
      // 'streaming'、report 留空，界面于是永远停在「正在推演」，
      // 既没有错误也没有重试入口。任何失败都要有出口。
      startedRef.current = false
      setError(
        e instanceof Error && e.name === 'AbortError'
          ? '这次生成被中断了，可以重试'
          : friendlyError(e),
      )
      setStage('error')
    }
  }, [envelope, providerId, cfg.apiKey, cfg.model, cfg.baseUrl, beat])

  useEffect(() => {
    if (stage !== 'local' || !fresh || !configured || autoTriedRef.current) return
    autoTriedRef.current = true
    void generate()
  }, [stage, fresh, configured, generate])

  useEffect(() => () => abortRef.current?.abort(), [])

  // 等待期间计时；超过 UI_STALL_MS 没有任何动静就中断（catch 会给出重试入口）
  useEffect(() => {
    const busy = stage === 'streaming' || stage === 'regenerating' || asking
    if (!busy) {
      setWaited(0)
      return
    }
    lastBeatRef.current = Date.now()
    const started = Date.now()
    const timer = setInterval(() => {
      setWaited(Math.round((Date.now() - started) / 1000))
      if (Date.now() - lastBeatRef.current > UI_STALL_MS) abortRef.current?.abort()
    }, 1000)
    return () => clearInterval(timer)
  }, [stage, asking])

  /* ---- 追问 ---- */
  function onAsk(e: React.FormEvent) {
    e.preventDefault()
    void ask(question)
  }

  async function ask(raw: string) {
    const q = raw.trim()
    if (!q || asking) return

    // 历史记录页重新提问时，会话已丢失 —— 重建一个
    if (!sessionRef.current && envelope) {
      try {
        sessionRef.current = new AnalysisSession(
          createProvider(providerId, cfg.apiKey, cfg.model, cfg.baseUrl),
          envelope,
          // 带上已有的报告与问答，否则重建出来的会话没有上下文
          { report, followUps },
        )
      } catch (err) {
        setAskError(err instanceof Error ? err.message : '还没配置 API Key')
        return
      }
    }
    const session = sessionRef.current
    if (!session) return

    setQuestion('')
    setAsking(true)
    setPending('')
    setShowCare(false)
    setAskError(null)

    const ac = new AbortController()
    abortRef.current = ac

    try {
      for await (const ev of session.ask(q, ac.signal)) {
        beat()
        if (ev.delta) setPending((p) => p + ev.delta)
        if (ev.done) {
          setFollowUps((f) => [...f, { question: q, answer: ev.done!.text }])
          setPending('')
          if (envelope) void appendFollowUp(envelope.analysisId, q, ev.done.text).catch(() => {})
        }
      }
    } catch (err) {
      if (err instanceof CrisisInterrupt) {
        // 这一轮刻意不发给 AI
        setShowCare(true)
      } else if (err instanceof Error && err.name === 'AbortError') {
        // 可能是用户按了「停」，也可能是看门狗掐的 —— 两种都得说一声，
        // 否则又是「点了没反应」
        setAskError('这次追问被中断了，可以再问一次')
      } else {
        setAskError(friendlyError(err))
      }
      setPending('')
    } finally {
      setAsking(false)
    }
  }

  function setBirthYear(birthYear: number | undefined) {
    if (!envelope) return
    const put = (e: AnalysisEnvelope) => ({ ...e, subject: { ...e.subject, birthYear } })
    // 合看以第一张为底，两处都要写，不然去掉一张就丢了
    const nextPhotos = photos.map((p, i) => (i === 0 ? put(p) : p))
    const next = put(envelope)
    setEnvelope(next)
    setPhotos(nextPhotos)
    setChecks({})
    void updateRecord(envelope.analysisId, {
      envelope: next,
      checks: {},
      ...(nextPhotos.length > 1 && { photos: nextPhotos }),
    }).catch(() => {})
  }

  /** 加错人、加了张糊的，都得能退回去 */
  async function dropLastPhoto() {
    if (!envelope || photos.length < 2) return
    abortRef.current?.abort()
    const rest = photos.slice(0, -1)
    const merged = combinePhotos(rest)
    try {
      await updateRecord(envelope.analysisId, { envelope: merged, photos: rest, report: '' })
    } catch {
      setToast('没有改成功，再试一次')
      return
    }
    // 解读是照原来几张写的，结论变了就不能再留
    sessionRef.current = null
    autoTriedRef.current = true
    setPhotos(rest)
    setEnvelope(merged)
    setReport('')
    setStage('local')
    setToast(`已去掉，现在看的是 ${rest.length} 张`)
  }

  const digest = useMemo(() => (envelope ? buildDigest(envelope) : null), [envelope])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2400)
    return () => clearTimeout(t)
  }, [toast])

  async function onShare(mode: 'share' | 'copy') {
    if (!envelope) return
    const title = [label.trim(), spec?.name].filter(Boolean).join(' · ')
    const extra =
      hasReading(envelope)
        ? [
            `直断\n${openingOf(envelope)}`,
            ...judgementsOf(envelope).map((j) => `· ${j.topic}：${j.lines.map((l) => l.say).join('；')}`),
          ].join('\n')
        : undefined
    const text = buildShareText({ title, envelope, report, disclaimer: SHORT_DISCLAIMER, extra })
    try {
      if (mode === 'share') await navigator.share({ title, text })
      else {
        await navigator.clipboard.writeText(text)
        setToast('已复制，可以粘贴给别人看')
      }
    } catch (e) {
      // 用户自己关掉分享面板不算失败
      if (e instanceof Error && e.name === 'AbortError') return
      setToast('没有成功，换另一个按钮试试')
    }
  }

  if (stage === 'loading') {
    return (
      <div className="page flex items-center justify-center">
        <p className="text-[14px] text-subtle">读取中</p>
      </div>
    )
  }

  /* ---- 无数据 ---- */
  if (!envelope || !digest) {
    return (
      <div className="page px-6 pt-8 pb-16">
        <Header title="报告" onBack={() => navigate('/')} />
        <div className="rule-gold my-6" />
        <p className="text-[14px] text-muted">没找到这份报告，可能已经删掉了。</p>
        <Link to="/" className="btn-seal mt-6 h-12 w-full text-[16px]">
          去看一相
        </Link>
      </div>
    )
  }

  const busy = stage === 'streaming' || stage === 'regenerating'
  const canShare = typeof navigator.share === 'function'
  const isFace = envelope.analysisType === 'mianxiang'
  const readable = hasReading(envelope)
  const palmChart = fresh && palmOverlays.length > 0 && (
          <PalmChart
            overlays={palmOverlays}
            features={envelope.features}
            unavailable={envelope.unavailable}
            contrast={
              envelope.analysisType === 'shouxiang'
                ? (envelope.derived as ShouxiangDerived).handContrast
                : null
            }
            accent={accent}
          />
  )
  const readCards = (
    <>
      <Judgements envelope={envelope} />
      {isFace && (
        <YearLuck
          envelope={envelope}
          birthYear={envelope.subject?.birthYear}
          checks={checks}
          onBirthYear={setBirthYear}
          onCheck={(from, ok) => {
            const next = { ...checks, [from]: ok }
            setChecks(next)
            void updateRecord(envelope.analysisId, { checks: next }).catch(() => {})
          }}
        />
      )}
      {isFace ? <FaceMap envelope={envelope} /> : <HandMap envelope={envelope} />}
      {!isFace && palmChart}
    </>
  )

  return (
    <div className="page px-5 pt-8 pb-16">
      <Header
        title={spec?.name ?? '报告'}
        onBack={() => {
          abortRef.current?.abort()
          reset()
          void navigate('/')
        }}
      />

      <p className="mt-4 text-center text-[13px] text-subtle">{BANNER}</p>

      <div className="mt-4 flex flex-col gap-4">
        <DigestCard digest={digest} tips={retakeTips(envelope)} photos={envelope.capture.photos} brief={readable} />

        {readable && photos.length > 0 && (
          <PhotosCard
            type={isFace ? 'mianxiang' : 'shouxiang'}
            recordId={envelope.analysisId}
            count={photos.length}
            onUndo={() => void dropLastPhoto()}
          />
        )}

        <div ref={tabsRef} role="tablist" aria-label="报告内容" className="grid grid-cols-2 border-b" style={{ borderColor: 'var(--line)' }}>
          {(
            [
              ['read', '解读'],
              ['basis', '依据'],
            ] as const
          ).map(([k, name]) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`tab-${k}`}
              aria-selected={tab === k}
              aria-controls={`panel-${k}`}
              onClick={() => setTab(k)}
              className="font-title min-h-12 border-b-2 text-[16px] tracking-[0.15em]"
              style={{
                borderColor: tab === k ? accent : 'transparent',
                color: tab === k ? 'var(--fg-base)' : 'var(--fg-subtle)',
              }}
            >
              {name}
            </button>
          ))}
        </div>

        {tab === 'basis' && (
          <div role="tabpanel" id="panel-basis" aria-labelledby="tab-basis" className="flex flex-col gap-4">
            {envelope.capture.quality.issues.length > 0 && (
              <section className="card p-4">
                <h2 className="font-title text-base tracking-[0.12em]">这张照片的局限</h2>
                <ul className="mt-2 flex flex-col gap-1.5 text-[14px] leading-relaxed text-muted">
                  {envelope.capture.quality.issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </section>
            )}
            {envelope.configurations && <ConfigurationList data={envelope.configurations} />}
            <VerdictList features={envelope.features} />
            <FeatureList
              features={envelope.features}
              unavailable={envelope.unavailable}
              accent={accent}
            />
          </div>
        )}

        <div
          role="tabpanel"
          id="panel-read"
          aria-labelledby="tab-read"
          hidden={tab !== 'read'}
          className={tab === 'read' ? 'flex flex-col gap-4' : ''}
        >
        {/* ---- 没有 AI 解读时：本地结果照样能看，并说清楚下一步 ---- */}
        {stage === 'local' && (
          <>
            {readable ? (
              // 相书原句都在「依据」里，这里只放看得懂的
              readCards
            ) : (
              <>
                {envelope.configurations && <ConfigurationList data={envelope.configurations} />}
                <VerdictList features={envelope.features} />
              </>
            )}
            <section className="card p-5" style={{ borderColor: 'var(--line-strong)' }}>
              <h2 className="font-title text-[17px] tracking-[0.06em]">想要一篇连贯的解读？</h2>
              <p className="mt-2 text-[14px] leading-relaxed text-muted">
                上面是照相书查出来的，已经存进往迹。
                {configured
                  ? '再让 AI 把它们串起来讲，还能接着追问。'
                  : '接上 AI 之后，能把它们串起来讲，还能接着追问。只需设置一次，这份结果会留着。'}
              </p>
              {configured ? (
                <button
                  type="button"
                  onClick={() => {
                    void generate()
                    // 按钮在页面下方，正文从上面开始出 —— 把人带回去，不然看到的是半截
                    tabsRef.current?.scrollIntoView({ block: 'start' })
                  }}
                  className="btn-seal mt-4 h-12 w-full text-[16px]"
                >
                  生成 AI 解读
                </button>
              ) : (
                <Link
                  to="/settings"
                  state={{ from: `/report/${envelope.analysisId}` }}
                  className="btn-seal mt-4 h-12 w-full text-[16px]"
                >
                  去接上 AI
                </Link>
              )}
            </section>
          </>
        )}

        {/* ---- 报告正文 ---- */}
        {stage !== 'local' && (
        <section className="card p-5" aria-busy={busy}>
          {stage === 'regenerating' && (
            <p className="mb-4 text-[14px] text-muted">初稿有几处不妥，正在重写一遍</p>
          )}

          {stage === 'error' ? (
            <div className="py-6 text-center">
              <p className="text-[14px] text-muted">{error}</p>
              <button
                type="button"
                onClick={() => void generate()}
                className="btn-seal mt-4 h-12 px-8 text-[16px]"
              >
                重试
              </button>
              <Link
                to="/settings"
                state={{ from: `/report/${envelope.analysisId}` }}
                className="mt-3 block py-2 text-[14px] text-muted underline underline-offset-4"
              >
                检查 AI 设置
              </Link>
            </div>
          ) : report ? (
            <Markdown text={report} accent={accent} />
          ) : (
            <div className="py-8">
              <div className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="h-1 w-1 animate-pulse rounded-full"
                  style={{ background: accent }}
                />
                <p className="font-title text-[14px] tracking-[0.2em] text-muted">
                  正在推演{waited > 3 ? ` · ${waited}s` : ''}
                </p>
              </div>
              <p className="mt-3 text-[14px] leading-relaxed text-subtle">
                上面的要点已经算好，可以先看。
              </p>
              {waited > 20 && (
                <div className="mt-4">
                  <p className="text-[13px] leading-relaxed text-subtle">
                    比平时久了一些。网络不稳时可以中断重来。
                  </p>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="btn-outline mt-3 h-10 px-6 text-[14px]"
                  >
                    中断
                  </button>
                </div>
              )}
            </div>
          )}

          {busy && report && (
            <span
              aria-hidden
              className="mt-2 inline-block h-3 w-[2px] animate-pulse align-text-bottom"
              style={{ background: accent }}
            />
          )}
        </section>
        )}

        {stage !== 'local' && readable && readCards}

        <ScoreCardView
          scorecard={envelope.scorecard}
          features={envelope.features}
          accent={accent}
        />

        {/* ---- 追问 ---- */}
        {stage === 'done' && (
          <section className="card p-4">
            <h2 className="font-title mb-4 text-sm tracking-[0.2em]">继续问</h2>

            {followUps.map((f, i) => (
              <div key={i} className="mb-5">
                <p className="mb-2 text-[14px]" style={{ color: accent }}>
                  {f.question}
                </p>
                <Markdown text={f.answer} accent={accent} />
              </div>
            ))}

            {pending && (
              <div className="mb-5">
                <Markdown text={pending} accent={accent} />
              </div>
            )}

            {showCare && (
              <div
                className="mb-5 border-l-2 py-3 pl-3"
                style={{ borderColor: 'var(--color-cinnabar-500)' }}
              >
                <p className="mb-2 text-[14px]">{CARE_CARD.title}</p>
                <p className="text-[13px] leading-loose whitespace-pre-line text-muted">
                  {CARE_CARD.body}
                </p>
              </div>
            )}

            {/* ---- 预设问题：来自 docs/xiangshu-qa-knowledge.md ---- */}
            {presets.length > 0 && (
              <div className="mb-4">
                <p className="mb-2 text-[12px] text-subtle">{PRESET_HINT}</p>
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={asking}
                      onClick={() => void ask(p.text)}
                      className="chip text-left disabled:opacity-40"
                    >
                      {p.text}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {askError && (
              <div
                className="mb-4 border-l-2 py-2 pl-3"
                style={{ borderColor: 'var(--color-cinnabar-500)' }}
              >
                <p className="text-[13px] leading-relaxed text-muted">{askError}</p>
                <button
                  type="button"
                  onClick={() => setAskError(null)}
                  className="mt-1.5 text-[12px] text-subtle underline"
                >
                  知道了
                </button>
              </div>
            )}

            <form onSubmit={onAsk} className="flex gap-2">
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="想再问点什么？"
                disabled={asking}
                className="min-w-0 flex-1 border bg-transparent px-3 py-2.5 text-[14px] outline-none"
                style={{ borderColor: 'var(--line)', borderRadius: 2 }}
              />
              {asking ? (
                // 卡住时得有路可退 —— 不能只留一个转圈的按钮
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="btn-outline shrink-0 px-5 text-[15px]"
                >
                  停
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!question.trim()}
                  className="btn-seal shrink-0 px-5 text-[15px]"
                >
                  问
                </button>
              )}
            </form>
          </section>
        )}

        </div>

        {!busy && (
          <>
        <input
            value={label}
            onChange={(e) => {
              // 边打边存：等失焦再存的话，打完直接刷新或切走就丢了
              setLabel(e.target.value)
              void updateRecord(envelope.analysisId, { label: e.target.value.trim() }).catch(() => {})
            }}
            maxLength={20}
            aria-label="给这份记录起个名字"
            placeholder="起个名字，方便以后找，比如「我 · 冬天」"
            className="w-full border-b bg-transparent py-2.5 outline-none"
            style={{ borderColor: 'var(--line-strong)' }}
          />
          <div className="flex gap-3">
            {canShare && (
              <button type="button" onClick={() => void onShare('share')} className="btn-outline h-12 flex-1 text-[15px]">
                分享
              </button>
            )}
            <button type="button" onClick={() => void onShare('copy')} className="btn-outline h-12 flex-1 text-[15px]">
              复制全文
            </button>
          </div>
          </>
        )}

        {/* ---- 免责声明：由 App 渲染，不经过 AI ---- */}
        <section className="pt-2">
          <div className="rule-gold mb-5" />
          <p className="mb-3 text-[12px] tracking-[0.2em] text-subtle">免责声明</p>
          <p className="text-[12px] leading-loose whitespace-pre-line text-subtle">
            {FULL_DISCLAIMER.replaceAll('**', '')}
          </p>
        </section>

        <div className="flex gap-3">
          <Link to="/history" className="btn-outline h-12 flex-1 text-[15px]">
            往迹
          </Link>
          <Link
            to="/"
            onClick={() => reset()}
            className="btn-outline h-12 flex-1 text-[15px]"
          >
            再看一相
          </Link>
        </div>

      </div>

      <p
        role="status"
        className={toast ? 'fixed inset-x-6 bottom-8 z-10 rounded-lg px-4 py-3 text-center text-[14px]' : 'sr-only'}
        style={toast ? { background: 'var(--fg-base)', color: 'var(--bg-base)' } : undefined}
      >
        {toast}
      </p>
    </div>
  )
}

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <button
        type="button"
        onClick={onBack}
        className="nav-link font-title text-[15px] text-muted"
      >
        ← 首页
      </button>
      <h1 className="font-title text-base tracking-[0.25em]">{title}</h1>
      <span className="w-12" />
    </div>
  )
}
