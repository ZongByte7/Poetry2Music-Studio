import { useState } from 'react'
import { ArrowRight, BookOpen, Feather } from 'lucide-react'
import { api, go, useAction } from './api'
import { blankPoem, defaults, languages } from './model'
import type { Detail, Example, Poem, Requirements, Source } from './model'
import { ErrorLine, Heading } from './ui'

const draftKey = 'poetry2music.new-poem'
function fromExample(p: Poem): Poem {
  return {
    title: p.title,
    author: p.author,
    dynasty: p.dynasty,
    genre: p.genre,
    original_text: p.original_text,
  }
}
function draft(example?: Example): Source {
  if (example) return { poem: fromExample(example), user_requirements: { ...defaults } }
  try {
    const d = JSON.parse(localStorage.getItem(draftKey) || 'null')
    if (d?.poem && d?.user_requirements)
      return {
        poem: { ...blankPoem, ...d.poem },
        user_requirements: { ...defaults, ...d.user_requirements },
      }
  } catch {
    /* A fresh form is usable without storage. */
  }
  return { poem: { ...blankPoem }, user_requirements: { ...defaults } }
}
export function Input({ examples, example }: { examples: Example[]; example?: Example }) {
  const [form, setForm] = useState(() => draft(example)),
    action = useAction()
  const [instrument, setInstrument] = useState(form.user_requirements.instruments.join('、'))
  const persist = (next: Source) => {
    setForm(next)
    try {
      localStorage.setItem(draftKey, JSON.stringify(next))
    } catch {
      /* Keep the form in memory. */
    }
  }
  const poem = (key: keyof Poem, v: string) => persist({ ...form, poem: { ...form.poem, [key]: v } })
  const req = <K extends keyof Requirements>(key: K, v: Requirements[K]) =>
    persist({ ...form, user_requirements: { ...form.user_requirements, [key]: v } })
  const submit = async () => {
    const p = await api<Detail>('/projects', 'POST', form)
    try {
      localStorage.removeItem(draftKey)
    } catch {
      /* Local storage is optional. */
    }
    try {
      await api('/projects/' + p.id + '/analyze', 'POST')
    } finally {
      go('project/' + p.id)
    }
  }
  return (
    <>
      <Heading title="新建作品" caption="POEM MANUSCRIPT" />
      <form
        className="compose-grid"
        onSubmit={(e) => {
          e.preventDefault()
          void action.run('正在读诗与规划…', submit)
        }}
      >
        <section className="sheet">
          <div className="section-head">
            <h2>
              <Feather />
              诗词原稿
            </h2>
            <select
              aria-label="从选集载入"
              defaultValue={example?.id || ''}
              onChange={(e) => {
                const p = examples.find((x) => x.id === e.target.value)
                if (p) persist({ ...form, poem: fromExample(p) })
              }}
            >
              <option value="">从诗词选集载入</option>
              {examples.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.title} · {p.author}
                </option>
              ))}
            </select>
          </div>
          <label>
            诗词标题
            <input
              required
              maxLength={160}
              value={form.poem.title}
              onChange={(e) => poem('title', e.target.value)}
              placeholder="例如：山居秋暝"
            />
          </label>
          <div className="pair">
            <label>
              作者
              <input
                value={form.poem.author}
                onChange={(e) => poem('author', e.target.value)}
                placeholder="可选"
              />
            </label>
            <label>
              朝代
              <input
                value={form.poem.dynasty}
                onChange={(e) => poem('dynasty', e.target.value)}
                placeholder="可选"
              />
            </label>
          </div>
          <label>
            诗词原文
            <textarea
              required
              maxLength={6000}
              className="poem-input"
              value={form.poem.original_text}
              onChange={(e) => poem('original_text', e.target.value)}
              placeholder="在此写下诗句，保留原有的分行与标点。"
            />
          </label>
          <small className="muted">
            <BookOpen size={14} /> 原稿会独立保存，可在每个版本中查看。
          </small>
        </section>
        <section className="sheet">
          <h2>演绎意向</h2>
          <label>
            音乐风格
            <input
              value={form.user_requirements.music_style}
              onChange={(e) => req('music_style', e.target.value)}
              placeholder="例如：室内乐、民谣"
            />
          </label>
          <div className="pair">
            <label>
              演唱方式
              <input
                value={form.user_requirements.vocal_preference}
                onChange={(e) => req('vocal_preference', e.target.value)}
                placeholder="例如：轻声独唱"
              />
            </label>
            <label>
              情绪偏好
              <input
                value={form.user_requirements.mood}
                onChange={(e) => req('mood', e.target.value)}
                placeholder="例如：温柔的思念"
              />
            </label>
          </div>
          <label>
            配器偏好
            <input
              value={instrument}
              onChange={(e) => {
                setInstrument(e.target.value)
                req(
                  'instruments',
                  e.target.value
                    .split(/[、,，]/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                )
              }}
              placeholder="用顿号分隔乐器"
            />
          </label>
          <div className="pair">
            <label>
              演唱语言
              <select
                value={form.user_requirements.vocal_language}
                onChange={(e) => req('vocal_language', e.target.value)}
              >
                {Object.entries(languages).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              时长（秒）
              <input
                type="number"
                min={10}
                max={240}
                required
                value={form.user_requirements.audio_duration || ''}
                onChange={(e) => req('audio_duration', Number(e.target.value))}
              />
            </label>
          </div>
          <label>
            歌词处理
            <select
              value={form.user_requirements.lyrics_mode}
              onChange={(e) => req('lyrics_mode', e.target.value as 'verbatim' | 'expand')}
            >
              <option value="verbatim">完整保留原文</option>
              <option value="expand">允许在原文后续写，单独标记新增歌词</option>
            </select>
          </label>
          <label>
            其他创作要求
            <textarea
              rows={2}
              value={form.user_requirements.other_requirements}
              onChange={(e) => req('other_requirements', e.target.value)}
              placeholder="想保留或避免哪些声音？"
            />
          </label>
          <ErrorLine text={action.error} />
          <button className="primary wide" type="submit" disabled={!!action.busy}>
            {action.busy || '解析诗词并规划'}
            <ArrowRight size={17} />
          </button>
        </section>
      </form>
    </>
  )
}
