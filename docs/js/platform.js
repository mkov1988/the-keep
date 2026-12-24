// The page host's optional services: a save in his account, a look in his inbox, a voice.
// Every one of them can be missing or fail, and the game still runs.
const host = () => (typeof window !== 'undefined' ? window.claude : null);
/** False on a plain web page, where there is no host: no account save, no look in the inbox, no voice. */
export const hasHost = () => { const h = host(); return !!h && typeof h.use === 'function'; };
const within = (p, ms, fallback = null) => Promise.race([Promise.resolve(p).catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
const LOCAL_KEY = 'the-keep-save-v1';
const readLocal = () => { try { const t = localStorage.getItem(LOCAL_KEY); return t ? JSON.parse(t) : null; } catch { return null; } };
const writeLocal = (d) => { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(d)); } catch { /* private mode: nothing to do */ } };

const clone = (d) => JSON.parse(JSON.stringify(d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const codeOf = (e) => String((e && (e.code || e.message)) || e);
/** Errors that a retry cannot fix. */
const FINAL = /^(invalid_argument|quota_exceeded|not_granted|revoked|capability_disabled|capability_removed|transform_error)$/;

/**
 * The save. It lives in his account when the host offers a database, and on this device as a spare copy.
 * Three rules keep one device from wiping what another saved:
 *   1. nothing is written to the account before the account has said what it holds (a copy kept from an
 *      earlier visit does not count as an answer);
 *   2. before every write the account is read again, and if it changed since this page last saw it, the game
 *      decides (onLate) instead of the write going through;
 *   3. one write at a time, and only after a change.
 */
export class Store {
    constructor() { this.doc = null; this.mode = 'device'; this.busy = false; this.next = null; this.timer = 0; this.onMode = null; this.onLate = null; this.onSaved = null; this.error = ''; this.hold = false; this.seen = 0; this.tries = 0; this.checking = false; }
    /** Read the account's copy. cached means the store has not confirmed it yet. Rejects when the store cannot answer. */
    async read(doc) {
        const snap = await doc.get(), cached = !!(snap && snap.metadata && snap.metadata.fromCache);
        const d = snap && snap.exists && typeof snap.data === 'function' ? snap.data() : null;
        return { cached, data: d && typeof d === 'object' ? clone(d) : null };      // the store's own object is frozen: work on a copy
    }
    /** Read the save. Resolves within about ms even if the host never answers. */
    async open(ms = 10000) {
        const local = readLocal(); let remote = null, old = null, answered = false;
        const attach = async () => {
            const h = host(); if (!h || typeof h.use !== 'function') return false;
            const db = await h.use('db'); if (!db || typeof db.doc !== 'function') return false;
            const doc = db.doc('save/main');
            for (let i = 0; ; i++) {
                let got = null;
                try { got = await this.read(doc); } catch (e) { this.error = codeOf(e); if (FINAL.test(this.error) || i >= 8) return false; }
                if (got && !got.cached) { remote = got.data; break; }
                if (got && got.data) old = got.data;        // fit to show, not proof of what is stored
                await sleep(Math.min(30000, 2500 * (i + 1)));
            }
            this.doc = doc; this.seen = remote ? remote.updatedAt || 0 : 0; answered = true; this.error = ''; this.setMode('account');
            return true;
        };
        const late = attach().catch((e) => { this.error = codeOf(e); return false; });
        await within(late, ms, false);
        if (!answered) late.then((ok) => { if (ok && this.onLate) this.onLate(remote); });   // the account answered after we gave up waiting
        const theirs = answered ? remote : old;
        const pick = theirs && local ? ((local.updatedAt || 0) > (theirs.updatedAt || 0) + 1000 ? local : theirs) : theirs || local;
        return { data: pick, from: pick ? (pick === local ? 'device' : 'account') : null };
    }
    setMode(m) { if (m !== this.mode) { this.mode = m; if (this.onMode) this.onMode(m); } }
    /** Save after a change. Never called on load: the first save follows his first click. */
    save(state) {
        const copy = clone(state); writeLocal(copy);
        this.next = copy; if (!this.doc || this.hold) return;
        clearTimeout(this.timer); this.timer = setTimeout(() => this.pump(), 700);
    }
    /** The game took the account's copy as its own: nothing of ours is waiting to go up. */
    adopt(state) { this.next = null; clearTimeout(this.timer); this.seen = Math.max(this.seen, state.updatedAt || 0); writeLocal(clone(state)); }
    async pump() {
        if (this.busy || !this.next || !this.doc || this.hold) return;      // one write at a time
        this.busy = true;
        while (this.next && !this.hold) {
            const d = this.next; this.next = null;
            try {
                const got = await this.read(this.doc);
                if (!got.cached && got.data && (got.data.updatedAt || 0) > this.seen) {       // another device saved since we last looked
                    this.next = this.next || d; this.seen = got.data.updatedAt || 0; this.busy = false;
                    if (this.onLate) this.onLate(got.data); else this.pump();
                    return;
                }
                await this.doc.set(d); this.seen = Math.max(this.seen, d.updatedAt || 0); this.error = ''; this.tries = 0; this.setMode('account');
                if (this.onSaved) this.onSaved(d);
            } catch (e) {
                this.error = codeOf(e); this.setMode('device'); this.next = this.next || d;
                if (!FINAL.test(this.error) && this.tries++ < 6) { clearTimeout(this.timer); this.timer = setTimeout(() => this.pump(), 4000 * this.tries); }
                break;
            }
        }
        this.busy = false;
    }
    /** Look whether another device saved since this page last read. Called when he comes back to the tab. */
    async check() {
        if (!this.doc || this.busy || this.checking || this.hold) return;
        this.checking = true;
        try { const got = await this.read(this.doc); if (!got.cached && got.data && (got.data.updatedAt || 0) > this.seen) { this.seen = got.data.updatedAt || 0; if (this.onLate) this.onLate(got.data); } } catch { /* the next look will do */ }
        this.checking = false;
    }
}

function unwrap(res) {
    if (!res || typeof res !== 'object') return null;
    if (typeof res.payload === 'string') { try { const j = JSON.parse(res.payload); if (j && typeof j === 'object') return j; } catch { /* not JSON */ } }
    for (const k of ['structuredContent', 'payload']) { const v = res[k]; if (v && typeof v === 'object') { if (Array.isArray(v.threads) || !Object.keys(v).length) return v; if (v.structuredContent && typeof v.structuredContent === 'object') return v.structuredContent; } }
    if (Array.isArray(res.threads)) return res;
    if (Array.isArray(res.content)) for (const part of res.content) if (part && typeof part.text === 'string') { try { const j = JSON.parse(part.text); if (j && typeof j === 'object') return j; } catch { /* not JSON */ } }
    return null;
}
let mcpP = null;
/**
 * Look in his Gmail for the newest email that arrived after sinceMs. Resolves
 * { ok: true, found: { subject, sender, at } | null } or { ok: false, code }.
 * The first call makes the host ask his permission, so the first call must follow a click.
 */
export async function findMail(query, sinceMs) {
    try {
        const h = host(); if (!h || typeof h.use !== 'function') return { ok: false, code: 'unavailable' };
        mcpP = mcpP || h.use('mcp'); const mcp = await within(mcpP, 12000); if (!mcp || typeof mcp.callTool !== 'function') { mcpP = null; return { ok: false, code: 'unavailable' }; }
        const q = `${query} after:${Math.floor(sinceMs / 1000) - 120}`;
        // the host may be waiting on his answer to its permission question: give that two minutes, no more
        const SLOW = {}, res = await Promise.race([mcp.callTool('Gmail', 'search_threads', { query: q, pageSize: 5, view: 'THREAD_VIEW_SUMMARY' }, { cache: false }), new Promise((r) => setTimeout(() => r(SLOW), 120000))]);
        if (res === SLOW) return { ok: false, code: 'slow' };
        const data = unwrap(res); if (!data) return { ok: false, code: 'unreadable' };
        let best = null;
        for (const th of data.threads || []) for (const m of th.messages || []) {
            const at = Number(m.internalDate) || Date.parse(m.date) || 0;
            if (at >= sinceMs - 60000 && (!best || at > best.at)) best = { at, subject: String(m.subject || '').slice(0, 120), sender: String(m.sender || '').slice(0, 80) };
        }
        return { ok: true, found: best };
    } catch (e) { return { ok: false, code: String((e && e.code) || 'failed'), message: String((e && e.message) || '') }; }
}

let ttsP = null;
/** Say a line aloud. Only called after he turned the voice on with a click. */
export async function speak(text) {
    try { const h = host(); if (!h || typeof h.use !== 'function') return false; ttsP = ttsP || h.use('tts'); const t = await within(ttsP, 6000); if (!t || typeof t.speak !== 'function') return false; if (typeof t.stop === 'function') t.stop(); await t.speak(text, { voice: 'rounded' }); return true; } catch (e) { return e && e.code === 'not_granted' ? 'off' : false; }
}
/** Whether the host offers a voice in this view. The answer can take a while, so the button stays hidden until it is yes. */
export async function voiceOffered() {
    try { const h = host(); if (!h || typeof h.use !== 'function') return false; ttsP = ttsP || h.use('tts'); const t = await ttsP; return !!(t && typeof t.speak === 'function'); } catch { return false; }
}
export function hush() { if (ttsP) ttsP.then((t) => t && t.stop && t.stop()).catch(() => {}); }
