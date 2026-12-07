// Packs every occupied cell into the PlantInstance list. The indirect draw's instanceCount
// doubles as the atomic counter. Two draws share the list: near plants fill it from the
// front, far ones (small on screen, drawn with fewer triangles) from the back.
// Needs species.wgsl.

struct DrawArgs {
  vertexCount: u32,
  instanceCount: atomic<u32>,
  firstVertex: u32,
  firstInstance: u32
}

@group(0) @binding(0) var heightTex: texture_2d<f32>;
@group(0) @binding(1) var stateTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read_write> instances: array<PlantInstance>;
@group(0) @binding(3) var<storage, read_write> draws: array<DrawArgs, 2>; // near, far
@group(0) @binding(4) var<uniform> cam: Camera;
@group(0) @binding(5) var<storage, read> flowers: array<FlowerParams, MAX_SPECIES>;
@group(0) @binding(6) var<uniform> anim: Anim;
@group(0) @binding(7) var<uniform> sim: Sim;
@group(0) @binding(8) var<uniform> climate: Climate;
@group(0) @binding(9) var waterTex: texture_2d<f32>; // water depth from the erosion sim
@group(0) @binding(10) var<uniform> clouds: CloudParams; // cloud shadows

// stepPhase: fraction of the way to the next ecosystem step (0..1), so growth and wilting
// move every frame instead of jumping once per step
// lifespan: same value the step uses
// farPixels: a plant with a smaller bounding radius on screen is far, 0 = none are
// cull: 0 keeps the plants outside the view and the ones under a pixel, to measure what culling saves
struct Anim {
  stepPhase: f32,
  lifespan: u32,
  farPixels: f32,
  cull: u32
}

// Bounding radius (pixels)
// Skip flower if culled, "fade" flower if at culling boundary by shrinking so culling perspective is less drastic
const CULL_PIXELS = 1.0;
const FADE_PIXELS = 4.0;

// If the culling sphere is outside of the six frustum planes, return true.
// Use gribb-hartmann viewproj planes
// in webgpu, clip z is 0..w, so near plane is r2
fn outsideFrustum(c: vec3f, r: f32) -> bool {
  let m = cam.viewProj;
  let r0 = vec4f(m[0][0], m[1][0], m[2][0], m[3][0]);
  let r1 = vec4f(m[0][1], m[1][1], m[2][1], m[3][1]);
  let r2 = vec4f(m[0][2], m[1][2], m[2][2], m[3][2]);
  let r3 = vec4f(m[0][3], m[1][3], m[2][3], m[3][3]);

  var planes = array<vec4f, 6>(
    r3 + r0,
    r3 - r0,
    r3 + r1,
    r3 - r1,
    r2,
    r3 - r2
  );

  for (var i = 0; i < 6; i++) {
    let p = planes[i];
    if (dot(p.xyz, c) + p.w < -r * length(p.xyz)) {
      return true;
    }
  }
  
  return false;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let cell = textureLoad(stateTex, vec2i(gid.xy), 0);
  if (cell.r == 0u) {
    return;
  }
  let rnd = rand3(vec3u(gid.xy, 1234u));
 
  // Lifecycle
  let lc = lifecycle(gid.xy, plantSeed(cell.a), anim.lifespan);
  let age = f32(cell.g) + anim.stepPhase;
  let growth = smoothstep(0.0, lc.growSteps, age);
  let open = smoothstep(lc.bloomStart, lc.bloomStart + lc.bloomSteps, age);

  var wilt = 0.0;

  let left = wiltLeft(cell.a);

  if (left > 0u) {
    let w = f32(lc.wiltSteps);
    wilt = clamp((w - f32(left) + anim.stepPhase) / w, 0.0, 1.0);
  }

  // wilts near the cold limit, hidden while asleep
  let c = vec2i(gid.xy);
  let t = temperature(climate.airTemp, loadHeight(heightTex, c), gradientNormal(heightGradient(heightTex, c)), climate.sunDir);
  let up = smoothstep(0.0, 2.0, t - sim.species[cell.r - 1u].cold - sim.dieBack);
  wilt = max(wilt, 1.0 - up);

  let viability = f32(cell.b) / 255.0;
  let fp = flowers[min(cell.r - 1u, MAX_SPECIES - 1u)];

  // shrinks away over the last part of the wilt, so it is gone by the time the cell clears
  let size = growth * (0.6 + 0.6 * viability) * (1.0 - smoothstep(0.6, 1.0, wilt)) * fp.scale;
  if (size <= 0.0) {
    return;
  }

  let openWilt = pack2x16unorm(vec2f(open, wilt));

  // in a patch: determine how many flowers are shown (1/scale^2)
  // scale 2 => flower in 1/4 cells
  let density = 1.0 / (fp.scale * fp.scale);
  let copies = min(u32(floor(density + rand3(vec3u(gid.xy, 4321u)).x)), MAX_PLANT_COPIES);

  for (var k = 0u; k < copies; k++) {
    // 0th copy keeps original spot and rotation in the cell
    let r = select(rand3(vec3u(gid.xy, 1234u + k * 8000u)), rnd, k == 0u);
    let uv = (vec2f(gid.xy) + 0.05 + 0.9 * r.xy) / f32(GRID);
    let ground = sampleHeight(heightTex, uv);

    // ground sunk beneath water (plant not placed, not drawn)
    if (ground <= WATER_LEVEL) {
      continue;
    }

    // standing water deep enough (plant underneath water)
    if (sampleHeight(waterTex, uv) > WATER_SHOW_FULL) {
      continue;
    }

    let pos = vec3f((uv.x - 0.5) * WORLD_SIZE, ground * HEIGHT_SCALE, (uv.y - 0.5) * WORLD_SIZE);

      // Cull before slot because culled plants will never be drawn
    let radius = fp.boundRadius * size;
    let center = pos + vec3f(0.0, fp.boundCenterY * size, 0.0);
    let culling = anim.cull != 0u;
    if (culling && outsideFrustum(center, radius)) {
      continue;
    }

    let pixels = radius * cam.pixelScale / max(distance(center, cam.pos), 1e-3);

    if (culling && pixels < CULL_PIXELS) {
      continue;
    }

    let fade = select(1.0, smoothstep(CULL_PIXELS, FADE_PIXELS, pixels), culling);

    let far = pixels < anim.farPixels;
    let n = atomicAdd(&draws[u32(far)].instanceCount, 1u);
    let slot = select(n, arrayLength(&instances) - 1u - n, far);

    // Once per plant, at the root, so it is shaded like the ground it stands on. In the
    // vertex shader this ran for every one of a flower's vertices.
    let sun = cloudShadow(pos, clouds, climate.sunDir);

    instances[slot] = PlantInstance(pos, cell.r, r.z * 6.2831853, size * fade, openWilt, sun);
  }
}
