import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { ArrowLeft, ArrowRight, Download, RotateCw, Star, X, ZoomIn } from 'lucide-react'
import { browserClose, browserGo, browserHas, browserPrint, browserZoom, isTauri, openExternal } from '../../lib/bridge'
import { browserCommandStore, MOD, useOverlayOpen } from '../../core/shortcuts'
import { useConfig } from '../../core/config'
import { useStore } from '../../core/store'
import { retitleTab, tabsStore, type DynamicTab } from '../../core/tabs'
import { pageName, siteOf, zoomStep } from './model'
import { usePagePlacement } from './placement'
import PopupBar from './PopupBar'
import { PasswordKey } from './PasswordBar'
import { BookmarksBar } from './Bookmarks'
import { FindBar } from './FindBar'
import { PageMenu } from './PageMenu'
import { blockerChangedStore, downloadsStore, openDownloads, remember, setSiteZoom, toggleBookmark } from './state'
import { AdShield } from './WebSettings'

/** A web page in a BridgeDeck tab of its own, like a browser's tab: its own native page
 *  (src-tauri/src/browser.rs), made on first use, kept signed in. Closing the tab closes the page. */
export default function WebTab({ tab, active: onScreen }: { tab: DynamicTab; active: boolean }) {
  const page = String(tab.params?.page ?? '')
  const overlay = useOverlayOpen()
  const blockerChanged = useStore(blockerChangedStore)
  const area = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState(String(tab.params?.url ?? ''))
  const [title, setTitle] = useState(String(tab.params?.title ?? ''))
  const [typed, setTyped] = useState(url)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const go = useRef<string | null>(null)
  const address = useRef<HTMLInputElement>(null)
  const command = useStore(browserCommandStore)
  const { bookmarks, zoom: zooms } = useConfig().browsing
  const site = siteOf(url)
  const zoom = zooms[site] ?? 1
  const isWeb = /^https?:/.test(url)
  const marked = isWeb && bookmarks.some(b => b.url === url)
  // Downloads in the toolbar, as in Chrome, while one is going or for a while after.
  const downloads = useStore(downloadsStore)
  const downloading = downloads.some(d => d.state === 'started')
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(timer) }, [])
  const recentDownload = downloading || downloads.some(d => now - d.at < 30 * 60_000)
  /** Find in page: when it was last asked for (0: closed). */
  const [finding, setFinding] = useState(0)

  // A page that isn't there any more (it was closed) opens again at its address.
  const [checked, setChecked] = useState(!isTauri())
  useEffect(() => {
    if (!isTauri() || !page) return
    void browserHas(page).then(has => { if (!has) go.current = url || 'https://duckduckgo.com/'; setChecked(true) }).catch(() => setChecked(true))
  }, [page])

  usePagePlacement(page, checked && onScreen && !overlay, area, () => { const g = go.current; go.current = null; return g }, setError, [blockerChanged])

  useEffect(() => {
    const stops = [
      listen<{ tab: string; url: string; loading: boolean }>('browser-page', e => {
        if (e.payload.tab !== page) return
        setUrl(e.payload.url); setTyped(e.payload.url); setLoading(e.payload.loading)
        if (!e.payload.loading) remember({ url: e.payload.url, title, at: Date.now() })
      }),
      listen<{ tab: string; title: string }>('browser-title', e => { if (e.payload.tab === page) setTitle(e.payload.title) }),
    ]
    return () => stops.forEach(p => void p.then(stop => stop()).catch(() => undefined))
  }, [page])

  useEffect(() => { retitleTab(tab.id, pageName({ url, title }).slice(0, 40) || 'Web page') }, [url, title])

  // Each site keeps its zoom: set as each page starts and finishes loading (a page that slept, or
  // was remade, starts at 100%).
  useEffect(() => {
    if (isTauri() && checked && site) void browserZoom(page, zoom).catch(() => undefined)
  }, [page, site, zoom, loading, checked])

  // Closing this tab closes its page.
  useEffect(() => () => { if (page && isTauri()) void browserClose(page).catch(() => undefined) }, [page])
  // ⌘L: the address bar; ⌘D: bookmark the page; ⌘F: find in it (when this is the tab showing).
  useEffect(() => {
    if (!command || tabsStore.get().active !== tab.id) return
    if (command.name === 'address') { address.current?.focus(); address.current?.select() }
    if (command.name === 'bookmark') toggleBookmark({ url, title })
    if (command.name === 'find') setFinding(Date.now())
    if (command.name === 'zoom-in') setSiteZoom(site, zoomStep(zoom, 1))
    if (command.name === 'zoom-out') setSiteZoom(site, zoomStep(zoom, -1))
    if (command.name === 'zoom-reset') setSiteZoom(site, 1)
  }, [command])

  function navigate(where: string) {
    if (!where.trim()) return
    go.current = where
    // The placement picks it up on its next check.
    setTyped(where)
  }

  if (!page) return <p className="hint">This tab has no page.</p>
  return <div className="browser">
    <form className="browser-bar" onSubmit={e => { e.preventDefault(); navigate(typed) }}>
      <button type="button" className="cal-icon" title="Back" onClick={() => void browserGo(page, 'back')}><ArrowLeft size={15} /></button>
      <button type="button" className="cal-icon" title="Forward" onClick={() => void browserGo(page, 'forward')}><ArrowRight size={15} /></button>
      <button type="button" className="cal-icon" title={loading ? 'Stop' : 'Reload'} onClick={() => void browserGo(page, loading ? 'stop' : 'reload')}>{loading ? <X size={15} /> : <RotateCw size={15} />}</button>
      <AdShield url={url} />
      <input ref={address} value={typed} onChange={e => setTyped(e.target.value)} onFocus={e => e.target.select()} placeholder="Search, or type a web address" spellCheck={false} />
      {zoom !== 1 && <button type="button" className="zoom-pill" title={`${site} is zoomed to ${Math.round(zoom * 100)}%. Click for 100% (${MOD} 0)`} onClick={() => setSiteZoom(site, 1)}><ZoomIn size={13} />{Math.round(zoom * 100)}%</button>}
      <PasswordKey tab={page} ready={loading ? '' : url} />
      <button type="button" className={`cal-icon${marked ? ' starred' : ''}`} disabled={!isWeb} title={marked ? 'Remove the bookmark' : `Bookmark this page (${MOD} D)`} aria-pressed={marked} onClick={() => toggleBookmark({ url, title })}><Star size={15} fill={marked ? 'currentColor' : 'none'} /></button>
      {recentDownload && <button type="button" className={`cal-icon${downloading ? ' downloading' : ''}`} title={downloading ? 'Downloading… (see Downloads)' : 'Downloads'} aria-label="Downloads" onClick={openDownloads}><Download size={15} /></button>}
      <PageMenu site={site} zoom={zoom} onFind={() => setFinding(Date.now())} onPrint={() => void browserPrint(page).catch(e => setError(String(e)))}
        onExternal={isWeb ? () => void openExternal(url).catch(e => setError(String(e))) : undefined} />
    </form>
    <BookmarksBar onOpen={navigate} />
    {finding > 0 && <FindBar page={page} ask={finding} loaded={loading ? '' : url} onClose={() => setFinding(0)} />}
    {error && <p className="cal-error">{error}</p>}
    <PopupBar tab={page} />
    <div ref={area} className="browser-area" />
  </div>
}
