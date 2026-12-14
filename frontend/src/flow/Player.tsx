import { useRef, useState } from 'react'
import { Pause, Play, Repeat1, Volume2, VolumeX } from 'lucide-react'
import { durationLabel } from '../model'
import { ErrorLine } from '../ui'

export function Player({ assetId, peaks }: { assetId: string; peaks: number[] }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false), [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0), [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false), [loop, setLoop] = useState(false), [error, setError] = useState('')
  function syncTime() {
    const el = audio.current!
    setTime(el.currentTime)
    setDuration(Number.isFinite(el.duration) ? el.duration : 0)
  }
  return <div className="album-player" aria-label="音频播放器">
    <audio ref={audio} src={'/api/assets/' + assetId} preload="metadata" loop={loop}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onTimeUpdate={syncTime} onLoadedMetadata={syncTime} onDurationChange={syncTime}
      onError={() => setError('音频无法读取，请检查本地文件。')} />
    <div className="playback-line">
      <button className="play-button" aria-label={playing ? '暂停' : '播放'} disabled={!duration}
        onClick={async () => {
          try { if (playing) audio.current!.pause(); else await audio.current!.play(); setError('') }
          catch { setError('播放未能开始，请再次点击播放。') }
        }}>{playing ? <Pause /> : <Play />}</button>
      <div className={'wave-track' + (peaks.length ? '' : ' plain-track')}>
        <div className="wave-bars" aria-hidden="true">{peaks.map((x, i) => <i key={i}
          className={i / peaks.length < time / duration ? 'played' : ''} style={{ height: Math.max(5, x * 100) + '%' }} />)}</div>
        <input type="range" aria-label="播放进度" aria-valuetext={durationLabel(Math.floor(time))} min={0}
          max={duration || 1} step="0.01" value={time} disabled={!duration}
          onChange={e => { audio.current!.currentTime = Number(e.target.value); setTime(Number(e.target.value)) }} />
      </div>
    </div>
    <div className="player-controls"><time>{durationLabel(Math.floor(time))} <span>/</span> {durationLabel(Math.floor(duration))}</time>
      <button className="icon" aria-label="单曲循环" aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat1 /></button>
      <button className="icon" aria-label={muted ? '恢复音量' : '静音'} aria-pressed={muted}
        onClick={() => { audio.current!.muted = !muted; setMuted(!muted) }}>{muted || volume === 0 ? <VolumeX /> : <Volume2 />}</button>
      <input type="range" aria-label="音量" min={0} max={1} step={0.01} value={muted ? 0 : volume}
        onChange={e => { const v = Number(e.target.value); audio.current!.volume = v; audio.current!.muted = false; setVolume(v); setMuted(false) }} />
    </div>
    <ErrorLine text={error} />
  </div>
}
