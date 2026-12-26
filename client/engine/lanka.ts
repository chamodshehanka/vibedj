// Sri Lankan stage visuals: landmarks along a road, elephants and peacocks, and surfers on the south coast. They are
// drawn as neon outlines, like the other visuals, and move on the beat. No religious symbols, so they suit any crowd.
// The landmark and elephant shapes follow the 3D island on the DevFest Sri Lanka 2026 website
// (github.com/gdgsrilanka/devfest-sri-lanka-2026, lib/scene/landmarks.ts).
//
// Flashing: lights chase and glow with the beat, but nothing fills the screen or strobes; the drop's one flash is in
// visuals.ts.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Pulse } from './visuals';

export interface Look { color(i: number): T.Color; additive: boolean }
export interface Beat {
  p: Pulse; t: number; kick: number; amp: number; hot: number; travel: number;
  /** Seconds since the last drop. */
  age: number;
  /** Screen height in pixels, for dot sizes. */
  h: number;
  /** How far the view reaches sideways at one unit away: about 1 on a 16:9 screen, more on a wide LED wall. */
  wide: number;
}
export interface LankaScene { group: T.Group; frame(b: Beat): void }

export const TAU = Math.PI * 2;
export const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
export const GOLD = new T.Color('#ffbe29');
export const WHITE = new T.Color('#ffffff');

/** One outline colour and one faint fill, shared by the parts of one object. */
export class Neon {
  line: T.LineBasicMaterial;
  fill: T.MeshBasicMaterial;
  constructor(private look: Look, private base = 0.09) {
    const blending = look.additive ? T.AdditiveBlending : T.NormalBlending;
    this.line = new T.LineBasicMaterial({ transparent: true, depthWrite: false, blending });
    this.fill = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, blending, side: T.DoubleSide });
  }
  set(c: T.Color, bright: number, fade = 1) {
    this.line.color.copy(c); if (this.look.additive) this.line.color.multiplyScalar(bright);
    this.line.opacity = Math.min(1, 0.95 * fade);
    this.fill.color.copy(c);
    this.fill.opacity = (this.look.additive ? this.base * bright : 0.16) * fade;
  }
}

/** A part: a geometry placed, turned and sized inside its object. */
export type Part = [T.BufferGeometry, number, number, number, number?, number?, number?, number?, number?, number?];

/** Joins parts that never move apart into one geometry, so each object costs two draws. */
export function merge(parts: Part[]): T.BufferGeometry {
  const m = new T.Matrix4(), e = new T.Euler(), q = new T.Quaternion(), v = new T.Vector3(), s = new T.Vector3();
  return mergeGeometries(parts.map(([g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1]) => {
    const c = (g.index ? g.toNonIndexed() : g.clone()); c.deleteAttribute('uv'); c.deleteAttribute('normal');
    m.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), s.set(sx, sy, sz)); c.applyMatrix4(m); return c;
  }))!;
}

/** The outline and fill of a geometry, as a group to move. */
export function shape(geo: T.BufferGeometry, n: Neon, angle = 20): T.Group {
  const g = new T.Group();
  g.add(new T.Mesh(geo, n.fill), new T.LineSegments(new T.EdgesGeometry(geo, angle), n.line));
  return g;
}

/** Soft round dots whose brightness runs along them on the beat, for strings of lights. */
export function chaseMaterial(additive: boolean) {
  return new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending,
    uniforms: { beat: { value: 0 }, glow: { value: 1 }, size: { value: 60 }, shift: { value: 0 }, wrap: { value: 0 } },
    // With wrap set, the dots slide towards the crowd by shift and go round again, each on its own.
    vertexShader: 'attribute float seed; attribute vec3 color; uniform float beat,glow,size,shift,wrap; varying vec3 v; varying float a; void main(){ v=color; float ch=.5+.5*cos(fract(seed-beat*.25)*6.2831); a=(.35+.65*ch)*glow; vec3 p=position; if(wrap>0.){ p.z=-mod(-p.z-shift,wrap); a*=min(1.,-p.z/8.)*min(1.,(wrap+p.z)/6.); } vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=min(size*(.55+ch*.5)/max(1.,-q.z),28.); gl_Position=projectionMatrix*q; }',
    fragmentShader: 'varying vec3 v; varying float a; void main(){ float d=length(gl_PointCoord-.5)*2.; float f=smoothstep(1.,.15,d)*a; gl_FragColor=vec4(mix(v,vec3(1.),.4*f),f); }',
  });
}

export function dots(points: number[][], colors: T.Color[], seeds: number[]): T.BufferGeometry {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(points.flat()), 3));
  g.setAttribute('color', new T.BufferAttribute(new Float32Array(colors.flatMap((c) => [c.r, c.g, c.b])), 3));
  g.setAttribute('seed', new T.BufferAttribute(new Float32Array(seeds), 1));
  return g;
}

/* ---------- landmarks ---------- */

/** A jagged rock, like Sigiriya: a cylinder with its points pushed about, the same every time. */
function rock() {
  const g = new T.CylinderGeometry(1.9, 2.6, 4.6, 11, 3), a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i), k = 1 + (hash(x * 3.1 + y * 7.3 + z * 1.7) - 0.5) * 0.28;
    a.setXYZ(i, x * k, y + (hash(z * 5.3 + x) - 0.5) * 0.2, z * k);
  }
  return g;
}

type Kind = 'lotus' | 'sigiriya' | 'towers' | 'lighthouse' | 'palm';
type Mark = { g: T.Group; n: Neon; kind: Kind; i: number; base: number; crown?: T.Group; beam?: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>; side: number };

/** Lotus Tower, Sigiriya, Colombo's twin towers, Galle lighthouse and palms along both sides of a road, under the Nine Arch Bridge. */
export function landmarks(look: Look): LankaScene {
  const group = new T.Group(), DEPTH = 96, PER = 6, GROUND = -8;
  const geos: Record<Kind, T.BufferGeometry> = {
    lotus: merge([
      [new T.BoxGeometry(2, 0.5, 2), 0, 0.25, 0], [new T.CylinderGeometry(0.75, 1.05, 0.6, 8), 0, 0.8, 0], [new T.CylinderGeometry(0.26, 0.48, 7, 10), 0, 4.6, 0],
      [new T.CylinderGeometry(0.14, 0.24, 1.2, 8), 0, 10, 0], [new T.ConeGeometry(0.12, 1.8, 6), 0, 11.5, 0],
    ]),
    sigiriya: merge([
      [rock(), 0, 2.3, 0], [new T.CylinderGeometry(1.7, 1.85, 0.35, 11), 0, 4.62, 0],
      ...[-1, 1].map((s): Part => [new T.BoxGeometry(0.55, 0.55, 0.9), s * 0.55, 0.28, 2.9]),
      ...Array.from({ length: 5 }, (_, i): Part => [new T.BoxGeometry(0.5, 0.12, 0.3), 0, 0.08 + i * 0.24, 2.7 - i * 0.2]),
    ]),
    // Two tall glass towers side by side, with a low block between them.
    towers: merge([
      ...[-0.75, 0.75].map((x): Part => [new T.BoxGeometry(1.1, 6.4, 1.1, 1, 8, 1), x, 3.2, 0]),
      ...[-0.75, 0.75].map((x): Part => [new T.BoxGeometry(0.5, 0.5, 0.5), x, 6.65, 0]),
      [new T.BoxGeometry(2.9, 1, 1.5), 0, 0.5, 0],
    ]),
    lighthouse: merge([
      [new T.CylinderGeometry(0.55, 0.65, 0.4, 10), 0, 0.2, 0], [new T.CylinderGeometry(0.3, 0.42, 3, 12), 0, 1.9, 0], [new T.CylinderGeometry(0.48, 0.48, 0.1, 12), 0, 3.45, 0],
      [new T.CylinderGeometry(0.28, 0.28, 0.45, 10), 0, 3.73, 0], [new T.ConeGeometry(0.36, 0.45, 10), 0, 4.18, 0],
      [new T.BoxGeometry(1, 0.7, 0.8), -1.3, 0.35, -0.4], [new T.ConeGeometry(0.75, 0.45, 4), -1.3, 0.92, -0.4, 0, Math.PI / 4, 0, 1, 1, 0.8],
    ]),
    palm: merge(Array.from({ length: 3 }, (_, s): Part => [new T.CylinderGeometry(0.06, 0.08, 0.6, 5), s * 0.05, 0.3 + s * 0.6, 0, 0, 0, -0.08])),
  };
  const petals = merge(Array.from({ length: 10 }, (_, i): Part => {
    const a = (i / 10) * TAU, x = Math.cos(a) * 0.42, z = -Math.sin(a) * 0.42;
    return [new T.SphereGeometry(0.5, 8, 6), x, 0, z, 0, a, -0.4, 0.3, 1.3, 0.55];
  }).concat([[new T.SphereGeometry(0.42, 8, 6), 0, 0.1, 0]]));
  const leaves = merge(Array.from({ length: 7 }, (_, l): Part => {
    const a = (l / 7) * TAU; return [new T.ConeGeometry(0.16, 1.1, 4), Math.cos(a) * 0.48, -0.1, -Math.sin(a) * 0.48, 0, a, -Math.PI / 2 - 0.5, 1, 1, 0.3];
  }));
  // Each side cycles through these; palms fill the gaps.
  const order: Kind[][] = [['lotus', 'palm', 'towers', 'palm', 'sigiriya', 'palm'], ['palm', 'lighthouse', 'palm', 'sigiriya', 'palm', 'towers']];
  const size: Record<Kind, number> = { lotus: 1.75, sigiriya: 2.4, towers: 1.9, lighthouse: 2.8, palm: 3.4 };
  const marks: Mark[] = [];
  order.forEach((list, side) => list.forEach((kind, j) => {
    const i = side * PER + j, n = new Neon(look), g = shape(geos[kind], n, kind === 'sigiriya' ? 28 : 20), base = size[kind] * (0.9 + hash(i) * 0.2);
    const m: Mark = { g, n, kind, i, base, side };
    if (kind === 'lotus') { m.crown = shape(petals, n); m.crown.position.y = 8.6; g.add(m.crown); }
    if (kind === 'palm') { m.crown = shape(leaves, n); m.crown.position.set(0.1, 1.8, 0); g.add(m.crown); g.rotation.y = hash(i + 4) * TAU; }
    if (kind === 'lighthouse') {
      const cone = new T.ConeGeometry(0.9, 9, 20, 1, true); cone.rotateZ(Math.PI / 2); cone.translate(4.5, 0, 0);
      m.beam = new T.Mesh(cone, new T.MeshBasicMaterial({ color: GOLD, transparent: true, depthWrite: false, side: T.DoubleSide, blending: look.additive ? T.AdditiveBlending : T.NormalBlending }));
      m.beam.position.y = 3.73; g.add(m.beam);
    }
    group.add(g); marks.push(m);
  }));

  // The Nine Arch Bridge across the road, with a train that crosses on the beat.
  const bridgeN = new Neon(look), trainN = new Neon(look, 0.25), W = 36, PIERS = 10, span = W / (PIERS - 1);
  const bridge = shape(merge([
    [new T.BoxGeometry(W + 2, 0.7, 1.6), 0, 12.3, 0],
    ...Array.from({ length: PIERS }, (_, i): Part => [new T.BoxGeometry(0.7, 12, 1.6), -W / 2 + i * span, 6, 0]),
    ...Array.from({ length: PIERS - 1 }, (_, i): Part => [new T.TorusGeometry(span / 2 - 0.35, 0.22, 4, 12, Math.PI), -W / 2 + (i + 0.5) * span, 9.6, 0, 0, 0, 0, 1, 1, 4]),
  ]), bridgeN);
  bridge.position.y = GROUND; group.add(bridge);
  const train = shape(merge(Array.from({ length: 4 }, (_, i): Part => [new T.BoxGeometry(3, 1.4, 1.3), -i * 3.3, 0, 0])), trainN);
  train.position.y = 13.4; bridge.add(train);

  // The road: lines down both edges and across, sliding towards the crowd.
  const road: number[] = [];
  for (const x of [-7, -3.5, 3.5, 7]) road.push(x, GROUND, 6, x, GROUND, -DEPTH);
  for (let z = 0; z < DEPTH; z += 6) road.push(-7, GROUND, -z, 7, GROUND, -z);
  const roadGeo = new T.BufferGeometry(); roadGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(road), 3));
  const roadMat = new T.LineBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.55, blending: look.additive ? T.AdditiveBlending : T.NormalBlending });
  const lines = new T.LineSegments(roadGeo, roadMat); group.add(lines);

  return {
    group,
    frame({ p, t, kick, amp, hot, travel, wide }) {
      // On a wide wall the landmarks stand further out, so the road is not lost in the middle.
      const bar = Math.floor(p.beat / 4), n = marks.length / 2, out = Math.max(1, Math.sqrt(wide));
      for (const m of marks) {
        const j = m.i % n, z = (((j / n) * DEPTH + travel) % DEPTH + DEPTH) % DEPTH, near = z / DEPTH, fade = Math.min(1, near * 3) * Math.min(1, (1 - near) * 8);
        m.g.position.set((m.side ? 1 : -1) * (13 + hash(m.i + 1) * 4 + (m.kind === 'palm' ? -3 : 0)) * out, GROUND, z - DEPTH + 6);
        const s = m.base * (1 + hot * 0.12);
        m.g.scale.set(s, s * (1 + kick * 0.06 + p.build * 0.08), s);
        m.n.set(look.color(m.i + bar + (m.kind === 'palm' ? 3 : 0)), 0.55 + amp * 0.45 + kick * 0.35 + hot * 0.6, fade);
        if (m.kind === 'lotus' && m.crown) { const open = 0.1 + kick * 0.3 + hot * 0.7 - p.build * 0.15; m.crown.scale.set(1 + open, 1 - open * 0.2, 1 + open); m.crown.rotation.y = t * 0.6; }
        if (m.kind === 'palm' && m.crown) m.crown.rotation.set(Math.sin(t * 1.1 + m.i) * 0.08, 0, Math.sin(t * 1.3 + m.i) * 0.1 + kick * 0.06);
        if (m.beam) { m.beam.rotation.y = (p.on ? p.beat : t) * Math.PI / 4; m.beam.material.opacity = (0.1 + amp * 0.12 + hot * 0.2) * fade * (look.additive ? 1 : 0.6); }
      }
      // The bridge comes past once a lap, halfway between the landmarks.
      const bz = (((DEPTH / (2 * n)) + travel) % DEPTH + DEPTH) % DEPTH, bnear = bz / DEPTH;
      bridge.position.z = bz - DEPTH + 6;
      const bfade = Math.min(1, bnear * 3) * Math.min(1, (1 - bnear) * 10);
      bridgeN.set(look.color(bar + 1), 0.5 + amp * 0.4 + kick * 0.3 + hot * 0.5, bfade);
      trainN.set(look.color(bar + 2), 0.8 + amp * 0.4 + hot * 0.6, bfade);
      const lap = 32, u = ((p.on ? p.beat : t * 2) % lap) / lap; train.position.x = -W / 2 - 14 + u * (W + 28);
      lines.position.z = ((travel % 6) + 6) % 6;
      roadMat.color.copy(look.color(bar)).multiplyScalar(look.additive ? 0.35 + kick * 0.25 + hot * 0.3 : 1);
      group.rotation.z = Math.sin(t * 0.2) * 0.02;
    },
  };
}


/* ---------- shared: palms ---------- */

/** A palm with a trunk that leans and curves, and a crown of leaves to sway. */
function palmTree(n: Neon, lean: number): { g: T.Group; crown: T.Group } {
  const parts: Part[] = []; let x = 0, y = 0;
  for (let s = 0; s < 6; s++) { const a = lean * (0.3 + s * 0.12); parts.push([new T.CylinderGeometry(0.07, 0.09, 0.55, 5), x, y + 0.27, 0, 0, 0, -a]); x += Math.sin(a) * 0.55; y += Math.cos(a) * 0.55; }
  const g = shape(merge(parts), n);
  const crown = shape(merge(Array.from({ length: 8 }, (_, l): Part => {
    const a = (l / 8) * TAU; return [new T.ConeGeometry(0.16, 1.3, 4), Math.cos(a) * 0.55, -0.15, -Math.sin(a) * 0.55, 0, a, -Math.PI / 2 - 0.55, 1, 1, 0.3];
  })), n);
  crown.position.set(x, y, 0); g.add(crown);
  return { g, crown };
}

/* ---------- wildlife ---------- */

/** A herd of elephants walking in step across the stage, a calf among them, with two peacocks in front that open their tails on the drop. */
export function wildlife(look: Look): LankaScene {
  const group = new T.Group(), COUNT = 6, GAP = 17, SPAN = COUNT * GAP, GROUND = -8, Z = -40, SCALE = 2.7;
  const torso: Part[] = [
    [new T.SphereGeometry(1, 10, 8), 0, 1.15, 0, 0, 0, 0, 1.35, 0.95, 0.9],
    [new T.SphereGeometry(0.62, 10, 8), 1.45, 1.55, 0],
    ...[1, -1].map((s): Part => [new T.CylinderGeometry(0.5, 0.5, 0.06, 10), 1.2, 1.6, s * 0.55, Math.PI / 2, s * 0.4, 0]),
    [new T.CylinderGeometry(0.03, 0.03, 0.7, 4), -1.38, 1, 0, 0, 0, 0.3],
  ];
  const tusker = merge([...torso, ...[1, -1].map((s): Part => [new T.ConeGeometry(0.06, 0.5, 5), 2.0, 1.15, s * 0.22, 0, 0, -2.1])]), plain = merge(torso);
  const legGeo = new T.CylinderGeometry(0.24, 0.27, 1, 7); legGeo.translate(0, -0.5, 0);
  const trunkGeo = new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(0.3, -0.5, 0), new T.Vector3(0.25, -1, 0), new T.Vector3(0.45, -1.25, 0)]), 10, 0.13, 6);

  type Ele = { g: T.Group; n: Neon; legs: T.Group[]; trunk: T.Group; i: number; size: number };
  const herd: Ele[] = [];
  for (let i = 0; i < COUNT; i++) {
    // The third is a calf, close behind its mother.
    const calf = i === 2, n = new Neon(look, 0.07), g = shape(i === 0 ? tusker : plain, n);
    const legs = [[0.75, 0.45], [0.75, -0.45], [-0.75, 0.45], [-0.75, -0.45]].map(([x, z]) => { const l = shape(legGeo, n); l.position.set(x, 1, z); g.add(l); return l; });
    const trunk = shape(trunkGeo, n, 30); trunk.position.set(1.9, 1.5, 0); g.add(trunk);
    g.rotation.y = -0.18; group.add(g); herd.push({ g, n, legs, trunk, i, size: SCALE * (calf ? 0.55 : 0.9 + hash(i + 2) * 0.2) });
  }

  // Peacocks: a body, a neck and a crest, and a tail of feathers that fans out, with an eye at each tip.
  const FEATHERS = 17;
  const birdGeo = merge([
    [new T.SphereGeometry(0.5, 10, 8), 0, 1.15, 0, 0, 0, 0, 0.8, 1.1, 0.75],
    [new T.CylinderGeometry(0.11, 0.2, 1, 8), 0.08, 1.95, 0, 0, 0, -0.12],
    [new T.SphereGeometry(0.2, 8, 6), 0.16, 2.55, 0], [new T.ConeGeometry(0.07, 0.3, 5), 0.42, 2.52, 0, 0, 0, -Math.PI / 2],
    ...[-0.3, 0, 0.3].map((a): Part => [new T.CylinderGeometry(0.015, 0.015, 0.4, 3), 0.16 + Math.sin(a) * 0.2, 2.9, 0, 0, 0, -a]),
    ...[-0.18, 0.18].map((x): Part => [new T.CylinderGeometry(0.035, 0.035, 0.75, 4), x, 0.38, 0]),
  ]);
  const featherGeo = new T.CylinderGeometry(0.03, 0.09, 1, 4); featherGeo.translate(0, 0.5, 0);
  const eyeMat = chaseMaterial(look.additive);
  type Bird = { g: T.Group; body: Neon; tail: Neon; feathers: T.Group[]; eyes: T.BufferAttribute; side: number; open: number };
  const birds: Bird[] = [-1, 1].map((side) => {
    const body = new Neon(look, 0.12), tail = new Neon(look, 0.05), g = shape(birdGeo, body);
    const fan = new T.Group(); fan.position.set(0, 1.2, -0.3); g.add(fan);
    const feathers = Array.from({ length: FEATHERS }, () => { const f = shape(featherGeo, tail); fan.add(f); return f; });
    const eyes = dots(feathers.map(() => [0, 0, 0]), feathers.map((_, k) => (k % 2 ? GOLD : WHITE)), feathers.map((_, k) => k / FEATHERS));
    const pts = new T.Points(eyes, eyeMat); pts.frustumCulled = false; fan.add(pts);
    group.add(g);
    return { g, body, tail, feathers, eyes: eyes.attributes.position as T.BufferAttribute, side, open: 0 };
  });

  // Hills far behind, and the ground the herd walks on.
  const hill: T.Vector3[] = [];
  for (let k = 0; k <= 80; k++) { const x = -120 + k * 3; hill.push(new T.Vector3(x, GROUND + 7 + Math.sin(x * 0.05) * 4 + Math.sin(x * 0.13 + 1) * 2 + hash(k) * 0.8, -80)); }
  const landMat = new T.LineBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.6, blending: look.additive ? T.AdditiveBlending : T.NormalBlending });
  group.add(new T.Line(new T.BufferGeometry().setFromPoints(hill), landMat));
  group.add(new T.LineSegments(new T.BufferGeometry().setFromPoints([new T.Vector3(-90, GROUND, Z + 3), new T.Vector3(90, GROUND, Z + 3), new T.Vector3(-90, GROUND, Z - 4), new T.Vector3(90, GROUND, Z - 4)]), landMat));
  const palmN = new Neon(look, 0.08), palms = [-1, 1].map((s) => { const p = palmTree(palmN, -s * 0.5); p.g.scale.setScalar(4.2); group.add(p.g); return p; });
  let walk = 0, last = 0;

  return {
    group,
    frame({ p, t, kick, amp, hot, h, wide }) {
      const dt = Math.min(0.1, Math.max(0, t - last)); last = t;
      walk += dt * (p.on ? 2 + p.build * 1.4 + hot * 1.6 : 0.9);
      const bar = Math.floor(p.beat / 4), step = p.on ? p.beat * Math.PI : t * 2.4, edge = Math.max(SPAN / 2, -Z * wide * 1.05);
      for (const e of herd) {
        const x = (((e.i * GAP + (e.i === 2 ? -GAP * 0.55 : 0) + walk) % SPAN) + SPAN) % SPAN - SPAN / 2, s = e.size;
        // Spread over the width of the screen, and fade at the ends of the walk.
        const fx = x * (edge * 2 / SPAN), fade = Math.min(1, (SPAN / 2 - Math.abs(x)) / 6);
        e.g.scale.setScalar(s); e.g.position.set(fx, GROUND + Math.abs(Math.sin(step)) * 0.1 * s, Z + (e.i % 2) * 2);
        e.legs.forEach((l, k) => { l.rotation.z = Math.sin(step + (k === 0 || k === 3 ? 0 : Math.PI)) * 0.32; });
        // The trunk swings with the bar and goes up on the drop, like a trumpet call.
        e.trunk.rotation.z = Math.sin(p.beat * Math.PI / 2 + e.i) * 0.2 + kick * 0.15 + hot * 1.5 + p.build * 0.35;
        e.n.set(look.color(e.i + bar).clone().lerp(WHITE, look.additive ? 0.4 : 0), 0.5 + amp * 0.35 + kick * 0.25 + hot * 0.5, fade);
      }
      for (const b of birds) {
        // The tail is folded at rest, rises through the build and opens wide on the drop, with a shiver.
        const want = Math.min(1, (p.on ? 0.15 + amp * 0.2 : 0.1) + p.build * 0.6 + hot * 1.2);
        b.open += (want - b.open) * Math.min(1, dt * 4);
        const o = b.open, spread = 0.35 + o * 2.85, tilt = (1 - o) * 2.1, shiver = Math.sin(t * 22) * 0.025 * o * (hot + p.build);
        b.g.position.set(b.side * Math.max(8, 15 * wide * 0.55), GROUND + 1.6, -15); b.g.scale.set((b.side > 0 ? -1 : 1) * 2.3, 2.3, 2.3);
        b.feathers.forEach((f, k) => {
          const u = k / (FEATHERS - 1) - 0.5, a = u * spread + tilt + shiver * (k % 2 ? 1 : -1), len = 1.6 + o * (1.5 - Math.abs(u) * 1.2);
          f.rotation.z = a; f.scale.set(1, len, 1);
          b.eyes.setXYZ(k, -Math.sin(a) * len, Math.cos(a) * len, 0.02);
        });
        b.eyes.needsUpdate = true;
        b.body.set(look.color(bar + 3), 0.6 + amp * 0.3 + kick * 0.3 + hot * 0.4);
        b.tail.set(look.color(bar + 2), 0.45 + amp * 0.3 + o * 0.4 + kick * 0.2);
      }
      eyeMat.uniforms.beat.value = p.on ? p.beat : t * 2; eyeMat.uniforms.glow.value = 0.4 + birds[0].open * 0.6 + hot * 0.4; eyeMat.uniforms.size.value = (h / 720) * (200 + kick * 60);
      palms.forEach((pl, k) => {
        const s = k ? 1 : -1; pl.g.position.set(s * Math.max(16, 24 * wide * 0.85), GROUND, -24);
        pl.crown.rotation.set(Math.sin(t * 1.1 + k) * 0.08, 0, Math.sin(t * 1.3 + k) * 0.1 + kick * 0.05);
      });
      palmN.set(look.color(bar + 1), 0.45 + amp * 0.3 + kick * 0.2 + hot * 0.4);
      landMat.color.copy(look.color(bar)).multiplyScalar(look.additive ? 0.4 + hot * 0.3 : 1);
    },
  };
}

/* ---------- surf ---------- */

/** Waves rolling in to a south-coast beach at sunset, surfers riding them, and stilt fishermen out in the water. */
export function surf(look: Look): LankaScene {
  const group = new T.Group(), GROUND = -8, ROWS = 36, COLS = 90, FAR = 120;
  const blending = look.additive ? T.AdditiveBlending : T.NormalBlending;
  let swell = 0.8, phase = 0, half = 70;
  const sea = (x: number, z: number) => {
    const d = Math.min(1, -z / 26);
    return GROUND + swell * d * (Math.sin(z * 0.2 + phase + x * 0.035) * 1.1 + Math.sin(x * 0.08 - z * 0.07 + phase * 0.6) * 0.45);
  };

  // The sea: lines across the screen whose points rise and fall each frame.
  const pos = new Float32Array(ROWS * (COLS - 1) * 6), seaGeo = new T.BufferGeometry();
  seaGeo.setAttribute('position', new T.BufferAttribute(pos, 3));
  const seaMat = new T.LineBasicMaterial({ transparent: true, depthWrite: false, blending });
  const water = new T.LineSegments(seaGeo, seaMat); water.frustumCulled = false; group.add(water);
  const rowZ = Array.from({ length: ROWS }, (_, r) => -4 - (r / (ROWS - 1)) ** 1.3 * FAR);

  // A sunset made of bars, with gaps that widen near the sea.
  const R = 30, bars: Part[] = []; let y = R;
  while (y > -R * 0.3) {
    const low = Math.max(0, R * 0.4 - y), hh = low ? Math.max(0.5, 2 - low * 0.12) : 2.2, yc = y - hh / 2, w = 2 * Math.sqrt(Math.max(0, R * R - yc * yc));
    if (w > 0.5) bars.push([new T.PlaneGeometry(w, hh), 0, yc, 0]);
    y -= hh + (low ? 0.35 + low * 0.1 : 0);
  }
  const sunGeo = merge(bars), sp = sunGeo.attributes.position, sc = new Float32Array(sp.count * 3);
  const c0 = look.color(0).clone(), c1 = look.color(2).clone(), c = new T.Color();
  for (let i = 0; i < sp.count; i++) { c.copy(c0).lerp(c1, Math.min(1, Math.max(0, (R - sp.getY(i)) / (R * 1.3)))); sc.set([c.r, c.g, c.b], i * 3); }
  sunGeo.setAttribute('color', new T.BufferAttribute(sc, 3));
  const sunMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, blending, opacity: 0.8 });
  const sun = new T.Mesh(sunGeo, sunMat); sun.position.set(0, GROUND - 2, -FAR); group.add(sun);

  // Surfers: a board and a crouched rider, the same shape for all, each with its own colour.
  const riderGeo = merge([
    [new T.SphereGeometry(1, 12, 6), 0, 0, 0, 0, 0, 0, 1.4, 0.06, 0.34],
    ...[-1, 1].map((s): Part => [new T.CylinderGeometry(0.07, 0.08, 0.95, 5), s * 0.38, 0.45, 0, 0, 0, s * 0.42]),
    [new T.CylinderGeometry(0.14, 0.11, 0.85, 6), 0.05, 1.25, 0, 0, 0, -0.25],
    [new T.SphereGeometry(0.19, 8, 6), 0.18, 1.85, 0],
    [new T.BoxGeometry(1.9, 0.08, 0.08), 0, 1.45, 0, 0, 0, -0.32],
  ]);
  type Rider = { g: T.Group; n: Neon; i: number; z: number };
  const riders: Rider[] = [0, 1, 2].map((i) => { const n = new Neon(look, 0.15), g = shape(riderGeo, n); g.scale.setScalar(1.7); group.add(g); return { g, n, i, z: -15 - i * 10 }; });

  // Stilt fishermen: a pole in the water, a crossbar, a man sitting on it and his rod.
  const stiltGeo = merge([
    [new T.CylinderGeometry(0.06, 0.08, 4.4, 5), 0, 2.2, 0], [new T.BoxGeometry(0.9, 0.07, 0.07), 0, 3.2, 0], [new T.CylinderGeometry(0.03, 0.03, 0.9, 4), 0.25, 3.6, 0, 0, 0, 0.5],
    [new T.CylinderGeometry(0.15, 0.17, 0.7, 6), 0, 3.6, 0, 0, 0, -0.15], [new T.SphereGeometry(0.15, 8, 6), 0.05, 4.1, 0], [new T.ConeGeometry(0.3, 0.18, 8), 0.05, 4.27, 0],
    [new T.CylinderGeometry(0.015, 0.02, 3, 3), 1.2, 4.2, 0, 0, 0, -1.05],
  ]);
  const stiltN = new Neon(look, 0.1);
  const stilts = [[-26, -46], [-19, -52], [-11, -58], [24, -50]].map(([x, z]) => { const g = shape(stiltGeo, stiltN); g.scale.setScalar(1.6); g.position.set(x, GROUND - 1.5, z); group.add(g); return g; });
  const palmN = new Neon(look, 0.08), palms = [-1, 1].map((s) => { const p = palmTree(palmN, -s * 0.7); p.g.scale.setScalar(4.4); group.add(p.g); return p; });

  return {
    group,
    frame({ p, t, kick, amp, hot, travel, age, wide }) {
      const bar = Math.floor(p.beat / 4);
      // Bigger waves with the music, bigger still through the build and after the drop.
      swell += ((p.on ? 0.7 + amp * 1.1 : 0.6) + p.build * 1.4 + hot * 1.8 - swell) * 0.05;
      phase = travel * 0.2; half = Math.max(70, -rowZ[ROWS - 1] * wide * 1.1);
      let k = 0;
      for (const z of rowZ) {
        const xs = half * Math.max(0.3, -z / FAR) + 8;
        let px = -xs, py = sea(px, z);
        for (let j = 1; j < COLS; j++) { const x = -xs + (2 * xs * j) / (COLS - 1), y = sea(x, z); pos.set([px, py, z, x, y, z], k); k += 6; px = x; py = y; }
      }
      seaGeo.attributes.position.needsUpdate = true;
      seaMat.color.copy(look.color(bar + 3)).multiplyScalar(look.additive ? 0.55 + amp * 0.3 + kick * 0.25 + hot * 0.4 : 1);

      sun.scale.setScalar(1 + kick * 0.025 + hot * 0.08 + p.build * 0.05); sun.position.y = GROUND - 3 + Math.sin(t * 0.1) * 0.6;
      sunMat.opacity = look.additive ? 0.8 + amp * 0.15 + hot * 0.2 : 0.9;

      // A jump and a full turn on the drop; otherwise they carve left and right on the beat.
      const jump = age < 1.6 ? Math.sin((age / 1.6) * Math.PI) : 0, spin = age < 1.6 ? (age / 1.6) * TAU : 0;
      for (const r of riders) {
        const range = -r.z * wide * 0.55, x = Math.sin(t * 0.23 + r.i * 2.1) * range + Math.sin(p.beat * Math.PI / 4 + r.i) * 1.5;
        const y = sea(x, r.z), dx = (sea(x + 0.5, r.z) - y) / 0.5, dz = (sea(x, r.z + 0.5) - y) / 0.5;
        r.g.position.set(x, y + 0.1 + jump * (3 + r.i), r.z);
        r.g.rotation.set(Math.atan(dz) * 0.8, 0.3 * Math.cos(t * 0.23 + r.i * 2.1) + spin * (r.i % 2 ? -1 : 1), Math.atan(dx) + Math.sin(p.beat * Math.PI / 2 + r.i) * 0.12 * (0.4 + amp));
        r.n.set(look.color(r.i + bar), 0.65 + amp * 0.35 + kick * 0.3 + hot * 0.5);
      }
      stilts.forEach((g, i) => { g.rotation.z = Math.sin(t * 0.7 + i) * 0.02; });
      stiltN.set(look.color(bar + 1).clone().lerp(WHITE, look.additive ? 0.3 : 0), 0.4 + amp * 0.2 + kick * 0.15 + hot * 0.3);
      palms.forEach((pl, k) => {
        const s = k ? 1 : -1; pl.g.position.set(s * Math.max(15, 20 * wide * 0.85), GROUND - 0.5, -18);
        pl.crown.rotation.set(Math.sin(t * 1.1 + k) * 0.08, 0, Math.sin(t * 1.3 + k) * 0.12 + kick * 0.06);
      });
      palmN.set(look.color(bar + 2), 0.45 + amp * 0.3 + kick * 0.2 + hot * 0.4);
    },
  };
}
