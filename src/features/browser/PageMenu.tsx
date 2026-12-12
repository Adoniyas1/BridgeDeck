import { useEffect, useRef, useState } from 'react'
import { Bookmark, Clock, Download, ExternalLink, MoreVertical, Plus, Printer, Search, Settings, ZoomIn, ZoomOut } from 'lucide-react'
import { setConfig, useConfig } from '../../core/config'
import { MOD, onMac, tabMenuStore } from '../../core/shortcuts'
import { activateTab, newTab } from '../../core/tabs'
import { zoomStep } from './model'
import { openDownloads, openHistory, setSiteZoom } from './state'

/** A web page's ⋮ menu, like Chrome's: new tab, History, Downloads, the bookmarks bar, find, zoom,
 *  print, and the page in your own browser. */
export function PageMenu({ site, zoom, onFind, onPrint, onExternal }: { site: string; zoom: number; onFind: () => void; onPrint: () => void; onExternal?: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const bar = useConfig().browsing.bookmarksBar
  useEffect(() => {
    if (!open) return
    // The page sits above BridgeDeck's window: it steps aside while the menu is open.
    tabMenuStore.set(true)
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => { tabMenuStore.set(false); window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc) }
  }, [open])
  const run = (f: () => void) => () => { setOpen(false); f() }
  const item = (label: string, Icon: typeof Plus, f: () => void, keys?: string, disabled?: boolean) =>
    <button type="button" className="menu-item" role="menuitem" disabled={disabled} onClick={run(f)}><Icon size={14} /><span>{label}</span>{keys && <kbd>{keys}</kbd>}</button>

  return <div ref={box} className="page-menu">
    <button type="button" className="cal-icon" title="More" aria-label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}><MoreVertical size={15} /></button>
    {open && <div className="tab-context page-menu__list" role="menu">
      {item('New tab', Plus, newTab, `${MOD} T`)}
      <hr />
      {item('History', Clock, openHistory, `${MOD} ${onMac ? 'Y' : 'H'}`)}
      {item('Downloads', Download, openDownloads)}
      {item(bar ? 'Hide the bookmarks bar' : 'Show the bookmarks bar', Bookmark, () => setConfig(c => ({ ...c, browsing: { ...c.browsing, bookmarksBar: !c.browsing.bookmarksBar } })), `${MOD} ⇧ B`)}
      <hr />
      {item('Find…', Search, onFind, `${MOD} F`)}
      <div className="page-menu__zoom" role="group" aria-label="Zoom">
        <span>Zoom</span>
        <button type="button" className="cal-icon" title={`Zoom out (${MOD} −)`} aria-label="Zoom out" disabled={!site} onClick={() => setSiteZoom(site, zoomStep(zoom, -1))}><ZoomOut size={14} /></button>
        <button type="button" className="page-menu__level" title={`100% (${MOD} 0)`} disabled={!site} onClick={() => setSiteZoom(site, 1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" className="cal-icon" title={`Zoom in (${MOD} +)`} aria-label="Zoom in" disabled={!site} onClick={() => setSiteZoom(site, zoomStep(zoom, 1))}><ZoomIn size={14} /></button>
      </div>
      {item('Print…', Printer, onPrint, undefined, !site)}
      <hr />
      {item('Open in your own browser', ExternalLink, () => onExternal?.(), undefined, !onExternal)}
      {item('Web page settings', Settings, () => activateTab('settings'))}
    </div>}
  </div>
}
