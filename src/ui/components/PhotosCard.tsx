import { Link } from 'react-router'
import { MAX_PHOTOS } from '@/core/consensus'

/**
 * 「再加一张」。
 *
 * 一张照片的结论不稳：换张照片，约一半的项目说法就变了。
 * 三张合看是实测里最划算的点 —— 稳了不少，留下的内容也还够多。
 */
export function PhotosCard({
  type,
  recordId,
  count,
  onUndo,
}: {
  type: 'mianxiang' | 'shouxiang'
  recordId: string
  count: number
  onUndo: () => void
}) {
  const enough = count >= 3
  const to = `/capture/${type}?add=${recordId}`
  return (
    <section className="card p-5" style={{ borderColor: enough ? 'var(--line)' : 'var(--line-strong)' }}>
      <div className="flex items-center gap-3">
        <h2 className="font-title flex-1 text-[17px] tracking-[0.06em]">
          {count === 1 ? '再加两张，更靠得住' : enough ? `已合看 ${count} 张` : '再加一张，内容更全'}
        </h2>
        <span role="img" aria-label={`已有 ${count} 张，建议 3 张`} className="flex gap-1.5">
          {Array.from({ length: Math.max(3, count) }, (_, i) => (
            <span
              key={i}
              className="h-5 w-4 rounded-[3px] border"
              style={{
                borderColor: 'var(--color-gold-400)',
                borderStyle: i < count ? 'solid' : 'dashed',
                background: i < count ? 'var(--color-gold-400)' : 'transparent',
              }}
            />
          ))}
        </span>
      </div>
      {!enough && (
        <>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            {count === 1
              ? type === 'shouxiang'
                ? '手摊得平不平、光从哪边来，都会让说法变。多加几张同一只手的，只留说法一致的。'
                : '只看一张，换张照片约一半的说法会变。多加几张同一个人的，只留说法一致的。'
              : '两张都这么说的才留下，所以内容会少一些。第三张能补回一部分。'}
          </p>
          <Link to={to} className="btn-seal mt-4 h-12 w-full text-[16px]">
            再加一张
          </Link>
        </>
      )}
      {count > 1 && (
        <div className="mt-1 flex gap-5 text-[14px] text-muted">
          {enough && count < MAX_PHOTOS && (
            <Link to={to} className="inline-flex min-h-11 items-center underline underline-offset-4">
              再加一张
            </Link>
          )}
          <button type="button" onClick={onUndo} className="min-h-11 underline underline-offset-4">
            去掉最后加的那张
          </button>
        </div>
      )}
    </section>
  )
}
