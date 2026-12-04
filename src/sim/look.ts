// Responsible for writing toon for the seasons
// basically just adds onto season
// Stylized shading motivated by X-Toon (Barla, Thollot, Markosian 2006).
// This includes a tone texture and a toon uniform stored in common.
// for the tone texture, x is the lighting term (0 -> 1 is dark to lit)
// y is tone detail
// row 0: full detail, last row: no detail
// stores light color (not surface!)
// shaders then multiply this by the existing terrain and plant albedos

import type { GUI } from 'lil-gui';
import { device } from '../core/device';
import { createBuffer } from '../core/gpu';
import type { Season } from './season';

export const TONE_WIDTH = 256;
export const TONE_ROWS = 64;
export const TONE_LAYERS = 4; // one layer per season

type Palette = {
    shadow: number[]; // light color when in full shadow
    mid: number[]; // terminator
    lit: number[]; // full sun
    haze: number[]; // tone at zero detail
    bands: number;
    edge: number;
}

const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const lerp3 = (a: number[], b: number[], t: number) => a.map((v, k) => lerp(v, b[k], t));

// helpers to handle the texture
const toSrgbByte = (c: number) => {
    const v = Math.min(Math.max(c, 0), 1);
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(s * 255);
};

// x (in 0..1) is snapped to banded levels, with smoothening over each band edge/border
function quantize(x: number, bands: number, edge: number) {
    if (bands < 2) {
        return x;
    }

    const s = Math.min(x, 0.9999) * bands;
    const i = Math.floor(s);
    const f = s - i;
    const step = edge > 0 ? smoothstep(1 - edge, 1, f) : 0;

    return Math.min((i + step) / (bands - 1), 1);
}

// shadowing
function ramp(p: Palette, x: number) {
    return x < 0.5 ? lerp3(p.shadow, p.mid, x * 2) : lerp3(p.mid, p.lit, (x - 0.5) * 2);
}

export class Look {
    private season: Season;
    // uniform fields, reference common.wgsl
    enabled = true;
    zMin = 20;
    zRatio = 8; // at zMin * zRatio, detail largely disappears
    orientPower = 2; // a near silhouette falloff, will be used by the plants later
    shapeDetail = 0;
    gain = 1.3;

    // one palette per season: spring, summer, fall, winter presets
    palettes: Palette[] = [
        { // spring
            shadow: [0.376, 0.545, 0.902],
            mid: [0.420, 0.682, 0.565],
            lit: [0.996, 0.933, 0.663],
            haze: [0.490, 0.741, 0.910],
            bands: 4, edge: 0.1025
        },
        { // summer
            shadow: [0.416, 0.275, 0.643],
            mid: [0.537, 0.439, 0.082],
            lit: [0.969, 0.996, 0.565],
            haze: [0.176, 0.682, 0.533],
            bands: 4, edge: 0.04
        },
        { // fall
            shadow: [0.267, 0.055, 0.173],
            mid: [0.490, 0.294, 0.169],
            lit: [0.996, 0.792, 0.506],
            haze: [0.925, 0.639, 0.435],
            bands: 3, edge: 0.06
        },
        { // winter
            shadow: [0.051, 0.102, 0.247],
            mid: [0.122, 0.239, 0.478],
            lit: [0.604, 0.753, 0.996],
            haze: [0.690, 0.580, 1.000],
            bands: 3, edge: 0.1
        },
    ];

    readonly texture = device.createTexture(
        {
            size: [TONE_WIDTH, TONE_ROWS, TONE_LAYERS],
            format: 'rgba8unorm-srgb',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }
    );

    readonly view = this.texture.createView({
        dimension: '2d-array'
    });
  
    readonly sampler = device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
    });

    readonly uniforms = createBuffer(GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 48);

    private data = new ArrayBuffer(48);
    private pixels = new Uint8Array(TONE_WIDTH * TONE_ROWS * 4);

    constructor(season: Season) {
        this.season = season;
        this.palettes.forEach((_, layer) => this.writeLayer(layer));
    }

    // Regenerates one season's tone layer. Only called on GUI edits, never per frame.
    writeLayer(layer: number) {
        const p = this.palettes[layer];
        
        for (let row = 0; row < TONE_ROWS; row++) {
            const d = 1 - row / (TONE_ROWS - 1); // tone detail for this row

            for (let col = 0; col < TONE_WIDTH; col++) {
                const x = col / (TONE_WIDTH - 1);
                // band edges stay as sharp as the palette says at every distance
                // less detail only pulls the bands toward one middle tone and then the haze
                const q = lerp(0.5, quantize(x, Math.round(p.bands), p.edge), d);
                const c = lerp3(p.haze, ramp(p, q), d);
                const o = (row * TONE_WIDTH + col) * 4;

                this.pixels[o] = toSrgbByte(c[0]);
                this.pixels[o + 1] = toSrgbByte(c[1]);
                this.pixels[o + 2] = toSrgbByte(c[2]);
                this.pixels[o + 3] = 255;
            }
        }

        device.queue.writeTexture(
            { texture: this.texture, origin: [0, 0, layer] },
            this.pixels,
            { bytesPerRow: TONE_WIDTH * 4, rowsPerImage: TONE_ROWS },
            [TONE_WIDTH, TONE_ROWS, 1],
        );
    }

    addGui(gui: GUI, seasonNames: string[]) {
        const folder = gui.addFolder('Look (X-Toon)');

        folder.add(this, 'enabled').name('stylized');
        folder.add(this, 'zMin', 1, 200).name('detail start');
        folder.add(this, 'zRatio', 1.5, 30).name('detail range');
        folder.add(this, 'gain', 0.5, 2);
        folder.add(this, 'shapeDetail', 0, 1).name('shape abstraction');
        
        this.palettes.forEach((p, layer) => {
            const f = folder.addFolder(`${seasonNames[layer]} tones`).close();
            f.addColor(p, 'shadow');
            f.addColor(p, 'mid');
            f.addColor(p, 'lit');
            f.addColor(p, 'haze');
            f.add(p, 'bands', 1, 8, 1);
            f.add(p, 'edge', 0, 0.5);
            f.onChange(() => this.writeLayer(layer));
        });

        return folder;
    }

    update() {
        const { i, j, t } = this.season.blend;
        const f32 = new Float32Array(this.data);
        const u32 = new Uint32Array(this.data);

        f32.set([this.zMin, Math.max(this.zRatio, 1.001), this.orientPower, this.shapeDetail], 0);

        u32[4] = i;
        u32[5] = j;
        f32[6] = t;
        f32[7] = this.gain;
        u32[8] = this.enabled ? 1 : 0;

        device.queue.writeBuffer(this.uniforms, 0, this.data);
    }
}