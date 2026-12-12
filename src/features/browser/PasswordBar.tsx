import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { KeyRound, X } from 'lucide-react'
import { isTauri, passwordAnswer, passwordFill, passwordsForPage, type PasswordOffer } from '../../lib/bridge'
import { createStore, useStore } from '../../core/store'
import { tabMenuStore } from '../../core/shortcuts'
import { siteOf } from './model'

/** Offers to save a password, by page (the native page's label, `browser-<tab>`), newest only. */
const offersStore = createStore<Record<string, PasswordOffer>>({})

/** Hears offers for every page while BridgeDeck runs (a page's bar may not be on screen yet). */
export function PasswordOffers() {
  useEffect(() => {
    if (!isTauri()) return
    const stop = listen<PasswordOffer>('password-offer', e => offersStore.set(all => ({ ...all, [e.payload.label]: e.payload })))
    return () => void stop.then(fn => fn()).catch(() => undefined)
  }, [])
  return null
}

/** "Save password for … ?" under a web page's bar, after a sign-in there. The password itself stays
 *  in BridgeDeck's native side; this only answers. */
export default function PasswordBar({ tab }: { tab: string }) {
  const label = `browser-${tab}`
  const offer = useStore(offersStore)[label]
  const [error, setError] = useState('')
  if (!offer) return null
  const answer = (choice: 'save' | 'never' | 'later') => {
    offersStore.set(all => { const next = { ...all }; delete next[label]; return next })
    void passwordAnswer(offer.id, choice).catch(e => setError(String(e)))
  }
  return <div className="popup-bar password-bar" role="status">
    <KeyRound size={14} />
    <span className="grow">{offer.update ? 'Update the saved password' : 'Save the password'} for <strong>{offer.username || 'this sign-in'}</strong> on <strong>{siteOf(offer.origin) || offer.origin}</strong>?{error && <em className="error-text"> {error}</em>}</span>
    <button className="ghost" onClick={() => answer('save')}>{offer.update ? 'Update' : 'Save'}</button>
    {!offer.update && <button className="ghost" title="Don't offer again on this site (Settings → Web pages lists it)" onClick={() => answer('never')}>Never for this site</button>}
    <button className="ghost" title="Not now" aria-label="Not now" onClick={() => answer('later')}><X size={12} /></button>
  </div>
}

/** The key in a web page's toolbar when its site has saved sign-ins: fills one in (a list to pick
 *  from when there's more than one). `ready` changes when the page has loaded somewhere new. */
export function PasswordKey({ tab, ready }: { tab: string; ready: string }) {
  const [names, setNames] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  // The page sits above BridgeDeck's window: it steps aside while the list is open.
  useEffect(() => { if (open) { tabMenuStore.set(true); return () => tabMenuStore.set(false) } }, [open])
  useEffect(() => {
    if (!isTauri() || !ready) return
    void passwordsForPage(tab).then(setNames).catch(() => setNames([]))
  }, [tab, ready])
  if (!names.length) return null
  const fill = (name: string) => { setOpen(false); void passwordFill(tab, name).catch(() => undefined) }
  return <div className="password-key">
    <button type="button" className="cal-icon" title={names.length === 1 ? `Fill in the password for ${names[0] || 'this site'}` : 'Fill in a saved password'} aria-label="Fill in a saved password" onClick={() => names.length === 1 ? fill(names[0]) : setOpen(o => !o)}><KeyRound size={15} /></button>
    {open && <div className="password-key__menu" role="menu">
      {names.map(name => <button key={name} type="button" role="menuitem" onClick={() => fill(name)}>{name || '(no user name)'}</button>)}
    </div>}
  </div>
}
