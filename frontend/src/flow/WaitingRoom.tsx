import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, Eraser, Flower2, RotateCcw } from 'lucide-react'
import type { Example, Poem } from '../model'
import { cleanLine, drawIndex, flowerKeys, markNames, scoreLine, verses } from './poetryGames'

const tabs = ['赏诗静候', '飞花令', '诗韵填词'] as const
function newPuzzle(previous?: number) {
  return { index: drawIndex(verses.length, previous), guesses: [] as string[], input: '' }
}
function initialState() {
  return { tab: 0, flower: { index: drawIndex(flowerKeys.length), streak: 0, used: [] as string[], input: '', note: '' },
    puzzle: newPuzzle() }
}
function imagery(poem: Poem) {
  const motifs = [['月', '月光把近景和远山连在一起，句尾适合留长。'], ['雪', '雪压低了四周的声响，可以听一听诗句里留下的静默。'],
    ['雨', '雨声疏密有致，读每句时留意轻重与停顿。'], ['江', '江水一动一静，读到转折处稍作停顿。'],
    ['春', '春意藏在细小的动词里，试着把它们读得轻一些。']]
  return motifs.find(([word]) => poem.original_text.includes(word))?.[1] ?? '轻读起句，再放慢最后一句，留意两处收音的不同。'
}

export function WaitingRoom({ jobId, poem, poems }: { jobId: string; poem: Poem; poems: Example[] }) {
  const storageKey = 'poetry:wait:' + jobId
  const [game, setGame] = useState(() => {
    try { const saved = localStorage.getItem(storageKey); if (saved) return JSON.parse(saved) as ReturnType<typeof initialState> }
    catch { /* A new round is still available when browser storage is disabled. */ }
    return initialState()
  })
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(game)) } catch { /* Keep playing in memory. */ }
  }, [game, storageKey])
  const corpus = useMemo(() => new Set([...verses.flatMap(v => [v[2], v[3]]),
    ...[poem, ...poems].flatMap(p => p.original_text.split(/[，。！？；、\s]+/).map(cleanLine))]), [poem, poems])
  const flower = game.flower, key = flowerKeys[flower.index], puzzle = game.puzzle
  const [title, author, clue, answer] = verses[puzzle.index]
  const won = puzzle.guesses.includes(answer), done = won || puzzle.guesses.length >= 5
  const bank = useMemo(() => [...new Set(answer + clue.slice(0, 3))].sort((a, b) => a.localeCompare(b, 'zh')), [answer, clue])
  const field = useRef<HTMLInputElement>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  function changeFlower(values: Partial<typeof flower>) { setGame(g => ({ ...g, flower: { ...g.flower, ...values } })) }
  function changePuzzle(values: Partial<typeof puzzle>) { setGame(g => ({ ...g, puzzle: { ...g.puzzle, ...values } })) }
  const hits = [...corpus].filter(line => line.includes(key) && !flower.used.includes(line))
  return <section className="inline-card waiting-room" aria-label="候曲雅趣">
    <header className="card-head"><Flower2 aria-hidden="true" /><h2>候曲雅趣</h2></header>
    <div className="wait-tabs" role="tablist" aria-label="候曲玩法">{tabs.map((tab, i) =>
      <button key={tab} id={jobId + '-tab' + i} role="tab" aria-selected={game.tab === i} aria-controls={jobId + '-panel'}
        tabIndex={game.tab === i ? 0 : -1} ref={el => { tabRefs.current[i] = el }}
        onKeyDown={e => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3
          setGame(g => ({ ...g, tab: next })); tabRefs.current[next]?.focus()
        }} onClick={() => setGame(g => ({ ...g, tab: i }))}>{tab}</button>)}</div>
    <div className="wait-panel" role="tabpanel" id={jobId + '-panel'} aria-labelledby={jobId + '-tab' + game.tab}>
      {game.tab === 0 && <div className="reading-wait">
        <div className="ink-rings" aria-hidden="true"><i /><i /></div>
        <h3>{poem.title}</h3><small>{[poem.dynasty, poem.author].filter(Boolean).join(' · ')}</small>
        <p className="poem-text">{poem.original_text}</p><p className="imagery"><b>意象小注</b>{imagery(poem)}</p>
      </div>}
      {game.tab === 1 && <form className="flower-game" onSubmit={e => {
        e.preventDefault()
        const line = cleanLine(flower.input)
        if (!line || !line.includes(key) || !corpus.has(line) || flower.used.includes(line)) {
          changeFlower({ streak: 0, note: '此句未通过。请填诗库里含令字的一句，也可以查看句首提示。' }); return
        }
        changeFlower({ index: drawIndex(flowerKeys.length, flower.index), streak: flower.streak + 1,
          used: [...flower.used, line], input: '', note: '「' + line + '」应令。请接下一令。' })
      }}>
        <div className="flower-top"><span className="order-character">{key}</span>
          <div><h3>以「{key}」入句</h3><p>从诗库中写一句含令字的诗。</p></div><small>连胜 <b>{flower.streak}</b></small></div>
        <div className="game-input"><input aria-label="飞花令诗句" value={flower.input} maxLength={100}
          onChange={e => changeFlower({ input: e.target.value })} placeholder="写下你想到的那一句…" />
          <button disabled={!flower.input.trim()}>应令 <CornerDownLeft size={14} /></button></div>
        <div className="game-tools"><button type="button" onClick={() => changeFlower({ note: hits.length ?
          '句首提示「' + hits[0].slice(0, 2) + '」，全句共 ' + hits[0].length + ' 字。' : '本令已答尽，请换令。' })}>句首提示</button>
          <button type="button" onClick={() => changeFlower({ index: drawIndex(flowerKeys.length, flower.index), streak: 0, input: '', note: '' })}>换令</button></div>
        {flower.note && <p role="status" className="game-note">{flower.note}</p>}
      </form>}
      {game.tab === 2 && <form className="verse-game" onSubmit={e => {
        e.preventDefault()
        const line = cleanLine(puzzle.input)
        if (!done && line.length === answer.length) changePuzzle({ guesses: [...puzzle.guesses, line], input: '' })
      }}>
        <div className="puzzle-heading"><span>{author}《{title}》</span><small>{puzzle.guesses.length} / 5 次</small></div>
        <h3>{clue}，</h3><p>选字或输入下一句，共 {answer.length} 字。</p>
        {puzzle.guesses.map((line, n) => {
          const marks = scoreLine(answer, line)
          return <div key={n} className="verse-row">{Array.from(line, (letter, i) =>
            <span className={marks[i]} key={i} aria-label={letter + '，' + markNames[marks[i]]}>{letter}</span>)}</div>
        })}
        {!done && <>
          <label className="guess-field"><span className="verse-row current-guess" aria-hidden="true">{Array.from(answer, (_, i) =>
            <span key={i}>{cleanLine(puzzle.input)[i] ?? ''}</span>)}</span>
            <input ref={field} aria-label="诗韵填词猜句" autoComplete="off" value={puzzle.input} maxLength={32}
              onChange={e => changePuzzle({ input: e.target.value })} /></label>
          <div className="word-bank" aria-label="备选诗字">{bank.map(ch =>
            <button key={ch} type="button" disabled={cleanLine(puzzle.input).length >= answer.length}
              onClick={() => changePuzzle({ input: cleanLine(puzzle.input) + ch })}>{ch}</button>)}
            <button type="button" aria-label="退一字" onClick={() => changePuzzle({ input: puzzle.input.slice(0, -1) })}><Eraser /></button></div>
        </>}
        <div className="puzzle-bottom"><div className="mark-key">{Object.entries(markNames).map(([k, value]) =>
          <span key={k}><i className={k} />{value}</span>)}</div>
          {done ? <button type="button" onClick={() => changePuzzle(newPuzzle(puzzle.index))}><RotateCcw />换一首</button> :
            <button type="submit" disabled={cleanLine(puzzle.input).length !== answer.length}>验句</button>}</div>
        {done && <p role="status" className="game-note">{won ? '合韵！' : '本局揭句'}「{answer}」。</p>}
      </form>}
    </div>
  </section>
}
