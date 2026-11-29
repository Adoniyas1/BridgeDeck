import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Trash2 } from 'lucide-react'
import { useConfig } from '../../core/config'
import { tabMenuStore } from '../../core/shortcuts'
import { openWebTab } from '../../core/tabs'
import { siteOf } from './model'
import { removeBookmark } from './state'

/** A site's mark: its first letter on a colour made from its name (pages can't load site icons). */
export function SiteMark({ url, name, size = 16 }: { url: string; name?: string; size?: number }) {
  const site = siteOf(url) || name || url
  const hue = [...site].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return <span className="site-mark" style={{ background: `hsl(${hue} 55% 42%)`, width: size, height: size, fontSize: Math.round(size * 0.62) }} aria-hidden="true">{(name || site).charAt(0).toUpperCase()}</span>
}

type Menu = { url: string; x: number; y: number }

/** The bookmarks bar under a web page's address bar, like a browser's. A click opens the bookmark
 *  here; a middle-click, or a click with ⌘/Ctrl, in a new tab; right-click for more. */
export function BookmarksBar({ onOpen }: { onOpen: (url: string) => void }) {
  const { bookmarks, bookmarksBar } = useConfig().browsing
  const [menu, setMenu] = useState<Menu | null>(null)
  if (!bookmarksBar || !bookmarks.length) return null
  return <nav className="bookmarks-bar" aria-label="Bookmarks">
    {bookmarks.map(b => <button key={b.url} type="button" className="bookmark" title={`${b.name}\n${b.url}`}
      onClick={e => { if (e.metaKey || e.ctrlKey) openWebTab(b.url); else onOpen(b.url) }}
      onAuxClick={e => { if (e.button === 1) { e.preventDefault(); openWebTab(b.url) } }}
      onContextMenu={e => { e.preventDefault(); setMenu({ url: b.url, x: e.clientX, y: e.clientY + 4 }) }}>
      <SiteMark url={b.url} name={b.name} size={14} />
      <span>{b.name || siteOf(b.url)}</span>
    </button>)}
    {menu && <BookmarkMenu menu={menu} onClose={() => setMenu(null)} />}
  </nav>
}

function BookmarkMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The page sits above BridgeDeck's window: it steps aside while the menu is open.
    tabMenuStore.set(true)
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => { tabMenuStore.set(false); window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc) }
  }, [])
  const run = (f: () => void) => () => { f(); onClose() }
  return <div ref={box} className="tab-context" role="menu" style={{ top: menu.y, left: Math.min(menu.x, window.innerWidth - 240) }}>
    <button className="menu-item" role="menuitem" onClick={run(() => openWebTab(menu.url))}><ExternalLink size={14} /><span>Open in new tab</span></button>
    <button className="menu-item" role="menuitem" onClick={run(() => removeBookmark(menu.url))}><Trash2 size={14} /><span>Remove bookmark</span></button>
  </div>
}
