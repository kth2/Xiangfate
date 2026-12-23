import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { clearAll } from '@/db/idb'
import {
  PROVIDER_PRESETS,
  useSettings,
  type ProviderId,
  type ThemeMode,
} from '@/store/settings.store'
import { releaseAll } from '@/mediapipe/loader'
import { clearModelCache, DEFAULT_BASE_URL } from '@/ai/models'
import { ModelPicker } from '../components/ModelPicker'

export function Settings() {
  const {
    provider,
    setProvider,
    configs,
    setApiKey,
    setModel,
    setBaseUrl,
    theme,
    setTheme,
  } = useSettings()
  const from = (useLocation().state as { from?: string } | null)?.from
  const back = from ?? '/'
  const fromReport = back.startsWith('/report/')
  const [clearError, setClearError] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [advanced, setAdvanced] = useState(false)

  const preset = PROVIDER_PRESETS[provider]
  const config = configs[provider]

  async function clearEverything() {
    if (!confirm('清除所有历史记录与已下载的识别模型？清掉就找不回来了。')) return
    setCleared(false)
    setClearError(false)
    try {
      // 清空表而不是删库：本页还连着这个库，deleteDatabase 会一直被挡住，
      // 界面却已经显示「已清除」，记录其实都还在
      await clearAll()
      releaseAll()
      if ('caches' in window) {
        // 只清识别模型。应用自己的离线缓存留着，不然清完离线就打不开了
        const names = (await caches.keys()).filter((n) => n.startsWith('mediapipe-'))
        await Promise.all(names.map((n) => caches.delete(n)))
      }
    } catch {
      setClearError(true)
      return
    }
    clearModelCache()
    setCleared(true)
  }

  return (
    <div className="page px-6 pt-8 pb-16">
      <div className="flex items-center justify-between">
        <Link to={back} className="nav-link font-title text-[15px] text-muted">
          ← 返回
        </Link>
        <h1 className="font-title text-base tracking-[0.25em]">设置</h1>
        <span className="w-12" />
      </div>

      <div className="rule-gold my-6" />

      {/* ---- AI 接口 ---- */}
      <section className="mb-10">
        <h2 className="font-title mb-1 text-sm tracking-[0.15em]">AI 接口</h2>
        <p className="mb-4 text-[13px] leading-relaxed text-subtle">
          不接也能看相书断语。接上之后，AI 会把结果写成连贯的解读，还能追问。
          用你自己的 Key，只存在这台设备上。
        </p>

        <div className="mb-4 flex gap-2">
          {(Object.keys(PROVIDER_PRESETS) as ProviderId[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setProvider(p)}
              className="flex-1 border py-2.5 text-[14px] transition-colors"
              style={{
                borderColor: p === provider ? 'var(--color-gold-400)' : 'var(--line)',
                color: p === provider ? 'var(--fg-base)' : 'var(--fg-subtle)',
                borderRadius: 2,
              }}
            >
              {PROVIDER_PRESETS[p].name}
            </button>
          ))}
        </div>

        <p className="mb-4 text-[13px] leading-relaxed text-muted">{preset.note}</p>

        <ol className="mb-4 flex list-decimal flex-col gap-1 pl-5 text-[14px] leading-relaxed text-muted">
          <li>
            打开{' '}
            <a
              href={preset.keyUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[var(--tone-gui)] underline underline-offset-4"
            >
              {preset.name} 的 Key 页面
            </a>
            ，登录后新建一个
          </li>
          <li>复制那串字符，粘贴到下面</li>
        </ol>

        <label htmlFor="api-key" className="mb-2 block text-[14px]">
          API Key
        </label>
        <div className="mb-5 flex gap-2">
          <input
            id="api-key"
            type={revealed ? 'text' : 'password'}
            value={config.apiKey}
            onChange={(e) => setApiKey(provider, e.target.value)}
            placeholder="粘贴你的 API Key"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 border bg-transparent px-3 py-2.5 font-mono text-[14px] outline-none"
            style={{ borderColor: 'var(--line)', borderRadius: 2 }}
          />
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="btn-outline shrink-0 px-3 text-[13px]"
          >
            {revealed ? '隐藏' : '显示'}
          </button>
        </div>
        {fromReport && config.apiKey.trim() && (
          <Link to={back} className="btn-seal mt-2 mb-5 h-12 w-full text-[16px]">
            好了，回去生成解读
          </Link>
        )}

        <ModelPicker
          provider={provider}
          apiKey={config.apiKey}
          baseUrl={config.baseUrl}
          value={config.model}
          onChange={(id) => setModel(provider, id)}
          needsKeyToList={preset.needsKeyToList}
        />

        <button
          type="button"
          onClick={() => setAdvanced((v) => !v)}
          className="mt-4 text-[13px] text-subtle"
        >
          {advanced ? '收起高级设置' : '高级设置（自定义接口地址）'}
        </button>

        {advanced && (
          <div className="mt-3">
            <label className="mb-2 block text-[14px]">接口地址</label>
            <input
              value={config.baseUrl}
              onChange={(e) => setBaseUrl(provider, e.target.value)}
              placeholder={DEFAULT_BASE_URL[provider]}
              autoComplete="off"
              spellCheck={false}
              className="w-full border bg-transparent px-3 py-2.5 font-mono text-[13px] outline-none"
              style={{ borderColor: 'var(--line)', borderRadius: 2 }}
            />
            <p className="mt-2 text-[12px] leading-relaxed text-subtle">
              留空用默认地址。只有在走自建代理或镜像时才需要改；
              填错会导致模型列表和解读都失败。
            </p>
          </div>
        )}

        <div
          className="mt-4 border-l-2 py-2 pl-3"
          style={{ borderColor: 'var(--color-cinnabar-500)' }}
        >
          <p className="text-[13px] leading-relaxed text-muted">
            这是 BYO Key 模式：Key 存在你的浏览器里，请求直接从你的设备发往服务商。
            不要在公用设备上填写。如果你要把这个应用公开部署给别人用，
            请改用代理模式（见 README）。
          </p>
        </div>
      </section>

      {/* ---- 外观 ---- */}
      <section className="mb-10">
        <h2 className="font-title mb-4 text-sm tracking-[0.15em]">外观</h2>
        <div className="flex gap-2">
          {(
            [
              ['dark', '墨色'],
              ['light', '宣纸'],
              ['system', '跟随系统'],
            ] as [ThemeMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setTheme(mode)}
              className="flex-1 border py-2.5 text-[14px] transition-colors"
              style={{
                borderColor: mode === theme ? 'var(--color-gold-400)' : 'var(--line)',
                color: mode === theme ? 'var(--fg-base)' : 'var(--fg-subtle)',
                borderRadius: 2,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* ---- 数据 ---- */}
      <section>
        <h2 className="font-title mb-1 text-sm tracking-[0.15em]">数据</h2>
        <p className="mb-4 text-[13px] leading-relaxed text-subtle">
          历史记录存在本地 IndexedDB，从不上传。照片从来没有被保存过。
        </p>
        <button
          type="button"
          onClick={() => void clearEverything()}
          className="btn-outline h-11 w-full text-[15px]"
          style={{ borderColor: 'var(--color-cinnabar-500)' }}
        >
          清除历史记录与模型缓存
        </button>
        <p role="status" className="mt-3 text-center text-[14px] text-muted">
          {cleared && '已清除'}
          {clearError && '没有清成功，关掉其他相由页面再试一次'}
        </p>
      </section>
    </div>
  )
}
