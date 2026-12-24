// The deck player on the audio thread.
import { Player } from './player';
import type { PlayerMsg } from './types';

// The audio thread's globals. The DOM types don't describe them.
declare const sampleRate: number;
declare const currentTime: number;
declare abstract class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor & { process(i: Float32Array[][], o: Float32Array[][]): boolean }): void;

registerProcessor('deck', class extends AudioWorkletProcessor {
  private d = new Player(sampleRate);
  private c = 0;
  constructor() { super(); this.port.onmessage = (e: MessageEvent<PlayerMsg>) => this.d.msg(e.data, currentTime); }
  process(_: Float32Array[][], out: Float32Array[][]): boolean {
    const o = out[0]; this.d.run(o[0], o[1]);
    if (++this.c % 6 === 0) this.port.postMessage(this.d.info(currentTime + o[0].length / sampleRate));
    return true;
  }
});
