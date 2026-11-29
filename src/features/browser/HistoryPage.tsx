import { useMemo, useState } from 'react'
import { Clock, Search, Trash2, X } from 'lucide-react'
import { useStore } from '../../core/store'
import { openWebTab, type DynamicTab } from '../../core/tabs'
import { SiteMark } from './Bookmarks'
import { pageName, siteOf, type Page } from './model'
import { clearHistory, forgetPage, historyStore } from './state'

/** "Today", "Yesterday", else the day's date. */
export function dayLabel(at: number, now = Date.now()) {
  const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })
}

/** Pages in groups by the day they were last visited, newest first. */
export function byDay(pages: Page[], now = Date.now()): Array<{ day: string; pages: Page[] }> {
  const groups: Array<{ day: string; pages: Page[] }> = []
  for (const page of [...pages].sort((a, b) => b.at - a.at)) {
    const day = dayLabel(page.at, now)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.pages.push(page)
    else groups.push({ day, pages: [page] })
  }
  return groups
}

/** History (⌘Y on a Mac, Ctrl+H on Windows): the web pages visited, by day, to search, open again
 *  or take out. Kept on this computer only. */
export default function HistoryPage(_: { tab: DynamicTab; active: boolean }) {
  const history = useStore(historyStore)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const groups = useMemo(() => byDay(q ? history.filter(h => h.url.toLowerCase().includes(q) || h.title.toLowerCase().includes(q)) : history), [history, q])
  const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

  return <div className="list-page">
    <header className="list-page__head">
      <h1><Clock size={20} /> History</h1>
      <label className="list-page__search"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search history" aria-label="Search history" autoFocus spellCheck={false} />{query && <button type="button" className="cal-icon" aria-label="Clear the search" onClick={() => setQuery('')}><X size={13} /></button>}</label>
      <button type="button" className="ghost" disabled={!history.length} onClick={() => { if (window.confirm('Clear all of your browsing history? (Sign-ins and cookies stay.)')) clearHistory() }}><Trash2 size={14} /> Clear history</button>
    </header>
    {!history.length ? <p className="list-page__empty">Pages you visit in BridgeDeck show here.</p>
      : !groups.length ? <p className="list-page__empty">No pages match “{query}”.</p>
      : groups.map(g => <section key={g.day} className="list-page__group">
        <h2>{g.day}</h2>
        {g.pages.map(h => <div key={h.url} className="list-row">
          <small className="list-row__time">{time(h.at)}</small>
          <button type="button" className="list-row__main" title={h.url} onClick={() => openWebTab(h.url)} onAuxClick={e => { if (e.button === 1) openWebTab(h.url) }}>
            <SiteMark url={h.url} name={h.title} />
            <strong>{pageName(h)}</strong>
            <small>{siteOf(h.url)}</small>
          </button>
          <button type="button" className="cal-icon list-row__remove" title="Remove from history" aria-label={`Remove ${pageName(h)} from history`} onClick={() => forgetPage(h.url)}><X size={14} /></button>
        </div>)}
      </section>)}
  </div>
}
