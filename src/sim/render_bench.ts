import { device } from '../core/device';

// GPU timing for one render pass across a list of setups, driven by URL params:
//   ?renderbench=N   time N frames per setup (default 250), then print one table
//   &csv             also download the table as CSV
// Needs the 'timestamp-query' feature, requested in device.ts when available.
//
// main.ts runs the frame loop unpaced while this is on. Paced at 60 fps the GPU
// clocks down between frames and the same scene reads anywhere from 1 to 7 ms.
//
// The N frames are taken in ROUNDS passes over the whole list, not one setup at a
// time. Whatever else the GPU is doing drifts over a run, and measuring the setups
// in turn spreads that drift over all of them instead of landing it on a few.
//
// Usage per frame:
//   const pass = encoder.beginRenderPass({ timestampWrites: bench?.begin(), ... });
//   ...
//   pass.end();
//   bench?.end(encoder);

export interface BenchSetup {
  label: string;
  apply: () => void;    // put the scene into this setup
  note?: () => string;  // an extra column read once the setup has settled, e.g. the drop count
}

const WARMUP = 30; // frames skipped after each apply(), so the uniforms and the GPU settle
const ROUNDS = 5;
// Frames in the prime setup before each apply(). A light setup measured after other
// light ones read about 15% slower than the same setup measured right after a heavy
// one, most likely the GPU clocking down, so it looked more expensive than it is.
// A stretch of the heaviest setup first puts every setup on the same footing.
const PRIME = 60;

export function renderBenchOn() {
  return new URLSearchParams(location.search).has('renderbench');
}

export class RenderBench {
  private querySet: GPUQuerySet;
  private resolveBuf: GPUBuffer;
  private readBuf: GPUBuffer;
  private copied = false;  // resolve + copy was encoded last frame
  private reading = false; // readBuf is mapped or about to be
  private timed = false;   // this frame's pass is being timed

  private setups: () => BenchSetup[];
  private prime?: () => void;
  private priming = 0;     // prime frames left before the setup is applied
  private perSetup: number;
  private csv: boolean;
  private list?: BenchSetup[];

  private index = -1;      // setup being measured, -1 before the first
  private round = 0;
  private skip = 0;        // warmup frames left
  private taken = 0;       // samples taken for this setup in this round
  private samples: number[][] = []; // per setup, all rounds together
  private notes: string[] = [];
  private done = false;

  // The setups are asked for on the first frame, so they can refer to objects
  // the caller creates after this.
  // `prime` puts the scene into its heaviest setup, see PRIME.
  static fromUrl(setups: () => BenchSetup[], prime?: () => void) {
    if (!renderBenchOn()) return undefined;
    if (!device.features.has('timestamp-query')) {
      console.warn('renderbench needs the timestamp-query feature');
      return undefined;
    }
    const query = new URLSearchParams(location.search);
    const perSetup = Number(query.get('renderbench')) || 250;
    return new RenderBench(setups, perSetup, query.has('csv'), prime);
  }

  private constructor(setups: () => BenchSetup[], perSetup: number, csv: boolean, prime?: () => void) {
    this.setups = setups;
    this.prime = prime;
    this.perSetup = perSetup;
    this.csv = csv;
    this.querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
    this.resolveBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  }

  // Timestamp writes for this frame's pass; undefined when this frame is not timed.
  // Maps last frame's readback first, so the buffer is never both a copy target
  // and mapped within one submit.
  begin(): GPURenderPassTimestampWrites | undefined {
    this.timed = false;
    if (this.done) return undefined;
    this.list ??= this.setups();
    if (this.index < 0) this.next();

    if (this.copied && !this.reading) {
      this.copied = false;
      this.reading = true;
      this.readBuf.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigInt64Array(this.readBuf.getMappedRange());
        const ms = Number(t[1] - t[0]) / 1e6;
        this.readBuf.unmap();
        this.reading = false;
        this.record(ms);
      });
    }
    if (this.reading || this.done) return undefined;
    this.timed = true;
    return { querySet: this.querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
  }

  // Call after the timed pass has ended, with the same encoder.
  end(encoder: GPUCommandEncoder) {
    if (!this.timed) return;
    encoder.resolveQuerySet(this.querySet, 0, 2, this.resolveBuf, 0);
    encoder.copyBufferToBuffer(this.resolveBuf, 0, this.readBuf, 0, 16);
    this.copied = true;
  }

  private record(ms: number) {
    if (this.done) return;
    if (this.priming > 0) {
      if (--this.priming === 0) this.list![this.index].apply();
      return;
    }
    if (this.skip > 0) {
      this.skip--;
      return;
    }
    (this.samples[this.index] ??= []).push(ms);
    if (++this.taken >= Math.ceil(this.perSetup / ROUNDS)) this.next();
  }

  // Move on to the next setup, or to the first one of the next round.
  private next() {
    const list = this.list!;
    if (this.index >= 0) this.notes[this.index] = list[this.index].note?.() ?? '';
    this.index++;
    if (this.index >= list.length) {
      this.index = 0;
      if (++this.round >= ROUNDS) return this.finish();
    }
    if (this.prime) {
      this.prime();
      this.priming = PRIME;
    } else {
      list[this.index].apply();
    }
    this.skip = WARMUP;
    this.taken = 0;
  }

  private finish() {
    const rows = this.list!.map((setup, i) => {
      const s = [...this.samples[i]].sort((a, b) => a - b);
      const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3);
      return { setup: setup.label, note: this.notes[i], median: q(0.5), p10: q(0.1), p90: q(0.9) };
    });
    console.log(`renderbench: ${this.samples[0].length} frames per setup in ${ROUNDS} rounds, ms per render pass`);
    console.table(rows);
    if (this.csv) {
      const keys = Object.keys(rows[0]) as (keyof (typeof rows)[number])[];
      // a label or a note with a comma in it is quoted, so it stays one column
      const cell = (v: string | number) => (/[",]/.test(`${v}`) ? `"${`${v}`.replace(/"/g, '""')}"` : `${v}`);
      const text = [keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = 'render_bench.csv';
      a.click();
    }
    this.querySet.destroy();
    this.resolveBuf.destroy();
    this.readBuf.destroy();
    this.done = true;
  }
}
