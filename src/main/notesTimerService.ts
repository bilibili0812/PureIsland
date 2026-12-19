import { randomUUID } from 'crypto'
import { join } from 'path'
import {
  DEFAULT_FOCUS_STATS,
  DEFAULT_TIMER_STATE,
  FocusStatsSchema,
  NotesStateSchema,
  getLocalDateKey,
  type FocusStats,
  type NoteItem,
  type NotesState,
  type TimerState
} from '@shared/types'
import { atomicWriteJson, readValidatedJson } from './storage'

/**
 * 依當地日期校正專注統計（跨日自動歸零「今日」並正確維繫或重設連續天數）
 */
export function normalizeFocusStatsForDay(
  stats: FocusStats,
  nowMs: number = Date.now()
): FocusStats {
  const todayKey = getLocalDateKey(nowMs)
  const yesterdayKey = getLocalDateKey(nowMs - 24 * 60 * 60 * 1000)

  const streakStillAlive =
    stats.lastFocusDateKey === todayKey || stats.lastFocusDateKey === yesterdayKey

  if (stats.todayDateKey === todayKey) {
    return {
      ...stats,
      streakDays: streakStillAlive ? stats.streakDays : 0
    }
  }

  return {
    ...stats,
    todayDateKey: todayKey,
    todaySessions: 0,
    todayFocusMinutes: 0,
    streakDays: streakStillAlive ? stats.streakDays : 0
  }
}

/**
 * 紀錄一次專注倒數完成至本機統計資料（純函式，可供單元測試）
 */
export function recordFocusCompletion(
  currentStats: FocusStats,
  durationMs: number,
  nowMs: number = Date.now()
): FocusStats {
  const normalized = normalizeFocusStatsForDay(currentStats, nowMs)
  const todayKey = normalized.todayDateKey
  const yesterdayKey = getLocalDateKey(nowMs - 24 * 60 * 60 * 1000)
  const earnedMinutes = Math.max(1, Math.round(durationMs / 60_000))

  let nextStreak = normalized.streakDays
  if (normalized.lastFocusDateKey === todayKey) {
    nextStreak = Math.max(1, normalized.streakDays)
  } else if (normalized.lastFocusDateKey === yesterdayKey) {
    nextStreak = normalized.streakDays + 1
  } else {
    nextStreak = 1
  }

  return {
    version: 1,
    todayDateKey: todayKey,
    todaySessions: normalized.todaySessions + 1,
    todayFocusMinutes: normalized.todayFocusMinutes + earnedMinutes,
    totalSessions: normalized.totalSessions + 1,
    totalFocusMinutes: normalized.totalFocusMinutes + earnedMinutes,
    streakDays: nextStreak,
    lastFocusDateKey: todayKey
  }
}

/**
 * 基於系統時間戳記（nowFn 差值）的無漂移倒數計時核心（純類別，可獨立單元測試）
 */
export class DriftFreeTimerEngine {
  private readonly nowFn: () => number
  private state: TimerState

  constructor(nowFn: () => number = () => Date.now(), initial?: Partial<TimerState>) {
    this.nowFn = nowFn
    this.state = {
      ...DEFAULT_TIMER_STATE,
      focusStats: normalizeFocusStatsForDay(
        initial?.focusStats ?? DEFAULT_FOCUS_STATS,
        this.nowFn()
      ),
      ...initial
    }
  }

  public setFocusStats(stats: FocusStats): void {
    this.state = {
      ...this.state,
      focusStats: normalizeFocusStatsForDay(stats, this.nowFn())
    }
  }

  public getState(): TimerState {
    const normalizedStats = normalizeFocusStatsForDay(this.state.focusStats, this.nowFn())
    if (this.state.status === 'running' && this.state.targetEndMs !== null) {
      const remainingMs = Math.max(0, Math.round(this.state.targetEndMs - this.nowFn()))
      return {
        ...this.state,
        remainingMs,
        focusStats: normalizedStats
      }
    }
    return {
      ...this.state,
      focusStats: normalizedStats
    }
  }

  public start(durationMs: number, label = ''): TimerState {
    const safeDuration = Math.max(1_000, Math.round(durationMs))
    const now = this.nowFn()
    this.state = {
      ...this.state,
      status: 'running',
      label: label.trim(),
      totalDurationMs: safeDuration,
      remainingMs: safeDuration,
      targetEndMs: now + safeDuration
    }
    return this.getState()
  }

  public pause(): TimerState {
    if (this.state.status !== 'running' || this.state.targetEndMs === null) {
      return this.getState()
    }
    const remainingMs = Math.max(0, Math.round(this.state.targetEndMs - this.nowFn()))
    if (remainingMs === 0) {
      return this.completeNow()
    }
    this.state = {
      ...this.state,
      status: 'paused',
      remainingMs,
      targetEndMs: null
    }
    return this.getState()
  }

  public resume(): TimerState {
    if (this.state.status !== 'paused' || this.state.remainingMs <= 0) {
      return this.getState()
    }
    const now = this.nowFn()
    this.state = {
      ...this.state,
      status: 'running',
      targetEndMs: now + this.state.remainingMs
    }
    return this.getState()
  }

  public reset(): TimerState {
    const baseDuration =
      this.state.totalDurationMs > 0
        ? this.state.totalDurationMs
        : DEFAULT_TIMER_STATE.totalDurationMs
    this.state = {
      ...this.state,
      status: 'idle',
      remainingMs: baseDuration,
      targetEndMs: null
    }
    return this.getState()
  }

  public tick(): { completedNow: boolean; state: TimerState } {
    if (this.state.status !== 'running' || this.state.targetEndMs === null) {
      return { completedNow: false, state: this.getState() }
    }
    const remainingMs = Math.max(0, Math.round(this.state.targetEndMs - this.nowFn()))
    if (remainingMs <= 0) {
      return { completedNow: true, state: this.completeNow() }
    }
    this.state = {
      ...this.state,
      remainingMs
    }
    return { completedNow: false, state: this.getState() }
  }

  private completeNow(): TimerState {
    const now = this.nowFn()
    const nextFocusStats = recordFocusCompletion(
      this.state.focusStats,
      this.state.totalDurationMs,
      now
    )
    this.state = {
      ...this.state,
      status: 'completed',
      remainingMs: 0,
      targetEndMs: null,
      completedCount: this.state.completedCount + 1,
      lastCompletedAt: now,
      focusStats: nextFocusStats
    }
    return this.getState()
  }
}

function createDefaultNotesState(): NotesState {
  const now = Date.now()
  const starterId = randomUUID()
  return {
    version: 1,
    activeNoteId: starterId,
    notes: [
      {
        id: starterId,
        title: '今日待辦',
        content: [
          '- [ ] 拖放常用檔案到暫存架快速中轉',
          '- [ ] 滑鼠停留在收合膠囊滾動滾輪可直調系統音量',
          '- [x] 啟動 PureIsland 開始專注工作'
        ].join('\n'),
        createdAt: now,
        updatedAt: now
      }
    ]
  }
}

export interface NotesTimerServiceOptions {
  userDataDir: string
  onTimerUpdated?: (state: TimerState) => void
  onTimerCompleted?: (state: TimerState) => void
}

export class NotesTimerService {
  private readonly notesPath: string
  private readonly focusStatsPath: string
  private readonly onTimerUpdated?: (state: TimerState) => void
  private readonly onTimerCompleted?: (state: TimerState) => void
  private notesState: NotesState = createDefaultNotesState()
  private readonly timerEngine = new DriftFreeTimerEngine()
  private tickInterval: NodeJS.Timeout | null = null

  constructor(options: NotesTimerServiceOptions) {
    this.notesPath = join(options.userDataDir, 'notes.json')
    this.focusStatsPath = join(options.userDataDir, 'focus-stats.json')
    this.onTimerUpdated = options.onTimerUpdated
    this.onTimerCompleted = options.onTimerCompleted
  }

  public async init(): Promise<void> {
    const { data } = await readValidatedJson<NotesState>(
      this.notesPath,
      NotesStateSchema,
      createDefaultNotesState
    )
    const hasActive = data.notes.some((n) => n.id === data.activeNoteId)
    this.notesState = hasActive
      ? data
      : {
          ...data,
          activeNoteId: data.notes[0].id
        }

    const { data: focusStats } = await readValidatedJson<FocusStats>(
      this.focusStatsPath,
      FocusStatsSchema,
      () => ({ ...DEFAULT_FOCUS_STATS, todayDateKey: getLocalDateKey() })
    )
    this.timerEngine.setFocusStats(focusStats)
  }

  public getNotesState(): NotesState {
    return {
      version: 1,
      activeNoteId: this.notesState.activeNoteId,
      notes: this.notesState.notes.map((n) => ({ ...n }))
    }
  }

  public async createNote(title?: string): Promise<NotesState> {
    const now = Date.now()
    const index = this.notesState.notes.length + 1
    const newNote: NoteItem = {
      id: randomUUID(),
      title: title?.trim() || `便利貼 ${index}`,
      content: '',
      createdAt: now,
      updatedAt: now
    }
    this.notesState = {
      version: 1,
      activeNoteId: newNote.id,
      notes: [newNote, ...this.notesState.notes]
    }
    await this.persistNotes()
    return this.getNotesState()
  }

  public async updateNote(payload: {
    id: string
    title?: string
    content?: string
  }): Promise<NotesState> {
    const now = Date.now()
    let found = false
    const updatedNotes = this.notesState.notes.map((note) => {
      if (note.id !== payload.id) return note
      found = true
      return {
        ...note,
        title: payload.title !== undefined ? payload.title.trim() || note.title : note.title,
        content: payload.content !== undefined ? payload.content : note.content,
        updatedAt: now
      }
    })

    if (found) {
      this.notesState = {
        ...this.notesState,
        notes: updatedNotes
      }
      await this.persistNotes()
    }
    return this.getNotesState()
  }

  public async deleteNote(id: string): Promise<NotesState> {
    const remaining = this.notesState.notes.filter((n) => n.id !== id)
    if (remaining.length === 0) {
      const now = Date.now()
      const fresh: NoteItem = {
        id: randomUUID(),
        title: '未命名便利貼',
        content: '',
        createdAt: now,
        updatedAt: now
      }
      this.notesState = {
        version: 1,
        activeNoteId: fresh.id,
        notes: [fresh]
      }
    } else {
      const nextActive =
        this.notesState.activeNoteId === id ? remaining[0].id : this.notesState.activeNoteId
      this.notesState = {
        version: 1,
        activeNoteId: nextActive,
        notes: remaining
      }
    }
    await this.persistNotes()
    return this.getNotesState()
  }

  public async setActiveNote(id: string): Promise<NotesState> {
    if (this.notesState.notes.some((n) => n.id === id)) {
      this.notesState = {
        ...this.notesState,
        activeNoteId: id
      }
      await this.persistNotes()
    }
    return this.getNotesState()
  }

  /**
   * 供神速指令列「n <內容>」使用：快速追加至目前預設便利貼並原子儲存
   */
  public async quickAppendNote(text: string): Promise<NotesState> {
    const cleaned = text.trim()
    if (!cleaned) return this.getNotesState()
    const active =
      this.notesState.notes.find((n) => n.id === this.notesState.activeNoteId) ??
      this.notesState.notes[0]
    if (!active) {
      return this.createNote(cleaned.slice(0, 24))
    }
    const separator = active.content.trim().length > 0 ? '\n' : ''
    const nextContent = `${active.content}${separator}- [ ] ${cleaned}`
    return this.updateNote({ id: active.id, content: nextContent })
  }

  // ========================
  // 無漂移倒數計時器與專注統計管理
  // ========================

  public getTimerState(): TimerState {
    return this.timerEngine.getState()
  }

  public startTimer(durationMs: number, label = ''): TimerState {
    const next = this.timerEngine.start(durationMs, label)
    this.ensureTicking()
    this.onTimerUpdated?.(next)
    return next
  }

  public pauseTimer(): TimerState {
    const next = this.timerEngine.pause()
    this.stopTicking()
    this.onTimerUpdated?.(next)
    return next
  }

  public resumeTimer(): TimerState {
    const next = this.timerEngine.resume()
    if (next.status === 'running') {
      this.ensureTicking()
    }
    this.onTimerUpdated?.(next)
    return next
  }

  public resetTimer(): TimerState {
    const next = this.timerEngine.reset()
    this.stopTicking()
    this.onTimerUpdated?.(next)
    return next
  }

  public toggleTimer(): TimerState {
    const cur = this.timerEngine.getState()
    if (cur.status === 'running') {
      return this.pauseTimer()
    }
    if (cur.status === 'paused') {
      return this.resumeTimer()
    }
    const duration = cur.totalDurationMs > 0 ? cur.totalDurationMs : 25 * 60 * 1_000
    return this.startTimer(duration, cur.label)
  }

  public destroy(): void {
    this.stopTicking()
  }

  private ensureTicking(): void {
    if (this.tickInterval) return
    this.tickInterval = setInterval(() => {
      const { completedNow, state } = this.timerEngine.tick()
      this.onTimerUpdated?.(state)
      if (completedNow) {
        this.stopTicking()
        void this.persistFocusStats(state.focusStats)
        this.onTimerCompleted?.(state)
      }
    }, 200)
  }

  private stopTicking(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval)
      this.tickInterval = null
    }
  }

  private async persistNotes(): Promise<void> {
    await atomicWriteJson(this.notesPath, this.notesState)
  }

  private async persistFocusStats(stats: FocusStats): Promise<void> {
    await atomicWriteJson(this.focusStatsPath, stats).catch(() => undefined)
  }
}
