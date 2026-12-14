import type { ParticleType, PoetryScene } from '../data/poetryScenes'

type Motion = 'playing' | 'still' | 'paused'
const limits: Record<ParticleType, number> = { mist: 34, snow: 55, rain: 62, petals: 22, fireflies: 35 }
const wrap = (value: number, span: number) => ((value % span) + span) % span
const circle = Math.PI * 2

function mistBrush(color: string) {
  const brush = document.createElement('canvas')
  brush.width = 128
  brush.height = 32
  const ctx = brush.getContext('2d')!
  ctx.scale(64, 16)
  const gradient = ctx.createRadialGradient(1, 1, 0, 1, 1, 1)
  gradient.addColorStop(0, color)
  gradient.addColorStop(0.53, color + '86')
  gradient.addColorStop(1, color + '00')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 2, 2)
  return brush
}

export function createSceneParticles(canvas: HTMLCanvasElement, { particleType: kind, palette }: PoetryScene) {
  const ctx = canvas.getContext('2d')
  const mist = ctx && kind === 'mist' ? mistBrush(palette.accent) : null
  const seeds = Array.from({ length: limits[kind] }, () => ({
    x: Math.random(), y: Math.random(), depth: Math.random(), phase: Math.random() * circle,
  }))
  let width = 0, height = 0, count = 0, pixelRatio = 1
  let elapsed = 0, lastFrame = 0, frame = 0
  let motion: Motion = 'paused'

  function draw() {
    if (!ctx || !width || !height) return
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = palette.accent
    ctx.strokeStyle = palette.accent
    for (let i = 0; i < count; i++) {
      const p = seeds[i], wave = Math.sin(p.phase + elapsed * .45)
      const size = .55 + p.depth * 1.6
      let x = p.x * width, y = p.y * height
      ctx.beginPath()
      switch (kind) {
        case 'mist':
          if (i < 4 && mist) {
            const breadth = width * (.30 + p.depth * .25)
            x = wrap(x + elapsed * (4 + i), width + breadth) - breadth / 2
            ctx.globalAlpha = .10 + p.depth * .055
            ctx.drawImage(mist, x - breadth / 2, height * (.56 + i * .055), breadth, height * .075)
            continue
          }
          ctx.globalAlpha = .25 + wave * .12
          ctx.arc(x, y * .57, size * .55, 0, circle)
          break
        case 'snow':
          x = wrap(x + elapsed * (3 + p.depth * 5) + wave * (4 + p.depth * 10), width + 8) - 4
          y = wrap(y + elapsed * (7 + p.depth * 17), height + 8) - 4
          ctx.globalAlpha = .15 + p.depth * .36
          ctx.arc(x, y, size, 0, circle)
          break
        case 'rain':
          if (i % 8 === 0) {
            const age = wrap(elapsed * .34 + p.depth, 1)
            ctx.globalAlpha = (1 - age) * .27
            ctx.ellipse(x, height * (.75 + .19 * p.y), 1 + age * 21, .4 + age * 3, 0, 0, circle)
          } else {
            const speed = 65 + p.depth * 85
            x = wrap(x - elapsed * speed * .28, width + 16) - 8
            y = wrap(y + elapsed * speed, height + 24) - 12
            ctx.globalAlpha = .10 + p.depth * .20
            ctx.moveTo(x, y)
            ctx.lineTo(x - 2.2 * size, y + 8 * size)
          }
          ctx.lineWidth = .7
          ctx.stroke()
          continue
        case 'petals': {
          x = wrap(x + elapsed * (4 + p.depth * 6) + wave * 11, width + 18) - 9
          y = wrap(y + elapsed * (5 + p.depth * 9), height + 18) - 9
          ctx.globalAlpha = .30 + p.depth * .32
          ctx.save()
          ctx.translate(x, y)
          ctx.rotate(p.phase + elapsed * (.16 + .18 * p.depth))
          const breadth = size * (.35 + Math.abs(wave))
          ctx.moveTo(-2 * size, 0)
          ctx.quadraticCurveTo(size * .2, -breadth * 2, size * 2, -.4)
          ctx.quadraticCurveTo(size * .35, breadth, -2 * size, 0)
          ctx.restore()
          break
        }
        case 'fireflies':
          x += Math.sin(elapsed * .15 + p.phase) * 9
          ctx.globalAlpha = .17 + (wave + 1) * .19
          if (i % 3 === 0) {
            ctx.ellipse(x, height * (.62 + p.y * .28), 2 + size * 1.8, .7, 0, 0, circle)
          } else {
            y = y * .69 + Math.cos(elapsed * .20 + p.phase) * 6
            ctx.arc(x, y, size * .75, 0, circle)
          }
          break
      }
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  function resize() {
    if (!ctx || motion === 'paused') return
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(window.devicePixelRatio || 1, 1.5)
    if (!w || !h || (w === width && h === height && ratio === pixelRatio)) return
    width = w; height = h; pixelRatio = ratio
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    count = Math.min(seeds.length, Math.max(12, Math.round(seeds.length * Math.sqrt(width * height / 820000))))
    draw()
  }
  function tick(now: number) {
    const delta = now - lastFrame
    if (delta >= 1000 / 30) {
      elapsed += Math.min(delta, 100) / 1000
      lastFrame = now
      draw()
    }
    frame = requestAnimationFrame(tick)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  function setMotion(next: Motion) {
    if (motion === next) return
    motion = next
    cancelAnimationFrame(frame)
    if (!ctx || next === 'paused') return
    resize()
    if (next === 'playing') {
      lastFrame = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  return { setMotion, dispose() { setMotion('paused'); observer.disconnect() } }
}
