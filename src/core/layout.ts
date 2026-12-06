// Layouts shared by the three tracks: terrain writes height + moisture, the ecosystem step
// turns them into a species map and a PlantInstance list, flowers draw it.

// cells per side, ?grid=N picks one; the world stays WORLD_SIZE wide
export const GRIDS = [512, 1024];
const grid = Number(new URLSearchParams(location.search).get('grid'));
export const GRID = GRIDS.includes(grid) ? grid : GRIDS[0];
export const WORLD_SIZE = 100;
export const HEIGHT_SCALE = 18;
export const WATER_LEVEL = 0.05;
export const MAX_SPECIES = 4;
// most flowers drawn per occupied cell (whenever a species is scaled down)
export const MAX_PLANT_COPIES = 4;

// every render pipeline must match RenderTargets or the merged pass fails
export const MSAA_SAMPLES = 4;

// height and moisture: one texel per grid cell, values in [0, 1]
export const TERRAIN_FORMAT: GPUTextureFormat = 'r32float';

// r = species id (0 = empty), g = age in steps, b = viability * 255,
// a = plant seed (low 4 bits) + wilt steps left (high 4 bits, 0 = healthy)
export const STATE_FORMAT: GPUTextureFormat = 'rgba8uint';

// per species, counted by the step pass: seeded, sprouted, then deaths by stress, crowding, old age
export const EVENT_KINDS = 5;

// PlantInstance in common.wgsl
export const PLANT_INSTANCE_BYTES = 32;

// one drawIndirect record: vertexCount, instanceCount (filled by the compact pass), firstVertex, firstInstance
export const DRAW_ARGS_BYTES = 16;

// per flower/plant vertex data, quads per part.
export const FLOWER_BUDGET = {
  STEM_U: 6, // number of stem segments
  STEM_V: 5, // number of stem sides
  LEAF_U: 4,
  LEAF_V: 2,
  MAX_LEAVES: 4,
  PETAL_U: 4,
  PETAL_V: 2,
  MAX_PETALS: 12,
  CTR_U: 3,
  CTR_V: 8
};

// far flowers: the same parts and counts with fewer quads in each
export const FLOWER_BUDGET_FAR: typeof FLOWER_BUDGET = {
  ...FLOWER_BUDGET,
  STEM_U: 2,
  STEM_V: 3,
  LEAF_U: 2,
  LEAF_V: 1,
  PETAL_U: 2,
  PETAL_V: 1,
  CTR_U: 1,
  CTR_V: 4,
};

export function flowerVerts(fb: typeof FLOWER_BUDGET) {
  return 6 *
  (
    fb.STEM_U * fb.STEM_V +
    fb.LEAF_U * fb.LEAF_V * fb.MAX_LEAVES +
    fb.PETAL_U * fb.PETAL_V * fb.MAX_PETALS +
    fb.CTR_U * fb.CTR_V
  );
}

// size of FlowerParams struct in common.wgsl
export const FLOWER_PARAMS_BYTES = 112;

// default per-species plant colors
export const SPECIES_COLORS = [
  [0.95, 0.33, 0.38],
  [0.98, 0.8, 0.25],
  [0.64, 0.45, 0.92],
  [0.97, 0.95, 0.9],
];

export const SKY_COLOR = [0.62, 0.74, 0.9];
