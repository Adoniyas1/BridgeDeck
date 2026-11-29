import { useEffect, useMemo, useState } from 'react'
import { Eye, EyeOff, KeyRound, Search, Trash2 } from 'lucide-react'
import { setConfig, useConfig } from '../../core/config'
import { errorText } from '../../core/util'
import { isTauri, passwordDelete, passwordReveal, passwordsList, passwordUnblock, type SavedLogin } from '../../lib/bridge'
import { Card, SectionTitle, Toggle } from '../../ui'
import { siteOf } from './model'

/** Settings → Web pages → Passwords: saving and filling in on or off, and the saved sign-ins (shown
 *  one at a time on request, or deleted). They're kept on this computer only, encrypted with a key
 *  in the system's credential store. */
export function PasswordsCard() {
  const browsing = useConfig().browsing
  const [logins, setLogins] = useState<SavedLogin[]>([])
  const [never, setNever] = useState<string[]>([])
  const [shown, setShown] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const key = (l: SavedLogin) => `${l.origin}\n${l.username}`

  const load = () => { if (isTauri()) void passwordsList().then(r => { setLogins(r.logins); setNever(r.never); setError('') }).catch(e => setError(errorText(e, 'Couldn’t read the saved passwords'))) }
  useEffect(load, [])

  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? logins.filter(l => l.origin.toLowerCase().includes(q) || l.username.toLowerCase().includes(q)) : logins
  }, [logins, query])

  async function toggle(l: SavedLogin) {
    const k = key(l)
    if (shown[k] !== undefined) { setShown(s => { const n = { ...s }; delete n[k]; return n }); return }
    try { const password = await passwordReveal(l.origin, l.username); setShown(s => ({ ...s, [k]: password })) } catch (e) { setError(errorText(e, 'Couldn’t show it')) }
  }
  async function remove(l: SavedLogin) {
    if (!window.confirm(`Delete the saved password for ${l.username || 'this sign-in'} on ${siteOf(l.origin)}?`)) return
    try { await passwordDelete(l.origin, l.username); load() } catch (e) { setError(errorText(e, 'Couldn’t delete it')) }
  }

  return <Card><SectionTitle title="Passwords" subtitle="Kept on this computer only, encrypted with a key in the system’s keychain" action={<KeyRound size={18} />} />
    <Toggle checked={browsing.savePasswords} onChange={on => setConfig(c => ({ ...c, browsing: { ...c.browsing, savePasswords: on } }))} label="Offer to save passwords after you sign in" />
    <Toggle checked={browsing.fillPasswords} onChange={on => setConfig(c => ({ ...c, browsing: { ...c.browsing, fillPasswords: on } }))} label="Fill in saved passwords on their sites (the key in a page’s toolbar does it by hand)" />
    <p className="hint">Cookies and sign-ins are kept on this computer too, in BridgeDeck’s own web data, so sites remember you after a restart.</p>
    {!isTauri() ? <p className="hint">Saved passwords are in the BridgeDeck app.</p> : <>
      {logins.length > 6 && <label className="passwords-search"><Search size={14} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a site or user name" /></label>}
      {logins.length ? <div className="passwords-list">
        {found.map(l => { const k = key(l); return <div key={k} className="passwords-row">
          <div className="grow"><strong>{siteOf(l.origin) || l.origin}</strong><small>{l.username || '(no user name)'}</small></div>
          <code className="passwords-secret">{shown[k] ?? '••••••••'}</code>
          <button className="cal-icon" title={shown[k] !== undefined ? 'Hide' : 'Show the password'} aria-label={shown[k] !== undefined ? 'Hide the password' : 'Show the password'} onClick={() => void toggle(l)}>{shown[k] !== undefined ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          <button className="cal-icon" title="Delete" aria-label="Delete this password" onClick={() => void remove(l)}><Trash2 size={14} /></button>
        </div> })}
      </div> : <p className="hint">No saved passwords yet. After you sign in on a site in BridgeDeck, it offers to save the password.</p>}
      {never.length > 0 && <>
        <strong className="passwords-never-title">Never saved for</strong>
        <div className="passwords-never">{never.map(o => <span key={o} className="class-time">{siteOf(o) || o}<button className="cal-icon" title="Offer to save on this site again" onClick={() => void passwordUnblock(o).then(load).catch(e => setError(errorText(e, 'Couldn’t change it')))}><Trash2 size={11} /></button></span>)}</div>
      </>}
    </>}
    {error && <p className="cal-error">{error}</p>}
  </Card>
}
