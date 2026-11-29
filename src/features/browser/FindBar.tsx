import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { browserFind, isTauri } from '../../lib/bridge'

/** Find in page (⌘F / Ctrl+F), under a web page's address bar: matches are marked in the page as
 *  you type; Enter goes to the next one, Shift+Enter the one before, Escape closes it. `ask` changes
 *  each time it's asked for (it then takes the keyboard again); `loaded` changes when the page has
 *  loaded somewhere new, so the search runs again there. */
export function FindBar({ page, ask, loaded, onClose }: { page: string; ask: number; loaded: string; onClose: () => void }) {
  const [text, setText] = useState('')
  const [found, setFound] = useState<{ count: number; current: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { input.current?.focus(); input.current?.select() }, [ask])

  const find = (step: 'new' | 'next' | 'prev' | 'clear', query = text) => {
    if (!isTauri()) return
    void browserFind(page, query, step).then(setFound).catch(() => setFound(null))
  }
  // As it's typed (a moment after the last key), and again when the page changes.
  useEffect(() => {
    if (!text) { find('clear', ''); setFound(null); return }
    const timer = window.setTimeout(() => find('new'), 120)
    return () => window.clearTimeout(timer)
  }, [text, loaded])
  // Closing takes the marks away.
  useEffect(() => () => { if (isTauri()) void browserFind(page, '', 'clear').catch(() => undefined) }, [page])

  return <div className="find-bar" role="search">
    <input ref={input} value={text} onChange={e => setText(e.target.value)} placeholder="Find on this page" aria-label="Find on this page" spellCheck={false}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey ? 'prev' : 'next') }
        if (e.key === 'Escape') { e.preventDefault(); onClose() }
      }} />
    <span className={found && text && !found.count ? 'find-count none' : 'find-count'} aria-live="polite">
      {text && found ? (found.count ? `${found.current} of ${found.count}${found.count >= 1000 ? '+' : ''}` : 'No matches') : ''}
    </span>
    <button type="button" className="cal-icon" title="Previous (Shift+Enter)" aria-label="Previous match" disabled={!found?.count} onClick={() => find('prev')}><ChevronUp size={15} /></button>
    <button type="button" className="cal-icon" title="Next (Enter)" aria-label="Next match" disabled={!found?.count} onClick={() => find('next')}><ChevronDown size={15} /></button>
    <button type="button" className="cal-icon" title="Close (Esc)" aria-label="Close find" onClick={onClose}><X size={15} /></button>
  </div>
}
