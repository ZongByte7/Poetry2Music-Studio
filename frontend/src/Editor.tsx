import { useEffect, useState } from 'react'
import { Check, ChevronDown, History, LockKeyhole, LockKeyholeOpen, Save, Sparkles } from 'lucide-react'
import { api, go, useAction } from './api'
import { date, display, editable, fieldName, languages } from './model'
import type { Detail, FieldValue, RecordVersion, Version } from './model'
import { ErrorLine } from './ui'

type Props = {
  project: Detail
  current: RecordVersion
  update: (p: Detail) => void
  onDirty: (dirty: boolean) => void
  instruction: string
  onInstruction: (value: string) => void
}
const groups = [
  ['文学解析', 'literary_analysis'],
  ['音乐规划', 'music_plan'],
  ['歌词与时长', 'lyrics_plan'],
  ['版本历史', 'history'],
]
export function ChangeNote({ v }: { v: Version }) {
  const note = v.note
  return (
    <section className="change-note">
      <strong>{note.summary}</strong>
      {note.instruction && <p>修改要求 · {note.instruction}</p>}
      {note.reason && <p>{note.reason}</p>}
      {note.diff?.map((d) => (
        <div className="delta" key={d.path}>
          <b>{fieldName(d.path)}</b>
          <del>{display(d.before) || '空'}</del>
          <span>→</span>
          <ins>{display(d.after) || '空'}</ins>
        </div>
      ))}
      {!!note.skipped?.length && <p>已保护的字段 · {note.skipped.map(fieldName).join('、')}</p>}
      {note.locks_before && JSON.stringify(note.locks_before) !== JSON.stringify(note.locks_after) && (
        <p>当前锁定 · {note.locks_after?.map(fieldName).join('、') || '无'}</p>
      )}
      {note.unmet?.map((x, i) => (
        <p key={i}>未满足 · {x}</p>
      ))}
      {note.conflicts?.map((x, i) => (
        <p key={i}>要求冲突 · {x}</p>
      ))}
    </section>
  )
}
const toText = (v: FieldValue) => (Array.isArray(v) ? v.join('\n') : String(v ?? ''))
export function Editor({ project, current, update, onDirty, instruction, onInstruction }: Props) {
  const base = editable(current.plan),
    storeKey = 'plan-draft-' + current.id
  const readDraft = () => {
    try {
      return JSON.parse(sessionStorage.getItem(storeKey) || 'null')
    } catch {
      return null
    }
  }
  const [texts, setTexts] = useState<Record<string, string>>(() => readDraft()?.texts || {}),
    [locks, setLocks] = useState<string[]>(() => readDraft()?.locks || current.plan.locked_fields)
  const [tab, setTab] = useState('literary_analysis'),
    [view, setView] = useState<RecordVersion | null>(null)
  const action = useAction()
  const paths = Object.keys(base)
  const dirty =
    Object.entries(texts).some(([p, v]) => v !== toText(base[p])) ||
    JSON.stringify([...locks].sort()) !== JSON.stringify(current.plan.locked_fields)
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])
  useEffect(() => {
    try {
      if (dirty) sessionStorage.setItem(storeKey, JSON.stringify({ texts, locks }))
      else sessionStorage.removeItem(storeKey)
    } catch {
      /* In-memory editing remains available. */
    }
  }, [dirty, storeKey, texts, locks])
  const locked = !!action.busy || ['REVISING', 'ANALYZING', 'GENERATING'].includes(project.state)
  const call = async (op: string, more: object = {}) => {
    const next = await api<Detail>('/projects/' + project.id + '/' + op, 'POST', {
      version_id: current.id,
      ...more,
    })
    try {
      sessionStorage.removeItem(storeKey)
    } catch {
      /* Storage is optional. */
    }
    update(next)
    if (op === 'revise') onInstruction('')
    if (op === 'confirm') go('project/' + project.id + '/generate')
  }
  const save = () => {
    const changes = Object.entries(texts)
      .filter(([path, v]) => v !== toText(base[path]))
      .map(([path, v]) => {
        let value: FieldValue = v
        if (Array.isArray(base[path]))
          value = v
            .split(/[\n、]/)
            .map((x) => x.trim())
            .filter(Boolean)
        if (path.endsWith('.bpm') || path.endsWith('.audio_duration')) value = v === '' ? null : Number(v)
        if ((path.endsWith('.key_scale') || path.endsWith('.time_signature')) && !v) value = null
        return { path, value }
      })
    return call('edit', { changes, locked_fields: locks })
  }
  const field = (path: string) => {
    const v = texts[path] ?? toText(base[path]),
      isLocked = locks.includes(path)
    const change = (value: string) => setTexts((t) => ({ ...t, [path]: value }))
    const opts: Record<string, string> | null = path.endsWith('lyrics_mode')
      ? { verbatim: '完整保留原文', expand: '允许续写' }
      : path.endsWith('vocal_language')
        ? languages
        : path.endsWith('time_signature')
          ? { '': '未指定', '2/4': '2/4', '3/4': '3/4', '4/4': '4/4', '6/8': '6/8' }
          : null
    const name = fieldName(path)
    return (
      <div className="plan-field" key={path}>
        <div className="field-head">
          <label htmlFor={path}>{name}</label>
          <span>{current.plan.field_provenance[path] === 'user' ? '手动' : ''}</span>
          <button
            disabled={locked}
            className={'lock ' + (isLocked ? 'on' : '')}
            aria-label={(isLocked ? '解锁' : '锁定') + name}
            aria-pressed={isLocked}
            onClick={() => setLocks((x) => (isLocked ? x.filter((s) => s !== path) : [...x, path]))}
          >
            {isLocked ? <LockKeyhole size={14} /> : <LockKeyholeOpen size={14} />}
          </button>
        </div>
        {opts ? (
          <select id={path} disabled={locked} value={v} onChange={(e) => change(e.target.value)}>
            {Object.entries(opts).map(([k, s]) => (
              <option key={k} value={k}>
                {s}
              </option>
            ))}
          </select>
        ) : path.endsWith('bpm') || path.endsWith('audio_duration') ? (
          <input
            id={path}
            type="number"
            disabled={locked}
            value={v}
            onChange={(e) => change(e.target.value)}
          />
        ) : (
          <textarea
            id={path}
            rows={Array.isArray(base[path]) ? Math.min(4, Math.max(2, (base[path] as string[]).length)) : 2}
            value={v}
            disabled={
              locked ||
              (path === 'lyrics_plan.additions' &&
                (texts['lyrics_plan.lyrics_mode'] ?? current.plan.lyrics_plan.lyrics_mode) === 'verbatim')
            }
            placeholder={
              path.endsWith('key_scale')
                ? '例如 D Minor'
                : Array.isArray(base[path])
                  ? '每行一项'
                  : '可留空'
            }
            onChange={(e) => change(e.target.value)}
          />
        )}
      </div>
    )
  }
  return (
    <div className="editor-wrap">
      <div className="editor-main">
        <div className="tabbar" aria-label="规划栏目">
          {groups.map(([title, id]) => (
            <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
              {title}
            </button>
          ))}
        </div>
        {tab === 'history' ? (
          <section className="sheet">
            <h2>
              <History />
              版本历史
            </h2>
            {project.versions.map((v) => (
              <div className="version-row" key={v.id}>
                <div>
                  <b>
                    第 {v.number} 版 · {v.note.summary}
                  </b>
                  <small>
                    {date(v.created)} {v.confirmed ? ' · 已冻结' : ''}
                  </small>
                </div>
                <button
                  disabled={!!action.busy}
                  onClick={() =>
                    void action.run('读取', async () =>
                      setView(await api<RecordVersion>('/projects/' + project.id + '/versions/' + v.id)),
                    )
                  }
                >
                  查看版本
                </button>
                {v.id !== current.id && (
                  <button
                    disabled={locked || dirty}
                    onClick={() => void action.run('恢复', () => call('restore', { target_id: v.id }))}
                  >
                    恢复此版
                  </button>
                )}
              </div>
            ))}
            {view && (
              <>
                <ChangeNote v={view} />
                <details>
                  <summary>查看第 {view.number} 版完整规划</summary>
                  <pre>{JSON.stringify(view.plan, null, 2)}</pre>
                </details>
              </>
            )}
          </section>
        ) : (
          <section className="sheet">
            <div className="section-head">
              <h2>{groups.find((g) => g[1] === tab)?.[0]}</h2>
              <small>{dirty ? '有未保存的修改' : '已保存 · 版本 ' + current.number}</small>
            </div>
            {tab === 'lyrics_plan' && (
              <>
                <h3>原诗</h3>
                <blockquote className="original">{current.plan.lyrics_plan.original_text}</blockquote>
              </>
            )}
            <div className="field-grid">
              {paths
                .filter(
                  (p) =>
                    p.startsWith(tab + '.') || (tab === 'lyrics_plan' && p.startsWith('generation_spec.')),
                )
                .map(field)}
            </div>
            <div className="actions">
              <button disabled={locked || !dirty} onClick={() => void action.run('保存', save)}>
                <Save size={16} />
                保存修改
              </button>
              {dirty && (
                <button
                  disabled={locked}
                  onClick={() => {
                    setTexts({})
                    setLocks(current.plan.locked_fields)
                  }}
                >
                  放弃未保存修改
                </button>
              )}
            </div>
          </section>
        )}
        {current.kind === 'revision' && <ChangeNote v={current} />}
        <ErrorLine text={action.error} />
      </div>
      <aside>
        <section className="sheet source-sheet">
          <span className="eyebrow">诗词原稿</span>
          <h2>{project.poem.title}</h2>
          <small>
            {project.poem.dynasty} · {project.poem.author}
          </small>
          <blockquote className="original">{project.poem.original_text}</blockquote>
        </section>
        <section className="sheet assistant-box">
          <h2>
            <Sparkles size={18} />
            文字修改
          </h2>
          <label htmlFor="instruction">告诉规划助手你想怎样演绎</label>
          <textarea
            id="instruction"
            rows={3}
            value={instruction}
            disabled={locked}
            onChange={(e) => onInstruction(e.target.value)}
            placeholder="例如：速度改为 84 BPM，配器用古筝和钢琴。"
          />
          <button
            disabled={locked || dirty || !instruction.trim()}
            onClick={() => void action.run('正在修改…', () => call('revise', { instruction }))}
          >
            {action.busy === '正在修改…' ? action.busy : '按要求修改'}
          </button>
          {dirty && <small>先保存手动修改，即可继续。</small>}
        </section>
        <button
          className="primary wide"
          disabled={locked || dirty}
          onClick={() =>
            current.confirmed
              ? go('project/' + project.id + '/generate')
              : void action.run('确认', () => call('confirm'))
          }
        >
          <Check size={17} />
          {current.confirmed ? '打开生成页' : '确认并冻结规划'}
        </button>
        <details className="compact">
          <summary>
            初始创作要求 <ChevronDown size={15} />
          </summary>
          <pre>{JSON.stringify(project.source.user_requirements, null, 2)}</pre>
        </details>
      </aside>
    </div>
  )
}
