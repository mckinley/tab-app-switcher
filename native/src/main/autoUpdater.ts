import pkg from 'electron-updater'
import { app, autoUpdater as nativeUpdater, Notification, powerMonitor } from 'electron'
import Store from 'electron-store'
import type { UpdateStatus } from '@tas/types/updates'

const { autoUpdater } = pkg

/** How long the Mac goes unused before a ready update installs by itself */
const IDLE_SECONDS = 10 * 60
/** How long to leave a version alone after installing it by itself didn't work */
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000

interface UpdateStoreSchema {
  /** The last version the "ready to install" message was shown for */
  notifiedVersion: string
  /** The last version the app tried to install by itself, and when */
  attemptedVersion: string
  attemptedAt: number
}

const store = new Store<UpdateStoreSchema>({
  name: 'updates',
  defaults: { notifiedVersion: '', attemptedVersion: '', attemptedAt: 0 }
})

// Downloaded, and on a Mac also unpacked and checked by macOS's side of the updater (Squirrel),
// so quitting installs it
let updateReady = false
// The version being downloaded or ready to install, once an update is found
let updateVersion: string | null = null
// Kept so its click handler isn't garbage collected while it's on screen
let readyNotification: Notification | null = null

export function isUpdateReady(): boolean {
  return updateReady
}

export function installUpdate(): void {
  autoUpdater.quitAndInstall()
}

/** Updates come from GitHub Releases, which only the installed (packaged) app can use */
function canUpdate(): boolean {
  return process.env.NODE_ENV !== 'development' && app.isPackaged
}

/**
 * Restart into a ready update while nobody is using the Mac. Installing on quit isn't enough: a
 * menu bar app usually only quits when the Mac restarts, and macOS shuts down within half a
 * second of that, before the installer can start. The app would then open as the old version
 * after every restart, with the same update ready again.
 */
function installUpdateIfIdle(canRestart: () => boolean): void {
  if (process.platform !== 'darwin' || !updateReady || !updateVersion) return

  const idleState = powerMonitor.getSystemIdleState(IDLE_SECONDS)
  if ((idleState !== 'idle' && idleState !== 'locked') || !canRestart()) return

  // An install that fails opens the old version again, which would otherwise retry all night
  const triedRecently =
    store.get('attemptedVersion') === updateVersion &&
    Date.now() - store.get('attemptedAt') < RETRY_AFTER_MS
  if (triedRecently) return

  console.log(`Installing update ${updateVersion} while the Mac is idle`)
  store.set('attemptedVersion', updateVersion)
  store.set('attemptedAt', Date.now())
  installUpdate()
}

/** Say that an update is ready, once per version rather than after every launch */
function notifyUpdateReady(version: string): void {
  if (store.get('notifiedVersion') === version || !Notification.isSupported()) return
  store.set('notifiedVersion', version)

  readyNotification = new Notification({
    title: `Tab Application Switcher ${version} is ready`,
    body:
      process.platform === 'darwin'
        ? 'It installs by itself when you’re away from your Mac. Click to restart the app and install it now.'
        : 'It installs when the app quits. Click to restart the app and install it now.'
  })
  readyNotification.on('click', () => installUpdate())
  readyNotification.show()
}

/**
 * Check now (Settings → Check for Updates). A newer version downloads in the background and
 * installs once the Mac is idle, on quit, or right away with installUpdate().
 */
export async function checkForUpdatesNow(): Promise<UpdateStatus> {
  if (!canUpdate()) {
    return { state: 'unavailable', message: 'Updates are only available in the installed app.' }
  }
  if (updateReady && updateVersion) return { state: 'ready', version: updateVersion }

  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.isUpdateAvailable) return { state: 'up-to-date', version: app.getVersion() }
    return { state: 'downloading', version: result.updateInfo.version }
  } catch (error) {
    console.error('Auto-updater error:', error)
    return { state: 'error', message: "Couldn't reach the update server. Try again later." }
  }
}

export function setupAutoUpdater(callbacks: {
  onUpdateReady: () => void
  /** The "Check for updates automatically" setting */
  checkAutomatically: () => boolean
  /** Whether restarting the app would interrupt nothing (none of its windows is open) */
  canRestart: () => boolean
}): void {
  // Configure logging
  autoUpdater.logger = console

  // Don't check for updates in development
  if (!canUpdate()) {
    console.log('Auto-updater disabled in development mode')
    return
  }

  const checkForUpdates = (): void => {
    if (updateReady || !callbacks.checkAutomatically()) return
    // Failures are logged by the 'error' listener below, and the next check tries again
    autoUpdater
      .checkForUpdates()
      .then((result) => result?.downloadPromise)
      .catch(() => {})
  }

  const handleUpdateReady = (): void => {
    if (!updateVersion) return
    updateReady = true
    callbacks.onUpdateReady()
    notifyUpdateReady(updateVersion)
  }

  // Check for updates on startup (after 10 seconds)
  setTimeout(() => {
    console.log('Checking for updates...')
    checkForUpdates()
  }, 10000)

  // Check for updates every hour
  setInterval(
    () => {
      console.log('Checking for updates (periodic check)...')
      checkForUpdates()
    },
    60 * 60 * 1000
  )

  // Install a ready update once the Mac is idle or locked
  setInterval(() => installUpdateIfIdle(callbacks.canRestart), 60 * 1000)

  // Listen to update events
  autoUpdater.on('checking-for-update', () => {
    console.log('Checking for update...')
  })

  autoUpdater.on('update-available', (info) => {
    console.log('Update available:', info)
    updateVersion = info.version
  })

  autoUpdater.on('update-not-available', (info) => {
    console.log('Update not available:', info)
  })

  autoUpdater.on('download-progress', (progressObj) => {
    const logMessage = `Download speed: ${progressObj.bytesPerSecond} - Downloaded ${progressObj.percent}% (${progressObj.transferred}/${progressObj.total})`
    console.log(logMessage)
  })

  autoUpdater.on('update-downloaded', (info) => {
    console.log('Update downloaded:', info)
    updateVersion = info.version
    // On a Mac, Squirrel still has to unpack and check it (below)
    if (process.platform !== 'darwin') handleUpdateReady()
  })

  if (process.platform === 'darwin') {
    nativeUpdater.on('update-downloaded', () => {
      console.log('Update ready to install')
      handleUpdateReady()
    })
  }

  autoUpdater.on('error', (error) => {
    console.error('Auto-updater error:', error)
  })
}
