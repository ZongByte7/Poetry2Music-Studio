import { useEffect, useState } from 'react'
import { ArrowRight, Download, Headphones, Microscope } from 'lucide-react'
import { api, go, useAction, useResource } from './api'
import { date } from './model'
import type { Project, RecordVersion, Sample, Study, StudyList } from './model'
import { Empty, ErrorLine, Heading, Status } from './ui'
import { cached, remember } from './flow/model'

const names: Record<string, string> = { A: '直接生成', B: '初始规划', C: '交互规划' }
type RatingDraft = { choice: string; scores: Record<string, number[]> }
function Listen({ id }: { id: string }) {
  const info = useResource<Study>('/studies/' + id),
    action = useAction()
  const draftKey = 'ratings/' + id
  const [draft, setDraft] = useState<RatingDraft>(() => cached<RatingDraft>(draftKey) ?? { choice: '', scores: {} })
  useEffect(() => {
    remember(draftKey, draft.choice || Object.keys(draft.scores).length ? draft : null)
  }, [draftKey, draft])
  const pending = info.data?.samples.some((s) => ['QUEUED', 'SUBMITTING', 'RUNNING'].includes(s.state))
  useEffect(() => {
    if (!pending) return
    const t = setInterval(() => void info.load().catch((e) => action.setError(e.message)), 1200)
    return () => clearInterval(t)
  }, [pending, info.load, action.setError])
  const d = info.data
  if (!d)
    return (
      <>
        <Heading title="盲听室" />
        <ErrorLine text={info.error} />
      </>
    )
  const sample =
    d.samples.find((s) => s.code === draft.choice) || d.samples.find((s) => !s.scores) || d.samples[0]
  const index = d.samples.indexOf(sample),
    values = (!d.revealed && draft.scores[sample.code]) || sample.scores || [0, 0, 0, 0, 0]
  const choose = (s: Sample) => setDraft({ ...draft, choice: s.code })
  return (
    <>
      <Heading title="盲听室" caption="LISTENING SESSION" />
      <p className="notice">
        {sample.mode === 'mock' ? '此轮使用相同的播放测试音，只用于练习评分流程。' : '单人探索性评价。'}{' '}
        {d.revealed ? '全部评分已保存，组别已揭示。' : '三份样本已随机排序。完成全部评分后揭示组别。'}
      </p>
      <div className="compose-grid">
        <section className="sheet">
          <h2>
            <Headphones />
            试听顺序
          </h2>
          {d.samples.map((s, i) => (
            <button
              className={'sample-row ' + (s.code === sample.code ? 'selected' : '')}
              key={s.code}
              onClick={() => choose(s)}
            >
              <strong>样本 {String(i + 1).padStart(2, '0')}</strong>
              <small>{s.condition ? names[s.condition] : s.code}</small>
              <span>{s.scores ? '已评分' : <Status value={s.state} />}</span>
            </button>
          ))}
          {d.revealed && (
            <div className="actions">
              {['csv', 'json'].map((format) => (
                <a
                  className="button"
                  download
                  key={format}
                  href={'/api/studies/' + id + '/export?format=' + format}
                >
                  <Download size={15} />
                  {format.toUpperCase()}
                </a>
              ))}
            </div>
          )}
        </section>
        <section className="sheet">
          <h2>
            样本 {String(index + 1).padStart(2, '0')} {sample.condition && '· ' + names[sample.condition]}
          </h2>
          <ErrorLine text={sample.error} />
          {sample.asset_id ? (
            <audio
              controls
              preload="metadata"
              key={sample.code}
              aria-label="盲听音频"
              src={'/api/assets/' + sample.asset_id}
            />
          ) : (
            <Status value={sample.state} />
          )}
          <div className="score-list">
            {d.dimensions.map((dimension, i) => (
              <fieldset key={dimension}>
                <legend>{dimension}</legend>
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n}>
                    <input
                      type="radio"
                      name={sample.code + i}
                      checked={values[i] === n}
                      disabled={d.revealed || !sample.asset_id}
                      onChange={() =>
                        setDraft({ choice: sample.code, scores: { ...draft.scores, [sample.code]: values.map((v, k) => (i === k ? n : v)) } })
                      }
                    />
                    <span>{n}</span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <button
            className="primary"
            disabled={d.revealed || !values.every(Boolean) || !sample.asset_id || !!action.busy}
            onClick={() =>
              void action.run('保存', async () => {
                const next = await api<Study>('/studies/' + id + '/ratings/' + sample.code, 'PUT', {
                  scores: values,
                })
                info.setData(next)
                const scores = { ...draft.scores }
                delete scores[sample.code]
                setDraft({ choice: next.samples.find((s) => !s.scores)?.code || '', scores })
              })
            }
          >
            保存样本评分
          </button>
          <ErrorLine text={action.error} />
        </section>
      </div>
    </>
  )
}
export function Research({ id, projectId, versionId }: { id?: string; projectId?: string; versionId?: string }) {
  if (id) return <Listen id={id} />
  if (projectId && versionId) return <FromRecording projectId={projectId} versionId={versionId} />
  return <Experiments />
}
function FromRecording({ projectId, versionId }: { projectId: string; versionId: string }) {
  const version = useResource<RecordVersion>('/projects/' + projectId + '/versions/' + versionId)
  if (!version.data) return <><Heading title="听评实验" /><ErrorLine text={version.error} />{!version.error && <p>正在打开所选录音…</p>}</>
  return <Experiments projectId={projectId} versionId={versionId}
    recordingLabel={version.data.plan.poem.title + ' · 第 ' + version.data.number + ' 版'} />
}
function Experiments({ projectId, versionId, recordingLabel }: { projectId?: string; versionId?: string; recordingLabel?: string }) {
  const works = useResource<Project[]>('/projects?scope=research'),
    studies = useResource<StudyList[]>('/studies'),
    action = useAction()
  const [selected, setSelected] = useState(projectId || ''),
    [preview, setPreview] = useState<{ condition: string; payload: Record<string, unknown> }[] | null>(null)
  const current = works.data?.find((p) => p.id === selected)
  const target = selected === projectId && versionId ? versionId : current?.head
  return (
    <>
      <Heading title="听评实验" caption="LISTENING LAB" />
      <div className="compose-grid">
        <section className="sheet">
          <h2>
            <Microscope />
            三组对照
          </h2>
          <p>
            同一首诗，比较直接生成、初始规划和交互规划三种演绎。每组生成一次，共用原文歌词、时长、速度和随机种子。
          </p>
          <label>
            已确认的作品
            <select
              value={selected}
              disabled={!!action.busy}
              onChange={(e) => {
                setSelected(e.target.value)
                setPreview(null)
                action.setError('')
              }}
            >
              <option value="">选择作品</option>
              {works.data
                ?.filter((p) => p.confirmed)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === projectId ? recordingLabel : p.poem.title}
                  </option>
                ))}
            </select>
          </label>
          <small className="muted">{current?.studio ? '初始对照只读取原诗，交互对照采用所选录音的策划单。' : '先通过文字要求实际修改一次规划，再确认版本。'}</small>
          {!preview ? (
            <button
              disabled={!target || !!action.busy}
              onClick={() =>
                void action.run('预览', async () =>
                  setPreview(await api('/projects/' + selected + '/study-preview', 'POST', { version_id: target })),
                )
              }
            >
              预览三组方案
            </button>
          ) : (
            <>
              {preview.map((row) => (
                <details key={row.condition}>
                  <summary>
                    {row.condition} · {names[row.condition]}
                  </summary>
                  <pre>{JSON.stringify(row.payload, null, 2)}</pre>
                </details>
              ))}
              <button
                className="primary"
                disabled={!!action.busy}
                onClick={() =>
                  void action.run('创建', async () => {
                    const origin = window.location.hash
                    const d = await api<Study>('/projects/' + selected + '/studies', 'POST', {
                      version_id: target,
                    })
                    if (window.location.hash === origin) go('research/' + d.id)
                  })
                }
              >
                确认三组方案并开始生成
              </button>
            </>
          )}
          <ErrorLine text={action.error || works.error} />
        </section>
        <section>
          <div className="section-head">
            <h2>实验记录</h2>
          </div>
          <ErrorLine text={studies.error} />
          {studies.data?.length ? (
            studies.data.map((x) => (
              <button className="study-link" onClick={() => go('research/' + x.id)} key={x.id}>
                <span>
                  <b>{x.title}</b>
                  <small>
                    {date(x.created)} · 已评 {x.rated}/3
                  </small>
                </span>
                <ArrowRight size={16} />
              </button>
            ))
          ) : (
            <Empty title="还没有听评实验">创建三组对照后，可以随机盲听并导出 CSV 或 JSON。</Empty>
          )}
        </section>
      </div>
    </>
  )
}
