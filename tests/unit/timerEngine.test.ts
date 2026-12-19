import { describe, expect, it } from 'vitest'
import {
  DriftFreeTimerEngine,
  normalizeFocusStatsForDay,
  recordFocusCompletion
} from '../../src/main/notesTimerService'
import { DEFAULT_FOCUS_STATS } from '@shared/types'
import {
  formatCountdownMs,
  formatDurationSeconds,
  formatFileSize,
  isValidHttpUrl,
  parseChecklistLines,
  toggleChecklistLine
} from '@shared/formatters'

describe('無漂移倒數計時引擎（DriftFreeTimerEngine）', () => {
  it('即使 tick 間隔極度不均或發生長時間休眠跳躍，倒數剩餘時間仍零漂移', () => {
    let now = 1_700_000_000_000
    const engine = new DriftFreeTimerEngine(() => now)

    engine.start(60_000, '專注測試')
    expect(engine.getState().status).toBe('running')
    expect(engine.getState().remainingMs).toBe(60_000)

    // 模擬不規則間隔跳動（350ms -> +12_650ms -> +46_999ms）
    now += 350
    expect(engine.tick().state.remainingMs).toBe(59_650)

    now += 12_650
    expect(engine.tick().state.remainingMs).toBe(47_000)

    now += 46_999
    const almost = engine.tick()
    expect(almost.completedNow).toBe(false)
    expect(almost.state.remainingMs).toBe(1)

    now += 1
    const done = engine.tick()
    expect(done.completedNow).toBe(true)
    expect(done.state.status).toBe('completed')
    expect(done.state.remainingMs).toBe(0)
    expect(done.state.completedCount).toBe(1)

    // 完成後再次 tick 不會重複觸發 completedNow
    now += 5_000
    expect(engine.tick().completedNow).toBe(false)
  })

  it('暫停期間經過的時間不得消耗剩餘秒數，繼續後精準接續', () => {
    let now = 100_000
    const engine = new DriftFreeTimerEngine(() => now)

    engine.start(30_000, '休息一下')
    now += 10_000
    const paused = engine.pause()
    expect(paused.status).toBe('paused')
    expect(paused.remainingMs).toBe(20_000)
    expect(paused.targetEndMs).toBeNull()

    // 暫停長達 5 分鐘
    now += 300_000
    expect(engine.getState().remainingMs).toBe(20_000)

    const resumed = engine.resume()
    expect(resumed.status).toBe('running')
    expect(resumed.targetEndMs).toBe(now + 20_000)

    now += 19_500
    expect(engine.tick().state.remainingMs).toBe(500)

    now += 500
    const finished = engine.tick()
    expect(finished.completedNow).toBe(true)
    expect(finished.state.status).toBe('completed')
  })

  it('重設應回到 idle 狀態並還原原始總時長', () => {
    let now = 50_000
    const engine = new DriftFreeTimerEngine(() => now)

    engine.start(15 * 60_000)
    now += 45_000
    engine.tick()
    const resetState = engine.reset()

    expect(resetState.status).toBe('idle')
    expect(resetState.remainingMs).toBe(15 * 60_000)
    expect(resetState.targetEndMs).toBeNull()
  })

  it('本機專注統計應正確累計今日與總分鐘數、跨日連續天數與中斷重設', () => {
    const day1 = new Date('2026-12-19T10:00:00').getTime()
    const day2 = new Date('2026-12-20T09:30:00').getTime()
    const day4 = new Date('2026-12-22T14:00:00').getTime()

    const s1 = recordFocusCompletion(DEFAULT_FOCUS_STATS, 25 * 60_000, day1)
    expect(s1.todaySessions).toBe(1)
    expect(s1.todayFocusMinutes).toBe(25)
    expect(s1.streakDays).toBe(1)

    const s2 = recordFocusCompletion(s1, 15 * 60_000, day1 + 3_600_000)
    expect(s2.todaySessions).toBe(2)
    expect(s2.todayFocusMinutes).toBe(40)
    expect(s2.streakDays).toBe(1)

    // 隔天完成應讓連續天數推進為 2，並歸零今日重算
    const s3 = recordFocusCompletion(s2, 25 * 60_000, day2)
    expect(s3.todaySessions).toBe(1)
    expect(s3.todayFocusMinutes).toBe(25)
    expect(s3.totalSessions).toBe(3)
    expect(s3.totalFocusMinutes).toBe(65)
    expect(s3.streakDays).toBe(2)

    // 跳過一天以上未專注 -> 校正後連續天數歸零，再完成則重新起算為 1
    const normalizedGap = normalizeFocusStatsForDay(s3, day4)
    expect(normalizedGap.todaySessions).toBe(0)
    expect(normalizedGap.streakDays).toBe(0)

    const s4 = recordFocusCompletion(s3, 5 * 60_000, day4)
    expect(s4.streakDays).toBe(1)
    expect(s4.totalSessions).toBe(4)
  })
})

describe('共用格式化與待辦清單工具', () => {
  it('正確格式化倒數時間、秒數與檔案大小', () => {
    expect(formatDurationSeconds(64)).toBe('01:04')
    expect(formatDurationSeconds(3665)).toBe('1:01:05')
    expect(formatCountdownMs(1_200)).toBe('00:02')
    expect(formatCountdownMs(0)).toBe('00:00')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2.0 KB')
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('正確驗證 HTTP/HTTPS 網址並拒絕非網頁協定', () => {
    expect(isValidHttpUrl('https://example.com/path?a=1')).toBe(true)
    expect(isValidHttpUrl('http://localhost:3000')).toBe(true)
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isValidHttpUrl('這是一段中文文字')).toBe(false)
  })

  it('正確解析並切換便利貼核取方塊行', () => {
    const content = '一般標題\n- [ ] 寄出週報\n- [x] 整理簡報'
    const parsed = parseChecklistLines(content)
    expect(parsed[0].isChecklist).toBe(false)
    expect(parsed[1]).toMatchObject({ isChecklist: true, checked: false, text: '寄出週報' })
    expect(parsed[2]).toMatchObject({ isChecklist: true, checked: true, text: '整理簡報' })

    const toggled = toggleChecklistLine(content, 1)
    expect(toggled).toBe('一般標題\n- [x] 寄出週報\n- [x] 整理簡報')
    expect(toggleChecklistLine(toggled, 2)).toBe('一般標題\n- [x] 寄出週報\n- [ ] 整理簡報')
  })
})
