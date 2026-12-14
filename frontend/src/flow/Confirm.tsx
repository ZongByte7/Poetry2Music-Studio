import { useState } from 'react'
import { Check, ChevronDown, Feather, Plus, SlidersHorizontal, X } from 'lucide-react'
import { durationLabel, languages } from '../model'
import type { PlanData, PlanMessage, PlanParams } from './model'

export function PlanCard({ message, data, busy, canMake, onChange, onAdjust, onMake }: {
  message: PlanMessage; data: PlanData; busy: boolean; canMake: boolean
  onChange: (data: PlanData) => void; onAdjust: () => void; onMake: () => void
}) {
  const [instrument, setInstrument] = useState('')
  const p = data.params
  const refrain = message.refrain
  const longSong = refrain && p.audio_duration >= refrain.from_seconds
  const autoRefrain = p.auto_refrain ?? true
  const useRefrain = longSong && autoRefrain && p.lyrics === message.params.lyrics &&
    p.vocal_style === message.params.vocal_style && data.prompt === message.prompt
  const singing = useRefrain ? refrain.lyrics : p.lyrics
  function field<K extends keyof PlanParams>(key: K, value: PlanParams[K]) {
    onChange({ ...data, params: { ...p, [key]: value } })
  }
  function addInstrument() {
    const names = instrument.trim().split(/[、，,]/).map(s => s.trim()).filter(Boolean)
    if (names.length) field('instruments', [...new Set([...p.instruments, ...names])].slice(0, 32))
    setInstrument('')
  }
  if (message.state !== 'open') return <details className="plan-receipt">
    <summary><SlidersHorizontal size={16} /><strong>编曲方案</strong><span>{message.state === 'confirmed' ? '已确认' : '已收起'}</span>
      <ChevronDown size={14} /></summary>
    <p>{[p.poem.title, p.music_style, p.vocal_style, p.mood, p.instruments.join('、'), p.bpm && p.bpm + ' BPM',
      p.audio_duration + ' 秒', languages[p.vocal_language]].filter(Boolean).join(' · ')}</p>
    <p>{data.prompt}</p><p className="poem-text">{message.performance_lyrics ?? p.lyrics}</p>
    <small>推理 {p.steps} 步 · 种子 {p.seed ?? '随机'}</small></details>
  return <form className="inline-card plan-card" aria-label="编曲方案" onInvalidCapture={e => {
    const details = (e.target as HTMLElement).closest('details'); if (details) details.open = true
  }} onSubmit={e => { e.preventDefault(); onMake() }}>
    <header className="card-head"><SlidersHorizontal /><h2>编曲方案</h2><small>待确认</small></header>
    <fieldset disabled={busy} className="plan-body">
      <div className="form-grid">
        <label>音乐风格<input required maxLength={480} value={p.music_style} onChange={e => field('music_style', e.target.value)} /></label>
        <label>演唱方式<input required maxLength={480} value={p.vocal_style} onChange={e => field('vocal_style', e.target.value)} /></label>
        <label>情绪基调<input maxLength={480} value={p.mood} onChange={e => field('mood', e.target.value)} /></label>
        <label>演唱语言<select value={p.vocal_language} onChange={e => field('vocal_language', e.target.value)}>
          {Object.entries(languages).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
      </div>
      <fieldset className="instrument-field"><legend>配器</legend><div className="editable-tags">
        {p.instruments.map((name, i) => <button type="button" key={i} aria-label={'移除' + name}
          onClick={() => field('instruments', p.instruments.filter((_, k) => i !== k))}>{name}<X size={12} /></button>)}
        <div className="add-tag"><input aria-label="添加乐器" placeholder="添加乐器" maxLength={100} value={instrument}
          onChange={e => setInstrument(e.target.value)} onBlur={addInstrument} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addInstrument() }
          }} /><button type="button" aria-label="加入配器" onMouseDown={e => e.preventDefault()} onClick={addInstrument}><Plus size={13}/></button></div>
      </div></fieldset>
      <div className="form-grid">
        <fieldset className="tempo-field"><legend>速度</legend><div><input type="range" aria-label="调整速度" min={30} max={300}
          value={p.bpm ?? 72} onChange={e => field('bpm', Number(e.target.value))} />
          <input type="number" aria-label="BPM" min={30} max={300} value={p.bpm ?? ''} placeholder="自动"
            onChange={e => field('bpm', e.target.value === '' ? null : Number(e.target.value))} /><small>BPM</small></div></fieldset>
        <div className="duration-field">
          <div className="duration-heading"><label htmlFor={'duration-' + message.id}>目标时长</label>
            <output htmlFor={'duration-' + message.id}>{durationLabel(p.audio_duration)}</output></div>
          <input id={'duration-' + message.id} type="range" min={10} max={240} step={1} value={p.audio_duration}
            aria-valuetext={Math.floor(p.audio_duration / 60) + ' 分 ' + p.audio_duration % 60 + ' 秒'}
            onChange={e => field('audio_duration', e.currentTarget.valueAsNumber)} />
          <div className="duration-scale" aria-hidden="true"><span>10 秒</span><span>4 分钟</span></div>
        </div>
      </div>
      <details className="plan-fold"><summary><Feather size={15} />诗稿与演唱歌词 {useRefrain && <small>含副歌复唱</small>}<ChevronDown size={15} /></summary>
        <div className="form-grid manuscript">
          {([['title', '诗名'], ['author', '作者'], ['dynasty', '朝代']] as const).map(([key, title]) =>
            <label key={key}>{title}<input required={key === 'title'} maxLength={key === 'title' ? 160 : 480} value={p.poem[key]}
              onChange={e => field('poem', { ...p.poem, [key]: e.target.value })} /></label>)}
        </div>
        {longSong && <label className="refrain-choice"><input type="checkbox" checked={autoRefrain}
          onChange={e => field('auto_refrain', e.target.checked)} />长曲自动复唱</label>}
        <label>最终演唱歌词<textarea className="lyric-input" required rows={useRefrain ? 8 : 4} maxLength={6000} value={singing}
          onChange={e => onChange({ ...data, params: { ...p, lyrics: e.target.value, auto_refrain: useRefrain ? false : autoRefrain } })} /></label>
        <details className="original-fold"><summary>对照诗词原文</summary><p className="poem-text">{p.poem.original_text}</p></details>
      </details>
      <details className="plan-fold"><summary>高级推理参数 <ChevronDown size={15}/></summary><div className="form-grid">
        <label>随机种子（Seed）<input type="number" min={0} max={2147483647} value={p.seed ?? ''} placeholder="留空随机"
          onChange={e => field('seed', e.target.value === '' ? null : Number(e.target.value))} /></label>
        <label>推理步数（Steps）<input type="number" required min={1} max={100} value={p.steps || ''}
          onChange={e => field('steps', Number(e.target.value))} /></label></div></details>
      <label className="prompt-editor">生成提示词<textarea required rows={4} maxLength={4000} value={data.prompt}
        onChange={e => onChange({ ...data, prompt: e.target.value })} /></label>
    </fieldset>
    {!canMake && <p className="mode-note" role="status">等待本地音乐模型就绪，仍可修改方案。</p>}
    <div className="card-foot"><button type="button" className="quiet" disabled={busy} onClick={onAdjust}><X />继续调整</button>
      <button className="primary" disabled={busy || !canMake}><Check />确认并开始制作</button></div>
  </form>
}
