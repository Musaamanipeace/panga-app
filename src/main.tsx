import './pwa/install'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/400-italic.css'
import '@fontsource/nunito/500.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import './index.css'
import './styles/panga-ui.css'
import { applyTheme } from './theme/theme'
import { setupAutoUpdateReload } from './pwa/autoReload'
import {
  abortLegacyBackgroundFetches,
  initOfflineDownloadListeners,
  resumePendingPackDownloads,
} from './offline/download'
import {
  initDictDownloadListeners,
  resumePendingDictDownloads,
} from './dict/packs'
import { pruneUnlistedTransformersCache } from './offline/store'
import App from './App.tsx'
import AppErrorBoundary from './components/AppErrorBoundary.tsx'

setupAutoUpdateReload(() => import('virtual:pwa-register'))
initOfflineDownloadListeners()
initDictDownloadListeners()
void abortLegacyBackgroundFetches()
void pruneUnlistedTransformersCache()
resumePendingPackDownloads()
resumePendingDictDownloads()

applyTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
