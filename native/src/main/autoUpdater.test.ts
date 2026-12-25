// @vitest-environment node
import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  stored: new Map<string, unknown>(),
  idleState: 'active' as 'active' | 'idle' | 'locked',
  notifications: [] as { title: string; body: string; click: () => void }[],
  updater: null as unknown as EventEmitter & {
    quitAndInstall: ReturnType<typeof vi.fn>
    checkForUpdates: ReturnType<typeof vi.fn>
  },
  squirrel: null as unknown as EventEmitter
}))

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.2.6' },
  get autoUpdater() {
    return mock.squirrel
  },
  Notification: class {
    static isSupported = (): boolean => true
    private entry: (typeof mock.notifications)[number]
    constructor(options: { title: string; body: string }) {
      this.entry = { ...options, click: () => {} }
    }
    on = (_event: 'click', listener: () => void): unknown => (this.entry.click = listener)
    show = (): unknown => mock.notifications.push(this.entry)
  },
  powerMonitor: { getSystemIdleState: () => mock.idleState }
}))

vi.mock('electron-updater', () => ({
  default: {
    get autoUpdater() {
      return mock.updater
    }
  }
}))

vi.mock('electron-store', () => ({
  default: class {
    constructor(private options: { defaults: Record<string, unknown> }) {}
    get = (key: string): unknown => mock.stored.get(key) ?? this.options.defaults[key]
    set = (key: string, value: unknown): unknown => mock.stored.set(key, value)
  }
}))

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const realPlatform = process.platform

let windowOpen: boolean
let onUpdateReady: ReturnType<typeof vi.fn<() => void>>

/** Open the app afresh, as after a restart: only what it stored is still there */
async function launchApp(): Promise<typeof import('./autoUpdater')> {
  // Clearing the timers also sets the clock back, which a relaunch doesn't
  const now = Date.now()
  vi.clearAllTimers()
  vi.setSystemTime(now)
  vi.resetModules()
  mock.updater = Object.assign(new EventEmitter(), {
    quitAndInstall: vi.fn(),
    checkForUpdates: vi.fn(async () => null)
  })
  mock.squirrel = new EventEmitter()
  onUpdateReady = vi.fn<() => void>()
  const updater = await import('./autoUpdater')
  updater.setupAutoUpdater({
    onUpdateReady,
    checkAutomatically: () => true,
    canRestart: () => !windowOpen
  })
  return updater
}

function download(version = '1.2.7'): void {
  mock.updater.emit('update-available', { version })
  mock.updater.emit('update-downloaded', { version })
}

function downloadAndUnpack(version = '1.2.7'): void {
  download(version)
  mock.squirrel.emit('update-downloaded')
}

describe('Mac app updates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    mock.stored.clear()
    mock.notifications = []
    mock.idleState = 'active'
    windowOpen = false
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each(['idle', 'locked'] as const)('installs a ready update when the Mac is %s', async (s) => {
    await launchApp()
    downloadAndUnpack()
    vi.advanceTimersByTime(5 * MINUTE)
    expect(mock.updater.quitAndInstall).not.toHaveBeenCalled()

    mock.idleState = s
    vi.advanceTimersByTime(MINUTE)
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('waits until none of its windows is open', async () => {
    await launchApp()
    downloadAndUnpack()
    mock.idleState = 'idle'
    windowOpen = true
    vi.advanceTimersByTime(HOUR)
    expect(mock.updater.quitAndInstall).not.toHaveBeenCalled()

    windowOpen = false
    vi.advanceTimersByTime(MINUTE)
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('is ready only once Squirrel has unpacked the download', async () => {
    const updater = await launchApp()
    mock.idleState = 'idle'
    download()
    vi.advanceTimersByTime(5 * MINUTE)
    expect(updater.isUpdateReady()).toBe(false)
    expect(onUpdateReady).not.toHaveBeenCalled()
    expect(mock.notifications).toEqual([])
    expect(mock.updater.quitAndInstall).not.toHaveBeenCalled()

    mock.squirrel.emit('update-downloaded')
    expect(updater.isUpdateReady()).toBe(true)
    expect(onUpdateReady).toHaveBeenCalledTimes(1)
  })

  it('leaves a version that failed to install alone for a day, but not a newer one', async () => {
    mock.idleState = 'idle'
    await launchApp()
    downloadAndUnpack()
    vi.advanceTimersByTime(MINUTE)
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)

    // The old version opens again
    await launchApp()
    downloadAndUnpack()
    vi.advanceTimersByTime(23 * HOUR)
    expect(mock.updater.quitAndInstall).not.toHaveBeenCalled()
    vi.advanceTimersByTime(HOUR)
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)

    await launchApp()
    downloadAndUnpack('1.2.8')
    vi.advanceTimersByTime(MINUTE)
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('says an update is ready once per version, and installs it on click', async () => {
    await launchApp()
    downloadAndUnpack()
    expect(mock.notifications).toHaveLength(1)
    expect(mock.notifications[0].title).toBe('Tab Application Switcher 1.2.7 is ready')
    mock.notifications[0].click()
    expect(mock.updater.quitAndInstall).toHaveBeenCalledTimes(1)

    await launchApp()
    downloadAndUnpack()
    expect(mock.notifications).toHaveLength(1)

    await launchApp()
    downloadAndUnpack('1.2.8')
    expect(mock.notifications).toHaveLength(2)
  })

  it('checks after launch and hourly until an update is ready, and survives a failed check', async () => {
    await launchApp()
    mock.updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'))
    await vi.advanceTimersByTimeAsync(10 * 1000)
    expect(mock.updater.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(mock.updater.checkForUpdates).toHaveBeenCalledTimes(2)

    downloadAndUnpack()
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(mock.updater.checkForUpdates).toHaveBeenCalledTimes(2)
  })
})
