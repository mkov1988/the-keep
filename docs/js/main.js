// The game itself: it owns the save, moves between the keep, build mode, the night attack and the cut scenes,
// and tells the scene (world.js) and the screens (ui.js) what to show.
import { World } from './world.js';
import { UI } from './ui.js';
import { Sfx } from './audio.js';
import { Store, findMail, speak, hush, voiceOffered, hasHost } from './platform.js';
import * as S from './state.js';
import * as B from './battle.js';
import { STEPS, STEP_IDS, STEWARD, COST, TEXT } from './data.js';
import { SITES, ROAD_PATH } from './layout.js';
import { px, key, unkey, RING_BY_KEY } from './hex.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pickLine = (pool, n) => pool[Math.abs(n | 0) % pool.length];
const FEED_ANGLE = -Math.PI / 4, STEP_DT = 0.05;
const costText = (cost) => Object.entries(cost).map(([r, n]) => `${n} ${r}`).join(', ');
const negative = (cost) => Object.fromEntries(Object.entries(cost).map(([r, n]) => [r, -n]));

class Game {
    constructor() {
        this.s = S.newState(S.now()); this.mode = 'boot'; this.saveMode = 'device'; this.battle = null; this.aiming = false; this.acc = 0; this.lines = 0;
        this.store = new Store(); this.sfx = new Sfx(); this.ui = new UI(this); this.world = null; this.mailOk = false; this.mailBusy = false; this.lastMailAt = 0; this.shownRes = null;
        this.inbox = hasHost();                                // on a plain web page nothing can look in his inbox, and the text must not say it does
    }

    async start(hot) {
        const canvas = document.getElementById('c'), boot = document.getElementById('boot');
        this.world = new World(canvas, document.getElementById('tags'), { preserve: /[?&]shots\b/.test(location.search) });
        const opened = this.store.open(10000);
        try { await this.world.init(); } catch (e) { document.getElementById('bootMsg').textContent = e && e.kind === 'assets' ? 'The art could not be loaded. Check the connection, then reload the page.' : 'The map could not be drawn on this device. It needs WebGL.'; boot.querySelector('.load').hidden = true; console.error(e); return; }
        const got = await opened, t = S.now();
        let data = got.data; const hs = hot && hot.s;
        if (hs && (!data || (hs.updatedAt || 0) > (data.updatedAt || 0))) data = hs;
        this.fresh = !data; this.s = S.sanitize(data ? JSON.parse(JSON.stringify(data)) : null, t); this.saveMode = this.store.mode; this.bootStamp = data ? data.updatedAt || 0 : 0;
        this.store.onMode = (m) => { this.saveMode = m; this.ui.refresh(); };
        this.store.onLate = (remote) => this.lateSave(remote);
        this.store.onSaved = (d) => { this.bootStamp = d.updatedAt || 0; if ((d.updatedAt || 0) >= (this.stepStamp || 0)) this.stepSinceBoot = false; };
        this.sfx.muted = !!this.s.settings.mute;
        this.world.setView(S.viewOf(this.s)); this.world.setNames(!!this.s.settings.names);
        this.world.onPick = (h) => this.pick(h); this.world.onHover = (h) => this.hover(h); this.world.onMove = (x, z) => { this.mx = x; this.mz = z; if (this.aiming) this.world.battleAim(x, z, true, B.VOLLEY.r); };
        this.ui.mount(); this.mode = 'home'; this.ui.refresh();
        voiceOffered().then((ok) => { this.voiceOk = ok; this.ui.refresh(); });
        addEventListener('pointerdown', () => this.sfx.unlock(), { capture: true }); addEventListener('keydown', (e) => this.keys(e));
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { this.sync(true); this.minute(); } }); addEventListener('resize', () => this.ui.inset());
        setInterval(() => this.ui.tickClock(), 250); setInterval(() => this.minute(), 30000);
        let last = performance.now();
        const frame = (n) => { const raw = (n - last) / 1000; last = n; this.govern(raw); this.frame(Math.min(0.1, Math.max(0.001, raw)) * (this.speed || 1)); requestAnimationFrame(frame); };
        requestAnimationFrame(frame);
        this.world.update(0.016); this.world.render();
        boot.classList.add('gone'); setTimeout(() => boot.remove(), 900);
        window.__keep = this; this.api = { S, B };             // for tests
        if (this.fresh || !this.s.seen.intro) this.ui.intro(() => { this.s.seen.intro = true; this.ui.closeModal(); this.save(); this.sfx.play('start'); this.say(STEWARD.intro[0]); this.ui.refresh(); setTimeout(() => { if (this.mode === 'home' && !this.ui.view && !this.ui.modalOpen) this.say(STEWARD.intro[1]); }, 8000); });
        else { if (this.s.run) this.ui.open({ t: 'mission', id: this.s.run.id }); this.arrive(); }
    }

    // ── saving ──
    save() { this.s.updatedAt = S.now(); this.store.save(this.s); }
    /**
     * The account holds a save this page has not seen: it answered late, or another device wrote.
     * If a real step was finished here since the last save reached the account, this page's keep stays and the
     * other one's finished steps are added. Otherwise the account's keep is taken.
     */
    lateSave(remote) {
        const newer = !!remote && (remote.updatedAt || 0) > (this.bootStamp || 0);
        if (newer && !this.stepSinceBoot) { this.pendingRemote = remote; this.store.hold = true; this.adoptRemote(); return; }
        if (newer) { this.mergeIn(remote); return; }
        if ((!this.fresh || this.s.seen.intro) && (!remote || (this.s.updatedAt || 0) > (remote.updatedAt || 0))) this.store.save(this.s);
    }
    adoptRemote() {
        const remote = this.pendingRemote, intro = this.fresh && !this.s.seen.intro;      // the welcome card may be swapped for his saved keep
        if (!remote || this.mode !== 'home' || (this.ui.modalOpen && !intro)) return;
        this.pendingRemote = null; this.store.hold = false;
        if (this.stepSinceBoot) { this.mergeIn(remote); return; }
        const run = this.s.run, was = this.fresh;
        this.s = S.sanitize(remote, S.now()); this.bootStamp = remote.updatedAt || 0; this.fresh = false; this.store.adopt(this.s);
        // a clock started on this page, which the other device never saw, keeps running
        if (run && !this.s.run && !S.done(this.s, run.id)) { this.s.run = run; this.save(); }
        this.sfx.muted = !!this.s.settings.mute; this.ui.closeModal(); this.ui.close(); this.ui.mail = { state: 'idle', text: '' };
        this.world.setView(S.viewOf(this.s)); this.world.setNames(!!this.s.settings.names); this.ui.toast(was ? 'Your saved keep is loaded.' : 'A newer save from another device is loaded.'); this.ui.refresh();
        if (this.s.run) this.ui.open({ t: 'mission', id: this.s.run.id }); this.arrive();
    }
    mergeIn(remote) {
        S.mergeSteps(this.s, remote, S.now()); this.bootStamp = remote.updatedAt || 0;
        if (this.mode === 'home' || this.mode === 'build') { this.world.setView(S.viewOf(this.s)); this.ui.refresh(); }
        this.save();
    }
    /** When he comes back to the tab, and every few minutes: did another device save? */
    sync(force) { const t = S.now(); if (t - (this.syncAt || 0) < (force ? 15000 : 240000)) return; this.syncAt = t; this.store.check(); }

    // ── the steward ──
    say(text) { this.ui.say(text); }
    spoke(text) { if (this.s.settings.voice && this.voiceOk) speak(text).then((r) => { if (r === 'off') { this.voiceOk = false; this.ui.refresh(); } }); }
    quip(pool) { this.say(pickLine(pool, this.lines++ + S.dayNum(S.now()))); }

    /** What he sees when he comes back: the morning report if a night has passed. */
    arrive() {
        const s = this.s, t = S.now();
        if (this.mode !== 'home' || this.ui.modalOpen) return;
        if (S.morningDue(s, t)) {
            const rep = S.morningReport(s, t);
            this.ui.morning(rep, () => {
                const before = { ...s.res }, got = S.collectMorning(s, S.now()); this.save(); this.ui.closeModal(); this.sfx.play('coin');
                this.ui.refresh(); this.ui.bump(Object.fromEntries(Object.keys(before).map((r) => [r, s.res[r] - before[r]])));
                if (got.lost) { this.ui.toast(`${got.lost} gold did not fit. You can carry 80 until the Vault stands.`); this.say(STEWARD.capped[0]); }
                else if (!S.anyOpenStep(s)) this.say(STEWARD.partOne[0]);
                else if (got.idle) this.say(STEWARD.idle[Math.min(got.idle, STEWARD.idle.length) - 1]);
                else if (s.run) this.say('The clock ran all night. It is still running.');
            });
        }
    }
    minute() {
        if (this.mode === 'boot') return;
        if (this.pendingRemote) this.adoptRemote(); else if (!document.hidden) this.sync(false);
        if (this.mode === 'home' && !this.ui.modalOpen) { this.ui.refresh(); this.arrive(); }
        const run = this.s.run;
        if (run && this.mailOk && STEPS[run.id].proof && !document.hidden && this.mode === 'home' && !this.ui.modalOpen && S.now() - this.lastMailAt > 50000) this.checkMail(false);
    }

    // ── top bar buttons ──
    toggle(what) {
        const st = this.s.settings; st[what] = !st[what];
        if (what === 'mute') { this.sfx.muted = st.mute; if (!st.mute) this.sfx.play('click'); }
        if (what === 'names') this.world.setNames(st.names);
        if (what === 'voice') { if (st.voice) this.say('I will read my lines aloud from now on.'); else hush(); }
        this.save(); this.ui.refresh();
    }
    home() { this.world.home(700); }
    keys(e) {
        if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) { if (e.key === 'Enter') { const b = document.getElementById('cpDone'); if (b && !b.disabled) b.click(); } return; }
        if (e.key === 'Escape') {
            if (this.ui.modalOpen) { if (this.ui.onEsc) this.ui.onEsc(); } else if (this.aiming) this.aim(false); else if (this.ui.view && this.mode !== 'battle') this.closeDrawer();
            return;
        }
        if (this.mode === 'battle' && !this.ui.modalOpen) { const c = { 1: 'volley', 2: 'repair', 3: 'rally' }[e.key]; if (c) { this.cmd(c); e.preventDefault(); } }
    }

    // ── the drawer ──
    openMissions() { if (this.mode !== 'home' && this.mode !== 'build') return; this.leaveBuild(); this.sfx.play('open'); if (!this.s.seen.missions) { this.s.seen.missions = true; this.save(); } const run = this.s.run; this.ui.open(run ? { t: 'mission', id: run.id } : { t: 'missions' }); this.ui.refresh(); }
    closeDrawer() { this.leaveBuild(); this.ui.close(); this.ui.refresh(); }
    pick(h) {
        if (this.mode === 'battle') { this.battlePick(h); return; }
        if (this.mode === 'build') { this.buildPick(h); return; }
        if (this.mode !== 'home' || this.ui.modalOpen || !h.site) return;
        this.sfx.play('open');
        if (h.site.startsWith('ring:')) { if (!this.s.run) this.openBuild(); return; }
        this.ui.open({ t: 'site', site: h.site }); this.ui.refresh();
    }
    hover(h) { if (this.mode === 'build') this.buildHover(h); }

    // ── missions: one real step on a clock ──
    startMission(id) {
        const s = this.s; if (this.mode !== 'home' || !S.startRun(s, id, S.now())) return;
        this.ui.mail = { state: 'idle', text: '' }; this.save(); this.sfx.play('start'); this.quip(STEWARD.start); this.ui.open({ t: 'mission', id }); this.ui.refresh();
        if (STEPS[id].proof) this.checkMail(false);            // this click is where Claude asks if the game may look in the inbox
    }
    checkpoint() {
        const s = this.s, run = s.run; if (!run) return; const st = STEPS[run.id]; if (run.splits.length >= st.checkpoints.length) return;
        S.markSplit(s, S.now()); this.save(); this.sfx.play('split'); this.ui.refresh();
        if (st.proof && !run.proof) this.checkMail(false);
    }
    undoCheckpoint() { if (!this.s.run) return; S.unmarkSplit(this.s); this.save(); this.sfx.play('click'); this.ui.refresh(); }
    abandon() {
        const id = this.s.run && this.s.run.id; if (!id) return;
        this.ui.confirm('Abandon this run?', 'The clock stops and nothing is counted. You can start this mission again at any time.', 'Abandon the run', () => { S.abandonRun(this.s); this.save(); this.ui.closeModal(); this.ui.mail = { state: 'idle', text: '' }; this.ui.open({ t: 'mission', id }); this.ui.refresh(); }, 'Keep going');
    }
    setAnswer(id, value) {
        this.s.answers[id] = String(value).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 80);
        clearTimeout(this.answerT); this.answerT = setTimeout(() => this.save(), 600);
        const b = document.getElementById('cpDone'); if (b) b.disabled = !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(this.s.answers[id]);
    }
    async copy(text, el) { try { await navigator.clipboard.writeText(text); if (el) { el.textContent = 'Copied'; setTimeout(() => { el.textContent = 'Copy'; }, 1500); } } catch { this.ui.toast('Copy did not work here. Select the text and copy it by hand.'); } }
    /** A proof email counts only if it arrived after the clock started, and after any email he said was not the one. */
    proofFrom(run) { return Math.max(run.startedAt, run.notBefore || 0); }
    emailEnds(st) { return !!st.proof && st.proof.cp >= st.checkpoints.length; }
    timeOf(ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    /** Ask him whether this email is the confirmation. Yes stops the clock at the minute it arrived. */
    askProof(run, found, endAt) {
        const id = run.id;
        this.ui.proofCard(found, this.timeOf(found.at),
            () => { this.ui.closeModal(); this.finish(id, { endAt: Math.min(S.now(), Math.max(found.at, run.startedAt + 1000)), verified: true, proof: found.subject }); },
            () => { run.notBefore = found.at + 61000; run.proof = null; this.ui.mail = { state: 'idle', text: '' }; this.ui.closeModal(); this.save(); if (endAt) this.finish(id, { endAt, verified: false }); else this.ui.refresh(); });
    }
    async checkMail(manual) {
        const run = this.s.run; if (!run || !this.inbox || this.mailBusy || this.stopping) return; const st = STEPS[run.id]; if (!st.proof || run.proof) return;
        if (!manual && this.mailOff) return;                   // it failed or he said no: only his own press on the button asks again
        this.mailBusy = true; this.lastMailAt = S.now(); const id = run.id;
        if (manual) { this.ui.mail = { state: 'checking', text: 'Looking in your inbox.', for: id }; this.ui.refresh(); }
        const res = await findMail(st.proof.query, this.proofFrom(run));
        this.mailBusy = false;
        if (this.s.run !== run || this.stopping) return;
        if (!res.ok) { this.mailOk = false; this.mailOff = true; this.ui.mail = { state: 'error', for: id, text: res.code === 'unavailable' ? 'The inbox check is not available here. Stop the clock yourself when the step is done.' : 'The game cannot look in your inbox right now. Stop the clock yourself when the step is done, or press the button to try again.' }; this.ui.refresh(); return; }
        this.mailOk = true; this.mailOff = false;
        if (!res.found) { if (manual || this.ui.mail.state === 'error') this.ui.mail = manual ? { state: 'none', for: id, text: 'No email yet. The game looks again every minute while this page is open.' } : { state: 'idle', text: '' }; this.ui.refresh(); return; }
        if (this.emailEnds(st)) { if (this.mode === 'home' && !this.ui.modalOpen) this.askProof(run, res.found, 0); return; }
        run.proof = res.found; this.save(); this.sfx.play('split');
        this.ui.mail = { state: 'found', for: id, text: `Found at ${this.timeOf(res.found.at)}: “${res.found.subject || 'an email'}”. That proves the purchase.` }; this.ui.refresh();
    }
    async stopClock() {
        const run = this.s.run; if (!run || this.mode !== 'home' || this.stopping) return; const st = STEPS[run.id]; if (run.splits.length < st.checkpoints.length) return;
        const endAt = S.now(), id = run.id;
        if (st.proof && !run.proof && this.inbox && !this.mailOff && !this.mailBusy) {
            this.stopping = true; this.ui.refresh();
            const look = findMail(st.proof.query, this.proofFrom(run)), res = await Promise.race([look, sleep(8000).then(() => ({ ok: false, code: 'slow' }))]);
            this.stopping = false; if (this.s.run !== run) return;
            if (res.ok) this.mailOk = true;
            if (res.ok && res.found) { if (this.emailEnds(st)) { this.askProof(run, res.found, endAt); return; } run.proof = res.found; }
            else if (res.code === 'slow') look.then((late) => { const d = this.s.steps[id]; if (late.ok && late.found && d && d.done && !d.verified) { d.verified = true; d.proof = String(late.found.subject || '').slice(0, 120); this.save(); } });
        }
        this.finish(id, run.proof ? { endAt, verified: true, proof: run.proof.subject } : { endAt, verified: false });
    }

    /** A real step is done. Save first, then show it. */
    async finish(id, how) {
        const s = this.s, st = STEPS[id], out = S.completeStep(s, id, how); this.stepSinceBoot = true; this.ui.mail = { state: 'idle', text: '' }; this.save(); this.stepStamp = s.updatedAt;
        this.shownRes = Object.fromEntries(Object.entries(s.res).map(([r, n]) => [r, n - (out.reward[r] || 0)]));
        this.mode = 'scene'; this.ui.close(); this.ui.hush(); this.ui.refresh(); this.sfx.play(out.tier);
        const w = this.world, [q, r] = SITES[st.site], p = px(q, r), view = S.viewOf(s);
        const scene = (async () => {
            w.flyTo({ x: p.x, z: p.z, dist: 21 }, 1200); await w.wait(1250);
            if (id === 'duns') {
                w.puff(p.x, 0.6, p.z, 40, 0xf2d9a0, 1.6, 0.9); this.sfx.play('rally'); await w.wait(500);
                await w.ride(ROAD_PATH.map(([a, b]) => { const c = px(a, b); return [c.x, c.z]; }), 'messenger', 2.7, true);
                w.setView(view, { animate: true, holdLight: true });
            } else if (id === 'domain') {
                w.flyTo({ x: -1.2, z: 6.4, dist: 30 }, 1600); await w.wait(700);
                w.setView(view, { animate: true, holdLight: true }); this.sfx.play('build');
                for (const [a, b] of ROAD_PATH.slice(2)) { const c = px(a, b); w.puff(c.x, 0.2, c.z, 14, 0xd9c8a8, 1.2, 0.7); this.sfx.play('build'); await w.wait(230); }
                await w.wait(700);
            } else {
                await w.construct(q, r, 2700, () => this.sfx.play('build'));
                w.setView(view, { animate: true, holdLight: true }); await w.wait(900);
            }
            w.home(1500); await w.wait(1300);
            w.releaseLight(2600); this.sfx.play('horn'); await w.wait(2300);
        })();
        await Promise.race([scene, sleep(26000)]);
        w.setView(S.viewOf(s)); w.home(300);
        out.line = pickLine(STEWARD[out.tier], this.lines++);
        this.ui.missionResult(out, () => {
            this.ui.closeModal(); this.mode = 'home'; this.shownRes = null; this.ui.refresh(); this.ui.bump(out.reward); this.sfx.play('coin');
            if (S.partOneDone(s)) this.ui.notice('Part one is done', 'Five real steps are behind you. Tell Claude, and the next buildings arrive: the Court, the Recruiting post and the Market.', 'Back to the keep', () => { this.ui.closeModal(); this.say(STEWARD.partOne[0]); });
            else if (id === 'duns') this.say(STEWARD.messengerOut[0]);
            else this.say(`Tonight the Feed sends ${S.threat(s, S.now())}. The idle count is back to zero.`);
        });
    }

    messengerBack() {
        const s = this.s; if (s.messenger !== 'away' || this.mode !== 'home') return;
        this.ui.confirm('Did the number arrive?', TEXT.sealAsk, 'Yes, I have the number', () => { this.ui.closeModal(); this.sealScene(); }, 'Not yet');
    }
    async sealScene() {
        const s = this.s, w = this.world, reward = S.messengerBack(s); if (!reward) return; this.stepSinceBoot = true; this.save(); this.stepStamp = s.updatedAt;
        this.shownRes = Object.fromEntries(Object.entries(s.res).map(([r, n]) => [r, n - (reward[r] || 0)]));
        this.mode = 'scene'; this.ui.close(); this.ui.hush(); this.ui.refresh(); this.sfx.play('gold');
        const path = ROAD_PATH.slice().reverse().map(([a, b]) => { const c = px(a, b); return [c.x, c.z]; });
        const scene = (async () => { w.flyTo({ x: path[0][0], z: path[0][1], dist: 21 }, 1200); await w.wait(1250); await w.ride(path, 'messenger', 2.7, true); w.puff(path[path.length - 1][0], 0.6, path[path.length - 1][1], 40, 0xf2d9a0, 1.6, 0.9); w.setView(S.viewOf(s), { animate: true }); await w.wait(600); w.home(1200); await w.wait(1200); })();
        await Promise.race([scene, sleep(22000)]);
        w.setView(S.viewOf(s));
        this.ui.notice('The royal seal', TEXT.sealBack, 'Collect', () => { this.ui.closeModal(); this.mode = 'home'; this.shownRes = null; this.ui.refresh(); this.ui.bump(reward); this.sfx.play('coin'); }, this.ui.gains(reward));
    }
    async checkSeal() {
        const s = this.s; if (s.messenger !== 'away' || !this.inbox) return;
        this.ui.mail = { state: 'checking', for: 'seal', text: 'Looking in your inbox.' }; this.ui.refresh();
        const res = await findMail(TEXT.sealQuery, s.messengerAt + 60000);
        this.ui.mail = { state: res.ok ? (res.found ? 'found' : 'none') : 'error', for: 'seal', text: !res.ok ? 'The inbox could not be read just now.' : res.found ? `An email arrived: “${res.found.subject || 'no subject'}”. If it holds the number, press “The number arrived”.` : 'Nothing about the number yet.' };
        this.ui.refresh();
    }

    // ── build mode ──
    openBuild() { if ((this.mode !== 'home' && this.mode !== 'build') || this.s.run) return; this.mode = 'build'; this.world.pickAll = true; this.world.quietHover = true; this.sfx.play('open'); this.ui.open({ t: 'build' }); this.marks(); this.ui.refresh(); }
    leaveBuild() { if (this.mode !== 'build') return; this.mode = 'home'; this.world.pickAll = false; this.world.quietHover = false; this.world.setMarks([]); this.world.setGhosts([]); }
    selectTool(id) { this.ui.tool = id; this.sfx.play('click'); if (this.mode !== 'build') this.openBuild(); else { this.marks(); this.ui.refresh(); } }
    marks() {
        const s = this.s; if (this.ui.tool === 'repair' && !S.counts(s).broken) this.ui.tool = 'fence';
        this.world.setMarks(S.buildSpots(s, this.ui.tool).map((k) => { const [q, r] = unkey(k); return { q, r, ok: S.buildOption(s, this.ui.tool, k).ok }; })); this.world.setGhosts([]);
    }
    buildHover(h) {
        const o = h && S.buildOption(this.s, this.ui.tool, key(h.q, h.r));
        this.world.setGhosts(o ? [{ id: 'build', q: h.q, r: h.r, title: o.label, sub: o.ok ? costText(o.cost) : o.why || 'Not possible', cls: o.ok ? '' : 'no' }] : []);
    }
    buildPick(h) {
        const s = this.s, k = key(h.q, h.r), tool = this.ui.tool, o = S.buildOption(s, tool, k);
        if (!o) { if (RING_BY_KEY.has(k)) this.ui.toast(tool === 'tower' ? 'Towers go on the corners of the ring.' : tool === 'wall' ? 'That section is already stone.' : tool === 'repair' ? 'That section is not broken.' : 'A fence already stands there. Stone walls need the Vault.'); return; }
        if (!o.ok) { this.sfx.play('error'); this.ui.toast(o.why ? `${o.label}: ${o.why}.` : 'Not possible.'); return; }
        S.applyBuild(s, tool, k); this.save(); this.sfx.play('build'); const p = px(h.q, h.r); this.world.puff(p.x, 0.4, p.z, 22, 0xd9c8a8, 1.5, 0.7);
        this.world.setView(S.viewOf(s), { animate: true }); this.marks(); this.buildHover(h); this.ui.refresh(); this.ui.bump(negative(o.cost));
        if (!s.seen.built) { s.seen.built = true; this.say(STEWARD.build[0]); } else { const c = S.counts(s); if (c.fence + c.wall === c.ring && !s.seen.ringed) { s.seen.ringed = true; this.say('The ring is closed. Now they have to break something to get in.'); } }
    }
    /** Fence as many open sections as the wood allows, starting on the side that faces the Feed. */
    fillRing() {
        const s = this.s, gap = (k) => { const [q, r] = unkey(k), p = px(q, r); let d = Math.abs(Math.atan2(p.z, p.x) - FEED_ANGLE) % (Math.PI * 2); return d > Math.PI ? Math.PI * 2 - d : d; };
        const spots = S.buildSpots(s, 'fence').sort((a, b) => gap(a) - gap(b)), before = s.res.wood; let n = 0;
        for (const k of spots) { if (!S.applyBuild(s, 'fence', k)) break; n++; const [q, r] = unkey(k), p = px(q, r); this.world.puff(p.x, 0.4, p.z, 14, 0xd9c8a8, 1.4, 0.7); }
        if (!n) { this.sfx.play('error'); return; }
        this.save(); this.sfx.play('build'); this.world.setView(S.viewOf(s), { animate: true }); this.marks(); this.ui.refresh(); this.ui.bump({ wood: s.res.wood - before });
        const c = S.counts(s); if (c.fence + c.wall === c.ring && !s.seen.ringed) { s.seen.ringed = true; s.seen.built = true; this.say('The ring is closed. Now they have to break something to get in.'); } else if (!s.seen.built) { s.seen.built = true; this.say(STEWARD.build[0]); }
    }
    spend(fn, cost, sound = 'build') {
        const s = this.s; if (!fn()) { this.sfx.play('error'); this.quip(STEWARD.poor); return false; }
        this.save(); this.sfx.play(sound); this.world.setView(S.viewOf(s), { animate: true }); if (this.mode === 'build') this.marks(); this.ui.refresh(); this.ui.bump(negative(cost)); return true;
    }
    train() { this.spend(() => S.train(this.s), COST.troop); }
    armor() { if (this.spend(() => S.armor(this.s), COST.armor, 'repair')) this.say('Iron. Your troops stand twice as long now.'); }
    reopen(site) { this.spend(() => S.reopen(this.s, site), COST.reopen); }

    // ── the night attack ──
    defend() {
        const s = this.s, t = S.now(); if ((this.mode !== 'home' && this.mode !== 'build') || s.run || !S.battleAvailable(s, t)) return;
        this.closeDrawer(); this.sfx.play('open');
        this.ui.preBattle({ threat: S.threat(s, t), counts: S.counts(s), troops: s.troops + (S.working(s, 'road') ? 2 : 0) }, () => this.startBattle());
    }
    startBattle() {
        const s = this.s, w = this.world; this.ui.closeModal(); this.ui.hush();
        const b = this.battle = B.createBattle(S.battleConfig(s, S.now())); this.fallen = {}; this.acc = 0; this.aiming = false;
        this.mode = 'battle'; w.pickAll = true; w.quietHover = true; w.setHover(null); w.setLook('battle', 1600); w.flyTo({ x: 2.6, z: -1.6, dist: 33, yaw: 0.214 }, 1400);
        w.battleStart(b); this.ui.battleShow(b); this.ui.refresh(); this.sfx.play('horn');
    }
    aim(on) { this.aiming = on; document.body.classList.toggle('aim', on); this.world.battleAim(this.mx || 4, this.mz || -4, on, B.VOLLEY.r); }
    cmd(id) {
        const b = this.battle; if (!b || b.over || this.mode !== 'battle') return;
        if (id === 'volley') { if (b.cds.volley > 0) { this.sfx.play('error'); return; } this.aim(!this.aiming); this.sfx.play('click'); return; }
        const ok = id === 'repair' ? B.cmdRepair(b) : B.cmdRally(b);
        this.sfx.play(ok ? id : 'error');
    }
    battlePick(h) {
        const b = this.battle; if (!b || b.over) return;
        if (this.aiming) { if (B.cmdVolley(b, h.x, h.z)) { this.sfx.play('volley'); this.aim(false); } return; }
        if (b.troops.length && B.cmdMove(b, h.x, h.z)) { this.sfx.play('click'); this.world.puff(b.squad.x, 0.1, b.squad.z, 10, 0x6a9cff, 0.9, 0.5); }
    }
    battleFrame(dt) {
        const b = this.battle, w = this.world; this.acc += dt;
        while (this.acc >= STEP_DT && !b.over) { B.step(b, STEP_DT); this.acc -= STEP_DT; }
        let fell = false;
        for (const ev of w.battleSync(dt)) {
            if (ev.type === 'arrow') this.sfx.play('arrow'); else if (ev.type === 'volleyHit') this.sfx.play('volleyHit'); else if (ev.type === 'wallHit') this.sfx.play('wallHit');
            else if (ev.type === 'keepHit') this.sfx.play('keepHit'); else if (ev.type === 'die') this.sfx.play('die'); else if (ev.type === 'wave') this.sfx.play('horn');
            else if (ev.type === 'wallDown') { this.sfx.play('wallDown'); this.fallen[ev.k] = true; fell = true; }
        }
        if (fell) w.setView({ ...S.viewOf(this.s), broken: { ...this.s.broken, ...this.fallen } }, { animate: true });
        this.ui.battleTick(b, this.aiming);
        if (b.over) this.endBattle();
    }
    async endBattle() {
        const b = this.battle, s = this.s, w = this.world, res = b.result; this.battle = null; this.aim(false);
        const before = { ...s.res }, out = S.applyBattle(s, res, S.now()); this.save(); this.shownRes = before;
        this.mode = 'scene'; this.ui.refresh(); this.sfx.play(res.win ? 'win' : 'loss');
        if (!res.win) { w.shake = 0.9; w.puff(0, 1.2, 0, 90, 0xb45cff, 3, 1.2); }
        await Promise.race([w.wait(1500), sleep(4000)]);
        w.battleStop(); this.ui.battleHide(); w.pickAll = false; w.quietHover = false; w.setLook('home', 2600); w.home(1600); w.setView(S.viewOf(s), { animate: true });
        this.ui.battleResult(out, res, pickLine(res.win ? STEWARD.win : STEWARD.loss, this.lines++), () => {
            this.ui.closeModal(); this.mode = 'home'; this.shownRes = null; this.ui.refresh(); this.ui.bump(Object.fromEntries(Object.keys(before).map((r) => [r, s.res[r] - before[r]])));
            if (res.win) this.sfx.play('coin');
            if (out.win && out.lost) this.say(STEWARD.capped[0]); else if (!out.win && out.shut) this.say('They shut a building on the way out. Reopen it under Build.');
        });
    }

    /** A slow device gets a cheaper picture: after two seconds of slow frames, step the quality down once. */
    govern(raw) {
        if (document.hidden || raw > 1 || this.level >= 2) { this.slow = 0; return; }
        this.warm = (this.warm || 0) + 1; if (this.warm < 40) return;
        this.avg = this.avg ? this.avg * 0.95 + raw * 0.05 : raw;
        this.slow = this.avg > 0.045 ? (this.slow || 0) + raw : 0;
        if (this.slow > 2) { this.level = (this.level || 0) + 1; this.world.setQuality(this.level); this.slow = 0; this.avg = 0; this.warm = 0; }
    }
    frame(dt) {
        const w = this.world;
        if (this.mode === 'battle' && this.battle) this.battleFrame(dt);
        // when nothing but the townsfolk moves, every second frame is enough
        this.rest = !this.rest && !w.busy && !w.bv && !w.camDirty && !w.arrows.length;
        if (this.rest) { this.owed = dt; return; }
        w.update(dt + (this.owed || 0)); this.owed = 0; w.render();
    }
}

function boot(hot) { const g = new Game(); window.claude?.hot?.snapshot?.(() => ({ s: g.s })); g.start(hot || {}); }
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
