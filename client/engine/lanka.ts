// Sri Lankan stage visuals: Vesak lanterns, landmarks along a road, and a perahera of elephants. They are drawn as
// neon outlines, like the other visuals, and move on the beat. The landmark and elephant shapes follow the 3D island
// on the DevFest Sri Lanka 2026 website (github.com/gdgsrilanka/devfest-sri-lanka-2026, lib/scene/landmarks.ts).
//
// Flashing: lights chase and glow with the beat, but nothing fills the screen or strobes; the drop's one flash is in
// visuals.ts.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Pulse } from './visuals';

export interface Look { color(i: number): T.Color; additive: boolean }
export interface Beat { p: Pulse; t: number; kick: number; amp: number; hot: number; travel: number; /** Screen height in pixels, for dot sizes. */ h: number }
export interface LankaScene { group: T.Group; frame(b: Beat): void }

const TAU = Math.PI * 2;
const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const GOLD = new T.Color('#ffbe29');
const WHITE = new T.Color('#ffffff');

/** One outline colour and one faint fill, shared by the parts of one object. */
class Neon {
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
type Part = [T.BufferGeometry, number, number, number, number?, number?, number?, number?, number?, number?];

/** Joins parts that never move apart into one geometry, so each object costs two draws. */
function merge(parts: Part[]): T.BufferGeometry {
  const m = new T.Matrix4(), e = new T.Euler(), q = new T.Quaternion(), v = new T.Vector3(), s = new T.Vector3();
  return mergeGeometries(parts.map(([g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1]) => {
    const c = (g.index ? g.toNonIndexed() : g.clone()); c.deleteAttribute('uv'); c.deleteAttribute('normal');
    m.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), s.set(sx, sy, sz)); c.applyMatrix4(m); return c;
  }))!;
}

/** The outline and fill of a geometry, as a group to move. */
function shape(geo: T.BufferGeometry, n: Neon, angle = 20): T.Group {
  const g = new T.Group();
  g.add(new T.Mesh(geo, n.fill), new T.LineSegments(new T.EdgesGeometry(geo, angle), n.line));
  return g;
}

/** Soft round dots whose brightness runs along them on the beat, for strings of lights. */
function chaseMaterial(additive: boolean) {
  return new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending,
    uniforms: { beat: { value: 0 }, glow: { value: 1 }, size: { value: 60 }, shift: { value: 0 }, wrap: { value: 0 } },
    // With wrap set, the dots slide towards the crowd by shift and go round again, each on its own.
    vertexShader: 'attribute float seed; attribute vec3 color; uniform float beat,glow,size,shift,wrap; varying vec3 v; varying float a; void main(){ v=color; float ch=.5+.5*cos(fract(seed-beat*.25)*6.2831); a=(.35+.65*ch)*glow; vec3 p=position; if(wrap>0.){ p.z=-mod(-p.z-shift,wrap); a*=min(1.,-p.z/8.)*min(1.,(wrap+p.z)/6.); } vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=min(size*(.55+ch*.5)/max(1.,-q.z),28.); gl_Position=projectionMatrix*q; }',
    fragmentShader: 'varying vec3 v; varying float a; void main(){ float d=length(gl_PointCoord-.5)*2.; float f=smoothstep(1.,.15,d)*a; gl_FragColor=vec4(mix(v,vec3(1.),.4*f),f); }',
  });
}

function dots(points: number[][], colors: T.Color[], seeds: number[]): T.BufferGeometry {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(points.flat()), 3));
  g.setAttribute('color', new T.BufferAttribute(new Float32Array(colors.flatMap((c) => [c.r, c.g, c.b])), 3));
  g.setAttribute('seed', new T.BufferAttribute(new Float32Array(seeds), 1));
  return g;
}

/* ---------- Vesak lanterns ---------- */

/** Rows of Vesak kudu lanterns on strings across the stage, coming towards the crowd, with oil lamps along the floor. */
export function lanterns(look: Look): LankaScene {
  const group = new T.Group(), ROWS = 6, GAP = 12, DEPTH = ROWS * GAP;
  // A star lantern: an eight-sided body with eight points around it and one on top, and paper tails below.
  const body = merge([
    [new T.OctahedronGeometry(1, 0), 0, 0, 0, 0, 0, 0, 1.1, 1.45, 1.1],
    ...Array.from({ length: 8 }, (_, k): Part => { const a = (k / 8) * TAU; return [new T.ConeGeometry(0.22, 0.9, 4), Math.cos(a) * 1.25, 0, Math.sin(a) * 1.25, 0, -a, -Math.PI / 2]; }),
    [new T.ConeGeometry(0.2, 0.8, 4), 0, 1.75, 0],
  ]);
  const tails = merge([-0.4, 0, 0.4].map((x, k): Part => { const p = new T.PlaneGeometry(0.16, 3 + k * 0.4); p.translate(0, -(1.5 + k * 0.2), 0); return [p, x, 0, 0, 0, k * 0.6]; }));
  const glowGeo = new T.SphereGeometry(0.42, 10, 8);
  const wire = new T.LineBasicMaterial({ color: look.additive ? 0x555555 : 0x999999, transparent: true, depthWrite: false });
  type Lamp = { g: T.Group; tail: T.Group; n: Neon; glow: T.MeshBasicMaterial; i: number };
  const rows: { g: T.Group; lamps: Lamp[] }[] = [];
  const sag = (x: number) => 10 - 3.2 * (1 - (x / 26) ** 2);
  for (let r = 0; r < ROWS; r++) {
    const row = new T.Group(), lamps: Lamp[] = [];
    row.add(new T.Line(new T.BufferGeometry().setFromPoints(Array.from({ length: 41 }, (_, k) => { const x = -26 + k * 1.3; return new T.Vector3(x, sag(x), 0); })), wire));
    for (let j = 0; j < 5; j++) {
      const i = r * 5 + j, x = -18 + j * 9 + (r % 2 ? 4.5 : 0) - (r % 2 && j === 4 ? 45 : 0), y = sag(x) - 3;
      const n = new Neon(look, 0.22), g = shape(body, n); g.position.set(x, y, 0);
      const tail = shape(tails, n); tail.position.y = -1.3; g.add(tail);
      const glow = new T.MeshBasicMaterial({ color: GOLD, transparent: true, depthWrite: false, blending: look.additive ? T.AdditiveBlending : T.NormalBlending });
      g.add(new T.Mesh(glowGeo, glow));
      row.add(new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(x, sag(x), 0), new T.Vector3(x, y + 1.6, 0)]), wire));
      row.add(g); lamps.push({ g, tail, n, glow, i });
    }
    group.add(row); rows.push({ g: row, lamps });
  }
  // Pahana: little oil lamps in rows along the floor, flickering.
  const pts: number[][] = [], cols: T.Color[] = [], seeds: number[] = [];
  for (let k = 0; k < 160; k++) { pts.push([(k % 2 ? -1 : 1) * (5 + hash(k) * 16), -8, -hash(k + 5) * DEPTH]); cols.push(GOLD.clone().lerp(new T.Color('#ff7a1a'), hash(k + 3) * 0.6)); seeds.push(hash(k + 9)); }
  const lampMat = chaseMaterial(look.additive), floor = new T.Points(dots(pts, cols, seeds), lampMat); floor.frustumCulled = false; floor.position.z = 4; group.add(floor);

  return {
    group,
    frame({ p, t, kick, amp, hot, travel, h }) {
      const bar = Math.floor(p.beat / 4), beat = Math.floor(p.beat);
      rows.forEach(({ g: row, lamps }, r) => {
        const z = (((r * GAP + travel * 0.8) % DEPTH) + DEPTH) % DEPTH, near = z / DEPTH;
        // Rows fade out before they reach the crowd, so their tails never fill the screen.
        row.position.z = z - DEPTH - 4;
        const fade = Math.min(1, near * 3) * Math.min(1, (1 - near) * 4);
        for (const L of lamps) {
          // Every fourth lantern answers the kick, and the turn moves along on each beat.
          const lead = (L.i + beat) % 4 === 0 ? 1 : 0, c = look.color(L.i + bar);
          L.n.set(c, 0.6 + amp * 0.5 + kick * 0.5 * lead + hot * 0.7, fade);
          L.glow.color.copy(GOLD).lerp(c, 0.35); L.glow.opacity = (0.22 + amp * 0.2 + kick * lead * 0.35 + hot * 0.4) * fade * (look.additive ? 1 : 0.5);
          L.g.rotation.set(0, t * (0.35 + p.build * 1.4) + L.i, Math.sin(p.beat * Math.PI / 2 + L.i * 0.7) * 0.12 * (0.4 + amp) + kick * 0.05);
          L.g.scale.setScalar(1 + kick * 0.1 * lead + hot * 0.3 - p.build * 0.12);
          L.tail.rotation.set(Math.sin(t * 1.7 + L.i) * 0.12, 0, Math.sin(t * 2.1 + L.i) * 0.1 + Math.sin(p.beat * Math.PI) * 0.08 * amp);
        }
      });
      const u = lampMat.uniforms; u.shift.value = travel * 0.8; u.wrap.value = DEPTH;
      u.beat.value = p.beat * 2 + t * 0.5; u.glow.value = 0.6 + amp * 0.4 + hot * 0.5; u.size.value = (h / 720) * (260 + kick * 60);
    },
  };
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

type Kind = 'lotus' | 'sigiriya' | 'stupa' | 'lighthouse' | 'palm';
type Mark = { g: T.Group; n: Neon; kind: Kind; i: number; base: number; crown?: T.Group; beam?: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>; side: number };

/** Lotus Tower, Sigiriya, a stupa, Galle lighthouse and palms along both sides of a road, under the Nine Arch Bridge. */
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
    stupa: merge([
      [new T.CylinderGeometry(2.7, 2.7, 0.3, 16), 0, 0.15, 0], [new T.CylinderGeometry(2.4, 2.4, 0.3, 16), 0, 0.45, 0],
      [new T.SphereGeometry(2, 16, 8, 0, TAU, 0, Math.PI / 2), 0, 0.6, 0, 0, 0, 0, 1, 1.05, 1],
      [new T.BoxGeometry(0.9, 0.6, 0.9), 0, 3, 0], [new T.ConeGeometry(0.35, 2.4, 10), 0, 4.5, 0], [new T.SphereGeometry(0.12, 6, 4), 0, 5.8, 0],
    ]),
    lighthouse: merge([
      [new T.CylinderGeometry(0.55, 0.65, 0.4, 10), 0, 0.2, 0], [new T.CylinderGeometry(0.3, 0.42, 3, 12), 0, 1.9, 0], [new T.CylinderGeometry(0.48, 0.48, 0.1, 12), 0, 3.45, 0],
      [new T.CylinderGeometry(0.28, 0.28, 0.45, 10), 0, 3.73, 0], [new T.SphereGeometry(0.3, 10, 6, 0, TAU, 0, Math.PI / 2), 0, 3.95, 0],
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
  const order: Kind[][] = [['lotus', 'palm', 'stupa', 'palm', 'sigiriya', 'palm'], ['palm', 'lighthouse', 'palm', 'stupa', 'palm', 'lotus']];
  const size: Record<Kind, number> = { lotus: 1.75, sigiriya: 2.4, stupa: 2.6, lighthouse: 2.8, palm: 3.4 };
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
    frame({ p, t, kick, amp, hot, travel }) {
      const bar = Math.floor(p.beat / 4), n = marks.length / 2;
      for (const m of marks) {
        const j = m.i % n, z = (((j / n) * DEPTH + travel) % DEPTH + DEPTH) % DEPTH, near = z / DEPTH, fade = Math.min(1, near * 3) * Math.min(1, (1 - near) * 8);
        m.g.position.set((m.side ? 1 : -1) * (13 + hash(m.i + 1) * 4 + (m.kind === 'palm' ? -3 : 0)), GROUND, z - DEPTH + 6);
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

/* ---------- perahera ---------- */

/** A Kandy Esala Perahera: decorated elephants walk across the stage in step with the beat, with fire dancers between them. */
export function perahera(look: Look): LankaScene {
  const group = new T.Group(), COUNT = 5, GAP = 12, SPAN = COUNT * GAP, GROUND = -8, Z = -22, SCALE = 2.3;
  const body = merge([
    [new T.SphereGeometry(1, 10, 8), 0, 1.15, 0, 0, 0, 0, 1.35, 0.95, 0.9],
    [new T.SphereGeometry(0.62, 10, 8), 1.45, 1.55, 0],
    ...[1, -1].map((s): Part => [new T.CylinderGeometry(0.5, 0.5, 0.06, 10), 1.2, 1.6, s * 0.55, Math.PI / 2, s * 0.4, 0]),
    ...[1, -1].map((s): Part => [new T.ConeGeometry(0.06, 0.5, 5), 2.0, 1.15, s * 0.22, 0, 0, -2.1]),
    [new T.CylinderGeometry(0.03, 0.03, 0.7, 4), -1.38, 1, 0, 0, 0, 0.3],
  ]);
  const legGeo = new T.CylinderGeometry(0.24, 0.27, 1, 7); legGeo.translate(0, -0.5, 0);
  const trunkGeo = new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(0, 0, 0), new T.Vector3(0.3, -0.5, 0), new T.Vector3(0.25, -1, 0), new T.Vector3(0.45, -1.25, 0)]), 10, 0.13, 6);
  // The decorated cloth, the head cloth and the canopy on top.
  const cloth = merge([
    [new T.BoxGeometry(1.7, 0.1, 1.95), 0, 2.05, 0],
    ...[1, -1].map((s): Part => [new T.BoxGeometry(1.7, 0.75, 0.05), 0, 1.65, s * 0.97]),
    [new T.BoxGeometry(0.06, 0.9, 0.9), 2.02, 1.55, 0],
    [new T.CylinderGeometry(0.06, 0.06, 0.6, 5), 0, 2.35, 0], [new T.ConeGeometry(0.55, 0.3, 8), 0, 2.75, 0],
  ]);
  const lightMat = chaseMaterial(look.additive), fireMat = chaseMaterial(look.additive);
  // Lamps along the cloth's edges, and fire wheels of the dancers.
  const lp: number[][] = [], lc: T.Color[] = [], ls: number[] = [];
  for (const s of [1, -1]) for (const y of [1.3, 2.02]) for (let k = 0; k <= 12; k++) { lp.push([-0.84 + k * 0.14, y, s * 1.0]); lc.push(k % 3 ? GOLD : WHITE); ls.push(k / 12); }
  for (let k = 0; k <= 8; k++) { lp.push([2.06, 1.1 + k * 0.1, -0.45 + (k % 2) * 0.9]); lc.push(GOLD); ls.push(k / 8); }
  const lightGeo = dots(lp, lc, ls);
  const fp: number[][] = [], fc: T.Color[] = [], fs: number[] = [];
  for (let k = 0; k < 40; k++) { const a = (k / 40) * TAU, r = k % 2 ? 1.3 : 0.8; fp.push([Math.cos(a) * r, Math.sin(a) * r, 0]); fc.push(GOLD.clone().lerp(new T.Color('#ff4d1a'), hash(k) * 0.8)); fs.push(k / 40); }
  const fireGeo = dots(fp, fc, fs);

  type Ele = { g: T.Group; n: Neon; deco: Neon; legs: T.Group[]; trunk: T.Group; fire: T.Points; i: number };
  const herd: Ele[] = [];
  for (let i = 0; i < COUNT; i++) {
    const n = new Neon(look, 0.06), deco = new Neon(look, 0.2), g = shape(body, n);
    const legs = [[0.75, 0.45], [0.75, -0.45], [-0.75, 0.45], [-0.75, -0.45]].map(([x, z]) => { const l = shape(legGeo, n); l.position.set(x, 1, z); g.add(l); return l; });
    const trunk = shape(trunkGeo, n, 30); trunk.position.set(1.9, 1.5, 0); g.add(trunk);
    g.add(shape(cloth, deco));
    const lights = new T.Points(lightGeo, lightMat); lights.frustumCulled = false; g.add(lights);
    g.scale.setScalar(SCALE); g.rotation.y = -0.18;
    const fire = new T.Points(fireGeo, fireMat); fire.frustumCulled = false; group.add(fire);
    group.add(g); herd.push({ g, n, deco, legs, trunk, fire, i });
  }
  // An arch of lights over the procession, a thorana, and the street.
  const ap: number[][] = [], ac: T.Color[] = [], as: number[] = [];
  for (let k = 0; k < 90; k++) { const x = -34 + k * (68 / 89); ap.push([x, 13 - (x / 34) ** 2 * 7, Z - 6]); ac.push(k % 2 ? GOLD : WHITE); as.push(k / 30); }
  const arch = new T.Points(dots(ap, ac, as), lightMat); arch.frustumCulled = false; group.add(arch);
  const street = new T.LineSegments(new T.BufferGeometry().setFromPoints([new T.Vector3(-60, GROUND, Z + 2.5), new T.Vector3(60, GROUND, Z + 2.5), new T.Vector3(-60, GROUND, Z - 2.5), new T.Vector3(60, GROUND, Z - 2.5)]),
    new T.LineBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.6, blending: look.additive ? T.AdditiveBlending : T.NormalBlending }));
  group.add(street);
  let walk = 0, last = 0;

  return {
    group,
    frame({ p, t, kick, amp, hot, h }) {
      const dt = Math.min(0.1, Math.max(0, t - last)); last = t;
      walk += dt * (p.on ? 2.2 + p.build * 1.6 + hot * 2 : 1);
      const bar = Math.floor(p.beat / 4), step = p.on ? p.beat * Math.PI : t * 2.4;
      for (const e of herd) {
        const x = (((e.i * GAP + walk) % SPAN) + SPAN) % SPAN - SPAN / 2;
        e.g.position.set(x, GROUND + Math.abs(Math.sin(step)) * 0.12 * SCALE, Z);
        e.legs.forEach((l, k) => { l.rotation.z = Math.sin(step + (k === 0 || k === 3 ? 0 : Math.PI)) * 0.32; });
        // The trunk sways with the bar and lifts high on the drop.
        e.trunk.rotation.z = Math.sin(p.beat * Math.PI / 2 + e.i) * 0.2 + kick * 0.15 + hot * 1.5 + p.build * 0.35;
        e.n.set(look.color(e.i + bar).clone().lerp(WHITE, 0.45), 0.5 + amp * 0.35 + kick * 0.25 + hot * 0.5);
        e.deco.set(look.color(e.i + bar + 1), 0.7 + amp * 0.4 + kick * 0.4 + hot * 0.6);
        e.fire.position.set(x - GAP / 2, GROUND + 3.2 + Math.abs(Math.sin(step + 1)) * 0.4, Z + 2);
        e.fire.rotation.z = -(p.on ? p.beat * Math.PI / 2 : t * 3) * (1 + p.build) - hot * 4;
        e.fire.scale.setScalar(1 + kick * 0.15 + hot * 0.6);
      }
      lightMat.uniforms.beat.value = p.on ? p.beat : t * 2; lightMat.uniforms.glow.value = 0.6 + amp * 0.4 + hot * 0.5; lightMat.uniforms.size.value = (h / 720) * (180 + kick * 50);
      fireMat.uniforms.beat.value = (p.on ? p.beat : t * 2) * 4; fireMat.uniforms.glow.value = 0.7 + amp * 0.3 + hot * 0.4; fireMat.uniforms.size.value = (h / 720) * (200 + kick * 80 + hot * 160);
      (street.material as T.LineBasicMaterial).color.copy(look.color(bar)).multiplyScalar(look.additive ? 0.4 : 1);
    },
  };
}
