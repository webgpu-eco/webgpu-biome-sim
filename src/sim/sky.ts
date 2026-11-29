import type { GUI } from 'lil-gui';
import { device } from '../core/device';
import { createBuffer } from '../core/gpu';
import { SKY_COLOR } from '../core/layout';

type Look = { color: number[]; fogDensity: number; fogStart: number };

// One sky for the whole scene: the background, the fog that distant terrain fades
// into, the sky part of the ambient light and the water's reflection all read it.
export class Sky {
  params = {
    // Where in the year: 0 spring, 0.25 summer, 0.5 fall, 0.75 winter, 1 spring again.
    season: 0,
  };
  // One look per season, in order. update() blends between the two nearest.
  // fogStart is the distance from the camera where fog begins, in world units.
  looks: { name: string; look: Look }[] = [
    { name: 'Spring', look: { color: [...SKY_COLOR], fogDensity: 0.002, fogStart: 60 } },
    // Deeper blue and the clearest air of the year.
    { name: 'Summer', look: { color: [0.5, 0.69, 0.95], fogDensity: 0.001, fogStart: 80 } },
    // Warm and hazy.
    { name: 'Fall', look: { color: [0.8, 0.75, 0.66], fogDensity: 0.003, fogStart: 50 } },
    // Pale grey, with the thickest fog.
    { name: 'Winter', look: { color: [0.8, 0.83, 0.87], fogDensity: 0.004, fogStart: 40 } },
  ];
  // The blended sky color, linear. clearColor() is the same thing for the render pass.
  color = [...SKY_COLOR];
  // Sky in common.wgsl: color, fogDensity, fogStart + pad.
  readonly uniforms = createBuffer(GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 32);

  addGui(gui: GUI) {
    const folder = gui.addFolder('Sky');
    folder.add(this.params, 'season', 0, 1);
    for (const { name, look } of this.looks) {
      const f = folder.addFolder(name).close();
      f.addColor(look, 'color');
      f.add(look, 'fogDensity', 0, 0.02);
      f.add(look, 'fogStart', 0, 120);
    }
  }

  update() {
    const n = this.looks.length;
    const x = (((this.params.season % 1) + 1) % 1) * n;
    const i = Math.floor(x) % n;
    const f = x - Math.floor(x);
    // Eased, so a season holds for a while before it turns into the next.
    const t = f * f * (3 - 2 * f);
    const a = this.looks[i].look;
    const b = this.looks[(i + 1) % n].look;
    const mix = (p: number, q: number) => p + (q - p) * t;
    this.color = a.color.map((c, k) => mix(c, b.color[k]));
    device.queue.writeBuffer(
      this.uniforms,
      0,
      new Float32Array([...this.color, mix(a.fogDensity, b.fogDensity), mix(a.fogStart, b.fogStart)]),
    );
  }

  // The canvas is not sRGB, so shaders apply gamma themselves; the clear color has to match.
  clearColor(): GPUColor {
    const [r, g, b] = this.color.map((c) => c ** (1 / 2.2));
    return { r, g, b, a: 1 };
  }
}
