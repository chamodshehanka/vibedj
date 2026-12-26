// Festival visuals for the stage screen, drawn with Three.js behind the text. Everything moves with the beat, builds
// up before a drop and bursts on it. It uses no AI and no network.
//
// Flashing: a full-screen flash happens only on a drop, never more than once every 4 seconds, and fades. The beat
// itself moves shapes and never strobes the screen, which keeps it well below the 3 flashes a second limit that
// matters for people with photosensitive epilepsy.
import * as T from 'three';
import type { Theme } from './themes';
import { DEFAULT_AUTO, VISUALS, type VisualChoice, type VisualName } from './visual-names';
import { landmarks, surf, wildlife, type LankaScene } from './lanka';
import { food } from './food';
import { Island } from './island';

export { VISUALS, type VisualChoice, type VisualName } from './visual-names';

export interface Pulse {
  /** Seconds since the last frame. */
  dt: number;
  /** Beats since the song's first beat, and whether a song is playing. */
  beat: number;
  on: boolean;
  /** 0 to 1: the kick just after each beat, the overall level, and three bands. */
  kick: number;
  level: number;
  low: number;
  mid: number;
  high: number;
  /** 0 to 1 over the 16 beats before a drop. */
  build: number;
}

const TAU = Math.PI * 2;
const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

export class Visuals {
  choice: VisualChoice = 'auto';
  /** The scene showing now. */
  scene: VisualName = 'lasers';
  private gl: T.WebGLRenderer;
  private world = new T.Scene();
  private cam = new T.PerspectiveCamera(60, 1, 0.1, 300);
  private groups = {} as Record<VisualName, T.Group>;
  private colors: T.Color[];
  private additive: boolean;
  private time = 0;
  private travel = 0;
  private dropAt = -1e9;
  private shift = 0;
  private quality = 1;
  private slow = 0;
  private w = 1;
  private h = 1;
  /** The camera's height of view in degrees with nothing moving it, and how far it sees sideways one unit away. */
  private fov = 60;
  private wide = Math.tan(Math.PI / 6) * 16 / 9;

  private beams: { mesh: T.Mesh; mat: T.ShaderMaterial; side: number; i: number }[] = [];
  private rings!: T.InstancedMesh;
  private shell!: T.LineSegments;
  private solid!: T.Mesh;
  private dust!: T.Points;
  private dustMat!: T.ShaderMaterial;
  private bars!: T.InstancedMesh;
  /** Scenes auto mode goes through: the theme's choice, or the usual ones. */
  private scenes: VisualName[];
  /** Scenes this theme can show at all: "symbols" needs images from the theme. */
  private can: VisualName[];
  private lanka: Record<'landmarks' | 'wildlife' | 'surf' | 'food', LankaScene>;
  /** The game-style island tour, made on first use: it is the heaviest scene. */
  private isle: Island | null = null;
  /** The theme's own list for auto mode, and how many bars each scene stays in auto mode. */
  private themed: VisualName[];
  every = 16;
  private signs: { s: T.Sprite; ratio: number }[] = [];
  private burst!: T.Points;
  private burstMat!: T.ShaderMaterial;
  private wave!: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  private flash!: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;

  constructor(canvas: HTMLCanvasElement, theme: Theme, private still: boolean) {
    this.gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.toneMapping = T.NoToneMapping;
    this.world.background = new T.Color(theme.bg);
    this.world.fog = new T.Fog(theme.bg, 30, 120);
    this.colors = theme.palette.map((c) => new T.Color(c));
    this.additive = theme.mode === 'dark'; // light adds up on black; on white it would vanish
    this.can = VISUALS.filter((n) => n !== 'symbols' || !!theme.symbols?.length);
    const auto = (theme.visuals?.length ? theme.visuals : DEFAULT_AUTO).filter((n) => this.can.includes(n));
    this.scenes = auto.length ? auto : ['lasers']; this.themed = this.scenes;
    for (const n of VISUALS) { this.groups[n] = new T.Group(); this.world.add(this.groups[n]); }
    this.makeLasers(); this.makeTunnel(); this.makeCore(); this.makeCity(); this.makeSymbols(theme.symbols || []); this.makeDrop(theme);
    const look = { color: (i: number) => this.color(i), additive: this.additive };
    this.lanka = { landmarks: landmarks(look), wildlife: wildlife(look), surf: surf(look), food: food(look) };
    for (const [n, s] of Object.entries(this.lanka)) this.groups[n as VisualName].add(s.group);
    this.world.add(this.cam);
  }

  private color(i: number) { const n = this.colors.length; return this.colors[((Math.floor(i) % n) + n) % n]; }
  private blend() { return { transparent: true, depthWrite: false, blending: this.additive ? T.AdditiveBlending : T.NormalBlending } as const; }

  /** Two fans of beams from the bottom corners and one from above. */
  private makeLasers() {
    const g = new T.PlaneGeometry(1, 1, 1, 1); g.translate(0, 0.5, 0);
    for (let side = 0; side < 3; side++) for (let i = 0; i < 11; i++) {
      const mat = new T.ShaderMaterial({
        ...this.blend(), side: T.DoubleSide, uniforms: { c: { value: this.color(i).clone() }, a: { value: 1 } },
        vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        // A bright thin core inside a soft halo, so it glows without a costly blur pass.
        fragmentShader: 'uniform vec3 c; uniform float a; varying vec2 u; void main(){ float x=abs(u.x-.5)*2.; float core=smoothstep(.055,.0,x); float mid=pow(max(0.,1.-x*2.6),2.)*.55; float halo=pow(1.-x,3.)*.3; float f=(core+mid+halo)*(1.-u.y*.62)*a; gl_FragColor=vec4(mix(c,vec3(1.),core*.7),f); }',
      });
      const mesh = new T.Mesh(g, mat); mesh.scale.set(1.5, 70, 1);
      mesh.position.set(side === 0 ? -19 : side === 1 ? 19 : 0, side === 2 ? 16 : -13, -26);
      this.groups.lasers.add(mesh); this.beams.push({ mesh, mat, side, i });
    }
  }

  /** Neon hexagons and triangles that rush past, one on every beat. */
  private makeTunnel() {
    this.rings = new T.InstancedMesh(new T.TorusGeometry(1, 0.016, 5, 6), new T.MeshBasicMaterial({ ...this.blend(), opacity: 0.95 }), 44);
    this.rings.frustumCulled = false; this.groups.tunnel.add(this.rings);
  }

  /** A crystal that beats with the bass, inside a cloud of particles. */
  private makeCore() {
    const g = new T.IcosahedronGeometry(5, 2);
    this.shell = new T.LineSegments(new T.WireframeGeometry(g), new T.LineBasicMaterial({ ...this.blend(), opacity: 0.85 }));
    this.solid = new T.Mesh(new T.IcosahedronGeometry(3.1, 0), new T.MeshBasicMaterial({ ...this.blend(), opacity: 0.32, wireframe: false }));
    const n = 5200, pos = new Float32Array(n * 3), seed = new Float32Array(n), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = hash(i) * TAU, z = hash(i + 0.31) * 2 - 1, r = Math.sqrt(1 - z * z), d = 7 + Math.pow(hash(i + 0.77), 1.6) * 24, c = this.color(i);
      pos.set([Math.cos(a) * r * d, z * d * 0.62, Math.sin(a) * r * d], i * 3); col.set([c.r, c.g, c.b], i * 3); seed[i] = hash(i + 0.5);
    }
    const p = new T.BufferGeometry(); p.setAttribute('position', new T.BufferAttribute(pos, 3)); p.setAttribute('color', new T.BufferAttribute(col, 3)); p.setAttribute('seed', new T.BufferAttribute(seed, 1));
    this.dustMat = new T.ShaderMaterial({
      ...this.blend(), uniforms: { t: { value: 0 }, push: { value: 0 }, size: { value: 60 } },
      vertexShader: 'attribute float seed; attribute vec3 color; uniform float t,push,size; varying vec3 v; void main(){ v=color; float a=t*(.15+seed*.25); mat2 m=mat2(cos(a),-sin(a),sin(a),cos(a)); vec3 p=position; p.xz=m*p.xz; p*=1.+push*(.35+seed*.9); p.y+=sin(t*1.3+seed*40.)*.5; vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=min(size*(.35+seed)/-q.z,24.); gl_Position=projectionMatrix*q; }',
      fragmentShader: 'varying vec3 v; void main(){ float d=length(gl_PointCoord-.5)*2.; float f=smoothstep(1.,0.,d); gl_FragColor=vec4(mix(v,vec3(1.),f*f*.4),f*f); }',
    });
    this.dust = new T.Points(p, this.dustMat); this.dust.frustumCulled = false;
    this.groups.core.add(this.shell, this.solid, this.dust); this.groups.core.position.z = -24;
  }

  /** A skyline of equaliser bars on both sides of a road. */
  private makeCity() {
    this.bars = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.ShaderMaterial({
      uniforms: { bg: { value: this.world.background }, lit: { value: this.additive ? 1 : 0.85 } },
      vertexShader: 'varying vec2 u; varying vec3 col; varying float hi; varying float z; void main(){ u=uv; hi=instanceMatrix[1][1]; col=instanceColor; vec4 q=modelViewMatrix*instanceMatrix*vec4(position,1.); z=-q.z; gl_Position=projectionMatrix*q; }',
      // Dark towers with neon edges and lit floors.
      fragmentShader: 'uniform vec3 bg; uniform float lit; varying vec2 u; varying vec3 col; varying float hi; varying float z; void main(){ float ex=min(u.x,1.-u.x)*1.7, ey=min(u.y,1.-u.y)*hi; float w=.05+z*.0022; float edge=1.-smoothstep(w*.5,w,min(ex,ey)); float glow=exp(-min(ex,ey)*5.)*.45; float rows=smoothstep(.62,.7,abs(fract(u.y*hi*1.1)-.5)*2.)*.28*step(.5,fract(u.x*3.)); vec3 c=mix(bg,col,.1*lit)+col*(edge+glow+rows*u.y)*lit; if(lit<.95) c=mix(bg,col,clamp(edge+glow+rows,0.,1.)); float fog=clamp((z-30.)/85.,0.,1.); gl_FragColor=vec4(mix(c,bg,fog),1.); }',
    }), 16 * 30);
    this.bars.frustumCulled = false; this.groups.city.add(this.bars);
  }

  /** The theme's own symbols, always facing the audience and in proportion, so they are never distorted. */
  private makeSymbols(urls: string[]) {
    if (!urls.length) return;
    const tex: { t: T.CanvasTexture; ratio: number }[] = [];
    let ready = 0;
    const done = () => {
      if (++ready < urls.length) return;
      const ok = tex.filter(Boolean); if (!ok.length) return;
      for (let i = 0; i < 72; i++) {
        const { t, ratio } = ok[i % ok.length], s = new T.Sprite(new T.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false }));
        this.groups.symbols.add(s); this.signs.push({ s, ratio });
      }
    };
    urls.forEach((u, i) => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 256, h = img.naturalHeight || 256, k = 320 / Math.max(w, h), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; tex[i] = { t, ratio: c.width / c.height }; done();
      };
      img.onerror = done; img.src = u;
    });
  }

  private symbols(p: Pulse, t: number, kick: number, amp: number, hot: number) {
    // A field that flies towards the crowd. Every fourth beat's row jumps with the kick, and a build pulls them in.
    const depth = 90, n = this.signs.length;
    this.signs.forEach(({ s, ratio }, i) => {
      const z = (((i / n) * depth + this.travel * 0.9) % depth + depth) % depth, lap = Math.floor((i / n * depth + this.travel * 0.9) / depth), a = hash(i * 3.1 + lap) * TAU, near = z / depth;
      const r = (7 + hash(i * 7.7 + lap) * 17) * (1 - p.build * 0.55 + hot * 0.4), jump = (i + Math.floor(p.beat)) % 4 === 0 ? kick : kick * 0.25;
      s.position.set(Math.cos(a + t * 0.07) * r * 1.35, Math.sin(a + t * 0.07) * r * 0.8 + jump * 0.9, z - depth);
      const big = (2.6 + hash(i) * 2.2) * (1 + jump * 0.32 + hot * 0.35 + amp * 0.12); s.scale.set(ratio >= 1 ? big : big * ratio, ratio >= 1 ? big / ratio : big, 1);
      s.material.opacity = Math.min(1, near * 3.2) * Math.min(1, (1 - near) * 9);
    });
  }

  /** The drop: a particle burst, a shockwave and one soft flash. Shown over any scene. */
  private makeDrop(theme: Theme) {
    const n = 2600, dir = new Float32Array(n * 3), col = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = hash(i + 0.13) * TAU, z = hash(i + 0.57) * 2 - 1, r = Math.sqrt(1 - z * z), c = this.color(i);
      dir.set([Math.cos(a) * r, z, Math.sin(a) * r], i * 3); col.set([c.r, c.g, c.b], i * 3); seed[i] = hash(i + 0.9);
    }
    const p = new T.BufferGeometry(); p.setAttribute('position', new T.BufferAttribute(dir, 3)); p.setAttribute('color', new T.BufferAttribute(col, 3)); p.setAttribute('seed', new T.BufferAttribute(seed, 1));
    this.burstMat = new T.ShaderMaterial({
      ...this.blend(), uniforms: { age: { value: 9 }, size: { value: 120 } },
      vertexShader: 'attribute float seed; attribute vec3 color; uniform float age,size; varying vec3 v; varying float f; void main(){ v=color; float s=16.+seed*46.; vec3 p=position*s*(1.-exp(-age*1.7)); p.y-=age*age*1.6; f=clamp(1.-age/(2.2+seed*1.6),0.,1.); vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=min(size*(.4+seed)/max(1.,-q.z),40.); gl_Position=projectionMatrix*q; }',
      fragmentShader: 'varying vec3 v; varying float f; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.1,d)*f; gl_FragColor=vec4(mix(v,vec3(1.),.35*f),a); }',
    });
    this.burst = new T.Points(p, this.burstMat); this.burst.frustumCulled = false; this.burst.position.z = -26; this.world.add(this.burst);
    this.wave = new T.Mesh(new T.RingGeometry(0.93, 1, 96), new T.MeshBasicMaterial({ ...this.blend(), opacity: 0 })); this.wave.position.z = -24; this.world.add(this.wave);
    this.flash = new T.Mesh(new T.PlaneGeometry(8, 6), new T.MeshBasicMaterial({ color: theme.mode === 'light' ? theme.palette[0] : '#ffffff', transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false }));
    this.flash.position.z = -1; this.flash.renderOrder = 10; this.cam.add(this.flash);
  }

  size(w: number, h: number) {
    // Up to 16:9 the camera sees 60 degrees high. A wider screen, like a 40 by 12 foot LED wall, sees further to the
    // sides but less high, so the scenes fill it without stretching at the edges and without empty bands at the sides.
    const a = w / h, std = 16 / 9, side = Math.tan(Math.PI / 6) * std * (a > std ? Math.sqrt(a / std) : a / std);
    this.fov = a > std ? 2 * Math.atan(side / a) * 180 / Math.PI : 60; this.wide = Math.tan(this.fov * Math.PI / 360) * a;
    this.w = w; this.h = h; this.cam.aspect = a; this.cam.updateProjectionMatrix(); this.gl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.25) * this.quality); this.gl.setSize(w, h, false);
    this.isle?.size(w, h, this.fov, this.gl.getPixelRatio()); }

  /** True while the island tour shows: the stage screen then draws its overlay. */
  get game(): Island | null { return this.choice !== 'off' && (this.scene === 'island' || this.scene === 'comic') ? this.isle : null; }
  /** Seconds since the last drop, and how many drops so far. */
  get dropAge() { return this.time - this.dropAt; }
  get drops() { return this.shift; }

  /** Scenes this screen can show: "symbols" only with the theme's images. */
  get available(): readonly VisualName[] { return this.can; }
  /** The scenes auto mode goes through, in order: a list from the console, or the theme's own when it is empty. */
  setAuto(list: readonly string[] | null | undefined) {
    const own = (list || []).filter((n): n is VisualName => this.can.includes(n as VisualName));
    this.scenes = own.length ? own : this.themed;
  }
  get auto(): readonly VisualName[] { return this.scenes; }

  /** Fire the drop. Calls closer than 4 seconds apart are ignored, which also limits flashing. */
  drop(): boolean {
    if (this.time - this.dropAt < 4) return false;
    this.dropAt = this.time; this.shift++; return true;
  }

  frame(p: Pulse) {
    this.time += p.dt; const t = this.time, age = t - this.dropAt, calm = this.still ? 0.25 : 1;
    const hot = Math.exp(-age * 0.45) * (age < 12 ? 1 : 0), kick = p.kick * calm, amp = p.on ? 0.35 + p.level * 0.65 : 0.15;
    // Auto: a new scene every few bars (16 unless the console says), and on every drop.
    if (this.choice === 'auto') { const n = this.scenes.length; this.scene = this.scenes[(((Math.floor(p.beat / (this.every * 4)) + this.shift) % n) + n) % n]; }
    else if (this.choice !== 'off') this.scene = this.can.includes(this.choice) ? this.choice : 'lasers';
    const off = this.choice === 'off';
    for (const n of VISUALS) this.groups[n].visible = !off && n === this.scene;
    this.travel += p.dt * calm * (p.on ? 7 + p.level * 9 + p.build * 26 + hot * 30 : 2.5);
    if (!off && (this.scene === 'island' || this.scene === 'comic')) {
      if (!this.isle) { this.isle = new Island(this.gl); this.isle.size(this.w, this.h, this.fov, this.gl.getPixelRatio()); }
      this.isle.frame({ dt: p.dt * calm, beat: p.beat, kick, hot, age: this.time - this.dropAt, on: p.on, level: p.level }, this.shift, this.every, this.scene === 'comic');
      this.adapt(p.dt); return;
    }
    if (!off) this[this.scene](p, t * calm, kick, amp, hot);

    // Camera: a slow sway, a push on each kick, closing in through the build, thrown back by the drop.
    const fov = this.fov * (1 + (-kick * 2.5 - p.build * 16 + Math.exp(-age * 2.2) * 26 * calm) / 60);
    if (Math.abs(this.cam.fov - fov) > 0.01) { this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
    const shake = (p.build * p.build * 0.14 + Math.exp(-age * 3) * 0.5) * calm;
    this.cam.position.set(Math.sin(t * 0.21) * 1.2 * calm + (hash(Math.floor(t * 30)) - 0.5) * shake, Math.sin(t * 0.17) * 0.5 * calm + (hash(Math.floor(t * 30) + 7) - 0.5) * shake, 0);
    this.cam.rotation.z = Math.sin(t * 0.13) * 0.03 * calm;

    this.burst.visible = !off && age < 4; this.burstMat.uniforms.age.value = age; this.burstMat.uniforms.size.value = this.h * 0.4;
    this.wave.visible = !off && age < 1.6; if (this.wave.visible) { this.wave.scale.setScalar(1 + age * 38); this.wave.material.opacity = Math.max(0, 1 - age / 1.6) * 0.8; this.wave.material.color.copy(this.color(this.shift)); }
    this.flash.material.opacity = off || this.still ? 0 : Math.exp(-age * 5) * 0.7; this.flash.visible = this.flash.material.opacity > 0.01;
    this.gl.render(this.world, this.cam);
    this.adapt(p.dt);
  }

  private lasers(p: Pulse, t: number, kick: number, amp: number, hot: number) {
    const bar = Math.floor(p.beat / 4), phrase = Math.floor(p.beat / 16) % 3, half = Math.floor(p.beat * (p.build > 0.75 ? 2 : 1));
    for (const { mesh, mat, side, i } of this.beams) {
      const u = i / 10 - 0.5, dir = side === 0 ? -1 : 1, wide = 0.75 + amp * 0.5 + hot * 0.5 - p.build * 0.6;
      let a: number;
      if (phrase === 0) a = u * wide * 1.5 + Math.sin(t * 0.9 + i * 0.25) * 0.28;            // fans that open and sway
      else if (phrase === 1) a = Math.sin(p.beat * Math.PI / 4 + i * 0.45) * wide * 0.8;       // a wave through the beams
      else a = u * wide * 1.2 + (half % 2 ? 0.16 : -0.16);                                     // snap left and right on the beat
      if (side === 1) a = -a;
      if (side < 2) a = a * 0.8 + dir * 0.42; else a = Math.PI + a * 1.3;
      mesh.rotation.z = side === 2 ? a : a; mesh.rotation.x = -0.12;
      const chase = phrase === 2 ? ((half + i + side * 3) % 3 === 0 ? 1 : 0.28) : 0.75;
      mat.uniforms.a.value = (0.4 + amp * 0.7 + kick * 0.6 + hot * 0.5) * chase * (side === 2 && amp < 0.4 ? 0.4 : 1);
      (mat.uniforms.c.value as T.Color).copy(this.color(phrase === 1 ? i + bar : (side === 2 ? 1 : 0) + bar)); mesh.scale.x = 3.4 + kick * 2.2 + hot * 3;
    }
  }

  private tunnel(p: Pulse, t: number, kick: number, amp: number, hot: number) {
    const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), s = new T.Vector3(), c = new T.Color(), n = this.rings.count, gap = 3.2;
    const along = p.on && !this.still ? p.beat * gap : this.travel, first = Math.floor(along / gap), f = along / gap - first;
    for (let i = 0; i < n; i++) {
      const id = first + i, z = -(i + 1 - f) * gap + 2, near = 1 - i / n, twist = id * (0.07 + p.build * 0.16) + t * 0.16;
      e.set(0, 0, twist); q.setFromEuler(e); v.set(Math.sin(id * 0.13 + t * 0.3) * (1 - near) * 5, Math.cos(id * 0.11 + t * 0.23) * (1 - near) * 3, z);
      const big = 8.5 + (id % 4 === 0 ? 1.6 : 0) + kick * near * 1.1 + hot * 3 - p.build * 2.2; s.set(big, big, big * (id % 4 === 0 ? 2 : 1));
      m.compose(v, q, s); this.rings.setMatrixAt(i, m);
      c.copy(this.color(Math.floor(id / 4))).multiplyScalar(this.additive ? (id % 4 === 0 ? 1.5 : 0.7) * (0.6 + amp * 0.8 + kick * 0.6 * near + hot * 0.5) : 1); this.rings.setColorAt(i, c);
    }
    this.rings.instanceMatrix.needsUpdate = true; if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  private core(p: Pulse, t: number, kick: number, amp: number, hot: number) {
    const s = 0.85 + p.low * 0.25 + kick * 0.22 + hot * 0.5 - p.build * 0.4, bar = Math.floor(p.beat / 4);
    this.shell.scale.setScalar(s * 1.5); this.shell.rotation.set(t * 0.23, t * 0.31 + p.build * t * 0.4, 0);
    this.solid.scale.setScalar(s * (1.3 + kick * 0.5)); this.solid.rotation.set(-t * 0.4, t * 0.27, t * 0.1);
    (this.shell.material as T.LineBasicMaterial).color.copy(this.color(bar)); (this.solid.material as T.MeshBasicMaterial).color.copy(this.color(bar + 1));
    (this.shell.material as T.LineBasicMaterial).opacity = 0.7 + amp * 0.2 + kick * 0.1;
    this.dustMat.uniforms.t.value = t + this.travel * 0.05; this.dustMat.uniforms.push.value = kick * 0.12 + hot * 1.1 - p.build * 0.62; this.dustMat.uniforms.size.value = this.h * (0.22 + amp * 0.12 + kick * 0.05);
  }

  private city(p: Pulse, t: number, kick: number, amp: number, hot: number) {
    const m = new T.Matrix4(), c = new T.Color(), rows = 30, gap = 4, first = Math.floor(this.travel / gap), f = this.travel / gap - first;
    let k = 0;
    for (let r = 0; r < rows; r++) for (let j = 0; j < 16; j++, k++) {
      const id = first + r, left = j < 8, lane = left ? j - 8 : j - 7, x = lane * 2.7 + (left ? -2.4 : 2.4), near = 1 - r / rows, h0 = hash(id * 17 + j * 3.7);
      const band = Math.abs(lane) < 4 ? p.low : Math.abs(lane) < 6 ? p.mid : p.high, wave = 0.5 + 0.5 * Math.sin(p.beat * Math.PI / 2 - r * 0.5 + j);
      const h = 0.8 + h0 * 4 + (band * 10 * h0 + wave * 2.6 * amp + kick * 3.4 * h0) * (0.4 + Math.abs(lane) * 0.12) + hot * 8 * h0;
      m.makeScale(1.7, h, 1.7); m.setPosition(x, -8 + h / 2, -(r + 1 - f) * gap + 4); this.bars.setMatrixAt(k, m);
      c.copy(this.color(Math.floor(id / 3) + Math.abs(lane))).multiplyScalar(this.additive ? 0.7 + near * 0.3 + band * 0.4 * h0 + kick * 0.55 * h0 + hot * 0.5 : 1); this.bars.setColorAt(k, c);
    }
    this.bars.instanceMatrix.needsUpdate = true; if (this.bars.instanceColor) this.bars.instanceColor.needsUpdate = true;
    this.groups.city.rotation.z = Math.sin(t * 0.2) * 0.02;
  }

  private beat(p: Pulse, t: number, kick: number, amp: number, hot: number) { return { p, t, kick, amp, hot, travel: this.travel, age: this.still ? 1e9 : this.time - this.dropAt, h: this.h, wide: this.wide }; }
  private landmarks(p: Pulse, t: number, kick: number, amp: number, hot: number) { this.lanka.landmarks.frame(this.beat(p, t, kick, amp, hot)); }
  private wildlife(p: Pulse, t: number, kick: number, amp: number, hot: number) { this.lanka.wildlife.frame(this.beat(p, t, kick, amp, hot)); }
  private food(p: Pulse, t: number, kick: number, amp: number, hot: number) { this.lanka.food.frame(this.beat(p, t, kick, amp, hot)); }
  private surf(p: Pulse, t: number, kick: number, amp: number, hot: number) { this.lanka.surf.frame(this.beat(p, t, kick, amp, hot)); }
  private island() { /* drawn by Island in frame() */ }
  private comic() { /* drawn by Island in frame() */ }

  /** Draws fewer pixels when the laptop cannot keep up, down to half, so the beat never stutters. */
  private adapt(dt: number) {
    this.slow = this.slow * 0.97 + (dt > 1 / 40 ? 0.03 : 0);
    if (this.slow > 0.6 && this.quality > 0.5) { this.quality = Math.max(0.5, this.quality - 0.17); this.slow = 0; this.size(this.w, this.h); }
  }
}
