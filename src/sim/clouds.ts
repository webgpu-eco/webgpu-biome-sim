import type { GUI } from 'lil-gui';
import { device, canvasFormat } from '../core/device';
import { camera } from '../core/camera';
import { HEIGHT_SCALE, WORLD_SIZE, MSAA_SAMPLES } from '../core/layout';
import { shaderModule } from '../core/gpu';
import { WIND_SPEED, type Wind } from './wind';
import cloudsWgsl from '../shaders/weather/clouds.wgsl?raw';

const spacing = 1.5; // vertical gap between layers, world units
const DRIFT = WIND_SPEED / 2; // clouds move at half the wind speed

// Map average of rainShare() (common.wgsl) at cover 0, 0.1, ... 1,
// averaged over 60 cloud positions. It barely changes with `scale`. At any one moment it
// is off by about 0.09 at the default cover, as clouds drift on and off the map.
const RAIN_SHARE = [0.001, 0.011, 0.045, 0.127, 0.256, 0.418, 0.59, 0.747, 0.874, 0.951, 0.988];
// With little cloud the same rain would pour onto a few spots, so the scale-up stops here
// and less cloud than about 0.3 means less rain in total.
const MAX_RAIN_GAIN = 8;

// A few stacked layers of fbm clouds that drift over the map.
export class Clouds {
  params = {
    show: true,
    cover: 0.4,
    alpha: 0.85,
    scale: 0.045,   // noise frequency; smaller = bigger clouds
    layers: 3.0,
  };
  
  // Cast shadows without drawing the layers. Set by ?renderbench to time the shadows alone.
  shadowsOnly = false;
  // y of the bottom layer. Rain and snow start falling from here (see rain.ts).
  readonly height = HEIGHT_SCALE * 1.5;
  // Wider than the map so the edge fade happens off the map.
  private size = WORLD_SIZE * 2.2;
  private offset = [0, 0];
  // The rain map view, CloudParams.debug: 0 off, 1 on, 2 on while rain falls everywhere.
  // Set by the track each frame, since whether rain follows the clouds is Rain's to say.
  debug = 0;

  // CloudParams in common.wgsl: offset (xz), cover, scale, alpha, height, size, layers, spacing, debug.
  // Bind this in any shader that calls cloudDensity().
  readonly uniforms: GPUBuffer;
  private pipeline: GPURenderPipeline;
  private bindGroup: GPUBindGroup;

  constructor() {
    this.uniforms = device.createBuffer({
      size: 40,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const module = shaderModule(cloudsWgsl);
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_main' },
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [{
          format: canvasFormat,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          },
        }],
      },
      primitive: { cullMode: 'none' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: false,
        depthCompare: 'less',
      },
      multisample: { count: MSAA_SAMPLES },
    });

    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: camera.uniformBuffer } },
        { binding: 1, resource: { buffer: this.uniforms } },
      ],
    });
  }

  // How much to scale up rain that only falls under clouds so the map average stays
  // the rain rate: 1 / the share of the map that is raining at this cover.
  rainGain() {
    const x = Math.min(Math.max(this.params.cover, 0), 1) * (RAIN_SHARE.length - 1);
    const i = Math.min(Math.floor(x), RAIN_SHARE.length - 2);
    const share = RAIN_SHARE[i] + (RAIN_SHARE[i + 1] - RAIN_SHARE[i]) * (x - i);
    return Math.min(1 / share, MAX_RAIN_GAIN);
  }

  addGui(gui: GUI) {
    const folder = gui.addFolder('Clouds');
    folder.add(this.params, 'show');
    folder.add(this.params, 'cover', 0, 1);
    folder.add(this.params, 'alpha', 0, 1);
    folder.add(this.params, 'scale', 0.01, 0.1);
    folder.add(this.params, 'layers', 1, 5).step(1);
  }

  update(dt: number, wind: Wind) {
    const p = this.params;
    // Accumulate the drift so changing the wind does not make the layer jump.
    const drift = dt * DRIFT * wind.params.strength;
    this.offset[0] += wind.dir[0] * drift;
    this.offset[1] += wind.dir[1] * drift;
    device.queue.writeBuffer(this.uniforms, 0, new Float32Array([
      ...this.offset,
      p.cover,
      p.scale,
      // Only the cloud draw and cloudShadow() read alpha, so hidden clouds cast no shadow.
      p.show ? p.alpha : 0,
      this.height,
      this.size,
      p.layers,
      spacing,
      this.debug,
    ]));
  }

  draw(pass: GPURenderPassEncoder) {
    if (!this.params.show || this.shadowsOnly) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(6, this.params.layers);
  }
}
