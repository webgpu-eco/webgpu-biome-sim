import type { GUI } from 'lil-gui';
import { vec3 } from 'wgpu-matrix';
import type { Track } from '../core/track';
import { device, context, canvasFormat } from '../core/device';
import { camera } from '../core/camera';
import {
  GRID,
  WORLD_SIZE,
  HEIGHT_SCALE,
  WATER_LEVEL,
  MAX_SPECIES,
  TERRAIN_FORMAT,
  STATE_FORMAT,
  PLANT_INSTANCE_BYTES,
  DRAW_ARGS_BYTES,
  FLOWER_BUDGET,
  FLOWER_BUDGET_FAR,
  flowerVerts,
  MSAA_SAMPLES,
  MAX_PLANT_COPIES,
} from '../core/layout';
import {
  shaderModule,
  createBuffer,
  createGridTexture,
  createBindGroup,
  dispatchGrid,
  Readback,
  RenderTargets,
} from '../core/gpu';
import { terrainIndices } from './meshes';
import { Flowers } from './flowers';
import { PopulationPanel } from './population_panel';
import { ErosionSim } from '../sim/erosion_sim';
import { Rain } from '../sim/rain';
import { Clouds } from '../sim/clouds';
import { Wind } from '../sim/wind';
import { Sky } from '../sim/sky';
import { Season } from '../sim/season';
import { Look } from '../sim/look';
import { Snow } from '../sim/snow';
import { Features } from '../sim/features';
import { Stages, SEASONS } from '../editor/stages';
import { addStagesPanel } from '../editor/stages_panel';
import { Census } from '../sim/census';
import { RenderBench, type BenchSetup } from '../sim/render_bench';
import { PassTimer } from '../sim/erosion_bench';
import terrainStubWgsl from '../shaders/terrain_stub.wgsl?raw';
import speciesWgsl from '../shaders/species.wgsl?raw';
import ecosystemWgsl from '../shaders/ecosystem.wgsl?raw';
import compactWgsl from '../shaders/compact.wgsl?raw';
import terrainWgsl from '../shaders/terrain.wgsl?raw';
import plantsWgsl from '../shaders/plants.wgsl?raw';

const VIEWS = ['shaded', 'height', 'moisture', 'slope', 'species', 'viability', 'habitat', 'temperature', 'lifecycle',
  'sun', 'occlusion', 'curvature', 'rain map', 'water', 'cloud shadow',
];
const EYE_HEIGHT = 3.5; // world units; flowers are about 1 tall, so they come up to the waist

// per species: height min/max, moisture min/max, max slope, ramp softness,
// cold limit (deg C), frost hardiness, thirst, crowding limit
const SPECIES = [
  [0.06, 0.4, 0.5, 1.0, 0.45, 0.1, 4, 0, 0.05, 3],
  [0.05, 0.4, 0.0, 0.45, 0.5, 0.1, 3, 0.8, 0.02, 2],
  [0.35, 0.7, 0.3, 1.0, 0.6, 0.08, 0, 0.9, 0.04, 3],
  [0.6, 0.9, 0.0, 0.7, 0.7, 0.08, -4, 0.98, 0.01, 3],
];

const B = GPUBufferUsage;
const T = GPUTextureUsage;
const query = new URLSearchParams(location.search);

// the two detail levels of a flower, near then far, and their indirect draws with no instances yet
const BUDGETS = [FLOWER_BUDGET, FLOWER_BUDGET_FAR];
const DRAW_RESET = new Uint32Array(BUDGETS.flatMap((budget) => [flowerVerts(budget), 0, 0, 0]));

function computePipeline(code: string) {
  return device.createComputePipeline({ layout: 'auto', compute: { module: shaderModule(code) } });
}

function renderPipeline(code: string, budget?: typeof FLOWER_BUDGET) {
  const module = shaderModule(code, budget);
  return device.createRenderPipeline({
    layout: 'auto',
    vertex: { module },
    fragment: { module, targets: [{ format: canvasFormat }] },
    primitive: { cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    multisample: { count: MSAA_SAMPLES },
  });
}

// One ?renderbench weather setup, see benchSetups().
type Weather = { show: boolean; shadowsOnly: boolean; layers: number; cover: number; snow: number; under: boolean; drops: number };

export class EcosystemTrack implements Track {
  settings = {
    seed: 1,
    speciesCount: MAX_SPECIES,
    spawnRate: Number(query.get('spawn')) || 0.5, // ?spawn=N sets the density for a bench run
    mortality: 0.04,
    lifespan: 80,
    dieBack: 0, // degrees added to every cold limit
    sprout: 2,  // degrees above that before seeds sprout
    play: false,
    stepsPerSecond: 10,
    view: 'shaded',
    showPlants: true,
    culling: true, // off draws every living plant, see Anim in compact.wgsl
    freezeCulling: false,
    detailLevels: true,
    farPixels: 32, // see Anim in compact.wgsl
    tintFar: false,
  };
  drawn = { near: 0, far: 0 }; // flowers in each detail level, a frame or two old

  private cullCamera = createBuffer(B.UNIFORM | B.COPY_DST, 80);
  // Anim in compact.wgsl: stepPhase (f32), lifespan (u32), farPixels (f32), padded to 16 bytes
  private animData = new ArrayBuffer(16);
  private animParams = createBuffer(B.UNIFORM | B.COPY_DST, 16);
  private terrainDirty = true;
  private stubDirty = false; // the stub needs to be written once, without reseeding the plants
  private stateDirty = true;
  private stepIndex = 0;
  private stepBudget = 0;
  private targets = new RenderTargets();

  private height = createGridTexture(GRID, TERRAIN_FORMAT, T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC);
  private moisture = createGridTexture(GRID, TERRAIN_FORMAT, T.TEXTURE_BINDING | T.STORAGE_BINDING);
  private state = createGridTexture(GRID, STATE_FORMAT, T.TEXTURE_BINDING | T.COPY_DST);
  private stateNext = createGridTexture(GRID, STATE_FORMAT, T.STORAGE_BINDING | T.COPY_SRC);
  private season = new Season();
  // x toon tone textures for stylized shading
  private look = new Look(this.season);
  private clouds = new Clouds();
  private snow = new Snow(this.height, this.season.uniforms, this.clouds.uniforms);
  private erosion = new ErosionSim(this.height, this.moisture, this.snow.water, this.clouds.uniforms, this.state);
  // shadows, occlusion, curvature from the heightfield, for terrain shading
  private features = new Features(this.height, this.moisture, this.season.uniforms);
  private useStub = query.get('terrain') === 'stub';

  private stubParams = createBuffer(B.UNIFORM | B.COPY_DST, 16);
  private simData = new ArrayBuffer(32 + 48 * MAX_SPECIES);
  private simParams = createBuffer(B.UNIFORM | B.COPY_DST, this.simData.byteLength);
  private drawParams = createBuffer(B.UNIFORM | B.COPY_DST, 16);
  private instances = createBuffer(B.STORAGE, GRID * GRID * PLANT_INSTANCE_BYTES * MAX_PLANT_COPIES);
  private drawArgs = createBuffer(B.STORAGE | B.INDIRECT | B.COPY_DST | B.COPY_SRC, DRAW_RESET.byteLength);
  private drawnReadback = new Readback(DRAW_RESET.byteLength);

  private terrainIndexCount = (GRID - 1) * (GRID - 1) * 6;
  private terrainIndexBuffer = createBuffer(B.INDEX, terrainIndices(GRID));

  private flowers = new Flowers();
  private wind = new Wind();
  private sky = new Sky();
  private rain = new Rain(this.height, this.wind, this.clouds);
  private stages = new Stages({
    season: this.season,
    sky: this.sky,
    clouds: this.clouds,
    rain: this.rain,
    erosion: this.erosion.sim,
    terrain: { isLive: () => !this.useStub, setLive: (on) => this.setTerrainLive(on) },
    plants: this.settings,
    flowers: this.flowers,
    running: {
      erosion: { isOn: () => this.erosion.erode, set: (on) => this.erosion.setErode(on) },
      ecosystem: {
        isOn: () => this.settings.play,
        set: (on) => (this.settings.play = on),
        mirror: { object: this.settings, property: 'play' },
      },
    },
  });
  private bench = RenderBench.fromUrl(
    () => (query.get('setups') === 'flowers' ? this.flowerSetups() : query.get('setups') === 'culling' ? this.cullingSetups() : this.benchSetups()),
    // Before each weather setup, the heaviest one: five cloud layers and their shadows, with
    // rain everywhere. The flower setups are timed without it.
    query.get('setups') === 'flowers' || query.get('setups') === 'culling'
      ? undefined
      : () => this.applyWeather({ show: true, shadowsOnly: false, layers: 5, cover: 0.4, snow: 0, under: false, drops: 20000 }),
  );
  // ?bench=N times these four passes on the GPU, see erosion_bench.ts
  private timer = PassTimer.fromUrl(['snow', 'plant step', 'census', 'plant list'], {
    stepPasses: 4,
    label: `ecosystem ${GRID}x${GRID}, spawn ${this.settings.spawnRate}`,
    file: `ecosystem_timing_${GRID}_spawn${this.settings.spawnRate}.csv`,
  });
  private census = new Census(this.height, this.moisture, this.state, this.simParams, this.season.uniforms);
  private panel = new PopulationPanel(MAX_SPECIES);
  private groundReadback = new Readback(4);
  private ground = 0;

  private stubPipeline = computePipeline(terrainStubWgsl);
  private stepPipeline = computePipeline(speciesWgsl + ecosystemWgsl);
  private compactPipeline = computePipeline(speciesWgsl + compactWgsl);
  private terrainPipeline = renderPipeline(speciesWgsl + terrainWgsl);
  // geometry is from vertex_index; the far pipeline is the same shader with fewer quads
  private plantsPipelines = BUDGETS.map((budget, i) => renderPipeline(`const FAR = ${i === 1};\n` + plantsWgsl, budget));

  private stubBindGroup = createBindGroup(this.stubPipeline, [
    this.height.createView(),
    this.moisture.createView(),
    { buffer: this.stubParams },
  ]);
  private stepBindGroup = createBindGroup(this.stepPipeline, [
    this.height.createView(),
    this.moisture.createView(),
    this.state.createView(),
    this.stateNext.createView(),
    { buffer: this.simParams },
    { buffer: this.census.events },
    { buffer: this.season.uniforms },
    this.snow.depth.createView(),
    { buffer: this.wind.uniforms },
  ]);
  private compactBindGroup = createBindGroup(this.compactPipeline, [
    this.height.createView(),
    this.state.createView(),
    { buffer: this.instances },
    { buffer: this.drawArgs }, 
    { buffer: this.cullCamera },
    { buffer: this.flowers.buffer },
    { buffer: this.animParams },
    { buffer: this.simParams },
    { buffer: this.season.uniforms },
    this.erosion.water.createView(),
    { buffer: this.clouds.uniforms },
  ]);
  private terrainBindGroup = createBindGroup(this.terrainPipeline, [
    { buffer: camera.uniformBuffer },
    this.height.createView(),
    this.moisture.createView(),
    this.state.createView(),
    { buffer: this.drawParams },
    { buffer: this.flowers.buffer },
    { buffer: this.simParams },
    { buffer: this.sky.uniforms },
    { buffer: this.season.uniforms },
    this.snow.depth.createView(),
    this.look.view,
    this.look.sampler,
    { buffer: this.look.uniforms },
    this.features.view,
    { buffer: this.clouds.uniforms },
    this.erosion.water.createView(),
  ]);
  private plantsBindGroups = this.plantsPipelines.map((pipeline) =>
    createBindGroup(pipeline, [
      { buffer: camera.uniformBuffer },
      { buffer: this.instances },
      { buffer: this.flowers.buffer },
      { buffer: this.wind.uniforms },
      { buffer: this.sky.uniforms },
      { buffer: this.season.uniforms },
      { buffer: this.drawParams },
    ]),
  );

  init(gui: GUI) {
    camera.target = vec3.create(0, 4, 0);
    camera.distance = 105;
    camera.pitch = 0.5;
    // ?camera=low starts at walking height at the edge of a meadow on the stub terrain,
    // looking across it, so the flower bench can be run with many flowers near
    if (query.get('camera') === 'low') {
      camera.walking = true;
      camera.target = vec3.create(-44, 4, 2);
      camera.yaw = -Math.PI / 2;
      camera.pitch = 0.15;
    }

    const s = this.settings;
    gui.add(s, 'seed', 0, 999, 1).onChange(() => (this.terrainDirty = true));
    gui.add(s, 'speciesCount', 1, MAX_SPECIES, 1).onChange(() => (this.stateDirty = true));
    gui.add(s, 'spawnRate', 0, 1);
    gui.add(s, 'mortality', 0, 0.3);
    gui.add(s, 'lifespan', 5, 250, 1);
    gui.add(s, 'dieBack', -5, 10);
    gui.add(s, 'sprout', 0, 10);
    gui.add(s, 'play');
    gui.add(s, 'stepsPerSecond', 1, 60, 1);
    gui.add(s, 'view', VIEWS);
    gui.add(s, 'showPlants');
    gui.add(this.panel, 'visible').name('showPopulation');
    gui.add({ reseed: () => (this.stateDirty = true) }, 'reseed');
    gui.add(camera, 'walking').name('walk (WASD)');
    gui.add(this.settings, 'culling');
    gui.add(this.settings, 'freezeCulling');
    const detail = gui.addFolder('Detail levels').close();
    detail.add(s, 'detailLevels');
    detail.add(s, 'farPixels', 0, 128, 1);
    detail.add(s, 'tintFar');
    detail.add(this.drawn, 'near').listen().disable();
    detail.add(this.drawn, 'far').listen().disable();

    this.season.addGui(gui).add(this.snow.params, 'melt', 0, 0.001).name('snow melt');
    this.sky.addGui(gui);
    this.look.addGui(gui, [...SEASONS]);
    this.features.addGui(gui);
    this.clouds.addGui(gui);
    this.rain.addGui(gui);
    this.wind.addGui(gui);
    this.flowers.addGui(gui);
    this.erosion.addGui(gui.addFolder('Erosion'), false);
    // ?bench=N times the erosion passes as they run in the full scene, see erosion_bench.ts
    this.erosion.bench = PassTimer.fromUrl(ErosionSim.PASS_NAMES, {
      stepPasses: 6, // one sim step; export runs once per frame
      label: `erosion in the full scene, ${GRID}x${GRID}, ${this.erosion.sim.stepsPerFrame} steps/frame`,
      file: `erosion_timing_full_${GRID}.csv`,
    });
    // Its own panel on the left: the stages and what connects them. Last, because it
    // looks up the sliders the others added.
    addStagesPanel(this.stages, gui);
  }

  frame(encoder: GPUCommandEncoder, dt: number) {
    this.targets.update();
    this.timer?.beginFrame();
    if (camera.walking) this.followGround(dt);
    if (this.terrainDirty) this.generateTerrain(encoder);
    if (this.stubDirty) this.writeStub(encoder);
    // Sources first, then what reads them.
    this.season.update(dt);
    this.look.update(); // writes the toon uniform after reading season.blend
    this.stages.update();
    // the stub has no sim clock
    const simDt = this.useStub ? 0.1 : this.erosion.stepDt * this.erosion.sim.stepsPerFrame;
    this.erosion.cloudRain = this.rain.followsClouds ? 1 : 0;
    this.erosion.rainGain = this.clouds.rainGain();
    this.snow.frame(encoder, simDt, this.erosion, this.timer?.writes(0));
    if (!this.useStub) this.erosion.frame(encoder);
    this.features.frame(encoder, dt); // after height and sun updated
    this.wind.update(dt);
    this.sky.update();
    this.rain.update(dt, this.erosion.sim.rainRate);
    this.clouds.debug = this.settings.view !== 'rain map' ? 0 : this.rain.followsClouds ? 1 : 2;
    this.clouds.update(dt, this.wind);
    const reseeded = this.stateDirty;
    const due = reseeded || this.takeStep(dt);
    // a bench run times the step pass every frame and only keeps the steps that were due,
    // so the panel's birth and death counts run ahead while it lasts
    const timed = this.timer?.writes(1);
    this.writeSim(due);
    if (due || timed) this.step(encoder, due, timed);
    this.census.frame(encoder, reseeded, this.timer?.writes(2));
    this.panel.update(dt, this.census.species, this.flowers.species.map((f) => f.petalColor));
    this.compact(encoder);
    this.timer?.endFrame(encoder);
    this.draw(encoder);
  }

  // ?renderbench&setups=flowers: the render pass against the number of flowers, drawn at
  // one detail level and at two. No weather, so the flowers are what changes.
  private flowerSetups(): BenchSetup[] {
    const s = this.settings;
    const set = (spawnRate: number, detailLevels: boolean): BenchSetup => ({
      label: `spawn ${spawnRate} ${detailLevels ? 'near and far' : 'one level'}`,
      note: () => `${this.drawn.near} near ${this.drawn.far} far`,
      apply: () => {
        this.clouds.params.show = false;
        this.rain.dropsOverride = 0;
        this.stateDirty ||= s.spawnRate !== spawnRate;
        Object.assign(s, { spawnRate, detailLevels });
      },
    });
    return [0.2, 0.5, 1, 2, 3.3].flatMap((spawnRate) => [set(spawnRate, false), set(spawnRate, true)]);
  }

  // ?renderbench&setups=culling: the render pass with the plant list pass culling and not,
  // both with two detail levels. No weather. With &camera=low much of the map is behind the
  // camera; from the default camera all of it is in view and only the pixel test removes plants.
  private cullingSetups(): BenchSetup[] {
    const s = this.settings;
    const set = (spawnRate: number, culling: boolean): BenchSetup => ({
      label: `spawn ${spawnRate} culling ${culling ? 'on' : 'off'}`,
      note: () => `${this.drawn.near} near ${this.drawn.far} far`,
      apply: () => {
        this.clouds.params.show = false;
        this.rain.dropsOverride = 0;
        this.stateDirty ||= s.spawnRate !== spawnRate;
        Object.assign(s, { spawnRate, culling, detailLevels: true });
      },
    });
    return [0.2, 0.5, 1, 2, 3.3].flatMap((spawnRate) => [set(spawnRate, false), set(spawnRate, true)]);
  }

  // ?renderbench: puts the weather into one setup.
  private applyWeather(w: Weather) {
    // Nothing may follow the season while a setup is being timed.
    for (const input of this.stages.inputs) if (input.mapping) input.set(false);
    this.clouds.params.show = w.show;
    this.clouds.shadowsOnly = w.shadowsOnly;
    this.clouds.params.layers = w.layers;
    this.clouds.params.cover = w.cover;
    this.rain.params.snow = w.snow;
    this.rain.params.underClouds = w.under;
    this.rain.dropsOverride = w.drops;
  }

  // ?renderbench: the weather setups the render pass is timed under. Drop counts are
  // set directly, so they do not depend on the erosion rain rate. Each row only names
  // what it changes from the row above; the bench primes the GPU between setups, so
  // every setup is applied in full.
  private benchSetups(): BenchSetup[] {
    let state: Weather = { show: false, shadowsOnly: false, layers: 3, cover: 0.4, snow: 0, under: true, drops: 0 };
    const set = (label: string, change: Partial<Weather>): BenchSetup => {
      const w = (state = { ...state, ...change });
      return { label, note: () => `${this.rain.drops} drops, ${this.drawn.near + this.drawn.far} flowers`, apply: () => this.applyWeather(w) };
    };
    return [
      set('terrain and plants, no weather', {}),
      set('rain 1.2k', { drops: 1200 }),
      set('rain 5k', { drops: 5000 }),
      set('rain 20k', { drops: 20000 }),
      set('snow 24k', { snow: 1, drops: 24000 }),
      set('cloud shadows, layers not drawn', { show: true, shadowsOnly: true, snow: 0, drops: 0 }),
      set('clouds, 1 layer', { shadowsOnly: false, layers: 1 }),
      set('clouds, 3 layers', { layers: 3 }),
      set('clouds, 5 layers', { layers: 5 }),
      set('3 layers + rain 20k, everywhere', { layers: 3, under: false, drops: 20000 }),
      set('3 layers + rain 20k, under clouds', { under: true }),
      set('3 layers + snow 24k, everywhere', { cover: 0.53, snow: 1, under: false, drops: 24000 }),
      set('3 layers + snow 24k, under clouds', { under: true }),
    ];
  }

  // Keeps the walking camera at eye height inside the map. The terrain only exists on the GPU,
  // so the height under the camera is read back, one texel at a time.
  private followGround(dt: number) {
    const edge = WORLD_SIZE / 2 - 1;
    const t = camera.target;
    t[0] = Math.min(edge, Math.max(-edge, t[0]));
    t[2] = Math.min(edge, Math.max(-edge, t[2]));
    const cell = (v: number) => Math.floor((v / WORLD_SIZE + 0.5) * GRID);
    this.groundReadback.request(
      (copies, target) =>
        copies.copyTextureToBuffer({ texture: this.height, origin: [cell(t[0]), cell(t[2])] }, { buffer: target }, [1, 1]),
      (data) => (this.ground = Math.max(new Float32Array(data)[0], WATER_LEVEL) * HEIGHT_SCALE),
    );
    t[1] += (this.ground + EYE_HEIGHT - t[1]) * Math.min(1, dt * 8);
  }

  // Stages panel: swap the terrain between the erosion sim and the noise stub while running.
  // Going back to the sim needs nothing else: it kept its state and exports it every frame,
  // so its water fades back in.
  private setTerrainLive(live: boolean) {
    this.useStub = !live;
    if (live) {
      this.erosion.seed = this.settings.seed;
    } else {
      this.stubDirty = true;
      this.erosion.clearWater(); // the sim stops exporting, so its last lake would stay
    }
  }

  private writeStub(encoder: GPUCommandEncoder) {
    device.queue.writeBuffer(this.stubParams, 0, new Float32Array([this.settings.seed]));
    dispatchGrid(encoder, this.stubPipeline, this.stubBindGroup, GRID);
    this.stubDirty = false;
  }

  private generateTerrain(encoder: GPUCommandEncoder) {
    if (this.useStub) {
      this.writeStub(encoder);
    } else {
      this.erosion.seed = this.settings.seed;
      this.erosion.dirty = true;
    }
    this.terrainDirty = false;
    this.stateDirty = true;
    this.snow.clear = true;
  }

  private takeStep(dt: number) {
    if (!this.settings.play) return false;
    this.stepBudget = Math.min(this.stepBudget + dt * this.settings.stepsPerSecond, 2);
    if (this.stepBudget < 1) return false;
    this.stepBudget -= 1;
    return true;
  }

  // every frame: the census, views and plant list read it too
  private writeSim(stepping: boolean) {
    const s = this.settings;
    const u32 = new Uint32Array(this.simData);
    const f32 = new Float32Array(this.simData);
    if (stepping) this.stepIndex++;
    u32.set([this.stateDirty ? 0 : 1, this.stepIndex, s.speciesCount, s.lifespan]);
    f32.set([s.mortality, s.spawnRate, s.dieBack, s.sprout], 4);
    SPECIES.forEach((row, i) => f32.set(row, 8 + i * 12));
    device.queue.writeBuffer(this.simParams, 0, this.simData);
  }

  private step(encoder: GPUCommandEncoder, keep: boolean, timestampWrites?: GPUComputePassTimestampWrites) {
    dispatchGrid(encoder, this.stepPipeline, this.stepBindGroup, GRID, timestampWrites);
    if (keep) encoder.copyTextureToTexture({ texture: this.stateNext }, { texture: this.state }, [GRID, GRID]);
    this.stateDirty = false;
  }

  private compact(encoder: GPUCommandEncoder) {
    // last frame's counts, copied before they are cleared
    this.drawnReadback.request(
      (copies, target) => copies.copyBufferToBuffer(this.drawArgs, 0, target, 0, DRAW_RESET.byteLength),
      (data) => {
        const args = new Uint32Array(data);
        this.drawn.near = args[1];
        this.drawn.far = args[5];
      },
    );
    device.queue.writeBuffer(this.drawArgs, 0, DRAW_RESET);
    // stepBudget = how far toward next step
    // important for moosth growth/wilting
    new Float32Array(this.animData)[0] = Math.min(this.stepBudget, 1);
    new Uint32Array(this.animData)[1] = this.settings.lifespan;
    new Float32Array(this.animData)[2] = this.settings.detailLevels ? this.settings.farPixels : 0;
    new Uint32Array(this.animData)[3] = +this.settings.culling;

    device.queue.writeBuffer(this.animParams, 0, this.animData);
    
    if (!this.settings.freezeCulling) {
      encoder.copyBufferToBuffer(camera.uniformBuffer, 0, this.cullCamera, 0, 80);
    }
    dispatchGrid(encoder, this.compactPipeline, this.compactBindGroup, GRID, this.timer?.writes(3));
  }

  private draw(encoder: GPUCommandEncoder) {
    device.queue.writeBuffer(this.drawParams, 0, new Uint32Array([VIEWS.indexOf(this.settings.view), +this.settings.tintFar]));
    const pass = encoder.beginRenderPass({
      timestampWrites: this.bench?.begin(),
      colorAttachments: [
        {
          view: this.targets.color,
          resolveTarget: context.getCurrentTexture().createView(),
          clearValue: this.sky.clearColor(),
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: this.targets.depth,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });

    pass.setPipeline(this.terrainPipeline);
    pass.setBindGroup(0, this.terrainBindGroup);
    pass.setIndexBuffer(this.terrainIndexBuffer, 'uint32');
    pass.drawIndexed(this.terrainIndexCount);

    if (this.settings.showPlants) {
      this.plantsPipelines.forEach((pipeline, i) => {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this.plantsBindGroups[i]);
        pass.drawIndirect(this.drawArgs, i * DRAW_ARGS_BYTES);
      });
    }
    // Neither writes depth, so draw the one farther from the camera first.
    if (camera.position[1] > this.clouds.height) {
      this.rain.draw(pass);
      this.clouds.draw(pass);
    } else {
      this.clouds.draw(pass);
      this.rain.draw(pass);
    }
    pass.end();
    this.bench?.end(encoder);
  }
}
