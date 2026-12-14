import { memo, useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import type { PoetryScene } from '../data/poetryScenes'
import { createSceneParticles } from './sceneParticles'
import './poetryScene.css'

type Terrain = PoetryScene['terrainType']
const width = 1440, height = 680
const triangle = (angle: number) => 2 * Math.asin(Math.sin(angle)) / Math.PI

function elevation(kind: Terrain, layer: number, x: number) {
  const t = x / width, phase = layer * 1.89
  const valley = Math.sin(Math.PI * t) * 50
  const broad = Math.sin(t * 9 + phase), fine = Math.sin(t * 33 - phase)
  switch (kind) {
    case 'snow-river':
      return 300 + layer * 43 + valley + triangle(t * 13 + phase) * 52
        + triangle(t * 39 - phase) * 20 + triangle(t * 94 + phase) * 6
    case 'rolling-hills':
      return 325 + layer * 53 + valley + broad * 41 + Math.cos(t * 17 - phase) * 17 + fine * 5
    case 'bamboo-hills':
      return 328 + layer * 52 + valley + broad * 32 + Math.sin(t * 22 - phase) * 23 + fine * 6
    case 'tidal-sea':
      return 350 + layer * 45 + (6 + layer * 3) * broad + (2 + layer * 1.5) * Math.sin(t * 21 - phase)
    case 'pine-ridges':
      return 302 + layer * 58 + valley + broad * 46 + Math.sin(t * 23 - phase) * 21
        + fine * 11 + Math.sin(t * 79 + phase) * 6 + Math.sin(t * 173 - phase) * 2
  }
}

// Each cut follows the same rock face, with the folds spreading out towards the foot.
function contour(kind: Terrain, layer: number, cut: number) {
  const points: string[] = []
  for (let x = -40; x <= width + 40; x += 10) {
    const bend = Math.sin(x / 230 + layer) * cut * 1.8
    const spacing = 3.6 + 1.45 * Math.sin(x / 170 + layer + cut * .055)
    const y = elevation(kind, layer, x + bend) + cut * spacing
    points.push(x + ' ' + y.toFixed(1))
  }
  return 'M' + points.join(' L')
}

function Skiff() {
  return <svg className="scene-skiff" viewBox="0 0 118 54" overflow="visible">
    <g fill="#111c26" strokeLinejoin="round">
      <path d="M3 35Q45 48 88 36L99 31Q91 43 77 45L29 46Q15 44 3 35Z"/>
      <path d="M42 35Q44 28 47 23L50 21L57 29L61 36Z"/>
      <circle cx="50" cy="20" r="3.2"/><path d="M42 20L50 13L58 20Z"/>
      <path d="M52 26L62 30L70 27" fill="none" stroke="#18222a" strokeWidth="2.4"/>
      <path d="M60 32Q83 14 99 16Q103 23 104 39" fill="none" stroke="#88969a" strokeWidth=".85"/>
      <path d="M15 48Q51 51 92 45M32 52Q54 53 75 50" fill="none" stroke="var(--scene-accent)" opacity=".33"/>
    </g>
  </svg>
}

function Bamboo() {
  return <svg className="scene-bamboo" viewBox="0 0 190 260" overflow="visible">
    <g fill="currentColor" stroke="currentColor" strokeLinecap="round">
      <path d="M12 264Q36 177 28 82M26 261Q64 164 90 18M28 187Q61 129 113 91M65 131Q95 91 143 64M81 69Q94 52 119 43"
        fill="none" strokeWidth="2.6"/>
      {[ [32, 152, -28], [51, 141, 7], [75, 118, -14], [95, 98, 16], [115, 79, 8],
        [132, 70, -6], [79, 77, -43], [98, 54, 5], [28, 126, -57], [84, 48, -38] ].map(([x, y, a]) =>
        <g key={x} transform={'translate(' + x + ' ' + y + ') rotate(' + a + ')'} stroke="none">
          <path d="M0 0Q14 -6 32 -1Q17 4 0 0ZM1 0Q17 3 27 17Q11 12 1 0ZM0 0Q6 -13 16 -23Q12 -7 0 0Z"/>
        </g>)}
    </g>
  </svg>
}

function Pines() {
  return <svg className="scene-pines" viewBox="0 0 185 145">
    {[ [1, 12, 1.02], [45, 48, .76], [112, 65, .56] ].map(([x, y, scale]) =>
      <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + scale + ')'} fill="currentColor">
        <path d="M45 139Q52 106 49 83Q45 58 54 17L56 18Q51 54 54 78Q61 109 52 139Z"/>
        {[ [54, 18, .42], [52, 33, .64], [51, 50, .86], [52, 69, 1] ].map(([bx, by, k]) =>
          <path key={by} transform={'translate(' + bx + ' ' + by + ') scale(' + k + ')'}
            d="M-42 6Q-33 2 -29 -5L-30 -1Q-22 -5 -18 -12L-18 -7Q-10 -9 -5 -17L-4 -11L1 -21L4 -11Q12 -4 18 -6L16 -9Q24 -2 35 0Q23 5 11 1Q0 16 -18 17L-18 14Q-12 12 -5 5Q-19 9 -27 6Z"/>)}
      </g>)}
  </svg>
}

const SceneTerrain = memo(function SceneTerrain({ kind }: { kind: Terrain }) {
  const sea = kind === 'tidal-sea', snow = kind === 'snow-river'
  const cuts = sea ? 10 : kind === 'bamboo-hills' ? 4 : 13
  return <>
    <svg className="scene-illustration" width="100%" height="100%" viewBox="0 0 1440 680" preserveAspectRatio="none">
      {[0, 1, 2, 3].map(layer => {
        const ridge = contour(kind, layer, 0)
        return <g key={layer} className={sea ? 'scene-wave' : undefined} style={{ animationDelay: -layer * 6 + 's' }}>
          <path d={ridge + ' V' + height + ' H-40 Z'}
            fill={'color-mix(in srgb, var(--scene-' + (sea ? 'water' : 'land') + ') ' + (90 - layer * 19) + '%, var(--scene-start))'}
            fillOpacity={sea ? .32 : 1}/>
          <path d={ridge} fill="none" stroke="var(--scene-accent)" strokeOpacity={snow ? .55 - layer * .08 : .33}
            strokeWidth={snow ? 1.6 : 1} vectorEffect="non-scaling-stroke"/>
          {Array.from({ length: cuts }, (_, cut) => <path key={cut} d={contour(kind, layer, cut + 1)}
            fill="none" stroke="var(--scene-accent)" strokeOpacity={cut % 4 === 0 ? .24 : .12}
            strokeWidth={cut % 4 === 0 ? .85 : .56} vectorEffect="non-scaling-stroke"/>)}
        </g>
      })}
      {snow && <g>
        <path d="M0 465Q400 458 780 466T1440 462V680H0Z" fill="var(--scene-water)"/>
        {Array.from({ length: 34 }, (_, i) => {
          const x = (i * 223) % width, y = 469 + (i * 31) % 138, length = 23 + (i * 17) % 122
          return <path key={i} d={'M' + x + ' ' + y + 'q' + length / 2 + ' -2 ' + length + ' 0'}
            fill="none" stroke="var(--scene-accent)" strokeWidth=".9" opacity=".23"/>
        })}
      </g>}
    </svg>
    {snow && <Skiff/>}
    {kind === 'bamboo-hills' && <Bamboo/>}
    {kind === 'pine-ridges' && <Pines/>}
  </>
})

function Celestial({ kind }: { kind: PoetryScene['celestialType'] }) {
  return <div className={'scene-celestial ' + kind}>
    {kind === 'overcast' ? <div className="cloud-light"/> : <div className="moon-disc"/>}
    {kind === 'sea-moon' && <svg className="moon-reflection" viewBox="0 0 160 110" preserveAspectRatio="none">
      {Array.from({ length: 22 }, (_, i) => {
        const middle = 80 + Math.sin(i * 2.3) * (3 + i * .7)
        const radius = (6 + i * 2) * (.7 + .3 * Math.cos(i * 4))
        return <ellipse key={i} cx={middle} cy={i * 5 + 1} rx={radius} ry={.7 + i * .025} opacity={.76 - i * .024}/>
      })}
    </svg>}
  </div>
}

export const DynamicSceneBackdrop = memo(function DynamicSceneBackdrop({ scene, current, entering }: {
  scene: PoetryScene; current: boolean; entering: boolean
}) {
  const root = useRef<HTMLDivElement>(null), terrain = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!current) return
    const panel = root.current!, ground = terrain.current!
    const particles = createSceneParticles(canvas.current!, scene)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    function move(e: PointerEvent) {
      if (e.pointerType !== 'mouse') return
      const offset = (n: number, limit: number) => Math.max(-1, Math.min(1, 2 * n / limit - 1)) * 8
      ground.style.transform = 'translate(' + offset(e.clientX, innerWidth) + 'px,' + offset(e.clientY, innerHeight) + 'px)'
    }
    function reset() { ground.style.transform = '' }
    function outside(e: PointerEvent) { if (!e.relatedTarget) reset() }
    function sync() {
      const moving = !document.hidden && !reduced.matches
      panel.dataset.motion = moving ? 'playing' : 'paused'
      particles.setMotion(document.hidden ? 'paused' : moving ? 'playing' : 'still')
      if (moving) {
        window.addEventListener('pointermove', move, { passive: true })
        window.addEventListener('pointerout', outside)
      } else {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerout', outside)
        reset()
      }
    }
    sync()
    reduced.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      particles.dispose()
      panel.dataset.motion = 'paused'
      reduced.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerout', outside)
    }
  }, [scene, current])
  const p = scene.palette
  const colors = { '--scene-start': p.skyStart, '--scene-end': p.skyEnd, '--scene-land': p.land,
    '--scene-water': p.water, '--scene-glow': p.glow, '--scene-accent': p.accent } as CSSProperties
  return <div ref={root} className={'scene-backdrop' + (entering ? ' scene-arriving' : '')}
    data-scene={scene.id} style={colors} aria-hidden="true">
    <div className="scene-sky"/>
    <Celestial kind={scene.celestialType}/>
    <div className="scene-terrain" ref={terrain}><div className="terrain-drift"><SceneTerrain kind={scene.terrainType}/></div></div>
    <canvas ref={canvas} className="scene-particles"/>
  </div>
})
