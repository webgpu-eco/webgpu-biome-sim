struct SimParams {
  dt: f32,
  rainRate: f32,
  moistureScale: f32,

  pipeCoeff: f32,
  cellSize: f32,

  Kc: f32,
  Ks: f32,
  Kd: f32,
  Ke: f32,
  Kt: f32,
  minSlope: f32,
  maxDepth: f32,
  talus: f32,       // max height difference (in height units) between neighbors before material slides
  moistureTau: f32, // seconds of sim time for moisture to follow water depth (export pass only)
  frameDt: f32,     // sim time advanced this frame, dt * stepsPerFrame (export pass only)
  seed: f32,        // offsets the moisture baseline noise, same seed as the terrain (export pass only)
  baseline: f32,    // weight of the height/noise moisture baseline (export pass only)
  creep: f32,       // soil creep: how fast material moves down any slope, however gentle
  cloudRain: f32,   // 1 = rain only under clouds, 0 = evenly
  rainGain: f32,    // scales rain under clouds so the map average stays rainRate
  rootHold: f32,    // share of the pickup that a full cover of plants stops
}

@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var stateIn: texture_2d<f32>;
@group(0) @binding(2) var stateOut: texture_storage_2d<rgba32float, write>;

@group(0) @binding(3) var fluxIn: texture_2d<f32>;
@group(0) @binding(4) var fluxOut: texture_storage_2d<rgba32float, write>;

@group(0) @binding(5) var velocityOut: texture_storage_2d<rg32float, write>;
@group(0) @binding(6) var velocityIn: texture_2d<f32>;

// per cell: rain held back as snow, or melt added (sim/snow.ts)
@group(0) @binding(7) var snowWater: texture_2d<f32>;

// same cloud field as the drawn clouds and rain (sim/clouds.ts)
@group(0) @binding(8) var<uniform> clouds: CloudParams;

// the ecosystem's plant map (STATE_FORMAT in core/layout.ts), empty by default
@group(0) @binding(9) var plants: texture_2d<u32>;

const ROOT_FULL = 3.0; // root strength in the 3x3 cells around a cell that counts as full cover

@compute @workgroup_size(8, 8)
fn rain(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(stateIn);
  if (id.x >= dims.x || id.y >= dims.y) { return; }

  // Same fade at the cloud edge as the drawn rain (rain.wgsl).
  let factor = rainFactor(id.xy, clouds, sim.cloudRain, sim.rainGain);

  // The snow pass scales by the same factor, so it never holds back more than fell here;
  // the max() only guards against rounding.
  var cell = textureLoad(stateIn, id.xy, 0);
  cell.g = max(cell.g + (sim.rainRate * factor + textureLoad(snowWater, id.xy, 0).r) * sim.dt, 0.0);
  textureStore(stateOut, id.xy, cell);
}

// Share of the flow lost per sim second in deep water, so a wave in a lake dies out in a
// few sim seconds. Shallow water is left alone: with friction everywhere the runoff slows
// down and erosion drops by about 40%.
const FLUX_FRICTION = 0.4;

@compute @workgroup_size(8, 8)
fn flux(@builtin(global_invocation_id) id: vec3u) {
  let dims = vec2i(textureDimensions(stateIn));
  let p = vec2i(id.xy);
  if (any(p >= dims)) { return; }

  let me = textureLoad(stateIn, p, 0);           // me.r = b, me.g = d
  let h = me.r + me.g;           // water level
  // old 4 flux, a little of it lost to friction each step where the water is deep. Without
  // the loss nothing ever slows the water, and a lake keeps sloshing from shore to shore.
  let friction = FLUX_FRICTION * smoothstep(0.015, 0.03, me.g);
  var f = textureLoad(fluxIn, p, 0) * exp(-friction * sim.dt);

  // Open edges: past the boundary is the sea, its surface at WATER_LEVEL, so water and its
  // sediment can leave (see water()). Past dry land it is level ground instead, so the map
  // does not end in a cliff.
  let hSea = max(WATER_LEVEL, me.r);

  // left flux
  let ql = vec2i(id.xy) + vec2i(-1, 0);
  if (all(ql >= vec2i(0)) && all(ql < dims)) {
    let nb = textureLoad(stateIn, ql, 0);
    let dh = h - (nb.r + nb.g);
    f.r = max(0, f.r + sim.dt * sim.pipeCoeff * dh);
  }
  else {
    f.r = max(0, f.r + sim.dt * sim.pipeCoeff * (h - hSea));
  }

  // right flux
  let qr = vec2i(id.xy) + vec2i(1, 0);
  if (all(qr >= vec2i(0)) && all(qr < dims)) {
    let nb = textureLoad(stateIn, qr, 0);
    let dh = h - (nb.r + nb.g);
    f.g = max(0, f.g + sim.dt * sim.pipeCoeff * dh);
  }
  else {
    f.g = max(0, f.g + sim.dt * sim.pipeCoeff * (h - hSea));
  }

  // top flux
  let qt = vec2i(id.xy) + vec2i(0, -1);
  if (all(qt >= vec2i(0)) && all(qt < dims)) {
    let nb = textureLoad(stateIn, qt, 0);
    let dh = h - (nb.r + nb.g);
    f.b = max(0, f.b + sim.dt * sim.pipeCoeff * dh);
  }
  else {
    f.b = max(0, f.b + sim.dt * sim.pipeCoeff * (h - hSea));
  }

  // bottom flux
  let qb = vec2i(id.xy) + vec2i(0, 1);
  if (all(qb >= vec2i(0)) && all(qb < dims)) {
    let nb = textureLoad(stateIn, qb, 0);
    let dh = h - (nb.r + nb.g);
    f.a = max(0, f.a + sim.dt * sim.pipeCoeff * dh);
  }
  else {
    f.a = max(0, f.a + sim.dt * sim.pipeCoeff * (h - hSea));
  }

  let total = f.r + f.g + f.b + f.a;
  if (total > 0){
    let K = min(1, me.g * sim.cellSize * sim.cellSize / (total * sim.dt));
    f *= K;
  }

  textureStore(fluxOut, p, f);
}

// Sediment that neighbor q sends to us through a pipe moving `flow` (volume
// per sim second): its concentration times the volume. See water().
fn carried(q: vec2i, flow: f32, area: f32) -> f32 {
  let nb = textureLoad(stateIn, q, 0);
  if (nb.g <= 1e-6 || flow <= 0) { return 0.0; }
  return nb.b * min(flow * sim.dt / (area * nb.g), 1.0);
}

@compute @workgroup_size(8, 8)
fn water(@builtin(global_invocation_id) id: vec3u) {
  let dims = vec2i(textureDimensions(stateIn));
  let p = vec2i(id.xy);
  if (any(p >= dims)) { return; }

  let me = textureLoad(stateIn, p, 0);
  let f = textureLoad(fluxIn, p, 0);

  // Inflow from each side = that neighbor's outflow in the opposite direction.
  // The sea past the boundary has no flux texel; it tops edge cells up below.
  var in_L = 0.0;  // -x neighbor's +x outflow (.g)
  var in_R = 0.0;  // +x neighbor's -x outflow (.r)
  var in_D = 0.0;  // -y neighbor's +y outflow (.a)
  var in_U = 0.0;  // +y neighbor's -y outflow (.b)
  if (p.x > 0)          { in_L = textureLoad(fluxIn, p + vec2i(-1, 0), 0).g; }
  if (p.x < dims.x - 1) { in_R = textureLoad(fluxIn, p + vec2i( 1, 0), 0).r; }
  if (p.y > 0)          { in_D = textureLoad(fluxIn, p + vec2i(0, -1), 0).a; }
  if (p.y < dims.y - 1) { in_U = textureLoad(fluxIn, p + vec2i(0,  1), 0).b; }

  let inSum  = in_L + in_R + in_D + in_U;
  let outSum = f.r + f.g + f.b + f.a;
  let area = sim.cellSize * sim.cellSize;
  let dV = sim.dt * (inSum - outSum);
  var d2 = max(0, me.g + dV / area);

  // The sea flows back in: an edge cell never has its water surface below
  // WATER_LEVEL. Sea water carries no sediment, so s is untouched.
  if (p.x == 0 || p.y == 0 || p.x == dims.x - 1 || p.y == dims.y - 1) {
    d2 = max(d2, WATER_LEVEL - me.r);
  }

  // Sediment rides with the water: each pipe carries the sender's concentration (s / d)
  // times the volume it moves. flux() keeps outSum * dt <= d * area, so a cell never sends
  // more than it holds and the total is conserved; sediment piped into the sea is gone.
  var s2 = me.b;
  if (me.g > 1e-6) { s2 -= me.b * min(outSum * sim.dt / (area * me.g), 1.0); }
  if (p.x > 0)          { s2 += carried(p + vec2i(-1, 0), in_L, area); }
  if (p.x < dims.x - 1) { s2 += carried(p + vec2i( 1, 0), in_R, area); }
  if (p.y > 0)          { s2 += carried(p + vec2i(0, -1), in_D, area); }
  if (p.y < dims.y - 1) { s2 += carried(p + vec2i(0,  1), in_U, area); }

  let dBar = (me.g + d2) / 2;
  var u = 0.0;
  var v = 0.0;
  if (dBar > 1e-3) {
    u = (in_L - f.r + f.g - in_R) / 2 / (sim.cellSize * dBar);
    v = (in_D - f.b + f.a - in_U) / 2 / (sim.cellSize * dBar);
  }

  // CFL clamp: water may cross at most one cell per step. Shallow cells
  // otherwise produce huge velocities (u ~ 1/dBar).
  let maxSpeed = sim.cellSize / sim.dt;
  let speed = length(vec2f(u, v));
  if (speed > maxSpeed) {
    u *= maxSpeed / speed;
    v *= maxSpeed / speed;
  }

  textureStore(stateOut, p, vec4f(me.r, d2, s2, 0));
  textureStore(velocityOut, p, vec4f(u, v, 0, 0));
}

@compute @workgroup_size(8, 8)
fn erodeDeposit(@builtin(global_invocation_id) id: vec3u) {
  let dims = vec2i(textureDimensions(stateIn));
  let p = vec2i(id.xy);
  if (any(p >= dims)) { return; }

  let me = textureLoad(stateIn, p, 0);
  let vel = textureLoad(velocityIn, p, 0).xy;
  let speed = length(vel);

  // Neighbor terrain heights for the slope. Past the boundary there is no
  // neighbor, so use our own height: that side contributes zero slope
  // (compare flux(), where past the boundary is the sea).
  var b_L = me.r;
  var b_R = me.r;
  var b_D = me.r;
  var b_U = me.r;
  if (p.x > 0)          { b_L = textureLoad(stateIn, p + vec2i(-1, 0), 0).r; }
  if (p.x < dims.x - 1) { b_R = textureLoad(stateIn, p + vec2i( 1, 0), 0).r; }
  if (p.y > 0)          { b_D = textureLoad(stateIn, p + vec2i(0, -1), 0).r; }
  if (p.y < dims.y - 1) { b_U = textureLoad(stateIn, p + vec2i(0,  1), 0).r; }

  // Heights are in [0, 1]; HEIGHT_SCALE puts the gradient in world units so
  // sinAlpha is the real slope rather than a near-constant minSlope.
  let grad = vec2f(b_R - b_L, b_U - b_D) * HEIGHT_SCALE / (2 * sim.cellSize);
  var sinAlpha = length(grad) / sqrt(1 + dot(grad, grad));
  sinAlpha = max(sinAlpha, sim.minSlope);

  // Shallow water carries little: fade capacity in over the first `maxDepth`
  // of water so a thin film of rain can't carve pillars (Jako & Toth 2011).
  let depthFactor = clamp(me.g / sim.maxDepth, 0.0, 1.0);
  let c = sim.Kc * sinAlpha * speed * depthFactor;

  // Roots: plants on and next to a cell slow how fast water picks its soil up. A single
  // plant only holds a little, so one flower does not leave a pedestal.
  var roots = 0.0;
  if (sim.rootHold > 0.0) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        roots += rootHold(textureLoad(plants, clamp(p + vec2i(dx, dy), vec2i(0), dims - 1), 0));
      }
    }
  }
  let held = sim.rootHold * min(roots / ROOT_FULL, 1.0);

  var b = me.r;
  var s = me.b;
  var delta = 0.0;
  if (c > s) {
    delta = sim.Ks * (1.0 - held) * (c - s) * sim.dt;
    delta = min(delta, b);
    b -= delta;
    s += delta;
  }
  else {
    delta = sim.Kd * (s - c) * sim.dt;
    b += delta;
    s -= delta;
  }
  b = max(b, 0);

  textureStore(stateOut, p, vec4f(b, me.g, s, 0));
}

@compute @workgroup_size(8, 8)
fn transport(@builtin(global_invocation_id) id: vec3u) {
  let dims = vec2i(textureDimensions(stateIn));
  let p = vec2i(id.xy);
  if (any(p >= dims)) { return; }

  // Sediment moves with the water in water(); this pass only evaporates.
  let me = textureLoad(stateIn, p, 0);
  let d = me.g * (1 - sim.Ke * sim.dt);
  textureStore(stateOut, p, vec4f(me.r, d, me.b, 0));
}

@compute @workgroup_size(8, 8)
fn thermal(@builtin(global_invocation_id) id: vec3u) {
  let dims = vec2i(textureDimensions(stateIn));
  let p = vec2i(id.xy);
  if (any(p >= dims)) { return; }

  let me = textureLoad(stateIn, p, 0);
  var b = me.r;
  let talus = sim.talus;

  // Talus: for each neighbor pair the higher cell gives half the excess to the lower one.
  // The neighbor does the same pair with the opposite sign, so one pass conserves mass.
  // Creep moves a little down every slope too, so land below the talus angle still
  // smooths. Nothing moves past the boundary.
  var dTotal = 0.0;
  if (p.x > 0) {
    let diff = b - textureLoad(stateIn, p + vec2i(-1, 0), 0).r;
    let excess = abs(diff) - talus;
    if (excess > 0.0) { dTotal -= sign(diff) * sim.Kt * excess * sim.dt * 0.5; }
    dTotal -= sim.creep * diff * sim.dt * 0.5;
  }
  if (p.x < dims.x - 1) {
    let diff = b - textureLoad(stateIn, p + vec2i(1, 0), 0).r;
    let excess = abs(diff) - talus;
    if (excess > 0.0) { dTotal -= sign(diff) * sim.Kt * excess * sim.dt * 0.5; }
    dTotal -= sim.creep * diff * sim.dt * 0.5;
  }
  if (p.y > 0) {
    let diff = b - textureLoad(stateIn, p + vec2i(0, -1), 0).r;
    let excess = abs(diff) - talus;
    if (excess > 0.0) { dTotal -= sign(diff) * sim.Kt * excess * sim.dt * 0.5; }
    dTotal -= sim.creep * diff * sim.dt * 0.5;
  }
  if (p.y < dims.y - 1) {
    let diff = b - textureLoad(stateIn, p + vec2i(0, 1), 0).r;
    let excess = abs(diff) - talus;
    if (excess > 0.0) { dTotal -= sign(diff) * sim.Kt * excess * sim.dt * 0.5; }
    dTotal -= sim.creep * diff * sim.dt * 0.5;
  }

  b = max(b + dTotal, 0.0);
  textureStore(stateOut, p, vec4f(b, me.g, me.b, 0));
}
