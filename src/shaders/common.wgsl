// Shared by every shader. GRID, WORLD_SIZE, HEIGHT_SCALE are
// injected from core/layout.ts before this file.

struct Camera {
  viewProj: mat4x4f,
  pos: vec3f,
  pixelScale: f32 // canvas.height / (2tan(fov / 2)), pixels per world unit
}

struct PlantInstance {
  pos: vec3f,
  species: u32,
  rotation: f32,
  size: f32, // growth, viability, wilt shrink cull fade affects draw scale
  openWilt: u32, // pack2x16unorm of open (0 -> 1: budding -> fully opened) and wilt (0 -> 1: healthy -> dying)
  sun: f32 // direct sun left under the clouds, from cloudShadow()
}

struct Draw {
  view: u32,    // terrain view, 0 is shaded
  tintFar: u32, // 1 colors the far flowers so the detail levels can be seen
}

// One wind for flowers, clouds and rain, see sim/wind.ts.
struct Wind {
  dir: vec2f,     // unit, world xz, the way it blows
  offset: vec2f,  // how far the air has moved, so gusts travel downwind
  strength: f32,  // 0 calm, 1 normal
  time: f32,
}

// One sky for the background, fog, ambient light and water reflection, see sim/sky.ts.
struct Sky {
  color: vec3f,     // linear
  fogDensity: f32,
  fogStart: f32,    // distance from the camera where fog begins, world units
}

// sim/season.ts
struct Climate {
  grass: vec3f,
  airTemp: f32, // deg C at sea level
  dryGrass: vec3f,
  light: vec3f, // sun tint
  sunDir: vec3f, // unit, degree toward sun (higher in summer, lower in winter)
  shadowSoftness: f32, // "penumbra" for terrain shadow pass
}

// 48 bytes, X-Toon (Barla et al. 2006): a 2D tone texture indexed by:
// x = lighting term
// y = tone detail D
// one layer per season!
struct Toon {
  zMin: f32, // distance tone detail starts to drop
  zRatio: f32, // r > 1: detail reaches 0 at zMin * r
  orientPower: f32, // exponent for near silhouette detail
  shapeDetail: f32, // 0 (original normals)..1 (abstracted normals)
  seasonA: u32, // tone layers to blend, and how far toward seasonB
  seasonB: u32,
  seasonMix: f32,
  gain: f32, // tone texture is 8-bit so lit values above 1 come from here
  enabled: u32, // 0 = original shading for side-by-side comparison
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
}

// Depth-based detail (levels of abstraction, aerial perspective):
// 1 near, 0 at zMin * zRatio
fn detailDepth(z: f32, t: Toon) -> f32 {
  return clamp(
    1.0 - log(max(z, t.zMin) / t.zMin) / log(t.zRatio),
    0.0, 1.0
  );
}

// Orientation-based detail:
// 0 edge, 1 facing viewer
fn detailOrient(n: vec3f, v: vec3f, t: Toon) -> f32 {
  return pow(abs(dot(n, v)), t.orientPower);
}

// Highlight detail
// concentrated around the mirror direction of the sun
fn detailHighlight(n: vec3f, v: vec3f, l: vec3f, shininess: f32) -> f32 {
  return pow(max(dot(reflect(-l, n), v), 0.0), shininess);
}

// Tone lookup
// Row 0 of each layer is full detail
// textureSampleLevel (not textureSample) so it works after per-pixel branches
fn xtoon(tone: texture_2d_array<f32>, samp: sampler, x: f32, d: f32, t: Toon) -> vec3f {
  let uv = vec2f(clamp(x, 0.002, 0.998), clamp(1.0 - d, 0.002, 0.998));
  let a = textureSampleLevel(tone, samp, uv, t.seasonA, 0.0).rgb;
  let b = textureSampleLevel(tone, samp, uv, t.seasonB, 0.0).rgb;
  return mix(a, b, t.seasonMix) * t.gain;
}

// plant lifecycle (ecosystem controls when plant dies, compact controls look)
// state.a has per-plant seed, then the wilt is a countdown in steps
// 0: not wilting
// timing is then a fraction of the plant's lifespan:
// jittered per plant, hashed cell with seed, allows for more sprouting/blooming/wilting randomization
const MAX_WILT_STEPS = 15u; // 4 bit countdown

struct Lifecycle {
  life: f32, // lifespan in steps
  growSteps: f32, // sprout to full size
  bloomStart: f32, // age when petals begin to open
  bloomSteps: f32, // bud -> fully open
  wiltSteps: u32 // length of wilt (3 to MAX_WILT_STEPS)
}

fn plantSeed(a: u32) -> u32 {
  return a & 15u;
}

fn wiltLeft(a: u32) -> u32 {
  return a >> 4u;
}

fn packPlantA(seed: u32, countdown: u32) -> u32 {
  return (seed & 15u) | (min(countdown, MAX_WILT_STEPS) << 4u);
}

fn lifecycle(cell: vec2u, seed: u32, lifespan: u32) -> Lifecycle {
  let j = rand3(vec3u(cell, seed + 0x5eedu));
  let k = rand3(vec3u(cell.yx, seed + 0xb100u));

  var lc: Lifecycle;

  lc.life = min(f32(lifespan) * mix(0.7, 1.3, j.x), 255.0);
  lc.growSteps = max(2.0, lc.life * mix(0.04, 0.1, j.y));
  lc.bloomStart = lc.growSteps * mix(0.4, 0.9, k.x);
  lc.bloomSteps = max(2.0, lc.life * mix(0.04, 0.12, k.y));
  lc.wiltSteps = u32(
    clamp(
      lc.life * mix(0.08, 0.2, j.z),
      3.0,
      f32(MAX_WILT_STEPS))
  );
  
  return lc;
}

// how firmly a plant's roots hold its cell against running water, 0..1
// more for a healthier plant, fading over its last 3 wilt steps, kept through dormancy
fn rootHold(cell: vec4u) -> f32 {
  if (cell.r == 0u) {
    return 0.0;
  }
  let left = wiltLeft(cell.a);
  let fade = select(1.0, min(f32(left) / 3.0, 1.0), left > 0u);
  return (0.5 + 0.5 * f32(cell.b) / 255.0) * fade;
}

// Keep this for any shaders not yet bound to Climate!
// anything lit by sun uses climate.sunDir, which follows seasonal cycling
const SUN_DIR = vec3f(0.645, 0.591, 0.484);

// per-plant species parameters (look for tracks/flowers.ts for packing)
const F_STEM = 1u;
const F_LEAVES = 2u;
const F_PETALS = 4u;
const F_CENTER = 8u;

struct FlowerParams {
  flags: u32, 
  petalCount: u32,
  leafCount: u32,
  scale: f32,
  stemHeight: f32,
  stemRadius: f32,
  stemBend: f32,
  leafLength: f32,
  leafWidth: f32,
  leafDroop: f32,
  petalLength: f32,
  petalWidth: f32,
  petalCup: f32,
  centerRadius: f32,
  boundCenterY: f32, // create a bounding sphere in the flower space (unit plant size)
  boundRadius: f32,
  petalColor: vec4f,
  centerColor: vec4f,
  stemColor: vec4f
} // 112 bytes total

struct CloudParams {
  offset: vec2f, // how far the layer has drifted with the wind, in world units
  cover: f32,    // 0..1, higher = more sky covered
  scale: f32,    // noise frequency; smaller = bigger clouds
  alpha: f32,    // opacity of the full stack
  height: f32,   // y of the bottom layer
  size: f32,     // width of the layer, in world units
  layers: f32,   // layer count, f32 so the struct is all floats
  spacing: f32,  // vertical gap between layers
  debug: f32,    // the rain map view: 0 off, 1 on, 2 on while rain falls everywhere
}

fn pcg3d(vIn: vec3u) -> vec3u {
  var v = vIn * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

fn rand3(p: vec3u) -> vec3f {
  return vec3f(pcg3d(p)) * (1.0 / 4294967296.0);
}

fn hash21(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), u.x);
  let b = mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}

fn fbm(pIn: vec2f) -> f32 {
  var p = pIn;
  var sum = 0.0;
  var amp = 0.5;
  let rot = mat2x2f(0.8, 0.6, -0.6, 0.8);
  for (var i = 0; i < 6; i++) {
    sum += amp * valueNoise(p);
    p = rot * p * 2.03 + 11.7;
    amp *= 0.5;
  }
  return sum;
}

// How much cloud is above a world xz position, 0..1. The cloud layer, and
// anything that depends on where the clouds are, should all call this.
// bias raises the cutoff (thinner clouds); each layer of the stack passes its own.
fn cloudDensity(world: vec2f, c: CloudParams, bias: f32) -> f32 {
  // The whole pattern slides with the wind. A second, slower noise bends the
  // lookup so the shapes also change as they move.
  let p = (world - c.offset) * c.scale;
  let warp = fbm(p * 0.5 + c.offset.yx * c.scale * 0.4);
  let n = fbm(p + warp * 1.5);

  // fbm sits mostly in 0.25..0.75, so cover moves the cutoff across that range.
  let cutoff = mix(0.8, 0.2, c.cover) + bias;
  let density = smoothstep(cutoff, cutoff + 0.09, n);

  // Fade out toward the edge of the layer so it has no visible border.
  let edge = 1.0 - smoothstep(0.6, 1.0, length(world) / (c.size * 0.5));
  return density * edge;
}

// How much of the rain reaches a world xz position, 0 under clear sky to 1 well under a
// cloud, fading over the cloud's edge. The drawn rain and the erosion sim both use this.
fn rainShare(world: vec2f, c: CloudParams) -> f32 {
  return smoothstep(0.0, 0.3, cloudDensity(world, c, 0.0));
}

// Rain reaching a grid cell as a multiple of the rain rate. Sampled straight overhead:
// the drawn drops land downwind by the wind drift, the water and the snow do not.
fn rainFactor(cell: vec2u, c: CloudParams, cloudRain: f32, gain: f32) -> f32 {
  if (cloudRain == 0.0) {
    return 1.0;
  }
  let world = (vec2f(cell) + 0.5) / f32(GRID) * WORLD_SIZE - WORLD_SIZE / 2;
  return mix(1.0, rainShare(world, c) * gain, cloudRain);
}

const CLOUD_SHADOW = 0.85; // share of the direct sun a full cloud takes away
const CLOUD_SHADOW_REACH = 30.0; // furthest a shadow lies from its cloud, world units
const CLOUD_SKY_DIM = 0.7; // light from the sky left in the darkest shadow; clouds block some of that too

// How much direct sun reaches a point through the clouds: 1 under clear sky. Looks up the
// cloud where the line toward the sun crosses the middle of the stack, so the shadow lies
// off to the side of its cloud, further when the sun is low.
fn cloudShadow(world: vec3f, c: CloudParams, sunDir: vec3f) -> f32 {
  // hidden clouds upload alpha 0 and cast no shadow, so skip the noise
  if (c.alpha <= 0.0) { return 1.0; }
  let cloudY = c.height + 0.5 * (c.layers - 1.0) * c.spacing;
  let t = (cloudY - world.y) / max(sunDir.y, 0.05);
  // Capped: the winter sun would put the shadow 70 units away, past where the cloud
  // layer fades out, and most of the map would get none.
  let toCloud = sunDir.xz * t;
  let reach = length(toCloud);
  let density = cloudDensity(world.xz + toCloud * min(1.0, CLOUD_SHADOW_REACH / max(reach, 1e-3)), c, 0.0);
  // thin clouds (low alpha) cast a faint shadow
  return 1.0 - CLOUD_SHADOW * density * c.alpha;
}

// Colors of the rain map view, far from anything in the scene so they stand out:
// the clouds, the drops, and the ground the erosion sim is adding rain to.
const DEBUG_CLOUD = vec3f(1.0, 0.0, 1.0);
const DEBUG_RAIN = vec3f(1.0, 0.9, 0.0);
const DEBUG_WET = vec3f(0.0, 0.9, 1.0);

// Water depth from the erosion sim (height units) where water starts to show and where it
// fully covers the ground. Under WATER_SHOW_MIN it is a film or a trickle down a slope,
// not drawn.
const WATER_SHOW_MIN = 0.006;
const WATER_SHOW_FULL = 0.010;

fn texel(uv: vec2f) -> vec2i {
  return clamp(vec2i(uv * f32(GRID)), vec2i(0), vec2i(i32(GRID) - 1));
}

fn loadHeight(tex: texture_2d<f32>, p: vec2i) -> f32 {
  return textureLoad(tex, clamp(p, vec2i(0), vec2i(i32(GRID) - 1)), 0).r;
}

fn sampleHeight(tex: texture_2d<f32>, uv: vec2f) -> f32 {
  let p = uv * f32(GRID) - 0.5;
  let i = vec2i(floor(p));
  let f = fract(p);
  let bottom = mix(loadHeight(tex, i), loadHeight(tex, i + vec2i(1, 0)), f.x);
  let top = mix(loadHeight(tex, i + vec2i(0, 1)), loadHeight(tex, i + vec2i(1, 1)), f.x);
  return mix(bottom, top, f.y);
}

// dh/dx, dh/dz in world units, central differences
fn heightGradient(tex: texture_2d<f32>, p: vec2i) -> vec2f {
  let dx = loadHeight(tex, p + vec2i(1, 0)) - loadHeight(tex, p - vec2i(1, 0));
  let dz = loadHeight(tex, p + vec2i(0, 1)) - loadHeight(tex, p - vec2i(0, 1));
  let cell = WORLD_SIZE / f32(GRID);
  return vec2f(dx, dz) * HEIGHT_SCALE / (2.0 * cell);
}

fn gradientNormal(g: vec2f) -> vec3f {
  return normalize(vec3f(-g.x, 1.0, -g.y));
}

// 0 flat, 0.5 at 45 degrees, approaches 1 on cliffs
fn gradientSlope(g: vec2f) -> f32 {
  let t = length(g);
  return t / (1.0 + t);
}

// deg C at a cell after Cordonnier et al. 2018: colder with height, warmer facing the sun
const LAPSE = 20.0;      // lost from sea level to the top
const SUN_WARMTH = 10.0; // gained in full sun

fn temperature(air: f32, h: f32, n: vec3f, sunDir: vec3f) -> f32 {
  return air - LAPSE * h + SUN_WARMTH * (max(dot(n, sunDir), 0.0) - sunDir.y);
}

const SUN_COLOR = vec3f(1.0, 0.95, 0.85);

// ambient lighting (ground and sky)
fn ambientLight(n: vec3f, sky: Sky) -> vec3f {
  return mix(vec3f(0.16, 0.15, 0.12), sky.color * 0.5, n.y * 0.5 + 0.5);
}

// Fades toward the sky color with distance, so far terrain melts into the background.
fn applyFog(color: vec3f, world: vec3f, camPos: vec3f, sky: Sky) -> vec3f {
  let fog = 1.0 - exp(-max(distance(world, camPos) - sky.fogStart, 0.0) * sky.fogDensity);
  return mix(color, sky.color, fog);
}

fn shade(albedo: vec3f, n: vec3f, world: vec3f, camPos: vec3f, sky: Sky, sunDir: vec3f) -> vec3f {
  let diffuse = max(dot(n, sunDir), 0.0) * SUN_COLOR;
  return applyFog(albedo * (diffuse + ambientLight(n, sky)), world, camPos, sky);
}

fn gamma(c: vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));
}
