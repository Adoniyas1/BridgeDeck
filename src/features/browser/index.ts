import { lazy } from 'react'
import { Globe } from 'lucide-react'
import type { FeatureManifest } from '../features'
import { WebSettings } from './WebSettings'
import { BrowserBackground } from './state'
const loadBrowserPage = () => import('./BrowserPage')
const BrowserPage = lazy(loadBrowserPage)
const WebTab = lazy(() => import('./WebTab'))
const HistoryPage = lazy(() => import('./HistoryPage'))
const DownloadsPage = lazy(() => import('./DownloadsPage'))

/** Websites inside BridgeDeck's window (src-tauri/src/browser.rs). Kept mounted so the page keeps its
 *  place; downloads and pages sent from the other computer are watched in the background. Its settings cover all web pages in BridgeDeck: the ad blocker and (Windows) extensions. */
export const browser: FeatureManifest = { id: 'browser', title: 'Browser', icon: Globe, Page: BrowserPage, preload: loadBrowserPage, keepAlive: true, tabKinds: { web: WebTab, history: HistoryPage, downloads: DownloadsPage }, Background: BrowserBackground, Settings: WebSettings, settingsOrder: 60 }
