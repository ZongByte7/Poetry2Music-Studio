import { useEffect, useState } from 'react'
import { ArrowLeft, Check, Download, Feather, Headphones, SlidersHorizontal } from 'lucide-react'
import { api, go, useAction, useResource } from './api'
import { date, durationLabel, musicConnection } from './model'
import type { Detail, Job, RecordVersion, Services } from './model'
import { Editor } from './Editor'
import { Empty, ErrorLine, Heading, Status } from './ui'

function Generation({
  p,
  update,
  services,
}: {
  p: Detail
  update: (p: Detail) => void
  services: Services | null
}) {
  const action = useAction(),
    [include, setInclude] = useState(false),
    [view, setView] = useState<RecordVersion | null>(null)
  const current = p.current!,
    prefix = '/projects/' + p.id
  const duration = current.plan.generation_spec.audio_duration
  const connection = musicConnection(services, p.state === 'GENERATING')
  const generate = () =>
    action.run('正在提交', async () => {
      update(await api<Detail>(prefix + '/generate', 'POST', { version_id: current.id }))
    })
  const canGenerate =
    current.confirmed &&
    !['REVISING', 'GENERATING', 'ANALYZING'].includes(p.state) &&
    !!services?.ace_enabled &&
    (services.ace_mode === 'mock' || services.ace_online)
  const card = (job: Job) => (
    <article className="take" key={job.id}>
      <div className="section-head">
        <h3>
          {job.mode === 'mock' ? 'Mock 播放测试' : '歌曲录音'} · 版本{' '}
          {p.versions.find((v) => v.id === job.version_id)?.number}
        </h3>
        <Status value={job.state} />
      </div>
      <small>
        {date(job.created)} · {job.mode === 'mock' ? '本地演示' : job.model}
        {job.mode === 'local' && typeof job.payload.audio_duration === 'number' &&
          ' · 目标 ' + durationLabel(job.payload.audio_duration)}
      </small>
      <ErrorLine text={job.error} />
      {job.mode === 'local' && job.state === 'RUNNING' && typeof job.result.progress === 'number' && (
        <p className="real-progress">
          <progress aria-label="音乐服务返回的进度" value={job.result.progress} max={1} />
          <span>{Math.round(job.result.progress * 100)}%</span>
        </p>
      )}
      {job.asset_id && (
        <>
          <p>
            {job.mode === 'mock'
              ? '2 秒测试音，用于试听和下载检查。此记录没有生成歌曲。'
              : '本地保存的生成音频。'}
          </p>
          <audio
            controls
            preload="metadata"
            aria-label={job.mode === 'mock' ? '播放测试音' : '播放歌曲'}
            src={'/api/assets/' + job.asset_id}
          />
          <a className="button" href={'/api/assets/' + job.asset_id + '?download=true'} download>
            <Download size={14} />
            {job.mode === 'mock' ? '下载测试音' : '下载音频'}
          </a>
        </>
      )}
      <details>
        <summary>提交参数与生成记录</summary>
        <pre>{JSON.stringify({ parameters: job.payload, result: job.result }, null, 2)}</pre>
        <button
          onClick={() =>
            void action.run('查看', async () =>
              setView(await api<RecordVersion>(prefix + '/versions/' + job.version_id)),
            )
          }
        >
          查看对应规划
        </button>
      </details>
    </article>
  )
  return (
    <div className="compose-grid">
      <section className="sheet">
        <h2>
          <SlidersHorizontal />
          确认的生成方案
        </h2>
        <p className="muted">
          版本 {current.number} · {current.confirmed ? '已冻结' : '待确认'} · 目标时长 <strong>{durationLabel(duration)}（{duration} 秒）</strong>
        </p>
        <p>{current.display_caption ?? current.plan.generation_spec.caption}</p>
        {current.display_caption && (
          <small>编曲摘要按目标时长显示。下方提交参数保留了当时含旧时长的原文。</small>
        )}
        <h3>演唱歌词</h3>
        <blockquote className="original">{current.plan.generation_spec.lyrics}</blockquote>
        <details>
          <summary>查看提交给 ACE-Step 的参数</summary>
          <pre>{JSON.stringify(current.note.payload || {}, null, 2)}</pre>
        </details>
        {connection === 'mock' && (
          <p className="notice">Mock 模式将保存任务记录与 2 秒测试音。</p>
        )}
        {connection === 'waiting' && (
          <p className="notice" role="status">音乐服务暂未回复连接检查，工作室会继续查询任务进度。</p>
        )}
        {connection === 'offline' && (
          <p className="notice">
            本地音乐服务未连接。启动后可继续生成。 <a href="#/services">启动指引</a>
          </p>
        )}
        {connection === 'disabled' && (
          <p className="notice">音乐服务已停用。 <a href="#/services">查看设置</a></p>
        )}
        <button
          className="primary wide"
          disabled={!canGenerate || !!action.busy}
          onClick={() => void generate()}
        >
          <Headphones size={17} />
          {p.state === 'GENERATING' ? '正在生成…' : p.jobs.length ? '再次生成' : '提交音乐生成'}
        </button>
        <ErrorLine text={action.error} />
        <div className="export">
          <label>
            <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
            导出时包含音频
          </label>
          <a className="text-link" href={'/api' + prefix + '/export?audio=' + include} download>
            <Download size={15} />
            导出作品
          </a>
        </div>
      </section>
      <section>
        <div className="section-head">
          <h2>生成记录</h2>
        </div>
        {p.jobs.length ? (
          p.jobs.map(card)
        ) : (
          <Empty title="尚无录音">提交生成后，任务与音频将保存在这里。</Empty>
        )}
        {view && (
          <div className="sheet">
            <h3>归档规划 · 第 {view.number} 版</h3>
            <pre>{JSON.stringify(view.plan, null, 2)}</pre>
            <button onClick={() => setView(null)}>收起</button>
          </div>
        )}
      </section>
    </div>
  )
}
export function Workspace({ id, tab, services }: { id: string; tab: string; services: Services | null }) {
  const { data: p, setData, load, error } = useResource<Detail>('/projects/' + id),
    action = useAction()
  const [dirty, setDirty] = useState(false), [instruction, setInstruction] = useState('')
  const active = !!p && ['ANALYZING', 'REVISING', 'GENERATING'].includes(p.state)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void load().catch((e) => action.setError(e.message)), 1100)
    return () => clearInterval(timer)
  }, [active, load, action.setError])
  if (!p)
    return (
      <>
        <Heading title="作品" />
        <ErrorLine text={error} />
        {!error && <p>正在打开作品…</p>}
      </>
    )
  let storedDraft = false
  try {
    storedDraft = !!sessionStorage.getItem('plan-draft-' + p.head)
  } catch {
    /* Editing also works without storage. */
  }
  const gen = tab === 'generate' && p.current?.confirmed && !dirty && !storedDraft
  return (
    <>
      <a className="back" href="#/library">
        <ArrowLeft size={14} />
        作品库
      </a>
      <Heading title={p.poem.title} caption={gen ? 'RECORDING ROOM' : 'MANUSCRIPT STUDIO'}>
        <Status value={p.state} />
      </Heading>
      <nav className="stage-nav">
        <button className={!gen ? 'active' : ''} onClick={() => go('project/' + id)}>
          <Feather size={16} />
          解析与规划
        </button>
        <button
          className={gen ? 'active' : ''}
          disabled={!p.current?.confirmed || dirty || storedDraft || (active && p.state !== 'GENERATING')}
          onClick={() => go('project/' + id + '/generate')}
        >
          <Check size={16} />
          确认与生成
        </button>
      </nav>
      {p.versions.some((v) => v.note.mode === 'mock') && (
        <p className="mode-line">
          <i />
          此作品的版本记录含 Mock 演示规划。
        </p>
      )}
      <ErrorLine text={p.error || error || action.error} />
      {!p.current ? (
        <section className="sheet">
          <blockquote className="original">{p.poem.original_text}</blockquote>
          <button
            className="primary"
            disabled={active || !!action.busy}
            onClick={() =>
              void action.run('解析中', async () => {
                try {
                  setData(await api<Detail>('/projects/' + id + '/analyze', 'POST'))
                } finally {
                  await load()
                }
              })
            }
          >
            {active || action.busy ? '正在解析…' : '解析诗词并规划'}
          </button>
        </section>
      ) : gen ? (
        <Generation p={p} update={setData} services={services} />
      ) : (
        <Editor key={p.current.id} project={p} current={p.current} update={setData} onDirty={setDirty}
          instruction={instruction} onInstruction={setInstruction} />
      )}
    </>
  )
}
