// Loads the packed art (assets/models.json + models-geometry.json + atlas.png) and hands out models.
import * as THREE from './three.js';

let pack = null, bin = null;
const geos = new Map();          // "model#node" -> BufferGeometry
export let material = null;      // the one material every art-pack model shares
export const uniforms = {
    uLight: { value: 2.9 },                               // how far the claimed land reaches, in hex widths
    uFall: { value: 3.2 },                                // how wide the fade into the dark is
    uDark: { value: new THREE.Color(0.13, 0.17, 0.29) },  // colour multiplier of unclaimed land
};

// The approved look: grass pulled from yellow-green toward a deeper green.
const GRASS = { hue: 34, desat: 0.25, dark: 0.16 };
function regrade(img) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) {
        const r = a[i] / 255, gr = a[i + 1] / 255, b = a[i + 2] / 255, mx = Math.max(r, gr, b), mn = Math.min(r, gr, b), l = (mx + mn) / 2, dd = mx - mn;
        if (dd < 0.02) continue;
        let s = dd / (1 - Math.abs(2 * l - 1)), h = (mx === r ? ((gr - b) / dd) % 6 : mx === gr ? (b - r) / dd + 2 : (r - gr) / dd + 4) * 60; if (h < 0) h += 360;
        const w = Math.max(0, Math.min(1, (h - 46) / 8)) * Math.max(0, Math.min(1, (112 - h) / 10));
        if (w <= 0) continue;
        h += GRASS.hue * w; s *= 1 - GRASS.desat * w; const l2 = l * (1 - GRASS.dark * w);
        const C = (1 - Math.abs(2 * l2 - 1)) * s, X = C * (1 - Math.abs((h / 60) % 2 - 1)), m = l2 - C / 2, k = Math.floor(h / 60) % 6;
        const [rr, gg, bb] = k === 0 ? [C, X, 0] : k === 1 ? [X, C, 0] : k === 2 ? [0, C, X] : k === 3 ? [0, X, C] : k === 4 ? [X, 0, C] : [C, 0, X];
        a[i] = (rr + m) * 255; a[i + 1] = (gg + m) * 255; a[i + 2] = (bb + m) * 255;
    }
    g.putImageData(d, 0, 0);
    return c;
}

/**
 * The shared material. Its shader darkens land the keep has not claimed and tints the Feed's land.
 * Merged terrain carries two extra attributes per vertex: aHex (distance of its hex from the keep,
 * a brightness floor, and a flag) and aInvTint (1 - tint). Models without them fade by position.
 */
function makeMaterial(tex) {
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0 });
    m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, uniforms);
        sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec3 aHex;\nattribute vec3 aInvTint;\nattribute vec3 aGlow;\nvarying vec3 vKeepTint;\nvarying vec3 vKeepGlow;\nuniform float uLight;\nuniform float uFall;\nuniform vec3 uDark;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                vec4 keepWp = modelMatrix * vec4(transformed, 1.0);
                float keepD = aHex.z > 0.5 ? aHex.x : length(keepWp.xz) * 0.5;
                float keepF = clamp((uLight + uFall - keepD) / uFall, 0.0, 1.0);
                keepF = max(pow(keepF, 1.3), aHex.y);
                vKeepTint = mix(uDark, vec3(1.0), keepF) * (vec3(1.0) - aInvTint);
                vKeepGlow = aGlow;`);
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vKeepTint;\nvarying vec3 vKeepGlow;')
            .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vKeepTint;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vKeepGlow * diffuseColor.rgb;');
    };
    return m;
}

/** The geometry file holds one binary buffer as base64 text, in chunks. Put it back together. */
function unpack(file) {
    const out = new Uint8Array(file.bytes); let at = 0;
    for (const chunk of file.chunks) { const s = atob(chunk); for (let i = 0; i < s.length; i++) out[at++] = s.charCodeAt(i); }
    if (at !== file.bytes) throw new Error('models-geometry.json is cut short');
    return out.buffer;
}

export async function loadAssets(base = './assets/') {
    const [j, b, img] = await Promise.all([
        fetch(base + 'models.json').then((r) => { if (!r.ok) throw new Error('models.json ' + r.status); return r.json(); }),
        fetch(base + 'models-geometry.json').then((r) => { if (!r.ok) throw new Error('models-geometry.json ' + r.status); return r.json(); }).then(unpack),
        new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('atlas.png')); i.src = base + 'atlas.png'; }),
    ]);
    pack = j; bin = b;
    const tex = new THREE.CanvasTexture(regrade(img));
    tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4;
    material = makeMaterial(tex);
    return pack;
}

function geometry(name, ni) {
    const id = name + '#' + ni;
    if (geos.has(id)) return geos.get(id);
    const [v0, vn, i0, inn] = pack.models[name].nodes[ni].m;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, pack.pos + v0 * 12, vn * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, pack.nrm + v0 * 4, vn * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(bin, pack.uv + v0 * 4, vn * 2), 2, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, pack.idx + i0 * 2, inn), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    geos.set(id, g);
    return g;
}

export const has = (name) => !!(pack && pack.models[name]);

/** A fresh copy of a model as a THREE.Group. Child parts keep their names (doors, mill fan). */
export function make(name) {
    const def = pack.models[name];
    if (!def) throw new Error('no model ' + name);
    const build = (ni) => {
        const n = def.nodes[ni];
        const o = n.m ? new THREE.Mesh(geometry(name, ni), material) : new THREE.Group();
        o.name = n.n;
        if (n.t) o.position.fromArray(n.t);
        if (n.r) o.quaternion.fromArray(n.r);
        if (n.s) o.scale.fromArray(n.s);
        if (n.m) { o.castShadow = true; o.receiveShadow = true; }
        for (const c of n.c || []) o.add(build(c));
        return o;
    };
    const g = new THREE.Group(); g.name = name;
    for (const r of def.roots) g.add(build(r));
    return g;
}

/**
 * Bakes many placed models into one mesh so the whole landscape is a single draw.
 * items: [{ name, matrix: THREE.Matrix4, hex: [dist, floor], tint: [r,g,b], glow: (x,z)=>[r,g,b] }]
 */
export function mergeStatic(items) {
    let vTotal = 0, iTotal = 0;
    const parts = [];
    const walk = (name, ni, parent, item) => {
        const n = pack.models[name].nodes[ni];
        const local = new THREE.Matrix4().compose(
            n.t ? new THREE.Vector3().fromArray(n.t) : new THREE.Vector3(),
            n.r ? new THREE.Quaternion().fromArray(n.r) : new THREE.Quaternion(),
            n.s ? new THREE.Vector3().fromArray(n.s) : new THREE.Vector3(1, 1, 1));
        const world = parent.clone().multiply(local);
        if (n.m) { parts.push({ m: n.m, world, item }); vTotal += n.m[1]; iTotal += n.m[3]; }
        for (const c of n.c || []) walk(name, c, world, item);
    };
    for (const it of items) for (const r of pack.models[it.name].roots) walk(it.name, r, it.matrix, it);
    const pos = new Float32Array(vTotal * 3), nrm = new Float32Array(vTotal * 3), uv = new Float32Array(vTotal * 2);
    const hex = new Float32Array(vTotal * 3), inv = new Float32Array(vTotal * 3), glow = new Float32Array(vTotal * 3);
    const idx = new Uint32Array(iTotal);
    const v = new THREE.Vector3(), nm = new THREE.Matrix3();
    let vo = 0, io = 0;
    for (const { m: [v0, vn, i0, inn], world, item } of parts) {
        const sp = new Float32Array(bin, pack.pos + v0 * 12, vn * 3), sn = new Int8Array(bin, pack.nrm + v0 * 4, vn * 4), su = new Uint16Array(bin, pack.uv + v0 * 4, vn * 2), si = new Uint16Array(bin, pack.idx + i0 * 2, inn);
        nm.getNormalMatrix(world);
        for (let k = 0; k < vn; k++) {
            v.set(sp[k * 3], sp[k * 3 + 1], sp[k * 3 + 2]).applyMatrix4(world);
            const o = (vo + k) * 3; pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z;
            const gl = item.glow ? item.glow(v.x, v.z) : null;
            v.set(sn[k * 4] / 127, sn[k * 4 + 1] / 127, sn[k * 4 + 2] / 127).applyMatrix3(nm).normalize();
            nrm[o] = v.x; nrm[o + 1] = v.y; nrm[o + 2] = v.z;
            uv[(vo + k) * 2] = su[k * 2] / 65535; uv[(vo + k) * 2 + 1] = su[k * 2 + 1] / 65535;
            hex[o] = item.hex[0]; hex[o + 1] = item.hex[1]; hex[o + 2] = 1;
            inv[o] = 1 - item.tint[0]; inv[o + 1] = 1 - item.tint[1]; inv[o + 2] = 1 - item.tint[2];
            if (gl) { glow[o] = gl[0]; glow[o + 1] = gl[1]; glow[o + 2] = gl[2]; }
        }
        for (let k = 0; k < inn; k++) idx[io + k] = si[k] + vo;
        vo += vn; io += inn;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aHex', new THREE.BufferAttribute(hex, 3));
    g.setAttribute('aInvTint', new THREE.BufferAttribute(inv, 3));
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'landscape';
    return mesh;
}
