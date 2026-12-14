import { useState } from 'react'
import { ArrowRight, Plus, Search, Trash2 } from 'lucide-react'
import { go, api, useResource, useAction } from './api'
import { Landscape } from './Art'
import { connectionNames, date, musicConnection, statuses } from './model'
import type { Project, Example, Services } from './model'
import { Dialog, Empty, ErrorLine, Heading, Status } from './ui'
import { cached, remember } from './flow/model'

export function Library() {
  const works = useResource<Project[]>('/projects'),
    action = useAction(),
    [query, setQuery] = useState(''),
    [filter, setFilter] = useState('')
  const [remove, setRemove] = useState<Project | null>(null)
  const items = (works.data || []).filter(
    (p) =>
      (!filter || p.state === filter) &&
      [p.poem.title, p.poem.author, p.style, ...(p.saved_takes || []).map(t => t.title)].join(' ').includes(query),
  )
  return (
    <>
      <Heading title="作品库" caption="COLLECTION">
        <a className="text-link" href="#/poems">诗词选集</a>
        <button className="primary" onClick={() => go('new')}>
          <Plus />
          新建作品
        </button>
      </Heading>
      <div className="toolbar">
        <label className="search">
          <Search size={17} />
          <input
            aria-label="搜索作品"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索诗名、作者或风格"
          />
        </label>
        <select aria-label="按作品状态筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(statuses)
            .slice(0, 9)
            .map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
        </select>
      </div>
      <ErrorLine text={works.error || action.error} />
      {!items.length && (
        <Empty title={works.data?.length ? '没有匹配的作品' : '还没有作品'}>
          从创作台新建一份诗稿，已保存的作品会收在这里。
        </Empty>
      )}
      <div className="library-grid">
        {items.map((p, i) => {
          const open = p.studio && p.saved_takes?.length ? '#/listening/' + p.id + '/' + p.saved_takes[0].id : '#/project/' + p.id
          return (
          <article className="library-card" key={p.id}>
            <a href={open} className="cover-art" aria-label={'打开' + p.poem.title}>
              <Landscape edition={p.studio ? p.poem.title.codePointAt(0)! % 4 : i % 4} mini />
              <span>{p.poem.title.slice(0, 1)}</span>
            </a>
            <div>
              <Status value={p.state} />
              <h2>
                <a href={open}>{p.poem.title}</a>
              </h2>
              <p>{[p.poem.dynasty, p.poem.author, p.style].filter(Boolean).join(' · ')}</p>
              <small>{date(p.created)}</small>
              <div className="card-actions">
                <a href={open + (!p.studio && p.confirmed ? '/generate' : '')}>
                  {p.studio ? '试听作品' : p.confirmed ? '打开生成页' : '打开作品'} <ArrowRight size={14} />
                </a>
                <button className="icon" aria-label={'删除' + p.poem.title} onClick={() => setRemove(p)}>
                  <Trash2 size={16} />
                </button>
              </div>
              {!!p.saved_takes?.length && <details><summary>收藏录音与导出</summary>
                {p.saved_takes?.map(t => <p key={t.id}><a href={'#/listening/' + p.id + '/' + t.id}>
                  {t.title} · 第 {t.number} 版 · {date(t.created)}</a></p>)}
                <a className="text-link" download href={'/api/projects/' + p.id + '/export?audio=true'}>导出作品与音频</a>
              </details>}
            </div>
          </article>
        )})}
      </div>
      {remove && (
        <Dialog title="删除这份作品？" onClose={() => setRemove(null)}>
          <p>《{remove.poem.title}》的规划、音频和相关实验记录将一并删除。</p>
          <ErrorLine text={action.error} />
          <div className="actions">
            <button onClick={() => setRemove(null)}>保留作品</button>
            <button
              className="danger"
              disabled={!!action.busy}
              onClick={() =>
                void action.run('删除', async () => {
                  await api('/projects/' + remove.id, 'DELETE')
                  if (cached<string>('activeSession') === remove.id) remember('activeSession', null)
                  remember('arrangement/' + remove.id, null)
                  remember('message/' + remove.id, null)
                  setRemove(null)
                  await works.load()
                })
              }
            >
              确认删除
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
export function PoetryShelf({ poems }: { poems: Example[] }) {
  const [q, setQ] = useState('')
  const rows = poems.filter((p) => (p.title + p.author + p.original_text).includes(q))
  return (
    <>
      <Heading title="诗词选集" caption="ANTHOLOGY" />
      <label className="search">
        <Search size={17} />
        <input
          placeholder="搜索诗名、作者或原句"
          aria-label="搜索诗词"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="shelf">
        {rows.map((p, i) => (
          <button key={p.id} onClick={() => go('new/' + p.id)}>
            <small>
              {p.dynasty} · {p.author}
            </small>
            <strong>{p.title}</strong>
            <span>{p.original_text.split('\n')[0]}</span>
            <i>
              <Landscape mini edition={i % 4} />
            </i>
          </button>
        ))}
      </div>
      {!rows.length && <Empty title="未找到诗词">可以新建作品，自行填写原文。</Empty>}
    </>
  )
}
export function ServicePage({ services }: { services: Services | null }) {
  return (
    <>
      <Heading title="模型连接" caption="STUDIO SETTINGS" />
      <div className="reading-panel">
        <h2>文学分析与规划</h2>
        <p>
          {services?.llm_mode === 'mock'
            ? '当前使用本地 Mock 演示规则。'
            : services
              ? '已配置模型 ' + services.llm_model
              : '正在检查配置…'}
        </p>
        {services?.llm_notice && <p className="notice">{services.llm_notice}</p>}
        <p>
          在工作室根目录的 <code>.env</code> 设置接口、模型和密钥来源，保存后重启工作室。
        </p>
        <dl>
          <dt>LLM_BASE_URL</dt>
          <dd>服务商提供的兼容接口根地址，通常以 /v1 结尾。</dd>
          <dt>LLM_MODEL</dt>
          <dd>服务商控制台列出的模型名称。</dd>
          <dt>LLM_API_KEY_FILE</dt>
          <dd>只含一行密钥的本机文件路径，由后端读取。也可以通过 LLM_API_KEY 直接配置。</dd>
        </dl>
        <h2>本地音乐生成</h2>
        <p>
          {services?.ace_mode === 'mock'
            ? '当前使用本地 Mock 播放测试。'
            : <>本地 ACE-Step · <b>{connectionNames[musicConnection(services)]}</b></>}
        </p>
        <p>
          从项目目录运行 <code>.\scripts\setup_ace_step.ps1</code>，然后运行{' '}
          <code>.\scripts\start_ace_step.ps1</code>。在 <code>.env</code> 将 <code>ACE_STEP_MODE</code>{' '}
          设置为 <code>local</code>，填写 <code>ACE_STEP_BASE_URL</code> 并重启工作室。
        </p>
        <p className="muted">默认音乐端口为 8001。模型部署与低显存配置见项目内 docs/MODEL_SETUP.md。</p>
      </div>
    </>
  )
}
