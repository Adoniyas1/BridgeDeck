import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { browserSleepSettings, isTauri, notesCreate, notesSave, passwordsSettings, type Note } from '../../lib/bridge'
import { configStore, setConfig } from '../../core/config'
import { mailPage } from '../mail/model'
import { bridgeLinkStore } from '../../core/bridgelink'
import { notify } from '../../core/notify'
import { createStore, useStore } from '../../core/store'
import { openTab, openWebTab } from '../../core/tabs'
import { between, newId, visible } from '../notes/model'
import { notesStore, refreshNotes } from '../notes/state'
import { addHistory, pageName, SENT_FOLDER, SENT_TITLE, sentLine, sentNote, sentPages, type Page } from './model'
import { AdblockBackground } from './WebSettings'
import { PasswordOffers } from './PasswordBar'

const HISTORY_KEY = 'bridgedeck.browser.history'

function loadHistory(): Page[] {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
    return Array.isArray(list) ? list.filter((p): p is Page => typeof p?.url === 'string' && typeof p?.title === 'string' && typeof p?.at === 'number') : []
  } catch { return [] }
}

/** Pages visited in the Browser tab, newest first (kept on this computer only). */
export const historyStore = createStore<Page[]>(loadHistory())

export function remember(page: Page) {
  historyStore.set(list => addHistory(list, page))
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyStore.get())) } catch { /* history is a convenience */ }
}

export function clearHistory() {
  historyStore.set([])
  try { localStorage.removeItem(HISTORY_KEY) } catch { /* nothing to clear */ }
}

/** Bookmarks a page, or takes its bookmark away (web pages only). */
export function toggleBookmark(page: { url: string; title: string }) {
  if (!/^https?:/.test(page.url)) return
  setConfig(c => {
    const has = c.browsing.bookmarks.some(b => b.url === page.url)
    const bookmarks = has ? c.browsing.bookmarks.filter(b => b.url !== page.url) : [...c.browsing.bookmarks, { url: page.url, name: pageName(page).slice(0, 80) }].slice(-200)
    return { ...c, browsing: { ...c.browsing, bookmarks } }
  })
}
export const removeBookmark = (url: string) => setConfig(c => ({ ...c, browsing: { ...c.browsing, bookmarks: c.browsing.bookmarks.filter(b => b.url !== url) } }))
export const toggleBookmarksBar = () => setConfig(c => ({ ...c, browsing: { ...c.browsing, bookmarksBar: !c.browsing.bookmarksBar } }))

/** Sets a site's zoom (1: back to 100%, which isn't kept). */
export function setSiteZoom(site: string, level: number) {
  if (!site) return
  setConfig(c => {
    const zoom = { ...c.browsing.zoom }
    if (Math.abs(level - 1) < 0.001) delete zoom[site]
    else zoom[site] = level
    return { ...c, browsing: { ...c.browsing, zoom } }
  })
}

/** Takes one page out of the history. */
export function forgetPage(url: string) {
  historyStore.set(list => list.filter(h => h.url !== url))
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyStore.get())) } catch { /* history is a convenience */ }
}

/** A file a web page downloaded (to the Downloads folder; src-tauri/src/browser.rs). */
export type Download = { url: string; path: string; state: 'started' | 'done' | 'failed'; at: number }
const DOWNLOADS_KEY = 'bridgedeck.browser.downloads'
export const DOWNLOADS_MAX = 100

function loadDownloads(): Download[] {
  try {
    const list = JSON.parse(localStorage.getItem(DOWNLOADS_KEY) || '[]')
    if (!Array.isArray(list)) return []
    // One still going when BridgeDeck closed didn't finish.
    return list.filter((d): d is Download => typeof d?.url === 'string' && typeof d?.path === 'string' && typeof d?.at === 'number' && ['started', 'done', 'failed'].includes(d?.state))
      .map(d => d.state === 'started' ? { ...d, state: 'failed' as const } : d).slice(0, DOWNLOADS_MAX)
  } catch { return [] }
}

/** Files web pages downloaded, newest first (kept on this computer only). */
export const downloadsStore = createStore<Download[]>(loadDownloads())
downloadsStore.subscribe(() => { try { localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(downloadsStore.get())) } catch { /* the list is a convenience */ } })
export const dismissDownload = (url: string) => downloadsStore.set(list => list.filter(d => d.url !== url))
export const clearDownloads = () => downloadsStore.set(list => list.filter(d => d.state === 'started'))

/** The History and Downloads pages, each a tab of its own (one of each). */
export const openHistory = () => openTab({ id: 'browser-history', kind: 'history', title: 'History' })
export const openDownloads = () => openTab({ id: 'browser-downloads', kind: 'downloads', title: 'Downloads' })

export const fileName = (path: string) => path.split(/[\\/]/).pop() || path
export const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

/** Pop-ups the blocker stopped, newest first (shown in the Browser and TV bars). */
export type BlockedPopup = { tab: string; url: string; opener: string; at: number }
export const popupsStore = createStore<BlockedPopup[]>([])
export const dismissPopups = (tab: string) => popupsStore.set(list => list.filter(p => p.tab !== tab))
/** Bumped when the blocker changes: the Browser and TV show their pages again, which remakes them. */
export const blockerChangedStore = createStore(0)

/** Opens an address in a tab of its own (from a link that opens a new window, or "open it"). */
export function openInNewTab(url: string) {
  openWebTab(url)
}

/** Sends a page to the other computer(s): a line in the synced "Sent pages" checklist, which the
 *  other computer's Browser shows on its start page (and announces). */
export async function sendPage(page: { url: string; title: string }) {
  await refreshNotes()
  let note: Note | undefined = sentNote(notesStore.get())
  if (!note) {
    const created = await notesCreate('list', SENT_FOLDER)
    // A new list starts with one empty item: it is removed, and the list named.
    note = await notesSave({ id: created.id, title: SENT_TITLE, removed: created.blocks.map(b => b.id) })
  }
  const last = visible(note).at(-1)
  const block = { id: newId(), kind: 'todo' as const, text: sentLine(page), checked: false, due: null, pos: between(last?.pos ?? '', ''), updated: Date.now(), by: '', deleted: false }
  const saved = await notesSave({ id: note.id, blocks: [block] })
  notesStore.set(list => list.some(n => n.id === saved.id) ? list.map(n => n.id === saved.id ? saved : n) : [saved, ...list])
}

/** Ticks a sent page off once it has been opened here (on both computers). */
export async function markSentOpened(blockId: string) {
  const note = sentNote(notesStore.get())
  const block = note?.blocks.find(b => b.id === blockId)
  if (!note || !block) return
  const saved = await notesSave({ id: note.id, blocks: [{ ...block, checked: true }] })
  notesStore.set(list => list.map(n => n.id === saved.id ? saved : n))
}

export function useSentPages() {
  const notes = useStore(notesStore)
  const me = useStore(bridgeLinkStore).instanceId
  return sentPages(notes, me)
}

const started = Date.now()
const announced = new Set<string>()

/** The Browser's background work: the ad blocker's settings, downloads, and pages sent from the
 *  other computer (announced once each). */
export function BrowserBackground() {
  useEffect(() => {
    if (!isTauri()) return
    const stop = listen<{ url: string; path: string | null; state: Download['state'] }>('browser-download', e => {
      const { url, path, state } = e.payload
      downloadsStore.set(list => {
        const before = list.find(d => d.url === url)
        return [{ url, path: path || before?.path || '', state, at: before && state !== 'started' ? before.at : Date.now() }, ...list.filter(d => d.url !== url)].slice(0, DOWNLOADS_MAX)
      })
      if (state === 'done') notify('files', 'Download finished', path ? fileName(path) : url)
      if (state === 'failed') notify('files', 'Download failed', path ? fileName(path) : url)
    })
    const more = [
      listen<{ tab: string; url: string }>('browser-open-tab', e => openInNewTab(e.payload.url)),
      listen<{ tab: string; url: string; opener: string }>('browser-popup-blocked', e => {
        const { tab, url, opener } = e.payload
        popupsStore.set(list => [{ tab, url, opener, at: Date.now() }, ...list.filter(p => p.url !== url)].slice(0, 5))
      }),
      listen('adblock-changed', () => blockerChangedStore.set(n => n + 1)),
    ]
    return () => { void stop.then(fn => fn()).catch(() => undefined); more.forEach(p => void p.then(fn => fn()).catch(() => undefined)) }
  }, [])

  // Hidden pages sleep after a while (browser.rs); music and mail being checked stay awake.
  const config = useStore(configStore)
  const minutes = config.browsing.sleepMinutes
  const mail = config.mail
  useEffect(() => {
    if (!isTauri()) return
    const keep = ['spotify', 'tv', 'solidcraft', ...(mail.background ? mail.accounts.map(mailPage) : [])]
    void browserSleepSettings(minutes, keep).catch(() => undefined)
  }, [minutes, mail.background, mail.accounts])

  // Saving and filling in passwords (Settings → Web pages), for the pages' native side.
  const { savePasswords, fillPasswords } = config.browsing
  useEffect(() => { if (isTauri()) void passwordsSettings(savePasswords, fillPasswords).catch(() => undefined) }, [savePasswords, fillPasswords])

  const sent = useSentPages()
  useEffect(() => {
    for (const page of sent) {
      if (announced.has(page.blockId)) continue
      announced.add(page.blockId)
      if (page.at >= started - 60_000) notify('files', 'Page from your other computer', `${pageName(page)} · it's on the start page (Home or a new tab)`)
    }
  }, [sent])

  return <><AdblockBackground /><PasswordOffers /></>
}
