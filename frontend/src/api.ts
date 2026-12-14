import { useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new ApiError(
      typeof error?.detail === 'string'
        ? error.detail
        : Array.isArray(error?.detail)
          ? '填写内容不符合要求，请检查字段的格式与长度。'
          : '工作室暂时无法连接，请检查本地服务。',
      response.status,
    )
  }
  return response.status === 204 ? (undefined as T) : response.json()
}
export const go = (path: string) => {
  window.location.hash = '/' + path
}
export function useRoute() {
  const path = () => window.location.hash.replace(/^#\/?/, '')
  const [route, setRoute] = useState(path)
  useEffect(() => {
    const change = () => {
      const render = () => {
        flushSync(() => setRoute(path()))
        if (path()) window.scrollTo(0, 0)
        document.getElementById('studio-main')?.focus({ preventScroll: true })
      }
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.startViewTransition(render)
      } else render()
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  return route.split('/')
}
export function useResource<T>(path: string, interval = 0) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState('')
  const load = useCallback(async () => {
    const value = await api<T>(path)
    setData(value)
    setError('')
    return value
  }, [path])
  useEffect(() => {
    let alive = true
    const fetchData = async () => {
      try {
        const value = await api<T>(path)
        if (alive) {
          setData(value)
          setError('')
        }
      } catch (e) {
        if (alive) setError((e as Error).message)
      }
    }
    setData(null)
    setError('')
    void fetchData()
    const timer = interval ? window.setInterval(fetchData, interval) : undefined
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [path, interval])
  return { data, setData, error, load }
}
export function useAction() {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('')
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return { busy, error, run, setError }
}
