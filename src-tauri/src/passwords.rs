//! Saved passwords for web pages, as a browser keeps them: offered for saving after a sign-in,
//! filled in on that site's sign-in form, kept on this computer only.
//!
//! They're in one file in the app's data folder, encrypted (AES-256-GCM) with a key kept in the OS
//! credential store (macOS Keychain, Windows Credential Manager), which holds just the key:
//! Windows' store takes only a few KB per item, and one item means one Keychain prompt on a Mac.
//!
//! A page talks to BridgeDeck the way its shortcuts do (webkeys.rs): it opens
//! `https://bridgedeck.invalid/pw-offer?u=…&p=…`, which is caught and cancelled. The site a password
//! is offered for is the page's own address as BridgeDeck sees it, never something the page says,
//! so a page can only offer passwords for itself; nothing is saved until the person says so, and
//! the password stays here (the window is told only the site and the user name). Filling sends a
//! site its own saved sign-in, into the page itself (not its frames), and only while the page is
//! still on that site.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, Url};

const SERVICE: &str = "dev.bridgedeck.app";
const ACCOUNT: &str = "web-passwords-key";
const HOST: &str = "bridgedeck.invalid";
const MAX_FIELD: usize = 512;
/// Offers waiting for an answer, at most (a page can't pile them up).
const MAX_PENDING: usize = 8;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Login {
    /// `https://example.com` (scheme, host and port: the site the password belongs to).
    pub origin: String,
    pub username: String,
    pub password: String,
    pub saved: u64,
    pub used: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Vault {
    pub logins: Vec<Login>,
    /// Sites the person said never to save for.
    pub never: Vec<String>,
}

/// What the window sees of a saved password (never the password itself).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    origin: String,
    username: String,
    saved: u64,
    used: u64,
}

struct Pending {
    label: String,
    login: Login,
}

static VAULT: Mutex<Option<Vault>> = Mutex::new(None);
static FILE: OnceLock<PathBuf> = OnceLock::new();
static PENDING: Mutex<Option<HashMap<u64, Pending>>> = Mutex::new(None);
static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
/// Offer to save (`.0`) and fill in automatically (`.1`): Settings → Web pages.
static SETTINGS: Mutex<(bool, bool)> = Mutex::new((true, true));

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A page's site, as passwords are kept: web pages only.
pub fn origin_of(url: &Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

// ---- The file ----

pub fn encrypt(key: &[u8; 32], vault: &Vault) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let mut nonce = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce);
    let plain = serde_json::to_vec(vault).map_err(|e| e.to_string())?;
    let sealed = cipher.encrypt(Nonce::from_slice(&nonce), plain.as_ref()).map_err(|_| "Couldn't encrypt the passwords".to_string())?;
    Ok([nonce.to_vec(), sealed].concat())
}

pub fn decrypt(key: &[u8; 32], bytes: &[u8]) -> Result<Vault, String> {
    if bytes.len() < 12 + 16 {
        return Err("The passwords file is damaged".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let plain = cipher.decrypt(Nonce::from_slice(&bytes[..12]), &bytes[12..]).map_err(|_| "The passwords file can't be opened with this computer's key".to_string())?;
    serde_json::from_slice(&plain).map_err(|e| e.to_string())
}

/// The key from the credential store, made the first time.
fn key(create: bool) -> Result<Option<[u8; 32]>, String> {
    let entry = keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())?;
    match entry.get_secret() {
        Ok(bytes) if bytes.len() == 32 => Ok(Some(bytes.try_into().expect("32 bytes"))),
        Ok(_) => Err("The passwords key in the credential store is damaged".into()),
        Err(keyring::Error::NoEntry) if create => {
            let mut key = [0u8; 32];
            rand::thread_rng().fill_bytes(&mut key);
            entry.set_secret(&key).map_err(|e| e.to_string())?;
            Ok(Some(key))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// The saved passwords (read once, then kept in memory).
fn with_vault<T>(f: impl FnOnce(&mut Vault) -> T) -> Result<T, String> {
    let mut guard = VAULT.lock().map_err(|_| "passwords lock poisoned")?;
    if guard.is_none() {
        let file = FILE.get().ok_or("Passwords aren't ready")?;
        let vault = match std::fs::read(file) {
            Ok(bytes) => decrypt(&key(false)?.ok_or("The passwords key is missing from the credential store")?, &bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vault::default(),
            Err(e) => return Err(e.to_string()),
        };
        *guard = Some(vault);
    }
    Ok(f(guard.as_mut().expect("loaded")))
}

fn write(vault: &Vault) -> Result<(), String> {
    let file = FILE.get().ok_or("Passwords aren't ready")?;
    let key = key(true)?.ok_or("No passwords key")?;
    let bytes = encrypt(&key, vault)?;
    let part = file.with_extension("partial");
    std::fs::write(&part, bytes).and_then(|_| std::fs::rename(&part, file)).map_err(|e| format!("Couldn't save the passwords: {e}"))
}

/// Changes the saved passwords and writes them.
fn change<T>(f: impl FnOnce(&mut Vault) -> T) -> Result<T, String> {
    let (out, copy) = with_vault(|v| {
        let out = f(v);
        (out, v.clone())
    })?;
    write(&copy)?;
    Ok(out)
}

/// Adds or updates a sign-in (the same site and user name: the new password).
pub fn upsert(vault: &mut Vault, login: Login) {
    match vault.logins.iter_mut().find(|l| l.origin == login.origin && l.username == login.username) {
        Some(found) => {
            found.password = login.password;
            found.saved = login.saved;
        }
        None => vault.logins.push(login),
    }
}

/// A site's sign-ins, the last one used first.
pub fn for_site<'v>(vault: &'v Vault, origin: &str) -> Vec<&'v Login> {
    let mut list: Vec<&Login> = vault.logins.iter().filter(|l| l.origin == origin).collect();
    list.sort_by_key(|l| std::cmp::Reverse(l.used.max(l.saved)));
    list
}

pub fn init(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = FILE.set(dir.join("passwords.bin"));
    }
}

// ---- Pages ----

/// A sign-in a page reports (`pw-offer`): the user name and password, each within limits.
pub fn parse_offer(url: &Url) -> Option<(String, String)> {
    if url.host_str() != Some(HOST) || url.path() != "/pw-offer" {
        return None;
    }
    let (mut user, mut pass) = (String::new(), None);
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "u" => user = v.trim().chars().take(MAX_FIELD).collect(),
            "p" => pass = Some(v.chars().take(MAX_FIELD).collect::<String>()),
            _ => {}
        }
    }
    pass.filter(|p| !p.is_empty()).map(|p| (user, p))
}

/// A `pw-offer` address from the page `label` (always cancelled). The page's own address says which
/// site it's for. A new sign-in, or a new password for a saved one, is offered to the person.
pub fn handle(app: &AppHandle, label: &str, page: impl FnOnce() -> Option<Url>, url: &Url) -> bool {
    if url.host_str() != Some(HOST) || url.path() != "/pw-offer" {
        return false;
    }
    let (offer, _) = *SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    let Some((username, password)) = parse_offer(url) else { return true };
    let Some(origin) = page().as_ref().and_then(origin_of) else { return true };
    if !offer {
        return true;
    }
    let known = with_vault(|v| (v.never.contains(&origin), for_site(v, &origin).iter().find(|l| l.username == username).map(|l| l.password == password)));
    let Ok((never, same)) = known else { return true };
    if never || same == Some(true) {
        return true;
    }
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    if let Ok(mut pending) = PENDING.lock() {
        let pending = pending.get_or_insert_with(HashMap::new);
        // One offer per page: a newer one replaces it.
        pending.retain(|_, p| p.label != label);
        if pending.len() >= MAX_PENDING {
            return true;
        }
        let t = now();
        pending.insert(id, Pending { label: label.to_string(), login: Login { origin: origin.clone(), username: username.clone(), password, saved: t, used: t } });
    }
    let _ = app.emit_to("main", "password-offer", json!({ "id": id, "label": label, "origin": origin, "username": username, "update": same == Some(false) }));
    true
}

/// The script that fills a site's sign-in into its page: the password field and the user name
/// before it (or, on the first step of a two-step sign-in, just the user name). It does nothing
/// unless the page is still on `origin`, fills only empty fields, and keeps trying for a few
/// seconds for forms that appear late.
pub fn fill_script(origin: &str, username: &str, password: &str) -> String {
    let (o, u, p) = (json!(origin), json!(username), json!(password));
    format!(
        r#"(function(O,U,P){{
if(location.origin!==O)return;
var seen=function(el){{var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(el).visibility!=='hidden'}};
var set=function(el,v){{var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(el,v);el.dispatchEvent(new Event('input',{{bubbles:true}}));el.dispatchEvent(new Event('change',{{bubbles:true}}))}};
var userBefore=function(pw){{var all=[].slice.call(document.querySelectorAll('input')).filter(seen),i=all.indexOf(pw);for(var j=i-1;j>=0;j--){{var t=(all[j].type||'text').toLowerCase();if(t==='text'||t==='email'||t==='tel')return all[j]}}return null}};
var fill=function(){{
var pw=[].slice.call(document.querySelectorAll('input[type=password]')).filter(seen)[0];
if(pw){{if(!pw.value)set(pw,P);var u=userBefore(pw);if(u&&!u.value&&U)set(u,U);return true}}
var only=[].slice.call(document.querySelectorAll('input[autocomplete~=username],input[type=email],input[name*=user i],input[name*=email i],input[id*=user i],input[id*=email i]')).filter(seen)[0];
if(only&&!only.value&&U){{set(only,U)}}return false}};
if(!fill()){{var n=0,t=setInterval(function(){{if(fill()||++n>16)clearInterval(t)}},500)}}
}})({o},{u},{p});"#
    )
}

/// The page script that notices sign-ins (the page itself, not its frames). When a form with a
/// password is sent, it's kept in the page's own session storage; once the site has moved on (the
/// next page of the same site, or the same page without the password any more, for sign-ins done
/// by script), it's offered to BridgeDeck. A sign-in that didn't go through (the password still in
/// the form) isn't offered.
pub const PAGE_SCRIPT: &str = r#"(function(){
if(window.top!==window||window.__bdPw)return;window.__bdPw=1;
var KEY='__bdPwOffer';
var seen=function(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0};
var grab=function(root){
var pws=[].slice.call((root&&root.querySelectorAll?root:document).querySelectorAll('input[type=password]')).filter(function(i){return i.value&&seen(i)});
if(!pws.length)pws=[].slice.call(document.querySelectorAll('input[type=password]')).filter(function(i){return i.value&&seen(i)});
if(!pws.length)return null;var pw=pws[pws.length>1?pws.length-1:0];
var all=[].slice.call(document.querySelectorAll('input')).filter(seen),i=all.indexOf(pw),user='';
for(var j=i-1;j>=0;j--){var t=(all[j].type||'text').toLowerCase();if((t==='text'||t==='email'||t==='tel')&&all[j].value){user=all[j].value;break}}
if(!user){try{user=sessionStorage.getItem(KEY+'u')||''}catch(e){}}
return{u:user,p:pw.value}};
var keep=function(root){var c=grab(root);if(!c)return;try{sessionStorage.setItem(KEY,JSON.stringify({u:c.u,p:c.p,at:Date.now()}))}catch(e){}};
var keepUser=function(){var u=[].slice.call(document.querySelectorAll('input[type=email],input[autocomplete~=username]')).filter(function(i){return i.value&&seen(i)})[0];if(u)try{sessionStorage.setItem(KEY+'u',u.value)}catch(e){}};
addEventListener('submit',function(e){keepUser();keep(e.target)},true);
addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('button,input[type=submit],[role=button]');if(b){keepUser();keep(b.form||document)}},true);
addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target&&e.target.tagName==='INPUT'){keepUser();if(e.target.type==='password')keep(e.target.form||document)}},true);
var report=function(){var raw;try{raw=sessionStorage.getItem(KEY)}catch(e){}if(!raw)return;var c;try{c=JSON.parse(raw)}catch(e){}
if(!c||Date.now()-c.at>120000){try{sessionStorage.removeItem(KEY)}catch(e){}return}
var still=[].slice.call(document.querySelectorAll('input[type=password]')).some(function(i){return i.value===c.p&&seen(i)});if(still)return;
try{sessionStorage.removeItem(KEY);sessionStorage.removeItem(KEY+'u')}catch(e){}
location.href='https://bridgedeck.invalid/pw-offer?u='+encodeURIComponent(c.u)+'&p='+encodeURIComponent(c.p)};
var start=function(){setTimeout(report,700);setInterval(report,1500)};
if(document.readyState==='complete')start();else addEventListener('load',start);
})();"#;

/// After a page loads: its site's last-used sign-in is filled in (when that's on).
pub fn page_loaded(view: &tauri::Webview, url: &Url) {
    let (_, fill) = *SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    let Some(origin) = origin_of(url) else { return };
    if !fill {
        return;
    }
    let Ok(Some(login)) = with_vault(|v| for_site(v, &origin).first().map(|l| (*l).clone())) else { return };
    let _ = view.eval(fill_script(&login.origin, &login.username, &login.password));
}

// ---- Commands ----

/// Offer to save passwords, and fill them in on their sites (Settings → Web pages).
#[tauri::command]
pub fn passwords_settings(offer: bool, fill: bool) {
    *SETTINGS.lock().unwrap_or_else(|e| e.into_inner()) = (offer, fill);
}

/// The person's answer to an offer: "save" (or update), "never" for this site, or anything else to let it go.
#[tauri::command]
pub fn password_answer(id: u64, answer: String) -> Result<(), String> {
    let pending = PENDING.lock().map_err(|_| "passwords lock poisoned")?.as_mut().and_then(|p| p.remove(&id));
    let Some(Pending { login, .. }) = pending else { return Ok(()) };
    match answer.as_str() {
        "save" => change(|v| upsert(v, login)),
        "never" => change(|v| {
            if !v.never.contains(&login.origin) {
                v.never.push(login.origin.clone());
            }
        }),
        _ => Ok(()),
    }
}

/// Every saved sign-in (without passwords), and the sites never saved for.
#[tauri::command]
pub fn passwords_list() -> Result<serde_json::Value, String> {
    with_vault(|v| {
        let mut list: Vec<Saved> = v.logins.iter().map(|l| Saved { origin: l.origin.clone(), username: l.username.clone(), saved: l.saved, used: l.used }).collect();
        list.sort_by(|a, b| a.origin.cmp(&b.origin).then(a.username.cmp(&b.username)));
        json!({ "logins": list, "never": v.never })
    })
}

/// A saved password, to show in Settings.
#[tauri::command]
pub fn password_reveal(origin: String, username: String) -> Result<String, String> {
    with_vault(|v| v.logins.iter().find(|l| l.origin == origin && l.username == username).map(|l| l.password.clone()))?.ok_or_else(|| "No such password".into())
}

#[tauri::command]
pub fn password_delete(origin: String, username: String) -> Result<(), String> {
    change(|v| v.logins.retain(|l| !(l.origin == origin && l.username == username)))
}

/// Saving is offered again on a site that was set to never.
#[tauri::command]
pub fn password_unblock(origin: String) -> Result<(), String> {
    change(|v| v.never.retain(|o| o != &origin))
}

/// The user names saved for the site a page (Browser tab name) is on, the last used first.
#[tauri::command]
pub fn passwords_for_page(app: AppHandle, tab: String) -> Result<Vec<String>, String> {
    let Some(origin) = app.get_webview(&format!("browser-{tab}")).and_then(|v| v.url().ok()).as_ref().and_then(origin_of) else { return Ok(Vec::new()) };
    with_vault(|v| for_site(v, &origin).iter().map(|l| l.username.clone()).collect())
}

/// Fills a saved sign-in into the page (picked from the key button in its toolbar).
#[tauri::command]
pub fn password_fill(app: AppHandle, tab: String, username: String) -> Result<(), String> {
    let view = app.get_webview(&format!("browser-{tab}")).ok_or("No such page")?;
    let origin = view.url().ok().as_ref().and_then(origin_of).ok_or("This page has no saved passwords")?;
    let login = change(|v| {
        let found = v.logins.iter_mut().find(|l| l.origin == origin && l.username == username)?;
        found.used = now();
        Some(found.clone())
    })?
    .ok_or("No such password")?;
    view.eval(fill_script(&login.origin, &login.username, &login.password)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_opens_only_with_its_key() {
        let mut vault = Vault::default();
        upsert(&mut vault, Login { origin: "https://example.com".into(), username: "me@x.org".into(), password: "hunter2".into(), saved: 1, used: 1 });
        let key = [7u8; 32];
        let sealed = encrypt(&key, &vault).unwrap();
        assert!(!String::from_utf8_lossy(&sealed).contains("hunter2"), "encrypted on disk");
        assert_eq!(decrypt(&key, &sealed).unwrap(), vault);
        assert!(decrypt(&[8u8; 32], &sealed).is_err());
        let mut damaged = sealed.clone();
        damaged[20] ^= 1;
        assert!(decrypt(&key, &damaged).is_err());
        // A new nonce each time: the same passwords don't make the same file.
        assert_ne!(encrypt(&key, &vault).unwrap(), sealed);
    }

    #[test]
    fn keeps_one_password_per_site_and_name() {
        let login = |o: &str, u: &str, p: &str, t: u64| Login { origin: o.into(), username: u.into(), password: p.into(), saved: t, used: t };
        let mut v = Vault::default();
        upsert(&mut v, login("https://a.com", "me", "1", 1));
        upsert(&mut v, login("https://a.com", "me", "2", 5));
        upsert(&mut v, login("https://a.com", "you", "3", 3));
        upsert(&mut v, login("https://b.com", "me", "4", 9));
        assert_eq!(v.logins.len(), 3);
        let a: Vec<(&str, &str)> = for_site(&v, "https://a.com").iter().map(|l| (l.username.as_str(), l.password.as_str())).collect();
        assert_eq!(a, vec![("me", "2"), ("you", "3")], "the newest first, updated in place");
    }

    #[test]
    fn reads_offers_and_sites_safely() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert_eq!(parse_offer(&url("https://bridgedeck.invalid/pw-offer?u=me%40x.org&p=p%26ss")), Some(("me@x.org".into(), "p&ss".into())));
        assert_eq!(parse_offer(&url("https://bridgedeck.invalid/pw-offer?u=me")), None, "no password, no offer");
        assert_eq!(parse_offer(&url("https://evil.example/pw-offer?u=a&p=b")), None);
        assert_eq!(parse_offer(&url(&format!("https://bridgedeck.invalid/pw-offer?u=a&p={}", "x".repeat(2000)))).unwrap().1.len(), MAX_FIELD);
        assert_eq!(origin_of(&url("https://Login.Example.com:8443/a?b")).as_deref(), Some("https://login.example.com:8443"));
        assert_eq!(origin_of(&url("about:blank")), None);
        assert_eq!(origin_of(&url("file:///etc/passwd")), None);
    }

    #[test]
    fn fill_script_checks_the_site_and_quotes_safely() {
        let s = fill_script("https://a.com", "me\"</script>", "p'\\\n");
        assert!(s.contains("if(location.origin!==O)return;"));
        assert!(s.contains(r#"})("https://a.com","me\"</script>","p'\\\n");"#));
    }
}
