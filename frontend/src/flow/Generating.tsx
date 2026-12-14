import { useEffect, useState } from 'react'
import { AudioLines, Check, Square } from 'lucide-react'
import { durationLabel } from '../model'
import type { Example } from '../model'
import { ErrorLine } from '../ui'
import { activeJob } from './model'
import type { GenerationMessage } from './model'
import { WaitingRoom } from './WaitingRoom'

const stages = ['词韵解析', '声学扩散生成', '波形渲染']
export function GeneratingPair({ message, poems, busy, cancel, edit }: {
  message: GenerationMessage; poems: Example[]; busy: boolean; cancel: () => void; edit: () => void
}) {
  const { take } = message, active = activeJob(take.state), finished = take.state === 'COMPLETED'
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  const step = finished ? 3 : /decod|render|saving|preparing audio data|渲染/i.test(take.stage) ? 2 :
    /diffus|denois|generating music|扩散/i.test(take.stage) || (take.progress ?? 0) >= 0.52 ? 1 : 0
  const elapsed = Math.max(0, Math.floor(((take.finished ? Date.parse(take.finished) : clock) - Date.parse(take.created)) / 1000))
  const heading = active ? '正在制作中' : finished ? '制作进度' : take.state === 'CANCELLED' ? '制作已取消' : '制作未完成'
  return <div className="generation-stack">
    <section className="inline-card progress-card" aria-label="制作进度">
      <header className="card-head"><AudioLines/><h2>{heading}</h2><small>{take.mode === 'mock' ? '演示合成' : '本地音乐模型'}</small></header>
      <ol className="phases">{stages.map((stage, i) => <li key={stage} className={i <= step ? 'lit' : ''} aria-current={i === step ? 'step' : undefined}>
        <i>{i < step ? <Check size={12} /> : i + 1}</i>{stage}</li>)}</ol>
      <div className="progress-meta"><span>{active ? take.stage || (take.state === 'RUNNING' ? '等待模型回报进度' : '正在排队') : finished ? '波形已写入' : heading}</span>
        {take.progress !== null && <b>{Math.round(take.progress * 100)}%</b>}</div>
      <progress max={1} value={take.progress ?? undefined} aria-label="本次制作进度" />
      <div className="progress-actions"><span>已用时长 <time>{durationLabel(elapsed)}</time></span>
        {active && take.state !== 'DELIVERING' && <button disabled={busy} onClick={cancel}><Square size={12}/>取消制作</button>}
        {take.state === 'FAILED' && <button disabled={busy} onClick={edit}>修改方案</button>}</div>
      <ErrorLine text={take.error}/>
    </section>
    <WaitingRoom jobId={take.id} poem={message.params.poem} poems={poems}/>
  </div>
}
