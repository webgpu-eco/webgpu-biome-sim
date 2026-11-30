import { device } from '../core/device';
import { GRID, TERRAIN_FORMAT } from '../core/layout';
import { shaderModule, createBuffer, createGridTexture, createBindGroup, dispatchGrid } from '../core/gpu';
import snowWgsl from '../shaders/snow.wgsl?raw';

const T = GPUTextureUsage;

// snow layer, one pass a frame; freeze and melt reach the erosion sim through `water`
export class Snow {
  params = { melt: 0.00025 };
  clear = true; // set after new terrain
  readonly depth = createGridTexture(GRID, TERRAIN_FORMAT, T.STORAGE_BINDING | T.TEXTURE_BINDING);
  readonly water = createGridTexture(GRID, TERRAIN_FORMAT, T.STORAGE_BINDING | T.TEXTURE_BINDING);
  // Params in snow.wgsl
  private uniforms = createBuffer(GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 16);
  private pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: shaderModule(snowWgsl) } });
  private bindGroup: GPUBindGroup;

  constructor(height: GPUTexture, climate: GPUBuffer) {
    this.bindGroup = createBindGroup(this.pipeline, [
      height.createView(),
      this.depth.createView(),
      this.water.createView(),
      { buffer: this.uniforms },
      { buffer: climate },
    ]);
  }

  // simDt: sim time the erosion advances this frame
  frame(encoder: GPUCommandEncoder, simDt: number, rain: number) {
    device.queue.writeBuffer(this.uniforms, 0, new Float32Array([simDt, rain, this.params.melt, +this.clear]));
    this.clear = false;
    dispatchGrid(encoder, this.pipeline, this.bindGroup, GRID);
  }
}
