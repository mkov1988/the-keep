// The save file and every rule that changes it. No drawing here, so Node can test it.
import { STEPS, STEP_IDS, COST, START, GOLD_CAP, TIER } from './data.js';
import { RING, RING_BY_KEY, GATE, TOWER_SLOTS, key } from './hex.js';

export const DAY = 86400000;
let offset = 0;
/** The time. Tests shift it to move the calendar forward. */
export const now = () => Date.now() + offset;
export const shiftClock = (ms) => { offset += ms; };
/** A number for the local calendar day. */
export const dayNum = (ms) => { const d = new Date(ms); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };

export function newState(t) {
    return {
        v: 1, createdAt: t, updatedAt: t, res: { ...START }, steps: {}, run: null, ring: {}, broken: {}, towers: {}, troops: 0, armored: false, shut: {},
        messenger: 'home', messengerAt: 0, seal: false, answers: {}, lastDay: dayNum(t), lastBattleDay: 0, idleFrom: t,
        stats: { wins: 0, losses: 0, nights: 0 }, seen: {}, settings: { mute: false, voice: false, names: false },
    };
}
/** Fill anything missing in a loaded save, so an old or partial save still opens. */
export function sanitize(raw, t) {
    const d = newState(t), s = raw && typeof raw === 'object' ? raw : {};
    const out = { ...d, ...s };
    for (const k of ['res', 'steps', 'ring', 'broken', 'towers', 'shut', 'answers', 'stats', 'seen', 'settings']) out[k] = { ...d[k], ...(s[k] && typeof s[k] === 'object' ? s[k] : {}) };
    for (const r of ['wood', 'stone', 'iron', 'gold']) out.res[r] = Math.max(0, Math.round(Number(out.res[r]) || 0));
    out.troops = Math.max(0, Math.min(40, out.troops | 0));
    if (out.run && !(STEPS[out.run.id] && Number.isFinite(out.run.startedAt))) out.run = null;
    return out;
}

// ── what is true right now ──

export const done = (s, id) => !!(s.steps[id] && s.steps[id].done);
export const stepsDone = (s) => STEP_IDS.filter((id) => done(s, id)).length;
const STEP_OF_SITE = { vault: 'bank', keysmith: 'key', mill: 'plan', road: 'domain' };
/** A step building that stands and is not shut. */
export const working = (s, site) => done(s, STEP_OF_SITE[site]) && !s.shut[site];
export const caps = (s) => ({ gold: done(s, 'bank') ? 99999 : GOLD_CAP, troops: 4 + (working(s, 'mill') ? 4 : 0) });
export const production = (s) => ({ wood: 20, stone: working(s, 'vault') ? 20 : 0, iron: working(s, 'keysmith') ? 8 : 0, gold: (working(s, 'mill') ? 20 : 0) + (working(s, 'road') ? 15 : 0) });
export const anyOpenStep = (s) => stepsDone(s) < STEP_IDS.length;
/** Days since the last real step, counted only while a step is open to him. */
export const idleDays = (s, t) => (anyOpenStep(s) ? Math.max(0, Math.min(8, dayNum(t) - dayNum(s.idleFrom))) : 0);
export const threat = (s, t) => 6 + 2 * stepsDone(s) + 4 * idleDays(s, t);
export const dayOfGame = (s, t) => dayNum(t) - dayNum(s.createdAt) + 1;
/**
 * How much tougher the Feed's creatures are than on the first night. Every real step makes them 45% tougher, but
 * only once the Feed has had time to adapt: nothing for the day of the step and the day after, all of it from day
 * four. So a burst of real steps is never punished the next night.
 */
export function toughness(s, t) {
    let n = 0;
    for (const id of STEP_IDS) if (done(s, id)) n += Math.min(1, Math.max(0, dayNum(t) - dayNum(s.steps[id].at) - 1) / 3);
    return 1 + 0.45 * n;
}

export const viewOf = (s) => ({
    stepsDone: stepsDone(s), steps: Object.fromEntries(STEP_IDS.map((id) => [id, done(s, id)])), shut: s.shut, ring: s.ring, broken: s.broken, towers: s.towers,
    troops: s.troops, armored: s.armored, messenger: s.messenger,
});

// ── materials ──
export const canAfford = (s, cost) => Object.entries(cost).every(([r, n]) => (s.res[r] || 0) >= n);
export const missing = (s, cost) => Object.entries(cost).filter(([r, n]) => (s.res[r] || 0) < n).map(([r, n]) => `${n - (s.res[r] || 0)} more ${r}`).join(' and ');
export function pay(s, cost) { if (!canAfford(s, cost)) return false; for (const [r, n] of Object.entries(cost)) s.res[r] -= n; return true; }
/** Add materials. With capped, gold stops at what he can carry. Returns the gold that did not fit. */
export function gain(s, res, capped = false) {
    let lost = 0;
    for (const [r, n] of Object.entries(res)) {
        if (!n) continue;
        if (r === 'gold' && capped) { const cap = caps(s).gold, room = Math.max(0, cap - s.res.gold), take = Math.min(room, n); s.res.gold += take; lost += n - take; } else s.res[r] = (s.res[r] || 0) + n;
    }
    return lost;
}
const round5 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v / 5) * 5]).filter(([, v]) => v > 0));

// ── the morning report ──
export const morningDue = (s, t) => dayNum(t) > s.lastDay;
export function morningReport(s, t) {
    const days = Math.max(1, Math.min(3, dayNum(t) - s.lastDay)), p = production(s);
    return { days, away: dayNum(t) - s.lastDay, gains: Object.fromEntries(Object.entries(p).filter(([, v]) => v > 0).map(([k, v]) => [k, v * days])), per: p, idle: idleDays(s, t), threat: threat(s, t) };
}
export function collectMorning(s, t) { const rep = morningReport(s, t); rep.lost = gain(s, rep.gains, true); s.lastDay = dayNum(t); return rep; }

// ── missions: one real step each ──
export const tierFor = (secs, targetMin) => (secs <= targetMin * 60 ? 'gold' : secs <= targetMin * 90 ? 'silver' : 'bronze');
const REWARD = { bank: { wood: 60, stone: 60, gold: 40 }, duns: { wood: 60, gold: 40 }, domain: { wood: 80, gold: 50 }, key: { wood: 40, iron: 40, gold: 30 }, plan: { wood: 50, gold: 40 } };
export const rewardFor = (id, tier) => round5(Object.fromEntries(Object.entries(REWARD[id]).map(([k, v]) => [k, v * TIER[tier].mult])));
export function startRun(s, id, t) { if (s.run || done(s, id)) return false; s.run = { id, startedAt: t, splits: [] }; return true; }
export function markSplit(s, t) { if (!s.run) return; s.run.splits.push(Math.max(0, Math.round((t - s.run.startedAt) / 1000))); }
export function unmarkSplit(s) { if (s.run) s.run.splits.pop(); }
export function abandonRun(s) { s.run = null; }
/** The real step is done. endAt is when the clock stopped: his press, or the time of the email that proves it. */
export function completeStep(s, id, { endAt, verified = false, proof = '' }) {
    const run = s.run && s.run.id === id ? s.run : { startedAt: endAt, splits: [] };
    const secs = Math.max(1, Math.round((endAt - run.startedAt) / 1000)), tier = tierFor(secs, STEPS[id].target), reward = rewardFor(id, tier);
    s.steps[id] = { done: true, at: endAt, secs, tier, verified: !!verified, proof: String(proof).slice(0, 120), splits: run.splits.slice(0, 8).map((x) => Math.min(x, secs)) };
    gain(s, reward); s.idleFrom = endAt; s.run = null;
    if (id === 'duns') { s.messenger = 'away'; s.messengerAt = endAt; }
    return { id, secs, tier, reward, verified: !!verified };
}
export const messengerDays = (s, t) => (s.messenger === 'away' ? dayNum(t) - dayNum(s.messengerAt) : 0);
export const SEAL_REWARD = { gold: 60, wood: 40 };
export function messengerBack(s) { if (s.messenger !== 'away') return null; s.messenger = 'back'; s.seal = true; gain(s, SEAL_REWARD); return SEAL_REWARD; }
export const partOneDone = (s) => stepsDone(s) === STEP_IDS.length;

// ── building ──
export const segLevel = (s, k) => s.ring[k] || 0;
/** What a build tool would do on a hex: { ok, cost, label, why }. */
export function buildOption(s, tool, k) {
    const h = RING_BY_KEY.get(k); if (!h) return null;
    const gate = h === GATE, lv = segLevel(s, k), broken = !!s.broken[k];
    if (tool === 'repair') { if (!broken) return null; const cost = lv === 2 ? COST.fixWall : COST.fixFence; return { cost, label: 'Repair this section', ok: canAfford(s, cost), why: missing(s, cost) }; }
    if (tool === 'fence') { if (lv > 0 || broken) return null; const cost = gate ? COST.gate : COST.fence; return { cost, label: gate ? 'Build the gate' : 'Build a fence', ok: canAfford(s, cost), why: missing(s, cost) }; }
    if (tool === 'wall') {
        if (lv >= 2 || broken) return null;
        const cost = gate ? COST.gatehouse : COST.wall;
        if (!working(s, 'vault')) return { cost, label: gate ? 'Build the gatehouse' : 'Build a stone wall', ok: false, why: done(s, 'bank') ? 'The Vault is shut' : 'Stone needs the Vault' };
        return { cost, label: gate ? 'Build the gatehouse' : 'Build a stone wall', ok: canAfford(s, cost), why: missing(s, cost) };
    }
    if (tool === 'tower') {
        if (h.corner === undefined || gate) return null; const lv2 = s.towers[k] || 0; if (lv2 >= 2) return null;
        const cost = lv2 === 0 ? COST.tower : COST.tower2;
        if (lv2 === 1 && !working(s, 'vault')) return { cost, label: 'Raise a stone tower', ok: false, why: done(s, 'bank') ? 'The Vault is shut' : 'Stone needs the Vault' };
        return { cost, label: lv2 === 0 ? 'Build a watchtower' : 'Raise a stone tower', ok: canAfford(s, cost), why: missing(s, cost) };
    }
    return null;
}
export function applyBuild(s, tool, k) {
    const o = buildOption(s, tool, k); if (!o || !o.ok || !pay(s, o.cost)) return false;
    if (tool === 'repair') delete s.broken[k]; else if (tool === 'fence') s.ring[k] = 1; else if (tool === 'wall') s.ring[k] = 2; else if (tool === 'tower') s.towers[k] = (s.towers[k] || 0) + 1;
    return true;
}
export const buildSpots = (s, tool) => RING.map((h) => key(h.q, h.r)).filter((k) => buildOption(s, tool, k));
export const counts = (s) => ({
    fence: RING.filter((h) => segLevel(s, key(h.q, h.r)) === 1).length, wall: RING.filter((h) => segLevel(s, key(h.q, h.r)) === 2).length, ring: RING.length,
    towers: TOWER_SLOTS.filter((h) => s.towers[key(h.q, h.r)]).length, slots: TOWER_SLOTS.length, broken: Object.keys(s.broken).length,
});
export function trainOption(s) { const cap = caps(s).troops; if (s.troops >= cap) return { ok: false, cost: COST.troop, why: working(s, 'mill') ? 'The barracks is full' : 'Camp is full. The mill feeds 4 more.' }; return { ok: canAfford(s, COST.troop), cost: COST.troop, why: missing(s, COST.troop) }; }
export function train(s) { if (!trainOption(s).ok || !pay(s, COST.troop)) return false; s.troops += 1; return true; }
export function armorOption(s) { if (s.armored) return null; if (!working(s, 'keysmith')) return { ok: false, cost: COST.armor, why: done(s, 'key') ? 'The Keysmith is shut' : 'Iron needs the Keysmith' }; return { ok: canAfford(s, COST.armor), cost: COST.armor, why: missing(s, COST.armor) }; }
export function armor(s) { const o = armorOption(s); if (!o || !o.ok || !pay(s, COST.armor)) return false; s.armored = true; return true; }
export function reopenOption(s, site) { if (!s.shut[site]) return null; return { ok: canAfford(s, COST.reopen), cost: COST.reopen, why: missing(s, COST.reopen) }; }
export function reopen(s, site) { const o = reopenOption(s, site); if (!o || !o.ok || !pay(s, COST.reopen)) return false; delete s.shut[site]; return true; }

// ── the night attack ──
export const battleAvailable = (s, t) => s.lastBattleDay !== dayNum(t);
export function battleConfig(s, t) {
    return {
        seed: (dayNum(t) * 131 + stepsDone(s) * 7 + s.stats.nights * 17 + 5) | 0, threat: threat(s, t), keepLevel: stepsDone(s), tough: toughness(s, t),
        ring: RING.map((h, i) => { const k = key(h.q, h.r); return { i, k, q: h.q, r: h.r, level: s.broken[k] ? 0 : segLevel(s, k), gate: h === GATE }; }),
        towers: TOWER_SLOTS.map((h) => ({ k: key(h.q, h.r), q: h.q, r: h.r, level: s.towers[key(h.q, h.r)] || 0 })).filter((t2) => t2.level > 0),
        troops: s.troops, armored: s.armored, extra: working(s, 'road') ? 2 : 0,
    };
}
export function lootFor(s, th, perfect) {
    const m = perfect ? 1.25 : 1;
    return round5({ wood: (15 + 1.5 * th) * m, gold: (10 + th) * m, stone: working(s, 'vault') ? (10 + th) * m : 0, iron: working(s, 'keysmith') ? 0.5 * th * m : 0 });
}
/** Write the result of a night into the save. Returns what he won or lost. */
export function applyBattle(s, res, t) {
    s.lastBattleDay = dayNum(t); s.stats.nights += 1;
    if (res.win) {
        s.stats.wins += 1;
        const loot = lootFor(s, res.threat, res.perfect), lost = gain(s, loot, true);
        return { win: true, loot, lost, perfect: res.perfect };
    }
    s.stats.losses += 1;
    const taken = round5({ wood: s.res.wood * 0.25, stone: s.res.stone * 0.25, gold: s.res.gold * 0.25 });
    for (const [r, n] of Object.entries(taken)) s.res[r] = Math.max(0, s.res[r] - n);
    for (const k of res.fell || []) if (segLevel(s, k) > 0) s.broken[k] = true;
    const open = ['vault', 'keysmith', 'mill'].filter((site) => working(s, site));
    const shut = open.length ? open[s.stats.nights % open.length] : null;
    if (shut) s.shut[shut] = true;
    return { win: false, taken, broke: (res.fell || []).length, shut };
}

/** Two devices each moved on from the same save. Keep this one, and add every real step the other one finished. */
export function mergeSteps(mine, raw, t) {
    const other = sanitize(JSON.parse(JSON.stringify(raw)), t); let n = 0;
    for (const id of STEP_IDS) if (done(other, id) && !done(mine, id)) { mine.steps[id] = other.steps[id]; n++; if (mine.run && mine.run.id === id) mine.run = null; }
    if (done(mine, 'duns') && mine.messenger === 'home' && other.messenger !== 'home') { mine.messenger = other.messenger; mine.messengerAt = other.messengerAt || t; mine.seal = !!other.seal; }
    for (const [k, v] of Object.entries(other.answers)) if (!mine.answers[k]) mine.answers[k] = v;
    if (n) mine.idleFrom = Math.max(mine.idleFrom || 0, other.idleFrom || 0);
    return n;
}
