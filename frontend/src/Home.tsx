import { CornerDownLeft, ArrowUpRight, BookOpen, ChevronRight, Disc3, RotateCw } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { DynamicSceneBackdrop } from './components/DynamicSceneBackdrop'
import { poetryScenes } from './data/poetryScenes'
import { useResource } from './api'
import { date } from './model'
import { ErrorLine } from './ui'
import { statusNames } from './flow/model'
import type { SessionSummary } from './flow/model'

function openingScene() {
  let last: string | null = null
  try { last = localStorage.getItem('lastSceneId') } catch { /* Storage is optional. */ }
  const pool = poetryScenes.filter(scene => scene.id !== last)
  return pool[Math.floor(Math.random() * pool.length)]
}

export function Poster({ fill, disabled }: { fill: (value: string) => void; disabled: boolean }) {
  const [{ current, previous }, select] = useState(() => ({
    current: openingScene(), previous: null as typeof poetryScenes[number] | null,
  }))
  useLayoutEffect(() => {
    try { localStorage.setItem('lastSceneId', current.id) } catch { /* The scene still works in memory. */ }
  }, [current])
  useEffect(() => {
    if (!previous) return
    const timer = window.setTimeout(() => select({ current, previous: null }), 1200)
    return () => clearTimeout(timer)
  }, [current, previous])
  function nextScene() {
    select(({ current }) => ({
      current: poetryScenes[(poetryScenes.indexOf(current) + 1) % poetryScenes.length],
      previous: matchMedia('(prefers-reduced-motion: reduce)').matches ? null : current,
    }))
  }
  const scenes = previous ? [previous, current] : [current]
  const fade = (id: string) => !previous ? undefined : current.id === id ? 'verse-arriving' : 'verse-departing'
  return <div className="poster-scene" data-scene={current.id}>
    <div className="scene-gallery" aria-hidden="true">{scenes.map(scene =>
      <DynamicSceneBackdrop key={scene.id} scene={scene} current={scene === current} entering={!!previous && scene === current}/>)}</div>
    <div className="poster-verse">
      <div className="verse-stack">{scenes.map(scene => <h1 key={scene.id} className={fade(scene.id)}
        aria-hidden={scene !== current || undefined} inert={scene !== current}>
        <button type="button" className="verse-fill" disabled={disabled} aria-label={scene.quote}
          aria-description={'将《' + scene.title + '》填入创作灵感'} onClick={() => fill('《' + scene.title + '》')}>
          {scene.quote.match(/[^，。]+[，。]/g)?.map(line => <span key={line} className="verse-line">{line}</span>)}
          <span className="verse-hint" aria-hidden="true">填入《{scene.title}》</span>
        </button></h1>)}</div>
      <div className="poster-source"><div className="verse-stack" aria-live="polite" aria-atomic="true">
        {scenes.map(scene => <cite key={scene.id} aria-hidden={scene !== current || undefined} className={fade(scene.id)}>
          唐 · {scene.author}《{scene.title}》</cite>)}
      </div><button type="button" className="scene-switch" onClick={nextScene}><RotateCw aria-hidden="true"/>换一境</button></div>
    </div></div>
}
export function MySessions({ open, disabled }: { open: (id: string) => void; disabled: boolean }) {
  const history = useResource<SessionSummary[]>('/sessions')
  const pendingJob = history.data?.some(s => s.status === 'generating')
  useEffect(() => {
    if (!pendingJob) return
    const timer = window.setInterval(() => void history.load().catch(() => {}), 3500)
    return () => clearInterval(timer)
  }, [pendingJob, history.load])
  return <section className="my-sessions" aria-labelledby="my-sessions-title">
    <header className="shelf-heading"><div><Disc3 size={19}/><h2 id="my-sessions-title" tabIndex={-1}>我的制作</h2>
      {history.data && <small>{history.data.length} 份</small>}</div><a href="#/library">管理收藏 <ArrowUpRight size={15}/></a></header>
    <ErrorLine text={history.error}/>
    {!history.data && !history.error && <p className="shelf-empty">正在读取制作记录…</p>}
    {history.data?.length === 0 && <div className="shelf-empty"><BookOpen size={23}/><p>写下第一首诗，创作记录会保存在这里。</p></div>}
    <div className="session-list">{history.data?.map(s => <button key={s.id} className="session-row" disabled={disabled} onClick={() => open(s.id)}>
      <span className={'session-cover ink-' + (s.title.codePointAt(0)! % 4)} aria-hidden="true">{Array.from(s.title)[0]}</span>
      <span className="session-name"><strong>{s.title}</strong><small>{[s.author || '自选诗稿', s.mode === 'demo' ? '演示制作' : '本地制作'].join(' · ')}</small></span>
      <time dateTime={s.updated}>{date(s.updated)}</time><span className={'phase-tag ' + s.status}><i/>{statusNames[s.status]}</span>
      <ChevronRight size={16}/></button>)}</div>
  </section>
}
export function QuickPoems({ fill, disabled }: { fill: (title: string) => void; disabled: boolean }) {
  return <div className="inspiration-chips" aria-label="快捷填入诗名">{['山居秋暝', '江雪', '水调歌头'].map(name =>
    <button type="button" key={name} title={'填入《' + name + '》'} disabled={disabled} onClick={() => fill('《' + name + '》')}>《{name}》<CornerDownLeft size={12}/></button>)}</div>
}
