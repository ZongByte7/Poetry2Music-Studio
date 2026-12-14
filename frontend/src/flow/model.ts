import type { Poem } from '../model'

export type StudioMode = 'live' | 'demo'
export type SessionStatus = 'discussing' | 'planning' | 'generating' | 'completed'
export const statusNames: Record<SessionStatus, string> = {
  discussing: '探讨中', planning: '待确认', generating: '制作中', completed: '已完成',
}
export interface ModelHealthStatus {
  defaultMode: StudioMode
  ready: boolean
  llm1: { ready: boolean; model: string; detail: string }
  llm2: { ready: boolean; model: string; detail: string }
}
export interface PlanParams {
  poem: Poem
  lyrics: string
  auto_refrain?: boolean
  instruments: string[]
  bpm: number | null
  audio_duration: number
  vocal_style: string
  music_style: string
  mood: string
  vocal_language: string
  steps: number
  seed: number | null
}
export interface PlanData { params: PlanParams; prompt: string }
export type RecordedParams = Partial<Pick<PlanParams, 'bpm' | 'instruments' | 'audio_duration' | 'vocal_style' | 'music_style' | 'mood' | 'vocal_language'>>
export interface Recording {
  id: string; state: string; mode: string; version_id: string; created: string; finished: string | null
  asset_id: string | null; progress: number | null; stage: string; waveform: number[]; saved: boolean; error: string
}
export interface TextMessage {
  id: string; type: 'text'; role: 'user' | 'assistant'; content: string; params?: RecordedParams; prompt?: string
}
export interface PlanMessage extends PlanData {
  id: string; type: 'plan_card'; role: 'assistant'; state: 'open' | 'adjusted' | 'confirmed'
  refrain?: { from_seconds: number; lyrics: string }; performance_lyrics?: string
}
export interface GenerationMessage extends PlanData {
  id: string; type: 'generating_pair'; role: 'assistant'; take: Recording
}
export interface ResultMessage extends PlanData {
  id: string; type: 'result_card'; role: 'assistant'; take: Recording; content: string
  performance_lyrics: string
}
export type ChatMessage = TextMessage | PlanMessage | GenerationMessage | ResultMessage
export interface SessionSummary {
  id: string; title: string; author: string; updated: string; status: SessionStatus; mode: StudioMode
}
export interface SessionRecord extends SessionSummary {
  revision: number; reply_pending: boolean; messages: ChatMessage[]; params: Partial<PlanParams>; prompt: string
}
export const activeJob = (state?: string) => ['QUEUED', 'SUBMITTING', 'RUNNING', 'DELIVERING'].includes(state ?? '')
export function cached<T>(key: string): T | null {
  try { return JSON.parse(sessionStorage.getItem('studio:' + key) ?? 'null') as T | null }
  catch { return null }
}
export function remember(key: string, value: unknown) {
  try {
    if (value == null) sessionStorage.removeItem('studio:' + key)
    else sessionStorage.setItem('studio:' + key, JSON.stringify(value))
  } catch { /* The conversation is also saved by the server. */ }
}
