import { AudioLines, ChevronRight } from 'lucide-react'
import type { RecordedParams, TextMessage } from './model'
import { languages } from '../model'

const labels: Record<keyof RecordedParams, string> = { instruments: '配器', bpm: '速度', audio_duration: '时长',
  vocal_style: '演唱', music_style: '风格', mood: '情绪', vocal_language: '语言' }
export function TextBubble({ message }: { message: TextMessage }) {
  const entries = Object.entries(message.params ?? {}).filter(([, v]) => v != null && v !== '' && (!Array.isArray(v) || v.length))
  return <article className={'text-bubble ' + message.role}>
    {message.role === 'assistant' && <span className="speaker"><AudioLines size={15}/>AI 音乐制作人</span>}
    <p>{message.content}</p>
    {entries.length > 0 && <details className="param-peek"><summary>已记录 {entries.length} 项参数 <ChevronRight size={13}/></summary>
      <dl>{entries.map(([key, value]) => <div key={key}><dt>{labels[key as keyof RecordedParams]}</dt>
        <dd>{Array.isArray(value) ? value.join('、') : key === 'vocal_language' ? languages[String(value)] : value}
          {key === 'audio_duration' ? ' 秒' : key === 'bpm' ? ' BPM' : ''}</dd></div>)}</dl></details>}
  </article>
}
