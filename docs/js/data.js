// The game's text is kept locked on this page. It opens with the key that the private link carries.
const NAME = 'the-keep-key';
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
/** Say why the game is not starting, and start nothing. */
function stop(text) {
    window.__keepStop = true;
    const m = document.getElementById('bootMsg'); if (m) m.textContent = text;
    const bar = document.querySelector('#boot .load'); if (bar) bar.hidden = true;
    return new Promise(() => {});
}
async function unlock() {
    const pick = (t) => (/(?:^|[#?&])k=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(t) || [])[1];
    let kept = null; try { kept = localStorage.getItem(NAME); } catch { /* storage is off: the link still works */ }
    const keys = [pick(location.hash), pick(location.search), kept].filter(Boolean);
    if (!keys.length || !(window.crypto && crypto.subtle)) return stop('This page is locked. Open it with your private link.');
    let file;
    try { const r = await fetch(new URL('../assets/data.bin', import.meta.url)); if (!r.ok) throw new Error(String(r.status)); file = new Uint8Array(await r.arrayBuffer()); }
    catch { return stop('The game could not load. Check the connection, then reload the page.'); }
    for (const k of keys) {
        try {
            const key = await crypto.subtle.importKey('raw', bytes(k), 'AES-GCM', false, ['decrypt']);
            const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: file.subarray(0, 12) }, key, file.subarray(12));
            try { localStorage.setItem(NAME, k); } catch { /* storage is off */ }
            return JSON.parse(new TextDecoder().decode(plain));
        } catch { /* not the key: try the next one */ }
    }
    return stop('This page is locked. Open it with your private link.');
}
const D = await unlock();
export const COST = D.COST, GOLD_CAP = D.GOLD_CAP, HELP = D.HELP, RES = D.RES, SITE_INFO = D.SITE_INFO, START = D.START, STEPS = D.STEPS, STEP_IDS = D.STEP_IDS, STEWARD = D.STEWARD, TEXT = D.TEXT, TIER = D.TIER;
