// Everything drawn with HTML on top of the map: bars, buttons, the drawer, cards.
// Text that comes from outside the page (his inbox, his typing) is only ever set with textContent.
import { STEPS, STEP_IDS, COST, TIER, HELP, SITE_INFO, RES, TEXT } from './data.js';
import * as S from './state.js';
import { CD, DAWN, left as foesLeft } from './battle.js';

const ICON = {
    wood: '<path d="M6 8h12a2.5 4 0 010 8H6"/><ellipse cx="6" cy="12" rx="2.5" ry="4"/><path d="M6 10.6v2.8M11 11h4M12 14h5"/>',
    stone: '<path d="M4 16l2-7 5-3 6 2 3 6-3 4H7z"/><path d="M11 6l1 6 5 2M12 12l-5 4"/>',
    iron: '<path d="M7 10h10l3 7H4z"/><path d="M7 10l1.2-3h7.6l1.2 3"/>',
    gold: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2"/>',
    scroll: '<path d="M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
    hammer: '<path d="M14 5l5 5-2.5 2.5-5-5zM11.8 9.7L4 17.5 6.5 20l7.8-7.8"/>',
    moon: '<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/>',
    tag: '<path d="M4 12V5h7l9 9-7 7z"/><circle cx="8.5" cy="9.5" r="1.3"/>',
    sound: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11"/>',
    mute: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M17 9.5l4 5M21 9.5l-4 5"/>',
    voice: '<path d="M5 5h14v10H11l-4 4v-4H5z"/><path d="M9 9h6M9 12h4"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 114 2c-.9.7-1.6 1.2-1.6 2.4M12 17.1v.4"/>',
    home: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    lock: '<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 016 0v3"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    gate: '<path d="M5 20V9l7-5 7 5v11"/><path d="M9 20v-6a3 3 0 016 0v6"/>',
    ext: '<path d="M14 5h5v5M19 5l-8 8M11 7H6v11h11v-5"/>',
    star: '<path d="M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 18.9l1-5.4-4-3.8 5.4-.7z"/>',
    flag: '<path d="M6 21V4M6 5h11l-2.5 3.5L17 12H6"/>',
    copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 16V6a2 2 0 012-2h8"/>',
};
const RES_COLOR = { wood: '#c98a4b', stone: '#b9c0cc', iron: '#8fb1d9', gold: '#f2b632' };
const svg = (name, color) => `<svg viewBox="0 0 24 24" fill="none" stroke="${color || 'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`;

/** Make an element. props.icon is one of the fixed icons above; every other text goes in as plain text. */
function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v; else if (k === 'icon') el.innerHTML = Array.isArray(v) ? svg(v[0], v[1]) : svg(v);
        else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) { if (kid == null || kid === false) continue; el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid); }
    return el;
}
const ico = (name, color) => h('span', { icon: [name, color], style: 'display:inline-flex' });
export const clockText = (secs) => { const s = Math.max(0, Math.floor(secs)), hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (hh ? hh + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0'); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const costEl = (s, cost) => h('span', { class: 'cost' }, Object.entries(cost).map(([r, n]) => h('i', { class: s && (s.res[r] || 0) < n ? 'short' : '' }, ico(r, RES_COLOR[r]), String(n))));
const gainsEl = (obj, neg = false) => h('div', { class: 'gains' }, Object.entries(obj).filter(([, n]) => n > 0).map(([r, n]) => h('span', { class: 'gain' + (neg ? ' neg' : '') }, ico(r, RES_COLOR[r]), (neg ? '-' : '+') + n)));
const btn = (label, onclick, cls = '', extra = {}) => h('button', { class: 'btn ' + cls, type: 'button', onclick, ...extra }, label);

export class UI {
    constructor(g) { this.g = g; this.view = null; this.tool = 'fence'; this.sayTimer = 0; this.shown = {}; this.mail = { state: 'idle', text: '' }; }
    $(id) { return document.getElementById(id); }

    mount() {
        const g = this.g;
        this.$('res').replaceChildren(...RES.map((r) => h('div', { class: 'chip', id: 'res-' + r, title: r[0].toUpperCase() + r.slice(1) }, ico(r, RES_COLOR[r]), h('b', { text: '0' }))));
        const tb = (id, icon, label, fn, wide) => h('button', { class: 'ib' + (wide ? ' wide' : ''), id, type: 'button', title: label, 'aria-label': label, icon, onclick: fn });
        this.$('tools').replaceChildren(
            tb('t-names', 'tag', 'Show the name of every building', () => g.toggle('names')), tb('t-sound', 'sound', 'Sound', () => g.toggle('mute')),
            tb('t-voice', 'voice', 'The steward speaks aloud', () => g.toggle('voice'), true), tb('t-home', 'home', 'Back to the keep', () => g.home(), true), tb('t-help', 'help', 'How to play', () => this.help()));
        const db = (id, icon, label, fn, cls = '') => h('button', { class: 'dockbtn ' + cls, id, type: 'button', onclick: fn }, ico(icon), h('div', {}, label, h('small', {})));
        this.$('dock').replaceChildren(db('d-missions', 'scroll', 'Missions', () => g.openMissions()), db('d-build', 'hammer', 'Build', () => g.openBuild()), db('d-defend', 'moon', 'Defend', () => g.defend(), 'feed'));
        this.$('drawerClose').innerHTML = svg('x'); this.$('drawerClose').addEventListener('click', () => g.closeDrawer());
        this.$('steward').querySelector('.face').innerHTML = svg('gate'); this.$('steward').addEventListener('click', () => this.hush());
        this.$('clock').addEventListener('click', () => { if (g.s.run) this.open({ t: 'mission', id: g.s.run.id }); });
        this.$('hud').hidden = false;
    }

    // ── the bars ──
    refresh() {
        const g = this.g, s = g.s, t = S.now(), busy = g.mode === 'battle' || g.mode === 'scene';
        this.$('day').textContent = 'Day ' + S.dayOfGame(s, t);
        for (const r of RES) {
            const el = this.$('res-' + r), locked = (r === 'stone' && !S.done(s, 'bank')) || (r === 'iron' && !S.done(s, 'key'));
            const have = (g.shownRes || s.res)[r] || 0; el.classList.toggle('locked', locked && !have); el.querySelector('b').textContent = String(have);
            el.title = r === 'stone' && locked ? 'Stone needs the Vault' : r === 'iron' && locked ? 'Iron needs the Keysmith' : r === 'gold' && !S.done(s, 'bank') ? `Gold. You can carry ${S.caps(s).gold} until the Vault stands.` : r[0].toUpperCase() + r.slice(1);
        }
        const th = S.threat(s, t), idle = S.idleDays(s, t), avail = S.battleAvailable(s, t), box = this.$('threat');
        box.querySelector('b').textContent = avail ? `Tonight: ${th} creatures` : 'This night is over';
        box.querySelector('span').textContent = !S.anyOpenStep(s) ? 'No step is open. The Feed waits.' : idle ? `${plural(idle, 'idle day')}: ${4 * idle} more creatures` : 'No idle days';
        box.classList.toggle('hot', idle >= 3);
        const open = STEP_IDS.length - S.stepsDone(s), dm = this.$('d-missions'), dbd = this.$('d-build'), dd = this.$('d-defend');
        dm.querySelector('small').textContent = s.run ? 'The clock is running' : open ? `${S.stepsDone(s)} of ${STEP_IDS.length} done` : 'Part one is done';
        let badge = dm.querySelector('.badge'); if (open && !s.run) { if (!badge) { badge = h('span', { class: 'badge' }); dm.appendChild(badge); } badge.textContent = String(open); } else if (badge) badge.remove();
        dbd.querySelector('small').textContent = 'Walls, towers, troops';
        dd.querySelector('small').textContent = avail ? `${th} creatures` : 'Back tomorrow';
        dm.disabled = busy; dbd.disabled = busy || !!s.run; dd.disabled = busy || !!s.run || !avail;
        dm.classList.toggle('pulse', !!s.seen.intro && !s.seen.missions && !busy && !s.run && !S.stepsDone(s));
        dm.classList.toggle('on', !!this.view && (this.view.t === 'missions' || this.view.t === 'mission')); dbd.classList.toggle('on', !!this.view && this.view.t === 'build');
        this.$('t-names').classList.toggle('on', !!s.settings.names); this.$('t-voice').classList.toggle('on', !!s.settings.voice); this.$('t-voice').hidden = !g.voiceOk;
        this.$('t-sound').innerHTML = svg(s.settings.mute ? 'mute' : 'sound'); this.$('t-sound').classList.toggle('on', !s.settings.mute);
        this.$('save').textContent = g.saveMode === 'account' ? 'Progress is saved to your account' : 'Progress is saved on this device';
        this.$('dock').hidden = g.mode === 'battle'; this.$('top').style.opacity = g.mode === 'scene' ? '0.35' : '';
        if (this.view) this.render();
        this.tickClock();
    }
    /** Small numbers that float under the materials when they change. */
    bump(delta) {
        for (const [r, n] of Object.entries(delta || {})) { if (!n) continue; const el = this.$('res-' + r); if (!el) continue; const e = h('em', { class: n < 0 ? 'neg' : '' }, (n > 0 ? '+' : '') + n); el.appendChild(e); setTimeout(() => e.remove(), 1700); }
    }
    toast(text) { const el = h('div', { class: 'toast glass', text }); this.$('toasts').appendChild(el); setTimeout(() => el.remove(), 4300); }
    say(text) {
        const box = this.$('steward'); box.querySelector('p').textContent = text; box.hidden = false; box.style.animation = 'none'; void box.offsetWidth; box.style.animation = '';
        clearTimeout(this.sayTimer); this.sayTimer = setTimeout(() => { box.hidden = true; }, Math.max(7000, text.length * 95));
        this.g.spoke(text);
    }
    hush() { clearTimeout(this.sayTimer); this.$('steward').hidden = true; }

    tickClock() {
        const s = this.g.s, el = this.$('clock');
        if (!s.run || this.g.mode === 'scene') { el.hidden = true; return; }
        const step = STEPS[s.run.id], secs = (S.now() - s.run.startedAt) / 1000, tier = S.tierFor(secs, step.target);
        el.hidden = false; el.className = 'glass ' + tier;
        el.querySelector('small').textContent = step.name; el.querySelector('b').textContent = clockText(secs);
        el.querySelector('span').textContent = tier === 'gold' ? `Gold until ${clockText(step.target * 60)}` : tier === 'silver' ? `Silver until ${clockText(step.target * 90)}` : 'Bronze. Done still counts.';
        const bar = el.querySelector('.track i'); bar.style.width = Math.min(100, secs / (step.target * 90) * 100) + '%'; bar.style.color = tier === 'gold' ? '#f2b632' : tier === 'silver' ? '#dfe5ee' : '#e2a06a';
    }

    // ── the drawer ──
    open(view) { this.view = view; this.$('drawer').hidden = false; this.render(); this.$('drawer').querySelector('.body').scrollTop = 0; this.inset(); }
    close() { this.view = null; this.$('drawer').hidden = true; this.inset(); }
    /** Tell the scene how much of the screen the drawer covers, so the keep stays in view. */
    inset() {
        const d = this.$('drawer'), w = this.g.world; if (!w) return;
        if (d.hidden) { w.setInset(0, 0); return; }
        const r = d.getBoundingClientRect(), sheet = r.width > innerWidth * 0.8;
        w.setInset(sheet ? 0 : innerWidth - r.left, sheet ? innerHeight - r.top : 0);
    }
    render() {
        const v = this.view; if (!v) return; const body = this.$('drawer').querySelector('.body'), title = this.$('drawer').querySelector('h2'), keep = body.scrollTop;
        this.$('drawer').classList.toggle('build', v.t === 'build');
        const focused = document.activeElement && document.activeElement.id === 'answer' ? document.activeElement.selectionStart : null;
        if (v.t === 'missions') { title.textContent = 'Missions'; body.replaceChildren(...this.missionList()); }
        else if (v.t === 'mission') { title.textContent = STEPS[v.id].name; body.replaceChildren(...this.missionDetail(v.id)); }
        else if (v.t === 'build') { title.textContent = 'Build'; body.replaceChildren(...this.buildPanel()); }
        else if (v.t === 'site') { const info = SITE_INFO[v.site] || { name: 'The ring', real: 'your defenses' }; title.textContent = info.name; body.replaceChildren(...this.sitePanel(v.site, info)); }
        body.scrollTop = keep;
        if (focused != null) { const a = this.$('answer'); if (a) { a.focus(); try { a.setSelectionRange(focused, focused); } catch { /* not a text field */ } } }
    }

    missionList() {
        const g = this.g, s = g.s, out = [h('p', { class: 'lede', text: 'Each mission is one real step. Start the clock, do the step in real life, and the building goes up. A faster run pays more.' })];
        const msg = [];
        if (s.messenger === 'away') {
            const days = S.messengerDays(s, S.now());
            msg.push(h('h3', { text: 'The messenger' }), h('p', { text: `${TEXT.messenger} Day ${days + 1}. ${TEXT.messengerWait}` }),
                h('div', { class: 'row' }, btn('The number arrived', () => g.messengerBack(), 'primary'), g.inbox ? btn('Look in my inbox', () => g.checkSeal(), 'quiet') : null),
                this.mail.for === 'seal' && this.mail.text ? h('div', { class: 'note', text: this.mail.text }) : null);
        } else if (s.messenger === 'back') msg.push(h('div', { class: 'note good', text: 'The messenger is back with the royal seal. The Market needs it in part two.' }));
        if (s.messenger === 'away') out.push(...msg.filter(Boolean));
        for (const id of STEP_IDS) {
            const st = STEPS[id], d = s.steps[id], live = s.run && s.run.id === id;
            out.push(h('button', { class: 'mcard' + (live ? ' live' : ''), type: 'button', disabled: !!s.run && !live && !(d && d.done), onclick: () => this.open({ t: 'mission', id }) },
                d && d.done ? h('div', { class: 'medal ' + d.tier, icon: 'star' }) : h('div', { class: 'medal', text: String(st.n) }),
                h('div', {}, h('b', { text: st.name }), h('span', { text: d && d.done ? st.real : `${st.real}. ${st.cost}.` })),
                h('div', { class: 'when' }, d && d.done ? [h('b', { text: clockText(d.secs) }), h('div', { text: TIER[d.tier].name })] : live ? h('b', { text: 'Running' }) : [h('b', { text: st.target + ' min' }), h('div', { text: 'target' })])));
        }
        if (s.messenger !== 'away') out.push(...msg.filter(Boolean));
        out.push(S.partOneDone(s) ? h('div', { class: 'note good', text: 'Part one is done. Tell Claude, and the next buildings arrive: the Court, the Recruiting post and the Market.' })
            : h('div', { class: 'note feed', text: 'Every day a step stays open, the Feed sends 4 more creatures. A finished step sets that back to zero.' }));
        return out;
    }

    missionDetail(id) {
        const g = this.g, s = g.s, st = STEPS[id], d = s.steps[id], live = s.run && s.run.id === id, out = [];
        out.push(h('button', { class: 'back', type: 'button', onclick: () => this.open({ t: 'missions' }), text: '‹ All missions' }));
        out.push(h('p', { class: 'story', text: st.real + (st.where ? ', at ' + st.where + '.' : '.') }));
        if (d && d.done) {
            out.push(h('div', { class: 'row' }, h('div', { class: 'medal ' + d.tier, icon: 'star' }), h('div', {}, h('b', { text: `${TIER[d.tier].name} in ${clockText(d.secs)}` }), h('div', { class: 'lede', text: d.verified ? 'Proved by an email in your inbox.' : 'Counted on your word.' }))));
            out.push(h('h3', { text: 'The keep got' }), h('p', { text: st.gives }));
            if (d.splits && d.splits.length) out.push(h('h3', { text: 'Your splits' }), ...st.checkpoints.map((c, i) => h('div', { class: 'cp done' }, h('div', { class: 'n', icon: 'check' }), h('div', { text: c }), h('div', { class: 't', text: d.splits[i] != null ? clockText(d.splits[i]) : '' }))));
            if (id === 'domain' && s.answers.domain) out.push(h('div', { class: 'note', text: 'Web address on file: ' + s.answers.domain }));
            return out;
        }
        out.push(h('div', { class: 'facts' }, h('div', { class: 'fact' }, 'Target ', h('b', { text: clockText(st.target * 60) })), h('div', { class: 'fact' }, 'Cost ', h('b', { text: st.cost })),
            st.url ? h('a', { class: 'btn small', href: st.url, target: '_blank', rel: 'noopener noreferrer' }, st.link, ico('ext')) : null));
        if (!live) {
            out.push(h('h3', { text: 'You get' }), h('p', { text: st.get }), h('h3', { text: 'The keep gets' }), h('p', { text: st.gives }));
            out.push(h('h3', { text: 'Have ready' }), h('ul', { class: 'plain' }, st.ready.map((r) => h('li', { text: r }))));
            out.push(h('h3', { text: 'The steps' }), h('ul', { class: 'plain' }, st.checkpoints.map((c) => h('li', { text: c }))));
            if (st.note) out.push(h('div', { class: 'note', text: st.note }));
            out.push(h('div', { class: 'note', text: `Gold at ${clockText(st.target * 60)} or less. Silver up to ${clockText(st.target * 90)}. Bronze after that. The clock keeps running if you close this page.` + (st.proof && g.inbox ? ' ' + st.proof.says + ' The first time, Claude asks if the game may look in your inbox.' : '') }));
            out.push(btn('Start the clock', () => g.startMission(id), 'primary big', { disabled: !!s.run, id: 'startClock' }));
            if (s.run) out.push(h('p', { class: 'lede', text: 'Another clock is running. Finish that mission first.' }));
            return out;
        }
        const n = s.run.splits.length, all = n >= st.checkpoints.length;
        out.push(h('h3', { text: all ? 'Every step is ticked' : `Step ${n + 1} of ${st.checkpoints.length}` }));
        st.checkpoints.forEach((c, i) => {
            const state = i < n ? 'done' : i === n ? 'now' : '', row = h('div', { class: 'cp ' + state }, h('div', { class: 'n', icon: i < n ? 'check' : null, text: i < n ? null : String(i + 1) }));
            const mid = h('div', {}, c);
            if (st.copy && i === 0) mid.appendChild(h('div', { class: 'row', style: 'margin-top:6px' }, h('code', { class: 'cmd', text: st.copy }), btn('Copy', (e) => g.copy(st.copy, e.currentTarget), 'small quiet')));
            if (st.ask && i === st.checkpoints.length - 1 && i <= n) mid.appendChild(h('input', { class: 'field', id: 'answer', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: st.ask.placeholder, 'aria-label': st.ask.label, value: s.answers[st.ask.id] || '', oninput: (e) => g.setAnswer(st.ask.id, e.target.value) }));
            row.appendChild(mid);
            const needsAnswer = st.ask && i === st.checkpoints.length - 1 && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test((s.answers[st.ask.id] || '').trim());
            row.appendChild(i < n ? h('div', { class: 't', text: clockText(s.run.splits[i]) }) : i === n ? btn('Done', () => g.checkpoint(), 'small primary', { disabled: !!needsAnswer, id: 'cpDone' }) : h('div', {}));
            out.push(row);
        });
        if (st.proof && !g.inbox) out.push(h('div', { class: 'note', text: st.proof.cp >= st.checkpoints.length ? st.proof.says + ' Stop the clock when it arrives.' : st.note || st.proof.says }));
        else if (st.proof) out.push(h('div', { class: 'note' + (this.mail.for === id && this.mail.state === 'found' ? ' good' : '') }, this.mail.for === id && this.mail.text ? this.mail.text : g.mailOff ? st.proof.says + ' The game is not looking in your inbox. Stop the clock yourself when the step is done, or press the button to let it look.' : st.proof.says + (st.proof.cp >= st.checkpoints.length ? ' The game looks for it and stops the clock at the minute it arrived.' : ' The game looks for it as proof of this step.'),
            h('div', { class: 'row', style: 'margin-top:8px' }, btn(this.mail.state === 'checking' ? 'Looking' : 'Look in my inbox now', () => g.checkMail(true), 'small quiet', { disabled: this.mail.state === 'checking', id: 'mailNow' }))));
        else if (st.note) out.push(h('div', { class: 'note', text: st.note }));
        out.push(btn(g.stopping ? 'Looking in your inbox' : all ? 'Stop the clock' : 'Tick every step first', () => g.stopClock(), 'primary big', { disabled: !all || !!g.stopping, id: 'stopClock' }));
        out.push(h('div', { class: 'row', style: 'margin-top:10px' }, n ? btn('Undo the last tick', () => g.undoCheckpoint(), 'small quiet') : null, h('div', { class: 'grow' }), btn('Abandon this run', () => g.abandon(), 'small quiet')));
        return out;
    }

    buildPanel() {
        const g = this.g, s = g.s, c = S.counts(s), out = [], vault = S.working(s, 'vault');
        out.push(h('p', { class: 'lede', text: 'Pick a tool, then click a marked hex on the map. The ring is 18 sections. The gate is at the south-east corner.' }));
        const tool = (id, name, cost, text, lockedWhy) => h('button', { class: 'tool' + (this.tool === id ? ' on' : ''), type: 'button', onclick: () => g.selectTool(id) }, h('b', { text: name }), lockedWhy ? h('span', { class: 'cost' }, ico('lock'), lockedWhy) : costEl(s, cost), h('span', { text }));
        out.push(tool('fence', 'Fence', COST.fence, `A wooden section of the ring. ${c.fence + c.wall} of ${c.ring} sections stand.`));
        out.push(tool('wall', 'Stone wall', COST.wall, `Five times as strong as a fence. ${c.wall} of ${c.ring} are stone.`, vault ? '' : S.done(s, 'bank') ? 'The Vault is shut' : 'Needs the Vault'));
        out.push(tool('tower', 'Tower', COST.tower, `Shoots on its own. Goes on a corner of the ring. ${c.towers} of ${c.slots} corners. A second build makes it stone: 30 stone and 20 gold.`));
        if (c.broken) out.push(tool('repair', 'Repair', COST.fixFence, `${plural(c.broken, 'section')} lie broken. A fence costs 5 wood to mend, a wall 7 stone.`));
        const spots = S.buildSpots(s, 'fence').length, can = Math.min(spots, Math.floor(s.res.wood / COST.fence.wood));
        if (spots) out.push(btn(can ? `Fence ${plural(can, 'more section')} for ${can * COST.fence.wood} wood` : 'Not enough wood for a fence', () => g.fillRing(), 'small', { disabled: !can, style: 'margin:2px 0 6px' }));
        out.push(h('h3', { text: 'Troops' }));
        const tr = S.trainOption(s), cap = S.caps(s).troops;
        const need = (cost, o) => h('div', { class: 'need' }, costEl(s, cost), o && !o.ok && o.why ? h('em', { text: /^\d/.test(o.why) ? 'Needs ' + o.why + '.' : o.why + '.' }) : null);
        out.push(h('div', { class: 'line' }, h('b', { text: `Troops: ${s.troops} of ${cap}` }), btn('Train', () => g.train(), 'small primary', { disabled: !tr.ok, id: 'train' }), h('span', { text: 'You move them in the night attack.' }), need(COST.troop, tr)));
        const ar = S.armorOption(s);
        out.push(h('div', { class: 'line' }, h('b', { text: s.armored ? 'Troops are armed with iron' : 'Arm the troops' }), ar ? btn('Arm', () => g.armor(), 'small primary', { disabled: !ar.ok }) : h('span', { icon: ['check', '#6fd08c'] }),
            h('span', { text: s.armored ? 'Twice the health and a harder hit.' : 'Twice the health and a harder hit, for every troop.' }), s.armored ? null : need(COST.armor, ar)));
        for (const site of Object.keys(s.shut)) { const o = S.reopenOption(s, site); if (!o) continue; out.push(h('div', { class: 'line' }, h('b', { text: `${{ vault: 'The Vault', keysmith: 'The Keysmith', mill: 'The mill' }[site] || SITE_INFO[site].name} is shut` }), btn('Reopen', () => g.reopen(site), 'small primary', { disabled: !o.ok }), h('span', { text: 'It makes nothing until it is reopened.' }), need(COST.reopen, o))); }
        out.push(h('h3', { text: 'Each morning' }));
        const p = S.production(s);
        out.push(h('p', { class: 'lede', text: `Camp: ${p.wood} wood. ` + (p.stone ? `Vault: ${p.stone} stone. ` : 'Stone needs the Vault. ') + (p.iron ? `Keysmith: ${p.iron} iron. ` : 'Iron needs the Keysmith. ') + (p.gold ? `Mill and road: ${p.gold} gold.` : 'Daily gold needs the mill or the road.') }));
        return out;
    }

    sitePanel(site, info) {
        const g = this.g, s = g.s, out = [h('p', { class: 'story', text: 'In real life: ' + info.real + '.' })];
        if (info.does) out.push(h('p', { text: info.does }));
        if (info.step) { const st = STEPS[info.step]; out.push(h('p', { text: st.gives }), btn(`Open the mission: ${st.name}`, () => this.open({ t: 'mission', id: info.step }), 'primary')); }
        if (s.shut[site]) { const o = S.reopenOption(s, site); out.push(h('div', { class: 'note bad', text: 'The Feed shut this building. It makes nothing until it is reopened.' }), h('div', { class: 'row' }, btn('Reopen', () => g.reopen(site), 'primary', { disabled: !o.ok }), costEl(s, COST.reopen))); }
        if (site === 'keep') out.push(h('div', { class: 'note', text: `${S.stepsDone(s)} of ${STEP_IDS.length} real steps done. The keep grows with each one.` }));
        if (site === 'charter' && s.messenger !== 'home') out.push(h('div', { class: 'note', text: s.messenger === 'away' ? 'The messenger left from here for the royal seal.' : 'The royal seal hangs here.' }));
        return out;
    }

    // ── cards in the middle of the screen ──
    modal(card, onEsc) { const m = this.$('modal'); m.replaceChildren(card); m.hidden = false; this.onEsc = onEsc || null; const b = card.querySelector('.btn.primary'); if (b) setTimeout(() => b.focus(), 30); }
    closeModal() { this.$('modal').hidden = true; this.$('modal').replaceChildren(); this.onEsc = null; }
    get modalOpen() { return !this.$('modal').hidden; }
    card(cls, ...kids) { return h('div', { class: 'card glass ' + cls, role: 'dialog', 'aria-modal': 'true' }, kids); }

    intro(onGo) {
        this.modal(this.card('', h('h2', { text: 'The Keep' }), h('p', { class: 'sub', text: TEXT.intro[0] }),
            h('p', { class: 'story', text: TEXT.intro[1] }),
            HELP.map(([a, b]) => h('p', {}, h('b', { text: a + ' ' }), b)),
            h('div', { class: 'row end', style: 'margin-top:14px' }, btn('Begin', onGo, 'primary', { id: 'begin' }))));
    }
    help() {
        this.modal(this.card('', h('h2', { text: 'How to play' }), HELP.map(([a, b]) => h('p', {}, h('b', { text: a + ' ' }), b)),
            h('h3', { text: 'The map' }), h('p', { text: 'Drag to move. Scroll or pinch to zoom. Hold the right mouse button, or press Q and E, to turn. Click a building to read what it is.' }),
            h('h3', { text: 'The night attack' }), h('p', { text: 'Click the ground to move your troops. Volley: press it, then click where the arrows should land. Repair mends every standing section. Rally gets fallen troops back up and makes them hit harder. Keys 1, 2 and 3 do the same.' }),
            h('h3', { text: 'Your progress' }), h('p', { text: this.g.saveMode === 'account' ? 'It is saved to your account, so it follows you to your other devices.' : 'It is saved in this browser, on this device. Another browser or another device starts a new keep.' }),
            h('p', { class: 'lede', text: 'Art: KayKit Medieval Hexagon Pack by Kay Lousberg (CC0).' }),
            h('div', { class: 'row end' }, btn('Close', () => this.closeModal(), 'primary'))), () => this.closeModal());
    }
    morning(rep, onCollect) {
        const names = { wood: 'Camp', stone: 'Vault', iron: 'Keysmith', gold: 'Mill and road' };
        this.modal(this.card('center', h('h2', { text: 'Morning report' }), h('p', { class: 'sub', text: rep.days > 1 ? `You were away. The stores hold ${rep.days} days of work, the most they keep.` : 'The night shift left this in the stores.' }),
            gainsEl(rep.gains), h('p', { class: 'lede', text: Object.keys(rep.gains).map((r) => `${names[r]}: ${rep.per[r]} ${r} a day`).join('. ') + '.' }),
            h('div', { class: 'note ' + (rep.idle ? 'feed' : 'good'), text: rep.idle ? `${plural(rep.idle, 'day')} with a step left open. Tonight the Feed sends ${rep.threat} creatures.` : `No idle days. Tonight the Feed sends ${rep.threat} creatures.` }),
            btn('Collect', onCollect, 'primary big', { id: 'collect' })));
    }
    preBattle(info, onGo) {
        const c = info.counts;
        this.modal(this.card('', h('h2', { text: 'Night falls' }), h('p', { class: 'sub', text: `The Feed sends ${info.threat} creatures from the east.` }),
            h('div', { class: 'facts' }, h('div', { class: 'fact' }, 'Ring ', h('b', { text: `${c.fence + c.wall - c.broken} of ${c.ring}` })), h('div', { class: 'fact' }, 'Towers ', h('b', { text: String(c.towers) })), h('div', { class: 'fact' }, 'Troops ', h('b', { text: String(info.troops) }))),
            h('p', {}, h('b', { text: 'Volley. ' }), 'Press it, then click the creatures. It is ready every 12 seconds.'),
            h('p', {}, h('b', { text: 'Repair. ' }), 'Mends every standing section and some of the keep.'),
            h('p', {}, h('b', { text: 'Rally. ' }), 'Fallen troops get up and all troops hit harder for a while.'),
            h('p', {}, h('b', { text: 'Troops. ' }), info.troops ? 'Click the ground to send them there.' : 'You have none yet. Train them under Build.'),
            h('p', { class: 'lede', text: 'Hold out until dawn, or until none are left. If the keep falls, you lose a quarter of your stores.' }),
            h('div', { class: 'row end' }, btn('Not yet', () => this.closeModal(), 'quiet'), btn('Start the night', onGo, 'primary', { id: 'startNight' }))), () => this.closeModal());
    }
    battleResult(out, res, line, onDone) {
        const kids = out.win
            ? [h('h2', { text: res.perfect ? 'Not a scratch' : 'The keep stands' }), h('p', { class: 'sub', text: `${res.kills} of ${res.total} creatures fell.${res.perfect ? ' The keep was never touched, so the stores pay a quarter more.' : res.kills < res.total ? ' The rest left at dawn.' : ''}` }), gainsEl({ ...out.loot, gold: (out.loot.gold || 0) - (out.lost || 0) }),
                out.lost ? h('div', { class: 'note', text: `${out.lost} gold did not fit. You can carry 80 until the Vault stands.` }) : null]
            : [h('h2', { text: 'The keep fell' }), h('p', { class: 'sub', text: `${res.kills} of ${res.total} creatures fell before they got in.` }), gainsEl(out.taken, true),
                h('div', { class: 'note bad', text: [out.broke ? `${plural(out.broke, 'section')} of the ring lie broken.` : '', out.shut ? `${{ vault: 'The Vault', keysmith: 'The Keysmith', mill: 'The mill' }[out.shut]} is shut until you reopen it.` : '', 'Nothing a real step built is lost.'].filter(Boolean).join(' ') })];
        this.modal(this.card('center ' + (out.win ? '' : 'loss'), kids, h('p', { class: 'quote', text: line }), btn('Back to the keep', onDone, 'primary big', { id: 'afterNight' })));
    }
    missionResult(out, onDone) {
        const st = STEPS[out.id];
        this.modal(this.card('center', h('div', { class: 'medal huge ' + out.tier, icon: 'star' }), h('div', { class: 'tier', text: TIER[out.tier].name }),
            h('div', { class: 'time', text: clockText(out.secs) }), h('p', { class: 'sub', text: `Target ${clockText(st.target * 60)}. ${out.verified ? 'Proved by an email in your inbox.' : 'Counted on your word.'}` }),
            h('h2', { text: st.name }), h('p', { text: st.gives }), gainsEl(out.reward), h('p', { class: 'quote', text: out.line }), btn('Back to the keep', onDone, 'primary big', { id: 'afterMission' })));
    }
    notice(title, text, label, onDone, extra = null) { this.modal(this.card('center', h('h2', { text: title }), h('p', { class: 'story', text }), extra, btn(label, onDone, 'primary big', { id: 'noticeOk' }))); }
    gains(obj) { return gainsEl(obj); }
    /** A question with a way back. Esc and the quiet button both mean no. */
    confirm(title, text, yes, onYes, no = 'Go back') {
        this.modal(this.card('', h('h2', { text: title }), h('p', { class: 'story', text }), h('div', { class: 'row end', style: 'margin-top:14px' }, btn(no, () => this.closeModal(), 'quiet'), btn(yes, onYes, 'primary', { id: 'confirmYes' }))), () => this.closeModal());
    }
    /** An email that may be the proof. Its subject and sender come from his inbox, so they are set as plain text. */
    proofCard(found, at, onYes, onNo) {
        this.modal(this.card('center', h('h2', { text: 'An email arrived' }), h('p', { class: 'sub', text: `At ${at}` + (found.sender ? `, from ${found.sender}` : '') }), h('p', { class: 'story', text: found.subject || 'No subject' }),
            h('p', { class: 'lede', text: 'If this is the confirmation, the clock stops at the minute it arrived.' }),
            btn('Yes, stop the clock there', onYes, 'primary big', { id: 'proofYes' }), h('div', { class: 'row', style: 'justify-content:center;margin-top:10px' }, btn('Not that one', onNo, 'quiet small', { id: 'proofNo' }))));
    }

    // ── the night attack ──
    battleShow(b) {
        this.$('bhud').hidden = false; this.$('cmds').hidden = false;
        this.$('bhud').replaceChildren(h('div', { class: 'rowb' }, h('span', { text: 'Dawn' }), h('b', { id: 'b-dawn' })), h('div', { class: 'meter dawn' }, h('i', { id: 'b-dawnbar' })),
            h('div', { class: 'rowb' }, h('span', { text: 'The keep' }), h('b', { id: 'b-left' })), h('div', { class: 'meter', id: 'b-keepm' }, h('i', { id: 'b-keep' })));
        const cmd = (id, key, name, sub) => h('button', { class: 'cmd', id: 'c-' + id, type: 'button', onclick: () => this.g.cmd(id) }, h('kbd', { text: key }), name, h('small', { text: sub }), h('i', {}));
        this.$('cmds').replaceChildren(h('div', { class: 'set' }, cmd('volley', '1', 'Volley', 'then click a spot'), cmd('repair', '2', 'Repair', 'mend the ring'), cmd('rally', '3', 'Rally', b.troops.length ? 'troops fight harder' : 'no troops yet')), h('p', { id: 'b-hint' }));
        this.battleTick(b, false);
    }
    battleTick(b, aiming) {
        const leftT = Math.max(0, DAWN - b.t);
        this.$('b-dawn').textContent = clockText(leftT); this.$('b-dawnbar').style.width = Math.min(100, b.t / DAWN * 100) + '%';
        this.$('b-left').textContent = `${foesLeft(b)} of ${b.total} creatures left`;
        const kf = b.keep.hp / b.keep.max; this.$('b-keep').style.width = (kf * 100) + '%'; this.$('b-keepm').classList.toggle('low', kf < 0.35);
        for (const id of ['volley', 'repair', 'rally']) { const el = this.$('c-' + id), cd = b.cds[id], off = id === 'rally' && !b.troops.length; el.classList.toggle('wait', cd > 0 || off); el.classList.toggle('armed', id === 'volley' && !!aiming); el.querySelector('i').style.transform = `scaleY(${off ? 1 : Math.min(1, cd / CD[id])})`; }
        this.$('b-hint').textContent = aiming ? 'Click where the arrows should land. Esc cancels.' : b.troops.length ? 'Click the ground to move your troops.' : 'Volley, then click the creatures.';
    }
    battleHide() { this.$('bhud').hidden = true; this.$('cmds').hidden = true; }
}
