// Snow after Cordonnier et al. 2018, stored as the water it holds
// freeze and melt go to the erosion sim, so the ground gets that water at the melt

struct Params {
  simDt: f32, // sim time the erosion advances this frame
  rain: f32,  // rain rate
  melt: f32,  // per degree above zero, per sim second
  clear: f32, // 1 after new terrain
  cloudRain: f32, // these two as in erosion.wgsl
  rainGain: f32,
}

@group(0) @binding(0) var heightTex: texture_2d<f32>;
@group(0) @binding(1) var snow: texture_storage_2d<r32float, read_write>;
@group(0) @binding(2) var snowWater: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var<uniform> params: Params;
@group(0) @binding(4) var<uniform> climate: Climate;
@group(0) @binding(5) var<uniform> clouds: CloudParams;

const MAX_SNOW = 0.02;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  let h = loadHeight(heightTex, p);
  let g = heightGradient(heightTex, p);
  let t = temperature(climate.airTemp, h, gradientNormal(g), climate.sunDir);
  var pack = textureLoad(snow, p).r * (1.0 - params.clear);

  let frozen = 1.0 - smoothstep(-1.0, 1.0, t);
  let sticks = 1.0 - smoothstep(0.55, 0.85, gradientSlope(g)); // cliffs stay bare
  // the cloud lookup is most of this pass, so only where snow can settle
  var stored = 0.0;
  if (frozen * sticks > 0.0 && pack < MAX_SNOW) {
    let rain = params.rain * rainFactor(gid.xy, clouds, params.cloudRain, params.rainGain);
    stored = min(rain * params.simDt * frozen * sticks, MAX_SNOW - pack);
  }
  // uneven, so it melts in patches, the same size on any grid
  let patchy = 0.6 + 0.8 * valueNoise(vec2f(p) * 0.08 * 512.0 / f32(GRID));
  var melted = min(pack + stored, params.melt * max(t, 0.0) * patchy * params.simDt);
  if (h <= WATER_LEVEL) {
    melted = pack + stored; // nothing settles on the sea
  }
  pack += stored - melted;
  textureStore(snow, p, vec4f(pack, 0.0, 0.0, 0.0));

  // added to the rain rate in erosion.wgsl
  let rate = select(0.0, (melted - stored) / params.simDt, params.simDt > 0.0);
  textureStore(snowWater, p, vec4f(rate, 0.0, 0.0, 0.0));
}
