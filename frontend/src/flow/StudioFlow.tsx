import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, AudioLines, ChevronDown, Feather, Music2, SlidersHorizontal, X } from 'lucide-react'
import { MySessions, Poster, QuickPoems } from '../Home'
import { poetryScenes } from '../data/poetryScenes'
import type { Example } from '../model'
import { ErrorLine } from '../ui'
import { TextBubble } from './Chat'
import { PlanCard } from './Confirm'
import { GeneratingPair } from './Generating'
import { ResultCard } from './Listening'
import { activeJob, cached, remember, statusNames } from './model'
import type { ModelHealthStatus, StudioMode } from './model'
import { inferenceJobId, lastMessage, useStudioSession } from './useStudioSession'

export interface StudioLocation { mode: StudioMode; title: string; jobId: string | null }
export interface StudioFlowHandle {
  finishEditing: () => Promise<void>
  generationOnLeave: () => Promise<string | null>
  cancel: (id: string) => Promise<boolean>
}

export function StudioFlow({ ref, initialId, initialJob, prefill, poems, health, mode, visible, onSession, settings }: {
  ref: Ref<StudioFlowHandle>
  initialId: string | null; initialJob?: string; prefill?: string; poems: Example[]; health: ModelHealthStatus | null
  mode: StudioMode; visible: boolean; onSession: (location: StudioLocation | null) => void; settings: () => void
}) {
  const flow = useStudioSession(initialId, initialJob), r = flow.session
  useImperativeHandle(ref, () => ({ finishEditing: flow.finishEditing, generationOnLeave: flow.generationOnLeave, cancel: flow.cancel }))
  const modeHere = r?.mode ?? mode
  const ready = !!health && (modeHere === 'demo' || (r ? health.llm1.ready : health.ready))
  const canMake = !!health && (modeHere === 'demo' || health.llm2.ready)
  const active = !!r, pending = !!flow.busy || !!r?.reply_pending
  const tail = r && lastMessage(r), running = tail?.type === 'generating_pair' && activeJob(tail.take.state)
  const awaitingReply = tail?.type === 'text' && tail.role === 'user'
  const input = useRef<HTMLTextAreaElement>(null), composer = useRef<HTMLFormElement>(null)
  const origin = useRef<DOMRect | null>(null), transitioning = useRef(false)
  const [text, setText] = useState(() => prefill || cached<string>('input/' + (initialId || 'poster')) || '')
  const visibleRef = useRef(visible)
  const lastScroll = useRef(0)
  visibleRef.current = visible
  useLayoutEffect(() => {
    if (!visible) return
    window.scrollTo({ top: lastScroll.current, behavior: 'instant' })
    const rememberScroll = () => { if (visibleRef.current) lastScroll.current = window.scrollY }
    window.addEventListener('scroll', rememberScroll, { passive: true })
    return () => window.removeEventListener('scroll', rememberScroll)
  }, [visible])
  const sessionMode = r?.mode, title = r?.title ?? '', jobId = inferenceJobId(r)
  useLayoutEffect(() => {
    onSession(sessionMode ? { mode: sessionMode, title, jobId } : null)
  }, [sessionMode, title, jobId, onSession])
  useEffect(() => {
    if (!visible) document.querySelectorAll<HTMLAudioElement>('.conversation-stream audio').forEach(audio => audio.pause())
  }, [visible])
  function focusMessage(id: string, smooth = true) {
    const el = document.getElementById('entry-' + id)
    if (el && visibleRef.current) el.scrollIntoView({ block: 'start', behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' })
  }
  useLayoutEffect(() => {
    if (!active || !origin.current || !composer.current) return
    if (!document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const after = composer.current.getBoundingClientRect(), before = origin.current
      composer.current.animate([{ transform: 'translateY(' + (before.top - after.top) + 'px)' }, { transform: 'translateY(0)' }],
        { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' })
    }
    origin.current = null
  }, [active])
  useEffect(() => {
    if (!flow.jump || !visibleRef.current) return
    const frame = requestAnimationFrame(() => focusMessage(flow.jump!.id))
    return () => cancelAnimationFrame(frame)
  }, [flow.jump])
  useEffect(() => {
    if (!visible || !r) return
    if (transitioning.current) { transitioning.current = false; return }
    setText(cached<string>('input/' + r.id) || '')
  }, [r?.id, visible, flow.busy])
  function change(value: string) {
    setText(value); remember('input/' + (r?.id || 'poster'), value || null)
  }
  function fill(value: string) {
    change(value)
    input.current?.focus({ preventScroll: true })
  }
  function submit() {
    if (!ready || running || pending) return
    if (!text.trim()) { input.current?.focus(); return }
    if (!active) { origin.current = composer.current?.getBoundingClientRect() ?? null; transitioning.current = true }
    const draftKey = 'input/' + (r?.id || 'poster')
    const scene = !active && poetryScenes.find(s => text.trim() === '《' + s.title + '》' || text.trim() === s.title)
    const manuscript = scene && !poems.some(p => p.title === scene.title) ? '《' + scene.title + '》\n' + scene.fullText : text
    void flow.send(manuscript, modeHere, () => {
      setText(value => value === text ? '' : value)
      if (cached<string>(draftKey) === text) remember(draftKey, null)
    })
  }
  const gateText = !ready ? '模型启动中...' : modeHere === 'demo' ? '演示模式已就绪' : '文学与音乐模型均已就绪'
  if (!r && initialId && flow.busy === '恢复对话') return <p className="studio-restoring" role="status">正在恢复创作…</p>
  return <div className={'continuous-studio ' + (active ? 'in-session' : 'at-home')}>
    {!active && visible && <Poster fill={fill} disabled={pending}/>}
    {r && <section className="conversation-stream" aria-label="连续创作对话">
      <header className="conversation-heading"><span className="conversation-mark"><AudioLines size={21}/></span>
        <div><h1>{r.title}</h1><p>{r.author && r.author + ' · '}{modeHere === 'demo' ? '演示对话' : '与音乐制作人对话'}</p></div>
        <span className={'phase-tag ' + r.status}><i/>{statusNames[r.status]}</span></header>
      <div role="log" aria-label="创作消息" aria-live="off" className="message-stream">
        {r.messages.map(m => <div className="stream-entry" key={m.id} id={'entry-' + m.id} data-kind={m.type}>
          {m.type === 'text' ? <TextBubble message={m}/> :
            m.type === 'plan_card' ? <PlanCard message={m} data={flow.edit?.card === m.id ? flow.edit.data : { params: m.params, prompt: m.prompt }}
              busy={pending} canMake={canMake} onChange={flow.changePlan} onMake={() => void flow.make()} onAdjust={() => void flow.adjust()}/> :
            m.type === 'generating_pair' ? <GeneratingPair message={m} poems={poems} busy={pending || !!running && !activeJob(m.take.state)}
              cancel={() => void flow.cancel(m.take.id)} edit={() => void flow.preview(m.take.id)}/> :
            <ResultCard message={m} sessionId={r.id} busy={pending || !!running} remake={() => void flow.make(m.take.id)}
              edit={() => void flow.preview(m.take.id)} save={() => void flow.save(m.take.id)}/>}
        </div>)}
        {flow.echo && <div id="entry-outgoing" className="stream-entry"><TextBubble message={{ id: 'outgoing', type: 'text', role: 'user', content: flow.echo }}/></div>}
        {pending && <p className="thinking" role="status"><i/>{flow.busy || '制作人正在读诗'}…</p>}
      </div>
    </section>}
    <div className="composer-region">
      {active && flow.completed && <div className="completion-toast" role="status"><button onClick={() => {
        focusMessage(flow.completed); flow.dismiss()
      }}><Music2 size={15}/>乐曲已成，下滑试听 <ArrowDown size={15}/></button>
        <button aria-label="收起试听提示" onClick={flow.dismiss}><X size={14}/></button></div>}
      <div className="composer-inner">
        {active && !pending && !running && !awaitingReply && (r.status === 'discussing' || r.status === 'completed') &&
          <button className="preview-link" onClick={() => void flow.preview()}><SlidersHorizontal size={14}/>直接预览方案</button>}
        {active && awaitingReply && !pending && <button className="preview-link" disabled={!ready} onClick={() => void flow.retry()}>获取制作人回复 <ArrowRight size={14}/></button>}
        <ErrorLine text={flow.error}/>
        <form ref={composer} className="inspiration-box continuous-composer" onSubmit={e => { e.preventDefault(); submit() }}>
          <Feather size={19} aria-hidden="true"/>
          <textarea ref={input} rows={1} maxLength={6000} value={text} aria-label={active ? '给制作人留言' : '创作灵感'}
            placeholder={active ? running ? '可先写下想法，制作结束后发送…' : '写下你的想法，继续和制作人调整…' : '输入想创作的诗词原文或诗歌名称……'}
            onChange={e => change(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); submit() }
            }}/>
          <button type="submit" className="primary" disabled={!ready || pending || !!running || active && !text.trim()} aria-label={active ? '发送留言' : '开始创作'}>
            {active ? <ArrowUp size={19}/> : <>开始创作 <ArrowRight size={16}/></>}</button>
        </form>
        {(!active || !ready) && <div className="gate-line" role="status"><i className={ready ? 'ready' : ''}/><span>{gateText}</span>
          {!ready && <button onClick={settings}>查看连接 <ChevronDown size={12}/></button>}</div>}
      </div>
    </div>
    {!active && <div className="portal-below"><QuickPoems fill={fill} disabled={pending}/>
      {visible && <MySessions disabled={pending} open={id => { origin.current = composer.current?.getBoundingClientRect() ?? null; void flow.open(id) }}/>}</div>}
  </div>
}
