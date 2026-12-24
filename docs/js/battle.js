// The night attack as plain numbers. No drawing here: the same code runs in the game and in the balance test.
import { px, rng } from './hex.js';

export const ENEMY = {
    scroller: { hp: 20, speed: 1.15, wall: 4, melee: 4, keep: 3 },
    brute: { hp: 120, speed: 0.75, wall: 14, melee: 12, keep: 12 },
};
export const SEG_HP = [0, 50, 260], GATE_HP = [0, 60, 320];
export const TOWER = [null, { range: 3.6, dmg: 5, every: 1.5, y: 1.5 }, { range: 4.6, dmg: 12, every: 1.1, y: 2.3 }];
export const CD = { volley: 12, repair: 24, rally: 30 };
export const VOLLEY = { r: 1.8, dmg: 22, delay: 0.55 };
export const RALLY_SECS = 8, REPAIR = 0.4, LEASH = 2.8, SQUAD_MAX = 7.6;
export const DAWN = 120, LAST_WAVE = 64, SPAWN_R = 14.5;
/** The Feed sends tougher creatures as the keep grows: this much more health and bite for every real step done. */
export const TOUGH = +(globalThis.process && globalThis.process.env && globalThis.process.env.TOUGH || 0.45);
const N = 18, FEED_ANGLE = -Math.PI / 4, GROUPS = [[0], [-0.45, 0.45], [-0.8, 0, 0.8]];
export const TROOP = { plain: { hp: 26, dps: 3 }, armored: { hp: 50, dps: 5 } };
const ringGap = (a, b) => { const d = Math.abs(a - b) % N; return Math.min(d, N - d); };
const hyp = Math.hypot;

export function createBattle(cfg) {
    const rand = rng((cfg.seed | 0) || 1);
    const segs = cfg.ring.map((h) => { const p = px(h.q, h.r), max = (h.gate ? GATE_HP : SEG_HP)[h.level] || 0, n = hyp(p.x, p.z); return { ...h, x: p.x, z: p.z, nx: p.x / n, nz: p.z / n, hp: max, max, fell: false, hitT: 0 }; });
    const towers = cfg.towers.map((t) => { const p = px(t.q, t.r); return { ...t, ...TOWER[t.level], x: p.x, z: p.z, cd: rand() }; });
    const keepMax = 120 + 30 * cfg.keepLevel;
    const b = {
        t: 0, over: null, rand, cfg, segs, towers, tough: cfg.tough || 1 + TOUGH * cfg.keepLevel,
        keep: { x: 0, z: 0, y: 2.2 + 0.2 * cfg.keepLevel, hp: keepMax, max: keepMax, cd: 0.5, dmg: 6 + cfg.keepLevel, range: 3.4, every: 1.2, hit: false, hitT: 0 },
        enemies: [], troops: [], squad: { x: 2.6, z: -1.5 }, cds: { volley: 2, repair: 0, rally: 0 }, rallyT: 0, pending: [], events: [], queue: [], nextId: 1, kills: 0, total: 0, waves: 0, wave: 0,
    };
    const n = cfg.troops + cfg.extra, T = cfg.armored ? TROOP.armored : TROOP.plain;
    for (let i = 0; i < n; i++) { const s = slot(b, i); b.troops.push({ i, x: s.x, z: s.z, hp: T.hp, max: T.hp, dps: T.dps, down: false, fighting: false, extra: i >= cfg.troops }); }
    planWaves(b);
    return b;
}

function slot(b, i) { return { x: b.squad.x + ((i % 4) - 1.5) * 0.42, z: b.squad.z + (Math.floor(i / 4) - 0.5) * 0.42 }; }

function planWaves(b) {
    const th = b.cfg.threat, rand = b.rand;
    const brutes = th >= 16 ? Math.floor(th / 8) : 0, scrollers = Math.max(1, th - brutes);   // the number of creatures is the attack size he is shown
    const W = th >= 26 ? 5 : th >= 14 ? 4 : 3, weights = [...Array(W)].map((_, i) => 1 + 0.4 * i), sum = weights.reduce((a, c) => a + c, 0);
    const per = weights.map((w) => Math.floor(scrollers * w / sum)); let left = scrollers - per.reduce((a, c) => a + c, 0);
    for (let i = W - 1; left > 0; i = (i - 1 + W) % W) { per[i]++; left--; }
    const kinds = per.map((c) => Array(c).fill('scroller'));
    for (let i = 0; i < brutes; i++) kinds[W - 1 - (i % W)].push('brute');
    b.waves = W;
    const groups = GROUPS[th >= 26 ? 2 : th >= 14 ? 1 : 0];
    kinds.forEach((list, w) => {
        const t0 = 4 + w * (LAST_WAVE - 4) / (W - 1), turn = (rand() - 0.5) * 0.2, first = Math.floor(rand() * groups.length);
        list.forEach((kind, j) => {
            const g = (j + first) % groups.length, a = FEED_ANGLE + groups[g] + turn + (rand() - 0.5) * 0.3;
            b.queue.push({ at: t0 + Math.floor(j / groups.length) * 0.9 + rand() * 0.4, kind, x: Math.cos(a) * SPAWN_R, z: Math.sin(a) * SPAWN_R, w });
        });
    });
    b.queue.sort((x, y) => x.at - y.at); b.total = b.queue.length;
}

const nearestSeg = (b, x, z) => { let bi = 0, bd = -2; const n = hyp(x, z) || 1; for (const s of b.segs) { const d = (x * s.nx + z * s.nz) / n; if (d > bd) { bd = d; bi = s.i; } } return bi; };
function gapNear(b, i, reach) { let best = -1, bg = 99; for (const s of b.segs) { if (s.hp > 0) continue; const g = ringGap(i, s.i); if (g <= reach && g < bg) { bg = g; best = s.i; } } return best; }
const outer = (s, e) => { const off = ((e.id % 5) - 2) * 0.3; return [s.x + s.nx * 0.95 - s.nz * off, s.z + s.nz * 0.95 + s.nx * off]; };

function spawn(b, q) {
    const T = ENEMY[q.kind], hp = Math.round(T.hp * b.tough), e = { id: b.nextId++, kind: q.kind, x: q.x, z: q.z, hp, max: hp, phase: 'approach', seg: 0, path: [], foe: null, face: 0 };
    const i0 = nearestSeg(b, q.x, q.z), g = b.segs[i0].hp > 0 ? gapNear(b, i0, 3) : -1;
    e.seg = g >= 0 ? g : i0;
    b.enemies.push(e);
    if (q.w + 1 > b.wave) { b.wave = q.w + 1; b.events.push({ type: 'wave', n: b.wave, of: b.waves }); }
    b.events.push({ type: 'spawn', id: e.id, kind: e.kind, x: e.x, z: e.z });
}

function moveTo(o, tx, tz, speed, dt, stop = 0) {
    const dx = tx - o.x, dz = tz - o.z, d = hyp(dx, dz);
    if (d <= stop + 1e-4) return true;
    const st = Math.min(d - stop, speed * dt); o.x += dx / d * st; o.z += dz / d * st; o.face = Math.atan2(dx, dz);
    return d - st <= stop + 0.02;
}

function stepEnemy(b, e, dt) {
    const T = ENEMY[e.kind];
    if (e.foe) {
        const tr = e.foe;
        if (tr.down || hyp(tr.x - e.x, tr.z - e.z) > 0.95) e.foe = null;
        else {
            e.face = Math.atan2(tr.x - e.x, tr.z - e.z);
            tr.hp -= T.melee * b.tough * (b.rallyT > 0 ? 0.5 : 1) * dt;
            if (tr.hp <= 0) { tr.hp = 0; tr.down = true; e.foe = null; b.events.push({ type: 'down', i: tr.i, x: tr.x, z: tr.z }); }
            return;
        }
    }
    const seg = b.segs[e.seg];
    if (e.phase === 'approach') {
        if (e.path.length) { if (moveTo(e, e.path[0][0], e.path[0][1], T.speed, dt)) e.path.shift(); return; }
        const [tx, tz] = outer(seg, e);
        if (moveTo(e, tx, tz, T.speed, dt)) e.phase = seg.hp > 0 ? 'siege' : 'breach';
    } else if (e.phase === 'siege') {
        if (seg.hp <= 0) { e.phase = 'breach'; return; }
        e.face = Math.atan2(-seg.nx, -seg.nz);
        seg.hp -= T.wall * b.tough * dt;
        if (b.t - seg.hitT > 0.45) { seg.hitT = b.t; b.events.push({ type: 'wallHit', i: seg.i, x: e.x, z: e.z }); }
        if (seg.hp <= 0) wallDown(b, seg);
    } else if (e.phase === 'breach') {
        if (moveTo(e, seg.x, seg.z, T.speed, dt)) { e.phase = 'inside'; e.ka = Math.atan2(e.z, e.x) + ((e.id % 5) - 2) * 0.22; }   // his own spot at the keep's foot
    } else if (e.phase === 'inside') {
        if (moveTo(e, Math.cos(e.ka) * 1.3, Math.sin(e.ka) * 1.3, T.speed, dt)) e.phase = 'keep';
    } else if (e.phase === 'keep') {
        e.face = Math.atan2(-e.x, -e.z);
        b.keep.hp -= T.keep * b.tough * dt; b.keep.hit = true;
        if (b.t - b.keep.hitT > 0.5) { b.keep.hitT = b.t; b.events.push({ type: 'keepHit', x: e.x, z: e.z }); }
    }
}

function wallDown(b, seg) {
    seg.hp = 0; seg.fell = true;
    b.events.push({ type: 'wallDown', i: seg.i, k: seg.k, x: seg.x, z: seg.z, level: seg.level });
    for (const e of b.enemies) {
        if (e.seg === seg.i || (e.phase !== 'approach' && e.phase !== 'siege')) continue;
        const cur = b.segs[e.seg]; if (cur.hp <= 0) continue;
        const g = ringGap(e.seg, seg.i); if (g > (e.phase === 'siege' ? 2 : 3)) continue;
        if (e.phase === 'siege') {   // walk round the outside, one section at a time
            const fwd = ((seg.i - e.seg) % N + N) % N <= N / 2 ? 1 : -1; e.path = [];
            for (let i = (e.seg + fwd + N) % N; i !== seg.i; i = (i + fwd + N) % N) e.path.push(outer(b.segs[i], e));
        }
        e.seg = seg.i; e.phase = 'approach';
    }
}

function stepTroop(b, tr, dt) {
    tr.fighting = false; if (tr.down) return;
    const sq = b.squad; let best = null, bd = 1e9;
    for (const e of b.enemies) { if (hyp(e.x - sq.x, e.z - sq.z) > LEASH) continue; const d = hyp(e.x - tr.x, e.z - tr.z); if (d < bd) { bd = d; best = e; } }
    if (best) {
        if (bd > 0.5) moveTo(tr, best.x, best.z, 2.4, dt, 0.45);
        else { tr.face = Math.atan2(best.x - tr.x, best.z - tr.z); tr.fighting = true; best.hp -= tr.dps * (b.rallyT > 0 ? 1.6 : 1) * dt; if (!best.foe) best.foe = tr; }
    } else { const s = slot(b, tr.i); moveTo(tr, s.x, s.z, 2.4, dt); }
}

function shoot(b, src) {
    let best = null, bd = src.range;
    for (const e of b.enemies) { if (e.hp <= 0) continue; const d = hyp(e.x - src.x, e.z - src.z); if (d < bd) { bd = d; best = e; } }
    if (!best) return false;
    best.hp -= src.dmg; b.events.push({ type: 'arrow', from: [src.x, src.y, src.z], to: [best.x, best.z] });
    return true;
}

export function step(b, dt) {
    if (b.over) return;
    b.t += dt;
    while (b.queue.length && b.queue[0].at <= b.t) spawn(b, b.queue.shift());
    for (const k of Object.keys(b.cds)) b.cds[k] = Math.max(0, b.cds[k] - dt);
    b.rallyT = Math.max(0, b.rallyT - dt);
    for (let i = b.pending.length - 1; i >= 0; i--) {
        const p = b.pending[i]; if (p.at > b.t) continue; b.pending.splice(i, 1);
        let hits = 0; for (const e of b.enemies) if (hyp(e.x - p.x, e.z - p.z) <= VOLLEY.r) { e.hp -= VOLLEY.dmg; hits++; }
        b.events.push({ type: 'volleyHit', x: p.x, z: p.z, hits });
    }
    for (const e of b.enemies) if (e.hp > 0) stepEnemy(b, e, dt);
    for (const tr of b.troops) stepTroop(b, tr, dt);
    for (const t of b.towers) { t.cd -= dt; if (t.cd <= 0 && shoot(b, t)) t.cd = t.every; }
    b.keep.cd -= dt; if (b.keep.cd <= 0 && shoot(b, b.keep)) b.keep.cd = b.keep.every;
    for (let i = b.enemies.length - 1; i >= 0; i--) { const e = b.enemies[i]; if (e.hp <= 0) { b.enemies.splice(i, 1); b.kills++; b.events.push({ type: 'die', id: e.id, kind: e.kind, x: e.x, z: e.z }); } }
    if (b.keep.hp <= 0) { b.keep.hp = 0; finish(b, false); } else if (b.t >= DAWN || (!b.queue.length && !b.enemies.length)) finish(b, true);
}

function finish(b, win) {
    b.over = win ? 'win' : 'loss';
    b.result = { win, t: b.t, threat: b.cfg.threat, keepFrac: b.keep.hp / b.keep.max, perfect: win && !b.keep.hit, fell: b.segs.filter((s) => s.fell).map((s) => s.k), kills: b.kills, total: b.total };
    b.events.push({ type: win ? 'dawn' : 'fall' });
}

// ── his three commands, and where the troops stand ──
export function cmdVolley(b, x, z) { if (b.over || b.cds.volley > 0) return false; b.cds.volley = CD.volley; b.pending.push({ at: b.t + VOLLEY.delay, x, z }); b.events.push({ type: 'volley', x, z }); return true; }
export function cmdRepair(b) {
    if (b.over || b.cds.repair > 0) return false; b.cds.repair = CD.repair;
    for (const s of b.segs) if (s.hp > 0) s.hp = Math.min(s.max, s.hp + s.max * REPAIR);
    b.keep.hp = Math.min(b.keep.max, b.keep.hp + b.keep.max * 0.15);
    b.events.push({ type: 'repair' }); return true;
}
export function cmdRally(b) {
    if (b.over || b.cds.rally > 0 || !b.troops.length) return false; b.cds.rally = CD.rally; b.rallyT = RALLY_SECS;
    for (const tr of b.troops) { if (tr.down) { tr.down = false; tr.hp = tr.max * 0.4; } }
    b.events.push({ type: 'rally' }); return true;
}
export function cmdMove(b, x, z) { if (b.over) return false; const d = hyp(x, z), k = d > SQUAD_MAX ? SQUAD_MAX / d : 1; b.squad.x = x * k; b.squad.z = z * k; b.events.push({ type: 'move', x: b.squad.x, z: b.squad.z }); return true; }
export const left = (b) => b.queue.length + b.enemies.length;
