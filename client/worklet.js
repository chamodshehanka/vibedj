import { Player } from './player.js';
registerProcessor('deck', class extends AudioWorkletProcessor {
  constructor() { super(); this.d = new Player(sampleRate); this.c = 0; this.port.onmessage = (e) => this.d.msg(e.data, currentTime); }
  process(_, out) { const o = out[0]; this.d.run(o[0], o[1]); if (++this.c % 6 === 0) this.port.postMessage(this.d.info(currentTime + o[0].length / sampleRate)); return true; }
});
