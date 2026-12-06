import Stats from 'stats.js';
import GUI from 'lil-gui';

import { initWebGPU, device } from './core/device';
import { initCamera, camera } from './core/camera';
import { GRID, GRIDS } from './core/layout';
import type { Track } from './core/track';
import { ClearTrack } from './tracks/clear';
import { ErosionTrack } from './tracks/erosion';
import { EcosystemTrack } from './tracks/ecosystem';
import { renderBenchOn } from './sim/render_bench';

// The ecosystem track is the whole scene and the default. ?track=<name> picks another;
// each M1 track registers itself here.
const tracks: Record<string, () => Track> = {
  clear: () => new ClearTrack(),
  erosion: () => new ErosionTrack(),
  ecosystem: () => new EcosystemTrack(),
};

await initWebGPU();
initCamera();

const stats = new Stats();
stats.showPanel(0);
document.body.appendChild(stats.dom);

const gui = new GUI();
gui.add({ grid: GRID }, 'grid', GRIDS).onChange((grid: number) => {
  const url = new URL(location.href);
  url.searchParams.set('grid', `${grid}`);
  location.href = url.href;
});
const trackName = new URLSearchParams(location.search).get('track') ?? 'ecosystem';
const track = tracks[trackName]();
await track.init(gui);

// ?renderbench runs the loop as fast as it can, see sim/render_bench.ts.
const nextFrame: (f: FrameRequestCallback) => void = renderBenchOn()
  ? (f) => setTimeout(() => f(performance.now()), 0)
  : (f) => requestAnimationFrame(f);

let last = performance.now();
function frame(now: number) {
  stats.begin();
  const dt = (now - last) / 1000;
  last = now;

  camera.update(dt);
  const encoder = device.createCommandEncoder();
  track.frame(encoder, dt);
  device.queue.submit([encoder.finish()]);

  stats.end();
  nextFrame(frame);
}

nextFrame(frame);
