// Render the 3D banner: the two knights leaping across the title with all four bosses and a horde of mobs after them,
// in the look of the game's voxel scenes (three.js boxes, posterized with an ordered dither, dark outlines) at 480x160.
//   node tools/banner.mjs out.png [night]   writes out.png (480x160, the game's pixel size, no title) and out@3x.png
//                                           (1440x480, with the 2D title laid over it as HTML, as on the design canvas);
//                                           night: a moonlit sky and a rampart floor in place of the plain dark ones
// The voxel builder, the knight and the dither pass are copied from src/cutscenes.ts (keep them in step by hand); the
// bosses and mobs are their 2D sprites (src/bosses/, src/mobs.ts) extruded into layers. The game isn't touched.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, look] = process.argv.slice(2);
if (!out || (look && look !== 'night')) throw new Error('usage: node tools/banner.mjs out.png [night]');

async function render(night) {
  const THREE = await import('three');
  const W = 480, H = 160;
  const font = new FontFace('BoldPixels', 'url(/public/assets/fonts/BoldPixels.ttf)');
  document.fonts.add(await font.load());

  // ---- the renderer and the posterize + dither + outline pass (as in src/cutscenes.ts)
  THREE.ColorManagement.enabled = false;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.useLegacyLights = true;
  const target = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.depthTexture = new THREE.DepthTexture(W, H);
  const post = new THREE.Scene(), postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  post.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { tex: { value: target.texture }, dep: { value: target.depthTexture } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tex; uniform sampler2D dep; varying vec2 vUv;
      float b2(vec2 p) { return mod(2.0 * p.x + 3.0 * p.y, 4.0); }
      float bayer(vec2 p) { p = mod(p, 4.0); return (4.0 * b2(mod(p, 2.0)) + b2(floor(p / 2.0)) + 0.5) / 16.0; }
      float lin(vec2 uv) { return 30.0 / (300.0 - texture2D(dep, uv).x * 299.9); }
      void main() {
        vec3 c = texture2D(tex, vUv).rgb;
        float d = bayer(floor(vUv * vec2(${W}.0, ${H}.0))) - 0.5;
        c = floor(c * 9.0 + d * 0.7 + 0.5) / 9.0;
        vec2 e = vec2(1.0 / ${W}.0, 0.0), f = vec2(0.0, 1.0 / ${H}.0);
        float n = min(min(lin(vUv + e), lin(vUv - e)), min(lin(vUv + f), lin(vUv - f)));
        if (n < 70.0 && n < lin(vUv) * 0.8) c = vec3(0.05, 0.03, 0.06);
        gl_FragColor = vec4(c, 1.0);
      }`,
  })));

  // ---- the voxel builder: boxes merged into one vertex-coloured mesh
  const LAMBERT = new THREE.MeshLambertMaterial({ vertexColors: true });
  const GLOW = new THREE.MeshBasicMaterial({ vertexColors: true });
  const FACES = [
    [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [[-1, 0, 0], [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]],
    [[0, 1, 0], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]], [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
    [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [[0, 0, -1], [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]],
  ];
  let seed = 7;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  function builder() {
    const p = [], n = [], c = [];
    return {
      box(x, y, z, w, h, d, hex, j = 0.06) {
        const k = 1 + (rnd() - 0.5) * j, cc = new THREE.Color(hex);
        for (const [nn, q] of FACES) for (const i of [0, 1, 2, 0, 2, 3]) {
          p.push(x + q[i][0] * w, y + q[i][1] * h, z + q[i][2] * d); n.push(...nn); c.push(cc.r * k, cc.g * k, cc.b * k);
        }
      },
      mesh(mat = LAMBERT) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
        return new THREE.Mesh(g, mat);
      },
    };
  }
  const group = (...ms) => { const g = new THREE.Group(); ms.forEach((m) => g.add(m)); return g; };

  // ---- the knight (src/cutscenes.ts): 12 x 13 voxels, helmet, crest, eyes on the front (+z)
  const V = 1 / 15, o = '#0c080c';
  function knight(skin, stride) {
    const b = builder(), vb = (x, y, z, w, h, d, c) => b.box((x - 6) * V, y * V, (z - 4) * V, w * V, h * V, d * V, c, 0.02);
    vb(0, 1, 0, 12, 3, 8, skin.dark); vb(0, 4, 0, 12, 6, 8, skin.main); vb(1, 5, 7.6, 1, 4, 0.5, skin.hi);
    vb(0, 10, 0, 12, 4, 8, '#8a8494'); vb(0, 13.5, 0, 12, 1, 8, '#c8c4d0');
    vb(2, 14, 1, 8, 2, 6, skin.plume); vb(3, 16, 2, 6, 1, 4, skin.plume);
    for (const ex of [2, 7]) { vb(ex, 6, 8, 3, 3, 0.6, '#ffffff'); vb(ex + 1, 6.5, 8.4, 2, 2, 0.5, o); }
    vb(5, 4, 8, 2, 2, 0.5, o);   // a scream (the game's knight has no mouth)
    for (const s of [-1, 1]) vb(6 + s * 3 - 1.5, 0, 4 + s * stride - 2.5, 3, 1, 5, o);   // feet, mid-stride
    return group(b.mesh());
  }
  const RED = { main: '#c83a4a', dark: '#7a1c2e', hi: '#e8707a', plume: '#ffd23f' };
  const BLUE = { main: '#3a7ac8', dark: '#1c3e7a', hi: '#70a8e8', plume: '#ff8a2a' };

  // ---- a 2D boss sprite as layered voxels: art-pixel rects in draw order, each later one a hair further forward;
  // u = tile size of an art pixel; the sprites face left, flip turns them right; feet (the sprite's bottom) at y = 0
  function sprite(rects, u, depth, w0, h0, flip = true) {
    const b = builder(), g = builder();
    rects.forEach(([x, y, w, h, c, glow], i) => {
      const xx = flip ? w0 - x - w : x;
      (glow ? g : b).box((xx - w0 / 2) * u, (h0 - y - h) * u, -depth / 2 + i * 0.012, w * u, h * u, depth, c, 0.04);
    });
    return group(b.mesh(), g.mesh(GLOW));
  }
  const steel = '#8a8494', hi = '#c8c4d0', dk = '#5a5462';
  // the Warden (src/bosses/warden.ts), charging, visor burning, minus its halberd (a real 3D one below)
  const WARDEN = [
    [24, 15, 7, 11, o], [25, 16, 5, 9, dk],
    [7, 22, 8, 14, o], [8, 23, 6, 11, dk], [8, 23, 6, 3, steel], [9, 27, 4, 2, hi], [6, 33, 9, 3, o], [7, 33, 7, 2, steel],
    [17, 25, 8, 14, o], [18, 26, 6, 11, dk], [18, 26, 6, 3, steel], [19, 30, 4, 2, hi], [16, 36, 9, 3, o], [17, 36, 7, 2, steel],
    [5, 11, 23, 17, o], [6, 12, 21, 15, steel], [7, 13, 3, 11, hi], [16, 14, 1, 8, dk], [9, 19, 15, 1, dk], [6, 22, 21, 3, '#3a3040'], [14, 22, 4, 3, '#ffd23f'],
    [2, 3, 6, 14, o], [3, 4, 4, 12, steel],
    [1, 9, 11, 8, o], [2, 10, 9, 6, hi], [2, 14, 9, 1, dk], [21, 9, 11, 8, o], [22, 10, 9, 6, steel],
    [10, -1, 13, 12, o], [11, 0, 11, 10, steel], [11, 0, 11, 2, hi], [12, 4, 9, 2, '#ffe27a', 1], [13, 7, 1, 1, o], [15, 7, 1, 1, o], [17, 7, 1, 1, o], [15, -3, 3, 2, '#c83a4a'],
  ];
  // the Undertaker (src/bosses/undertaker.ts), casting: hands up, eyes lit, scythe behind
  const robe = '#2a1e30', fold = '#3e2c48', bone = '#e8dcc0';
  const UNDERTAKER = [
    [17, 1, 2, 38, o], [17, 1, 1, 38, '#4a3a2a'], [5, 0, 14, 3, o], [6, 1, 12, 1, hi], [3, 2, 4, 3, o], [4, 2, 2, 2, hi],
    [1, 12, 17, 25, o], [2, 13, 15, 23, robe], [5, 16, 2, 16, fold], [11, 18, 2, 14, fold],
    ...[0, 3, 6, 9, 12, 15].map((i, k) => [1 + i, 37 - (k % 2) * 2, 2, 2 + (k % 2) * 2, robe]),
    [3, 0, 13, 14, o], [4, 1, 11, 12, robe],
    [6, 3, 9, 9, o], [6, 4, 8, 7, bone], [7, 6, 2, 2, '#c8a8ff', 1], [11, 6, 2, 2, '#c8a8ff', 1], [8, 10, 4, 1, o],
    [0, 12, 3, 7, bone], [16, 12, 3, 7, bone],
  ];
  // Old Gnasher's head (src/bosses/gnasher.ts), jaw wide open
  const iron = '#5a6a78', lite = '#9ab0c0';
  const GNASHER = [
    [0, 0, 24, 11, o], [1, 1, 22, 9, iron], [1, 1, 22, 2, lite], [16, -2, 6, 3, o],
    [2, 15, 20, 7, o], [3, 16, 18, 4, '#4a5866'], [1, 11, 21, 4, '#2a0a10'],
    ...[1, 4, 7, 10, 13, 16].flatMap((i) => [[i, 10, 2, 2, '#f4ecd8'], [i + 1, 14, 2, 2, '#f4ecd8']]),
    [5, 3, 5, 5, o], [6, 4, 3, 3, '#ffe27a', 1], [6, 5, 1, 2, o],
  ];
  // a saw (src/cutscenes.ts' saw station): rings of teeth round a hub
  function saw(r = 1) {
    const b = builder();
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      for (const rr of [0.35, 0.65, 0.95]) b.box(Math.cos(a) * rr * r - 0.08, Math.sin(a) * rr * r - 0.08, -0.06, 0.16, 0.16, 0.12, rr > 0.9 ? '#d8b088' : '#a8754f', 0.1);
      if (k % 2) b.box(Math.cos(a) * 1.1 * r - 0.07, Math.sin(a) * 1.1 * r - 0.07, -0.05, 0.14, 0.14, 0.1, '#d8b088', 0);
    }
    b.box(-0.2, -0.2, -0.1, 0.4, 0.4, 0.2, '#2a1a14', 0);
    return b.mesh();
  }

  // ---- the scene
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0912');
  scene.fog = new THREE.Fog(0x0c0912, 22, 46);
  scene.add(new THREE.HemisphereLight(0x8a7ab8, 0x1a1020, 0.7));
  const key = new THREE.DirectionalLight(0xfff0dc, 0.9); key.position.set(8, 12, 16); scene.add(key);
  const rim = new THREE.PointLight(0xff5a2a, 3, 26, 1.2); rim.position.set(-4, 5, -7); scene.add(rim);

  // the 2D title is laid over the render (TITLE below): its letters' tops sit about here
  const TOP = 2.2;
  // a camera a little to the right and above, looking up at the chase
  const cam = new THREE.PerspectiveCamera(24, W / H, 0.1, 300);
  cam.position.set(4.5, 5.6, 22); cam.lookAt(1.0, 3.4, -1.5); cam.updateMatrixWorld();
  // the world point at depth z under banner pixel (sx, sy) of 1440 x 480: places things by where they land on screen
  const at = (sx, sy, z) => {
    const v = new THREE.Vector3(sx / 720 - 1, 1 - sy / 240, 0.5).unproject(cam).sub(cam.position);
    return cam.position.clone().add(v.multiplyScalar((z - cam.position.z) / v.z));
  };
  const put = (obj, sx, sy, z, s = 1, tilt = 0, yaw = 0) => { obj.position.copy(at(sx, sy, z)); obj.scale.setScalar(s); obj.rotation.set(0, yaw, tilt); scene.add(obj); return obj; };

  // the knights, on the run across BAITER: blue hopping off the A, red mid-leap ahead, both looking back
  const blue = knight(BLUE, -2); blue.position.set(3.9, TOP + 0.35, -0.7); blue.rotation.set(0, 1.0, -0.15); blue.scale.set(1.6, 1.45, 1.6); scene.add(blue);
  const red = knight(RED, 2.5); red.position.set(7.6, TOP + 1.7, -0.7); red.rotation.set(0, 0.85, -0.3); red.scale.set(1.5, 1.8, 1.5); scene.add(red);
  // speed streaks and sweat
  const fx = builder();
  for (const [x, y, l] of [[5.2, TOP + 2.6, 1.6], [5.6, TOP + 3.1, 1.0], [5.9, TOP + 2.2, 0.7], [1.6, TOP + 0.9, 1.4], [2.0, TOP + 1.4, 0.8]]) fx.box(x, y, -0.6, l, 0.05, 0.05, '#f4ecd8', 0);
  for (const [x, y] of [[7.0, TOP + 4.1], [6.7, TOP + 3.8], [3.3, TOP + 2.4]]) fx.box(x, y, -0.5, 0.14, 0.14, 0.14, '#9bdcff', 0);
  scene.add(fx.mesh(GLOW));

  // the bosses, huge, coming from the left, each with room of its own
  const under = sprite(UNDERTAKER, 0.14, 0.9, 21, 39); under.position.set(-13.2, 2.6, -6); under.rotation.set(0, 0.35, 0.08); scene.add(under);
  const orb = builder(); orb.box(-0.35, -0.35, -0.35, 0.7, 0.7, 0.7, '#c8a8ff', 0); orb.box(-0.22, -0.22, -0.22, 0.44, 0.44, 0.9, '#ffffff', 0);
  const orbM = orb.mesh(GLOW); orbM.position.set(-11.0, 5.9, -5.5); scene.add(orbM);
  const soul = new THREE.PointLight(0xa77bff, 2.2, 10, 1.4); soul.position.set(-11.0, 5.9, -4.3); scene.add(soul);
  const warden = sprite(WARDEN, 0.15, 1.3, 33, 39); warden.position.set(-8.0, 0.3, -3.6); warden.rotation.set(0, 0.25, -0.1); scene.add(warden);
  const hal = builder();   // its halberd, raised high
  hal.box(-0.07, 0, -0.07, 0.14, 5.2, 0.14, '#6b4a2b', 0); hal.box(-0.1, 4.1, -0.12, 1.2, 1.0, 0.24, hi, 0); hal.box(0.1, 4.25, -0.13, 0.8, 0.65, 0.26, '#e8e4f0', 0); hal.box(-0.06, 5.2, -0.06, 0.12, 0.6, 0.12, hi, 0);
  const halberd = hal.mesh(); halberd.position.set(-6.4, 2.8, -3.0); halberd.rotation.set(0, 0, 0.35); scene.add(halberd);
  // the Mimic (the chest from the ending, plus its bat wings and tongue), flying over the middle, lid flung open
  const mim = new THREE.Group(); mim.position.set(-2.6, 4.5, -4.8); mim.rotation.set(0.25, 0.4, -0.15); mim.scale.setScalar(1.4); scene.add(mim);
  const cb = builder(); cb.box(-1, 0, -0.7, 2, 1, 1.4, '#8a5a2b', 0.1); cb.box(-1.02, 0.1, -0.72, 2.04, 0.15, 1.44, '#d8a428', 0); cb.box(-1.02, 0.8, -0.72, 2.04, 0.15, 1.44, '#d8a428', 0);
  for (let i = 0; i < 8; i++) cb.box(-0.9 + i * 0.25, 1, 0.45, 0.12, 0.22, 0.12, '#f4ecd8', 0);
  mim.add(cb.mesh());
  for (const s of [-1, 1]) {   // bat wings: a bone along the top edge rising outward, a scalloped membrane under it
    const wb = builder();
    for (let c = 0; c < 13; c++) {
      const x = s < 0 ? -(c + 1) * 0.2 : c * 0.2, top = 0.15 + c * 0.09, h = 1.05 - c * 0.055 - (c % 4 === 3 ? 0.3 : c % 4 === 2 ? 0.12 : 0);
      wb.box(x, top - h, -0.1, 0.2, h, 0.12, '#4a1024', 0.06);
      wb.box(x, top, -0.12, 0.2, 0.13, 0.16, '#e8dcc0', 0);
    }
    const wing = wb.mesh(); wing.position.set(s, 0.85, -0.3); mim.add(wing);
  }
  const inner = builder(); inner.box(-0.9, 0.9, -0.6, 1.8, 0.1, 1.2, '#2a0606', 0); mim.add(inner.mesh(GLOW));
  const lid = new THREE.Group(); lid.position.set(0, 1, -0.7); lid.rotation.x = -0.95; mim.add(lid);
  const lb = builder(); lb.box(-1, 0, 0, 2, 0.6, 1.4, '#8a5a2b', 0.1); lb.box(-1.02, 0.25, -0.02, 2.04, 0.15, 1.44, '#d8a428', 0); lb.box(-0.15, 0.1, 1.38, 0.3, 0.35, 0.06, '#ffd23f', 0);
  for (let i = 0; i < 8; i++) lb.box(-0.9 + i * 0.25, -0.22, 1.15, 0.12, 0.22, 0.12, '#f4ecd8', 0);
  lid.add(lb.mesh());
  const eyes = builder(); for (const ex of [-0.55, 0.3]) eyes.box(ex, 0.25, 1.39, 0.25, 0.22, 0.05, '#ffe27a', 0); lid.add(eyes.mesh(GLOW));
  const tg = builder();   // the tongue, lashing out toward the knights
  for (let i = 0; i < 18; i++) { const k = i / 17; tg.box(0.2 + k * 3.6, 0.95 + Math.sin(k * Math.PI) * 0.6 - k * 1.5, 0.2 + k * 0.5, 0.3, 0.22, 0.3, i % 3 ? '#e0607a' : '#f4a0b0', 0); }
  mim.add(tg.mesh());
  // Gnasher lunges over the gap between the words, jaw wide, its saw-chain body trailing back along the letters
  const gn = sprite(GNASHER, 0.17, 1.6, 24, 18); gn.position.set(0.9, TOP + 0.85, -2.2); gn.rotation.set(0, 0.25, 0.12); scene.add(gn);
  [[-1.6, TOP + 0.85, -2.7, 0.7], [-2.9, TOP + 0.55, -3.0, 0.62], [-4.0, TOP + 0.15, -3.3, 0.54]].forEach(([x, y, z, r], i) => { const s = saw(r); s.position.set(x, y, z); s.rotation.set(0, 0.2, i * 0.4); scene.add(s); });

  // the mobs (src/mobs.ts, src/bosses/warden.ts' archers, the bat fx sheet): flat art-pixel rects, facing right,
  // any origin (mob() finds the bounds), feet at y = 0
  const mob = (rects, u, depth, flip = false) => {
    const x0 = Math.min(...rects.map((q) => q[0])), y0 = Math.min(...rects.map((q) => q[1]));
    const w = Math.max(...rects.map((q) => q[0] + q[2])) - x0, h = Math.max(...rects.map((q) => q[1] + q[3])) - y0;
    return sprite(rects.map(([x, y, ...q]) => [x - x0, y - y0, ...q]), u, depth, w, h, flip);
  };
  const gl = -6, gt = -14, GOBLIN = [
    [gl - 3, gt + 2, 3, 2, o], [gl - 2, gt + 2, 2, 1, '#6cb82a'], [gl + 11, gt + 2, 3, 2, o], [gl + 11, gt + 2, 2, 1, '#6cb82a'],
    [gl - 1, gt, 13, 13, o], [gl, gt + 1, 11, 5, '#4f8a2a'], [gl + 1, gt + 1, 9, 3, '#6cb82a'],
    [gl + 4, gt + 3, 2, 2, '#ffe27a', 1], [gl + 8, gt + 3, 2, 2, '#ffe27a', 1], [gl + 5, gt + 3, 1, 2, o], [gl + 9, gt + 3, 1, 2, o],
    [gl, gt + 6, 11, 6, '#5a3820'], [gl + 1, gt + 6, 9, 2, '#7a4e2c'], [gl, gt + 10, 11, 1, '#2a180c'],
    [gl + 1, -2, 3, 2, o], [gl + 7, -2, 3, 2, o],
    [gl + 11, gt + 8, 2, 2, '#6b4222'], [gl + 12, gt + 6, 3, 2, '#c8c4d0'], [gl + 14, gt + 5, 2, 1, '#ffffff'],
  ];
  const sw = 11, sl = -6, st = -12, SLIME = [   // mid-hop: tall and narrow
    [sl + 1, st - 1, sw - 2, 1, o], [sl, st, sw, 1, o], [sl - 1, st + 1, sw + 2, 11, o], [sl, 0, sw, 1, o],
    [sl, st + 1, sw, 11, '#247a38'], [sl + 1, st, sw - 2, 10, '#4ed65c'], [sl + 2, st + 1, 4, 2, '#a8ff8a'], [sl + 2, st + 3, 1, 2, '#a8ff8a'],
    [sl + 4, st + 4, 2, 2, o], [sl + sw - 4, st + 4, 2, 2, o], [sl + 4, st + 3, 2, 1, '#184d24'], [sl + sw - 4, st + 3, 2, 1, '#184d24'],
  ];
  const wood = '#6b4a2b', str = '#c8c4d0', SKELETON = [   // a skeleton archer, string drawn, arrow nocked
    [2, 0, 7, 6, o], [3, 1, 5, 4, bone], [6, 2, 1, 2, o], [5, 4, 1, 1, o],
    [3, 6, 5, 6, o], [4, 7, 3, 1, bone], [4, 9, 3, 1, bone], [5, 6, 1, 6, '#a89c88'],
    [3, 12, 2, 3, o], [6, 12, 2, 3, o], [4, 12, 1, 3, bone], [6, 12, 1, 3, bone],
    [9, 1, 3, 11, o], [10, 2, 1, 1, wood], [11, 3, 1, 7, wood], [10, 10, 1, 1, wood],
    [6, 3, 1, 3, str], [6, 7, 1, 3, str], [6, 6, 1, 1, str], [7, 6, 3, 1, bone], [6, 6, 8, 1, wood], [13, 5, 2, 3, str],
  ];
  const BAT = [];   // wings up in a V, finger tips along the top, a glowing body between
  [[0, 0, 3], [1, 1, 5], [2, 0, 6], [3, 2, 7], [4, 3, 8], [5, 4, 8]].forEach(([k, t0, b0]) => {
    for (const x of [k, 16 - k]) { BAT.push([x, t0, 1, b0 - t0, o]); if (b0 - t0 > 2) BAT.push([x, t0 + 1, 1, b0 - t0 - 2, k % 2 ? '#5b3f66' : '#3a2645']); }
  });
  BAT.push([6, 4, 5, 7, o], [6, 3, 1, 2, o], [10, 3, 1, 2, o], [7, 5, 3, 5, '#b8385a'], [8, 8, 1, 2, '#ff7a9a', 1], [7, 6, 1, 1, '#ffe27a', 1], [9, 6, 1, 1, '#ffe27a', 1], [7, 11, 1, 1, o], [9, 11, 1, 1, o]);
  const U = V * 1.5;   // mobs a touch bigger than life, like the knights
  // from behind, in the top-left corner: a goblin leaping in over a slime
  put(mob(GOBLIN, U, 0.8), 95, 205, -7, 1.1, 0.25);
  put(mob(SLIME, U, 0.9), 75, 285, -6, 1.2, -0.1);
  // a slime bouncing up behind the saws
  put(mob(SLIME, U, 0.8), 505, 225, -6, 0.9, 0.2);
  // skeleton archers on a floating ledge, top right, drawing on the knights; an arrow already on its way
  const ledge = builder(); ledge.box(-2.2, -0.7, -0.6, 4.4, 0.7, 1.2, '#4a4352', 0.08); ledge.box(-2.2, -0.15, -0.6, 4.4, 0.15, 1.2, '#6d6578', 0); ledge.box(-1.4, -1.1, -0.5, 2.6, 0.4, 1.0, '#3a3442', 0);
  put(ledge.mesh(), 1300, 150, -8);
  put(mob(SKELETON, U, 0.5, true), 1250, 150, -8, 1.1, 0.15);
  put(mob(SKELETON, U, 0.5, true), 1360, 150, -8, 1.1, 0.25);
  const ar = builder(); ar.box(-0.6, -0.03, -0.03, 1.2, 0.06, 0.06, wood, 0); ar.box(0.6, -0.08, -0.08, 0.2, 0.16, 0.16, str, 0); ar.box(-0.75, -0.08, -0.04, 0.2, 0.16, 0.08, bone, 0);
  put(ar.mesh(), 1165, 175, -5, 1, Math.PI + 0.35);
  // bats swarming over the top, overtaking
  for (const [sx, sy, z, s, tilt] of [[55, 100, -6, 1.3, 0.2], [330, 72, -7, 1.1, -0.2], [890, 80, -6, 1.3, -0.25], [995, 112, -5, 1.1, 0.15], [1165, 74, -7, 1.2, -0.1]]) put(mob(BAT, U, 0.3), sx, sy, z, s, tilt);

  if (night) {
    // a night over the mountains, as on the title screen (src/cutscenes.ts castleWorld), and the rampart the chase runs
    // along. Sky pieces use SKY (no fog) and carry their own haze in their colours
    const SKY = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
    scene.fog = new THREE.Fog(0x161030, 24, 62);
    const moonLight = new THREE.DirectionalLight(0xb0a8ff, 0.45); moonLight.position.set(40, 25, 0); scene.add(moonLight);
    const mix = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), Math.min(1, Math.max(0, k)));
    // the sky: violet at the horizon (eye level, y 5.6), indigo above, near black at the top; a red glow low behind the bosses
    const sg = new THREE.PlaneGeometry(320, 140, 160, 70), sp = sg.attributes.position, sc = [], glow = at(260, 190, -110);
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i) - 15, y = sp.getY(i) - 5, up = (y - 5.6) / 26;
      const c = mix('#3a2552', '#1c1c39', up * 2.5).lerp(new THREE.Color('#090714'), Math.max(0, up - 0.4) / 0.6);
      const k = Math.max(0, 1 - Math.hypot(x - glow.x, (y - glow.y) * 1.8) / 55);
      c.lerp(new THREE.Color('#8a2a1a'), k * k * 0.85); sc.push(c.r, c.g, c.b);
    }
    sg.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
    const skyM = new THREE.Mesh(sg, SKY); skyM.position.set(-15, -5, -110); scene.add(skyM);
    // the moon, top right, with two rings of haze, lit from the upper right
    const mb = builder(), mc = at(1300, 85, -100), R = 6, q = 0.5;
    const craters = [[1.6, 1.4, 1.3], [-2.3, -0.6, 1.0], [0.4, -2.8, 0.9], [-0.9, 2.7, 0.6], [3.2, -1.6, 0.5]];
    for (let y = -R * 1.7; y < R * 1.7; y += q) for (let x = -R * 1.7; x < R * 1.7; x += q) {
      const cx = x + q / 2, cy = y + q / 2, d = Math.hypot(cx, cy);
      let c = null, z = 0;
      if (d < R) c = craters.some(([a, b, r]) => Math.hypot(cx - a, cy - b) < r) ? '#d8ccb4' : cx + cy < -R * 0.95 ? '#c0b49c' : '#f4ecd8';
      else if (d < R * 1.3) { c = '#34305e'; z = -0.5; } else if (d < R * 1.65) { c = '#25214a'; z = -1; }
      if (c) mb.box(mc.x + x, mc.y + y, mc.z + z, q, q, 0.4, c, 0);
    }
    scene.add(mb.mesh(SKY));
    // stars, thicker toward the top, none on the moon
    const st = builder();
    for (let i = 0; i < 260; i++) {
      const sx = rnd() * 1440, sy = 150 * rnd() ** 1.4, big = rnd() < 0.12;
      if (Math.hypot(sx - 1300, sy - 85) < 110) continue;
      const p = at(sx, sy, -105), z = big ? 0.5 : 0.3;
      st.box(p.x, p.y, p.z, z, z, 0.2, big ? '#ffffff' : rnd() < 0.5 ? '#c8c0e8' : '#8a80b8', 0);
      if (big && rnd() < 0.5) for (const [dx, dy] of [[-z, 0], [z, 0], [0, -z], [0, z]]) st.box(p.x + dx, p.y + dy, p.z, z, z, 0.2, '#8a80b8', 0);
    }
    scene.add(st.mesh(SKY));
    // long thin clouds, lit along the top: one across the moon, one high in the middle, one behind the Undertaker
    const cl = builder();
    for (const [sx, sy, len] of [[1330, 120, 34], [700, 48, 40], [140, 150, 36]]) {
      const c = at(sx, sy, -85);
      for (let x = -len / 2; x < len / 2; x += 0.8) {
        const e = 1 - Math.abs(x) / (len / 2), h = (0.6 + e * 1.6) * (0.7 + 0.3 * Math.sin(x * 0.9) ** 2), y = c.y + Math.sin(x * 0.35) * 0.4;
        cl.box(c.x + x, y - h / 2, c.z, 0.8, h, 0.4, '#1e1834', 0);
        cl.box(c.x + x, y + h / 2 - 0.35, c.z + 0.1, 0.8, 0.35, 0.4, '#3c3264', 0);
      }
    }
    scene.add(cl.mesh(SKY));
    // two ridges of sharp peaks (triangle waves): the far one hazy and moonlit, the near one dark
    const ridges = builder(), tri = (v) => 1 - Math.abs((((v % 2) + 2) % 2) - 1);
    for (const [z, base, amp, body, top, step] of [[-80, 4.5, 6, '#2e2350', '#4a3c72', 1], [-60, 1.5, 4.5, '#110b1e', '#2a2040', 0.8]]) {
      for (let x = -95; x < 85; x += step) {
        const h = base + amp * (tri(x * 0.045 - z * 0.01) + 0.45 * tri(x * 0.13 + 1) + 0.15 * tri(x * 0.4 + 2));
        ridges.box(x, -25, z, step, h + 25, 1, body, 0); ridges.box(x, h - 0.5, z + 0.1, step, 0.5, 1, top, 0);
      }
    }
    scene.add(ridges.mesh(SKY));
    // the rampart: flagstones over dark mortar, a crenellated parapet at the back, moss in the cracks
    const fl = builder(), stones = ['#2e2938', '#363040', '#3c3548', '#322c3c'], g = 0.06;
    fl.box(-26, -0.5, -12, 54, 0.46, 20, '#16121c', 0);
    for (let z = -12; z < 8; z += 0.9) for (let x = -26 + rnd() * 0.8; x < 28;) {
      const w = 0.9 + rnd() * 0.8;
      fl.box(x + g, -0.4, z + g, w - 2 * g, 0.4 + (rnd() - 0.5) * 0.04, 0.9 - 2 * g, stones[Math.floor(rnd() * 4)], 0.12);
      if (rnd() < 0.05) fl.box(x + w - 0.2, 0, z + 0.1, 0.16, 0.05, 0.3, rnd() < 0.5 ? '#2f4a2a' : '#3f6a32', 0);
      x += w;
    }
    for (let y = 0; y < 1; y += 0.5) for (let x = -30 + (y ? 0.5 : 0); x < 34; x += 1) fl.box(x + 0.03, y + 0.03, -12.9, 0.94, 0.44, 0.9, rnd() < 0.15 ? '#3a3442' : '#4a4352', 0.08);
    fl.box(-30, 1, -12.95, 64, 0.12, 1, '#6d6578', 0);
    for (let x = -30; x < 34; x += 1.8) fl.box(x, 1.12, -12.9, 1, 0.75, 0.9, '#5a5266', 0.08);
    scene.add(fl.mesh());
    // a brazier in each bottom corner (iron bowl on legs, the fire in three layers) lighting the stones round it
    const onFloor = (sx, sy) => { const v = new THREE.Vector3(sx / 720 - 1, 1 - sy / 240, 0.5).unproject(cam).sub(cam.position); return cam.position.clone().add(v.multiplyScalar(-cam.position.y / v.y)); };
    for (const sx of [115, 1325]) {
      const br = builder(), fire = builder(), p = onFloor(sx, 458);
      for (const [lx, lz] of [[-0.35, -0.3], [0.27, -0.3], [-0.04, 0.3]]) br.box(lx, 0, lz, 0.08, 0.95, 0.08, '#2a2a32', 0);
      br.box(-0.45, 0.9, -0.45, 0.9, 0.3, 0.9, '#3a3a44', 0); br.box(-0.5, 1.15, -0.5, 1.0, 0.1, 1.0, '#5a5a66', 0);
      fire.box(-0.38, 1.2, -0.38, 0.76, 0.06, 0.76, '#ff4a1a', 0);
      fire.box(-0.32, 1.25, -0.3, 0.64, 0.55, 0.6, '#cc3a1a', 0); fire.box(-0.18, 1.7, -0.15, 0.3, 0.35, 0.3, '#cc3a1a', 0); fire.box(0.08, 1.6, -0.1, 0.18, 0.4, 0.2, '#cc3a1a', 0);
      fire.box(-0.22, 1.25, -0.18, 0.44, 0.6, 0.5, '#ff8a2a', 0); fire.box(-0.1, 1.75, -0.08, 0.18, 0.3, 0.2, '#ff8a2a', 0);
      fire.box(-0.11, 1.25, -0.02, 0.22, 0.4, 0.4, '#ffe27a', 0);
      for (let i = 0; i < 6; i++) fire.box((rnd() - 0.5) * 0.8, 2.1 + rnd() * 1.2, (rnd() - 0.5) * 0.4, 0.08, 0.08, 0.08, rnd() < 0.5 ? '#ff8a2a' : '#ffd23f', 0);
      const gp = group(br.mesh(), fire.mesh(GLOW)); gp.position.set(p.x, 0, p.z); gp.scale.setScalar(1.2); scene.add(gp);
      const fl2 = new THREE.PointLight(0xff8a2a, 3, 9, 1.6); fl2.position.set(p.x, 1.9, p.z + 0.3); scene.add(fl2);
    }
  } else {
    // a stone floor the title stands on, and a red glow far behind the bosses
    const fl = builder();
    for (let x = -20; x < 22; x++) for (let z = -12; z < 6; z++) fl.box(x, -1, z, 1, 1, 1, rnd() < 0.25 ? '#1a1420' : '#231b2c', 0.15);
    scene.add(fl.mesh());
    const sky = new THREE.PlaneGeometry(120, 50, 60, 25), sc = [], glowAt = new THREE.Vector2(-5, 7);
    for (let i = 0; i < sky.attributes.position.count; i++) {
      const k = Math.max(0, 1 - new THREE.Vector2(sky.attributes.position.getX(i), sky.attributes.position.getY(i)).distanceTo(glowAt) / 34);
      const c = new THREE.Color('#0c0912').lerp(new THREE.Color('#6a1a1a'), k * k);
      sc.push(c.r, c.g, c.b);
    }
    sky.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
    const skyM = new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })); skyM.position.set(0, 8, -40); scene.add(skyM);

  }

  // embers rising behind everything
  const em = builder();
  for (let i = 0; i < 34; i++) em.box(-14 + rnd() * 28, rnd() * 9, -9 - rnd() * 6, 0.09, 0.09, 0.09, rnd() < 0.5 ? '#ff8a2a' : '#ffd23f', 0);
  scene.add(em.mesh(GLOW));

  renderer.setRenderTarget(target); renderer.render(scene, cam);
  renderer.setRenderTarget(null); renderer.render(post, postCam);

  const big = document.createElement('canvas'); big.width = W * 3; big.height = H * 3;
  const bx = big.getContext('2d'); bx.imageSmoothingEnabled = false; bx.drawImage(canvas, 0, 0, W * 3, H * 3);
  return canvas.toDataURL('image/png');
}

// the 2D title over the render, at 1440 x 480: the same markup as the design canvas's artboard (its colour is a prop there).
// 144px is 9 screen pixels per font pixel, 3 per art pixel: on the render's grid
const sh = (d, c, dy = 0) => [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, d], [d, -d], [-d, -d]].map(([x, y]) => `${x}px ${y + dy}px 0 ${c}`);
const TAG = `<p style="position: absolute; left: 0; top: 414px; width: 1440px; margin: 0; text-align: center; font-size: 32px; line-height: 1; color: #e8dcc0; text-shadow: ${sh(3, '#0c080c').join(', ')}">a platformer that does not like you.</p>`;
export const TITLE = `<h1 style="position: absolute; left: 0; top: 256px; width: 1440px; margin: 0; text-align: center; font-size: 144px; line-height: 1; font-weight: normal; color: #e0453a; text-shadow: ${[...sh(9, '#0c080c'), ...sh(9, '#5a1420', 18)].join(', ')}">MASTER BAITER</h1>`;

const { url, close } = await serve(root);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await b.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
// an empty page on the repo's server, so three.js and the font load from node_modules/ and public/
await page.route('**/banner.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>' }));
await page.goto(url.replace(/index\.html$/, 'banner.html'));
const shot = await page.evaluate(render, look === 'night');
writeFileSync(out, Buffer.from(shot.split(',')[1], 'base64'));
await page.setViewportSize({ width: 1440, height: 480 });
await page.setContent(`<!doctype html><style>@font-face{font-family:BoldPixels;src:url(${new URL('/public/assets/fonts/BoldPixels.ttf', url)})}body{margin:0}</style>
  <div style="position: relative; width: 1440px; height: 480px; overflow: hidden; font-family: BoldPixels; color: #e8dcc0">
  <img src="${shot}" style="position: absolute; width: 1440px; height: 480px; image-rendering: pixelated">${TITLE}${TAG}</div>`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out.replace(/\.png$/, '') + '@3x.png' });
if (errors.length) console.log(errors.join('\n'));
await b.close();
close();
