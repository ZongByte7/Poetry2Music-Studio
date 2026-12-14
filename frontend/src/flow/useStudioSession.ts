import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, ApiError } from '../api'
import { activeJob, cached, remember } from './model'
import type { PlanData, Recording, SessionRecord, StudioMode } from './model'

type SavedEdit = { id: string; card: string; revision: number; data: PlanData }
type SessionResponse = SessionRecord & { notice?: string }
// A reopened conversation can still have a request from its previous view.
const pendingCommands = new Map<string, Promise<SessionResponse>>()
const problem = (e: unknown) => e instanceof Error ? e.message : '暂时无法连接工作室。'
export const lastMessage = (r: SessionRecord) => r.messages[r.messages.length - 1]
export function inferenceJobId(r: SessionRecord | null) {
  const last = r && lastMessage(r)
  // DELIVERING means the audio is already rendered and only the producer's note is pending.
  return last?.type === 'generating_pair' && activeJob(last.take.state) && last.take.state !== 'DELIVERING'
    ? last.take.id : null
}
function valid(data: PlanData) {
  const p = data.params
  return !!(p.poem.title.trim() && p.lyrics.trim() && data.prompt.trim() && p.music_style.trim() && p.vocal_style.trim()
    && (p.bpm == null || Number.isInteger(p.bpm) && p.bpm >= 30 && p.bpm <= 300)
    && Number.isInteger(p.steps) && p.steps >= 1 && p.steps <= 100
    && (p.seed == null || Number.isInteger(p.seed) && p.seed >= 0 && p.seed <= 2147483647))
}

export function useStudioSession(initialId: string | null, initialJob?: string) {
  const [session, setSession] = useState<SessionRecord | null>(null)
  const [busy, setBusy] = useState(initialId ? '恢复对话' : ''), [error, setError] = useState('')
  const [edit, setEdit] = useState<SavedEdit | null>(null), [echo, setEcho] = useState('')
  const [jump, setJump] = useState<{ id: string } | null>(null), [completed, setCompleted] = useState('')
  const current = useRef<SessionRecord | null>(null), buffer = useRef<SavedEdit | null>(null)
  const saving = useRef<Promise<boolean> | null>(null), locked = useRef(false), mounted = useRef(true)
  const restoring = useRef<Promise<SessionRecord> | null>(null), submitting = useRef<Promise<boolean> | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const init = useRef({ id: initialId, job: initialJob })
  useEffect(() => {
    mounted.current = true
    const flush = () => {
      const e = buffer.current
      if (!e || locked.current || saving.current || !valid(e.data)) return
      void fetch('/api/sessions/' + e.id + '/plan', { method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: e.id, revision: e.revision, card_id: e.card, plan: e.data }) }).catch(() => {})
    }
    window.addEventListener('pagehide', flush)
    return () => { mounted.current = false; window.removeEventListener('pagehide', flush); flush() }
  }, [])

  const accept = useCallback((r: SessionResponse) => {
    if (!mounted.current) return
    current.current = r
    remember('activeSession', r.id)
    setSession(r)
    if (r.notice) setError(r.notice)
  }, [])
  function setBuffer(value: SavedEdit | null) {
    const id = value?.id ?? buffer.current?.id
    if (id) remember('card/' + id, value)
    buffer.current = value
    if (mounted.current) setEdit(value)
  }
  async function enter(r: SessionRecord, target?: string) {
    if (!mounted.current) return
    const show = () => {
      if (!mounted.current) return
      flushSync(() => {
        accept(r)
        const stored = cached<SavedEdit>('card/' + r.id)
        setBuffer(stored?.revision === r.revision && stored.card === lastMessage(r).id ? stored : null)
      })
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await document.startViewTransition(show).updateCallbackDone
    } else show()
    if (mounted.current && target) setJump({ id: target })
  }
  async function recover(e: unknown) {
    if (!mounted.current) return
    setError(problem(e))
    if (!current.current) return
    const before = current.current
    try {
      const fresh = await api<SessionRecord>('/sessions/' + before.id)
      if (!mounted.current) return
      if (e instanceof ApiError && e.status === 409 && fresh.revision !== before.revision) setBuffer(null)
      accept(fresh)
    } catch { /* Keep the last readable timeline on a network outage. */ }
  }
  async function run(label: string, action: () => Promise<void>) {
    if (locked.current) return false
    locked.current = true
    setBusy(label); setError('')
    try {
      if (await saving.current === false || !mounted.current) return false
      await action()
      return true
    } catch (e) { await recover(e); return false }
    finally {
      locked.current = false
      if (mounted.current) { setBusy(''); setEcho('') }
    }
  }
  function open(id: string, job?: string) {
    return run('恢复对话', async () => {
      const pending = pendingCommands.get(id)
      const request = api<SessionRecord>('/sessions/' + id)
      restoring.current = request
      let r: SessionRecord
      try {
        r = await request
        const target = job ? r.messages.find(m => m.type === 'result_card' && m.take.id === job) : null
        await enter(r, target?.id || lastMessage(r).id)
      } finally { restoring.current = null }
      if (pending) {
        const finished = await pending
        if (mounted.current && finished.revision > r.revision) {
          setBuffer(null); accept(finished); setJump({ id: lastMessage(finished).id })
        }
      }
    })
  }
  useEffect(() => {
    if (init.current.id) void open(init.current.id, init.current.job)
  }, []) // One studio instance is mounted per explicitly opened landing/deep link.

  function changePlan(data: PlanData) {
    const r = current.current!
    setSaveFailed(false)
    setBuffer({ id: r.id, card: lastMessage(r).id, revision: r.revision, data })
  }
  function savePlan() {
    if (saving.current) return saving.current
    const draft = buffer.current
    if (!draft || locked.current || !valid(draft.data)) return
    saving.current = (async () => {
      try {
        const r = await api<SessionRecord>('/sessions/' + draft.id + '/plan', 'PUT', {
          session_id: draft.id, card_id: draft.card, revision: draft.revision, plan: draft.data,
        })
        if (!mounted.current) return false
        if (buffer.current === draft) setBuffer(null)
        else if (buffer.current) setBuffer({ ...buffer.current, revision: r.revision })
        accept(r)
        return true
      } catch (e) {
        if (mounted.current) { setSaveFailed(true); await recover(e) }
        return false
      } finally { saving.current = null }
    })()
    return saving.current
  }
  async function finishEditing() {
    // A last slider movement can arrive while the previous value is being saved.
    if (await saving.current === false) return
    await savePlan()
  }
  useEffect(() => {
    if (!edit || busy || saving.current || saveFailed || !valid(edit.data)) return
    const timer = window.setTimeout(() => void savePlan(), 650)
    return () => clearTimeout(timer)
  }, [edit, busy, saveFailed, accept])

  async function command(path: string, data: Record<string, unknown>) {
    const r = current.current!
    const pending = api<SessionResponse>(path, 'POST', { session_id: r.id, revision: r.revision, ...data })
    pendingCommands.set(r.id, pending)
    try {
      const next = await pending
      if (!mounted.current) return
      setBuffer(null); accept(next); setJump({ id: lastMessage(next).id }); setCompleted('')
    } finally {
      if (pendingCommands.get(r.id) === pending) pendingCommands.delete(r.id)
    }
  }
  function workingPlan() {
    const r = current.current
    if (!r) return undefined
    const m = lastMessage(r)
    if (m.type !== 'plan_card' || m.state !== 'open') return undefined
    return buffer.current?.data ?? { params: m.params, prompt: m.prompt }
  }
  function send(text: string, mode: StudioMode, sent: () => void) {
    const value = text.trim()
    if (!value) return
    return run('制作人正在读诗', async () => {
      if (!current.current) {
        const r = await api<SessionRecord>('/sessions', 'POST', { text: value, mode })
        await enter(r)
        if (!mounted.current) return
        sent()
        await command('/chat', { action: 'reply' })
      } else {
        const plan = workingPlan()
        if (plan && !valid(plan)) throw new Error('请补全当前方案中的必填项，或恢复有效的数值。')
        const id = current.current.id
        setEcho(value); setJump({ id: 'outgoing' })
        try { await command('/chat', { message: value, action: 'reply', plan }); sent() }
        catch (e) {
          // A failed producer call still commits the user's message. Keep unsent input on network failure.
          const fresh = await api<SessionRecord>('/sessions/' + id).catch(() => null)
          if (fresh && fresh.revision > current.current.revision) {
            const m = lastMessage(fresh)
            if (m.type === 'text' && m.role === 'user' && m.content === value) sent()
            accept(fresh)
          }
          throw e
        }
      }
    })
  }
  const preview = (from_job?: string) => run('整理编曲方案', () => command('/chat', { action: 'preview', from_job, plan: workingPlan() }))
  const adjust = () => run('保存调整', () => command('/chat', { action: 'adjust', plan: workingPlan() }))
  function make(from_job?: string) {
    if (submitting.current) return submitting.current
    const request = run('提交制作', () => command('/generate', { from_job, plan: workingPlan() }))
    submitting.current = request
    return request.finally(() => { submitting.current = null })
  }
  async function generationOnLeave() {
    const opening = current.current ?? await restoring.current?.catch(() => null)
    await submitting.current
    return inferenceJobId(current.current ?? opening ?? null)
  }
  const retry = () => run('制作人正在读诗', () => command('/chat', { action: 'reply' }))
  const cancel = (id: string) => run('取消制作', async () => {
    const next = await api<SessionRecord>('/generate/' + id + '/cancel', 'POST')
    accept(next); setJump({ id: lastMessage(next).id })
  })
  const save = (id: string) => run('收藏录音', async () => {
    const r = current.current!
    await api('/studio/' + r.id + '/takes/' + id + '/save', 'PUT')
    accept(await api<SessionRecord>('/sessions/' + r.id))
  })

  const tail = session && lastMessage(session)
  const pendingReply = session?.reply_pending ? session.id : ''
  useEffect(() => {
    if (!pendingReply) return
    let alive = true
    let timer: number
    async function refresh() {
      try {
        const r = await api<SessionRecord>('/sessions/' + pendingReply)
        if (alive && !locked.current) {
          accept(r)
          if (!r.reply_pending) setJump({ id: lastMessage(r).id })
        }
      } catch (e) { if (alive) setError(problem(e)) }
      finally { if (alive) timer = window.setTimeout(refresh, 1500) }
    }
    timer = window.setTimeout(refresh, 1000)
    return () => { alive = false; clearTimeout(timer) }
  }, [pendingReply, accept])
  const jobId = tail?.type === 'generating_pair' && activeJob(tail.take.state) ? tail.take.id : ''
  useEffect(() => {
    if (!jobId) return
    let alive = true
    let timer: number
    async function poll() {
      try {
        const take = await api<Recording>('/generate/' + jobId)
        if (!alive || !current.current || locked.current) return
        if (activeJob(take.state)) {
          accept({ ...current.current, messages: current.current.messages.map(m =>
            m.type === 'generating_pair' && m.take.id === jobId ? { ...m, take } : m) })
        } else {
          const r = await api<SessionRecord>('/sessions/' + current.current.id)
          if (!alive || locked.current) return
          accept(r)
          if (take.state === 'COMPLETED') setCompleted('result-' + jobId)
        }
        setError('')
      } catch (e) { if (alive) setError(problem(e)) }
      finally { if (alive) timer = window.setTimeout(poll, 1050) }
    }
    void poll()
    return () => { alive = false; clearTimeout(timer) }
  }, [jobId, accept])
  return { session, busy, echo, error, edit, jump, completed, open, send, preview, adjust, make, retry, cancel, save,
    changePlan, finishEditing, generationOnLeave, dismiss: () => setCompleted('') }
}
