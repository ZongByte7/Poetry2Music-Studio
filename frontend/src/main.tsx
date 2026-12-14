import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ArrowRight, AudioLines, Headphones, Power, Settings2 } from 'lucide-react'
import { go, useResource, useRoute } from './api'
import { Library, PoetryShelf, ServicePage } from './Collection'
import { Research } from './Research'
import { Workspace } from './Workspace'
import { Dialog, ErrorLine, Mark } from './ui'
import type { Example, Services } from './model'
import { StudioFlow } from './flow/StudioFlow'
import type { StudioFlowHandle, StudioLocation } from './flow/StudioFlow'
import { cached, remember } from './flow/model'
import type { ModelHealthStatus, StudioMode } from './flow/model'
import './studio.css'
import './flow/flow.css'

const legacyStages = ['chat', 'confirm', 'generating', 'listening']
const noPoems: Example[] = []
const viewNames: Record<string, string> = { library: '作品库', project: '作品编辑', poems: '诗词选集', research: '听评实验' }
function modePreference(): StudioMode | null {
  try { const v = localStorage.getItem('poetry:studio-mode'); return v === 'demo' || v === 'live' ? v : null }
  catch { return null }
}

function App() {
  const path = useRoute()
  if (path[0] === 'exit') return <main className="studio-exited" id="studio-main" tabIndex={-1}>
    <span className="conversation-mark" aria-hidden="true"><AudioLines size={23}/></span>
    <h1>已退出诗乐工坊</h1><p>下次进入，可以从「我的制作」接着创作。</p>
    <a className="button primary" href="#/">重新进入工坊 <ArrowRight size={15}/></a>
  </main>
  return <Studio path={path}/>
}

function Studio({ path }: { path: string[] }) {
  const [route = '', id = '', tab = '', version = ''] = path
  const poems = useResource<Example[]>('/poems'), models = useResource<ModelHealthStatus>('/health', 3500)
  const health = models.error ? null : models.data
  const [pref, setPref] = useState(modePreference), [location, setLocation] = useState<StudioLocation | null>(null)
  const sessionMode = location?.mode
  const [panel, setPanel] = useState(false), [leaving, setLeaving] = useState(false)
  const [powerOpen, setPowerOpen] = useState(false), [leaveJob, setLeaveJob] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState('')
  const flowRef = useRef<StudioFlowHandle>(null), settingsOrigin = useRef('')
  const [entry, setEntry] = useState<{ key: number; id: string | null; job?: string; example?: string }>(() =>
    ({ key: 0, id: legacyStages.includes(route) && id ? id : cached<string>('activeSession'), job: tab || undefined }))
  const primary = ['', 'landing', 'new', ...legacyStages].includes(route)
  const hasSession = !!location
  const inBlindRoom = route === 'research' && !!id && id !== 'from'
  const returnPath = route === 'services' ? settingsOrigin.current : inBlindRoom ? 'research'
    : ['poems', 'project'].includes(route) ? 'library' : ''
  const returnLabel = '返回' + (viewNames[returnPath.split('/')[0]] || (hasSession ? '当前创作' : '主页'))
  const mode = pref ?? health?.defaultMode ?? 'live', currentMode = sessionMode ?? mode
  const ready = !!health && (currentMode === 'demo' || health.ready)
  function chooseMode(value: StudioMode) {
    setPref(value)
    try { localStorage.setItem('poetry:studio-mode', value) } catch { /* The selection also lives in memory. */ }
  }
  useEffect(() => {
    if (route !== 'services') settingsOrigin.current = primary ? '' : [route, id, tab, version].filter(Boolean).join('/')
  }, [primary, route, id, tab, version])
  async function returnHome(toShelf = false) {
    setLeaving(true)
    await flowRef.current?.finishEditing()
    const show = () => {
      flushSync(() => {
        setLeaveJob(null)
        setLocation(null)
        setEntry(e => ({ key: e.key + 1, id: null }))
        setLeaving(false)
      })
      remember('activeSession', null)
      if (route) go('')
      const shelf = toShelf && document.getElementById('my-sessions-title')
      if (shelf) {
        shelf.focus({ preventScroll: true })
        shelf.scrollIntoView({ block: 'start', behavior: 'instant' })
      } else {
        document.getElementById('studio-main')?.focus({ preventScroll: true })
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    }
    if (!route && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await document.startViewTransition(show).updateCallbackDone
    } else show()
  }
  async function requestHome() {
    if (leaving) return
    setLeaving(true)
    const job = await flowRef.current?.generationOnLeave()
    if (job) {
      setCancelError('')
      setLeaveJob(job)
      setLeaving(false)
    } else await returnHome()
  }
  async function abortAndReturn() {
    if (!leaveJob || leaving) return
    setLeaving(true)
    if (await flowRef.current?.cancel(leaveJob)) await returnHome(true)
    else {
      setCancelError('尚未收到中止确认。可重试，或留在后台制作。')
      setLeaving(false)
    }
  }
  async function closeStudio() {
    setLeaving(true)
    await flowRef.current?.finishEditing()
    go('exit')
  }
  const reportSession = useCallback((next: StudioLocation | null) => {
    setLocation(next)
    setLeaveJob(job => job === next?.jobId ? job : null)
  }, [])
  useEffect(() => {
    if (route === 'new' && id && !poems.data) return
    if (legacyStages.includes(route) && id || route === 'new' || route === 'landing') {
      if (route === 'new' || route === 'landing') remember('activeSession', null)
      setLocation(null)
      setEntry(e => ({ key: e.key + 1, id: legacyStages.includes(route) ? id : null, job: tab,
        example: route === 'new' && id ? poems.data?.find(p => p.id === id)?.title : undefined }))
      window.location.replace('#/')
    }
  }, [route, id, tab, poems.data])
  const hasLegacyServices = route === 'project' || route === 'services'
  let other
  switch (route) {
    case 'library': other = <Library/>; break
    case 'project': case 'services': other = <LegacyTools route={route} id={id} tab={tab}/>; break
    case 'research': other = <Research key={[id, tab, version].join('/')} id={id === 'from' ? undefined : id}
      projectId={id === 'from' ? tab : undefined} versionId={version}/>; break
    case 'poems': other = <PoetryShelf poems={poems.data ?? noPoems}/>; break
    default: if (!primary && !hasLegacyServices) other = <h1>找不到此页</h1>
  }
  const pill = currentMode === 'demo' && health ? '演示模式' : ready ? '模型就绪' : '模型连接中'
  return <>
    <a href="#studio-main" className="skip" onClick={e => {
      e.preventDefault(); document.getElementById('studio-main')?.focus()
    }}>跳到作品内容</a>
    <header className={'topbar floating-header' + (primary && !hasSession ? ' on-poster' : '')}>
      <div className="topinner">
        <div className="studio-location"><Mark onHome={() => void requestHome()}/>
          {(!primary || hasSession) && <><i className="header-divider" aria-hidden="true"/>
            {primary ? <button type="button" className="studio-back" disabled={leaving} onClick={() => void requestHome()}>
              <span aria-hidden="true">←</span> 返回主页</button> :
              <a className="studio-back" href={'#/' + returnPath}><span aria-hidden="true">←</span> {returnLabel}</a>}
            {primary && location?.title && <span className="poem-crumb" aria-current="page" title={location.title}>
              <span aria-hidden="true">/</span> {location.title}</span>}
          </>}
        </div>
        <div className="studio-actions"><nav aria-label="主导航"><a href="#/research" className={route === 'research' ? 'current' : ''}
          aria-current={route === 'research' ? 'page' : undefined} aria-label="听评实验" title="听评实验">
          <Headphones size={16} aria-hidden="true"/><span>听评实验</span></a></nav>
          <button className="service-pill" aria-label={pill + ' · 查看模型连接与演示模式'} onClick={() => setPanel(true)}>
            <i className={ready && currentMode !== 'demo' ? '' : 'demo'}/><span>{pill}</span></button>
          <button type="button" className="studio-power" aria-label="关闭服务" onClick={() => setPowerOpen(true)}>
            <Power size={16} aria-hidden="true"/><span className="power-tip" aria-hidden="true">关闭服务</span></button>
        </div>
      </div>
    </header>
    <main id="studio-main" className={primary ? 'studio-main' : 'secondary-main'} tabIndex={-1}>
      <div hidden={!primary} inert={leaving}><StudioFlow ref={flowRef} key={entry.key} initialId={entry.id} initialJob={entry.job}
        prefill={entry.example && '《' + entry.example + '》'} poems={poems.data ?? noPoems} mode={mode}
        health={health} visible={primary} onSession={reportSession} settings={() => setPanel(true)}/></div>
      {!primary && other}
    </main>
    {powerOpen && <Dialog title="关闭工坊？" className="navigation-dialog" busy={leaving} onClose={() => setPowerOpen(false)}>
      <p>本次浏览将结束。制作记录会保留，本机服务继续运行。</p>
      <div className="power-options"><button onClick={() => setPowerOpen(false)} disabled={leaving}>留在工坊</button>
        <button className="danger" onClick={() => void closeStudio()} disabled={leaving}>确认关闭</button></div>
    </Dialog>}
    {leaveJob && <Dialog title="本地模型正在制作音频" className="navigation-dialog" busy={leaving} onClose={() => setLeaveJob(null)}>
      <p>返回后可在「我的制作」查看进度，完成后即可试听。</p>
      <ErrorLine text={cancelError}/>
      <div className="generation-options">
        <button className="primary" disabled={leaving} onClick={() => void returnHome(true)}>留在后台制作并返回</button>
        <button className="abort-option" disabled={leaving} onClick={() => void abortAndReturn()}>中止制作并返回</button>
        <button className="quiet" disabled={leaving} onClick={() => setLeaveJob(null)}>继续留在此页</button>
      </div>
    </Dialog>}
    {panel && <Dialog title="模型连接" onClose={() => setPanel(false)}>
      <div className="model-list">{([['llm1', '线上文学模型'], ['llm2', '本地音乐模型']] as const).map(([key, title]) => {
        const model = health?.[key]
        return <div key={key}><i className={'model-led ' + (model?.ready ? 'ready' : '')}/><div><strong>{title}</strong>
          <p>{model?.model || '待配置'} · {model?.detail || '正在检查连接'}</p></div></div>
      })}</div>
      <label className="mode-switch"><span><strong>新对话使用演示模式</strong><small>用本地规则讨论，试听合成的五声音阶旋律。</small></span>
        <input type="checkbox" role="switch" checked={mode === 'demo'} onChange={e => chooseMode(e.target.checked ? 'demo' : 'live')}/></label>
      {sessionMode && <p className="mode-note">当前对话使用{sessionMode === 'demo' ? '演示' : '真实模型'}模式，新设置从下次创作生效。</p>}
      <ErrorLine text={models.error}/><div className="model-foot"><a className="text-link" href="#/services" onClick={() => setPanel(false)}><Settings2 size={15}/>模型配置</a>
        <button className="primary" onClick={() => setPanel(false)}>完成</button></div>
    </Dialog>}
  </>
}
function LegacyTools({ route, id, tab }: { route: string; id: string; tab: string }) {
  const services = useResource<Services>('/services', 10000)
  return <><ErrorLine text={services.error}/>{route === 'services' ? <ServicePage services={services.data}/> :
    <Workspace key={id} id={id} tab={tab} services={services.data}/>}</>
}

createRoot(document.getElementById('root')!).render(<App/>)
