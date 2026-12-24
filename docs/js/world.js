// The 3D keep: landscape, buildings, people, camera, light, picking and small effects.
import * as THREE from './three.js';
import * as A from './assets.js';
import { px, key, hexAt, reach, zone, dist, R } from './hex.js';
import { computeLayout, labelFor } from './layout.js';

const TAU = Math.PI * 2, DEG60 = Math.PI / 3;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const ease = {
    out: (t) => 1 - Math.pow(1 - t, 3),
    inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    back: (t) => { const c = 1.70158 * 1.4; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    lin: (t) => t,
};

// Three lights of day. The keep starts in the dark before dawn and earns daylight with real steps.
const LOOKS = {
    night: { bg: [0.043, 0.055, 0.082], sky: [0.54, 0.635, 0.88], ground: [0.1, 0.125, 0.19], hemi: 0.8, sun: [1, 0.77, 0.6], sunI: 2.3, sunPos: [20, 8, 9], exposure: 1.1, dark: [0.13, 0.17, 0.29], fall: 3.2, fire: 1 },
    day: { bg: [0.063, 0.078, 0.106], sky: [0.84, 0.9, 1], ground: [0.33, 0.376, 0.29], hemi: 1.1, sun: [1, 0.945, 0.86], sunI: 2.9, sunPos: [14, 21, 16], exposure: 0.95, dark: [0.16, 0.2, 0.3], fall: 2.6, fire: 0.2 },
    dusk: { bg: [0.07, 0.06, 0.08], sky: [0.8, 0.82, 0.96], ground: [0.37, 0.3, 0.23], hemi: 0.92, sun: [1, 0.74, 0.48], sunI: 3.4, sunPos: [-16, 12, 15], exposure: 0.95, dark: [0.2, 0.2, 0.32], fall: 2.6, fire: 0.6 },
    battle: { bg: [0.035, 0.04, 0.07], sky: [0.42, 0.5, 0.8], ground: [0.09, 0.1, 0.17], hemi: 0.72, sun: [0.75, 0.8, 1], sunI: 1.5, sunPos: [-10, 20, 12], exposure: 1.12, dark: [0.11, 0.13, 0.25], fall: 3.6, fire: 1.25 },
};
const DAYLIGHT = [0, 0.4, 0.7, 1, 1, 1];   // how much day the keep has earned, by real steps done
function mixLook(a, b, t) {
    const o = {};
    for (const k of Object.keys(a)) o[k] = Array.isArray(a[k]) ? a[k].map((v, i) => lerp(v, b[k][i], t)) : lerp(a[k], b[k], t);
    return o;
}

export class World {
    constructor(canvas, tagLayer, opts = {}) {
        this.canvas = canvas; this.tagLayer = tagLayer; this.opts = opts; this.inset = { x: 0, y: 0 };
        this.dyn = new Map(); this.tweens = []; this.spinners = []; this.wanderers = []; this.fires = [];
        this.cam = { x: 0.6, z: 1.6, dist: 38.5, yaw: 0.214, pitch: 0.674 };
        this.onHover = null; this.onPick = null; this.hover = null; this.names = false; this.tags = new Map();
        this.time = 0; this.layout = null; this.sig = ''; this.lookNow = null; this.lookName = ''; this.quality = 2;
        this.ghosts = new Map(); this.shake = 0; this.bars = new Map(); this.arrows = []; this.marks = []; this.bv = null; this.onMove = null;
    }

    async init() {
        try { await A.loadAssets(); } catch (e) { e.kind = 'assets'; throw e; }
        const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!this.opts.preserve });
        r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping;
        r.shadowMap.autoUpdate = false; this.shadowDirty = true; this.shadowClock = 0;      // shadows are redrawn only when something moved
        this.scene = new THREE.Scene(); this.scene.background = new THREE.Color();
        this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); this.scene.add(this.hemi);
        const sun = this.sun = new THREE.DirectionalLight(0xffffff, 2); sun.castShadow = true;
        sun.shadow.mapSize.set(4096, 4096); Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 120 });
        sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3; this.scene.add(sun);
        this.table = new THREE.Mesh(new THREE.CircleGeometry(80, 64), new THREE.MeshStandardMaterial({ color: 0x10141b, roughness: 1 }));
        this.table.rotation.x = -Math.PI / 2; this.table.position.y = -1; this.table.receiveShadow = true; this.scene.add(this.table);
        this.camera = new THREE.PerspectiveCamera(27, 1.6, 1, 300);
        for (const n of ['staticGroup', 'dynGroup', 'unitGroup', 'fxGroup']) { this[n] = new THREE.Group(); this.scene.add(this[n]); }
        this.makeShared(); this.makeParticles(); this.makeHover();
        this.lantern = new THREE.PointLight(0xffc878, 0, 6, 1.6); this.scene.add(this.lantern);      // one spare light, so a rider can carry it without a shader rebuild
        this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); this.ray = new THREE.Raycaster();
        this.bindInput(); this.resize();
        addEventListener('resize', () => this.resize());
    }

    // ── shared bits for the hand-made pieces (pawns, fires, markers) ──
    makeShared() {
        const S = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, ...o });
        this.mats = {
            blue: S(0x2f6fe0, { roughness: 0.35 }), gold: S(0xf5b82e, { roughness: 0.3, metalness: 0.2 }), troop: S(0x1f4fb8, { roughness: 0.35 }), steel: S(0xaab4c4, { roughness: 0.25, metalness: 0.65 }),
            feed: S(0x2c1a40, { roughness: 0.5, emissive: 0x6a2a96, emissiveIntensity: 0.8 }), brute: S(0x3a1650, { roughness: 0.45, emissive: 0x7a2aa8, emissiveIntensity: 0.85 }),
            glowFeed: new THREE.MeshBasicMaterial({ color: 0xb45cff, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false }), glowTroop: new THREE.MeshBasicMaterial({ color: 0x4f8cff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }),
            glowLamp: new THREE.MeshBasicMaterial({ color: 0xffc878, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }), eye: new THREE.MeshBasicMaterial({ color: 0xd65cff }), stone: S(0xc3c7cf, { roughness: 0.85 }), wood: S(0x8a5a3a, { roughness: 0.9 }),
            shard: new THREE.MeshBasicMaterial({ color: 0xb14dff }), flameA: new THREE.MeshBasicMaterial({ color: 0xff9a2e }), flameB: new THREE.MeshBasicMaterial({ color: 0xffe08a }),
            spear: S(0xd9dde6, { roughness: 0.3, metalness: 0.5 }), arrow: new THREE.MeshBasicMaterial({ color: 0xffe9b0 }),
        };
        this.geo = {
            pawn: new THREE.LatheGeometry([[0, 0], [0.105, 0], [0.11, 0.025], [0.085, 0.05], [0.05, 0.15], [0.042, 0.23], [0.068, 0.25], [0.04, 0.275], [0, 0.275]].map(([x, y]) => new THREE.Vector2(x, y)), 18),
            head: new THREE.SphereGeometry(0.066, 14, 10), eye: new THREE.SphereGeometry(0.03, 8, 6),
            shaft: new THREE.CylinderGeometry(0.075, 0.115, 0.62, 4), tip: new THREE.ConeGeometry(0.078, 0.13, 4),
            flameA: new THREE.ConeGeometry(0.085, 0.26, 7), flameB: new THREE.ConeGeometry(0.045, 0.17, 7),
            pole: new THREE.CylinderGeometry(0.012, 0.012, 0.6, 6), spear: new THREE.CylinderGeometry(0.008, 0.008, 0.42, 5),
            arrow: new THREE.CylinderGeometry(0.014, 0.014, 0.4, 5), ring: new THREE.RingGeometry(0.93, 1, 48), disc: new THREE.CircleGeometry(0.2, 20),
        };
    }

    pawn(kind = 'blue') {
        const mat = this.mats[kind] || this.mats.blue, g = new THREE.Group();
        const s = { gold: 1.5, feed: 1.35, brute: 2.1, troop: 1.3, steel: 1.35 }[kind] || 1.25;
        const body = new THREE.Mesh(this.geo.pawn, mat), head = new THREE.Mesh(this.geo.head, mat); head.position.y = 0.325;
        const inner = new THREE.Group(); inner.add(body, head); inner.scale.setScalar(s); g.add(inner); g.userData.inner = inner;
        if (kind === 'feed' || kind === 'brute') for (const sx of [-1, 1]) { const e = new THREE.Mesh(this.geo.eye, this.mats.eye); e.position.set(sx * 0.034, 0.335, 0.052); inner.add(e); }
        if (kind === 'troop' || kind === 'steel') { const sp = new THREE.Mesh(this.geo.spear, this.mats.spear); sp.position.set(0.1, 0.24, 0.02); inner.add(sp); }
        g.traverse((o) => { if (o.isMesh && o.material !== this.mats.eye) { o.castShadow = true; o.receiveShadow = true; } });
        return g;
    }

    custom(kind, d) {
        const g = new THREE.Group(), M = this.mats, G = this.geo;
        if (kind.startsWith('pawn:')) g.add(this.pawn(kind.slice(5)));
        else if (kind === 'obelisk') {
            const rock = A.make('decoration/nature/rock_single_E'); rock.scale.setScalar(2.3); g.add(rock);
            const sh = new THREE.Mesh(G.shaft, M.stone); sh.position.y = 0.42; sh.rotation.y = Math.PI / 4;
            const tip = new THREE.Mesh(G.tip, M.stone); tip.position.y = 0.795; tip.rotation.y = Math.PI / 4;
            for (const m of [sh, tip]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
        } else if (kind === 'campfire') {
            for (let i = 0; i < 6; i++) { const r = A.make('decoration/nature/rock_single_B'); r.scale.setScalar(1.3); r.position.set(Math.cos(i) * 0.17, 0, Math.sin(i) * 0.17); g.add(r); }
            const a = new THREE.Mesh(G.flameA, M.flameA); a.position.y = 0.15; const b = new THREE.Mesh(G.flameB, M.flameB); b.position.y = 0.12; g.add(a, b);
            const pl = new THREE.PointLight(0xff8a3c, 14, 9, 1.8); pl.position.y = 0.5; g.add(pl);
            this.fires.push({ a, b, pl, base: 14, seed: Math.random() * 9 });
        } else if (kind === 'messenger') {
            g.add(this.pawn('blue'));
            const pole = new THREE.Mesh(G.pole, M.wood); pole.position.set(0.12, 0.3, 0); g.add(pole);
            const f = A.make('decoration/props/flag_blue'); f.scale.setScalar(2.2); f.position.set(0.12, 0.5, 0); g.add(f);
        } else if (kind === 'banner') {
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.5, 8), M.wood); pole.position.y = 0.75; pole.castShadow = true; g.add(pole);
            const f = A.make('decoration/props/flag_blue'); f.scale.setScalar(4.5); f.position.y = 1.05; g.add(f);
        }
        void d;
        return g;
    }

    // ── light ──
    /** name: 'home' (what the keep has earned) or 'battle'. */
    setLook(name, ms = 0) {
        const sd = this.layout ? this.layout.sd : 0;
        const to = name === 'battle' ? LOOKS.battle : name === 'dusk' ? LOOKS.dusk : mixLook(LOOKS.night, LOOKS.day, DAYLIGHT[sd] ?? 1);
        this.lookName = name;
        if (!this.lookNow || ms <= 0) { this.lookNow = to; this.applyLook(); return; }
        const from = this.lookNow;
        this.tween(ms, (t) => { this.lookNow = mixLook(from, to, ease.inOut(t)); this.applyLook(); });
    }
    applyLook() {
        const L = this.lookNow;
        const S = THREE.SRGBColorSpace;   // these colours were chosen on screen, so they are sRGB values
        this.scene.background.setRGB(...L.bg, S); this.table.material.color.setRGB(...L.bg, S);
        this.hemi.color.setRGB(...L.sky, S); this.hemi.groundColor.setRGB(...L.ground, S); this.hemi.intensity = L.hemi;
        this.sun.color.setRGB(...L.sun, S); this.sun.intensity = L.sunI; this.sun.position.set(...L.sunPos).multiplyScalar(1.6);
        this.renderer.toneMappingExposure = L.exposure;
        A.uniforms.uDark.value.setRGB(...L.dark); A.uniforms.uFall.value = L.fall;
        for (const f of this.fires) f.base = 14 * L.fire;
        this.shadowDirty = true;
        document.documentElement.style.setProperty('--sky', `rgb(${L.bg.map((v) => Math.round(v * 255)).join(',')})`);
    }

    // ── the scene follows the state ──
    /** holdLight keeps the dark where it is, so the game can show the land being claimed a moment later with releaseLight. */
    setView(view, { animate = false, holdLight = false } = {}) {
        const L = computeLayout(view); L.sd = Math.max(0, Math.min(5, view.stepsDone | 0));
        const first = !this.layout;
        this.layout = L;
        if (L.sig !== this.sig) { this.rebuildStatic(L); this.sig = L.sig; }
        this.syncDynamic(L, animate && !first); this.shadowDirty = true;
        if (first) { A.uniforms.uLight.value = L.light; this.setLook('home', 0); } else if (!holdLight) this.releaseLight(animate ? 2600 : 0);
        this.buildTags();
    }
    releaseLight(ms = 2600) {
        const L = this.layout, from = A.uniforms.uLight.value; if (!L) return;
        if (ms <= 0 || from === L.light) A.uniforms.uLight.value = L.light; else this.tween(ms, (t) => { A.uniforms.uLight.value = lerp(from, L.light, ease.inOut(t)); });
        if (this.lookName === 'home') this.setLook('home', ms);
    }

    rebuildStatic(L) {
        for (const c of [...this.staticGroup.children]) { this.staticGroup.remove(c); if (c.geometry) c.geometry.dispose(); }
        const items = [], m4 = (x, y, z, k, s) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (k || 0) * DEG60), new THREE.Vector3(s, s, s));
        const shards = L.shards;
        const glow = (x, z) => { let g = 0; for (const s of shards) { const d = Math.hypot(x - s.x, z - s.z); if (d < 3.4) g += Math.pow(1 - d / 3.4, 2); } return g > 0 ? [0.62 * g, 0.26 * g, 1.0 * g] : null; };
        const style = (q, r) => { const z = zone(q, r); return { hex: [reach(q, r), z === 'feed' ? 0.3 : z === 'sea' ? 0.12 : 0], tint: z === 'feed' ? [0.52, 0.33, 0.74] : z === 'sea' ? [0.5, 0.68, 0.86] : [1, 1, 1], glow: z === 'feed' || shards.some((s) => Math.hypot(px(q, r).x - s.x, px(q, r).z - s.z) < 5) ? glow : null }; };
        for (const t of L.tiles.values()) { const p = px(t.q, t.r); items.push({ name: t.type, matrix: m4(p.x, 0, p.z, t.k, 1), ...style(t.q, t.r) }); }
        for (const s of L.statics) { const p = px(s.q, s.r); items.push({ name: s.m, matrix: m4(p.x + (s.dx || 0), s.y || 0, p.z + (s.dz || 0), s.k, s.s || 1), ...style(s.q, s.r) }); }
        this.staticGroup.add(A.mergeStatic(items));
        // the Feed's glowing shards and the creatures that stand among them
        const cone = new THREE.ConeGeometry(0.1, 1, 5);
        for (const s of shards) for (const [x, z, h, t] of [[0, 0, 0.95, 0.12], [0.22, 0.1, 0.6, -0.25], [-0.18, 0.16, 0.45, 0.3]]) {
            const c = new THREE.Mesh(cone, this.mats.shard); c.scale.y = h; c.position.set(s.x + x, h / 2, s.z + z); c.rotation.z = t; this.staticGroup.add(c);
        }
        for (const l of L.lurkers) { const p = this.pawn('feed'); p.position.set(l.x, 0, l.z); p.rotation.y = Math.atan2(-l.x, -l.z); this.staticGroup.add(p); }
    }

    buildObject(d) {
        const custom = d.m.startsWith('custom:');
        const g = custom ? this.custom(d.m.slice(7), d) : A.make(d.m);
        const p = px(d.q, d.r); g.position.set(p.x + (d.dx || 0), d.y || 0, p.z + (d.dz || 0));
        g.rotation.y = (d.k || 0) * DEG60;
        const s = d.s || 1; g.scale.setScalar(s); g.userData.s = s; g.userData.d = d;
        if (d.flagTop) { const box = new THREE.Box3().setFromObject(g); const f = A.make('decoration/props/flag_blue'); f.scale.setScalar(3.2 / s); f.position.y = (box.max.y - 0.02) / s; g.add(f); }
        if (d.spin) g.traverse((o) => { if (o.name && o.name.includes('fan')) this.spinners.push({ o, owner: g, speed: 0.9 }); });
        if (d.wander) this.wanderers.push({ g, hx: g.position.x, hz: g.position.z, tx: g.position.x, tz: g.position.z, wait: 1 + Math.random() * 4 });
        return g;
    }

    syncDynamic(L, animate) {
        const want = new Map(L.objs.map((o) => [o.id, o]));
        for (const [id, cur] of [...this.dyn]) {
            const w = want.get(id);
            if (w && JSON.stringify(w) === cur.json) continue;
            this.dyn.delete(id); this.dropObject(cur.g, animate);
        }
        for (const [id, d] of want) {
            if (this.dyn.has(id)) continue;
            const g = this.buildObject(d); this.dynGroup.add(g); this.dyn.set(id, { g, json: JSON.stringify(d) });
            if (animate) { const s = g.userData.s; g.scale.setScalar(0.001); this.tween(520, (t) => g.scale.setScalar(Math.max(0.001, s * ease.back(t)))); this.puff(g.position.x, 0.2, g.position.z, 10, 0xd9c8a8); }
        }
    }
    dropObject(g, animate) {
        this.spinners = this.spinners.filter((s) => s.owner !== g); this.wanderers = this.wanderers.filter((w) => w.g !== g);
        g.traverse((o) => { if (o.isPointLight) this.fires = this.fires.filter((f) => f.pl !== o); });
        if (!animate) { this.dynGroup.remove(g); return; }
        const s = g.scale.x; this.tween(260, (t) => g.scale.setScalar(Math.max(0.001, s * (1 - ease.out(t)))), () => this.dynGroup.remove(g));
    }

    /** A building going up on a hex: scaffolding and three stages, then the caller swaps in the real thing. */
    construct(q, r, ms = 2600, onStage = null) {
        const p = px(q, r), parts = [];
        const add = (name, s, k = 0) => { const g = A.make(name); g.position.set(p.x, 0, p.z); g.rotation.y = k * DEG60; g.scale.setScalar(0.001); this.fxGroup.add(g); parts.push(g); this.tween(300, (t) => g.scale.setScalar(Math.max(0.001, s * ease.back(t)))); this.puff(p.x, 0.3, p.z, 14, 0xd9c8a8); if (onStage) onStage(); return g; };
        const drop = (g) => { const s = g.scale.x; this.tween(200, (t) => g.scale.setScalar(Math.max(0.001, s * (1 - t))), () => this.fxGroup.remove(g)); };
        return new Promise((res) => {
            const scaf = add('buildings/neutral/building_scaffolding', 1, 1);
            let a = add('buildings/neutral/building_stage_A', 1.3);
            this.after(ms * 0.33, () => { drop(a); a = add('buildings/neutral/building_stage_B', 1.3); });
            this.after(ms * 0.66, () => { drop(a); a = add('buildings/neutral/building_stage_C', 1.3); });
            this.after(ms, () => { drop(a); drop(scaf); this.puff(p.x, 0.5, p.z, 40, 0xf2d9a0); res(); });
        });
    }

    // ── time: tweens, timers, small living things ──
    tween(ms, fn, done) { this.tweens.push({ t: 0, ms: Math.max(1, ms), fn, done }); fn(0); }
    after(ms, fn) { this.tweens.push({ t: 0, ms: Math.max(1, ms), fn: () => {}, done: fn }); }
    wait(ms) { return new Promise((res) => this.after(ms, res)); }
    get busy() { return this.tweens.length > 0; }
    update(dt) {
        this.time += dt;
        for (let i = this.tweens.length - 1; i >= 0; i--) {
            const tw = this.tweens[i]; tw.t += dt * 1000;
            const t = Math.min(1, tw.t / tw.ms); tw.fn(t);
            if (t >= 1) { this.tweens.splice(i, 1); if (tw.done) tw.done(); }
        }
        for (const s of this.spinners) s.o.rotation.z += dt * s.speed;
        for (const f of this.fires) { const n = 0.82 + 0.18 * Math.sin(this.time * 11 + f.seed) * Math.sin(this.time * 7.3 + f.seed * 2); f.pl.intensity = f.base * n; f.a.scale.y = 0.9 + 0.25 * n; f.b.scale.y = 0.8 + 0.4 * n; }
        for (const w of this.wanderers) {
            if (w.wait > 0) { w.wait -= dt; if (w.wait <= 0) { const a = Math.random() * TAU, d = Math.random() * 0.45; w.tx = w.hx + Math.cos(a) * d; w.tz = w.hz + Math.sin(a) * d; } continue; }
            const dx = w.tx - w.g.position.x, dz = w.tz - w.g.position.z, d = Math.hypot(dx, dz);
            if (d < 0.02) { w.wait = 1.5 + Math.random() * 5; continue; }
            const st = Math.min(d, dt * 0.28); w.g.position.x += dx / d * st; w.g.position.z += dz / d * st; w.g.rotation.y = Math.atan2(dx, dz);
        }
        this.updateParticles(dt); this.updateArrows(dt);
        this.shadowClock += dt;
        if (this.shadowDirty || this.tweens.length || this.bv || this.shadowClock > 0.1) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; this.shadowClock = 0; }
        if (this.shake > 0.002) { this.shake *= Math.pow(0.02, dt); this.camDirty = true; }
        if (this.bars.size) this.camDirty = true;
        if (this.camDirty) { this.placeCamera(); this.placeTags(); this.placeBars(); this.camDirty = false; }
    }

    // ── particles ──
    makeParticles() {
        const N = 700; this.pN = N; this.pNext = 0;
        this.pPos = new Float32Array(N * 3).fill(-999); this.pCol = new Float32Array(N * 3); this.pVel = new Float32Array(N * 3); this.pLife = new Float32Array(N); this.pMax = new Float32Array(N); this.pBase = new Float32Array(N * 3);
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
        const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'); const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
        this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.34, map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
        this.points.frustumCulled = false; this.scene.add(this.points);
    }
    puff(x, y, z, n = 12, color = 0xffffff, speed = 1.2, life = 0.7) {
        const c = new THREE.Color(color);
        for (let i = 0; i < n; i++) {
            const k = this.pNext = (this.pNext + 1) % this.pN, a = Math.random() * TAU, u = Math.random();
            this.pPos.set([x, y, z], k * 3); this.pVel.set([Math.cos(a) * speed * u, 0.6 + Math.random() * speed, Math.sin(a) * speed * u], k * 3);
            this.pBase.set([c.r, c.g, c.b], k * 3); this.pLife[k] = this.pMax[k] = life * (0.6 + Math.random() * 0.8);
        }
    }
    updateParticles(dt) {
        let any = false;
        for (let k = 0; k < this.pN; k++) {
            if (this.pLife[k] <= 0) continue; any = true;
            this.pLife[k] -= dt; const o = k * 3, f = Math.max(0, this.pLife[k] / this.pMax[k]);
            this.pVel[o + 1] -= dt * 1.6;
            this.pPos[o] += this.pVel[o] * dt; this.pPos[o + 1] += this.pVel[o + 1] * dt; this.pPos[o + 2] += this.pVel[o + 2] * dt;
            this.pCol[o] = this.pBase[o] * f; this.pCol[o + 1] = this.pBase[o + 1] * f; this.pCol[o + 2] = this.pBase[o + 2] * f;
            if (this.pLife[k] <= 0) this.pPos[o + 1] = -999;
        }
        if (any || this.pWas) { this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.color.needsUpdate = true; }
        this.pWas = any;
    }

    // ── camera ──
    resize() {
        const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
        this.w = w; this.h = h;
        this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.quality)); this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h; this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(13.5)) * Math.max(1, 1.5 / (w / h))));
        const k = w / h < 0.75 ? 0.64 : w / h < 1.1 ? 0.8 : 1;      // a tall screen starts closer in, so the keep is not tiny
        if (k !== this.zoomK) { this.cam.dist *= k / (this.zoomK || 1); this.zoomK = k; }
        this.applyInset(); this.camDirty = true;
    }
    /** Part of the screen is covered by a panel: slide the picture so the keep stays in the part that is free. */
    setInset(right = 0, bottom = 0, ms = 320) {
        const a = { ...this.inset }, b = { x: right / 2, y: bottom / 2 }; if (a.x === b.x && a.y === b.y) return;
        this.tween(ms, (t) => { const e = ease.inOut(t); this.inset.x = lerp(a.x, b.x, e); this.inset.y = lerp(a.y, b.y, e); this.applyInset(); this.camDirty = true; });
    }
    applyInset() {
        const i = this.inset; if (Math.abs(i.x) < 0.5 && Math.abs(i.y) < 0.5) this.camera.clearViewOffset(); else this.camera.setViewOffset(this.w, this.h, i.x, i.y, this.w, this.h);
        this.camera.updateProjectionMatrix();
    }
    placeCamera() {
        const c = this.cam, cp = Math.cos(c.pitch);
        this.camera.position.set(c.x + c.dist * Math.sin(c.yaw) * cp, c.dist * Math.sin(c.pitch), c.z + c.dist * Math.cos(c.yaw) * cp);
        if (this.shake > 0.002) { this.camera.position.x += (Math.random() - 0.5) * this.shake; this.camera.position.y += (Math.random() - 0.5) * this.shake; }
        this.camera.lookAt(c.x, 0, c.z); this.camera.updateMatrixWorld();
    }
    flyTo({ x = this.cam.x, z = this.cam.z, dist, yaw = this.cam.yaw }, ms = 900) {
        const a = { ...this.cam }, d = dist === undefined ? a.dist : dist * (this.zoomK || 1);
        this.tween(ms, (t) => { const e = ease.inOut(t); Object.assign(this.cam, { x: lerp(a.x, x, e), z: lerp(a.z, z, e), dist: lerp(a.dist, d, e), yaw: lerp(a.yaw, yaw, e) }); this.camDirty = true; });
    }
    home(ms = 900) { this.flyTo({ x: 0.6, z: 1.6, dist: 38.5, yaw: 0.214 }, ms); }
    groundAt(cx, cy) {
        const b = this.canvas.getBoundingClientRect();
        this.ray.setFromCamera(new THREE.Vector2(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1), this.camera);
        const v = new THREE.Vector3(); return this.ray.ray.intersectPlane(this.ground, v) ? v : null;
    }
    project(x, y, z) { const v = new THREE.Vector3(x, y, z).project(this.camera); return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, behind: v.z > 1 }; }

    bindInput() {
        const el = this.canvas, ptrs = new Map(); let moved = 0, pinch = 0, rot = false;
        el.addEventListener('contextmenu', (e) => e.preventDefault());
        el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; rot = e.button === 2 || e.shiftKey; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } });
        el.addEventListener('pointermove', (e) => {
            const p = ptrs.get(e.pointerId);
            if (!p) { this.pointHover(e.clientX, e.clientY); return; }
            const dx = e.clientX - p.x, dy = e.clientY - p.y; moved += Math.abs(dx) + Math.abs(dy);
            if (ptrs.size === 2) {
                p.x = e.clientX; p.y = e.clientY; const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
                if (pinch > 0) this.cam.dist = clamp(this.cam.dist * pinch / d, 13, 48); pinch = d; this.camDirty = true; return;
            }
            if (rot) this.cam.yaw += dx * 0.005;
            else {
                const g0 = this.groundAt(p.x, p.y), g1 = this.groundAt(e.clientX, e.clientY);
                if (g0 && g1) { this.cam.x = clamp(this.cam.x - (g1.x - g0.x), -11, 11); this.cam.z = clamp(this.cam.z - (g1.z - g0.z), -11, 11); this.placeCamera(); }
            }
            p.x = e.clientX; p.y = e.clientY; this.camDirty = true;
        });
        const up = (e) => { const had = ptrs.delete(e.pointerId); if (had && moved < 6 && ptrs.size === 0 && e.type === 'pointerup') this.pointPick(e.clientX, e.clientY); if (ptrs.size < 2) pinch = 0; };
        el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        el.addEventListener('pointerleave', () => { if (!ptrs.size) this.setHover(null); });
        el.addEventListener('wheel', (e) => { e.preventDefault(); this.cam.dist = clamp(this.cam.dist * Math.exp(e.deltaY * 0.0011), 13, 48); this.camDirty = true; }, { passive: false });
        addEventListener('keydown', (e) => {
            if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
            const s = 1.2, c = this.cam, f = [Math.sin(c.yaw), Math.cos(c.yaw)];
            const mv = { ArrowUp: [-f[0], -f[1]], ArrowDown: [f[0], f[1]], ArrowLeft: [-f[1], f[0]], ArrowRight: [f[1], -f[0]] }[e.key];
            if (mv) { c.x = clamp(c.x + mv[0] * s, -11, 11); c.z = clamp(c.z + mv[1] * s, -11, 11); this.camDirty = true; e.preventDefault(); }
            if (e.key === 'q' || e.key === 'Q') { this.flyTo({ yaw: c.yaw + 0.5 }, 300); }
            if (e.key === 'e' || e.key === 'E') { this.flyTo({ yaw: c.yaw - 0.5 }, 300); }
        });
    }

    // ── picking and name tags ──
    makeHover() {
        const pts = []; for (let i = 0; i <= 6; i++) { const a = (i * 60 + 30) * Math.PI / 180; pts.push(new THREE.Vector3(Math.cos(a) * 1.155, 0.06, Math.sin(a) * 1.155)); }
        this.hoverRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xf5b82e, transparent: true, opacity: 0.95, depthTest: false }));
        this.hoverRing.visible = false; this.hoverRing.renderOrder = 5; this.scene.add(this.hoverRing);
    }
    hexUnder(cx, cy) { const g = this.groundAt(cx, cy); if (!g) return null; const [q, r] = hexAt(g.x, g.z); return dist(q, r) <= R ? { q, r, x: g.x, z: g.z, site: this.layout ? this.layout.sites.get(key(q, r)) || null : null } : null; }
    pointHover(cx, cy) { const h = this.hexUnder(cx, cy); if (this.onMove) { const g = this.groundAt(cx, cy); if (g) this.onMove(g.x, g.z); } this.setHover(h); }
    setHover(h) {
        const same = (!h && !this.hover) || (h && this.hover && h.q === this.hover.q && h.r === this.hover.r);
        this.hover = h; if (same) return;
        const show = h && (this.pickAll || h.site);
        this.hoverRing.visible = !!show; if (show) { const p = px(h.q, h.r); this.hoverRing.position.set(p.x, 0, p.z); }
        if (this.onHover) this.onHover(h);
        this.buildTags();
    }
    pointPick(cx, cy) { const h = this.hexUnder(cx, cy); if (this.onMove) { const g = this.groundAt(cx, cy); if (g) this.onMove(g.x, g.z); } if (h && this.onPick) this.onPick(h); }

    setNames(on) { this.names = on; this.buildTags(); }
    /** Extra tags the game wants on a hex (build prices, troop posts). */
    setGhosts(list) { this.ghostList = list || []; this.buildTags(); }
    buildTags() {
        for (const t of this.tags.values()) t.el.remove(); this.tags.clear();
        if (!this.layout) return;
        const add = (id, q, r, title, sub, cls = '') => {
            if (this.tags.has(id)) return;
            const el = document.createElement('div'); el.className = 'tag ' + cls;
            const b = document.createElement('b'); b.textContent = title; el.appendChild(b);
            if (sub) { const i = document.createElement('i'); i.textContent = sub; el.appendChild(i); }
            this.tagLayer.appendChild(el);
            const p = px(q, r); let top = 1.2;
            for (const o of this.dyn.values()) { const d = o.g.userData.d; if (d && d.q === q && d.r === r && d.site) { top = Math.max(top, new THREE.Box3().setFromObject(o.g).max.y + 0.15); } }
            this.tags.set(id, { el, x: p.x, y: top, z: p.z, w: el.offsetWidth, h: el.offsetHeight });
        };
        const seen = new Set(), over = this.hover && !this.quietHover ? this.hover.site : null;
        const siteTag = (q, r, site, mini) => { const l = labelFor(site); if (!l || seen.has(site)) return; seen.add(site); add('site:' + site, q, r, l[0], mini ? '' : l[1], mini ? 'mini' : ''); };
        if (over) { const o = this.layout.objs.find((x) => x.site === over); if (o) siteTag(o.q, o.r, o.site, false); }
        // with names on, every building gets a short tag; the plots of part two only show when pointed at
        if (this.names) { for (const o of this.layout.objs) if (o.site && !/^plot:(court|post|market)$/.test(o.site)) siteTag(o.q, o.r, o.site, true); }
        for (const g of this.ghostList || []) add('ghost:' + g.id, g.q, g.r, g.title, g.sub, 'ghost ' + (g.cls || ''));
        this.placeTags();
    }
    placeTags() {
        if (!this.tags.size) return;
        const list = [];
        for (const t of this.tags.values()) { const s = this.project(t.x, t.y, t.z); t.sx = s.x; t.sy = s.y; t.lead = 14; list.push(t); }
        const box = (t) => ({ l: t.sx - t.w / 2 - 4, r: t.sx + t.w / 2 + 4, b: t.sy - t.lead + 3, t: t.sy - t.lead - t.h - 3 });
        for (let it = 0; it < 120; it++) { let mv = false; for (const a of list) for (const b of list) { if (a === b) continue; const A2 = box(a), B2 = box(b); if (A2.l < B2.r && A2.r > B2.l && A2.t < B2.b && A2.b > B2.t) { (A2.b <= B2.b ? a : b).lead += 4; mv = true; } } if (!mv) break; }
        for (const t of list) { t.el.style.transform = `translate(${Math.round(t.sx)}px, ${Math.round(t.sy - t.lead)}px) translate(-50%, -100%)`; t.el.style.setProperty('--lead', t.lead + 'px'); }
    }

    // ── build marks, riders, and the night attack ──
    /** Outline the hexes a build tool can use. list: [{q, r, ok}] */
    setMarks(list) {
        for (const m of this.marks) this.scene.remove(m); this.marks = [];
        for (const it of list || []) {
            const m = new THREE.Line(this.hoverRing.geometry, new THREE.LineBasicMaterial({ color: it.ok ? 0xf5b82e : 0x8a8f9c, transparent: true, opacity: it.ok ? 0.75 : 0.4, depthTest: false }));
            const p = px(it.q, it.r); m.position.set(p.x, 0.02, p.z); m.scale.setScalar(0.9); m.renderOrder = 4; this.scene.add(m); this.marks.push(m);
        }
    }
    /** A pawn travels through a list of [x, z] points, then leaves. It carries a lantern; with follow, the camera goes along. */
    ride(points, kind = 'messenger', speed = 2.4, follow = false) {
        return new Promise((res) => {
            const g = this.custom(kind), L = this.lantern; g.scale.setScalar(1.8); g.position.set(points[0][0], 0, points[0][1]); this.unitGroup.add(g);
            const glow = new THREE.Mesh(this.geo.disc, this.mats.glowLamp); glow.rotation.x = -Math.PI / 2; glow.position.y = 0.03; glow.scale.setScalar(1.6); g.add(glow);
            L.intensity = 10; L.position.set(points[0][0], 0.9, points[0][1]);
            let i = 0;
            const leg = () => {
                if (i >= points.length - 1) { const s0 = g.scale.x; this.tween(250, (t) => { g.scale.setScalar(Math.max(0.001, s0 * (1 - t))); L.intensity = 10 * (1 - t); }, () => { this.unitGroup.remove(g); L.intensity = 0; res(); }); return; }
                const a = points[i], b = points[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]); g.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
                this.tween(Math.max(60, d / speed * 1000), (t) => {
                    g.position.set(lerp(a[0], b[0], t), Math.abs(Math.sin(t * Math.PI * Math.max(1, d * 1.6))) * 0.07, lerp(a[1], b[1], t)); L.position.set(g.position.x, 0.9, g.position.z);
                    if (follow) { this.cam.x = lerp(this.cam.x, clamp(g.position.x, -11, 11), 0.06); this.cam.z = lerp(this.cam.z, clamp(g.position.z + 0.6, -11, 11), 0.06); this.camDirty = true; }
                }, () => { i++; leg(); });
            };
            leg();
        });
    }
    addBar(id, x, y, z, cls = '') { let b = this.bars.get(id); if (!b) { const el = document.createElement('div'); el.className = 'bar ' + cls; el.appendChild(document.createElement('i')); this.tagLayer.appendChild(el); b = { el, x, y, z, v: -1 }; this.bars.set(id, b); } b.x = x; b.y = y; b.z = z; return b; }
    setBar(id, frac) { const b = this.bars.get(id); if (!b) return; const v = Math.round(clamp(frac, 0, 1) * 50); if (v !== b.v) { b.v = v; b.el.firstChild.style.width = (v * 2) + '%'; b.el.classList.toggle('low', v < 18); } }
    dropBar(id) { const b = this.bars.get(id); if (b) { b.el.remove(); this.bars.delete(id); } }
    placeBars() { for (const b of this.bars.values()) { const s = this.project(b.x, b.y, b.z); b.el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)`; } }

    shootArrow(from, to, ms = 200, arc = 0.5) {
        const m = new THREE.Mesh(this.geo.arrow, this.mats.arrow); this.fxGroup.add(m);
        this.arrows.push({ m, a: new THREE.Vector3(...from), b: new THREE.Vector3(...to), t: 0, ms, arc });
    }
    updateArrows(dt) {
        const up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), q = new THREE.Vector3();
        for (let i = this.arrows.length - 1; i >= 0; i--) {
            const a = this.arrows[i]; a.t += dt * 1000; const t = Math.min(1, a.t / a.ms);
            const at = (u, out) => out.lerpVectors(a.a, a.b, u).setY(lerp(a.a.y, a.b.y, u) + Math.sin(u * Math.PI) * a.arc);
            at(t, p); at(Math.min(1, t + 0.04), q); a.m.position.copy(p); q.sub(p); if (q.lengthSq() > 1e-8) a.m.quaternion.setFromUnitVectors(up, q.normalize());
            if (t >= 1) { this.fxGroup.remove(a.m); this.arrows.splice(i, 1); }
        }
    }

    /** A figure for the night attack: larger than the townsfolk, with a glow on the ground so it reads in the dark. */
    fighter(kind, glow, scale) {
        const g = this.pawn(kind), d = new THREE.Mesh(this.geo.disc, this.mats[glow]); d.rotation.x = -Math.PI / 2; d.position.y = 0.03; d.scale.setScalar(kind === 'brute' ? 1.7 : 1); d.renderOrder = 3; g.add(d); g.scale.setScalar(scale); return g;
    }
    battleStart(b) {
        this.battleStop();
        const hidden = []; for (const [id, o] of this.dyn) if (/^(troop:|folk:|founder|messenger)/.test(id)) { o.g.visible = false; hidden.push(o.g); }
        const ringOf = (r, color, op) => { const m = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthTest: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.scale.setScalar(r); m.position.y = 0.05; m.renderOrder = 6; this.fxGroup.add(m); return m; };
        const v = this.bv = { b, hidden, foes: new Map(), troops: [], squad: ringOf(0.8, 0x4f8cff, 0.7), aim: ringOf(1.8, 0xf5b82e, 0.95), segBars: new Set() };
        v.aim.visible = false; v.squad.visible = b.troops.length > 0; v.squad.position.set(b.squad.x, 0.05, b.squad.z);
        for (const tr of b.troops) { const g = this.fighter(b.cfg.armored ? 'steel' : 'troop', 'glowTroop', 1.35); g.position.set(tr.x, 0, tr.z); this.unitGroup.add(g); v.troops.push(g); }
    }
    battleAim(x, z, on, r = 1.8) { if (!this.bv) return; this.bv.aim.visible = on; this.bv.aim.scale.setScalar(r); this.bv.aim.position.set(x, 0.06, z); }
    battleSync(dt) {
        const v = this.bv; if (!v) return; const b = v.b, T = this.time;
        for (const e of b.enemies) {
            let g = v.foes.get(e.id);
            if (!g) { g = this.fighter(e.kind === 'brute' ? 'brute' : 'feed', 'glowFeed', 1.45); this.unitGroup.add(g); v.foes.set(e.id, g); const s = g.scale.x; g.scale.setScalar(0.001); this.tween(300, (t) => g.scale.setScalar(Math.max(0.001, s * ease.back(t)))); }
            g.position.x = e.x; g.position.z = e.z; g.rotation.y = e.face || 0;
            const busy = e.phase === 'siege' || e.phase === 'keep' || e.foe;
            g.userData.inner.position.y = busy ? 0 : Math.abs(Math.sin(T * 9 + e.id)) * 0.05;
            g.userData.inner.rotation.x = busy ? Math.max(0, Math.sin(T * 10 + e.id)) * 0.35 : 0;
            if (e.kind === 'brute') { if (e.hp < e.max) { this.addBar('foe' + e.id, e.x, 1.05, e.z, 'foe'); this.setBar('foe' + e.id, e.hp / e.max); } }
        }
        b.troops.forEach((tr, i) => { const g = v.troops[i]; g.position.x = tr.x; g.position.z = tr.z; g.rotation.y = tr.face || 0; g.rotation.z = tr.down ? Math.PI / 2 : 0; g.position.y = tr.down ? 0.12 : 0; g.userData.inner.rotation.x = tr.fighting ? Math.max(0, Math.sin(T * 11 + i)) * 0.4 : 0; });
        v.squad.position.x = lerp(v.squad.position.x, b.squad.x, Math.min(1, dt * 10)); v.squad.position.z = lerp(v.squad.position.z, b.squad.z, Math.min(1, dt * 10));
        v.squad.material.opacity = 0.45 + 0.25 * Math.sin(T * 4); if (v.aim.visible) v.aim.material.opacity = 0.7 + 0.3 * Math.sin(T * 9);
        for (const sg of b.segs) { if (!sg.max) continue; const id = 'seg' + sg.i; if (sg.hp > 0 && sg.hp < sg.max) { this.addBar(id, sg.x, 1.25, sg.z); this.setBar(id, sg.hp / sg.max); } else this.dropBar(id); }
        const out = [];
        for (const ev of b.events) {
            if (ev.type === 'arrow') this.shootArrow(ev.from, [ev.to[0], 0.3, ev.to[1]], 170, 0.35);
            else if (ev.type === 'volley') { for (let i = 0; i < 14; i++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 1.6; this.after(i * 22, () => this.shootArrow([ev.x - 5 + Math.random(), 9, ev.z + 4 + Math.random()], [ev.x + Math.cos(a) * r, 0.1, ev.z + Math.sin(a) * r], 430, 0.2)); } }
            else if (ev.type === 'volleyHit') { this.puff(ev.x, 0.2, ev.z, 26, 0xe8d9b0, 2.2, 0.5); }
            else if (ev.type === 'die') { const g = v.foes.get(ev.id); if (g) { v.foes.delete(ev.id); const s = g.scale.x; this.tween(220, (t) => g.scale.setScalar(Math.max(0.001, s * (1 - t))), () => this.unitGroup.remove(g)); } this.dropBar('foe' + ev.id); this.puff(ev.x, 0.3, ev.z, ev.kind === 'brute' ? 26 : 12, 0xb45cff, 1.4, 0.6); }
            else if (ev.type === 'spawn') this.puff(ev.x, 0.4, ev.z, 8, 0x8a3fd0, 0.8, 0.8);
            else if (ev.type === 'wallHit') this.puff(ev.x, 0.5, ev.z, 3, 0xcdb894, 0.9, 0.4);
            else if (ev.type === 'wallDown') { this.puff(ev.x, 0.5, ev.z, 46, 0xd9c8a8, 2.4, 0.9); this.shake = 0.5; }
            else if (ev.type === 'keepHit') { this.puff(ev.x, 0.7, ev.z, 5, 0xff6a4a, 1.1, 0.4); this.shake = Math.max(this.shake, 0.12); }
            else if (ev.type === 'repair') { for (const sg of b.segs) if (sg.hp > 0) this.puff(sg.x, 0.8, sg.z, 5, 0x6fd08c, 0.9, 0.8); this.puff(0, 1.5, 0, 16, 0x6fd08c, 1.4, 0.8); }
            else if (ev.type === 'rally') { for (const tr of b.troops) this.puff(tr.x, 0.5, tr.z, 8, 0xf5b82e, 1.2, 0.7); }
            else if (ev.type === 'down') this.puff(ev.x, 0.3, ev.z, 8, 0x4f8cff, 1, 0.5);
            out.push(ev);
        }
        b.events.length = 0;
        return out;
    }
    battleStop() {
        const v = this.bv; if (!v) return; this.bv = null;
        for (const g of v.foes.values()) this.unitGroup.remove(g); for (const g of v.troops) this.unitGroup.remove(g);
        this.fxGroup.remove(v.squad); this.fxGroup.remove(v.aim);
        for (const id of [...this.bars.keys()]) this.dropBar(id);
        for (const g of v.hidden) g.visible = true;
        for (const [id, o] of this.dyn) if (/^(troop:|folk:|founder|messenger)/.test(id)) o.g.visible = true;
    }

    /** Lower the drawing cost on a slow device. 0 is full quality. */
    setQuality(level) {
        this.level = level; this.quality = [2, 1.25, 1][level] ?? 1;
        const n = [4096, 2048, 1024][level] ?? 1024, sh = this.sun.shadow;
        if (sh.mapSize.x !== n) { sh.mapSize.set(n, n); if (sh.map) { sh.map.dispose(); sh.map = null; } this.shadowDirty = true; }
        document.body.classList.toggle('lowfx', level >= 2); this.resize();
    }
    render() { this.renderer.render(this.scene, this.camera); }
}
