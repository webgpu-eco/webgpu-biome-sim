import type { GUI } from 'lil-gui';
import { device } from '../core/device';
import { createBuffer } from '../core/gpu';
import { SEASONS, between, type Source } from '../editor/stages';

const names: string[] = [...SEASONS];

// light tints the sun, so rock and snow change too
type Look = {
  seconds: number;
  airTemp: number;
  grass: number[];
  dryGrass: number[];
  light: number[];
  sunElevation: number; // degrees above horizon
};

// compass direction of the sun, fixed
const SUN_AZIMUTH = Math.atan2(0.484, 0.645);

// season clock and the climate it sets
export class Season {
  value = 0; // 0 spring, 0.25 summer, 0.5 fall, 0.75 winter
  now = names[0];
  cycle = false;
  airTemp = 0; // deg C at sea level
  // one per season, blended in update()
  looks: Look[] = [
    { seconds: 10, airTemp: 14, grass: [0.36, 0.66, 0.22], dryGrass: [0.68, 0.72, 0.36], light: [1, 1, 0.95], sunElevation: 36 },
    { seconds: 10, airTemp: 20, grass: [0.12, 0.42, 0.12], dryGrass: [0.46, 0.55, 0.22], light: [1, 0.97, 0.88], sunElevation: 55 },
    { seconds: 10, airTemp: 10, grass: [0.64, 0.33, 0.11], dryGrass: [0.78, 0.56, 0.22], light: [1, 0.9, 0.76], sunElevation: 30 },
    { seconds: 10, airTemp: -6, grass: [0.34, 0.36, 0.34], dryGrass: [0.5, 0.49, 0.46], light: [0.84, 0.91, 1], sunElevation: 18 },
  ];

  shadowSoftness = 0.15; // for terrain shadow pass
  sunDir = [0, 1, 0];

  // two seasonal blending and how far (smoothing)
  blend = { i: 0, j: 1, t: 0 };

  // read by the stages panel
  readonly source: Source = { name: 'Season', stops: names, cyclic: true, value: () => this.value };
  // Climate in common.wgsl
  readonly uniforms = createBuffer(GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 64);

  addGui(gui: GUI) {
    const folder = gui.addFolder('Seasons');
    this.looks.forEach((look, i) => {
      const f = folder.addFolder(names[i]).close();
      f.add(look, 'airTemp', -20, 35).name('temperature');
      f.addColor(look, 'grass');
      f.addColor(look, 'dryGrass');
      f.addColor(look, 'light');
      f.add(look, 'sunElevation', 5, 85, 1).name('sun height (deg)');
    });
    return folder;
  }

  // Season card in the stages panel
  addCard(card: GUI) {
    card.add(this, 'now', names).name('season').listen().onChange((name: string) => {
      this.value = names.indexOf(name) / names.length;
    });
    card.add(this, 'cycle').name('auto cycle');
    this.looks.forEach((look, i) => card.add(look, 'seconds', 2, 60, 1).name(`${names[i]} (s)`));
    card.add(this, 'value', 0, 1).name('time of year').listen();
    card.add(this, 'airTemp').name('air temp').decimals(1).listen().disable();
  }

  update(dt: number) {
    const n = names.length;
    const nearest = () => Math.round(this.value * n) % n;
    // capped so a tab switch doesn't skip the year
    if (this.cycle) this.value = (this.value + Math.min(dt, 0.1) / (n * this.looks[nearest()].seconds)) % 1;
    this.now = names[nearest()];

    const { i, j, f } = between(this.source);
    const t = f * f * (3 - 2 * f);
    const a = this.looks[i];
    const b = this.looks[j];
    const mix = (p: number, q: number) => p + (q - p) * t;
    const color = (key: 'grass' | 'dryGrass' | 'light') => a[key].map((c, k) => mix(c, b[key][k]));
    this.airTemp = mix(a.airTemp, b.airTemp);
    this.blend = { i, j, t };
    const elevation = (mix(a.sunElevation, b.sunElevation) * Math.PI) / 180;
    this.sunDir = [
      Math.cos(elevation) * Math.cos(SUN_AZIMUTH),
      Math.sin(elevation),
      Math.cos(elevation) * Math.sin(SUN_AZIMUTH)
    ];

    device.queue.writeBuffer(
      this.uniforms,
      0,
      new Float32Array([
        ...color('grass'), this.airTemp,
        ...color('dryGrass'), 0,
        ...color('light'), 0,
        ...this.sunDir, this.shadowSoftness,
      ]),
    );
  }
}
