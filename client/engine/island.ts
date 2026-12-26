// "Island Run": an original open-world game look for the stage screen, through five places in Sri Lanka, with a
// game-style overlay of its own design. It also has a comic look: ink outlines, flat colour and halftone dots.
// The places change every few bars and on each drop. Everything is drawn in code: no models, no network.
//
// Flashing: the drop cuts to another camera and shows a word; nothing fills the screen with light.
import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const GOOG = ['#4285f4', '#ea4335', '#fbbc04', '#34a853'], GHEX = [0x4285f4, 0xea4335, 0xfbbc04, 0x34a853];
let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <X>(a: readonly X[]): X => a[Math.floor(rnd() * a.length)];
const std = (o: T.MeshStandardMaterialParameters) => new T.MeshStandardMaterial(o);
const basic = (o: T.MeshBasicMaterialParameters) => new T.MeshBasicMaterial({ toneMapped: false, ...o });
function mesh(g: T.BufferGeometry, m: T.Material | T.Material[], x = 0, y = 0, z = 0) { const o = new T.Mesh(g, m); o.position.set(x, y, z); return o; }
function tex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!, w, h);
  const t = new T.CanvasTexture(c); if (srgb) t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; t.wrapS = t.wrapT = T.RepeatWrapping; return t;
}

/** An original DevFest wordmark in the four Google colours. */
export function devfestMark(g: CanvasRenderingContext2D, x: number, y: number, size: number, light = true) {
  g.save(); g.translate(x, y); g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = `900 ${size}px Arial Black, Arial, sans-serif`; let cx = 0;
  g.fillStyle = GOOG[0]; g.fillText('<', cx, 0); cx += g.measureText('<').width + size * 0.05;
  [...'DevFest'].forEach((ch, i) => { g.fillStyle = i === 0 ? GOOG[0] : i === 3 ? GOOG[1] : light ? '#ffffff' : '#202124'; g.fillText(ch, cx, 0); cx += g.measureText(ch).width; });
  g.fillStyle = GOOG[3]; g.fillText('/>', cx + size * 0.05, 0); g.restore();
}

/* ---------------- shared pieces ---------------- */
const FROND = tex(512, 128, (g, w, h) => {
  g.clearRect(0, 0, w, h); g.strokeStyle = '#6b5a2a'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  for (let x = 6; x < w - 4; x += 7) {
    const len = (h / 2 - 4) * Math.sin(Math.PI * Math.min(1, (x / w) * 1.15)) * (0.85 + rnd() * 0.2);
    for (const s of [-1, 1]) { g.strokeStyle = rnd() < 0.15 ? '#7a7a2a' : '#4f8a2a'; g.lineWidth = 4; g.beginPath(); g.moveTo(x, h / 2); g.quadraticCurveTo(x + 6, h / 2 + s * len * 0.5, x + 20, h / 2 + s * len); g.stroke(); }
  }
});
const BARK = tex(64, 256, (g, w, h) => { g.fillStyle = '#6e5b45'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 10) { g.fillStyle = `rgba(30,20,10,${0.35 + rnd() * 0.3})`; g.fillRect(0, y, w, 3); } });
function palm(h = 9, lean = 1.2) {
  const p = new T.Group(), curve = new T.QuadraticBezierCurve3(new T.Vector3(0, 0, 0), new T.Vector3(lean * 0.2, h * 0.55, 0), new T.Vector3(lean, h, 0));
  const bark = std({ map: BARK, roughness: 0.95 }), N = 8;
  for (let i = 0; i < N; i++) {
    const a = curve.getPoint(i / N), b = curve.getPoint((i + 1) / N), r0 = 0.24 - i * 0.014, seg = mesh(new T.CylinderGeometry(r0 - 0.014, r0, a.distanceTo(b) * 1.04, 8), bark);
    seg.position.copy(a).lerp(b, 0.5); seg.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize()); p.add(seg);
  }
  const top = curve.getPoint(1), fm = std({ map: FROND, alphaTest: 0.45, side: T.DoubleSide, roughness: 0.8 });
  for (let i = 0; i < 12; i++) {
    const L = 3.4 + rnd() * 1.2, g = new T.PlaneGeometry(L, 1.1, 8, 1); g.translate(L / 2, 0, 0);
    const pos = g.attributes.position; for (let v = 0; v < pos.count; v++) { const x = pos.getX(v); pos.setZ(v, -0.14 * x * x + 0.35 * x); }
    g.rotateX(-Math.PI / 2 + 0.25); g.computeVertexNormals();
    const f = new T.Mesh(g, fm); f.position.copy(top); f.rotation.set(0, (i / 12) * Math.PI * 2 + rnd() * 0.3, 0); f.rotateZ(0.35 + rnd() * 0.4 - (i % 3 === 0 ? 0.5 : 0)); p.add(f);
  }
  return p;
}
function wheel(r = 0.3, w = 0.18) {
  const g = new T.Group(), tire = mesh(new T.TorusGeometry(r * 0.78, r * 0.26, 8, 20), std({ color: 0x151515, roughness: 0.9 })); tire.rotation.y = Math.PI / 2; g.add(tire);
  const rim = mesh(new T.CylinderGeometry(r * 0.55, r * 0.55, w, 14), std({ color: 0xb8bcc4, metalness: 0.9, roughness: 0.3 })); rim.rotation.z = Math.PI / 2; g.add(rim); return g;
}
function signTex(top: string, sub: string, col: string) {
  return tex(512, 128, (g, w, h) => {
    g.fillStyle = '#0d0d12'; g.fillRect(0, 0, w, h); g.strokeStyle = col; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = col; g.font = 'bold 54px Arial Black, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(top, w / 2, h * 0.42, w - 40); g.font = '28px sans-serif'; g.fillText(sub, w / 2, h * 0.8);
  });
}
function billboard(v: number) {
  return tex(768, 288, (g, w, h) => {
    g.fillStyle = '#0b0f1a'; g.fillRect(0, 0, w, h); GOOG.forEach((c, i) => { g.fillStyle = c; g.fillRect((i * w) / 4, h - 14, w / 4, 14); });
    if (v === 0) { devfestMark(g, 40, 105, 92); g.fillStyle = '#fff'; g.font = 'bold 44px Arial'; g.fillText('SRI LANKA 2026', 48, 215); }
    else if (v === 1) { g.fillStyle = '#fff'; g.font = '900 60px Arial Black, Arial'; g.fillText('CHECK-IN OPEN', 40, 100); g.fillStyle = GOOG[2]; g.font = 'bold 46px Arial'; g.fillText('Event starts 1:00 PM', 40, 180); devfestMark(g, 430, 245, 40); }
    else { g.fillStyle = GOOG[3]; g.font = '900 54px Arial Black, Arial'; g.fillText('Build. Learn. Share.', 40, 110); devfestMark(g, 40, 205, 70); }
  });
}
/** LED screens that cycle DevFest messages on the beat. */
class Screens {
  list: { g: CanvasRenderingContext2D; t: T.CanvasTexture }[] = [];
  make(w: number, h: number) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
    this.list.push({ g: c.getContext('2d')!, t }); return new T.Mesh(new T.PlaneGeometry(w, h), basic({ map: t }));
  }
  draw(time: number, beat: number, sub: string) {
    const w = 640, h = 360, k = Math.floor(time / 5) % 3, pulse = Math.exp(-(((beat % 1) + 1) % 1) * 6);
    for (const { g, t } of this.list) {
      g.fillStyle = '#05070d'; g.fillRect(0, 0, w, h);
      GOOG.forEach((c, i) => { g.fillStyle = c; g.globalAlpha = 0.25 + pulse * 0.4; g.fillRect(0, i * (h / 4), w * (0.3 + 0.7 * (((beat * 0.25 + i * 0.25) % 1 + 1) % 1)), h / 4); }); g.globalAlpha = 1;
      g.fillStyle = 'rgba(5,7,13,0.55)'; g.fillRect(0, 0, w, h); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      if (k === 0) { devfestMark(g, 60, 150, 96); g.fillStyle = '#fff'; g.font = 'bold 46px Arial'; g.fillText('SRI LANKA 2026', 70, 255); }
      else if (k === 1) { g.fillStyle = '#fff'; g.font = '900 64px Arial Black, Arial'; g.fillText('CHECK-IN', 60, 140); g.fillText('IS OPEN', 60, 215); g.fillStyle = GOOG[2]; g.font = 'bold 34px Arial'; g.fillText(sub, 62, 285, 520); }
      else { g.fillStyle = '#fff'; g.font = 'bold 54px Arial'; g.fillText('Google Developer', 60, 140); g.fillText('Groups Sri Lanka', 60, 205); devfestMark(g, 60, 280, 54); }
      t.needsUpdate = true;
    }
  }
}
function lotusTower(s = 1) {
  const t = new T.Group(), prof: T.Vector2[] = []; for (let i = 0; i <= 20; i++) prof.push(new T.Vector2(3.2 - i * 0.1, i * 12));
  t.add(mesh(new T.LatheGeometry(prof, 24), std({ color: 0x9a8fb4, roughness: 0.4, metalness: 0.3, emissive: 0x3a1f66, emissiveIntensity: 0.6 })));
  for (let i = 1; i < 20; i++) t.add(mesh(new T.TorusGeometry(3.25 - i * 0.1, 0.16, 6, 32).rotateX(Math.PI / 2), basic({ color: GHEX[i % 4] }), 0, i * 12, 0));
  const bud: T.Vector2[] = []; for (let i = 0; i <= 16; i++) { const a = i / 16; bud.push(new T.Vector2(Math.sin(a * Math.PI) * 13 * (1 - a * 0.35), a * 30)); }
  t.add(mesh(new T.LatheGeometry(bud, 32), std({ color: 0x6b3fa0, emissive: 0xb04fff, emissiveIntensity: 1.6, roughness: 0.3 }), 0, 238, 0));
  t.add(mesh(new T.CylinderGeometry(0.6, 1.4, 60, 8), basic({ color: 0xffffff }), 0, 296, 0));
  t.scale.setScalar(s); return t;
}
function bunting(width: number, y: number) {
  const g = new T.Group(); for (let i = 0; i < 24; i++) { const x = -width / 2 + (i / 23) * width, f = mesh(new T.ConeGeometry(0.22, 0.5, 3), std({ color: GHEX[i % 4], emissive: GHEX[i % 4], emissiveIntensity: 0.6 }), x, y - Math.sin((i / 23) * Math.PI) * 1.2, 0); f.rotation.z = Math.PI; g.add(f); }
  return g;
}
function tuktuk(color: number, hero: boolean) {
  const t = new T.Group(), paint = new T.MeshPhysicalMaterial({ color, metalness: 0.3, roughness: 0.25, clearcoat: 1 }), black = std({ color: 0x0e0e10, roughness: 0.55 }), chrome = std({ color: 0xdddddd, metalness: 1, roughness: 0.15 });
  t.add(mesh(new RoundedBoxGeometry(1.3, 0.55, 1.75, 3, 0.12), paint, 0, 0.62, 0.25), mesh(new RoundedBoxGeometry(0.95, 1.05, 0.55, 3, 0.18), paint, 0, 0.95, -0.85), mesh(new RoundedBoxGeometry(1.36, 0.75, 0.7, 3, 0.12), paint, 0, 0.9, 0.95));
  const roof = mesh(new T.CylinderGeometry(0.71, 0.71, 2.35, 20, 1, true, -Math.PI / 2, Math.PI), std({ color: 0x0e0e10, roughness: 0.5, side: T.DoubleSide }), 0, 1.62, 0.15); roof.rotation.set(Math.PI / 2, 0, Math.PI / 2); roof.scale.set(1, 1, 0.42); t.add(roof);
  const capS = new T.Shape(); capS.absarc(0, 0, 0.71, 0, Math.PI, false); const cap = mesh(new T.ShapeGeometry(capS, 12), black, 0, 1.62, 1.32); cap.scale.set(1, 0.42, 1); t.add(cap);
  t.add(mesh(new T.BoxGeometry(1.36, 0.45, 0.05), paint, 0, 1.42, 1.3));
  for (const [x, z] of [[-0.66, -0.6], [0.66, -0.6], [-0.66, 1.27], [0.66, 1.27]]) t.add(mesh(new T.CylinderGeometry(0.03, 0.03, 1.0, 6), chrome, x, 1.36, z));
  const fw = wheel(0.3); fw.position.set(0, 0.3, -0.95); t.add(fw); for (const x of [-0.6, 0.6]) { const w = wheel(0.3); w.position.set(x, 0.3, 0.95); t.add(w); }
  const head = mesh(new T.CircleGeometry(0.12, 16), basic({ color: 0xfff6d8 }), 0, 1.25, -1.13); head.rotation.y = Math.PI; t.add(head);
  for (const x of [-0.58, 0.58]) t.add(mesh(new T.BoxGeometry(0.12, 0.12, 0.02), basic({ color: 0xff2020 }), x, 0.75, 1.31));
  t.add(mesh(new T.PlaneGeometry(1.15, 0.42), std({ map: tex(512, 190, (g, w, h) => {
    g.fillStyle = '#0e0e10'; g.fillRect(0, 0, w, h); g.textAlign = 'center'; g.fillStyle = '#ffd23d'; g.font = '900 44px Arial Black, Arial'; g.fillText(hero ? 'DevFest' : pick(['King of Road', 'No Fear', 'Speed Star']), w / 2, 70);
    g.fillStyle = '#ff4d4d'; g.font = 'bold 32px Arial'; g.fillText(hero ? 'SRI LANKA 2026' : 'අම්මාගේ ආශිර්වාදය', w / 2, 125); g.fillStyle = '#3dd2ff'; g.font = '26px Arial'; g.fillText('★ ★ ★ ★ ★', w / 2, 170);
  }), roughness: 0.6 }), 0, 1.1, 1.31));
  if (hero) {
    t.add(mesh(new T.BoxGeometry(1.1, 0.32, 0.08), basic({ map: tex(512, 150, (g, w, h) => { g.fillStyle = '#0b0f1a'; g.fillRect(0, 0, w, h); devfestMark(g, 22, h / 2, 84); }) }), 0, 2.12, 0.6));
    const sp = new T.SpotLight(0xfff1d0, 40, 40, 0.5, 0.5, 1.4); sp.position.set(0, 1.25, -1.2); sp.target.position.set(0, 0, -14); t.add(sp, sp.target);
  }
  return t;
}
function bus() {
  const b = new T.Group(), L = 11, liv = pick([['#a8101b', '#ffd200'], ['#1a73e8', '#ffffff'], ['#188038', '#ffffff']]);
  const side = tex(1024, 256, (g, w) => {
    g.fillStyle = liv[0]; g.fillRect(0, 0, w, 256); g.fillStyle = liv[1]; g.fillRect(0, 170, w, 18); g.fillRect(0, 200, w, 8);
    for (let x = 30; x < w - 60; x += 82) { g.fillStyle = '#1b2430'; g.fillRect(x, 40, 70, 90); g.fillStyle = 'rgba(255,230,170,0.85)'; g.fillRect(x + 3, 43, 64, 84); }
    g.fillStyle = liv[1]; g.font = 'italic bold 30px Arial'; g.fillText('DevFest Express · Colombo', 80, 238);
  });
  const m = std({ map: side, emissiveMap: side, emissive: 0x555555, roughness: 0.35, metalness: 0.2 });
  b.add(mesh(new RoundedBoxGeometry(2.5, 3.0, L, 3, 0.25), std({ color: liv[0], roughness: 0.35, metalness: 0.2 }), 0, 1.9, 0));
  for (const s of [-1, 1]) { const p = mesh(new T.PlaneGeometry(L - 0.6, 2.9), m, s * 1.26, 1.9, 0); p.rotation.y = (s * Math.PI) / 2; b.add(p); }
  const route = mesh(new T.PlaneGeometry(1.9, 0.35), basic({ map: tex(512, 96, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffb000'; g.font = 'bold 60px monospace'; g.fillText('138  FORT', 30, 70); }) }), 0, 3.15, -L / 2 - 0.01); route.rotation.y = Math.PI; b.add(route);
  for (const z of [-L / 2 + 1.6, L / 2 - 2]) for (const x of [-1.15, 1.15]) { const w = wheel(0.55, 0.35); w.position.set(x, 0.55, z); b.add(w); }
  return b;
}

/* ---------------- the places ---------------- */
export interface Tick { dt: number; t: number; beat: number; kick: number; hot: number; age: number; on: boolean; level: number }
interface Place {
  id: string; name: string; sub: string; line: string; speed: number;
  group: T.Group; bg: T.Color | T.Texture | null; fog: T.Fog | T.FogExp2 | null; exposure: number; bloom: [number, number];
  frame(k: Tick, cam: T.PerspectiveCamera, alt: number): void;
}

function colombo(sc: Screens): Place {
  const G = new T.Group(), SPEED = 15, LEN = 260, movers: { o: T.Object3D; speed: number }[] = [];
  const add = <O extends T.Object3D>(o: O, speed = 0) => { G.add(o); movers.push({ o, speed }); return o; };
  G.add(new T.HemisphereLight(0x5a6aa8, 0x201010, 0.55)); const moon = new T.DirectionalLight(0x8aa0ff, 0.5); moon.position.set(-30, 60, 20); G.add(moon);
  const asphalt = tex(256, 1024, (g, w, h) => {
    g.fillStyle = '#26262b'; g.fillRect(0, 0, w, h); for (let i = 0; i < 6000; i++) { const v = 20 + rnd() * 40; g.fillStyle = `rgb(${v},${v},${v + 4})`; g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5); }
    g.fillStyle = '#e8e2c8'; g.fillRect(w / 2 - 2, 0, 4, h); for (const x of [w / 4, (3 * w) / 4]) for (let y = 0; y < h; y += 128) g.fillRect(x - 2, y, 4, 64); g.fillStyle = '#e8c84a'; g.fillRect(6, 0, 4, h); g.fillRect(w - 10, 0, 4, h);
  });
  asphalt.repeat.set(1, 40);
  // A wet road: shiny asphalt that picks up the shop lights.
  const road = mesh(new T.PlaneGeometry(14, 600), std({ map: asphalt, roughness: 0.18, metalness: 0.55 }), 0, 0.01, -200); road.rotation.x = -Math.PI / 2; G.add(road);
  for (const s of [-1, 1]) G.add(mesh(new T.BoxGeometry(4, 0.25, 600), std({ color: 0x5b5853, roughness: 0.7 }), s * 9, 0.125, -200));
  const tower = lotusTower(0.9); tower.position.set(-120, 0, -520); G.add(tower);
  const SHOPS = ['KOTTU HUT', 'COLOMBO MOBILE', 'CEYLON TEA', 'SAREE PALACE', 'NEW STAR BAKERY', 'HOPPERS & CO', 'SPICE MARKET', 'ROTI SHOP', 'JUICE BAR', 'BATIK HOUSE'];
  const SUB = ['ආයුබෝවන්', 'කොත්තු', 'බේකරිය', 'வணக்கம்', 'தேநீர்'], WALLS = ['#e8c07a', '#d9785b', '#7fb7a6', '#e4e1d5', '#b98ad0', '#f0a35a', '#8fb0d8'];
  const building = (side: number) => {
    const w = 7 + rnd() * 7, d = 9, floors = 2 + Math.floor(rnd() * 5), h = floors * 3.4 + 1, cols = Math.round(w / 2.2), wall = pick(WALLS);
    const map = tex(cols * 64, floors * 64, (g, W, H) => { g.fillStyle = wall; g.fillRect(0, 0, W, H); for (let r = 0; r < floors; r++) for (let c = 0; c < cols; c++) { g.fillStyle = '#2a2a2e'; g.fillRect(c * 64 + 14, r * 64 + 12, 36, 40); } });
    const em = tex(cols * 64, floors * 64, (g, W, H) => { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); for (let r = 0; r < floors; r++) for (let c = 0; c < cols; c++) if (rnd() < 0.45) { g.fillStyle = rnd() < 0.7 ? '#ffc777' : '#bcd8ff'; g.fillRect(c * 64 + 15, r * 64 + 13, 34, 38); } });
    const m = std({ map, emissiveMap: em, emissive: 0xffffff, emissiveIntensity: 1.3, roughness: 0.85 }), b = new T.Group();
    b.add(mesh(new T.BoxGeometry(w, h, d), m, 0, h / 2, 0));
    const inside = tex(256, 96, (g, W, H) => { g.fillStyle = '#e9cfa0'; g.fillRect(0, 0, W, H); for (let y = 12; y < H - 8; y += 22) { g.fillStyle = '#3a2a1a'; g.fillRect(0, y + 14, W, 3); for (let x = 3; x < W; x += 8 + rnd() * 5) { g.fillStyle = `hsl(${rnd() * 360},55%,50%)`; g.fillRect(x, y + 2, 5, 12); } } });
    b.add(mesh(new T.PlaneGeometry(w * 0.86, 2.6), std({ map: inside, emissiveMap: inside, emissive: 0xffffff, emissiveIntensity: 0.5 }), 0, 1.4, d / 2 + 0.02));
    const aw = mesh(new T.BoxGeometry(w * 0.95, 0.12, 1.6), std({ color: pick([0x9e2a2a, 0x2a5a9e, 0x2a8a4a, 0xc78a1a]) }), 0, 3.0, d / 2 + 0.8); aw.rotation.x = 0.12; b.add(aw);
    b.add(mesh(new T.PlaneGeometry(Math.min(w * 0.85, 6), 1.5), basic({ map: signTex(pick(SHOPS), pick(SUB), pick(['#ff3d3d', '#ffd23d', '#3dd2ff', '#3dff8a', '#ffffff'])) }), 0, 4.1, d / 2 + 0.05));
    for (let f = 1; f < floors; f++) b.add(mesh(new T.BoxGeometry(w * 0.7, 0.15, 1), std({ color: 0xdddddd }), 0, f * 3.4 + 0.9, d / 2 + 0.5));
    if (rnd() < 0.6) b.add(mesh(new T.PlaneGeometry(w * 0.8, 3), basic({ map: billboard(Math.floor(rnd() * 3)) }), 0, h + 2.2, d / 2 - 1));
    b.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2; return { b, w };
  };
  for (const s of [-1, 1]) { let z = 20; while (z > -LEN) { const { b, w } = building(s); b.position.set(s * 15.5, 0, z - w / 2); add(b); z -= w + 0.6; } }
  const lampM = std({ color: 0x55585e, metalness: 0.6, roughness: 0.4 });
  for (const s of [-1, 1]) for (let z = 10; z > -LEN; z -= 26) {
    const l = new T.Group(); l.add(mesh(new T.CylinderGeometry(0.08, 0.12, 8, 6), lampM, 0, 4, 0)); l.add(mesh(new T.BoxGeometry(0.8, 0.15, 0.35), basic({ color: 0xffb35a }), -s * 2, 7.8, 0));
    if (z > -120) { const p = new T.PointLight(0xffa04a, 60, 22, 1.6); p.position.set(-s * 2, 7.4, 0); l.add(p); }
    l.position.set(s * 7.6, 0, z + (s > 0 ? 13 : 0)); add(l);
  }
  for (const s of [-1, 1]) for (let z = 0; z > -LEN; z -= 40 + rnd() * 20) { const p = palm(7 + rnd() * 4, (rnd() - 0.5) * 2); p.position.set(s * 10.3, 0.25, z); add(p); }
  for (let z = -40; z > -LEN; z -= 85) {
    const g = new T.Group(), steel = std({ color: 0x3a3d44, metalness: 0.7, roughness: 0.35 });
    for (const s of [-1, 1]) g.add(mesh(new T.BoxGeometry(0.3, 7.5, 0.3), steel, s * 8, 3.75, 0)); g.add(mesh(new T.BoxGeometry(16.4, 0.3, 0.3), steel, 0, 7.5, 0));
    g.add(mesh(new T.PlaneGeometry(13, 2.2), basic({ side: T.DoubleSide, map: tex(1536, 260, (c, w, h) => { c.fillStyle = '#0b0f1a'; c.fillRect(0, 0, w, h); devfestMark(c, 50, h / 2, 110); c.fillStyle = '#fff'; c.font = 'bold 52px Arial'; c.textAlign = 'right'; c.fillText('SRI LANKA 2026  ➜ 1.2 km', w - 50, h / 2 + 18); }) }), 0, 6.2, 0.2));
    add(g).position.set(0, 0, z);
  }
  for (let z = -10; z > -LEN; z -= 40) add(bunting(16, 8.6)).position.set(0, 0, z);
  for (const [s, z] of [[-1, -60], [1, -150], [-1, -230]]) { const m = sc.make(12, 6.75); m.position.set(s * 10.2, 11, z); m.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2; add(m); }
  const hero = tuktuk(0x1a73e8, true); hero.position.set(-1.75, 0, 0); G.add(hero);
  for (let i = 0; i < 5; i++) { const o = i % 2 ? bus() : tuktuk(pick([0x2e7d32, 0xc62828, 0xf9a825]), false); o.rotation.y = Math.PI; o.position.set(i % 2 ? 1.75 : 5.25, 0, -30 - i * 50); add(o, -(10 + rnd() * 6)); }
  for (let i = 0; i < 2; i++) { const o = i ? bus() : tuktuk(0xc62828, false); o.position.set(-5.25, 0, -18 - i * 70); add(o, 9); }
  const bg = tex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#05060f'); gr.addColorStop(0.55, '#1a1238'); gr.addColorStop(0.85, '#4a2350'); gr.addColorStop(1, '#a0503a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  return {
    id: 'colombo', name: 'COLOMBO', sub: 'Galle Road, after dark', line: 'Machan, DevFest starts at 1!', speed: 52, group: G, bg, fog: new T.FogExp2(0x120c22, 0.0055), exposure: 1, bloom: [0.55, 0.88],
    frame(k, cam, alt) {
      asphalt.offset.y = (asphalt.offset.y + (k.dt * SPEED) / 15) % 1;
      for (const m of movers) { m.o.position.z += k.dt * (SPEED - m.speed); if (m.o.position.z > 30) m.o.position.z -= LEN + 30; if (m.o.position.z < -LEN) m.o.position.z += LEN + 30; }
      hero.position.y = Math.abs(Math.sin(k.t * 9)) * 0.02 + k.kick * 0.04; hero.rotation.z = Math.sin(k.t * 1.3) * 0.02; hero.position.x = -1.75 + Math.sin(k.t * 0.5) * 0.25;
      const h = hero.position;
      if (alt === 0) { cam.position.set(h.x + 0.8 + Math.sin(k.t * 0.4) * 0.4, 3.0, 7.8); cam.lookAt(h.x + 0.3, 1.4, -10); }
      else if (alt === 1) { cam.position.set(h.x - 1.6, 0.45, -5.5); cam.lookAt(h.x, 1.0, 0); }
      else { cam.position.set(h.x + 14, 22, 18); cam.lookAt(h.x, 0, -20); }
    },
  };
}

/** A sun light above the low sky sun, so the ground is lit while the sky stays at sunrise or sunset. */
function sunLight(sun: T.Vector3, color: number, power: number) { const l = new T.DirectionalLight(color, power); l.position.set(sun.x * 300, Math.max(sun.y * 300, 160), sun.z * 300); return l; }
function skyFor(G: T.Group, elevation: number, azimuth: number, turbidity: number, rayleigh: number) {
  const sky = new Sky(); sky.scale.setScalar(4000); G.add(sky);
  const sun = new T.Vector3().setFromSphericalCoords(1, T.MathUtils.degToRad(90 - elevation), T.MathUtils.degToRad(azimuth)), u = sky.material.uniforms;
  u.turbidity.value = turbidity; u.rayleigh.value = rayleigh; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8; u.sunPosition.value.copy(sun); return sun;
}
function grassTex(a: string, b: string, c: string) { return tex(256, 256, (g, w, h) => { g.fillStyle = a; g.fillRect(0, 0, w, h); for (let i = 0; i < 7000; i++) { g.fillStyle = rnd() < 0.5 ? b : c; g.fillRect(rnd() * w, rnd() * h, 1, 3); } }); }

function galleFace(sc: Screens): Place {
  const G = new T.Group(), sun = skyFor(G, 2.5, -100, 4, 2.6);
  G.add(sunLight(sun, 0xffb070, 3), new T.HemisphereLight(0x9ab0ff, 0x6a4a30, 0.9));
  const normals = tex(256, 256, (g, w, h) => {
    const waves: number[][] = []; for (let i = 0; i < 40; i++) { const kx = Math.round((rnd() - 0.5) * (4 + i)), ky = Math.round((rnd() - 0.5) * (4 + i)); if (kx || ky) waves.push([(kx * 2 * Math.PI) / w, (ky * 2 * Math.PI) / h, rnd() * 6.3, 1 / (1 + Math.hypot(kx, ky) * 0.6)]); }
    const img = g.createImageData(w, h), H = (x: number, y: number) => waves.reduce((s, [a, b, p, A]) => s + A * Math.sin(a * x + b * y + p), 0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; img.data[i] = 128 + (H(x + 1, y) - H(x - 1, y)) * 25; img.data[i + 1] = 128 + (H(x, y + 1) - H(x, y - 1)) * 25; img.data[i + 2] = 255; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0);
  }, false);
  const water = new Water(new T.PlaneGeometry(4000, 4000), { textureWidth: 512, textureHeight: 512, waterNormals: normals, sunDirection: sun.clone(), sunColor: 0xffc890, waterColor: 0x0b3a4a, distortionScale: 3.2, fog: false });
  water.rotation.x = -Math.PI / 2; water.position.set(-2020, 0, 0); (water.material as T.ShaderMaterial).uniforms.size.value = 6; G.add(water);
  G.add(mesh(new T.BoxGeometry(8, 0.6, 600), std({ color: 0xb9b2a6, roughness: 0.8 }), -2, 0.3, 0));
  const rail = std({ color: 0xf0f0f0, metalness: 0.5, roughness: 0.3 }); for (const y of [1.2, 1.55]) G.add(mesh(new T.CylinderGeometry(0.04, 0.04, 600, 5).rotateX(Math.PI / 2), rail, -5.9, y, 0));
  const gt = grassTex('#4c7a2c', '#5f9036', '#3f6824'); gt.repeat.set(30, 200);
  const grass = mesh(new T.PlaneGeometry(220, 2000), std({ map: gt, roughness: 1 }), 112, 0.02, 0); grass.rotation.x = -Math.PI / 2; G.add(grass);
  for (let z = -200; z < 200; z += 14 + rnd() * 10) { const p = palm(9 + rnd() * 5, (rnd() - 0.5) * 3); p.position.set(4 + rnd() * 3, 0, z); G.add(p); }
  for (let z = -120; z < 120; z += 9) {
    const st = new T.Group(), c = pick(GHEX); st.add(mesh(new T.BoxGeometry(2.6, 1.1, 1.8), std({ color: 0x8a6a4a }), 0, 0.55, 0), mesh(new T.BoxGeometry(3, 0.08, 2.4), std({ color: c }), 0, 2.4, 0));
    for (let i = 0; i < 7; i++) st.add(mesh(new T.SphereGeometry(0.07, 6, 4), basic({ color: 0xffd27a }), -1.4 + i * 0.47, 2.25 - Math.sin((i / 6) * Math.PI) * 0.15, -1.15));
    st.position.set(11, 0, z); st.rotation.y = -Math.PI / 2; G.add(st);
  }
  for (const [x, z, w, h] of [[180, -60, 26, 140], [210, 10, 30, 175], [200, 70, 24, 120], [240, -120, 30, 160], [170, 140, 22, 70]]) G.add(mesh(new T.BoxGeometry(w, h, w), std({ color: pick([0x9fb4c8, 0xc8c2b6, 0x7f93a6]), metalness: 0.6, roughness: 0.25 }), x, h / 2, z));
  const lt = lotusTower(0.75); lt.position.set(300, 0, -20); G.add(lt);
  const stage = new T.Group(), dark = std({ color: 0x1b1d22, roughness: 0.6, metalness: 0.3 });
  stage.add(mesh(new T.BoxGeometry(18, 1.2, 10), dark, 0, 0.6, 0)); for (const x of [-9, 9]) stage.add(mesh(new T.BoxGeometry(0.5, 12, 0.5), dark, x, 6, -4.5));
  stage.add(mesh(new T.BoxGeometry(18.5, 0.6, 0.6), dark, 0, 12, -4.5)); const scr = sc.make(16, 9); scr.position.set(0, 6.4, -4.2); stage.add(scr);
  stage.position.set(40, 0, -20); stage.rotation.y = -Math.PI / 2; G.add(stage);
  const kites: { k: T.Group; tail: T.Mesh; ph: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const k = new T.Group(), c = pick(GOOG), shape = new T.Shape([new T.Vector2(0, 1), new T.Vector2(0.7, 0.15), new T.Vector2(0, -1.2), new T.Vector2(-0.7, 0.15)]);
    const face = i === 0 ? std({ side: T.DoubleSide, map: tex(256, 256, (g, w, h) => GOOG.forEach((cc, j) => { g.fillStyle = cc; g.fillRect((j % 2) * w / 2, Math.floor(j / 2) * h / 2, w / 2, h / 2); })) }) : std({ color: c, side: T.DoubleSide, emissive: c, emissiveIntensity: 0.15 });
    k.add(new T.Mesh(new T.ShapeGeometry(shape), face)); const tail = new T.Mesh(new T.PlaneGeometry(0.15, 6, 1, 16), std({ color: c, side: T.DoubleSide })); tail.position.y = -4.2; k.add(tail);
    k.scale.setScalar(i === 0 ? 5 : 2.2); k.position.set(5 + rnd() * 40, 16 + rnd() * 18, -20 + rnd() * 80); kites.push({ k, tail, ph: rnd() * 6 }); G.add(k);
  }
  return {
    id: 'galle-face', name: 'GALLE FACE', sub: 'Sunset on the green', line: 'Isso vade after DevFest?', speed: 0, group: G, bg: null, fog: null, exposure: 0.42, bloom: [0.25, 0.95],
    frame(k, cam, alt) {
      (water.material as T.ShaderMaterial).uniforms.time.value += k.dt * 0.6;
      for (const { k: kk, tail, ph } of kites) {
        kk.rotation.set(Math.sin(k.t * 1.3 + ph) * 0.15, -Math.PI / 2 + Math.sin(k.t * 0.7 + ph) * 0.3, Math.sin(k.t * 1.1 + ph) * 0.25 + k.kick * 0.1);
        const p = tail.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, (i % 2 ? 0.075 : -0.075) + Math.sin(k.t * 4 + y * 1.4 + ph) * 0.4 * (3 - y) / 6); } p.needsUpdate = true;
      }
      const a = k.t * 0.04;
      if (alt === 0) { cam.position.set(60 + Math.cos(a) * 40, 55, 60 + Math.sin(a) * 40); cam.lookAt(-40, 0, -30); }
      else if (alt === 1) { cam.position.set(1, 1.7, 40 - (k.t % 30) * 1.4); cam.lookAt(-8, 5, -40 - (k.t % 30) * 1.4); }
      else { cam.position.set(70, 8, -20); cam.lookAt(40, 7, -20); }
    },
  };
}

/** Rolling green hills with rows of tea, mist, and the blue train on the hillside. */
function ella(): Place {
  const G = new T.Group(), sun = skyFor(G, 14, 140, 3, 1.4);
  G.add(sunLight(sun, 0xfff0d0, 3), new T.HemisphereLight(0xbfd8ff, 0x3a5a2a, 1.3));
  const tea = tex(512, 512, (g, w, h) => { g.fillStyle = '#3f7a2a'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = '#5da23a'; g.beginPath(); for (let x = 0; x <= w; x += 8) g.lineTo(x, y + 6 + Math.sin(x * 0.05) * 3); g.lineTo(w, y + 12); g.lineTo(0, y + 12); g.fill(); g.fillStyle = '#2c5a1e'; g.fillRect(0, y + 12, w, 3); } });
  tea.repeat.set(24, 24);
  const geo = new T.PlaneGeometry(1600, 1600, 160, 160), pos = geo.attributes.position;
  const hill = (x: number, y: number) => Math.sin(x * 0.012) * 26 + Math.cos(y * 0.01 + x * 0.004) * 30 + Math.sin(x * 0.03 + y * 0.025) * 8 + Math.max(0, (Math.abs(x) - 200) * 0.25);
  for (let i = 0; i < pos.count; i++) pos.setZ(i, hill(pos.getX(i), pos.getY(i)));
  geo.computeVertexNormals(); const land = mesh(geo, std({ map: tea, roughness: 0.95 })); land.rotation.x = -Math.PI / 2; G.add(land);
  const H = (x: number, z: number) => hill(x, -z);
  // shade trees dotted through the tea, and far blue mountains
  const tree = std({ color: 0x2f5a22, roughness: 0.9 }), trunk = std({ color: 0x5a4632 });
  for (let i = 0; i < 160; i++) { const x = (rnd() - 0.5) * 700, z = (rnd() - 0.5) * 700, y = H(x, z); const t = new T.Group(); t.add(mesh(new T.CylinderGeometry(0.2, 0.3, 6, 5), trunk, 0, 3, 0), mesh(new T.IcosahedronGeometry(2.6, 1), tree, 0, 7, 0)); t.position.set(x, y, z); G.add(t); }
  for (let i = 0; i < 9; i++) { const m = mesh(new T.ConeGeometry(160 + rnd() * 80, 140 + rnd() * 120, 7), std({ color: 0x5b7aa0, roughness: 1 }), Math.cos(i * 0.7) * 900, 0, -700 - rnd() * 300); G.add(m); }
  // the track and the blue train
  const track = new T.CatmullRomCurve3(Array.from({ length: 12 }, (_, i) => { const x = -500 + i * 90, z = Math.sin(i * 0.9) * 60 - 40; return new T.Vector3(x, H(x, z) + 4, z); }));
  G.add(mesh(new T.TubeGeometry(track, 300, 1.4, 4), std({ color: 0x6a5a4a, roughness: 1 })));
  const cars: T.Group[] = [], blue = std({ color: 0x1d4fa8, roughness: 0.45, metalness: 0.3 }), stripe = std({ color: 0xd9b32a });
  for (let i = 0; i < 7; i++) {
    const c = new T.Group(); c.add(mesh(new RoundedBoxGeometry(3, 3.4, 14, 2, 0.3), blue, 0, 2.6, 0), mesh(new T.BoxGeometry(3.05, 0.25, 14), stripe, 0, 1.6, 0));
    const win = tex(512, 64, (g, w, h) => { g.fillStyle = '#1d4fa8'; g.fillRect(0, 0, w, h); for (let x = 10; x < w; x += 48) { g.fillStyle = '#ffe9b0'; g.fillRect(x, 10, 34, 40); } });
    for (const s of [-1, 1]) { const p = mesh(new T.PlaneGeometry(13, 1.2), std({ map: win, emissiveMap: win, emissive: 0x333333 }), s * 1.52, 3.2, 0); p.rotation.y = (s * Math.PI) / 2; c.add(p); }
    if (i === 3) { const ban = mesh(new T.PlaneGeometry(10, 1.3), basic({ map: tex(768, 100, (g, w, h) => { g.fillStyle = '#0b0f1a'; g.fillRect(0, 0, w, h); devfestMark(g, 20, h / 2, 64); g.fillStyle = '#fff'; g.font = 'bold 40px Arial'; g.fillText('Hill Country Express', 400, h / 2 + 14); }) }), 1.55, 5.0, 0); ban.rotation.y = Math.PI / 2; c.add(ban); }
    cars.push(c); G.add(c);
  }
  // mist and clouds
  const mist = tex(256, 128, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const puffs: T.Sprite[] = []; for (let i = 0; i < 40; i++) { const s = new T.Sprite(new T.SpriteMaterial({ map: mist, transparent: true, depthWrite: false, opacity: 0.55 })); s.scale.set(140, 50, 1); s.position.set((rnd() - 0.5) * 1200, 30 + rnd() * 50, -150 - rnd() * 500); puffs.push(s); G.add(s); }
  let u = 0; const tmp = new T.Vector3();
  return {
    id: 'ella', name: 'ELLA', sub: 'Hill country tea estates', line: 'Best tea view on the island!', speed: 38, group: G, bg: null, fog: new T.Fog(0xcfe0f0, 200, 1100), exposure: 0.6, bloom: [0.2, 0.95],
    frame(k, cam, alt) {
      u = (u + k.dt * 0.012) % 0.82;
      cars.forEach((c, i) => { const p = track.getPointAt(Math.max(0, u + 0.08 - i * 0.0155)); c.position.copy(p).y += 0.2; track.getTangentAt(Math.max(0, u + 0.08 - i * 0.0155), tmp); c.lookAt(p.clone().add(tmp)); });
      for (const s of puffs) { s.position.x += k.dt * 3; if (s.position.x > 600) s.position.x -= 1200; }
      const head = cars[0].position;
      if (alt === 0) { cam.position.set(head.x - 40, head.y + 26, head.z + 70); cam.lookAt(head.x + 10, head.y, head.z); }
      else if (alt === 1) { cam.position.set(head.x + 30, head.y + 4, head.z - 22); cam.lookAt(head.x - 30, head.y + 2, head.z); }
      else { cam.position.set(head.x - 120, head.y + 120, head.z + 160); cam.lookAt(head.x, head.y, head.z - 40); }
    },
  };
}

/** The rock fortress at sunrise over the jungle, its water gardens, and hot-air balloons. */
function sigiriya(): Place {
  const G = new T.Group(), sun = skyFor(G, 6, 70, 5, 2);
  G.add(sunLight(sun, 0xffc890, 3), new T.HemisphereLight(0xffd6b0, 0x2a4a22, 1.2));
  const prof: T.Vector2[] = []; for (let i = 0; i <= 24; i++) { const a = i / 24; prof.push(new T.Vector2(a < 0.9 ? 105 - a * 22 - Math.pow(a, 6) * 20 : 70 - (a - 0.9) * 500, a * 170)); }
  const rock = new T.LatheGeometry(prof, 48), rp = rock.attributes.position;
  for (let i = 0; i < rp.count; i++) { const x = rp.getX(i), z = rp.getZ(i), y = rp.getY(i), n = 1 + Math.sin(Math.atan2(z, x) * 5 + y * 0.05) * 0.06 + Math.sin(y * 0.2) * 0.02; rp.setX(i, x * n * 1.25); rp.setZ(i, z * n * 0.85); }
  rock.computeVertexNormals();
  const rockTex = tex(256, 512, (g, w, h) => { g.fillStyle = '#9a5a3a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${60 + rnd() * 60},${30 + rnd() * 30},20,0.25)`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 30, 1 + rnd() * 4); } for (let x = 0; x < w; x += 6) { g.fillStyle = 'rgba(40,25,15,0.25)'; g.fillRect(x, 0, 2, h); } });
  G.add(mesh(rock, std({ map: rockTex, roughness: 0.95 }), 0, 0, -320));
  G.add(mesh(new T.CylinderGeometry(70, 72, 4, 32).scale(1.25, 1, 0.85), std({ color: 0x4a7a2a, roughness: 1 }), 0, 170, -320));
  const jt = grassTex('#2f5a1e', '#3f7a2a', '#244a18'); jt.repeat.set(40, 40);
  const ground = mesh(new T.PlaneGeometry(3000, 3000), std({ map: jt, roughness: 1 })); ground.rotation.x = -Math.PI / 2; G.add(ground);
  const leaf = [std({ color: 0x2f6a24, roughness: 0.9 }), std({ color: 0x3f7a2a, roughness: 0.9 }), std({ color: 0x24501c, roughness: 0.9 })];
  for (let i = 0; i < 380; i++) { const x = (rnd() - 0.5) * 1400, z = -320 + (rnd() - 0.5) * 1400; if (Math.hypot(x / 1.25, (z + 320) / 0.85) < 130 || (Math.abs(x) < 22 && z > -230)) continue; const s = 8 + rnd() * 10; G.add(mesh(new T.IcosahedronGeometry(s, 1), pick(leaf), x, s * 0.6, z)); }
  // water gardens: long pools in a line towards the rock
  for (let i = 0; i < 4; i++) { G.add(mesh(new T.BoxGeometry(30, 1, 50), std({ color: 0x8a7a68 }), 0, 0.3, -40 - i * 60)); G.add(mesh(new T.BoxGeometry(26, 1.2, 46), std({ color: 0x3a6a8a, metalness: 0.9, roughness: 0.05 }), 0, 0.4, -40 - i * 60)); }
  const balloons: { b: T.Group; ph: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const b = new T.Group(), stripes = tex(512, 256, (g, w, h) => { GOOG.forEach((c, j) => { g.fillStyle = c; g.fillRect((j * w) / 4, 0, w / 4, h); }); if (i === 0) { g.fillStyle = '#0b0f1a'; g.fillRect(0, h * 0.42, w, h * 0.22); devfestMark(g, 30, h * 0.53, 44); } });
    stripes.repeat.set(i === 0 ? 1 : 2, 1);
    const env: T.Vector2[] = []; for (let j = 0; j <= 16; j++) { const a = j / 16; env.push(new T.Vector2(Math.sin(a * Math.PI * 0.85 + 0.3) * 9 * (a < 0.15 ? a / 0.15 * 0.5 + 0.5 : 1), a * 22)); }
    b.add(mesh(new T.LatheGeometry(env, 24), std({ map: stripes, roughness: 0.7, side: T.DoubleSide }), 0, 6, 0));
    b.add(mesh(new T.BoxGeometry(3, 2, 3), std({ color: 0x8a6a3a }), 0, 0, 0)); b.position.set(-180 + i * 110, 140 + rnd() * 80, -120 - rnd() * 260); balloons.push({ b, ph: rnd() * 6 }); G.add(b);
  }
  return {
    id: 'sigiriya', name: 'SIGIRIYA', sub: 'The rock fortress at sunrise', line: 'Climb done! Next stop: DevFest', speed: 0, group: G, bg: null, fog: new T.Fog(0xe8b890, 500, 1450), exposure: 0.5, bloom: [0.25, 0.95],
    frame(k, cam, alt) {
      for (const { b, ph } of balloons) { b.position.y += Math.sin(k.t * 0.3 + ph) * 0.05; b.position.x += k.dt * 2; b.rotation.y += k.dt * 0.05; if (b.position.x > 400) b.position.x = -400; }
      const a = k.t * 0.03;
      if (alt === 0) { cam.position.set(Math.sin(a) * 420, 130, -320 + Math.cos(a) * 420); cam.lookAt(0, 90, -320); }
      else if (alt === 1) { cam.position.set(0, 6, 40 - (k.t % 40) * 2); cam.lookAt(0, 70, -320); }
      else { const b0 = balloons[0].b.position; cam.position.set(b0.x + 30, b0.y + 10, b0.z + 60); cam.lookAt(0, 120, -320); }
    },
  };
}

/** A dusty park at golden hour: a safari jeep, elephants, and a leopard on a rock. */
function yala(): Place {
  const G = new T.Group(), sun = skyFor(G, 4, -60, 8, 3);
  G.add(sunLight(sun, 0xffa860, 3.2), new T.HemisphereLight(0xffd0a0, 0x5a4020, 1.2));
  const dirt = tex(256, 256, (g, w, h) => { g.fillStyle = '#b8894f'; g.fillRect(0, 0, w, h); for (let i = 0; i < 6000; i++) { g.fillStyle = rnd() < 0.5 ? '#a87a44' : '#c99a5c'; g.fillRect(rnd() * w, rnd() * h, 2, 2); } for (let i = 0; i < 300; i++) { g.fillStyle = '#7a8a3a'; g.fillRect(rnd() * w, rnd() * h, 1, 4); } });
  dirt.repeat.set(60, 60); const ground = mesh(new T.PlaneGeometry(3000, 3000), std({ map: dirt, roughness: 1 })); ground.rotation.x = -Math.PI / 2; G.add(ground);
  const track = mesh(new T.PlaneGeometry(6, 3000), std({ color: 0xa06a3a, roughness: 1 }), 0, 0.03, 0); track.rotation.x = -Math.PI / 2; G.add(track);
  const scrub = [std({ color: 0x6a7a2a }), std({ color: 0x4a5a22 }), std({ color: 0x8a8a3a })], bark = std({ color: 0x4a3a2a });
  const trees: T.Object3D[] = [];
  for (let i = 0; i < 140; i++) {
    const x = (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 300), z = -rnd() * 900 + 100, t = new T.Group();
    if (rnd() < 0.4) { t.add(mesh(new T.CylinderGeometry(0.3, 0.5, 7, 5), bark, 0, 3.5, 0)); const c = mesh(new T.SphereGeometry(5, 8, 6), pick(scrub), 0, 8, 0); c.scale.set(1.4, 0.45, 1.4); t.add(c); }
    else t.add(mesh(new T.IcosahedronGeometry(1.5 + rnd() * 2, 0), pick(scrub), 0, 1, 0));
    t.position.set(x, 0, z); trees.push(t); G.add(t);
  }
  const stone = std({ color: 0x8a8478, roughness: 0.9 }), rock = mesh(new T.DodecahedronGeometry(9, 1), stone, 24, 3, -60); rock.scale.set(1.6, 0.8, 1.1); G.add(rock);
  // the leopard: a lean spotted body lying on the rock, tail swinging
  const spots = tex(256, 128, (g, w, h) => { g.fillStyle = '#d99a3a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 90; i++) { g.strokeStyle = '#2a1a0a'; g.lineWidth = 3; g.beginPath(); g.arc(rnd() * w, rnd() * h, 3 + rnd() * 3, 0, 5); g.stroke(); } });
  const fur = std({ map: spots, roughness: 0.8 }), leo = new T.Group();
  leo.add(mesh(new T.CapsuleGeometry(0.55, 2.2, 6, 10).rotateZ(Math.PI / 2), fur, 0, 0.6, 0));
  const head = mesh(new T.SphereGeometry(0.42, 12, 10), fur, 1.55, 0.95, 0); head.scale.set(1.1, 0.9, 0.95); leo.add(head);
  for (const z of [-0.22, 0.22]) leo.add(mesh(new T.ConeGeometry(0.1, 0.18, 6), fur, 1.5, 1.33, z));
  for (const [x, z] of [[0.9, -0.3], [0.9, 0.3], [-0.9, -0.3], [-0.9, 0.3]]) leo.add(mesh(new T.CapsuleGeometry(0.14, 0.5, 4, 6), fur, x + 0.2, 0.2, z).rotateZ(Math.PI / 2.4));
  const tail = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(-0.8, -0.2, 0), new T.Vector3(-1.6, -0.6, 0.2), new T.Vector3(-2.0, -1.2, 0.3)]), 12, 0.08, 6), fur); tail.position.set(-1.4, 0.7, 0); leo.add(tail);
  leo.scale.setScalar(2.4); leo.position.set(24, 10, -60); leo.rotation.y = 0.6; G.add(leo);
  // elephants: no decoration, a family walking
  const hide = std({ color: 0x6f6a66, roughness: 0.95 }), elephants: { e: T.Group; ph: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const e = new T.Group(), s = i === 2 ? 0.55 : 1;
    const body = mesh(new T.SphereGeometry(2.2, 16, 12), hide, 0, 3.4, 0); body.scale.set(1.5, 1.05, 1); e.add(body);
    e.add(mesh(new T.SphereGeometry(1.25, 14, 10), hide, 3.2, 4.0, 0));
    for (const z of [-1, 1]) { const ear = mesh(new T.CircleGeometry(1.2, 14), std({ color: 0x67625e, side: T.DoubleSide }), 2.7, 4.0, z * 1.05); ear.rotation.y = Math.PI / 2; ear.scale.set(1, 1.3, 1); e.add(ear); }
    e.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(4.2, 3.8, 0), new T.Vector3(4.7, 2.4, 0), new T.Vector3(4.6, 1.0, 0), new T.Vector3(4.9, 0.5, 0)]), 12, 0.3, 8), hide));
    const legs: T.Mesh[] = []; for (const [x, z] of [[1.6, -0.9], [1.6, 0.9], [-1.6, -0.9], [-1.6, 0.9]]) { const l = mesh(new T.CylinderGeometry(0.55, 0.5, 2.6, 8), hide, x, 1.3, z); legs.push(l); e.add(l); }
    e.userData.legs = legs; e.scale.setScalar(s * 1.8); e.position.set(-20 - i * 13, 0, -70 + i * 4); elephants.push({ e, ph: i * 1.3 }); G.add(e);
  }
  // the safari jeep, with a DevFest flag
  const jeep = new T.Group(), green = std({ color: 0x3a5a2a, roughness: 0.6, metalness: 0.2 });
  jeep.add(mesh(new RoundedBoxGeometry(2, 1, 4.4, 2, 0.15), green, 0, 1, 0), mesh(new T.BoxGeometry(2, 0.08, 2.6), std({ color: 0xc8b48a }), 0, 2.6, 0.6));
  for (const [x, z] of [[-0.9, -0.6], [0.9, -0.6], [-0.9, 1.8], [0.9, 1.8]]) jeep.add(mesh(new T.CylinderGeometry(0.05, 0.05, 1.6, 5), std({ color: 0x222222 }), x, 1.8, z));
  for (const z of [-1.4, 1.4]) for (const x of [-1, 1]) { const w = wheel(0.45, 0.3); w.position.set(x, 0.45, z); jeep.add(w); }
  const flag = mesh(new T.PlaneGeometry(1.4, 0.7), basic({ side: T.DoubleSide, map: tex(256, 128, (g, w, h) => { g.fillStyle = '#0b0f1a'; g.fillRect(0, 0, w, h); devfestMark(g, 8, h / 2, 40); }) }), 0, 3.8, 1.8); flag.rotation.y = Math.PI / 2; jeep.add(flag, mesh(new T.CylinderGeometry(0.03, 0.03, 1.6, 4), std({ color: 0x999999 }), 0, 3.2, 1.8));
  G.add(jeep);
  const dust = new T.Points(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(Array.from({ length: 900 }, () => (rnd() - 0.5) * 6), 3)), new T.PointsMaterial({ color: 0xd8b080, size: 0.07, transparent: true, opacity: 0.5, depthWrite: false }));
  G.add(dust);
  return {
    id: 'yala', name: 'YALA', sub: 'Safari at golden hour', line: 'Leopard spotted!', speed: 30, group: G, bg: null, fog: new T.Fog(0xe0a070, 120, 1400), exposure: 0.6, bloom: [0.25, 0.95],
    frame(k, cam, alt) {
      const z = -((k.t * 6) % 220) + 60; jeep.position.set(0, Math.abs(Math.sin(k.t * 7)) * 0.05, z); dust.position.set(0, 0.8, z + 4);
      for (const { e, ph } of elephants) { e.position.x += k.dt * 1.2; if (e.position.x > 60) e.position.x = -80; (e.userData.legs as T.Mesh[]).forEach((l, j) => { l.rotation.z = Math.sin(k.t * 2.2 + ph + (j % 2 ? 0 : Math.PI)) * 0.18; }); }
      tail.rotation.z = Math.sin(k.t * 2) * 0.3; head.rotation.y = Math.sin(k.t * 0.5) * 0.4 + k.kick * 0.1;
      if (alt === 0) { cam.position.set(5, 5, z + 12); cam.lookAt(-4, 2, z - 30); }
      else if (alt === 1) { cam.position.set(14, 14, -46); cam.lookAt(24, 12, -60); }
      else { cam.position.set(-20, 30, z + 60); cam.lookAt(-30, 2, -90); }
    },
  };
}

/* ---------------- the scene ---------------- */
const COMIC_FS = `uniform sampler2D tDiffuse; uniform vec2 res; varying vec2 vUv;
  float L(vec2 o){ return dot(texture2D(tDiffuse, vUv + o / res).rgb, vec3(.299,.587,.114)); }
  void main(){
    float gx = -L(vec2(-1,-1)) - 2.0*L(vec2(-1,0)) - L(vec2(-1,1)) + L(vec2(1,-1)) + 2.0*L(vec2(1,0)) + L(vec2(1,1));
    float gy = -L(vec2(-1,-1)) - 2.0*L(vec2(0,-1)) - L(vec2(1,-1)) + L(vec2(-1,1)) + 2.0*L(vec2(0,1)) + L(vec2(1,1));
    vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(.299,.587,.114));
    vec3 q = floor(mix(vec3(l), c, 1.45) * 5.0 + 0.5) / 5.0;
    vec2 cell = fract(gl_FragCoord.xy / 7.0) - 0.5; float dotm = step(length(cell), (0.4 - l) * 1.1);
    vec3 col = q; if (l < 0.4) col = mix(col, col * 0.45, dotm * 0.6);
    gl_FragColor = vec4(mix(col, vec3(0.04), smoothstep(0.22, 0.42, length(vec2(gx, gy)))), 1.0);
  }`;

export class Island {
  private scene = new T.Scene();
  private cam = new T.PerspectiveCamera(50, 16 / 9, 0.5, 5000);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private ink: ShaderPass;
  private screens = new Screens();
  private places: Place[];
  private at = -1;
  private enteredAt = -1e9;
  private enteredBeat = 0;
  private time = 0;
  comic = false;
  /** What the overlay shows. */
  place: Place;
  private alt = 0;
  private kmh = 0;

  constructor(private gl: T.WebGLRenderer) {
    this.places = [colombo(this.screens), galleFace(this.screens), ella(), sigiriya(), yala()];
    for (const p of this.places) { p.group.visible = false; this.scene.add(p.group); }
    this.place = this.places[0];
    this.composer = new EffectComposer(gl);
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.bloom = new UnrealBloomPass(new T.Vector2(512, 512), 0.5, 0.5, 0.9); this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.ink = new ShaderPass({ uniforms: { tDiffuse: { value: null }, res: { value: new T.Vector2(1, 1) } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: COMIC_FS });
    this.composer.addPass(this.ink);
  }

  size(w: number, h: number, fov: number, ratio: number) {
    this.cam.aspect = w / h; this.cam.fov = fov * 50 / 60; this.cam.updateProjectionMatrix();
    this.composer.setPixelRatio(ratio); this.composer.setSize(w, h); this.ink.uniforms.res.value.set(w * ratio, h * ratio);
  }

  /** Moves the scene on and draws it. shift counts drops, so each drop moves on to the next place. */
  frame(k: Omit<Tick, 't'>, shift: number, every: number, comic: boolean) {
    this.time += k.dt; this.comic = comic;
    const i = (((Math.floor(k.beat / (every * 4)) + shift) % this.places.length) + this.places.length) % this.places.length;
    if (i !== this.at) {
      if (this.at >= 0) this.places[this.at].group.visible = false;
      this.at = i; this.place = this.places[i]; this.place.group.visible = true; this.enteredAt = this.time; this.enteredBeat = k.beat; this.alt = 0;
      this.scene.background = this.place.bg; this.scene.fog = this.place.fog;
    }
    // A new camera every 4 bars; while no song plays, every 8 seconds.
    this.alt = Math.floor(k.on ? (k.beat - this.enteredBeat) / 16 : (this.time - this.enteredAt) / 8) % 3;
    const p = this.place, tick = { ...k, t: this.time };
    p.frame(tick, this.cam, this.alt);
    this.kmh += ((p.speed ? p.speed + Math.sin(this.time * 0.7) * 6 + k.kick * 4 : 0) - this.kmh) * 0.05;
    this.screens.draw(this.time, k.beat, 'The event starts at 1:00 PM');
    this.bloom.strength = p.bloom[0] * (comic ? 0.5 : 1) + k.hot * 0.3; this.bloom.threshold = p.bloom[1];
    this.ink.enabled = comic; (this.composer.passes[2] as OutputPass).renderToScreen = !comic;
    const was = this.gl.toneMapping, exp = this.gl.toneMappingExposure;
    this.gl.toneMapping = T.ACESFilmicToneMapping; this.gl.toneMappingExposure = p.exposure * (comic ? 1.45 : 1);
    this.composer.render(k.dt);
    this.gl.toneMapping = was; this.gl.toneMappingExposure = exp;
  }

  /** The game-style overlay, drawn on the stage screen's 2D canvas over the picture. */
  overlay(g: CanvasRenderingContext2D, W: number, H: number, o: { beat: number; on: boolean; level: number; mission: string; sub: string; top: number }) {
    const u = Math.min(W / 100, H / 45), comic = this.comic, p = this.place, since = this.time - this.enteredAt, beat = o.beat;
    const pulse = o.on ? Math.exp(-((((beat % 1) + 1) % 1) * 5)) : 0;
    const ink = '#111', paper = '#fff7d6', panel = comic ? paper : 'rgba(11,15,26,0.82)', txt = comic ? ink : '#fff';
    const box = (x: number, y: number, w: number, h: number, fill: string, tilt = 0) => {
      g.save(); g.translate(x + w / 2, y + h / 2); g.rotate(tilt); g.translate(-w / 2, -h / 2);
      if (comic) { g.fillStyle = ink; g.fillRect(u * 0.45, u * 0.45, w, h); }
      g.fillStyle = fill; g.fillRect(0, 0, w, h); if (comic) { g.strokeStyle = ink; g.lineWidth = u * 0.3; g.strokeRect(0, 0, w, h); } g.restore();
    };
    const F = (wt: number, px: number) => `${wt} ${px}px ${comic ? "'Comic Sans MS', 'Comic Neue', 'Chalkboard SE', sans-serif" : "'Arial Narrow', 'Roboto Condensed', Arial, sans-serif"}`;
    g.save(); g.textBaseline = 'alphabetic';
    if (comic) { g.strokeStyle = ink; g.lineWidth = u * 1.1; g.strokeRect(u * 0.55, u * 0.55, W - u * 1.1, H - u * 1.1); g.strokeStyle = '#fff'; g.lineWidth = u * 0.35; g.strokeRect(u * 1.3, u * 1.3, W - u * 2.6, H - u * 2.6); }
    // mission card, under the event's logo
    const mx = u * 2.4, my = o.top + u * 1.2; g.font = F(800, u * 2.1); const mw = Math.max(g.measureText(o.mission).width, (g.font = F(600, u * 1.25), g.measureText(o.sub).width)) + u * 4;
    box(mx, my, mw, u * 6.2, panel, comic ? -0.02 : 0); if (!comic) { g.fillStyle = GOOG[0]; g.fillRect(mx, my, u * 0.5, u * 6.2); }
    g.textAlign = 'left'; g.fillStyle = comic ? GOOG[1] : GOOG[2]; g.font = F(800, u * 1.05); g.fillText('MISSION', mx + u * 1.4, my + u * 1.7);
    g.fillStyle = txt; g.font = F(800, u * 2.1); g.fillText(o.mission, mx + u * 1.4, my + u * 3.9); g.fillStyle = comic ? '#333' : '#cfd6e4'; g.font = F(600, u * 1.25); g.fillText(o.sub, mx + u * 1.4, my + u * 5.4);
    // place title when arriving
    if (since < 5) {
      const a = Math.min(1, since * 3, (5 - since) * 2); g.globalAlpha = a; g.textAlign = 'center';
      g.font = F(900, u * 1.3); const t1 = 'NOW ENTERING', t2 = p.name, t3 = p.sub; g.font = F(900, u * 4.6); const tw = Math.max(g.measureText(t2).width, u * 18) + u * 5;
      box(W / 2 - tw / 2, H * 0.2, tw, u * 9.5, comic ? '#fbbc04' : 'rgba(11,15,26,0.85)', comic ? 0.03 : 0);
      g.fillStyle = comic ? ink : GOOG[2]; g.font = F(900, u * 1.3); g.fillText(t1, W / 2, H * 0.2 + u * 2.3);
      g.fillStyle = comic ? ink : '#fff'; g.font = F(900, u * 4.6); g.fillText(t2, W / 2, H * 0.2 + u * 6.6); g.fillStyle = comic ? '#222' : '#cfd6e4'; g.font = F(600, u * 1.4); g.fillText(t3, W / 2, H * 0.2 + u * 8.6);
      g.globalAlpha = 1;
    }
    // speech bubble in the comic look, a while after arriving
    if (comic && since > 5 && since < 14) {
      g.font = F(900, u * 2); const bw = g.measureText(p.line).width + u * 5, bx = W * 0.58, by = H * 0.22, bh = u * 6;
      g.fillStyle = '#fff'; g.strokeStyle = ink; g.lineWidth = u * 0.3; g.beginPath(); g.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, 7); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(bx + bw * 0.25, by + bh * 0.9); g.lineTo(bx + bw * 0.18, by + bh * 1.5); g.lineTo(bx + bw * 0.36, by + bh * 0.95); g.fill(); g.stroke();
      g.fillStyle = ink; g.textAlign = 'center'; g.fillText(p.line, bx + bw / 2, by + bh / 2 + u * 0.7);
    }
    // minimap and hype on the right, above the QR code and countdown
    const mw2 = u * 17, mh = u * 11, rx = W - u * 2.4 - mw2, ry = H * 0.36;
    box(rx, ry, mw2, mh, comic ? '#f3ecd2' : '#16202c');
    g.save(); g.beginPath(); g.rect(rx, ry, mw2, mh); g.clip(); g.translate(rx + mw2 / 2, ry + mh * 0.78); const off = (this.time * 30 * (p.speed ? 1 : 0.1)) % 60 * u / 20;
    g.strokeStyle = comic ? '#999' : '#3a4656'; g.lineWidth = u * 0.35; for (let y = -mh * 2 + off; y < mh; y += u * 3) { g.beginPath(); g.moveTo(-mw2, y); g.lineTo(mw2, y); g.stroke(); }
    for (const x of [-3, 3.5, 7.5]) { g.beginPath(); g.moveTo(x * u, -mh); g.lineTo(x * u, mh); g.stroke(); }
    const gr = g.createLinearGradient(0, 0, 0, -mh * 0.6); GOOG.forEach((c, i) => gr.addColorStop(i / 3, c)); g.strokeStyle = gr; g.lineWidth = u * 0.4;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -u * 3); g.lineTo(u * 3.5, -u * 3); g.lineTo(u * 3.5, -mh); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(u * 3.5, -u * 5.2, u * (0.9 + pulse * 0.2), 0, 7); g.fill(); g.strokeStyle = GOOG[0]; g.lineWidth = u * 0.2; g.stroke(); g.fillStyle = GOOG[0]; g.font = F(900, u * 0.85); g.textAlign = 'center'; g.fillText('DF', u * 3.5, -u * 4.9);
    g.fillStyle = GOOG[2]; g.beginPath(); g.moveTo(0, -u * 0.8); g.lineTo(u * 0.6, u * 0.6); g.lineTo(0, u * 0.25); g.lineTo(-u * 0.6, u * 0.6); g.closePath(); g.fill(); g.restore();
    g.textAlign = 'left'; g.font = F(800, u * 1.15); g.fillStyle = comic ? ink : '#fff'; g.fillText(p.name, rx + u * 0.8, ry + u * 1.6);
    g.textAlign = 'right'; g.fillText(p.speed ? Math.round(this.kmh) + ' km/h' : 'ON FOOT', rx + mw2 - u * 0.8, ry + u * 1.6);
    const hy = ry + mh + u * 1.2; box(rx, hy - u * 0.4, mw2, u * 4.6, panel); g.font = F(800, u * 1.0); g.fillStyle = txt; g.textAlign = 'left'; g.fillText('CROWD HYPE', rx + u * 0.8, hy + u * 1.0);
    const lvl = o.on ? Math.round(5 + o.level * 7 + pulse * 4) : 2;
    const bw2 = (mw2 - u * 1.6) / 16; for (let i = 0; i < 16; i++) { g.fillStyle = i < lvl ? GOOG[Math.floor(i / 4)] : comic ? '#0002' : '#ffffff22'; g.fillRect(rx + u * 0.8 + i * bw2, hy + u * 1.6, bw2 - u * 0.2, u * 2.1); }
    g.restore();
  }

  /** The word the drop shows. */
  dropWord(g: CanvasRenderingContext2D, W: number, H: number, age: number, n: number) {
    if (age > 1.2) return; const u = Math.min(W / 100, H / 45), a = Math.min(1, (1.2 - age) * 3);
    const word = this.comic ? ['BOOM!', 'POW!', 'WHAM!', 'ZAP!'][n % 4] : 'DROP!';
    g.save(); g.globalAlpha = a; g.translate(W / 2, H * 0.42); g.rotate(-0.12); g.scale(1 + (1 - a) * 0.3, 1 + (1 - a) * 0.3);
    g.font = `900 ${u * 9}px Impact, 'Arial Black', sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = u * 0.8; g.strokeStyle = '#111'; g.strokeText(word, 0, 0); g.fillStyle = GOOG[n % 4]; g.fillText(word, 0, 0); g.restore();
  }
}
