/** 原生 DOM / Canvas 游戏模块；玩法与关卡沿用本地已有源码，来源见 ../../../NOTICE.md。 */
import view from './view.js'
import styles from './style.css?inline'
import THREE from '../three-r128.js'

/** @param {import('../runtime').GameModule extends { default: infer F } ? Parameters<F>[0] : never} env */
export default function mountGame(env) {
const { document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval, ResizeObserver, FileReader, URL, performance, getComputedStyle, getGameRect, getGamePoint, confirm, alert } = env
env.installStyles(styles)
env.render(view, []);
(function boot() {
  'use strict';

  const $ = id => document.getElementById(id),
    app = $('foxApp'),
    stage = $('stage'),
    screen = $('screen');
  const T = THREE;
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas: screen,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
  } catch (e) {
    $('errorFox').hidden = false;
    return;
  }
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(53, 1, .08, 165),
    V = T.Vector3,
    pi = Math.PI,
    TAU = pi * 2,
    clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function resize() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    renderer.setPixelRatio(Math.min(1.7, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w < h ? 64 : 53;
    camera.updateProjectionMatrix();
  }
  resize();
  new ResizeObserver(resize).observe(stage);
  const hemi = new T.HemisphereLight(0xfffaff, 0xcab4db, .97),
    sun = new T.DirectionalLight(0xfff3cd, .81);
  sun.position.set(-7, 13, 6);
  scene.add(hemi, sun);
  const sky = new T.Mesh(new T.SphereGeometry(120, 24, 16), new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: {
      high: {
        value: new T.Color()
      },
      low: {
        value: new T.Color()
      }
    },
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 v;uniform vec3 high,low;void main(){float a=smoothstep(-.36,.52,normalize(v).y);gl_FragColor=vec4(mix(low,high,a),1.);}'
  }));
  scene.add(sky);
  const boxG = new T.BoxGeometry(1, 1, 1),
    ballG = new T.SphereGeometry(1, 12, 9),
    rockG = new T.DodecahedronGeometry(1, 0),
    pointG = new T.ConeGeometry(1, 1, 7),
    tubeG = new T.CylinderGeometry(1, 1, 1, 16),
    crystalG = new T.OctahedronGeometry(1),
    ringG = new T.TorusGeometry(1, .082, 8, 40),
    coinG = new T.CylinderGeometry(1, 1, 1, 20),
    discG = new T.CircleGeometry(1, 24),
    materials = new Map();
  function group(parent, x = 0, y = 0, z = 0) {
    const g = new T.Group();
    parent.add(g);
    g.position.set(x, y, z);
    return g;
  }
  function mat(c) {
    if (c.isMaterial) return c;
    if (!materials.has(c)) materials.set(c, new T.MeshLambertMaterial({
      color: c
    }));
    return materials.get(c);
  }
  function shape(g, geo, c, x, y, z, a = 1, b = a, d = a) {
    const o = new T.Mesh(geo, mat(c));
    o.position.set(x, y, z);
    o.scale.set(a, b, d);
    g.add(o);
    return o;
  }
  const box = (g, c, ...v) => shape(g, boxG, c, ...v),
    ball = (g, c, ...v) => shape(g, ballG, c, ...v),
    rock = (g, c, ...v) => shape(g, rockG, c, ...v),
    cone = (g, c, ...v) => shape(g, pointG, c, ...v),
    cyl = (g, c, ...v) => shape(g, tubeG, c, ...v);
  const shadowMat = new T.MeshBasicMaterial({
    color: 0x163457,
    transparent: true,
    opacity: .23,
    depthWrite: false
  });
  function shadow(g, x, z, s, y = .018) {
    const o = shape(g, discG, shadowMat, x, y, z, s, s * .78, 1);
    o.rotation.x = -pi / 2;
    return o;
  }
  const baked = new T.MeshLambertMaterial({
    vertexColors: true
  });
  function batch(g) {
    const pos = [],
      nor = [],
      col = [];
    g.updateWorldMatrix(true, true);
    const inv = g.matrixWorld.clone().invert(),
      a = new V(),
      n = new V();
    g.traverse(o => {
      if (!o.isMesh || o.material.transparent) return;
      const m = inv.clone().multiply(o.matrixWorld),
        nm = new T.Matrix3().getNormalMatrix(m),
        p = o.geometry.attributes.position,
        q = o.geometry.attributes.normal,
        ix = o.geometry.index,
        c = o.material.color;
      for (let i = 0; i < (ix ? ix.count : p.count); i++) {
        let j = ix ? ix.getX(i) : i;
        a.fromBufferAttribute(p, j).applyMatrix4(m);
        n.fromBufferAttribute(q, j).applyNormalMatrix(nm);
        pos.push(a.x, a.y, a.z);
        nor.push(n.x, n.y, n.z);
        col.push(c.r, c.g, c.b);
      }
    });
    g.clear();
    const geo = new T.BufferGeometry();
    for (const [key, data] of [['position', pos], ['normal', nor], ['color', col]]) geo.setAttribute(key, new T.Float32BufferAttribute(data, 3));
    geo.userData.merged = true;
    g.add(new T.Mesh(geo, baked));
  }
  let seed = 9;
  function rnd() {
    seed = 1664525 * seed + 1013904223 >>> 0;
    return seed / 4294967296;
  }
  const fox = group(scene),
    body = group(fox),
    orange = 0xf27328,
    cream = 0xffefd2,
    dark = 0x342743,
    teal = 0x078e9c;
  ball(body, orange, 0, .65, 0, .39, .5, .34);
  ball(body, cream, 0, .62, .246, .27, .33, .13);
  ball(body, orange, 0, 1.25, 0, .59, .5, .49);
  ball(body, cream, 0, 1.1, .31, .47, .26, .23);
  ball(body, dark, 0, 1.18, .541, .093, .065, .065);
  const feet = [],
    arms = [];
  for (const s of [-1, 1]) {
    const ear = group(body, s * .36, 1.65, 0);
    ear.rotation.z = -s * .27;
    cone(ear, orange, 0, .05, 0, .23, .56, .2);
    cone(ear, 0x73374a, 0, .052, .092, .14, .385, .105);
    ball(body, dark, s * .22, 1.31, .451, .057, .09, .043);
    ball(body, 0xffffff, s * .22 - .014, 1.343, .487, .021);
    ball(body, 0xff976f, s * .37, 1.17, .388, .078, .036, .039);
    const leg = group(fox, s * .195, .45, 0);
    feet.push(leg);
    ball(leg, dark, 0, -.25, .035, .148, .192, .21);
    ball(leg, orange, 0, -.09, 0, .142, .15, .143);
    let arm = group(body, s * .37, .87, 0);
    arms.push(arm);
    ball(arm, orange, s * .056, -.15, 0, .132, .25, .139);
    ball(arm, dark, s * .069, -.31, .042, .12, .127, .123);
  }
  cyl(body, teal, 0, .929, 0, .429, .155, .378);
  const tail = group(body, 0, .45, -.2);
  ball(tail, orange, 0, .18, -.38, .235, .25, .46).rotation.x = .41;
  ball(tail, cream, 0, .35, -.72, .173, .2, .255).rotation.x = .41;
  box(body, 0x154c63, 0, .754, -.324, .54, .52, .23);
  box(body, 0x26c7ba, 0, .821, -.46, .54, .241, .1);
  box(body, 0xffce56, 0, .746, -.523, .106, .117, .04);
  const scarf = box(body, 0x17b9ae, -.304, .91, -.46, .174, .065, .68);
  scarf.rotation.y = .36;
  const drop = shadow(scene, 0, 0, .48),
    world = group(scene),
    fx = group(scene),
    sparkMat = new T.MeshBasicMaterial({
      color: 0x70ffef
    }),
    goldMat = new T.MeshBasicMaterial({
      color: 0xffdc54
    }),
    lightMat = new T.MeshBasicMaterial({
      color: 0xfff4c1
    });
  const handcrafted = [{
    name: '薄荷风谷',
    sky: 0x49b9f4,
    fog: 0xfff5d6,
    turf: 0x8ed959,
    edge: 0x4ca96c,
    cliff: 0xb87e60,
    base: 0x875e60,
    tree: 0x22b78b,
    tip: 0x75d65b,
    far: 0x7bc6c3,
    tiles: [[0, 2, 0, 7.5, 7.5], [0, -6.6, .4, 5.4, 4.4, '$'], [4.9, -11.2, .85, 4.6, 4.2, 'g'], [.2, -15.9, 1.15, 5.2, 4, 's'], [6.4, -19.8, 1.5, 4.6, 4.2, 'eg'], [1.4, -24.2, 1.8, 4.4, 4, '$'], [-5.2, -27.2, 2.05, 4.2, 4, 'k'], [-7, -33.6, 2.35, 4.6, 4.4, 'eg'], [-1.2, -38.6, 2.6, 4.8, 4.4, '$'], [2.6, -42.6, 2.85, 3.6, 3.4, 'v', 1.5], [-.4, -47.6, 3.1, 7, 6, 'f']]
  }, {
    name: '蜜糖峡湾',
    sky: 0xf58e74,
    fog: 0xffedba,
    turf: 0xffc65b,
    edge: 0xf88a44,
    cliff: 0xc66551,
    base: 0x88495a,
    tree: 0xe46047,
    tip: 0xffaa39,
    far: 0xd68b77,
    tiles: [[0, 2, 0, 6.8, 7], [-3.8, -5.2, .6, 4.6, 4.4, 'e'], [-8.6, -9.2, 1.2, 4.2, 4, 'g'], [-8.6, -15.8, 1.35, 4, 4, 'mg', 1.8], [-3.4, -20.6, 1.85, 5.6, 5, 'cs'], [3, -20.6, 2.25, 4.2, 4, 'eg'], [6.6, -26.8, 2.5, 4.2, 4.2, 'be'], [3.4, -32.8, 5.6, 5.4, 4.8, 's'], [-3, -34.8, 6, 4.2, 4.2, 'k'], [-6.8, -41.2, 6.3, 6.8, 6.4, 'f']]
  }, {
    name: '星海灯塔',
    stars: true,
    sky: 0x4e4caa,
    fog: 0xe5befa,
    turf: 0x6edfd8,
    edge: 0x3e9fc7,
    cliff: 0x6f66b7,
    base: 0x423c7a,
    tree: 0x8678e5,
    tip: 0xff96cc,
    far: 0x9386d7,
    tiles: [[0, 2, 0, 6.4, 6.8], [3, -5.2, .55, 4.2, 4.2, 'm', 1.8], [8.8, -9.2, 1.15, 4.2, 4.2, 'eg'], [10.8, -15.8, 1.55, 5.4, 5, 's'], [5.2, -19.8, 2, 4, 3.8, 'm', 1.7], [-.8, -23.8, 2.3, 6, 5.8, 'c'], [-7.6, -21.8, 2.7, 4.2, 4.2, 'g'], [-11.6, -27.2, 3, 4.2, 4.2, 'k'], [-9.8, -34.2, 6.2, 5.6, 5.2, 's'], [-3, -35.2, 6.6, 4, 4, 'nv', 1.5], [2.8, -39.2, 7, 4.4, 4.4, 'eg'], [5, -45.8, 7.4, 4, 4.2, 'm', 1.7], [-1, -51.2, 7.9, 7, 6, 'f']]
  }];
  const cache = new Map();
  function mulberry(a) {
    return function () {
      a |= 0;
      a = a + 0x6D2B79F5 | 0;
      let t2 = Math.imul(a ^ a >>> 15, 1 | a);
      t2 = t2 + Math.imul(t2 ^ t2 >>> 7, 61 | t2) ^ t2;
      return ((t2 ^ t2 >>> 14) >>> 0) / 4294967296;
    };
  }
  function genChapter(n) {
    const r = mulberry((0x9e3779b1 ^ n * 2654435761) >>> 0),
      d = Math.min(1, (n - 2) / 18),
      hue = n * 53 % 360 / 360,
      C = (hh, s, l) => new T.Color().setHSL((hh % 1 + 1) % 1, s, l).getHex();
    const c = {
      name: '云海 ' + String(n - 2).padStart(2, '0'),
      stars: n % 3 === 0,
      sky: C(hue, .5, .55),
      fog: C(hue, .62, .9),
      turf: C(hue + .05, .55, .52),
      edge: C(hue + .02, .5, .4),
      cliff: C(hue + .1, .3, .44),
      base: C(hue + .12, .28, .28),
      tree: C(hue + .32, .5, .42),
      tip: C(hue + .36, .6, .62),
      far: C(hue + .16, .3, .58),
      tiles: []
    };
    const tiles = c.tiles,
      side = new Set();
    let cur = {
      x: 0,
      z: 2,
      y: 0,
      w: Math.max(5.2, 7 - d * 1.4),
      d: Math.max(5.2, 7 - d * 1.4)
    };
    tiles.push([0, 2, 0, cur.w, cur.d, '']);
    const W = () => Math.max(2.8, 5 - d * 1.6 - r() * .7),
      D = () => Math.max(2.8, 5 - d * 1.6 - r() * .7),
      GAP = (k = 1) => 2.1 + r() * (1.7 + d * 2.1) * k;
    const MAXG = dy => clamp(5.0 - dy * 1.15, 1.6, 5.4);
    function deco(w) {
      let t = '';
      if (r() < .2 + d * .2) t += r() < .5 ? 'm' : 'n';
      if (r() < .12 + d * .18) t += 'v';
      if (t) t += r() < .32 ? 'k' : '';else if (r() < .18 + d * .3) t = 'k';
      if (r() < .13) t += r() < .5 ? 'w' : 'W';
      if (w >= 4.2 && r() < .1 + d * .14) t += 'h';
      if (w >= 4.6 && r() < .1 + d * .1) t += 'z';
      if (!t.includes('w') && !t.includes('W') && r() < .09) t += 'i';
      if (r() < .1 + d * .08) t += 'b';
      if (r() < .3 + d * .4) t += 'e';
      if (w >= 4.6 && !/[mnvwWihzb]/.test(t) && r() < .3 + d * .2) t += 's';
      return t;
    }
    function step(dx, dy, gap, w, dd, tag, amp, isSide, big) {
      dy = clamp(dy, -3, 1.05);
      if (!big) {
        const gm = MAXG(dy);
        if (gap > gm) gap = gm;
        const room = Math.max(0, gm - gap),
          lx = 1.1 + room * .6;
        dx = clamp(dx, -lx, lx);
      }
      const nx = clamp(cur.x + dx, -16, 16),
        nz = cur.z - (cur.d / 2 + gap + dd / 2),
        ny = clamp(cur.y + dy, 0, 12);
      tiles.push([nx, nz, ny, w, dd, tag || '', amp || 0]);
      if (isSide) side.add(tiles.length - 1);
      cur = {
        x: nx,
        z: nz,
        y: ny,
        w,
        d: dd
      };
    }
    function fork() {
      const lanes = d > .4 && r() < .5 ? 3 : 2,
        s = lanes === 3 ? 2.1 : 2.35,
        lw = Math.max(2.6, 3.4 - d * .5),
        ends = [],
        bx = cur.x,
        bz = cur.z,
        by = cur.y,
        bd = cur.d;
      for (let k = 0; k < lanes; k++) {
        const off = (lanes === 3 ? k - 1 : k ? 1 : -1) * s;
        let sx = clamp(bx + off * .72, -16, 16),
          sy = clamp(by + (r() * 2 - 1) * .45, 0, 12),
          sz = bz,
          sd = bd;
        for (let h = 0; h < 2; h++) {
          const ny2 = clamp(sy + (r() * 2 - 1) * .5, 0, 12);
          let gp = GAP();
          const gm = MAXG(ny2 - sy);
          if (gp > gm) gp = gm;
          const nz = sz - (sd / 2 + gp + lw / 2 + .4);
          sx = clamp(sx + (r() * 2 - 1) * .4, -16, 16);
          let t = deco(lw).replace(/[sb]/g, '');
          if (h === 1 && r() < .8) t += 'e';
          tiles.push([sx, nz, ny2, lw, lw, t, 0]);
          side.add(tiles.length - 1);
          sz = nz;
          sd = lw;
          sy = ny2;
        }
        ends.push({
          x: sx,
          z: sz,
          y: sy
        });
      }
      const my = Math.max(...ends.map(e => e.y)),
        mz = Math.min(...ends.map(e => e.z));
      cur = {
        x: bx,
        z: mz,
        y: my,
        w: lw,
        d: lw
      };
      const mw = Math.max(4.6, 6 - d);
      step((r() * 2 - 1) * 1.1, 0, 2.2 + r() * 1.1, mw, mw, deco(mw).replace(/[g]/g, ''), 0, false);
    }
    function zig(k) {
      for (let i = 0; i < k; i++) {
        const w = W();
        step((r() < .5 ? -1 : 1) * (1.3 + r() * 1.4), (r() * 2 - 1) * .7, GAP(), w, w, deco(w), 0, false);
      }
    }
    function climb(k) {
      for (let i = 0; i < k; i++) {
        const w = Math.max(3, 4.5 - d);
        step((r() < .5 ? -1 : 1) * (.8 + r() * 1.3), .8 + r() * .2, GAP(), w, w, deco(w).replace(/[b]/g, ''), 0, false);
      }
    }
    function islands(k) {
      for (let i = 0; i < k; i++) {
        const w = Math.max(2.7, 3.4 - d * .5);
        step((r() < .5 ? -1 : 1) * (1.9 + r() * 1.1), (r() * 2 - 1) * .6, GAP(1.25), w, w, deco(w), 0, false);
      }
    }
    function lift() {
      const w = 3.2;
      step((r() * 2 - 1) * 1.4, 0, GAP() * .9, w, w, 'v' + (r() < .45 ? 'e' : ''), 1.4 + r() * .6, false);
      step((r() * 2 - 1) * 1.1, 2.2 + r() * 1.0, 2.4, 4.6, 4.4, deco(4.6), 0, false, true);
    }
    function updraft() {
      const w = 3.6;
      step((r() * 2 - 1) * .8, 0, GAP() * .9, w, w, 'u', 0, false);
      step((r() * 2 - 1) * .9, 3.0 + r() * .9, 2.6, 4.6, 4.4, deco(4.6), 0, false, true);
    }
    function portalGap() {
      step(0, 0, GAP() * .9, 3.6, 3.6, 'P', 0, false);
      step((r() * 2 - 1) * 1.4, (r() * 2 - 1) * .9, 6.0 + r() * 1.2, 4.2, 4, 'P', 1, false, true);
    }
    function bridgeRun() {
      step(0, 0, GAP() * .9, 4.6, 4.4, 'p', 0, false);
      step(0, (r() * 2 - 1) * .25, 2.2, 3.6, 3.6, 'B', 0, false);
      step(0, 0, 2.0, 3.6, 3.6, 'B', 0, false);
      step((r() * 2 - 1) * 1.0, .1, 3.6, 5.0, 4.6, '', 0, false);
    }
    function railRun() {
      step((r() * 2 - 1) * .5, 0, GAP() * .9, 4.0, 3.8, '', 0, false);
      const len = 7.5 + r() * 3.5,
        nz = cur.z - (cur.d / 2 + 2.5 + len / 2);
      tiles.push([cur.x, nz, cur.y, .95, len, 'r', 0]);
      side.add(tiles.length - 1);
      cur = {
        x: cur.x,
        z: nz,
        y: cur.y,
        w: .95,
        d: len
      };
      step((r() * 2 - 1) * 1.1, .1, 2.6, 5.0, 4.6, '', 0, false);
    }
    function spur() {
      const w = 2.8,
        off = (r() < .5 ? -1 : 1) * (2.9 + r() * .7);
      const nx = clamp(cur.x + off, -16, 16),
        nz = cur.z - (cur.d / 2 + GAP() * .85 + w / 2),
        ny = clamp(cur.y + (r() * 2 - 1) * .8, 0, 12);
      tiles.push([nx, nz, ny, w, w, r() < .55 ? '$' : 'eg', 0]);
      side.add(tiles.length - 1);
    }
    const segs = Math.min(10, 3 + Math.round((n - 2) * .5));
    for (let i = 0; i < segs && tiles.length < 38; i++) {
      const q = r();
      if (q < .24) fork();else if (q < .38) zig(2 + Math.floor(r() * 2));else if (q < .5) climb(2 + Math.floor(r() * 2));else if (q < .6) islands(2 + Math.floor(r() * 2));else if (q < .68) lift();else if (q < .76) updraft();else if (q < .84) portalGap();else if (q < .92) bridgeRun();else railRun();
      if (r() < .45) spur();
      if (r() < .3 + d * .25 && tiles.length < 34) fork();
    }
    step((r() * 2 - 1) * .9, 0, 2.4, 7, 6, 'f', 0, false);
    const pool = [...side],
      picks = new Set();
    while (picks.size < 3 && pool.length) {
      const i = pool.splice(Math.floor(r() * pool.length), 1)[0];
      if (i > 0 && i < tiles.length - 1 && !tiles[i][5].includes('P') && !tiles[i][5].includes('r')) picks.add(i);
    }
    let g2 = 0;
    while (picks.size < 3 && g2++ < 60) {
      const i = 1 + Math.floor(r() * (tiles.length - 2));
      if (!tiles[i][5].includes('P') && !tiles[i][5].includes('r')) picks.add(i);
    }
    for (const i of picks) {
      const t = tiles[i];
      t[5] = t[5].replace('k', '') + 'g';
    }
    for (let i = 5; i < tiles.length - 1; i += 5) {
      const t = tiles[i];
      if (!t[5].includes('c') && !t[5].includes('P') && !t[5].includes('r')) t[5] = t[5].replace('k', '') + 'c';
    }
    return c;
  }
  function getChapter(i) {
    if (i < 3) return handcrafted[i];
    let c = cache.get(i);
    if (!c) {
      c = genChapter(i);
      cache.set(i, c);
    }
    return c;
  }
  let mode = 'intro',
    chapter = 0,
    tiles = [],
    finish = null,
    hazards = [],
    links = [],
    loot = [],
    mobs = [],
    particles = [],
    portal,
    portalRing,
    portalCore,
    portalBeam,
    beacon,
    windmills = [],
    checkpoint = 0,
    spawnY = 0,
    hp = 3,
    gems = 0,
    need = 0,
    coins = 0,
    baseCoins = 0,
    elapsed = 0,
    t = 0,
    clock = 0,
    yaw = 0,
    pitch = .63,
    camY = 0,
    camD = 10.4,
    notice = 0,
    invul = 0,
    blink = 0,
    portCd = 0,
    jumpQueue = 0,
    coyote = 0,
    double = true,
    step2 = 0,
    face = pi,
    sound = true,
    audio,
    landed = false;
  const p = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      floor: null
    },
    keys = new Set(),
    joy = {
      x: 0,
      z: 0
    },
    map = $('map'),
    ctx = map.getContext('2d');
  let touch = matchMedia('(pointer:coarse)').matches,
    drag = null,
    padId = null;
  const RK = 'windfox3d_rec_v9';
  let rec = {
    top: 0,
    times: {}
  };
  try {
    const s = JSON.parse(localStorage.getItem(RK) || '{}');
    if (s && typeof s === 'object') {
      rec.top = Math.max(0, s.top | 0);
      rec.times = s.times && typeof s.times === 'object' ? s.times : {};
    }
  } catch (e) {}
  function saveRec() {
    try {
      localStorage.setItem(RK, JSON.stringify(rec));
    } catch (e) {}
  }
  function touchRec(level, time) {
    let ch = false;
    if (level > rec.top) {
      rec.top = level;
      ch = true;
    }
    if (time != null && (!rec.times[level] || time < rec.times[level])) {
      rec.times[level] = time;
      ch = true;
    }
    if (ch) saveRec();
    record();
  }
  const fmt = v => Math.floor(v / 60) + ':' + String(Math.floor(v % 60)).padStart(2, '0');
  function record() {
    const t = rec.times[rec.top];
    $('record').textContent = rec.top > 0 ? '最远 第 ' + (rec.top + 1) + ' 关' + (t ? ' · 最佳 ' + fmt(t) : '') : '暂无通关纪录';
  }
  record();
  function renderPick() {
    const box = $('pickFox');
    box.innerHTML = '';
    if (rec.top <= 0) {
      box.hidden = $('pickTitle').hidden = true;
      return;
    }
    box.hidden = $('pickTitle').hidden = false;
    const list = [];
    if (rec.top <= 50) {
      for (let i = 0; i <= rec.top; i++) list.push(i);
    } else {
      list.push(0);
      for (let i = rec.top - 48; i <= rec.top; i++) list.push(i);
    }
    for (const i of list) {
      const b = document.createElement('button');
      b.className = 'lvl' + (i === rec.top ? ' now' : '');
      b.appendChild(document.createTextNode(String(i + 1)));
      if (i === rec.top && i > 0) {
        const s = document.createElement('small');
        s.textContent = '最新';
        b.appendChild(s);
      }
      const bt = rec.times[i];
      if (bt) {
        const em = document.createElement('em');
        em.textContent = fmt(bt);
        b.appendChild(em);
      }
      b.onclick = () => {
        unlock();
        startAt(i);
      };
      box.appendChild(b);
    }
  }
  function unlock() {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) {}
  }
  function note(f, end, d = .15, type = 'sine', delay = 0) {
    if (!audio || !sound) return;
    const o = audio.createOscillator(),
      a = audio.createGain(),
      s = audio.currentTime + delay;
    o.type = type;
    o.frequency.setValueAtTime(f, s);
    o.frequency.exponentialRampToValueAtTime(end, s + d);
    a.gain.setValueAtTime(.0001, s);
    a.gain.exponentialRampToValueAtTime(.065, s + .012);
    a.gain.exponentialRampToValueAtTime(.0001, s + d);
    o.connect(a);
    a.connect(audio.destination);
    o.start(s);
    o.stop(s + d + .02);
  }
  function chime(arr) {
    arr.forEach((f, i) => note(f, f * 1.01, .28, 'triangle', i * .095));
  }
  $('soundFox').onclick = () => {
    sound = !sound;
    $('soundFox').textContent = '音效：' + (sound ? '开' : '关');
    unlock();
    note(540, 840);
    if (mode === 'play') stage.focus({
      preventScroll: true
    });
  };
  function toast(s, d = 2.3) {
    $('msg').textContent = s;
    notice = d;
    $('msg').hidden = false;
  }
  function hud() {
    $('levelFox').textContent = String(chapter + 1).padStart(2, '0') + '  ' + getChapter(chapter).name;
    $('hp').textContent = '♥'.repeat(Math.max(0, hp)) + '♡'.repeat(Math.max(0, 3 - hp));
    $('gold').textContent = '● ' + coins;
    $('gems').textContent = '◆ ' + gems + '/' + need;
    $('timeFox').textContent = fmt(elapsed);
  }
  function tree(g, x, z, size, c) {
    const a = group(g, x, 0, z);
    a.scale.setScalar(size);
    cyl(a, 0x8e5342, 0, .49, 0, .143, 1, .143);
    rock(a, c.tree, 0, 1.24, 0, .72, .9, .71);
    rock(a, c.tip, .04, 1.81, .02, .545, .68, .53);
    rock(a, c.tree, -.46, 1.1, .07, .425, .53, .41);
  }
  function island(o, i, c) {
    const {
      w,
      d,
      node: g,
      tag
    } = o;
    const a = group(g);
    const rail = tag.includes('r');
    if (tag === 'S') {
      box(a, 0x2c3850, 0, -.16, 0, .98, .46, .98);
      box(a, 0x3d4a63, 0, .02, 0, 1.06, .1, 1.06);
      for (const [qx, qz] of [[-.24, -.24], [.24, -.24], [-.24, .24], [.24, .24]]) cone(a, 0xf4f8ff, qx, .12, qz, .15, .58, .15);
      batch(a);
      return;
    }
    if (rail) {
      box(a, 0x4c5f7a, 0, -.03, 0, .98, .17, d);
      box(a, 0xa8ecff, 0, .07, 0, .36, .05, d * .99);
      for (let k = 0; k < Math.floor(d / 2.4); k++) cyl(a, 0x36435a, 0, -.62, -d / 2 + 1.2 + k * 2.4, .08, 1.2, .08);
    } else {
      box(a, c.base, 0, -1.62, 0, w * .85, 1.15, d * .85);
      box(a, c.cliff, 0, -.98, 0, w * .965, 1.34, d * .965);
      box(a, c.edge, 0, -.31, 0, w, .4, d);
      box(a, c.turf, 0, -.1, 0, w + .02, .2, d + .02);
      for (let k = 0; k < 7; k++) {
        rock(a, k % 2 ? c.base : c.cliff, (rnd() - .5) * w * .71, -1.8, (rnd() - .5) * d * .7, .8 + rnd() * .57, .86 + rnd() * 1.05, .76 + rnd() * .59);
      }
      for (let k = 0; k < 19; k++) {
        let x = (rnd() - .5) * (w - .25),
          z = (rnd() - .5) * (d - .25);
        if (Math.abs(x) < 1.3 && Math.abs(z) < 1.3) continue;
        let r = .055 + rnd() * .15;
        box(a, k % 3 ? c.edge : 0xffefa7, x, .006, z, r, .014, r * .55).rotation.y = rnd() * pi;
      }
      if (tag.includes('k')) {
        for (let k = 0; k < 5; k++) box(a, 0x5c4433, (rnd() - .5) * w * .6, .012, (rnd() - .5) * d * .6, .1 + rnd() * .3, .02, .06).rotation.y = rnd() * pi;
      }
      if (tag.includes('i')) box(a, 0xcdeeff, 0, .004, 0, w * .9, .02, d * .9);
      if (tag.includes('w') || tag.includes('W')) for (let k = 0; k < 4; k++) cyl(a, 0x33425c, 0, .055, -d * .28 + k * d * .19, w * .78, .05, .11).rotation.z = pi / 2;
      if (tag.includes('B')) for (let k = -1; k <= 1; k++) box(a, 0xc9a06a, k * 1.05, .06, 0, .9, .11, d * .9);
      if (tag.includes('p')) {
        box(a, 0x3c4d6b, 0, .02, 0, 1.7, .09, 1.7);
        box(a, 0xffcf6a, 0, .1, 0, 1.25, .06, 1.25);
      }
      if (i === 0 || tag.includes('f') || tag.includes('c') || i % 3 === 2) {
        tree(a, -w / 2 + .69, -d / 2 + .68, i ? 1.05 : 1.44, c);
        if (w >= 7) tree(a, w / 2 - .72, -d / 2 + .64, 1.05, c);
      }
      for (const s of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const x = s * (w * .5 - .35 - rnd() * .45),
            z = d * .31 - rnd() * .55;
          cone(a, c.tree, x, .15, z, .107, .35, .107).rotation.z = s * .24;
          rock(a, k === 1 ? 0xff7e87 : 0xfff2a7, x, .315, z, .116);
        }
      }
      if (tag.includes('b')) {
        cyl(a, 0x334764, 0, .105, 0, 1.15, .21, 1.15);
        cyl(a, 0xff7752, 0, .236, 0, 1.04, .1, 1.04);
        for (const s of [-1, 1]) box(a, 0xffef9b, .28 * s, .304, 0, .68, .025, .19).rotation.y = -s * .56;
      }
      if (tag.includes('v')) {
        for (const s of [-1, 1]) {
          cone(a, 0xfff0b0, 0, .09, s * .42, .13, .26, .13);
          cone(a, 0xfff0b0, 0, .09, -s * .42, .13, .26, .13).rotation.z = pi;
        }
      }
    }
    batch(a);
    if (tag.includes('c')) {
      cyl(g, 0x293e60, -1.68, 1.18, 0, .067, 2.36, .067);
      beacon = box(g, 0xff675c, -1.14, 2.03, 0, 1.03, .62, .068);
      ball(g, goldMat, -1.68, 2.44, 0, .12);
    }
    if (tag.includes('u')) {
      const col = new T.Mesh(new T.CylinderGeometry(w * .36, w * .36, 7.4, 14, 1, true), new T.MeshBasicMaterial({
        color: 0xd9fbff,
        transparent: true,
        opacity: .12,
        side: T.DoubleSide,
        depthWrite: false
      }));
      col.position.y = 3.6;
      g.add(col);
      for (let k = 0; k < 3; k++) cone(g, 0xeaffff, (rnd() - .5) * w * .4, .35 + rnd() * 1.4, (rnd() - .5) * d * .4, .15, .46, .15);
    }
    if (tag.includes('h')) {
      cyl(g, 0x4a3f63, 0, .06, 0, .15, .95, .15);
      const arm = group(g, 0, .95, 0);
      box(arm, 0x6b5b8f, 1.05, 0, 0, 2.1, .13, .13);
      ball(arm, 0xff8a5c, 2.1, 0, 0, .46);
      o.harm = arm;
    }
    if (tag.includes('z')) {
      for (const s of [-1, 1]) cyl(g, 0x3b4a66, s * w * .42, .62, 0, .09, 1.24, .09);
      const bm = new T.Mesh(boxG, new T.MeshBasicMaterial({
        color: 0xffe27a,
        transparent: true,
        opacity: .9
      }));
      bm.scale.set(w * .86, .16, .1);
      bm.position.y = .78;
      g.add(bm);
      o.beam = bm;
    }
    if (tag.includes('P')) {
      const rg = new T.Mesh(ringG, new T.MeshBasicMaterial({
        color: o.amp ? 0x7ce7ff : 0xb98cff
      }));
      rg.scale.setScalar(1.4);
      rg.position.y = 1.5;
      g.add(rg);
      o.ring = rg;
    }
    if (tag.includes('f')) {
      cyl(g, 0x2b3d5c, 0, .05, 0, 2.7, .1, 2.7);
      portal = group(g, 0, 0, 0);
      portalRing = new T.Mesh(ringG, new T.MeshBasicMaterial({
        color: 0xff7a5c
      }));
      portalRing.scale.setScalar(2.25);
      portalRing.position.y = 2.2;
      portal.add(portalRing);
      portalCore = new T.Mesh(new T.CircleGeometry(2.05, 32), new T.MeshBasicMaterial({
        color: 0xff9a76,
        transparent: true,
        opacity: .14,
        side: T.DoubleSide,
        depthWrite: false
      }));
      portalCore.position.y = 2.2;
      portal.add(portalCore);
      portalBeam = new T.Mesh(new T.CylinderGeometry(1.75, 1.75, 16, 18, 1, true), new T.MeshBasicMaterial({
        color: 0xffe6b0,
        transparent: true,
        opacity: .07,
        side: T.DoubleSide,
        depthWrite: false
      }));
      portalBeam.position.y = 8.2;
      portal.add(portalBeam);
      for (let k = 0; k < 10; k++) {
        const v = k * TAU / 10;
        shape(portal, crystalG, 0xfff0c0, Math.cos(v) * 2.25, 2.2 + Math.sin(v) * 2.25, 0, .13, .19, .13);
      }
    }
  }
  function pickup(o, x, z, gem) {
    const n = group(o.node, x, 1, z);
    if (gem) {
      shape(n, crystalG, 0x09dec9, 0, 0, 0, .46, .73, .46);
      shape(n, crystalG, sparkMat, 0, .1, 0, .329, .63, .329);
      shape(n, ringG, lightMat, 0, 0, 0, .55).rotation.x = 1.25;
    } else {
      const coin = shape(n, coinG, 0xffac1b, 0, 0, 0, .29, .092, .29);
      coin.rotation.x = pi / 2;
      for (const s of [-1, 1]) {
        shape(n, ringG, goldMat, 0, 0, .055 * s, .239);
        box(n, lightMat, 0, 0, .058 * s, .065, .25, .012);
      }
    }
    loot.push({
      o,
      n,
      x,
      z,
      gem,
      got: false,
      phase: rnd() * TAU
    });
  }
  function enemy(o) {
    const a = group(o.node),
      n = group(a);
    ball(n, 0x72489b, 0, .51, 0, .62, .54, .54);
    ball(n, 0x302645, 0, .49, .35, .492, .332, .22);
    for (const s of [-1, 1]) {
      ball(n, 0xffeb8f, s * .19, .55, .552, .067, .1, .043);
      cone(n, 0xff9f87, s * .31, .97, 0, .155, .362, .129).rotation.z = -s * .32;
      ball(n, 0x36234d, s * .27, .127, .12, .211, .138, .227);
    }
    batch(n);
    shadow(a, 0, 0, .61);
    mobs.push({
      a,
      n,
      o,
      dead: false,
      phase: rnd() * TAU,
      speed: 2.15 + Math.min(1.6, chapter * .12)
    });
  }
  function scenery(c) {
    const env = group(world);
    for (let i = 0; i < 46; i++) {
      const x = (rnd() > .5 ? 1 : -1) * (20 + rnd() * 40),
        z = 18 - rnd() * 105,
        y = -10 + rnd() * 18;
      const r = 2 + rnd() * 5;
      rock(env, c.far, x, y - 11, z, r, 10 + rnd() * 6, r);
      if (i % 3 === 0) rock(env, c.fog, x, y - 2.4, z, r * .78, 3, r * .78);
    }
    for (let i = 0; i < 72; i++) {
      const x = (rnd() - .5) * 135,
        z = 25 - rnd() * 125,
        y = Math.abs(x) < 18 ? -7 - rnd() * 8 : -6 + rnd() * 27,
        r = 1.6 + rnd() * 3;
      for (let k = -1; k <= 1; k++) rock(env, c.stars ? 0xffdcf3 : 0xfffcf2, x + k * r * .86, y - (k ? .54 : 0), z, r * 1.1, r * (k ? .44 : .7), r * .81);
    }
    for (let i = 0; i < 12; i++) {
      let x = (i % 2 ? -1 : 1) * (17 + rnd() * 11),
        z = 3 - i * 5,
        y = 1 + rnd() * 6;
      rock(env, c.base, x, y - 2, z, 3.4, 2.45, 3.25);
      cyl(env, c.turf, x, y, z, 2.66, .54, 2.66);
      if (i % 3) {
        tree(env, x, y * 0 + z, 1, c);
        continue;
      }
      const tower = group(world, x, y, z);
      cyl(tower, 0xffedc0, 0, 1.85, 0, .76, 3.7, .76);
      cone(tower, 0xe3664f, 0, 4.25, 0, 1.186, 1.44, 1.186);
      const rotor = group(tower, 3.28, .95);
      for (let j = 0; j < 4; j++) {
        const blade = group(rotor);
        blade.rotation.z = pi * j / 2;
        box(blade, 0xfafaeb, 0, 1.1, 0, .38, 2.15, .09);
        box(blade, 0xe48153, 0, 1.974, .065, .382, .24, .05);
      }
      ball(rotor, 0xf7af38, 0, 0, .06, .264);
      batch(rotor);
      windmills.push(rotor);
    }
    batch(env);
    if (c.stars) {
      const v = [];
      for (let i = 0; i < 550; i++) v.push((rnd() - .5) * 130, 9 + rnd() * 37, 20 - rnd() * 110);
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(v, 3));
      geo.userData.merged = true;
      const stars = new T.Points(geo, new T.PointsMaterial({
        size: .21,
        color: 0xfff4d6
      }));
      stars.userData.own = true;
      world.add(stars);
    }
  }
  function load(id) {
    chapter = id;
    const c = getChapter(id);
    seed = 157 + id * 7;
    world.traverse(o => {
      if (o.geometry?.userData.merged) o.geometry.dispose();
      if (o.userData.own) o.material.dispose();
    });
    world.clear();
    fx.clear();
    particles = [];
    loot = [];
    mobs = [];
    hazards = [];
    links = [];
    windmills = [];
    tiles = [];
    finish = null;
    t = 0;
    gems = 0;
    need = 0;
    checkpoint = 0;
    hp = 3;
    invul = 0;
    blink = 0;
    portCd = 0;
    sky.material.uniforms.high.value.setHex(c.sky);
    sky.material.uniforms.low.value.setHex(c.fog);
    scene.fog = new T.FogExp2(c.fog, .022);
    hemi.intensity = c.stars ? .79 : .97;
    c.tiles.forEach(([x, z, y, w, d, tag = '', amp = 0], i) => {
      const o = {
        x,
        z,
        y,
        by: y,
        px: x,
        py: y,
        pz: z,
        w,
        d,
        tag,
        amp,
        bx: x,
        bz: z,
        node: group(world, x, y, z),
        i,
        state: 0,
        timer: 0,
        plateCd: 0
      };
      tiles.push(o);
      island(o, i, c);
      if (tag.includes('s')) {
        o.spikes = [];
        const n = w >= 6 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          const sx = (n === 1 ? rnd() < .5 ? -1 : 1 : k ? 1 : -1) * Math.min(w * .3, 1.45);
          o.spikes.push({
            x: sx,
            z: (rnd() - .5) * d * .16
          });
        }
      }
      if (tag.includes('h')) hazards.push({
        k: 'h',
        o,
        ang: rnd() * TAU,
        sp: 1.05 + rnd() * .55,
        r: 2.1,
        w: .44,
        d: .44,
        lo: o.y + .15,
        hi: o.y + 1.55
      });
      if (tag.includes('z')) hazards.push({
        k: 'z',
        o,
        ph: rnd() * 2.4,
        on: true,
        w: o.w * .42,
        d: .2,
        lo: o.y,
        hi: o.y + 1.6
      });
      if (tag.includes('p')) o.plate = true;
      if (tag.includes('B')) {
        o.state = 3;
        o.br = true;
        o.node.visible = false;
      }
      if (tag.includes('g')) {
        pickup(o, 0, 0, true);
        need++;
      } else if (!/[fbBpPuS]/.test(tag) && !tag.includes('r')) {
        pickup(o, 0, -1, false);
        if (i && !tag.includes('c')) pickup(o, 0, 1, false);
      }
      if (tag.includes('e')) enemy(o);
    });
    const hosts = tiles.slice();
    for (const o of hosts) {
      if (!o.spikes) continue;
      for (const sp of o.spikes) {
        const sx = o.x + sp.x,
          sz = o.z + sp.z,
          sy = o.y + .68;
        const st = {
          x: sx,
          z: sz,
          y: sy,
          by: sy,
          px: sx,
          py: sy,
          pz: sz,
          w: .98,
          d: .98,
          tag: 'S',
          amp: 0,
          bx: sx,
          bz: sz,
          node: group(world, sx, sy, sz),
          i: tiles.length,
          state: 0,
          timer: 0,
          plateCd: 0
        };
        tiles.push(st);
        island(st, st.i, c);
      }
    }
    const pl = tiles.filter(o => o.tag.includes('P'));
    for (let i = 0; i + 1 < pl.length; i += 2) links.push({
      a: pl[i],
      b: pl[i + 1]
    });
    for (const pl2 of tiles.filter(o => o.plate)) {
      const b = tiles.find(o => o.br && o.i > pl2.i);
      if (b) pl2.target = b;
    }
    finish = tiles.find(o => o.tag.includes('f'));
    scenery(c);
    spawn();
    hud();
    touchRec(id, null);
  }
  function spawn() {
    const s = tiles[checkpoint];
    p.x = s.x;
    p.y = s.y;
    p.z = s.z + (checkpoint ? .72 : 1.26);
    p.vx = p.vz = p.vy = 0;
    p.floor = s;
    spawnY = s.y;
    camY = p.y;
    camD = camera.aspect < 1 ? 11.5 : 10.4;
    yaw = 0;
    pitch = .63;
    face = pi;
    coyote = .1;
    jumpQueue = 0;
    double = true;
    invul = Math.max(invul, .6);
    blink = 0;
    portCd = .6;
    fox.visible = true;
    fox.position.set(p.x, p.y, p.z);
    step2 = 0;
  }
  function burst(x, y, z, color, count = 12) {
    for (let i = 0; i < count; i++) {
      const n = shape(fx, crystalG, color, x, y, z, .045 + rnd() * .072);
      particles.push({
        n,
        x: (rnd() - .5) * 5,
        y: 1 + rnd() * 4,
        z: (rnd() - .5) * 5,
        life: .38 + rnd() * .38
      });
    }
  }
  function clearInput() {
    keys.clear();
    joy.x = joy.z = 0;
    drag = null;
    padId = null;
    $('knob').style.transform = '';
    jumpQueue = 0;
  }
  function setMode(m) {
    mode = m;
    clearInput();
    const play = m === 'play';
    $('cover').hidden = play;
    $('cover').className = m === 'intro' ? 'intro' : '';
    $('hud').hidden = map.hidden = !play;
    $('touchFox').hidden = !(play && touch);
    app.classList.toggle('touch', touch);
    $('msg').hidden = true;
    notice = 0;
    $('altFox').hidden = !(m === 'pause' || m === 'lost' || m === 'intro');
    $('clearFox').hidden = m !== 'intro';
    const card = (e, title, desc, b) => {
      $('eyebrow').textContent = e;
      $('titleFox').textContent = title;
      $('descFox').textContent = desc;
      $('goFox').textContent = b;
    };
    if (m === 'intro') {
      card('浮空群岛 · 无限关卡', '风铃岛', '刺桩挡路，机关会咬人，岛会碎。\n集齐关卡里的风晶，才有资格点亮光环。\n' + (rec.top > 0 ? '最远抵达 第 ' + (rec.top + 1) + ' 关' : '通关记录会留在本机浏览器里。'), rec.top > 0 ? '继续第 ' + (rec.top + 1) + ' 关　›' : '开始冒险　›');
      $('altFox').textContent = '从头开始';
      $('clearFox').hidden = rec.top <= 0;
      renderPick();
    }
    if (m === 'pause') {
      card('第 ' + (chapter + 1) + ' 关 · ' + getChapter(chapter).name, '已暂停', '刺桩是实心的，撞上去会扣心，得跳过去。\n滑轨会自动带你走，落点站稳再跳。', '继续冒险');
      $('altFox').textContent = '重玩本关';
    }
    if (m === 'lost') {
      card('风晶 ' + gems + '/' + need + '  ·  金币 ' + coins, '再试一次', '本关生命耗尽，进度已经记下来了。', '重玩本关');
      $('altFox').textContent = '返回首页';
    }
    if (m === 'next') card('第 ' + (chapter + 1) + ' 关 · ' + getChapter(chapter).name, chapter === 2 ? '手工关卡通关' : '光环已点亮', (chapter === 2 ? '接下来由程序生成机关关卡，没有尽头。\n' : '') + '风晶 ' + gems + '/' + need + '　·　累计金币 ' + coins + '　·　' + fmt(elapsed), '前往第 ' + (chapter + 2) + ' 关　›');
    if (m === 'win') card('三章完成 · 九颗风晶', '云海归航', '累计金币 ' + coins + '　·　用时 ' + fmt(elapsed), '再来一次');
    if (m !== 'intro') {
      $('pickFox').hidden = $('pickTitle').hidden = true;
    }
    if (play) {
      stage.focus({
        preventScroll: true
      });
      hud();
    }
  }
  function startAt(i) {
    coins = baseCoins = elapsed = 0;
    load(i);
    setMode('play');
    chime([392, 523, 659]);
    toast(chapter < 3 ? ['先摸清落点再跳 · 边角站不稳', '碎板只撑半秒 · 弹板送你上天', '刺桩要跳过去 · 别硬撞'][chapter] : '第 ' + (chapter + 1) + ' 关 · 机关各有节奏，先看再动', 3.3);
  }
  function enter() {
    unlock();
    if (mode === 'play') return;
    if (mode === 'pause') {
      setMode('play');
      return;
    }
    if (mode === 'next') {
      baseCoins = coins;
      load(chapter + 1);
      setMode('play');
      chime([392, 523, 659]);
    } else if (mode === 'lost') {
      coins = baseCoins;
      load(chapter);
      setMode('play');
    } else startAt(rec.top > 0 ? rec.top : 0);
  }
  function pause() {
    if (mode === 'play') setMode('pause');else if (mode === 'pause') enter();
  }
  $('goFox').onclick = enter;
  $('pauseFox').onclick = pause;
  $('altFox').onclick = () => {
    if (mode === 'lost') {
      load(0);
      setMode('intro');
    } else if (mode === 'intro') startAt(0);else {
      coins = baseCoins;
      load(chapter);
      setMode('play');
    }
  };
  $('clearFox').onclick = () => {
    rec = {
      top: 0,
      times: {}
    };
    saveRec();
    record();
    setMode('intro');
    toast('记录已清除', 1.6);
  };
  function damage(fall) {
    if (invul > 0 && !fall) return;
    hp--;
    hud();
    note(290, 64, .32, 'triangle');
    if (hp <= 0) {
      fox.visible = false;
      setMode('lost');
      return;
    }
    if (fall) {
      spawn();
      invul = Math.max(invul, .6);
      toast(checkpoint ? '已从旗帜处复活' : '已返回起点', 1.55);
    } else {
      p.vy = 6.2;
      invul = 1.5;
      blink = 1.5;
      toast('被打到了 · 看准机关的节奏', 1.5);
    }
  }
  function win() {
    chime([440, 554, 659, 880, 1108]);
    touchRec(chapter + 1, null);
    setMode('next');
  }
  const R = .42,
    H = 1.55,
    GRAV = 25,
    SPD = 7.7;
  const solid = o => o.state !== 2 && o.state !== 3;
  const oxz = (o, m) => Math.abs(p.x - o.x) < o.w / 2 + m && Math.abs(p.z - o.z) < o.d / 2 + m;
  const ovy = o => p.y < o.y - .001 && p.y + H > o.y - 2.2;
  function spikeHit() {
    if (invul > 0) return;
    const dd = Math.hypot(p.vx, p.vz) || 1;
    p.vx = -p.vx / dd * 6.8;
    p.vz = -p.vz / dd * 6.8;
    p.floor = null;
    damage(false);
    p.vy = 6.6;
    burst(p.x, p.y + .6, p.z, lightMat, 9);
    toast('撞到刺桩了 · 跳过去', 1.4);
  }
  function tick(dt) {
    t += dt;
    elapsed += dt;
    invul = Math.max(0, invul - dt);
    blink = Math.max(0, blink - dt);
    portCd = Math.max(0, portCd - dt);
    if (notice > 0 && (notice -= dt) <= 0) $('msg').hidden = true;
    for (const o of tiles) o.px = o.x, o.py = o.y, o.pz = o.z;
    for (const o of tiles) {
      if (o.state === 3) {
        continue;
      }
      if (o.br && o.state === 0) {
        o.timer -= dt;
        if (o.timer <= 0) {
          o.state = 3;
          o.node.visible = false;
          burst(o.x, o.y, o.z, 0xc9a06a, 8);
          continue;
        }
      }
      if (o.plateCd > 0) o.plateCd -= dt;
      if (o.state === 1) {
        o.timer -= dt;
        o.node.position.set(o.x, o.y - .16 * (1 - Math.max(0, o.timer) / .55), o.z);
        o.node.rotation.z = Math.sin(t * 38) * .03;
        if (o.timer <= 0) {
          o.state = 2;
          o.timer = 3.1;
          o.node.visible = false;
          burst(o.x, o.y, o.z, 0x9a7a5c, 10);
        }
        continue;
      }
      if (o.state === 2) {
        o.timer -= dt;
        if (o.timer <= 0) {
          o.state = 0;
          o.node.visible = true;
          o.node.rotation.z = 0;
          o.node.position.set(o.x, o.y, o.z);
          o.px = o.x;
          o.py = o.y;
          o.pz = o.z;
        }
        continue;
      }
      if (o.tag.includes('m')) o.x = o.bx + Math.sin(t * 2.15) * o.amp;
      if (o.tag.includes('n')) o.z = o.bz + Math.sin(t * 1.95) * o.amp;
      if (o.tag.includes('v')) o.y = o.by + Math.sin(t * 1.75) * o.amp;
      o.node.position.set(o.x, o.y, o.z);
      if (o.ring) o.ring.rotation.z = clock * 1.4;
      if (p.floor === o) {
        const mx = o.x - o.px,
          mz = o.z - o.pz,
          my = o.y - o.py;
        if (Math.abs(mx) < .4) p.x += mx;
        if (Math.abs(mz) < .4) p.z += mz;
        if (Math.abs(my) < .4) p.y += my;
      }
    }
    for (const h of hazards) {
      if (h.k === 'h') {
        h.ang += dt * h.sp;
        if (h.o.harm) h.o.harm.rotation.y = -h.ang;
      } else if (h.k === 'z') {
        h.ph = (h.ph + dt) % 2.4;
        h.on = h.ph < 1.3;
        if (h.o.beam) h.o.beam.visible = h.on;
      }
    }
    const onRail = !!(p.floor && p.floor.tag.includes('r'));
    const key = (a, b) => Number(keys.has(a) || keys.has(b));
    yaw += (key('KeyQ', 'KeyQ') - key('KeyE', 'KeyE')) * dt * 2.3;
    let ix = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft') + joy.x,
      iz = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp') + joy.z;
    const len = Math.max(1, Math.hypot(ix, iz));
    ix /= len;
    iz /= len;
    const co = Math.cos(yaw),
      si = Math.sin(yaw),
      dx = ix * co + iz * si,
      dz = iz * co - ix * si;
    const icy = p.floor && p.floor.tag.includes('i'),
      fr = onRail ? 6 : p.floor ? icy ? 4 : 24 : 12,
      acc = 1 - Math.exp(-fr * dt);
    p.vx += (dx * SPD - p.vx) * acc;
    p.vz += (dz * SPD - p.vz) * acc;
    if (p.floor) {
      if (p.floor.tag.includes('w')) p.vx += 9.5 * dt;else if (p.floor.tag.includes('W')) p.vx -= 9.5 * dt;
    }
    if (onRail) {
      p.vz = Math.min(p.vz, -11);
      p.x += (p.floor.x - p.x) * Math.min(1, 7 * dt);
      p.vx *= .55;
      double = true;
      coyote = .09;
    }
    if (Math.hypot(dx, dz) > .08) {
      const ang = Math.atan2(dx, dz) - face;
      face += Math.atan2(Math.sin(ang), Math.cos(ang)) * (1 - Math.exp(-18 * dt));
    }
    if (p.floor) coyote = .09;else coyote = Math.max(0, coyote - dt);
    if (jumpQueue > 0) {
      if (coyote > 0 || double) {
        const ground = coyote > 0;
        p.vy = ground ? 10.85 : 8.2;
        if (!ground) {
          double = false;
          burst(p.x, p.y + .1, p.z, lightMat, 7);
        }
        p.floor = null;
        coyote = jumpQueue = 0;
        note(ground ? 305 : 510, ground ? 680 : 960, .18, 'triangle');
      } else jumpQueue -= dt;
    }
    landed = false;
    const oldY = p.y;
    p.vy -= GRAV * dt;
    p.y += p.vy * dt;
    if (p.vy <= 0) {
      for (const o of tiles) {
        if (!solid(o)) continue;
        if (oldY >= o.y - .02 && p.y <= o.y && oxz(o, o.tag.includes('r') ? .3 : .12)) {
          p.y = o.y;
          p.vy = 0;
          p.floor = o;
          landed = true;
          double = true;
          if (o.tag.includes('c') && checkpoint !== o.i) {
            checkpoint = o.i;
            spawnY = o.y;
            beacon.material = mat(0x1ae0b8);
            chime([440, 660, 880]);
            toast('旗帜已激活 · 新的复活点');
          }
          if (o.tag.includes('b') && Math.hypot(p.x - o.x, p.z - o.z) < 1.16) {
            p.vy = 16.9;
            p.floor = null;
            coyote = 0;
            note(200, 1080, .34, 'triangle');
            burst(p.x, p.y, p.z, goldMat);
            toast('弹跳加速 · 空中还能再跳一次', 1.7);
          }
          if (o.tag.includes('k') && o.state === 0) {
            o.state = 1;
            o.timer = .55;
            note(240, 120, .22, 'square');
            toast('木板要碎了', .8);
          }
          if (o.tag.includes('r')) {
            p.vz = Math.min(p.vz, -11);
            p.x += (o.x - p.x) * .5;
            note(520, 900, .16, 'sine');
            toast('踩上滑轨 · 会自动向前', 1.4);
          }
          break;
        }
      }
    } else {
      for (const o of tiles) {
        if (!solid(o)) continue;
        if (oldY + H <= o.y - 2.2 + .02 && p.y + H > o.y - 2.2 && oxz(o, 0)) {
          p.y = o.y - 2.2 - H;
          p.vy = 0;
          break;
        }
      }
    }
    p.x += p.vx * dt;
    for (const o of tiles) {
      if (!solid(o) || !ovy(o)) continue;
      if (Math.abs(p.z - o.z) >= o.d / 2 + R) continue;
      const d2 = p.x - o.x,
        lim = o.w / 2 + R;
      if (Math.abs(d2) >= lim) continue;
      const rise = o.y - p.y;
      if (rise > 0 && rise <= .06) continue;
      if (rise > 0 && rise <= .62 && (p.floor || p.vy <= 2.5)) {
        p.y = o.y;
        if (p.vy < 0) p.vy = 0;
        p.floor = o;
        continue;
      }
      const penL = d2 + lim,
        penR = lim - d2;
      if (penL < penR) p.x -= penL;else p.x += penR;
      p.vx = 0;
      if (o.tag === 'S') {
        spikeHit();
        if (mode !== 'play') return;
      }
    }
    p.z += p.vz * dt;
    for (const o of tiles) {
      if (!solid(o) || !ovy(o)) continue;
      if (Math.abs(p.x - o.x) >= o.w / 2 + R) continue;
      const d2 = p.z - o.z,
        lim = o.d / 2 + R;
      if (Math.abs(d2) >= lim) continue;
      const rise = o.y - p.y;
      if (rise > 0 && rise <= .06) continue;
      if (rise > 0 && rise <= .62 && (p.floor || p.vy <= 2.5)) {
        p.y = o.y;
        if (p.vy < 0) p.vy = 0;
        p.floor = o;
        continue;
      }
      const penL = d2 + lim,
        penR = lim - d2;
      if (penL < penR) p.z -= penL;else p.z += penR;
      p.vz = 0;
      if (o.tag === 'S') {
        spikeHit();
        if (mode !== 'play') return;
      }
    }
    p.floor = null;
    for (const o of tiles) {
      if (!solid(o)) continue;
      if (p.y >= o.y - .1 && p.y <= o.y + .002 && oxz(o, o.tag.includes('r') ? .3 : .1)) {
        p.floor = o;
        break;
      }
    }
    if (p.y < spawnY - 6.5) {
      damage(true);
      return;
    }
    for (const o of tiles) {
      if (!o.tag.includes('u') || !solid(o)) continue;
      if (Math.abs(p.x - o.x) < o.w / 2 && Math.abs(p.z - o.z) < o.d / 2 && p.y > o.y - .6 && p.y < o.y + 7.2) {
        p.vy = Math.min(p.vy + 56 * dt, 8.6);
        p.floor = null;
        double = true;
        coyote = .09;
      }
    }
    if (p.floor && p.floor.plate && p.floor.target && p.floor.plateCd <= 0) {
      const b = p.floor.target;
      b.state = 0;
      b.timer = 7;
      b.node.visible = true;
      b.px = b.x;
      b.pz = b.z;
      p.floor.plateCd = 1.2;
      note(520, 780, .2, 'square');
      toast('桥架起来了 · 快过去', 1.6);
    }
    if (portCd <= 0) for (const L of links) {
      const a = L.a,
        b = L.b;
      if (Math.abs(p.x - a.x) < 1.35 && Math.abs(p.z - a.z) < 1.35 && Math.abs(p.y - a.y) < 1.7) {
        burst(a.x, a.y + 1.4, a.z, sparkMat, 14);
        p.x = b.x;
        p.y = b.y + .05;
        p.z = b.z + .9;
        p.vx = p.vz = 0;
        p.vy = Math.min(p.vy, 1.5);
        p.floor = null;
        portCd = 1.2;
        burst(b.x, b.y + 1.4, b.z, sparkMat, 14);
        note(660, 1180, .3, 'triangle');
        break;
      }
    }
    for (const h of hazards) {
      const o = h.o;
      if (!solid(o)) continue;
      let hx = o.x + (h.dx || 0),
        hz = o.z + (h.dz || 0);
      if (h.k === 'h') {
        hx = o.x + Math.cos(h.ang) * h.r;
        hz = o.z + Math.sin(h.ang) * h.r;
      } else if (h.k === 'z' && !h.on) continue;
      if (Math.abs(p.x - hx) < h.w + R * .42 && Math.abs(p.z - hz) < h.d + R * .42 && p.y < h.hi && p.y + H > h.lo && !invul) {
        const dd = Math.hypot(p.vx, p.vz) || 1;
        p.vx = -p.vx / dd * 6.8;
        p.vz = -p.vz / dd * 6.8;
        p.floor = null;
        damage(false);
        p.vy = 7.4;
        if (mode !== 'play') return;
        break;
      }
    }
    for (const item of loot) {
      if (item.got) continue;
      const a = item.o.x + item.x,
        b = item.o.z + item.z;
      if (Math.hypot(p.x - a, p.z - b) < (item.gem ? 1.02 : .85) && Math.abs(p.y + .82 - (item.o.y + 1)) < 1.27) {
        item.got = true;
        item.n.visible = false;
        burst(a, item.o.y + 1, b, item.gem ? sparkMat : goldMat);
        if (item.gem) {
          gems++;
          chime([659, 784, 988]);
          toast(gems >= need ? '风晶集齐 · 光环已点亮' : '风晶 ' + gems + ' / ' + need);
        } else {
          coins++;
          note(880, 1220, .135);
          if (coins % 12 === 0 && hp < 3) {
            hp++;
            toast('收集十二枚金币 · 恢复一颗心');
          }
        }
        hud();
      }
    }
    for (const m of mobs) {
      if (m.dead) continue;
      m.a.position.x = Math.sin(t * m.speed + m.phase) * (m.o.w / 2 - .78);
      m.n.position.y = Math.abs(Math.sin(t * 4.4)) * .12;
      let dx2 = p.x - m.o.x - m.a.position.x,
        dz2 = p.z - m.o.z;
      if (Math.hypot(dx2, dz2) < .87 && p.y < m.o.y + 1.03 && p.y > m.o.y - .35) {
        if (p.vy < 0 && oldY > m.o.y + .57) {
          m.dead = true;
          m.a.visible = false;
          p.vy = 9.05;
          p.floor = null;
          double = true;
          coyote = 0;
          burst(p.x, p.y, p.z, 0xb16de7);
          note(175, 510, .21, 'triangle');
        } else if (!invul) {
          p.floor = null;
          damage(false);
          if (mode !== 'play') return;
        }
      }
    }
    const fdx = p.x - finish.x,
      fdz = p.z - finish.z;
    if (Math.hypot(fdx, fdz) < 2.5 && Math.abs(p.y - finish.y) < 1.9) {
      if (gems >= need) {
        win();
        return;
      } else if (notice <= 0) toast('光环锁着 · 还差 ' + (need - gems) + ' 颗风晶（看右上角地图）', 2.2);
    }
    step2 += Math.hypot(p.vx, p.vz) * dt * 1.93;
    camY += (Math.max(p.y, tiles[checkpoint].y - 1.8) - camY) * (1 - Math.exp(-5 * dt));
  }
  function camBlocked(x, y, z) {
    for (const o of tiles) {
      if (!solid(o)) continue;
      if (x > o.x - o.w / 2 - .28 && x < o.x + o.w / 2 + .28 && z > o.z - o.d / 2 - .28 && z < o.z + o.d / 2 + .28 && y > o.y - 2.3 && y < o.y + .34) return true;
    }
    return false;
  }
  function animate(dt) {
    const intro = mode === 'intro',
      speed = Math.hypot(p.vx, p.vz),
      stride = p.floor ? Math.min(1, speed / 5) * Math.sin(step2) : .65;
    fox.position.set(p.x, p.y, p.z);
    fox.rotation.y = intro ? -.42 + Math.sin(clock * .7) * .08 : face;
    fox.visible = mode !== 'lost' && (blink <= 0 || Math.floor(blink * 12) % 2 === 0);
    body.position.y = .026 * Math.sin(clock * 3) + (p.floor ? .053 * Math.abs(stride) : .05);
    tail.rotation.y = Math.sin(clock * 5) * .36;
    scarf.rotation.x = Math.sin(clock * 8) * .13 + .11;
    for (let i = 0; i < 2; i++) {
      feet[i].rotation.x = (i ? 1 : -1) * stride * .78;
      arms[i].rotation.x = (i ? -1 : 1) * stride * .8;
      arms[i].rotation.z = (i ? 1 : -1) * (p.floor ? .082 : .96);
    }
    let floor = null;
    for (const s of tiles) if (solid(s) && oxz(s, -.02) && s.y <= p.y + .08 && (!floor || s.y > floor.y)) floor = s;
    drop.visible = !!floor;
    if (floor) {
      drop.position.set(p.x, floor.y + .034, p.z);
      const r = .51 / (1 + (p.y - floor.y) * .16);
      drop.scale.set(r, r * .78, 1);
    }
    for (const l of loot) {
      if (l.got) continue;
      l.n.rotation.y = clock * (l.gem ? 1.64 : 2.6) + l.phase;
      l.n.position.y = 1.05 + Math.sin(clock * 3 + l.phase) * .127;
    }
    for (const r of windmills) r.rotation.z = clock * .86;
    if (portal) {
      const ok = gems >= need;
      portalRing.rotation.z = clock * (ok ? 1.9 : .55);
      portalRing.material.color.setHex(ok ? 0xffd34d : 0xff7a5c);
      portalCore.material.color.setHex(ok ? 0xfff0b8 : 0xff9a76);
      portalCore.material.opacity = ok ? .26 + .1 * Math.sin(clock * 6) : .12;
      portalBeam.material.opacity = ok ? .17 : .06;
      portal.scale.setScalar(ok ? 1 + .02 * Math.sin(clock * 4) : 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const a = particles[i];
      a.life -= dt;
      a.y -= dt * 10;
      a.n.position.x += a.x * dt;
      a.n.position.y += a.y * dt;
      a.n.position.z += a.z * dt;
      a.n.rotation.x += dt * 5;
      if (a.life <= 0) {
        fx.remove(a.n);
        particles.splice(i, 1);
      }
    }
    if (intro) {
      const narrow = camera.aspect < 1;
      camera.position.set(.85 + Math.sin(clock * .26) * .35, narrow ? 2.24 : 2.06, p.z + (narrow ? 5.65 : 4.25));
      camera.lookAt(narrow ? -.72 : -1.65, narrow ? 1.93 : 1.04, p.z - .58);
    } else {
      const full = camera.aspect < 1 ? 11.5 : 10.4,
        cp = Math.cos(pitch),
        s = Math.sin(yaw),
        c = Math.cos(yaw),
        bx = p.x,
        by = camY + 1.17,
        bz = p.z,
        dx = s * cp,
        dy = Math.sin(pitch),
        dz = c * cp;
      let want = full;
      for (let i = 1; i <= 12; i++) {
        const m2 = full * i / 12;
        if (camBlocked(bx + dx * m2, by + dy * m2, bz + dz * m2)) {
          want = Math.max(2.6, m2 - .55);
          break;
        }
      }
      if (dt > 0) camD += (want - camD) * (1 - Math.exp(-(want < camD ? 15 : 4.5) * dt));
      if (Math.abs(camD - want) > full) camD = want;
      const r2 = camD * cp;
      camera.position.set(bx + s * r2, by + camD * Math.sin(pitch), bz + c * r2);
      camera.lookAt(p.x - s * 1.46, camY + 1.0, p.z - c * 1.46);
    }
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
  }
  function drawMap() {
    const c = ctx;
    c.clearRect(0, 0, 216, 260);
    c.save();
    const end = finish.z,
      scale = 230 / (12 - end);
    c.translate(108, 260 - 8 - 7 * scale);
    c.scale(scale, scale);
    c.lineCap = 'round';
    c.lineWidth = .48;
    c.strokeStyle = '#ffffff70';
    c.beginPath();
    tiles.forEach(o => c.lineTo(o.x, o.z));
    c.stroke();
    for (const a of tiles) {
      c.fillStyle = a === p.floor ? '#ceffe0' : a.state === 2 ? '#5b7891' : a.state === 3 ? '#8a6b45' : a.tag === 'S' ? '#3b4a63' : a.tag.includes('b') ? '#ff8365' : a.amp ? '#a5c9fc' : a.tag.includes('i') ? '#d6f2ff' : a.tag.includes('r') ? '#a8ecff' : '#e7f4ff80';
      c.fillRect(a.x - a.w / 2, a.z - a.d / 2, a.w, a.d);
      if (a.tag.includes('u')) {
        c.fillStyle = '#bff2ff';
        c.fillRect(a.x - 1.2, a.z - 1.2, 2.4, 2.4);
      }
      if (a.tag.includes('P')) {
        c.fillStyle = '#c9a6ff';
        c.fillRect(a.x - 1, a.z - 1, 2, 2);
      }
      if (a.tag.includes('z')) {
        c.fillStyle = '#ffe27a';
        c.fillRect(a.x - a.w * .42, a.z - .4, a.w * .84, .8);
      }
      if (a.tag.includes('h')) {
        c.fillStyle = '#ff8a5c';
        c.fillRect(a.x - 2.2, a.z - .5, 4.4, 1);
      }
      if (a.tag.includes('p')) {
        c.fillStyle = '#ffcf6a';
        c.fillRect(a.x - .8, a.z - .8, 1.6, 1.6);
      }
      if (a.tag.includes('f')) {
        c.beginPath();
        c.arc(a.x, a.z, 1.9, 0, TAU);
        c.strokeStyle = gems >= need ? '#ffe066' : '#ff8f6e';
        c.lineWidth = 1;
        c.stroke();
      }
      if (a.tag.includes('c')) {
        c.fillStyle = checkpoint ? '#00ffd3' : '#fe776e';
        c.fillRect(a.x - 1, a.z - 1, 2, 2);
      }
    }
    for (const l of loot) if (l.gem && !l.got) {
      c.save();
      c.translate(l.o.x, l.o.z);
      c.rotate(pi / 4);
      c.fillStyle = '#00ffdc';
      c.strokeStyle = '#087772';
      c.lineWidth = .42;
      c.fillRect(-1.32, -1.32, 2.64, 2.64);
      c.strokeRect(-1.32, -1.32, 2.64, 2.64);
      c.restore();
    }
    c.translate(p.x, p.z);
    c.rotate(-yaw);
    c.beginPath();
    c.moveTo(0, -2.45);
    c.lineTo(1.64, 1.56);
    c.lineTo(0, .93);
    c.lineTo(-1.64, 1.56);
    c.closePath();
    c.fillStyle = '#ff793f';
    c.fill();
    c.lineWidth = .45;
    c.strokeStyle = '#fff';
    c.stroke();
    c.restore();
  }
  const commands = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyP', 'KeyC', 'Escape', 'Enter'];
  window.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || !commands.includes(e.code)) return;
    if (e.code === 'Enter' && mode !== 'play' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (!e.repeat) enter();
      return;
    }
    if (mode === 'play' || mode === 'pause') {
      if (e.code !== 'Enter') e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'KeyP' || e.code === 'Escape') {
        pause();
        return;
      }
      if (mode !== 'play') return;
      keys.add(e.code);
      if (e.code === 'Space') jumpQueue = .16;
      if (e.code === 'KeyC') {
        yaw = 0;
        pitch = .63;
      }
    }
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => {
    if (mode === 'play') pause();
    clearInput();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'play') pause();
  });
  app.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') {
      touch = true;
      app.classList.add('touch');
      if (mode === 'play') $('touchFox').hidden = false;
    }
  }, true);
  screen.onpointerdown = e => {
    if (mode !== 'play') return;
    stage.focus({
      preventScroll: true
    });
    screen.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      x: getGamePoint(e, "clientX"),
      y: getGamePoint(e, "clientY")
    };
  };
  screen.onpointermove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    yaw -= (getGamePoint(e, "clientX") - drag.x) * .008;
    pitch = clamp(pitch + (getGamePoint(e, "clientY") - drag.y) * .006, .29, 1.22);
    drag.x = getGamePoint(e, "clientX");
    drag.y = getGamePoint(e, "clientY");
  };
  screen.onlostpointercapture = () => drag = null;
  const pad = $('pad');
  function movePad(e) {
    if (padId !== e.pointerId) return;
    const b = getGameRect(pad),
      x = getGamePoint(e, "clientX") - b.left - b.width / 2,
      z = getGamePoint(e, "clientY") - b.top - b.height / 2,
      r = Math.max(34, Math.hypot(x, z));
    joy.x = x / r;
    joy.z = z / r;
    $('knob').style.transform = 'translate(' + joy.x * 33 + 'px,' + joy.z * 33 + 'px)';
  }
  pad.onpointerdown = e => {
    padId = e.pointerId;
    pad.setPointerCapture(padId);
    movePad(e);
  };
  pad.onpointermove = movePad;
  pad.onlostpointercapture = () => {
    padId = null;
    joy.x = joy.z = 0;
    $('knob').style.transform = '';
  };
  $('jumpFox').onpointerdown = e => {
    e.preventDefault();
    jumpQueue = .16;
  };
  $('homeCam').onclick = () => {
    yaw = 0;
    pitch = .63;
  };
  load(0);
  setMode('intro');
  let last = performance.now(),
    accum = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(.06, (now - last) / 1000);
    last = now;
    if (mode === 'play' || mode === 'intro') clock += dt;
    if (mode === 'play') {
      accum += dt;
      let guard = 0;
      while (accum >= 1 / 240 && mode === 'play' && guard++ < 20) {
        tick(1 / 240);
        accum -= 1 / 240;
      }
      if (mode === 'play') {
        drawMap();
        $('timeFox').textContent = fmt(elapsed);
      }
    } else accum = 0;
    animate(mode === 'play' ? dt : 0);
  }
  requestAnimationFrame(loop);
  env.own(() => {
    const geometries = new Set([boxG, ballG, rockG, pointG, tubeG, crystalG, ringG, coinG, discG]);
    const usedMaterials = new Set(materials.values());
    scene.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of [].concat(object.material || [])) usedMaterials.add(material);
    });
    geometries.forEach(geometry => geometry.dispose());
    usedMaterials.forEach(material => material.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
  });
})();
env.installKeyboardBoundary()
}
