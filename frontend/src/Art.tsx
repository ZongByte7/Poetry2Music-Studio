import { useEffect, useRef } from 'react'

// An original contour engraving. Each edition varies the ridgelines and sky.
export function Landscape({ edition = 0, mini = false, poster = false }: { edition?: number; mini?: boolean; poster?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const paint = () => {
      const box = canvas.getBoundingClientRect()
      if (!box.width || !box.height) return
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.ceil(box.width * ratio)
      canvas.height = Math.ceil(box.height * ratio)
      const ctx = canvas.getContext('2d')!
      const w = box.width,
        h = box.height
      ctx.scale(ratio, ratio)
      const palettes = [
        ['#231a32', '#5c405c', '#aa8491', '#e7ba9e', '#ceb1c3'],
        ['#191d38', '#423e67', '#8580a8', '#e7c9bb', '#b7acd5'],
        ['#282236', '#62526a', '#9c899a', '#e8d7bd', '#c9bacd'],
        ['#262032', '#503448', '#a56678', '#edb899', '#cd93a4'],
      ]
      const [skyA, skyB, stone, moon, edge] = poster
        ? ['#120f18', '#403044', '#544154', '#efcfb6', '#b593ab']
        : palettes[edition % 4]
      const sky = ctx.createLinearGradient(0, 0, w * 0.7, h)
      sky.addColorStop(0, skyA)
      sky.addColorStop(1, skyB)
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, w, h)
      let seed = 787 + edition * 317
      const random = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 4294967296
      }
      const dx = w * (poster ? 0.82 : mini ? 0.71 : 0.745),
        dy = h * (poster ? 0.24 : mini ? 0.26 : 0.255),
        radius = poster ? Math.min(w * 0.045, h * 0.047) : Math.min(w * (mini ? 0.128 : 0.059), h * 0.23)
      const glow = ctx.createRadialGradient(dx, dy, radius * 0.7, dx, dy, radius * 2.9)
      glow.addColorStop(0, moon + '38')
      glow.addColorStop(1, moon + '00')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = moon
      ctx.beginPath()
      ctx.arc(dx, dy, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.save()
      ctx.clip()
      if (poster) {
        for (let n = 0; n < 34; n++) {
          const x = dx + (random() * 2 - 1) * radius, y = dy + (random() * 2 - 1) * radius
          const r = (0.045 + random() * 0.22) * radius
          const wash = ctx.createRadialGradient(x, y, r * 0.15, x, y, r)
          wash.addColorStop(0, '#9d6c6950')
          wash.addColorStop(1, '#aa797400')
          ctx.fillStyle = wash
          ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
        }
      }
      for (let n = 0; n < (mini ? 80 : 1700); n++) {
        ctx.fillStyle = n % 2 ? '#6140582b' : '#ffeddc3b'
        const x = dx + (random() * 2 - 1) * radius,
          y = dy + (random() * 2 - 1) * radius
        ctx.fillRect(x, y, random() * 2 + 0.4, 0.6)
      }
      ctx.restore()
      for (let n = 0; n < (mini ? 20 : 100); n++) {
        ctx.fillStyle = '#ffe0cd' + (n % 4 ? '55' : '9a')
        ctx.fillRect(random() * w, random() * h * 0.72, random() * 1.1 + 0.45, 0.8)
      }
      const jitter = edition * 0.6
      const sceneWidth = poster ? Math.max(w, h * 1.4) : w
      const ridge = (x: number, i: number) => {
        const t = (x + (sceneWidth - w) * 0.48) / sceneWidth,
          k = i + 1
        return (
          h *
          ((poster ? 0.62 + 0.14 * Math.sin(t * Math.PI) : 0.43) +
            i * (poster ? 0.076 : 0.131) +
            0.066 * Math.sin(t * 8.8 + k * 1.92 + jitter) +
            0.045 * Math.sin(t * 20.3 + k * 2.2) +
            0.024 * Math.sin(t * 43.5 + k * 1.7 + jitter) +
            0.013 * Math.sin(t * 87 + k * 0.8) +
            0.009 * Math.sin(t * 137 + k) +
            (poster ? 0.055 : 0.12) * Math.cos(t * 4.1 + k * 0.5) +
            (poster ? 0.003 * Math.sin(t * 310 + k) + 0.0016 * Math.sin(t * 751 + k) : 0))
        )
      }
      const grounds = poster ? [stone, '#433448', '#35293a', '#29212f', '#1c1823'] : [stone, skyB, '#403449', '#2e273a', '#211c2d']
      for (let i = 0; i < 5; i++) {
        const step = mini ? 2 : 3
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w + step; x += step) ctx.lineTo(x, ridge(x, i))
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fillStyle = grounds[i]
        ctx.fill()
        ctx.save()
        ctx.clip()
        // The parallel cuts follow rock strata and fold across the peaks.
        for (let j = 0; j < (mini ? 22 : 76); j++) {
          ctx.beginPath()
          for (let x = -step; x <= w + step; x += step) {
            const t = x / w,
              depth = j / (mini ? 22 : 76)
            const y =
              ridge(x + Math.sin(t * 6 + i + depth * 2) * depth * w * 0.09, i) +
              j * (mini ? 1.55 : 2.8) +
              depth * h * 0.09 * Math.sin(t * 18 + j * 0.024 + i)
            if (x === -step) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = poster ? edge + (j % 7 === 0 ? '75' : '40') : i === 0 ? '#49364d77' : edge + (j % 7 === 0 ? '9b' : '6b')
          ctx.lineWidth = j % 7 === 0 ? 0.85 : 0.56
          ctx.stroke()
        }
        ctx.restore()
        if (poster && i < 3) {
          const mist = ctx.createLinearGradient(0, h * (0.55 + i * 0.075), 0, h * (0.89 + i * 0.055))
          mist.addColorStop(0, '#a0859e00')
          mist.addColorStop(0.74, '#b196ab20')
          mist.addColorStop(1, '#a0859e00')
          ctx.fillStyle = mist
          ctx.fillRect(0, h * 0.55, w, h * 0.45)
        }
      }
      for (let j = 0; j < (mini ? 80 : 1700); j++) {
        ctx.fillStyle = j % 2 ? '#f9d4c514' : '#18101d1c'
        ctx.fillRect(random() * w, random() * h, 1, 0.8)
      }
    }
    const resize = new ResizeObserver(paint)
    resize.observe(canvas)
    paint()
    return () => resize.disconnect()
  }, [edition, mini, poster])
  return <canvas className="landscape" ref={ref} aria-hidden="true" />
}
