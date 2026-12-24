// Hex grid maths. Tiles are pointy-top with flat sides east and west.
// Axial coordinates (q, r); +x is east, +z is south (toward the camera).
export const SQ3 = Math.sqrt(3);
export const R = 9;          // map radius in hexes
export const WALL = 3;       // the wall runs on the ring three hexes out
// Neighbour directions, clockwise from east: E SE SW W NW NE. The index is also the edge number.
export const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

export const key = (q, r) => q + ',' + r;
export const unkey = (k) => k.split(',').map(Number);
export const dist = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
export const px = (q, r) => ({ x: 2 * (q + r / 2), z: SQ3 * r });
/** Distance of a hex centre from the keep, in hex widths. */
export const reach = (q, r) => { const p = px(q, r); return Math.hypot(p.x, p.z) / 2; };

/** The hex under a world position. */
export function hexAt(x, z) {
    const r = z / SQ3, q = x / 2 - r / 2;
    let rq = Math.round(q), rr = Math.round(r); const rs = Math.round(-q - r);
    const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
    if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
    return [rq, rr];
}

export function zone(q, r) {
    const p = px(q, r);
    if (p.x - 0.5 * p.z < -10.5) return 'sea';
    if (p.x - p.z > 15.5) return 'feed';
    if (p.z < -9.2) return 'mountain';
    return 'land';
}

export function allHexes() {
    const out = [];
    for (let q = -R; q <= R; q++) for (let r = -R; r <= R; r++) if (dist(q, r) <= R) out.push([q, r]);
    return out;
}

/** The 6*rad hexes of a ring. Corner i sits in direction i; side i runs from corner i to corner i+1. */
export function ringHexes(rad = WALL) {
    const out = [];
    for (let i = 0; i < 6; i++) {
        const c = [DIRS[i][0] * rad, DIRS[i][1] * rad];
        out.push({ q: c[0], r: c[1], corner: i });
        const d = DIRS[(i + 2) % 6];
        for (let t = 1; t < rad; t++) out.push({ q: c[0] + d[0] * t, r: c[1] + d[1] * t, side: i });
    }
    return out;
}
export const RING = ringHexes(WALL);
export const RING_BY_KEY = new Map(RING.map((h) => [key(h.q, h.r), h]));
export const GATE = RING.find((h) => h.corner === 1);       // south-east corner, where the road leaves
export const TOWER_SLOTS = RING.filter((h) => h.corner !== undefined && h.corner !== 1);

// Road tiles of the art pack and the edges each one joins when unrotated.
const ROAD = { A: [3, 0], B: [3, 5], C: [3, 4], D: [3, 5, 1], E: [3, 0, 5], F: [3, 0, 1], M: [3] };
export function roadFor(edges) {
    const want = [...edges].sort().join();
    for (const [t, d] of Object.entries(ROAD)) {
        if (d.length !== edges.length) continue;
        for (let k = 0; k < 6; k++) if (d.map((e) => ((e - k) % 6 + 6) % 6).sort().join() === want) return { type: 'tiles/roads/hex_road_' + t, k };
    }
    throw new Error('no road tile for edges ' + want);
}
export const edgeTo = (a, b) => DIRS.findIndex((d) => d[0] === b[0] - a[0] && d[1] === b[1] - a[1]);

/** Road tiles for a path of neighbouring hexes. */
export function roadTiles(path, { startEdge, endEdge } = {}) {
    return path.map((h, i) => {
        const e = new Set();
        if (i > 0) e.add(edgeTo(h, path[i - 1])); else if (startEdge !== undefined) e.add(startEdge);
        if (i < path.length - 1) e.add(edgeTo(h, path[i + 1])); else if (endEdge !== undefined) e.add(endEdge);
        return { q: h[0], r: h[1], ...roadFor([...e]) };
    });
}

/** Small repeatable random numbers: the same hex always grows the same trees. */
export function rng(seed) {
    return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export const hexSeed = (q, r) => ((q + 64) * 7919 + (r + 64) * 104729 + 20261223) | 0;
