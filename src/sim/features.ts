import type { GUI } from 'lil-gui';
import { device } from '../core/device';
import { GRID } from '../core/layout';
import { shaderModule, createBuffer, createGridTexture, createBindGroup } from '../core/gpu';
import featuresWgsl from '../shaders/features.wgsl?raw';

// terrain feature maps for stylized shading
// sun visibility (cast shadows!), ambient occlusion, curvature
// computed from heightfield on gpu!
// changes whenever terrain erodes or seasonal sun moves, recomputed continuously in slices

export class Features {
    // r: sun visibility
    // g: ambient occlusion
    // b: curvature (reference features.wgsl!)
    readonly texture = createGridTexture(
        GRID,
        'rgba16float',
        GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    );
    readonly view = this.texture.createView();

    settings = {
        enabled: true,
        slices: 1, // 1: whole map every frame, 4: quarter of rows per frame
        wetSeconds: 4, // how long ground takes to follow moisture
    };

    // running average for wet channel (r32float)
    private wetState = createGridTexture(GRID, 'r32float', GPUTextureUsage.STORAGE_BINDING);
    private params = createBuffer(GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 16);
    private paramData = new ArrayBuffer(16);
    private pipeline = device.createComputePipeline({
        layout: 'auto',
        compute: { module: shaderModule(featuresWgsl) },
    });

    private bindGroup: GPUBindGroup;
    private slice = 0;
    private full = true;

    constructor(height: GPUTexture, moisture: GPUTexture, climate: GPUBuffer) {
        this.bindGroup = createBindGroup(this.pipeline,
            [
                height.createView(),
                this.view,
                { buffer: climate },
                { buffer: this.params },
                moisture.createView(),
                this.wetState.createView(),
            ]
        );
    }

    // refresh all of map next frame (after terrain is regenerated)
    invalidate() {
        this.full = true;
    }

    addGui(gui: GUI) {
        const folder = gui.addFolder('Terrain features');
        folder.add(this.settings, 'enabled').name('update');
        folder.add(this.settings, 'slices', [1, 2, 4, 8]).name('frames per refresh');
        folder.add(this.settings, 'wetSeconds', 0, 20).name('wet smoothing (s)');
        
        return folder;
    }

    // after passes that change height and sun (erosion and season respectively)
    frame(encoder: GPUCommandEncoder, dt: number, timestampWrites?: GPUComputePassTimestampWrites) {
        if (!this.settings.enabled && !this.full) return;

        const slices = this.full ? 1 : this.settings.slices;
        const rows = Math.ceil(GRID / slices);
        this.slice = this.full ? 0 : (this.slice + 1) % slices;
        const rowStart = this.slice * rows;

        // each row is updated once every `slices` frames
        // a full refresh (new terrain) jumps directly to the current moisture
        const tau = this.settings.wetSeconds;
        const wetBlend = this.full || tau <= 0 ? 1 : 1 - Math.exp(-(dt * slices) / tau);
        const u32 = new Uint32Array(this.paramData);
        const f32 = new Float32Array(this.paramData);

        u32[0] = rowStart;
        u32[1] = rows;
        f32[2] = wetBlend;

        device.queue.writeBuffer(this.params, 0, this.paramData);

        const pass = encoder.beginComputePass({ timestampWrites });
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.bindGroup);
        pass.dispatchWorkgroups(Math.ceil(GRID / 8), Math.ceil(rows / 8));
        pass.end();

        this.full = false;
    }
}