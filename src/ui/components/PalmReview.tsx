import { useEffect, useRef, useState } from 'react'
import type { P2 } from '@/core/geom'
import { CANVAS } from '@/modules/shouxiang/landmarks'
import { EXTRAS } from '@/modules/shouxiang/extras'
import { colorOf, LINE_COLORS } from '@/modules/shouxiang/palette'
import { dragLine, type PalmReview as Review } from '@/modules/shouxiang/review'
import { MAIN_LINES, type MainLine } from '@/modules/shouxiang/trace'
import { T } from '@/modules/shouxiang/thresholds'

const HANDLES = [0, 0.25, 0.5, 0.75, 1]

/**
 * 核对手相：机器先描三条线，人看一眼，不准就拖。
 *
 * 先选线再拖：三条线起点挨得近，全都能拖的话手指分不清抓的是哪条；
 * 没选线时整张图照常可以滑动翻页。
 */
export function PalmReview({
  image,
  ink,
  flip,
  review,
  onChange,
}: {
  /** 摆正后的掌面 */
  image: ImageData
  /** 每个像素有多像掌纹，0–255 */
  ink: Uint8Array
  /** 摆正时一律把拇指放左边；照片里拇指在右的，显示时翻回来 */
  flip: boolean
  review: Review
  onChange: (r: Review) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const grab = useRef<{ at: P2; index: number; base: P2[] } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [developed, setDeveloped] = useState(false)

  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(developed ? develop(image, ink) : image, 0, 0)
  }, [image, ink, developed])

  const hidden = (n: MainLine) => review.simian && n !== '生命线'
  const unsure = (n: MainLine) => !review.lines[n].moved && review.lines[n].clarity < T.clarity
  const names = MAIN_LINES.filter((n) => !hidden(n))
  const extra = EXTRAS.find((e) => e.id === picked) ?? null
  const main = MAIN_LINES.find((n) => n === picked && !hidden(n)) ?? null
  const active = extra?.id ?? main
  const activeName = extra?.name ?? main
  const activePoints = extra ? review.extras[extra.id].points : main ? review.lines[main].points : null
  const set = (n: MainLine, patch: Partial<Review['lines'][MainLine]>) =>
    onChange({ ...review, lines: { ...review.lines, [n]: { ...review.lines[n], ...patch } } })
  const setExtra = (id: string, patch: Partial<Review['extras'][string]>) =>
    onChange({ ...review, extras: { ...review.extras, [id]: { ...review.extras[id], ...patch } } })
  /** 肯动手去对准，就是说有 */
  const move = (points: P2[]) => {
    if (extra) setExtra(extra.id, { points, on: true })
    else if (main) set(main, { points, moved: true, off: false })
  }
  const likely = (id: string) => review.extras[id].clarity >= T.extra
  // 说有的、像是有的排前面
  const listed = [...EXTRAS].sort((a, b) => Number(likely(b.id)) - Number(likely(a.id)))

  const at = (e: React.PointerEvent): P2 => {
    const r = box.current!.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    return { x: (flip ? 1 - x : x) * CANVAS.W, y: ((e.clientY - r.top) / r.height) * CANVAS.H }
  }
  const X = (x: number) => (flip ? CANVAS.W - x : x)
  const nudge = (dx: number, dy: number) => {
    if (!activePoints) return
    move(
      activePoints.map((p) => ({
        x: Math.min(CANVAS.W, Math.max(0, p.x + (flip ? -dx : dx))),
        y: Math.min(CANVAS.H, Math.max(0, p.y + dy)),
      })),
    )
  }

  const weak = names.filter((n) => unsure(n) && !review.lines[n].off)

  return (
    <section aria-label="核对掌纹">
      <div
        ref={box}
        className="card relative mb-3 overflow-hidden select-none"
        style={{ touchAction: active ? 'none' : 'auto' }}
        tabIndex={active ? 0 : -1}
        role="group"
        aria-label={active ? `${activeName}，拖动或按方向键移动` : '你的手掌，描着三条主线'}
        onKeyDown={(e) => {
          const d = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key]
          if (!d || !active) return
          e.preventDefault()
          nudge(d[0], d[1])
        }}
        onPointerDown={(e) => {
          if (!activePoints) return
          const p = at(e)
          const base = activePoints
          let index = 0
          base.forEach((q, i) => {
            if (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(base[index].x - p.x, base[index].y - p.y)) index = i
          })
          grab.current = { at: p, index, base }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const g = grab.current
          if (!g || !active) return
          const p = at(e)
          // 按移动量走，手指不必压在线上，看得见自己拖到哪
          const to = { x: g.base[g.index].x + p.x - g.at.x, y: g.base[g.index].y + p.y - g.at.y }
          move(dragLine(g.base, g.index, to))
        }}
        onPointerUp={() => (grab.current = null)}
        onPointerCancel={() => (grab.current = null)}
      >
        <canvas
          ref={canvas}
          width={CANVAS.W}
          height={CANVAS.H}
          className="block w-full"
          style={{ transform: flip ? 'scaleX(-1)' : undefined }}
        />
        <svg viewBox={`0 0 ${CANVAS.W} ${CANVAS.H}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          {names
            // 显影时先让人看清自己的纹，选了哪条才画哪条
            .filter((n) => (developed ? active === n : !review.lines[n].off))
            .map((n) => {
              const pts = review.lines[n].points
              const d = pts.map((p) => `${X(p.x).toFixed(1)},${p.y.toFixed(1)}`).join(' ')
              const dim = active !== null && active !== n
              return (
                <g key={n} opacity={dim ? 0.35 : 1} fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points={d} stroke="#fff" strokeWidth="8" opacity="0.75" />
                  <polyline points={d} stroke={LINE_COLORS[n]} strokeWidth="4.5" strokeDasharray={unsure(n) ? '10 9' : undefined} />
                  {active === n &&
                    HANDLES.map((f) => {
                      const p = pts[Math.round(f * (pts.length - 1))]
                      return <circle key={f} cx={X(p.x)} cy={p.y} r="11" fill="#fff" stroke={LINE_COLORS[n]} strokeWidth="4" />
                    })}
                </g>
              )
            })}
          {EXTRAS.filter((e) => developed ? active === e.id : review.extras[e.id].on || active === e.id || (!active && likely(e.id))).map((e) => {
            const x = review.extras[e.id]
            const d = x.points.map((p) => `${X(p.x).toFixed(1)},${p.y.toFixed(1)}`).join(' ')
            return (
              <g key={e.id} opacity={active !== null && active !== e.id ? 0.35 : 1} fill="none" strokeLinecap="round" strokeLinejoin="round">
                <polyline points={d} stroke="#fff" strokeWidth="7" opacity="0.75" />
                <polyline points={d} stroke={colorOf(e.name, 'line')} strokeWidth="4" strokeDasharray={x.on ? undefined : '9 8'} />
                {active === e.id &&
                  [0, 0.5, 1].map((f) => {
                    const p = x.points[Math.round(f * (x.points.length - 1))]
                    return <circle key={f} cx={X(p.x)} cy={p.y} r="10" fill="#fff" stroke={colorOf(e.name, 'line')} strokeWidth="4" />
                  })}
              </g>
            )
          })}
        </svg>
        <button
          type="button"
          aria-pressed={developed}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setDeveloped(!developed)}
          className="absolute top-2 right-2 min-h-10 rounded-full px-3.5 text-[14px]"
          style={{ background: 'rgb(0 0 0 / 0.6)', color: '#fff' }}
        >
          {developed ? '看照片' : '显影'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {names.map((n) => (
          <button
            key={n}
            type="button"
            className="chip inline-flex items-center gap-2"
            aria-pressed={active === n}
            onClick={() => setPicked(active === n ? null : n)}
          >
            <span aria-hidden className="h-1 w-4 rounded-full" style={{ background: LINE_COLORS[n], opacity: review.lines[n].off ? 0.3 : 1 }} />
            {n}
            {review.lines[n].off ? '（不算）' : unsure(n) ? '（没看清）' : ''}
          </button>
        ))}
      </div>

      <p className="mt-3 text-[14px] leading-relaxed text-muted" aria-live="polite">
        {main
          ? `在图上拖，把线对准你的${main}。首尾也要对准，长短看的是它停在哪里。`
          : weak.length
            ? `${weak.join('、')}没看清（虚线），不改就不算。点名字可以自己对准。`
            : '三条线压在掌纹上了吗？哪条不准，点它的名字再拖。'}
      </p>
      {main && (
        <button
          type="button"
          onClick={() => {
            set(main, { off: !review.lines[main].off })
            setPicked(null)
          }}
          className="min-h-11 text-[14px] text-muted underline underline-offset-4"
        >
          {review.lines[main].off ? `恢复${main}` : `这条看不清，不算它`}
        </button>
      )}

      <fieldset className="mt-4">
        <legend className="text-[15px]">其他掌纹</legend>
        <p className="mt-1 text-[13px] leading-relaxed text-subtle">
          点名字看它该在哪里，手上真有就点「有」。大多数人只有其中几条。
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {listed.map((e) => (
            <button
              key={e.id}
              type="button"
              className="chip"
              aria-pressed={active === e.id}
              onClick={() => setPicked(active === e.id ? null : e.id)}
            >
              {review.extras[e.id].on ? '✓ ' : ''}
              {e.name}
              {!review.extras[e.id].on && likely(e.id) ? '（像是有）' : ''}
            </button>
          ))}
        </div>
        {extra && (
          <div className="mt-3" aria-live="polite">
            <p className="text-[14px] leading-relaxed text-muted">
              {extra.name}：{extra.where}。
              {likely(extra.id) ? '虚线是程序描到的，对一对。' : '程序没描到，虚线只是它通常的位置。'}
            </p>
            <div className="mt-2 flex gap-3">
              {[true, false].map((on) => (
                <button
                  key={String(on)}
                  type="button"
                  className="btn-outline h-11 flex-1 text-[15px]"
                  onClick={() => {
                    setExtra(extra.id, { on })
                    setPicked(null)
                  }}
                >
                  {on ? `有${extra.name}` : '没有'}
                </button>
              ))}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="mt-4">
        <legend className="text-[15px]">这是哪只手？</legend>
        <div className="mt-2 flex gap-2">
          {(['left', 'right'] as const).map((s) => (
            <button key={s} type="button" className="chip" aria-pressed={review.side === s} onClick={() => onChange({ ...review, side: s })}>
              {s === 'left' ? '左手' : '右手'}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-4 mb-5">
        <legend className="text-[15px]">有这些吗？有就点一下</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="chip"
            aria-pressed={review.simian}
            onClick={() => onChange({ ...review, simian: !review.simian, apart: false })}
          >
            断掌：上面两条连成一条横线
          </button>
          {!review.simian && (
            <button type="button" className="chip" aria-pressed={review.apart} onClick={() => onChange({ ...review, apart: !review.apart })}>
              生命线和智慧线起点分开
            </button>
          )}
        </div>
      </fieldset>
    </section>
  )
}

/** 显影：照片褪成底色，只把纹路描黑，深浅都在 */
function develop(photo: ImageData, ink: Uint8Array): ImageData {
  const out = new ImageData(photo.width, photo.height)
  for (let i = 0; i < ink.length; i++) {
    const t = Math.min(1, Math.max(0, (ink[i] - 105) / 120))
    for (let c = 0; c < 3; c++) {
      const base = photo.data[i * 4 + c] * 0.25 + [244, 236, 222][c] * 0.75
      out.data[i * 4 + c] = base * (1 - t) + [52, 26, 14][c] * t
    }
    out.data[i * 4 + 3] = photo.data[i * 4 + 3]
  }
  return out
}
