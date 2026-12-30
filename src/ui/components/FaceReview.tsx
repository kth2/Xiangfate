import { useRef, useState } from 'react'
import type { P3 } from '@/core/geom'
import { hairlineFromY } from '@/modules/mianxiang/hairline'
import { CHIN_BOTTOM, FACE_WIDEST, SUBNASALE, THREE_COURTS } from '@/modules/mianxiang/landmarks'
import { moleAt, type Mole } from '@/modules/mianxiang/marks'
import type { FaceReview as Review } from '@/modules/mianxiang/pipeline'

/**
 * 核对：机器先标，人看一眼。
 *
 * 发际线、眼镜、痣这几样，人一眼就知道，机器却常错 —— 胡茬、皱纹、鼻翼阴影
 * 都会被当成痣。所以痣默认一颗都不算，点了才算。
 * 四条线同时也在告诉用户「三停是这样量的」，对不对自己看得见。
 */
export function FaceReview({
  src,
  width,
  height,
  landmarks,
  review,
  candidates,
  onChange,
}: {
  src: string
  width: number
  height: number
  landmarks: P3[]
  review: Review
  candidates: Mole[]
  onChange: (r: Review) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState(false)

  const browY =
    (landmarks[THREE_COURTS.browLine[0]].y + landmarks[THREE_COURTS.browLine[1]].y) / 2
  const topY = landmarks[THREE_COURTS.top].y
  const x0 = Math.max(0, landmarks[FACE_WIDEST.right].x - 0.04)
  const x1 = Math.min(1, landmarks[FACE_WIDEST.left].x + 0.04)
  const covered = review.hairline?.status === 'covered'
  // 没找到就先摆在多数人的位置，等用户来拖；没拖过不算数
  const hairY = review.hairline?.point.y ?? browY - (browY - topY) * 1.8
  const clampY = (y: number) => Math.min(browY - 0.01, Math.max(0, y))
  const setHair = (y: number) => onChange({ ...review, hairline: hairlineFromY(clampY(y), landmarks) })

  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }

  const same = (a: Mole, b: Mole) => a.x === b.x && a.y === b.y
  const isOn = (m: Mole) => review.moles.some((k) => same(k, m))
  const toggleMole = (m: Mole) =>
    onChange({
      ...review,
      moles: isOn(m) ? review.moles.filter((k) => !same(k, m)) : [...review.moles, m],
    })
  const shown = [...candidates, ...review.moles.filter((m) => m.byUser)]

  return (
    <section aria-label="核对测量">
      <div
        ref={box}
        className="card relative mb-3 overflow-hidden select-none"
        onClick={(e) => {
          if (!adding) return
          const p = at(e)
          onChange({ ...review, moles: [...review.moles, moleAt(p, landmarks, width, height)] })
          setAdding(false)
        }}
      >
        <img src={src} alt="你的照片，标着三停的分界线" className="block w-full" draggable={false} />

        {(
          [
            ['眉', browY],
            ['鼻底', landmarks[SUBNASALE].y],
            ['下巴', landmarks[CHIN_BOTTOM].y],
          ] as const
        ).map(([name, y]) => (
          <Line key={name} y={y} x0={x0} x1={x1} label={name} />
        ))}

        {!covered && (
          <div
            role="slider"
            tabIndex={0}
            aria-label="发际线"
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((1 - hairY) * 100)}
            className="absolute inset-x-0 z-10 h-11 -translate-y-1/2 cursor-ns-resize touch-none"
            style={{ top: `${hairY * 100}%` }}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) setHair(at(e).y)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') setHair(hairY - 0.005)
              else if (e.key === 'ArrowDown') setHair(hairY + 0.005)
              else return
              e.preventDefault()
            }}
          >
            <span
              className="absolute top-1/2 block border-t-2"
              style={{
                left: `${x0 * 100}%`,
                right: `${(1 - x1) * 100}%`,
                borderColor: '#ffd77a',
                borderStyle: review.hairline ? 'solid' : 'dashed',
              }}
            />
            <span
              // 发际贴着照片上边时，标签改放到线下面，免得被裁掉
              className={`absolute top-1/2 rounded-full px-2.5 py-1 text-[13px] whitespace-nowrap ${hairY < 0.06 ? 'translate-y-1' : '-translate-y-1/2'}`}
              style={{ left: '0.5rem', background: '#ffd77a', color: '#2a2113' }}
            >
              ↕ 发际
            </span>
          </div>
        )}

        {shown.map((m) => {
          const on = isOn(m)
          return (
            <button
              key={`${m.x}-${m.y}`}
              type="button"
              aria-pressed={on}
              aria-label={`${m.position}，${on ? '是痣，点一下取消' : '是痣吗？点一下确认'}`}
              onClick={(e) => {
                e.stopPropagation()
                toggleMole(m)
              }}
              className="absolute z-20 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }}
            >
              <span
                className="block h-5 w-5 rounded-full border-2"
                style={{
                  borderColor: on ? '#ffd77a' : '#fff',
                  borderStyle: on ? 'solid' : 'dashed',
                  background: on ? 'rgb(255 215 122 / 0.35)' : 'transparent',
                  boxShadow: '0 0 0 1px rgb(0 0 0 / 0.45)',
                }}
              />
            </button>
          )
        })}
      </div>

      <p className="text-[14px] leading-relaxed text-muted">
        {adding
          ? '在照片上点一下痣的位置'
          : covered
            ? '额头被盖住了，这次不看三停。露出额头再拍会更完整。'
            : review.hairline?.status === 'unseen'
              ? '发际没拍进画面，额头先按「至少这么高」算。'
              : review.hairline
              ? '看看黄线有没有对准发际，不准就拖一下。'
              : '没找到发际线，把黄线拖到你的发际。'}
        {!adding && candidates.length > 0 && '虚线圈是像痣的地方，是的话点一下。'}
      </p>

      <div className="mt-3 mb-5 flex flex-wrap gap-2">
        <button
          type="button"
          className="chip"
          aria-pressed={review.glasses}
          onClick={() => onChange({ ...review, glasses: !review.glasses })}
        >
          戴着眼镜
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={covered}
          onClick={() =>
            onChange({
              ...review,
              hairline: covered
                ? hairlineFromY(browY - (browY - topY) * 1.8, landmarks)
                : { status: 'covered', ratio: 1, point: { x: 0.5, y: topY } },
            })
          }
        >
          额头被盖住
        </button>
        <button type="button" className="chip" aria-pressed={adding} onClick={() => setAdding(!adding)}>
          {adding ? '取消' : '标一颗痣'}
        </button>
      </div>
    </section>
  )
}

function Line({ y, x0, x1, label }: { y: number; x0: number; x1: number; label: string }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute block border-t border-white/80"
      style={{ top: `${y * 100}%`, left: `${x0 * 100}%`, right: `${(1 - x1) * 100}%` }}
    >
      <span
        className="absolute right-0 bottom-0.5 text-[12px] text-white"
        style={{ textShadow: '0 0 3px #000, 0 0 3px #000' }}
      >
        {label}
      </span>
    </span>
  )
}
