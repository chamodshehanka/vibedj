// A sushi bar on the stage screen: plates of nigiri, maki and salad ride two conveyor belts in time with the music,
// chopsticks click on the beat, and two big salad bowls toss their leaves on the drop. Drawn as neon outlines, like
// the other visuals.
import * as T from 'three';
import { Neon, merge, shape, hash, TAU, WHITE, type Look, type Beat, type LankaScene, type Part } from './lanka';

type Dish = 'nigiri' | 'maki' | 'salad';

/** Real food colours, pulled part of the way to the theme's colour so they still belong to it. */
const FOOD = { rice: new T.Color('#fff6e8'), salmon: new T.Color('#ff8a5c'), tuna: new T.Color('#ff4566'), nori: new T.Color('#3ddc84'), leaf: new T.Color('#5fd35f'), tomato: new T.Color('#ff3b30'), cucumber: new T.Color('#b6f07a') };

function dishes() {
  const plate = merge([[new T.CylinderGeometry(1.15, 0.9, 0.12, 20), 0, 0.06, 0]]);
  return {
    plate,
    // Each dish has a base, mostly rice or bowl, and a top in a stronger colour.
    nigiri: {
      base: merge([-0.38, 0.38].map((x): Part => [new T.SphereGeometry(1, 12, 6), x, 0.32, 0, 0, 0, 0, 0.32, 0.22, 0.3])),
      top: merge([...[-0.38, 0.38].map((x): Part => [new T.BoxGeometry(0.72, 0.1, 0.62), x, 0.56, 0, 0, 0, 0.05]), ...[-0.38, 0.38].map((x): Part => [new T.BoxGeometry(0.16, 0.5, 0.66), x, 0.4, 0])]),
    },
    maki: {
      base: merge([-0.72, 0, 0.72].map((x): Part => [new T.CylinderGeometry(0.33, 0.33, 0.42, 14), x, 0.33, 0])),
      top: merge([-0.72, 0, 0.72].map((x): Part => [new T.CylinderGeometry(0.13, 0.13, 0.44, 8), x, 0.34, 0])),
    },
    salad: {
      base: merge([[new T.SphereGeometry(0.85, 16, 6, 0, TAU, Math.PI / 2, Math.PI / 2), 0, 0.85, 0], [new T.CylinderGeometry(0.4, 0.45, 0.1, 14), 0, 0.05, 0]]),
      top: merge([
        ...Array.from({ length: 7 }, (_, k): Part => { const a = (k / 7) * TAU; return [new T.ConeGeometry(0.2, 0.7, 4), Math.cos(a) * 0.4, 0.98, Math.sin(a) * 0.4, Math.sin(a) * 0.6, a, Math.cos(a) * 0.6, 1, 1, 0.35]; }),
        ...[[0.25, 0.1], [-0.3, -0.15], [0.05, -0.35]].map(([x, z]): Part => [new T.SphereGeometry(0.15, 8, 6), x, 1.05, z]),
      ]),
    },
  };
}

export function food(look: Look): LankaScene {
  const group = new T.Group(), GROUND = -6, BELTS = [{ z: -22, dir: 1, y: GROUND }, { z: -38, dir: -1, y: GROUND + 3.5 }], PER = 8, GAP = 10, SPAN = PER * GAP;
  const d = dishes(), kinds: Dish[] = ['nigiri', 'maki', 'salad', 'nigiri', 'maki', 'salad', 'maki', 'nigiri', 'salad'];
  const tint = (c: T.Color, i: number) => c.clone().lerp(look.color(i), 0.25);

  type Plate = { g: T.Group; dish: T.Group; base: Neon; top: Neon; plate: Neon; kind: Dish; i: number; belt: number };
  const plates: Plate[] = [];
  const beltN = new Neon(look, 0.04), slatMat = new T.LineBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.5, blending: look.additive ? T.AdditiveBlending : T.NormalBlending });
  const slats: T.LineSegments[] = [];
  BELTS.forEach((b, bi) => {
    // The belt: a long low rail, and slats across it that slide along with the plates.
    const rail = shape(merge([[new T.BoxGeometry(220, 0.5, 5.8), 0, -0.3, 0]]), beltN); rail.position.set(0, b.y, b.z); group.add(rail);
    const pts: number[] = []; for (let x = -110; x <= 110; x += 2.5) pts.push(x, 0, 2.9, x, 0, -2.9);
    const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.BufferAttribute(new Float32Array(pts), 3));
    const sl = new T.LineSegments(sg, slatMat); sl.position.set(0, b.y + 0.01, b.z); group.add(sl); slats.push(sl);
    for (let j = 0; j < PER; j++) {
      const i = bi * PER + j, kind = kinds[(j + bi * 4) % kinds.length], plate = new Neon(look, 0.08), base = new Neon(look, 0.14), top = new Neon(look, 0.22);
      const g = shape(d.plate, plate), dish = new T.Group(); dish.add(shape(d[kind].base, base), shape(d[kind].top, top)); g.add(dish);
      g.scale.setScalar(2.2); group.add(g); plates.push({ g, dish, base, top, plate, kind, i, belt: bi });
    }
  });

  // Chopsticks over the bar, clicking together on the beat.
  const stickN = new Neon(look, 0.15), stickGeo = new T.CylinderGeometry(0.07, 0.16, 7, 6); stickGeo.translate(0, -3.5, 0);
  const sticks = new T.Group(), s1 = shape(stickGeo, stickN), s2 = shape(stickGeo, stickN); s2.position.x = 0.5; sticks.add(s1, s2); group.add(sticks);

  // A big salad bowl on each side, its leaves tossed up on the drop.
  const bowlN = new Neon(look, 0.08), leafN = new Neon(look, 0.2), tomN = new Neon(look, 0.25);
  const bowlGeo = merge([[new T.SphereGeometry(1, 20, 8, 0, TAU, Math.PI / 2, Math.PI / 2), 0, 1, 0], [new T.CylinderGeometry(0.5, 0.55, 0.12, 16), 0, 0.06, 0]]);
  const leafGeo = merge(Array.from({ length: 11 }, (_, k): Part => { const a = (k / 11) * TAU, r = 0.25 + hash(k) * 0.4; return [new T.ConeGeometry(0.22, 0.9, 4), Math.cos(a) * r, 0.1 + hash(k + 3) * 0.3, Math.sin(a) * r, Math.sin(a) * 0.8, a, Math.cos(a) * 0.8, 1, 1, 0.3]; }));
  const tomGeo = merge([...[[0.3, 0.1], [-0.35, -0.1], [0, 0.4], [0.1, -0.35]].map(([x, z]): Part => [new T.SphereGeometry(0.17, 8, 6), x, 0.35, z]), ...[[-0.2, 0.25], [0.4, -0.2]].map(([x, z]): Part => [new T.CylinderGeometry(0.2, 0.2, 0.06, 12), x, 0.3, z, 0.5, 0, 0.3])]);
  const bowls = [-1, 1].map((side) => {
    const g = shape(bowlGeo, bowlN), toss = new T.Group(); toss.add(shape(leafGeo, leafN), shape(tomGeo, tomN)); toss.position.y = 1.05; g.add(toss);
    g.scale.setScalar(2.6); group.add(g); return { g, toss, side };
  });
  let last = 0, ride = 0;

  return {
    group,
    frame({ p, t, kick, amp, hot, age, wide }) {
      const dt = Math.min(0.1, Math.max(0, t - last)); last = t;
      ride += dt * (p.on ? 3 + amp * 2 + p.build * 4 + hot * 5 : 1.4);
      const bar = Math.floor(p.beat / 4), beat = Math.floor(p.beat), jump = age < 1.4 ? Math.sin((age / 1.4) * Math.PI) : 0, spin = age < 1.4 ? (age / 1.4) * TAU : 0;
      const reach = (z: number) => Math.max(SPAN / 2, -z * wide * 1.1);
      for (const pl of plates) {
        const b = BELTS[pl.belt], j = pl.i % PER, edge = reach(b.z), span = edge * 2;
        const x = ((((j * span) / PER + ride * b.dir) % span) + span) % span - edge, fade = Math.min(1, (edge - Math.abs(x)) / 5);
        // Every fourth plate hops on the kick, the turn moving along each beat; all of them jump on the drop.
        const lead = (pl.i + beat) % 4 === 0 ? 1 : 0;
        pl.g.position.set(x, b.y + kick * lead * 0.5 + jump * (2 + hash(pl.i) * 2.5), b.z);
        pl.g.rotation.y = t * 0.15 + pl.i;
        pl.dish.rotation.y = spin * (pl.i % 2 ? 1 : -1);
        pl.dish.scale.setScalar(1 + kick * lead * 0.08 + hot * 0.15 - p.build * 0.08);
        const bright = 0.55 + amp * 0.35 + kick * lead * 0.4 + hot * 0.5;
        const c = pl.kind === 'salad' ? [FOOD.leaf, FOOD.tomato] : pl.kind === 'maki' ? [FOOD.nori, FOOD.salmon] : [FOOD.rice, pl.i % 2 ? FOOD.tuna : FOOD.salmon];
        pl.plate.set(look.color(pl.i + bar), (0.4 + amp * 0.3 + kick * lead * 0.3) , fade);
        pl.base.set(tint(c[0], pl.i), bright * 0.8, fade);
        pl.top.set(tint(c[1], pl.i + 1), bright, fade);
      }
      for (const s of slats) s.position.x = ((ride % 2.5) + 2.5) % 2.5 * (s === slats[0] ? 1 : -1);
      beltN.set(look.color(bar), 0.35 + amp * 0.25 + kick * 0.2 + hot * 0.3);
      slatMat.color.copy(look.color(bar + 1)).multiplyScalar(look.additive ? 0.35 + kick * 0.25 : 1);

      // The chopsticks hang over the near belt and pinch on every beat.
      const pinch = p.on ? Math.pow(1 - (p.beat % 1), 3) : 0.5 + Math.sin(t * 2) * 0.5;
      sticks.position.set(Math.sin(t * 0.25) * 6 * wide, 3.5 + Math.sin(t * 0.4) * 0.6 - p.build * 1.5 + jump * 2, -19);
      sticks.rotation.set(0.25, 0, 0.55 + Math.sin(t * 0.3) * 0.1);
      s1.rotation.z = -0.02 - pinch * 0.06; s2.rotation.z = 0.02 + pinch * 0.06 - 0.12;
      stickN.set(look.color(bar + 2).clone().lerp(WHITE, look.additive ? 0.3 : 0), 0.6 + amp * 0.3 + kick * 0.3 + hot * 0.4);

      for (const bw of bowls) {
        bw.g.position.set(bw.side * Math.max(11, 15 * wide * 0.8), -7.6, -15);
        bw.toss.position.y = 1.05 + kick * 0.06 + jump * 1.4 + p.build * 0.15 * Math.abs(Math.sin(p.beat * Math.PI));
        bw.toss.rotation.set(jump * 0.6 * bw.side, t * 0.3 + spin * 0.5, Math.sin(p.beat * Math.PI / 2) * 0.05 * amp);
      }
      bowlN.set(look.color(bar + 3), 0.45 + amp * 0.3 + kick * 0.2 + hot * 0.4);
      leafN.set(tint(FOOD.leaf, bar), 0.6 + amp * 0.3 + kick * 0.3 + hot * 0.5);
      tomN.set(tint(FOOD.tomato, bar + 1), 0.6 + amp * 0.3 + kick * 0.3 + hot * 0.5);
    },
  };
}
