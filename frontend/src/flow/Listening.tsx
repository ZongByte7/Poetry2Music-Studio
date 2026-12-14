import { Bookmark, Check, Disc3, Download, Headphones, Repeat2, SlidersHorizontal } from 'lucide-react'
import { Landscape } from '../Art'
import { languages } from '../model'
import type { ResultMessage } from './model'
import { Player } from './Player'

export function ResultCard({ sessionId, message, busy, save, remake, edit }: {
  sessionId: string; message: ResultMessage; busy: boolean; save: () => void; remake: () => void; edit: () => void
}) {
  const { params: p, take } = message, poem = p.poem
  const singing = message.performance_lyrics ?? p.lyrics
  const tags = [p.music_style, p.vocal_style, p.mood, ...p.instruments, p.bpm ? p.bpm + ' BPM' : '', languages[p.vocal_language]]
  return <section className="inline-card result-card" aria-label={'成品录音 · ' + poem.title}>
    <header className="card-head"><Disc3 /><h2>制作完成</h2><small>{take.mode === 'mock' ? '演示旋律 · 无人声' : '本地录音'} · WAV</small></header>
    <div className="record-coverline"><figure className="album-cover"><Landscape edition={poem.title.codePointAt(0)! % 4} mini />
        <span>{Array.from(poem.title)[0]}</span></figure>
      <div><h3>{poem.title}</h3><p>{[poem.dynasty, poem.author].filter(Boolean).join(' · ')}</p>
        <div className="style-tags">{[...new Set(tags.filter(Boolean))].map(tag => <span key={tag}>{tag}</span>)}</div></div></div>
    {message.content && <p className="producer-delivery">{message.content}</p>}
    <details className="result-lyrics"><summary>{singing === poem.original_text ? '查看诗词全文' : '查看诗词原文与演唱歌词'}</summary><p className="poem-text">{poem.original_text}</p>
      {singing !== poem.original_text && <><small>本次提交的演唱歌词</small><p className="poem-text">{singing}</p></>}</details>
    {take.asset_id && <Player assetId={take.asset_id} peaks={take.waveform}/>}
    <div className="result-actions"><a className="button primary" href={'/api/assets/' + take.asset_id + '?download=true'} download><Download/>导出下载</a>
      <button disabled={busy} onClick={remake}><Repeat2/>同参数重做</button>
      <button disabled={busy} onClick={edit}><SlidersHorizontal/>修改参数重做</button></div>
    <div className="result-links"><button disabled={busy || take.saved} onClick={save}>{take.saved ? <Check/> : <Bookmark/>}{take.saved ? '已保存 ✓' : '收藏到作品库'}</button>
      <a href={'#/research/from/' + sessionId + '/' + take.version_id}><Headphones size={15}/>送入听评实验</a></div>
  </section>
}
