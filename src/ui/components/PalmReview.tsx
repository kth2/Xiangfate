import { useEffect, useRef, useState } from 'react'
import type { P2 } from '@/core/geom'
import { CANVAS } from '@/modules/shouxiang/landmarks'
import { LINE_COLORS } from '@/modules/shouxiang/palette'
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
  flip,
  review,
  onChange,
}: {
  /** 摆正后的掌面 */
  image: ImageData
  /** 摆正时一律把拇指放左边；照片里拇指在右的，显示时翻回来 */
  flip: boolean
  review: Review
  onChange: (r: Review) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const grab = useRef<{ at: P2; index: number; base: P2[] } | null>(null)
  const [picked, setPicked] = useState<MainLine | null>(null)

  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(image, 0, 0)
  }, [image])

  const hidden = (n: MainLine) => review.simian && n !== '生命线'
  const unsure = (n: MainLine) => !review.lines[n].moved && review.lines[n].clarity < T.clarity
  const names = MAIN_LINES.filter((n) => !hidden(n))
  const active = picked && !hidden(picked) ? picked : null
  const set = (n: MainLine, patch: Partial<Review['lines'][MainLine]>) =>
    onChange({ ...review, lines: { ...review.lines, [n]: { ...review.lines[n], ...patch } } })

  const at = (e: React.PointerEvent): P2 => {
    const r = box.current!.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    return { x: (flip ? 1 - x : x) * CANVAS.W, y: ((e.clientY - r.top) / r.height) * CANVAS.H }
  }
  const X = (x: number) => (flip ? CANVAS.W - x : x)
  const nudge = (dx: number, dy: number) => {
    if (!active) return
    set(active, {
      points: review.lines[active].points.map((p) => ({
        x: Math.min(CANVAS.W, Math.max(0, p.x + (flip ? -dx : dx))),
        y: Math.min(CANVAS.H, Math.max(0, p.y + dy)),
      })),
      moved: true,
      off: false,
    })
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
        aria-label={active ? `${active}，拖动或按方向键移动` : '你的手掌，描着三条主线'}
        onKeyDown={(e) => {
          const d = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key]
          if (!d || !active) return
          e.preventDefault()
          nudge(d[0], d[1])
        }}
        onPointerDown={(e) => {
          if (!active) return
          const p = at(e)
          const base = review.lines[active].points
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
          set(active, { points: dragLine(g.base, g.index, to), moved: true, off: false })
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
            .filter((n) => !review.lines[n].off)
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
        </svg>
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
        {active
          ? `在图上拖，把线对准你的${active}。首尾也要对准，长短看的是它停在哪里。`
          : weak.length
            ? `${weak.join('、')}没看清（虚线），不改就不算。点名字可以自己对准。`
            : '三条线压在掌纹上了吗？哪条不准，点它的名字再拖。'}
      </p>
      {active && (
        <button
          type="button"
          onClick={() => {
            set(active, { off: !review.lines[active].off })
            setPicked(null)
          }}
          className="min-h-11 text-[14px] text-muted underline underline-offset-4"
        >
          {review.lines[active].off ? `恢复${active}` : `这条看不清，不算它`}
        </button>
      )}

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
          <button type="button" className="chip" aria-pressed={review.fate} onClick={() => onChange({ ...review, fate: !review.fate })}>
            掌心有条竖线往中指走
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
