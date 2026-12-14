export type FieldValue = string | number | string[] | null
export type Fields = Record<string, FieldValue>
export type Poem = { title: string; author: string; dynasty: string; genre: string; original_text: string }
export type Example = Poem & { id: string }
export type Requirements = {
  music_style: string
  mood: string
  vocal_preference: string
  instruments: string[]
  other_requirements: string
  must_keep: string[]
  must_avoid: string[]
  lyrics_mode: 'verbatim' | 'expand'
  vocal_language: string
  audio_duration: number
}
export type Source = { poem: Poem; user_requirements: Requirements }
export type Plan = Source & {
  literary_analysis: Fields
  music_plan: Fields
  lyrics_plan: {
    lyrics_mode: 'verbatim' | 'expand' | 'edited'
    original_text: string
    singing_lyrics: string
    additions: string[]
  }
  generation_spec: {
    caption: string
    lyrics: string
    vocal_language: string
    audio_duration: number
    provider_parameters: Record<string, unknown>
  }
  locked_fields: string[]
  field_provenance: Record<string, string>
}
export type Diff = { path: string; before: FieldValue; after: FieldValue }
export type Version = {
  id: string
  number: number
  kind: string
  parent: string | null
  confirmed: boolean
  created: string
  note: {
    summary: string
    reason?: string
    instruction?: string
    diff?: Diff[]
    skipped?: string[]
    unmet?: string[]
    conflicts?: string[]
    mode?: string
    provider?: string
    payload?: Record<string, unknown>
    locks_before?: string[]
    locks_after?: string[]
  }
}
export type RecordVersion = Version & { plan: Plan; display_caption?: string }
export type Job = {
  id: string
  version_id: string
  mode: string
  state: string
  model: string
  created: string
  finished: string | null
  error: string
  payload: Record<string, unknown>
  asset_id: string | null
  result: Record<string, unknown>
}
export type Project = {
  id: string
  poem: Poem
  head: string | null
  state: string
  created: string
  updated: string
  error: string
  style: string
  confirmed: boolean
  studio?: boolean
  saved_takes?: { id: string; title: string; number: number; created: string }[]
}
export type Detail = Project & {
  source: Source
  current: RecordVersion | null
  versions: Version[]
  jobs: Job[]
}
export type Services = {
  llm_mode: string
  llm_model: string
  llm_notice: string
  ace_mode: string
  ace_enabled: boolean
  ace_online: boolean
  ace_busy: boolean
  ace_model: string
  creative: boolean
}
export function musicConnection(s: Services | null, generating = false) {
  if (!s) return 'checking'
  if (!s.ace_enabled) return 'disabled'
  if (s.ace_mode === 'mock') return 'mock'
  if (generating || s.ace_busy) return s.ace_online ? 'busy' : 'waiting'
  return s.ace_online ? 'ready' : 'offline'
}
export const connectionNames = {
  checking: '检查连接', disabled: '音乐服务已停用', mock: '音乐演示',
  busy: '本地作曲中', waiting: '等待音乐服务响应', ready: '本地作曲就绪', offline: '本地音乐离线',
}
export function durationLabel(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
export type Recent = {
  id: string
  project_id: string
  title: string
  mode: string
  state: string
  created: string
}
export type Sample = {
  code: string
  state: string
  asset_id: string | null
  mode: string
  error: string
  scores: number[] | null
  condition?: string
}
export type Study = {
  id: string
  project_id: string
  revealed: boolean
  dimensions: string[]
  samples: Sample[]
}
export type StudyList = { id: string; project_id: string; created: string; title: string; rated: number }
export const statuses: Record<string, string> = {
  EMPTY: '诗稿已存',
  ANALYZING: '正在解析',
  PLAN_READY: '规划就绪',
  EDITING: '编辑中',
  REVISING: '正在修改',
  CONFIRMED: '规划已确认',
  GENERATING: '生成中',
  COMPLETED: '已完成',
  FAILED: '待重试',
  QUEUED: '等待生成',
  SUBMITTING: '正在提交',
  RUNNING: '生成中',
  CANCELLED: '已取消',
}
export const fieldNames: Record<string, string> = {
  summary: '诗意概述',
  themes: '文学主题',
  imagery: '核心意象',
  emotion_primary: '情感基调',
  emotion_secondary: '次要情感',
  emotion_arc: '情感发展',
  rhetorical_features: '文学表达',
  cultural_context: '文化背景',
  uncertainties: '待核实之处',
  genre: '音乐风格',
  style_description: '风格说明',
  mood: '音乐情绪',
  bpm: '速度 BPM',
  key_scale: '调式',
  time_signature: '拍号',
  instruments: '配器',
  vocal_style: '演唱方式',
  melody_direction: '旋律方向',
  rhythm_description: '节奏设计',
  dynamics: '力度变化',
  song_structure: '音乐结构',
  emotion_mapping: '诗乐对应',
  production_notes: '编曲要求',
  lyrics_mode: '歌词处理',
  additions: '新增歌词',
  audio_duration: '时长（秒）',
  vocal_language: '演唱语言',
}
export const display = (v: FieldValue) => (Array.isArray(v) ? v.join('、') : String(v ?? ''))
export const fieldName = (p: string) => fieldNames[p.split('.').pop()!] ?? p
export const date = (s: string) =>
  new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(s))
export const blankPoem: Poem = { title: '', author: '', dynasty: '', genre: '', original_text: '' }
export const defaults: Requirements = {
  music_style: '',
  mood: '',
  vocal_preference: '',
  instruments: [],
  other_requirements: '',
  must_keep: [],
  must_avoid: [],
  lyrics_mode: 'verbatim',
  vocal_language: 'zh',
  audio_duration: 30,
}
export const languages: Record<string, string> = {
  zh: '中文',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  yue: '粤语',
}
export const editable = (p: Plan): Record<string, FieldValue> =>
  Object.fromEntries([
    ...Object.entries(p.literary_analysis).map(([k, v]) => ['literary_analysis.' + k, v]),
    ...Object.entries(p.music_plan).map(([k, v]) => ['music_plan.' + k, v]),
    ['lyrics_plan.lyrics_mode', p.lyrics_plan.lyrics_mode],
    ['lyrics_plan.additions', p.lyrics_plan.additions],
    ['generation_spec.audio_duration', p.generation_spec.audio_duration],
    ['generation_spec.vocal_language', p.generation_spec.vocal_language],
  ])
