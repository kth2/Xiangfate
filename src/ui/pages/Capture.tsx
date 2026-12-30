import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { getTypeSpec, isAnalysisType, type ShotSpec } from '@/core/registry'
import {
  bitmapPreview,
  captureVideoBurst,
  loadImageFile,
  MAX_EDGE,
  renderAffineImageData,
  toImageData,
} from '@/core/image'
import { checkPhoto, type PhotoCheck } from '@/core/photoCheck'
import {
  cameraErrorMessage,
  cameraUnavailableReason,
  countVideoInputs,
  mirrorFor,
  openCameraStream,
  otherFacing,
  READY_TIMEOUT_MS,
  shouldOfferFlip,
  waitForVideoReady,
  type Facing,
} from '@/core/camera'
import { formatMb, totalBytes } from '@/mediapipe/loader'
import { findFace, flipUpsideDown } from '@/mediapipe/faceFinder'
import { useLiveHint } from '../useLiveHint'
import { detect, eulerFromMatrix, NoSubjectError, type DetectResult } from '@/mediapipe/detect'
import {
  buildMianxiangEnvelope,
  proposeReview,
  type FaceReview as Review,
} from '@/modules/mianxiang/pipeline'
import { combinePhotos } from '@/modules/mianxiang/combine'
import { isSamePhoto, MAX_PHOTOS } from '@/core/consensus'
import { retakeTips } from '@/core/digest'
import { getRecord, updateRecord } from '@/db/idb'
import type { Mole } from '@/modules/mianxiang/marks'
import { segmentHair } from '@/mediapipe/hair'
import { FaceReview } from '../components/FaceReview'
import { buildTixiangEnvelope } from '@/modules/tixiang/pipeline'
import { buildGuxiangEnvelope } from '@/modules/guxiang/pipeline'
import {
  analyzePalm,
  resolvePalmLines,
  buildShouxiangEnvelope,
  needsCorrection,
  type HandShot,
  type PalmAnalysis,
} from '@/modules/shouxiang/pipeline'
import type { SurveyAnswers } from '@/modules/tixiang/survey'
import type { P2 } from '@/core/geom'
import {
  buildPalmMarks,
  handViewTransform,
  marksToSourceSpace,
  marksToViewSpace,
  type SourceFrame,
} from '@/modules/shouxiang/overlay'
import { MOUNTS } from '@/modules/shouxiang/landmarks'
import type {
  AnalysisEnvelope,
  MountBand,
  MountName,
  PalmLineName,
  ShotKind,
  ShouxiangDerived,
} from '@/core/types'
import { useAnalysis } from '@/store/analysis.store'
import { useSettings } from '@/store/settings.store'
import { CAPTURE_PRIVACY } from '@/copy/disclaimer.zh-CN'
import { FOCUS_HINT, FOCUS_OPTIONS } from '@/copy/focus.zh-CN'
import { HAND_CONNECTIONS, LandmarkOverlay, POSE_CONNECTIONS } from '../components/LandmarkOverlay'
import { PalmLineCorrector } from '../components/PalmLineCorrector'
import { BodySurvey } from '../components/BodySurvey'
import { HandednessPicker } from '../components/HandednessPicker'

type Stage =
  | 'intro'
  | 'pick'
  | 'loading'
  | 'result'
  | 'building'
  | 'survey'
  | 'correct'

/** 每个机位的采集结果，收尾时统一交给对应的 pipeline */
interface Captured {
  kind: ShotKind
  detection: DetectResult
  bitmap: ImageBitmap
  previewUrl: string
  /** 连拍的其余帧（相册上传时为空）。只用来给几何量取中位数，像素活仍只在代表帧上跑 */
  extraDetections?: DetectResult[]
}

/**
 * 连拍帧数。5 帧 × 120ms ≈ 0.6 秒，用户感觉不到，
 * 但足以把关键点抖动和一瞬间的表情平掉。再多则边际收益递减、等待变明显。
 */
const BURST_FRAMES = 5

/**
 * 掌图的长边上限。够看清掌纹，又不至于让 ImageData 常驻几十 MB
 * （手机直出 4000×3000 的原图做成 ImageData 就是 48MB）。
 */
const OVERLAY_MAX_SIDE = 900

/**
 * 扶正取景后的掌图，外加两套坐标之间的换算。
 *
 * 校正界面与报告页共用同一份 —— 各算各的就会出现「两屏画的不是同一张图」，
 * 而且不报错。
 */
function buildPalmView(shot: HandShot, a: PalmAnalysis) {
  const lmPx = shot.detection.landmarks.map((p) => ({
    x: p.x * a.srcWidth,
    y: p.y * a.srcHeight,
  }))
  const view = handViewTransform(lmPx, { width: a.srcWidth, height: a.srcHeight }, OVERLAY_MAX_SIDE)
  const frame: SourceFrame = {
    H: a.H,
    mirrored: a.mirrored,
    srcWidth: a.srcWidth,
    srcHeight: a.srcHeight,
    scale: 1,
  }
  return { view, frame, image: renderAffineImageData(shot.bitmap, view) }
}

/** 找脸时原图保留的长边。再大，旧 iPhone 的画布内存会不够 */
const FACE_EDGE = 3200

/** 合看要的是「换个条件还成立」，连按几下同一个姿势没有用 */
const ADD_TIPS = [
  '换个光线、地方，或另一天拍的',
  '别连着拍同一个姿势，那样等于还是一张',
]

/** 自拍倒计时的可选秒数 */
const TIMERS = [0, 3, 10] as const

/** 全为中和的掌丘档位 —— buildPalmMarks 只收偏离中和的，因此等于「一个丘都不标」 */
const NO_MOUNTS = Object.fromEntries(
  (Object.keys(MOUNTS) as MountName[]).map((k) => [k, 'balanced' as MountBand]),
) as Record<MountName, MountBand>

export function Capture() {
  const { type } = useParams()
  const navigate = useNavigate()
  const spec = isAnalysisType(type ?? '') ? getTypeSpec(type!) : undefined
  /** 给已有的面相记录再加一张照片 */
  const [params] = useSearchParams()
  const addTo = spec?.type === 'mianxiang' ? params.get('add') : null
  const exit = addTo ? `/report/${addTo}` : '/'
  /** 上一张因为什么没看成，这一张就提醒什么 */
  const [wanted, setWanted] = useState<string[]>([])
  useEffect(() => {
    if (!addTo) return
    let alive = true
    void getRecord(addTo).then(
      (rec) => {
        if (!alive || !rec) return
        setWanted(
          retakeTips(rec.envelope)
            .slice(0, 3)
            .map((t) => `${t.action}，就能多看${t.labels.slice(0, 3).join('、')}${t.labels.length > 3 ? '等' : ''}`),
        )
      },
      () => {},
    )
    return () => {
      alive = false
    }
  }, [addTo])

  const start = useAnalysis((s) => s.start)
  const setEnvelope = useAnalysis((s) => s.setEnvelope)
  const setPalmOverlays = useAnalysis((s) => s.setPalmOverlays)
  const subject = useAnalysis((s) => s.subject)
  const setSubject = useAnalysis((s) => s.setSubject)

  const [stage, setStage] = useState<Stage>(spec?.caveat ? 'intro' : 'pick')
  const [shotIndex, setShotIndex] = useState(0)
  const [progress, setProgress] = useState<{ ratio: number | null; phase: string } | null>(null)
  const [result, setResult] = useState<DetectResult | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cameraOn, setCameraOn] = useState(false)
  /** 流接上 ≠ 有画面。videoWidth 要到 loadedmetadata 才非零，在那之前不能让人按快门 */
  const [cameraReady, setCameraReady] = useState(false)
  /**
   * 只是默认值，不是限制 —— 体相多半要别人帮忙拍或架起来，默认后摄；
   * 其余对着自己拍，默认前摄。两者都可以当场翻转。
   */
  const [facing, setFacing] = useState<Facing>(spec?.type === 'tixiang' ? 'environment' : 'user')
  const [canFlip, setCanFlip] = useState(false)
  /** 换了流就 +1，effect 靠它重新接线；不用 facing 当依赖，免得和「同朝向重开」耦合 */
  const [streamKey, setStreamKey] = useState(0)
  const [check, setCheck] = useState<PhotoCheck | null>(null)
  /** 机器标的发际、眼镜、候选痣，等用户核对。只有面相的正面照有 */
  const [review, setReview] = useState<{ value: Review; candidates: Mole[]; w: number; h: number } | null>(null)
  /** 找脸时自动做了什么（摆正、放大、挑人） */
  const [notes, setNotes] = useState<string[]>([])
  /** 必拍的一张认不出来时，允许跳过它 —— 不能让人卡死在这里 */
  const [canSkip, setCanSkip] = useState(false)
  /** 体照得架好手机再退回去站好，没有倒计时一个人根本拍不了 */
  const [timer, setTimer] = useState<number>(spec?.type === 'tixiang' ? 10 : 0)
  const [countdown, setCountdown] = useState<number | null>(null)
  const focus = useSettings((s) => s.defaultFocusTopics)
  const setFocus = useSettings((s) => s.setDefaultFocusTopics)
  const [palm, setPalm] = useState<PalmAnalysis | null>(null)
  const [palmView, setPalmView] = useState<ReturnType<typeof buildPalmView> | null>(null)
  const [palmMissing, setPalmMissing] = useState<PalmLineName[]>([])

  const capturedRef = useRef<Captured[]>([])
  const palmAnalysesRef = useRef<PalmAnalysis[]>([])
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const currentShot: ShotSpec | undefined = spec?.shots[shotIndex]
  const hint = useLiveHint(videoRef, cameraReady && currentShot?.kind === 'front')

  useEffect(() => {
    if (spec) {
      start(spec.type)
      setSubject({ focusTopics: focus })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec?.type])

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCameraOn(false)
    setCameraReady(false)
    setCountdown(null)
  }, [])

  // 离开页面时释放所有位图 —— 它们绝不进入任何持久化
  useEffect(
    () => () => {
      stopCamera()
      for (const c of capturedRef.current) {
        try {
          c.bitmap.close()
        } catch {
          /* 已释放 */
        }
        URL.revokeObjectURL(c.previewUrl)
      }
      capturedRef.current = []
    },
    [stopCamera],
  )

  const pose = useMemo(
    () => (result?.transformMatrix ? eulerFromMatrix(result.transformMatrix) : null),
    [result],
  )

  /*
   * 把相机流接到 <video> 上 —— 必须在 effect 里做。
   *
   * 原先是在 openCamera 里 setCameraOn(true) 之后用 queueMicrotask 接的，
   * 而 React 的渲染排在宏任务，微任务一定跑在提交之前：videoRef.current 恒为 null，
   * srcObject 从来没被赋值。表现就是相机灯亮着、画面全黑，
   * 一按快门 videoWidth 还是 0，报「相机还没准备好」。effect 在提交之后跑，没有这个窗口。
   *
   * 接上之后还要等 loadedmetadata —— 在那之前 videoWidth 同样是 0，
   * 快门按钮因此要等到 cameraReady 才放开。
   */
  useEffect(() => {
    const v = videoRef.current
    const stream = streamRef.current
    if (!cameraOn || !v || !stream) return

    v.srcObject = stream
    const ac = new AbortController()
    // 自动播放被拦也不直接报错：下面的等待会超时兜底，措辞比 play() 的原始异常好懂
    void v.play().catch(() => {})

    waitForVideoReady(v, READY_TIMEOUT_MS, ac.signal).then(
      (ok) => {
        if (ok) setCameraReady(true)
      },
      (err: unknown) => {
        setError(cameraErrorMessage(err))
        stopCamera()
      },
    )

    return () => {
      ac.abort()
      v.srcObject = null
    }
  }, [cameraOn, streamKey, stopCamera])

  // 倒计时走完自动按快门。onShutter 每次渲染都是新的，用 ref 取最新那个
  const shutterRef = useRef<() => void>(() => {})
  useEffect(() => {
    if (countdown === null) return
    if (countdown === 0) {
      setCountdown(null)
      shutterRef.current()
      return
    }
    const t = setTimeout(() => setCountdown(countdown - 1), 1000)
    return () => clearTimeout(t)
  }, [countdown])

  if (!spec) {
    return (
      <div className="page px-6 pt-16">
        <p className="text-muted">没有这种相术类型。</p>
        <Link to="/" className="btn-outline mt-6 h-11 w-full">
          回首页
        </Link>
      </div>
    )
  }

  async function openCamera() {
    setError(null)
    const blocked = cameraUnavailableReason()
    if (blocked) {
      setError(blocked)
      return
    }
    try {
      // 先拿到流，再让 <video> 挂出来；接流交给上面那个 effect，
      // 因为只有 effect 能保证 DOM 已经提交完毕。
      streamRef.current = await openCameraStream(facing)
      setStreamKey((k) => k + 1)
      setCameraOn(true)
      // 摄像头数量要在拿到权限之后才问得准，未授权时部分浏览器只报一路
      void countVideoInputs().then((n) => setCanFlip(shouldOfferFlip(n)))
    } catch (err) {
      setError(cameraErrorMessage(err))
    }
  }

  /**
   * 前后摄切换。
   *
   * 必须先停掉旧流再开新流 —— 多数手机不允许同时占用两路摄像头，
   * 边开边关会直接 NotReadableError。代价是中间有个空窗，
   * 所以新朝向开不起来时要退回原朝向，不能把用户丢在没有相机的状态里。
   */
  async function flipCamera() {
    const next = otherFacing(facing)
    setError(null)
    setCameraReady(false)
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null

    for (const target of [next, facing]) {
      try {
        streamRef.current = await openCameraStream(target)
        setFacing(target)
        setStreamKey((k) => k + 1)
        if (target !== next) setError('这台设备切不到另一个摄像头，已切回原来那个')
        return
      } catch {
        /* 退回原朝向再试一次 */
      }
    }
    setError('摄像头切换失败，重新打开相机试试，或者从相册选一张')
    stopCamera()
  }

  async function runDetection(
    bitmap: ImageBitmap,
    previewUrl: string,
    extraBitmaps: ImageBitmap[] = [],
  ) {
    const shot = currentShot!
    setPreview(previewUrl)
    setStage('loading')
    setProgress({ ratio: 0, phase: 'wasm' })
    setError(null)

    const frames = [bitmap, ...extraBitmaps]
    const onProgress = (p: { ratio: number | null; phase: string }) =>
      setProgress({ ratio: p.ratio, phase: p.phase })

    try {
      let res: DetectResult
      let used = bitmap
      let shown = previewUrl
      let extraDetections: DetectResult[] = []
      let cutOff = false

      if (shot.detector === 'face') {
        const found = await findFace(frames, onProgress)
        res = found.result
        used = found.bitmap
        extraDetections = found.extras
        cutOff = found.cutOff
        setNotes(found.notes)
        // 摆正、裁切、换代表帧之后，用户看到的必须是真正拿去测的那张
        if (used !== bitmap) {
          shown = await bitmapPreview(used)
          URL.revokeObjectURL(previewUrl)
          setPreview(shown)
        }
        for (const b of frames) if (b !== used) b.close()
      } else {
        res = await detect(shot.detector, bitmap, onProgress)
        setNotes([])
        // 连拍的其余帧：只取关键点，取完立刻释放位图
        for (const b of extraBitmaps) {
          try {
            extraDetections.push(await detect(shot.detector, b))
          } catch {
            // 某一帧没检出就丢掉这帧，不影响主帧
          } finally {
            b.close()
          }
        }
      }

      // 同一机位重拍时先释放旧的
      const prev = capturedRef.current.find((c) => c.kind === shot.kind)
      if (prev && prev.bitmap !== used) {
        prev.bitmap.close()
        URL.revokeObjectURL(prev.previewUrl)
      }

      capturedRef.current = [
        ...capturedRef.current.filter((c) => c.kind !== shot.kind),
        { kind: shot.kind, detection: res, bitmap: used, previewUrl: shown, extraDetections },
      ]
      setCanSkip(false)
      const img = toImageData(used)
      if (spec!.type === 'mianxiang') {
        const p = proposeReview(img, res.landmarks, await segmentHair(used))
        setReview({ value: p.review, candidates: p.candidates, w: used.width, h: used.height })
      }
      setResult(res)
      setCheck(
        checkPhoto({
          kind: shot.kind,
          img,
          landmarks: res.landmarks,
          pose: res.transformMatrix ? eulerFromMatrix(res.transformMatrix) : null,
          blendshapes: res.blendshapes,
          cutOff,
        }),
      )
      setStage('result')
    } catch (e) {
      for (const b of frames) b.close()
      URL.revokeObjectURL(previewUrl)
      setPreview(null)
      setStage('pick')
      if (e instanceof NoSubjectError && shot.kind === 'profile') {
        setCanSkip(true)
        setError('侧脸没认出来。别转到全侧，转到还能看见另一边眉毛的角度就好；也可以先跳过这张')
        return
      }
      setError(e instanceof Error ? e.message : '出了点问题，再试一次')
    } finally {
      setProgress(null)
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      // 找脸要用更大的图：远处的脸在 1920 里可能只剩几十像素。找到后会裁好再往下传
      const img = await loadImageFile(file, currentShot!.detector === 'face' ? FACE_EDGE : MAX_EDGE)
      await runDetection(img.bitmap, img.previewUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片读不出来')
    }
  }

  async function onShutter() {
    if (!videoRef.current || !cameraReady) return
    try {
      // 连拍：同机位同角度取几帧，几何量取中位数，抖动本身用来折算置信度。
      // 详见 core/frames.ts。相册上传没有这个条件，走单帧路径。
      const burst = await captureVideoBurst(videoRef.current, BURST_FRAMES)
      stopCamera()
      const [main, ...rest] = burst.bitmaps
      await runDetection(main, burst.previewUrl, rest)
    } catch (err) {
      setError(err instanceof Error ? err.message : '拍摄失败')
    }
  }

  shutterRef.current = () => void onShutter()

  /** 颠倒的照片模型自己分不出来，让用户点一下 */
  async function onFlip() {
    const cap = capturedRef.current.find((c) => c.kind === currentShot!.kind)
    if (!cap) return
    const turned = await flipUpsideDown(cap.bitmap)
    await runDetection(turned, await bitmapPreview(turned))
  }

  function toggleFocus(value: string) {
    const next = focus.includes(value) ? focus.filter((v) => v !== value) : [...focus, value]
    setFocus(next)
    setSubject({ focusTopics: next })
  }

  function nextShot() {
    const next = shotIndex + 1
    if (next < spec!.shots.length) {
      setResult(null)
      setPreview(null)
      setShotIndex(next)
      setStage('pick')
      return
    }
    void finish()
  }

  /* ---------------- 收尾：分派到对应的 pipeline ---------------- */

  async function finish(survey?: SurveyAnswers | null) {
    const caps = capturedRef.current
    setStage('building')
    setError(null)

    try {
      let env: AnalysisEnvelope

      switch (spec!.type) {
        case 'mianxiang': {
          const front = caps.find((c) => c.kind === 'front')
          if (!front) throw new Error('缺少正面照')
          env = buildMianxiangEnvelope({
            detection: front.detection,
            bitmap: front.bitmap,
            subject,
            extraDetections: front.extraDetections,
            review: review?.value,
          })
          if (addTo) {
            const rec = await getRecord(addTo)
            if (!rec) throw new Error('原来那份记录找不到了，可能已经删掉')
            const before = rec.photos ?? [rec.envelope]
            const added = env
            if (before.some((p) => isSamePhoto(p, added))) {
              throw new Error('这张之前已经加过了，点「重拍」换一张')
            }
            const photos = [...before, env].slice(-MAX_PHOTOS)
            env = combinePhotos(photos)
            // 原来的解读是照旧结论写的，一并作废
            await updateRecord(addTo, { envelope: env, photos, report: '' })
          }
          break
        }

        case 'tixiang': {
          const body = caps[0]
          if (!body) throw new Error('缺少体照')
          // 先问自评，再出报告
          if (survey === undefined) {
            setStage('survey')
            return
          }
          env = buildTixiangEnvelope({
            detection: body.detection,
            bitmap: body.bitmap,
            subject,
            survey,
            shotKind: body.kind,
          })
          break
        }

        case 'guxiang': {
          const front = caps.find((c) => c.kind === 'front')
          const profile = caps.find((c) => c.kind === 'profile')
          const bodyShot = caps.find((c) => c.kind === 'half_body')
          if (!front) throw new Error('缺少正面照')
          env = buildGuxiangEnvelope({
            front: { detection: front.detection, bitmap: front.bitmap },
            profile: profile ? { detection: profile.detection, bitmap: profile.bitmap } : null,
            body: bodyShot ? { detection: bodyShot.detection, bitmap: bodyShot.bitmap } : null,
            subject,
          })
          break
        }

        case 'shouxiang': {
          const handShots: HandShot[] = caps.map((c) => ({
            detection: c.detection,
            bitmap: c.bitmap,
            side: c.kind === 'left_palm' ? 'left' : 'right',
          }))
          if (!handShots.length) throw new Error('缺少手掌照')

          // 掌纹提取跑 Worker，可能要几百毫秒
          if (!palmAnalysesRef.current.length) {
            setProgress({ ratio: null, phase: 'palm' })
            palmAnalysesRef.current = await Promise.all(handShots.map(analyzePalm))
            setProgress(null)
          }

          // 主线没测全就请用户校正 —— 宁可让用户参与，也不凭空生成掌纹判断
          const primary = palmAnalysesRef.current[0]
          const missing = needsCorrection(primary)
          if (missing.length && !palm) {
            setPalm(primary)
            setPalmView(buildPalmView(handShots[0], primary))
            setPalmMissing(missing)
            setStage('correct')
            return
          }

          env = buildShouxiangEnvelope(
            {
              shots: handShots,
              subject,
              // 用户答的惯用手；没答就是 null，规则层据此不做先天后天分派
              dominantHand: subject.dominantHand ?? null,
              corrections: correctionsRef.current,
            },
            palmAnalysesRef.current,
          )

          /**
           * 报告页的掌图标注。两处讲究：
           *
           * 1. 走 resolvePalmLines 而不是直接用 primary.lines ——
           *    用户校正过的线必须是图上画的那条，否则图与文会对不上。
           * 2. 画在**原照片**上，描线用 H⁻¹ 映回去，而不是展示标准掌图。
           *    标准掌图是那个坏掉的单应变换的产物：任何手形下都有关节点被甩出
           *    画布，于是用户看到一张歪斜、带背景楔形、手掌没框住的图。
           *    逆变换是严格的，所以描线会精确落回它当初被找到的像素上。
           *
           * 只放进内存 store，不落库：照片本来就不保存。
           */
          /**
           * 每只手一张标注图。断语只出自惯用手那只，但两只都拍了就两只都给看 ——
           * 拍了不给看，第二张照片就白拍了。
           */
          const dom = subject.dominantHand ?? null
          setPalmOverlays(
            handShots.map((shot, i) => {
              const a = palmAnalysesRef.current[i]
              // 惯用手那只如果正是校正界面用过的，直接复用它的取景图，别重算
              const built =
                a === primary && palmView ? palmView : buildPalmView(shot, a)
              return {
                side: a.side,
                role: dom === null ? null : a.side === dom ? ('后天' as const) : ('先天' as const),
                image: built.image,
                marks: marksToViewSpace(
                  marksToSourceSpace(
                    buildPalmMarks(
                      resolvePalmLines(a, a === primary ? correctionsRef.current : undefined),
                      /**
                       * 掌丘只在惯用手那只落标号。
                       * 掌丘的饱满度只算了惯用手一只（computeMounts 只跑了它），
                       * 把那份档位画到另一只手上，等于用这只手的读数去标那只手 ——
                       * 宁可不标。另一只手只描线。
                       */
                      a === primary ? (env.derived as ShouxiangDerived).mountProfile : NO_MOUNTS,
                    ),
                    built.frame,
                  ),
                  built.view,
                ),
              }
            }),
          )

          break
        }
      }

      setEnvelope(env)
      releaseAll()
      void navigate(addTo ? exit : '/report', { replace: Boolean(addTo) })
    } catch (e) {
      setStage('result')
      setProgress(null)
      setError(e instanceof Error ? e.message : '特征计算失败，换一张照片试试')
    }
  }

  const correctionsRef = useRef<Partial<Record<PalmLineName, P2[]>>>({})

  function releaseAll() {
    for (const c of capturedRef.current) {
      try {
        c.bitmap.close()
      } catch {
        /* 已释放 */
      }
      URL.revokeObjectURL(c.previewUrl)
    }
    capturedRef.current = []
  }

  function retake() {
    setResult(null)
    setPreview(null)
    setStage('pick')
  }

  const connections =
    currentShot?.detector === 'hand'
      ? HAND_CONNECTIONS
      : currentShot?.detector === 'pose'
        ? POSE_CONNECTIONS
        : undefined

  /* ---------------- 说明页 ---------------- */
  if (stage === 'intro' && spec.caveat) {
    return (
      <div className="page flex flex-col px-6 pt-8 pb-10">
        <Header name={spec.name} onBack={() => navigate('/')} />
        <div className="rule-gold my-6" />
        <h2 className="font-title mb-5 text-lg leading-relaxed">开始之前，先说清楚</h2>
        <p className="mb-6 text-sm leading-loose text-muted">{spec.caveat}</p>

        <div className="card p-4">
          <p className="mb-3 text-[14px]">
            需要 {spec.shots.filter((s) => s.required).length} 张照片
          </p>
          <ul className="flex flex-col gap-2">
            {spec.shots.map((s) => (
              <li key={s.kind} className="flex items-center gap-2 text-[14px] text-muted">
                <span aria-hidden className="h-1 w-1 rounded-full" style={{ background: spec.accent }} />
                {s.title}
                {!s.required && <span className="text-subtle">（可选）</span>}
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={() => setStage('pick')}
          className="btn-seal mt-auto h-12 w-full text-[16px]"
        >
          明白了，开始拍
        </button>
      </div>
    )
  }

  /* ---------------- 体相自评 ---------------- */
  if (stage === 'survey') {
    return (
      <div className="page px-6 pt-8 pb-10">
        <Header name={spec.name} onBack={() => setStage('result')} backLabel="返回" />
        <div className="rule-gold my-6" />
        <BodySurvey accent={spec.accent} onDone={(a) => void finish(a)} />
      </div>
    )
  }

  /* ---------------- 掌纹校正 ---------------- */
  if (stage === 'correct' && palm && palmView) {
    return (
      <div className="page px-6 pt-8 pb-10">
        <Header name={spec.name} onBack={() => setStage('result')} backLabel="返回" />
        <div className="rule-gold my-6" />
        <PalmLineCorrector
          analysis={palm}
          image={palmView.image}
          view={palmView.view}
          frame={palmView.frame}
          missing={palmMissing}
          accent={spec.accent}
          onDone={(c) => {
            correctionsRef.current = c
            setPalm(null)
            // 取景图是一张手掌照，用完就放 —— 报告页那份由 store 单独持有
            setPalmView(null)
            void finish()
          }}
        />
      </div>
    )
  }

  /* ---------------- 结果页 ---------------- */
  if (stage === 'result' && result && preview) {
    const points = result.landmarks.map((p) => ({ x: p.x, y: p.y }))
    const isLast = shotIndex + 1 >= spec.shots.length
    return (
      <div className="page flex flex-col px-6 pt-8 pb-10">
        <Header name={spec.name} onBack={retake} backLabel="重拍" />
        <div className="rule-gold my-6" />

        {review ? (
          <FaceReview
            src={preview}
            width={review.w}
            height={review.h}
            landmarks={result.landmarks}
            review={review.value}
            candidates={review.candidates}
            onChange={(value) => setReview({ ...review, value })}
          />
        ) : (
          <div className="card relative mb-5 overflow-hidden">
            <img src={preview} alt="" className="block w-full" />
            <LandmarkOverlay points={points} detector={currentShot!.detector} connections={connections} />
          </div>
        )}

        {check && (
          <div
            className="card mb-4 p-4"
            style={{ borderColor: check.level === 'good' ? 'var(--line)' : 'var(--line-strong)' }}
          >
            <p
              className="text-[16px]"
              style={{ color: check.level === 'poor' ? 'var(--tone-ji)' : 'var(--fg-base)' }}
            >
              {check.title}
            </p>
            {check.issues.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1.5 text-[14px] leading-relaxed text-muted">
                {check.issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {(notes.length > 0 || currentShot!.detector === 'face') && (
          <div className="mb-4 text-[14px] leading-relaxed text-muted">
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
            {currentShot!.detector === 'face' && (
              <button
                type="button"
                onClick={() => void onFlip()}
                className="min-h-11 text-muted underline underline-offset-4"
              >
                照片上下颠倒了？点这里转过来
              </button>
            )}
          </div>
        )}

        <details className="mb-5">
          <summary className="cursor-pointer py-1 text-[13px] text-subtle">
            识别细节（{result.landmarks.length} 个关键点）
          </summary>
          <dl className="flex flex-col gap-1.5 text-[13px] text-subtle">
            {pose && (
              <Row k="头部姿态" v={`偏转 ${pose.yaw}° · 俯仰 ${pose.pitch}° · 侧倾 ${pose.roll}°`} />
            )}
            {result.handedness && (
              <Row
                k="手别"
                v={`${result.handedness.label === 'Left' ? '左手' : '右手'}（${Math.round(result.handedness.score * 100)}%）`}
              />
            )}
            {result.worldLandmarks && <Row k="世界坐标" v="已获取（米制，与拍摄距离无关）" />}
            <Row k="检测置信度" v={`${Math.round(result.detectorScore * 100)}%`} />
          </dl>
        </details>

        {error && (
          <p
            className="mb-5 border-l-2 py-2 pl-3 text-[14px] leading-relaxed"
            style={{ borderColor: 'var(--color-cinnabar-500)' }}
          >
            {error}
          </p>
        )}

        <div className="mt-auto flex gap-3">
          {/* 建议重拍时，把「重拍」放成主按钮；仍然可以照用，不拦人 */}
          <button
            type="button"
            onClick={retake}
            className={`h-12 text-[16px] ${check?.level === 'poor' ? 'btn-seal flex-[2]' : 'btn-outline flex-1'}`}
          >
            重拍
          </button>
          <button
            type="button"
            onClick={nextShot}
            className={`h-12 text-[16px] ${check?.level === 'poor' ? 'btn-outline flex-1' : 'btn-seal flex-[2]'}`}
          >
            {check?.level === 'poor' ? '仍然用它' : isLast ? '看结果' : '下一张'}
          </button>
        </div>

        {!isLast && !spec.shots[shotIndex + 1].required && (
          <button
            type="button"
            onClick={() => void finish()}
            className="mt-3 py-2 text-center text-[14px] text-subtle"
          >
            跳过剩下的，直接出报告
          </button>
        )}
      </div>
    )
  }

  /* ---------------- 加载 / 计算中 ---------------- */
  if (stage === 'loading' || stage === 'building') {
    const phaseLabel =
      progress?.phase === 'palm'
        ? '正在提取掌纹'
        : stage === 'building'
          ? '正在计算特征'
          : progress?.phase === 'wasm'
            ? '正在准备检测引擎'
            : progress?.phase === 'model'
              ? '正在下载模型'
              : progress?.phase === 'init'
                ? '正在初始化'
                : progress?.phase === 'search'
                  ? '正在放大找脸'
                  : '正在识别关键点'
    const pct = progress?.ratio != null ? Math.round(progress.ratio * 100) : null

    return (
      <div className="page flex flex-col items-center justify-center gap-6 px-10">
        <div className="h-px w-full max-w-xs overflow-hidden bg-[var(--line)]">
          <div
            className="h-full transition-[width] duration-200"
            style={{ width: pct != null ? `${pct}%` : '35%', background: spec.accent }}
          />
        </div>
        <p className="font-title text-sm tracking-[0.25em]">{phaseLabel}</p>
        <p className="text-center text-[13px] leading-relaxed text-subtle">
          {progress?.phase === 'model'
            ? `模型约 ${formatMb(totalBytes([currentShot!.detector]))}，只需下载一次`
            : progress?.phase === 'palm'
              ? '掌纹提取在后台线程进行，稍等几秒'
              : '全部在你的设备上完成'}
        </p>
      </div>
    )
  }

  /* ---------------- 拍摄 / 上传 ---------------- */
  return (
    <div className="page flex flex-col px-6 pt-8 pb-10">
      <Header
        name={spec.name}
        onBack={() => (cameraOn ? stopCamera() : navigate(exit))}
        step={spec.shots.length > 1 ? `${shotIndex + 1}/${spec.shots.length}` : undefined}
      />
      <div className="rule-gold my-6" />

      {!cameraOn && (
      <>
      <h2 className="font-title mb-4 text-lg tracking-[0.1em]">{addTo ? '再来一张同一个人的' : currentShot!.title}</h2>

      {/* 惯用手：只有手相要问，且在第一张之前问 —— 它决定哪只手论后天 */}
      {type === 'shouxiang' && shotIndex === 0 && (
        <div className="mb-6">
          <HandednessPicker
            value={subject.dominantHand}
            accent={spec.accent}
            onChange={(v) => setSubject({ dominantHand: v })}
          />
        </div>
      )}

      <ul className="mb-6 flex flex-col gap-2.5">
        {(addTo ? [...wanted, ...ADD_TIPS] : currentShot!.tips).map((t) => (
          <li key={t} className="flex gap-2.5 text-[14px] leading-relaxed text-muted">
            <span
              aria-hidden
              className="mt-[0.5rem] h-1 w-1 shrink-0 rounded-full"
              style={{ background: spec.accent }}
            />
            {t}
          </li>
        ))}
      </ul>

      {shotIndex === 0 && !addTo && (
        <fieldset className="mb-6">
          <legend className="text-[15px]">最想看什么？</legend>
          <p className="mt-1 mb-3 text-[13px] leading-relaxed text-subtle">{FOCUS_HINT}</p>
          <div className="flex flex-wrap gap-2">
            {FOCUS_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={focus.includes(o.value)}
                onClick={() => toggleFocus(o.value)}
                className="chip"
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      </>
      )}

      {cameraOn && (
        <div className="card relative mb-4 overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className="block w-full"
            /* 镜像只作用于取景。drawImage 不受 CSS 变换影响，拍下来的仍是未镜像的原图 */
            style={{ transform: mirrorFor(facing) }}
          />
          {currentShot!.kind === 'front' && (
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-1/2 h-[78%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-2 transition-colors"
              style={{
                aspectRatio: '3 / 4',
                borderStyle: hint?.ok ? 'solid' : 'dashed',
                borderColor: hint?.ok ? '#7ecb8f' : 'rgb(255 255 255 / 0.7)',
              }}
            />
          )}
          {countdown !== null && (
            <span
              role="timer"
              className="font-title pointer-events-none absolute inset-0 flex items-center justify-center text-[96px] text-white"
              style={{ textShadow: '0 2px 16px rgb(0 0 0 / 0.7)' }}
            >
              {countdown}
            </span>
          )}
          {canFlip && countdown === null && (
            <button
              type="button"
              onClick={() => void flipCamera()}
              aria-label={facing === 'user' ? '切换到后置摄像头' : '切换到前置摄像头'}
              className="absolute top-3 right-3 flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] backdrop-blur-sm"
              style={{ background: 'rgba(0,0,0,0.45)', color: '#fff' }}
            >
              <span aria-hidden>⇄</span>
              {facing === 'user' ? '前置' : '后置'}
            </button>
          )}
        </div>
      )}

      {cameraOn && (
        <div className="mb-4">
          <p role="status" className="mb-3 text-center text-[16px] leading-relaxed">
            {currentShot!.kind === 'front'
              ? (hint?.text ?? '把脸放进虚线里，额头和下巴都露出来')
              : currentShot!.tips[0]}
          </p>
          <div role="radiogroup" aria-label="倒计时" className="flex justify-center gap-2">
            {TIMERS.map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={timer === t}
                disabled={countdown !== null}
                onClick={() => setTimer(t)}
                className="chip disabled:opacity-40"
              >
                {t === 0 ? '不倒计时' : `${t} 秒`}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="mb-5 border-l-2 py-2 pl-3 text-[14px] leading-relaxed"
          style={{ borderColor: 'var(--tone-ji)' }}
        >
          {error}
        </p>
      )}

      {!cameraOn && (
        <p className="mb-6 text-[13px] leading-relaxed text-subtle">{CAPTURE_PRIVACY}</p>
      )}

      <div className="mt-auto flex flex-col gap-3">
        {cameraOn ? (
          <button
            type="button"
            disabled={!cameraReady}
            onClick={() => {
              if (countdown !== null) setCountdown(null)
              else if (timer > 0) setCountdown(timer)
              else void onShutter()
            }}
            className="btn-seal h-14 w-full text-[17px] disabled:opacity-50"
          >
            {!cameraReady ? '相机启动中…' : countdown !== null ? '取消倒计时' : '拍摄'}
          </button>
        ) : (
          <button type="button" onClick={() => void openCamera()} className="btn-seal h-12 w-full text-[16px]">
            打开相机
          </button>
        )}

        {!cameraOn && (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="btn-outline h-12 w-full text-[16px]"
        >
          从相册选择
        </button>
        )}

        {(!currentShot!.required || canSkip) && (
          <button
            type="button"
            onClick={() => void finish()}
            className="py-2 text-[14px] text-subtle"
          >
            跳过这张
          </button>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void onFile(e)}
        />
      </div>

      {capturedRef.current.length > 0 && (
        <p className="mt-4 text-center text-[13px] text-subtle">
          已采集 {capturedRef.current.length} 张
        </p>
      )}
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt>{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  )
}

function Header({
  name,
  onBack,
  backLabel = '返回',
  step,
}: {
  name: string
  onBack: () => void
  backLabel?: string
  step?: string
}) {
  return (
    <div className="flex items-center justify-between">
      <button type="button" onClick={onBack} className="nav-link font-title text-[15px] text-muted">
        ← {backLabel}
      </button>
      <h1 className="font-title text-base tracking-[0.25em]">{name}</h1>
      <span className="w-12 text-right text-[13px] text-subtle">{step ?? ''}</span>
    </div>
  )
}
