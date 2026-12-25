import { StrictMode, useState, useMemo, useRef, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { TabSwitcher } from '@tas/components/TabSwitcher'
import { DEFAULT_KEYBOARD_SETTINGS } from '@tas/types/tabs'
import type { NativeSettings } from '@tas/lib/settings'
import { useTabNavigation } from '@tas/hooks/useTabNavigation'
import { useTasIpc } from './lib/hooks/useTasIpc'
import {
  NativePlatformProvider,
  useSettings,
  useTabs,
  useTabActions,
  useWindowActions
} from './lib/platform'
import './assets/tas.css'

function TasContent(): JSX.Element {
  const { tabs, isLoading } = useTabs()
  const { activateTab, closeTab, refreshTabs } = useTabActions()
  const { openSettings, openTabManagement } = useWindowActions()
  // visibleTabs are the rows shown (after search); selectedIndex counts them
  const { selectedIndex, setSelectedIndex, navigate, reset, visibleTabs, onVisibleTabsChange } =
    useTabNavigation(tabs)
  const { settings } = useSettings<NativeSettings>()
  const keyboard = settings?.keyboard ?? DEFAULT_KEYBOARD_SETTINGS
  const searchInputRef = useRef<HTMLInputElement>(null)
  // Key to remount TabSwitcher (clearing its search and scrolling) each time it's hidden, so
  // it's ready before it's shown again
  const [switcherKey, setSwitcherKey] = useState(0)

  // IPC handlers for global shortcuts from main process
  const ipcHandlers = useMemo(
    () => ({
      onResetSelection: reset,
      onHidden: () => {
        setSwitcherKey((prev) => prev + 1)
        reset()
      },
      onNavigate: navigate,
      onSelectCurrent: () => {
        const tab = visibleTabs[selectedIndex]
        if (tab) {
          window.electron.ipcRenderer.send('activate-tab', tab.id)
          window.electron.ipcRenderer.send('hide-tas')
        }
      },
      onCloseSelected: () => {
        const tab = visibleTabs[selectedIndex]
        if (tab) {
          window.electron.ipcRenderer.send('close-tab', tab.id)
          if (selectedIndex >= visibleTabs.length - 1 && visibleTabs.length > 1) {
            setSelectedIndex(visibleTabs.length - 2)
          }
        }
      },
      onFocusSearch: () => searchInputRef.current?.focus(),
      onBlurSearch: () => searchInputRef.current?.blur()
    }),
    [visibleTabs, selectedIndex, navigate, reset, setSelectedIndex]
  )

  useTasIpc(visibleTabs, selectedIndex, ipcHandlers)

  const handleSelectTab = (tabId: string): void => {
    // Activate tab via adapter, then hide overlay (context-specific behavior)
    activateTab(tabId)
    window.electron.ipcRenderer.send('hide-tas')
  }

  const handleCloseTab = (tabId: string): void => {
    // Close tab via adapter - tabs will update via useTabs() subscription
    closeTab(tabId)
  }

  const handleClose = (): void => {
    window.electron.ipcRenderer.send('hide-tas')
  }

  const handleRefresh = (): void => {
    refreshTabs()
  }

  // Handle clicks on the transparent background (dismiss overlay)
  const handleBackgroundClick = (e: React.MouseEvent): void => {
    // Only dismiss if clicking the background itself, not the content
    if (e.target === e.currentTarget) {
      handleClose()
    }
  }

  return (
    // Full-screen container to capture all clicks (like macOS app switcher)
    // Clicking anywhere on the background dismisses the overlay
    <div
      className="w-screen h-screen flex items-center justify-center cursor-default"
      onClick={handleBackgroundClick}
    >
      {/* The actual overlay content */}
      <div className="w-[600px] h-[400px] bg-background/95 backdrop-blur-md rounded-lg shadow-2xl border border-border">
        <TabSwitcher
          key={switcherKey}
          tabs={tabs}
          selectedIndex={selectedIndex}
          onSelectTab={handleSelectTab}
          onClose={handleClose}
          onNavigate={navigate}
          onCloseTab={handleCloseTab}
          keyboard={keyboard}
          onOpenSettings={openSettings}
          onOpenTabManagement={openTabManagement}
          onRefresh={handleRefresh}
          isLoading={isLoading}
          onVisibleTabsChange={onVisibleTabsChange}
          searchInputRef={searchInputRef}
        />
      </div>
    </div>
  )
}

function TasApp(): JSX.Element {
  return (
    <NativePlatformProvider>
      <TasContent />
    </NativePlatformProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TasApp />
  </StrictMode>
)
