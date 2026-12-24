// Turns the state of the keep into a list of things to draw.
// The landscape (tiles, forest, the Feed's land) is "static" and gets merged into one mesh.
// Everything the player earns or builds is "dynamic" and carries a stable id, so the scene can
// add and remove single pieces with an animation.
import { DIRS, key, dist, px, reach, zone, allHexes, RING, GATE, TOWER_SLOTS, roadTiles, rng, hexSeed, WALL } from './hex.js';
import { TEXT } from './data.js';

const B = (n) => `buildings/blue/building_${n}_blue`, N = (n) => `buildings/neutral/${n}`, PR = (n) => `decoration/props/${n}`, NA = (n) => `decoration/nature/${n}`, T = (n) => `tiles/${n}`;

export const SITES = {
    keep: [0, 0], library: [-2, 2], charter: [0, 1], camp: [1, 0], toll: [0, 2],
    vault: [2, 0], keysmith: [-2, 0], mill: [-3, 5], road: [0, 4],
    court: [-2, 1], post: [-1, 2], market: [1, 1],
};
export const ROAD_PATH = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [-1, 6], [-2, 7], [-3, 8], [-4, 9]];
const HOMES = [[-1, 1, 0.3, 0.3], [1, -1, 0.35, 0.35], [-1, -1, 0.35, -0.4], [1, -2, 0.05, 0], [-1, 0, 0.45, 0.35]];
const FOLK = [[1, 0, 0.05, 0.2], [-1, 1, -0.9, 0.5], [0, 2, 0.5, -0.25], [2, 0, -0.75, 0.6], [-2, 0, 0.7, 0.5], [-1, 0, -0.1, 0.6], [1, 1, -0.3, 0.85]];
export const MUSTER = [[0, -1], [0, -2]];
/** How far the claimed land reaches and how far the forest is cleared, by real steps done. */
export const LIGHT = [2.9, 3.6, 4.2, 4.9, 5.6, 6.4];
export const CLEAR = [2, 3, 3, 4, 4, 5];

const out = (q, r, along = 0.35, side = 0) => { const p = px(q, r), n = Math.hypot(p.x, p.z) || 1; return { dx: p.x / n * along - p.z / n * side, dz: p.z / n * along + p.x / n * side }; };

/**
 * view: { stepsDone, steps:{bank,duns,domain,key,plan}, shut:{site:true}, ring:{key:level}, broken:{key:true},
 *         towers:{key:level}, troops, armored, messenger:'home'|'away'|'back' }
 */
/** Where the road will run. Nothing grows there, so the messenger has a trail before the road is built. */
const TRAIL = new Set(ROAD_PATH.map(([q, r]) => key(q, r)));

export function computeLayout(v) {
    const tiles = new Map(), objs = [], reserved = new Set(), sites = new Map();
    const put = (id, m, q, r, o = {}) => { objs.push({ id, m, q, r, ...o }); reserved.add(key(q, r)); };
    const sd = Math.max(0, Math.min(5, v.stepsDone | 0)), steps = v.steps || {}, shut = v.shut || {}, ring = v.ring || {}, towers = v.towers || {}, broken = v.broken || {};
    const gate = ring[key(GATE.q, GATE.r)] || 0;

    // ── road ──
    let path = [[0, 1], [0, 2]];
    if (steps.domain) path = ROAD_PATH; else if (gate > 0) path = [[0, 1], [0, 2], [0, 3]];
    for (const t of roadTiles(path, { startEdge: 4, endEdge: steps.domain ? 2 : path.length === 3 ? 1 : undefined })) { tiles.set(key(t.q, t.r), t); reserved.add(key(t.q, t.r)); }

    // ── the keep itself grows with the real steps ──
    put('keep:dirt', N('building_dirt'), 0, 0);
    if (sd < 3) {
        put('keep:base', B('tower_base'), 0, 0, { s: 1.3, site: 'keep' });
        put('keep:st1:' + (sd === 0 ? 'B' : 'C'), N('building_stage_' + (sd === 0 ? 'B' : 'C')), 0, 0, { dx: 0.8, dz: -0.3, s: 1.1, k: 2 });
        if (sd >= 1) put('keep:st2', N('building_stage_B'), 0, 0, { dx: -0.85, dz: -0.2, s: 1.0, k: 5 });
    } else {
        put('keep:tower', B('tower_B'), 0, 0, { s: 1.6, site: 'keep', flagTop: true });
        if (sd < 5) put('keep:st1:C', N('building_stage_C'), 0, 0, { dx: 0.85, dz: -0.3, s: 1.1, k: 2 });
    }
    sites.set(key(0, 0), 'keep');

    // ── what was there before the game began ──
    put('library', B('church'), -2, 2, { s: 1.6, k: -1, site: 'library' }); sites.set(key(-2, 2), 'library');
    put('charter', 'custom:obelisk', 0, 1, { dx: -0.62, dz: -0.1, site: 'charter' }); sites.set(key(0, 1), 'charter');
    if (gate === 0) {
        put('toll:gate', N('fence_wood_straight_gate'), 0, 2, { k: 2, site: 'toll' });
        put('toll:f1', N('fence_wood_straight'), 0, 2, { k: 3 }); put('toll:f2', N('fence_wood_straight'), 0, 2, { k: 1 });
        sites.set(key(0, 2), 'toll');
    }
    // camp
    put('camp:t1', PR('tent'), 1, 0, { dx: -0.35, dz: 0.45, s: 2, k: 1, site: 'camp' }); put('camp:t2', PR('tent'), 1, 0, { dx: 0.5, dz: -0.1, s: 2, k: 2 }); put('camp:t3', PR('tent'), 1, 0, { dx: -0.3, dz: -0.6, s: 2, k: 0 });
    sites.set(key(1, 0), 'camp');
    objs.push({ id: 'camp:fire', m: 'custom:campfire', q: 1, r: 1, dx: -0.6, dz: -0.8 });
    if (sd < 4) {
        put('sup:lumber', PR('resource_lumber'), -1, 0, { dx: 0.3, dz: 0.2, s: 1.9 }); put('sup:stone', PR('resource_stone'), -1, 0, { dx: -0.35, dz: -0.2, s: 1.9, k: 1 }); put('sup:barrow', PR('wheelbarrow'), -1, 0, { dx: 0.1, dz: -0.55, s: 1.9, k: 2 });
    }
    if (sd < 1) { put('sup:crate', PR('crate_A_big'), -1, 1, { dx: -0.5, dz: 0.75, s: 1.9 }); put('sup:barrel', PR('barrel'), -1, 1, { dx: -0.25, dz: 0.9, s: 1.9 }); put('sup:crate2', PR('crate_B_small'), -1, 1, { dx: -0.6, dz: 0.45, s: 1.9, k: 1 }); }

    // ── buildings a real step gives ──
    const plot = (id, q, r) => { put(`plot:${id}:dirt`, N('building_dirt'), q, r, { site: 'plot:' + id }); put(`plot:${id}:f1`, PR('flag_blue'), q, r, { dx: -0.5, dz: 0.5, s: 1.7 }); put(`plot:${id}:f2`, PR('flag_blue'), q, r, { dx: 0.5, dz: -0.5, s: 1.7 }); sites.set(key(q, r), 'plot:' + id); };
    const wrap = (id, q, r) => { if (shut[id]) { put(`shut:${id}`, N('building_scaffolding'), q, r, { k: 1 }); objs.push({ id: `shut:${id}:flag`, m: PR('flag_red'), q, r, dx: 0.7, dz: 0.6, s: 2 }); } };
    if (steps.bank) { put('vault', B('mine'), 2, 0, { s: 1.3, k: -1, site: 'vault' }); sites.set(key(2, 0), 'vault'); wrap('vault', 2, 0); } else plot('vault', 2, 0);
    if (steps.key) { put('keysmith', B('blacksmith'), -2, 0, { s: 1.35, k: -1, site: 'keysmith' }); sites.set(key(-2, 0), 'keysmith'); wrap('keysmith', -2, 0); } else plot('keysmith', -2, 0);
    if (steps.plan) {
        put('mill', B('windmill'), -3, 5, { s: 1.4, k: 1, site: 'mill', spin: 'fan' }); sites.set(key(-3, 5), 'mill'); wrap('mill', -3, 5);
        put('mill:g1', N('building_grain'), -4, 5); put('mill:g2', N('building_grain'), -3, 6);
        sites.set(key(-4, 5), 'mill'); sites.set(key(-3, 6), 'mill');
    }
    if (steps.domain) { put('road:tower', B('tower_A'), 2, 3, { s: 1.15, site: 'road', flagTop: true }); sites.set(key(2, 3), 'road'); for (const [q, r] of ROAD_PATH.slice(3)) sites.set(key(q, r), 'road'); }
    // part two, shown as staked plots so the next buildings are in sight
    plot('court', -2, 1); plot('post', -1, 2); plot('market', 1, 1);

    // ── what the player builds: the ring of fence or wall, and towers on its corners ──
    for (const h of RING) {
        const k = key(h.q, h.r), lv = ring[k] || 0, i = h.corner !== undefined ? h.corner : h.side;
        sites.set(k, 'ring:' + k);
        if (h === GATE) {
            if (lv === 1) { put(`ring:${k}:1:g`, N('fence_wood_straight_gate'), h.q, h.r, { k: 2, site: 'ring:' + k }); put(`ring:${k}:1:a`, N('fence_wood_straight'), h.q, h.r, { k: 3 }); put(`ring:${k}:1:b`, N('fence_wood_straight'), h.q, h.r, { k: 1 }); }
            if (lv === 2) put(`ring:${k}:2`, N('wall_corner_A_gate'), h.q, h.r, { k: 0, site: 'ring:' + k });
            continue;
        }
        if (lv === 0) continue;
        if (broken[k]) { put(`ring:${k}:broken:${lv}`, PR(lv === 1 ? 'resource_lumber' : 'resource_stone'), h.q, h.r, { ...out(h.q, h.r, 0.5), s: 2.2, k: i }); continue; }
        if (lv === 1) {
            const edges = h.corner !== undefined ? [h.corner - 1, h.corner, h.corner + 1] : [h.side, h.side + 1];
            for (const e of edges) put(`ring:${k}:1:${e}`, N('fence_wood_straight'), h.q, h.r, { k: 3 - (((e % 6) + 6) % 6) });
        } else put(`ring:${k}:2`, N(h.corner !== undefined ? 'wall_corner_A_outside' : 'wall_straight'), h.q, h.r, { k: 1 - i });
    }
    for (const h of TOWER_SLOTS) {
        const k = key(h.q, h.r), lv = towers[k] || 0;
        if (lv === 1) put(`tower:${k}:1`, B('tower_base'), h.q, h.r, { s: 1.05 });
        if (lv === 2) put(`tower:${k}:2`, B(h.corner % 2 ? 'tower_A' : 'tower_B'), h.q, h.r, { s: 1.0, flagTop: true });
    }

    // ── people ──
    HOMES.slice(0, sd).forEach(([q, r, along, side], i) => put('home:' + i, B(i % 3 === 0 ? 'home_B' : 'home_A'), q, r, { ...out(q, r, along, side), s: 1.15, k: -1 - (i % 3) }));
    objs.push({ id: 'founder', m: 'custom:pawn:gold', q: 0, r: 1, dx: -0.2, dz: 0.3 });
    FOLK.slice(0, 2 + sd).forEach(([q, r, dx, dz], i) => objs.push({ id: 'folk:' + i, m: 'custom:pawn:blue', q, r, dx, dz, wander: true }));
    const n = v.troops | 0;
    for (let i = 0; i < n; i++) {
        const [q, r] = MUSTER[Math.floor(i / 8) % MUSTER.length], col = i % 4, row = Math.floor((i % 8) / 4);
        objs.push({ id: 'troop:' + i + (v.armored ? ':a' : ''), m: v.armored ? 'custom:pawn:steel' : 'custom:pawn:troop', q, r, dx: -0.54 + col * 0.36, dz: -0.2 + row * 0.4, troop: true });
        reserved.add(key(q, r));
    }
    if (v.messenger === 'back') objs.push({ id: 'messenger', m: 'custom:messenger', q: 0, r: 1, dx: 0.45, dz: 0.2 });

    // ── the land ──
    const statics = [], shards = [], lurkers = [];
    const clear = CLEAR[sd];
    for (const [q, r] of allHexes()) {
        const z = zone(q, r), d = dist(q, r), k = key(q, r), p = px(q, r);
        const rand = rng(hexSeed(q, r)), roll = rand(), roll2 = rand(), turn = Math.floor(rand() * 6), ox = rand() - 0.5, oz = rand() - 0.5, pick3 = Math.floor(rand() * 3);
        if (z === 'sea') { tiles.set(k, { q, r, type: T('base/hex_water'), k: 0 }); if (roll < 0.06) statics.push({ m: NA('rock_single_C'), q, r, s: 2.2, y: -0.25, k: turn }); continue; }
        if (!tiles.has(k)) tiles.set(k, { q, r, type: T('base/hex_grass'), k: 0 });
        if (reserved.has(k) || TRAIL.has(k)) continue;
        if (z === 'feed') {
            if (roll < 0.22) statics.push({ m: N('building_destroyed'), q, r, s: 1.2, k: turn });
            else if (roll < 0.5) statics.push({ m: NA(roll2 < 0.5 ? 'trees_A_cut' : 'trees_B_cut'), q, r, k: turn });
            else if (roll < 0.72) statics.push({ m: NA('mountain_' + 'ABC'[turn % 3]), q, r, k: turn, s: 0.9 });
            if (roll > 0.82) shards.push({ x: p.x, z: p.z, k: turn });
            if (roll2 < 0.45) lurkers.push({ x: p.x + ox * 1.1, z: p.z + oz * 1.1 });
            continue;
        }
        if (z === 'mountain') { statics.push({ m: NA('mountain_' + 'ABC'[turn % 3] + (p.z > -11 ? (roll < 0.5 ? '_grass_trees' : '_grass') : '')), q, r, k: turn, s: 1 + roll2 * 0.25 }); continue; }
        if (d <= clear) {
            if (d === clear && roll < 0.3) statics.push({ m: NA(roll2 < 0.5 ? 'trees_A_cut' : 'trees_B_cut'), q, r, k: turn });
            else if (d >= WALL + 1 && roll < 0.14) statics.push({ m: NA('hill_single_' + 'ABC'[turn % 3]), q, r, k: turn, s: 1.3 });
            else if (d >= 2 && roll < 0.3) statics.push({ m: NA(roll2 < 0.5 ? 'tree_single_A' : 'tree_single_B'), q, r, dx: ox, dz: oz, k: turn, s: 1.1 });
            else if (d >= 2 && roll < 0.4) statics.push({ m: NA('rock_single_' + 'ABCDE'[turn % 5]), q, r, dx: ox, dz: oz, k: turn, s: 1.8 });
            continue;
        }
        const forest = p.x > 3 || p.z < -4 ? 0.8 : 0.55;
        if (p.z < -6.5 && roll < 0.3) statics.push({ m: NA('hills_' + 'ABC'[turn % 3] + '_trees'), q, r, k: turn });
        else if (roll < forest) statics.push({ m: NA('trees_' + (roll2 < 0.5 ? 'A' : 'B') + '_' + ['large', 'medium', 'small'][pick3]), q, r, k: turn });
        else if (roll < forest + 0.12) statics.push({ m: NA('hills_' + 'ABC'[turn % 3]), q, r, k: turn });
        else if (roll < forest + 0.25) statics.push({ m: NA(roll2 < 0.5 ? 'tree_single_A' : 'tree_single_B'), q, r, dx: ox, dz: oz, k: turn, s: 1.1 });
    }
    // a few of the Feed's creatures stand at the edge of the light, watching
    if (sd < 3) for (const [q, r] of [[4, -3], [5, -2], [4, -1], [5, 0], [3, -4], [6, -3], [4, 1]]) { const p = px(q, r); lurkers.push({ x: p.x + 0.3, z: p.z + 0.2 }); }

    let sig = sd + '|' + clear + '|';
    for (const t of tiles.values()) if (!t.type.endsWith('hex_grass') && !t.type.endsWith('hex_water')) sig += t.q + ',' + t.r + t.type.slice(-1) + t.k + ';';
    sig += '|' + [...reserved].sort().join(';');
    return { tiles, statics, shards, lurkers, objs, reserved, sites, light: LIGHT[sd], clear, sig };
}

export function labelFor(site) {
    const name = {
        keep: 'The keep', library: 'Library', charter: 'Charter stone', toll: 'Toll gate, shut', camp: 'Camp', vault: 'Vault', keysmith: 'Keysmith', mill: 'Mill and fields', road: 'The road',
        'plot:vault': 'Plot for the Vault', 'plot:keysmith': 'Plot for the Keysmith', 'plot:court': 'Plot for the Court', 'plot:post': 'Plot for the Recruiting post', 'plot:market': 'Plot for the Market',
    }[site];
    return name ? [name, TEXT.tags[site]] : null;       // what each place stands for in real life is part of the plan's text
}
