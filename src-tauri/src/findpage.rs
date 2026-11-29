//! Find in page (⌘F / Ctrl+F): a script run in the web page marks every match of what's typed
//! (with the CSS Highlight API where there is one, else the selection) and scrolls to the current
//! one; it answers with how many there are and which one is showing.

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Manager};

/// Called as `FIND(query, step)`; answers "count,current" (current counts from 1; 0: none).
const FIND: &str = r#"(function (q, step) {
  try {
    var S = window.__bdFind || (window.__bdFind = { q: '', ranges: [], i: -1 });
    if (S.hl === undefined) {
      S.hl = false;
      if (window.CSS && CSS.highlights && window.Highlight && window.CSSStyleSheet) {
        try {
          var sheet = new CSSStyleSheet();
          sheet.replaceSync('::highlight(bd-find){background-color:#fde047;color:#111}::highlight(bd-find-now){background-color:#fb923c;color:#111}');
          document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
          S.hl = true;
        } catch (e) {}
      }
    }
    var unpaint = function () {
      if (S.hl) { CSS.highlights.delete('bd-find'); CSS.highlights.delete('bd-find-now'); }
      else if (S.ranges.length) { getSelection().removeAllRanges(); }
    };
    if (step === 'clear' || !q) { unpaint(); S.ranges = []; S.i = -1; S.q = ''; return '0,0'; }
    var build = function () {
      unpaint();
      S.q = q; S.ranges = []; S.i = -1;
      var re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      var seen = new Map();
      var shown = function (el) {
        var v = seen.get(el);
        if (v === undefined) {
          v = el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
          seen.set(el, v);
        }
        return v;
      };
      var root = document.body || document.documentElement;
      var walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
        var p = n.parentElement;
        return !p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|OPTION)$/.test(p.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      } });
      for (var n = walk.nextNode(); n && S.ranges.length < 1000; n = walk.nextNode()) {
        var text = n.nodeValue;
        if (!text || text.length < q.length) continue;
        re.lastIndex = 0;
        var m, ok = null;
        while ((m = re.exec(text)) && S.ranges.length < 1000) {
          if (ok === null) ok = shown(n.parentElement);
          if (!ok) break;
          var r = document.createRange();
          r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
          S.ranges.push(r);
        }
      }
      // The first match on screen or below it, as browsers do.
      for (var i = 0; i < S.ranges.length; i++) { if (S.ranges[i].getBoundingClientRect().bottom >= 0) { S.i = i; break; } }
      if (S.i < 0 && S.ranges.length) S.i = 0;
    };
    var current = S.ranges[S.i];
    // A page that changed since (ranges follow the page, so a removed match shrinks to nothing).
    var stale = !current || current.collapsed || !current.startContainer.isConnected || String(current).toLowerCase() !== q.toLowerCase();
    if (step === 'new' || q !== S.q || stale) build();
    else if (step === 'next') S.i = (S.i + 1) % S.ranges.length;
    else if (step === 'prev') S.i = (S.i - 1 + S.ranges.length) % S.ranges.length;
    var now = S.ranges[S.i];
    if (S.hl) {
      if (S.ranges.length) CSS.highlights.set('bd-find', new Highlight(...S.ranges)); else CSS.highlights.delete('bd-find');
      if (now) CSS.highlights.set('bd-find-now', new Highlight(now)); else CSS.highlights.delete('bd-find-now');
    } else if (now) {
      var sel = getSelection(); sel.removeAllRanges(); sel.addRange(now);
    }
    if (now) {
      var box = now.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) {
        var el = now.startContainer.parentElement;
        if (el && el.getBoundingClientRect().height < innerHeight / 2) el.scrollIntoView({ block: 'center', inline: 'nearest' });
        else window.scrollBy(0, box.top - innerHeight / 2);
      }
    }
    return S.ranges.length + ',' + (S.i + 1);
  } catch (e) { return '0,0'; }
})"#;

#[derive(Debug, Serialize, PartialEq)]
pub struct Found {
    pub count: u32,
    pub current: u32,
}

/// The script's answer, as the web view hands it over (a JSON string).
fn parse(out: &str) -> Found {
    let text = serde_json::from_str::<String>(out).unwrap_or_else(|_| out.trim_matches('"').to_string());
    let mut parts = text.split(',').map(|p| p.trim().parse::<u32>().unwrap_or(0));
    let count = parts.next().unwrap_or(0);
    let current = parts.next().unwrap_or(0).min(count);
    Found { count, current }
}

/// Finds `query` in a web page: `step` is "new" (what's typed changed), "next", "prev" or "clear".
#[tauri::command]
pub async fn browser_find(app: AppHandle, tab: String, query: String, step: String) -> Result<Found, String> {
    if !matches!(step.as_str(), "new" | "next" | "prev" | "clear") {
        return Err("Unknown step".into());
    }
    let view = app.get_webview(&crate::browser::label(&tab)?).ok_or("That page isn't open")?;
    let query: String = query.chars().take(200).collect();
    let (tx, rx) = std::sync::mpsc::channel();
    view.eval_with_callback(format!("{FIND}({},{})", json!(query), json!(step)), move |out| {
        let _ = tx.send(out);
    })
    .map_err(|e| e.to_string())?;
    let out = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(4)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "The page didn't answer".to_string())?;
    Ok(parse(&out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_read_from_either_web_view() {
        assert_eq!(parse("\"12,3\""), Found { count: 12, current: 3 });
        assert_eq!(parse("12,3"), Found { count: 12, current: 3 });
        assert_eq!(parse("null"), Found { count: 0, current: 0 });
        assert_eq!(parse(""), Found { count: 0, current: 0 });
        assert_eq!(parse("\"2,9\""), Found { count: 2, current: 2 });
    }

    #[test]
    fn the_query_is_passed_as_a_string() {
        let call = format!("{FIND}({},{})", json!("a') + alert(1) + ('"), json!("new"));
        assert!(call.ends_with(r#"("a') + alert(1) + ('","new")"#));
    }
}
