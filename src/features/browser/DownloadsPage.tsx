import { Download as DownloadIcon, FolderOpen, Laptop, Search, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useStore } from '../../core/store'
import { openWebTab, type DynamicTab } from '../../core/tabs'
import { isTauri, openPath } from '../../lib/bridge'
import { queueForSending } from '../files/state'
import { dayLabel } from './HistoryPage'
import { siteOf } from './model'
import { clearDownloads, dismissDownload, downloadsStore, fileName, folderOf } from './state'

/** Downloads: the files web pages saved to the Downloads folder, to open, find in their folder, send
 *  to the other computer, or take off the list (the file stays). */
export default function DownloadsPage(_: { tab: DynamicTab; active: boolean }) {
  const downloads = useStore(downloadsStore)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = q ? downloads.filter(d => d.path.toLowerCase().includes(q) || d.url.toLowerCase().includes(q)) : downloads
  const folder = downloads.find(d => d.path)?.path

  return <div className="list-page">
    <header className="list-page__head">
      <h1><DownloadIcon size={20} /> Downloads</h1>
      <label className="list-page__search"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search downloads" aria-label="Search downloads" spellCheck={false} /></label>
      {folder && isTauri() && <button type="button" className="ghost" onClick={() => void openPath(folderOf(folder))}><FolderOpen size={14} /> Open the folder</button>}
      <button type="button" className="ghost" disabled={!downloads.some(d => d.state !== 'started')} title="Take finished downloads off this list (the files stay)" onClick={clearDownloads}><Trash2 size={14} /> Clear list</button>
    </header>
    {!downloads.length ? <p className="list-page__empty">Files you download from web pages show here. They go to your Downloads folder.</p>
      : !shown.length ? <p className="list-page__empty">No downloads match “{query}”.</p>
      : <section className="list-page__group">
        {shown.map(d => <div key={d.url} className={`list-row download ${d.state}`}>
          <DownloadIcon size={18} className="list-row__icon" />
          <div className="list-row__main static">
            <strong title={d.path || d.url}>{d.path ? fileName(d.path) : fileName(d.url)}</strong>
            <small>
              {d.state === 'started' ? 'Downloading…' : d.state === 'failed' ? 'Didn’t finish' : `${dayLabel(d.at)}, ${new Date(d.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
              {' · '}<a href={d.url} onClick={e => { e.preventDefault(); openWebTab(d.url) }} title={d.url}>{siteOf(d.url) || 'link'}</a>
            </small>
          </div>
          {d.state === 'done' && d.path && isTauri() && <>
            <button type="button" className="ghost" onClick={() => void openPath(d.path)}>Open</button>
            <button type="button" className="cal-icon" title="Show in its folder" aria-label="Show in its folder" onClick={() => void openPath(folderOf(d.path))}><FolderOpen size={15} /></button>
            <button type="button" className="cal-icon" title="Send to your other computer" aria-label="Send to your other computer" onClick={() => queueForSending([d.path])}><Laptop size={15} /></button>
          </>}
          <button type="button" className="cal-icon list-row__remove" title="Take off the list (the file stays)" aria-label="Take off the list" onClick={() => dismissDownload(d.url)}><X size={14} /></button>
        </div>)}
      </section>}
  </div>
}
