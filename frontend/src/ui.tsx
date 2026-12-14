import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, AudioLines, ChevronRight, Disc3, X } from 'lucide-react'
import { date, statuses } from './model'
import type { Project } from './model'
import { Landscape } from './Art'
import { go } from './api'

export function Mark({ onHome }: { onHome?: () => void }) {
  return (
    <a className="brand" href="#/" aria-label="诗乐工坊首页" onClick={e => {
      if (onHome && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onHome() }
    }}>
      <span className="mark">
        <AudioLines size={23} />
      </span>
      <span>
        <b>诗乐工坊</b>
        <small>POETRY2MUSIC STUDIO</small>
      </span>
    </a>
  )
}
export function Heading({
  title,
  caption,
  children,
}: {
  title: string
  caption?: string
  children?: ReactNode
}) {
  return (
    <header className="page-heading">
      <div>
        {caption && <p className="eyebrow">{caption}</p>}
        <h1>{title}</h1>
      </div>
      <div className="actions">{children}</div>
    </header>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-disc">
        <Disc3 />
      </span>
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  )
}
export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null
}
export function Status({ value }: { value: string }) {
  return (
    <span className={'status s-' + value}>
      <i />
      {statuses[value] || value}
    </span>
  )
}
export function More({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a className="text-link" href={'#/' + to}>
      {children}
      <ArrowUpRight size={14} />
    </a>
  )
}
export function Rows({ items }: { items: Project[] }) {
  return (
    <div className="rows">
      {items.map((p, i) => (
        <button className="work-row" key={p.id} onClick={() => go('project/' + p.id)}>
          <span className="mini-cover">
            <Landscape edition={i} mini />
          </span>
          <span className="row-title">
            <strong>{p.poem.title}</strong>
            <small>{[p.poem.author, p.style].filter(Boolean).join(' · ') || '自选诗稿'}</small>
          </span>
          <span className="row-time">{date(p.updated)}</span>
          <Status value={p.state} />
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  )
}
export function Dialog({
  title,
  onClose,
  children,
  className,
  busy = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={ref} className={className} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
      <div className="section-head">
        <h2>{title}</h2>
        <button type="button" className="dialog-close" disabled={busy} onClick={onClose}>
          <X size={15} aria-hidden="true" />关闭
        </button>
      </div>
      {children}
    </dialog>
  )
}
