// Heightfield draw. View 0 is the shaded biome look, the rest are debug maps.
// Needs species.wgsl.

struct Draw {
  view: u32,
}

struct VSOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
}

@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var heightTex: texture_2d<f32>;
@group(0) @binding(2) var moistureTex: texture_2d<f32>;
@group(0) @binding(3) var stateTex: texture_2d<u32>;
@group(0) @binding(4) var<uniform> draw: Draw;
@group(0) @binding(5) var<storage, read> flowers: array<FlowerParams, MAX_SPECIES>;
@group(0) @binding(6) var<uniform> sim: Sim;
@group(0) @binding(7) var<uniform> sky: Sky;
@group(0) @binding(8) var<uniform> climate: Climate;
@group(0) @binding(9) var snowTex: texture_2d<f32>;
@group(0) @binding(10) var toneTex: texture_2d_array<f32>;
@group(0) @binding(11) var toneSamp: sampler;
@group(0) @binding(12) var<uniform> toon: Toon;
// r sun visibility, g ambient occlusion, b curvature (from features)
@group(0) @binding(13) var featureTex: texture_2d<f32>;
// for the rain map view
@group(0) @binding(14) var<uniform> clouds: CloudParams;

// debug flower species
fn speciesColor(id: u32) -> vec3f {
  return flowers[min(id - 1u, MAX_SPECIES - 1u)].petalColor.rgb;
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VSOut {
  let g = vec2i(i32(i % GRID), i32(i / GRID));
  let uv = (vec2f(g) + 0.5) / f32(GRID);
  let xz = (uv - 0.5) * WORLD_SIZE;
  var out: VSOut;
  out.world = vec3f(xz.x, loadHeight(heightTex, g) * HEIGHT_SCALE, xz.y);
  out.normal = gradientNormal(heightGradient(heightTex, g));
  out.uv = uv;
  out.clip = cam.viewProj * vec4f(out.world, 1.0);
  return out;
}

fn biomeColor(h: f32, m: f32, slope: f32, world: vec3f, snowDepth: f32) -> vec3f {
  let sand = vec3f(0.78, 0.72, 0.52);
  let rock = vec3f(0.44, 0.42, 0.4);
  let snow = vec3f(0.93, 0.94, 0.96);
  let patchiness = 0.85 + 0.3 * valueNoise(world.xz * 0.35);
  var c = mix(climate.dryGrass, climate.grass, m) * patchiness;
  c = mix(sand, c, smoothstep(0.03, 0.12, h));
  c = mix(c, rock, smoothstep(0.5, 0.75, slope));
  // ragged edge on thin snow
  let cover = smoothstep(0.0005, 0.004, snowDepth * (0.6 + 0.8 * valueNoise(world.xz * 1.7)));
  return mix(c, snow, cover);
}

fn waterColor(world: vec3f) -> vec3f {
  let view = normalize(cam.pos - world);
  let glint = pow(max(dot(reflect(-SUN_DIR, vec3f(0.0, 1.0, 0.0)), view), 0.0), 80.0);
  let water = mix(vec3f(0.08, 0.3, 0.45), sky.color * 0.8, 0.35) + glint * 0.6;
  return shade(water, vec3f(0.0, 1.0, 0.0), world, cam.pos, sky, climate.sunDir);
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let p = texel(in.uv);
  let h = loadHeight(heightTex, p);
  let m = textureLoad(moistureTex, p, 0).r;
  let slope = gradientSlope(heightGradient(heightTex, p));
  let cell = textureLoad(stateTex, p, 0);
  let n = normalize(in.normal);

  let feat = textureSampleLevel(featureTex, toneSamp, in.uv, 0.0);
  let sunVis = feat.r;
  let ao = feat.g;

  if (draw.view == 0u) {
    // the surface's own height, so the waterline cuts across cells instead of following their edges
    let surface = in.world.y / HEIGHT_SCALE;
    if (surface <= WATER_LEVEL) {
      return vec4f(gamma(waterColor(in.world)), 1.0);
    }

    let snowDepth = sampleHeight(snowTex, in.uv);
    let albedo = biomeColor(surface, m, slope, in.world, sampleHeight(snowTex, in.uv));

    // basic wet ground
    // add a slowing blur because otherwise it flickers a lot
    let snowCover = smoothstep(0.0005, 0.004, snowDepth);
    let wet = smoothstep(0.35, 0.9, feat.a) * (1.0 - snowCover);
    let ground = albedo * mix(1.0, 0.6, wet);

    if (toon.enabled != 0u) {
      // X-Toon shader: half-Lambert picks the band, distance picks the tone detail
      // tone texture carries season light color, so climate.light is NOT applied on top
      let x = (0.5 * dot(n, climate.sunDir) + 0.5) * sunVis * mix(0.7, 1.0, ao);
      let d = detailDepth(distance(in.world, cam.pos), toon);
      let lit = ground * xtoon(toneTex, toneSamp, x, d, toon);

      return vec4f(gamma(applyFog(lit, in.world, cam.pos, sky)), 1.0);
    }

    let diffuse = max(dot(n, climate.sunDir), 0.0) * SUN_COLOR * sunVis;
    let lit = ground * climate.light * (diffuse + ambientLight(n, sky) * ao);
    return vec4f(gamma(applyFog(lit, in.world, cam.pos, sky)), 1.0);
  }

  var color: vec3f;
  switch draw.view {
    case 1u: {
      let low = mix(vec3f(0.08, 0.15, 0.4), vec3f(0.3, 0.6, 0.25), smoothstep(0.0, 0.5, h));
      color = mix(low, vec3f(1.0), smoothstep(0.5, 1.0, h));
    }
    case 2u: {
      color = mix(vec3f(0.85, 0.72, 0.45), vec3f(0.1, 0.35, 0.9), m);
    }
    case 3u: {
      color = vec3f(slope);
    }
    case 4u: {
      color = select(vec3f(0.12), speciesColor(cell.r), cell.r != 0u);
    }
    case 5u: {
      let health = mix(vec3f(0.7, 0.15, 0.1), vec3f(0.2, 0.85, 0.3), f32(cell.b) / 255.0);
      color = select(vec3f(0.08), health, cell.r != 0u);
    }
    case 6u: {
      // where each species could live, occupied or not
      let best = bestSpecies(h, slope, m, temperature(climate.airTemp, h, n, climate.sunDir));
      color = speciesColor(best.id + 1u) * best.viability;
    }
    case 7u: {
      // blue below freezing, white at zero, red above
      let t = temperature(climate.airTemp, h, n, climate.sunDir);
      let cold = mix(vec3f(0.15, 0.35, 0.9), vec3f(1.0), smoothstep(-15.0, 0.0, t));
      color = mix(cold, vec3f(0.9, 0.25, 0.15), smoothstep(0.0, 20.0, t));
    }
    case 9u: {
      // sun visibility: black in cast shadow
      color = vec3f(sunVis);
    }
    case 10u: {
      // ambient occlusion
      color = vec3f(ao);
    }
    case 11u: {
      // curvature: ridges red, valleys blue
      let k = tanh(feat.b * 0.05);
      color = mix(vec3f(0.5), select(vec3f(0.9, 0.3, 0.2), vec3f(0.2, 0.4, 0.9), k > 0.0), abs(k));
    }
    case 12u: {
      // rain map: cyan where the erosion sim is adding rain, grey where it is not.
      // The clouds turn magenta and the drops yellow in this view (clouds.wgsl, rain.wgsl).
      let share = select(rainShare(in.world.xz, clouds), 1.0, clouds.debug > 1.5);
      color = mix(vec3f(0.45), DEBUG_WET, share);
    }
    default: { // basically case 8
      // young to old, brown while wilting
      let lc = lifecycle(vec2u(p), plantSeed(cell.a), sim.lifespan);
      let left = wiltLeft(cell.a);
      let wilt = select(0.0, 1.0 - (f32(left) - 1.0) / f32(lc.wiltSteps), left > 0u);
      let age = mix(vec3f(0.5, 0.9, 0.4), vec3f(0.95, 0.85, 0.3), f32(cell.g) / lc.life);
      let stage = mix(age, vec3f(0.45, 0.25, 0.1), wilt);
      color = select(vec3f(0.08), stage, cell.r != 0u);
    }
  }

  if (draw.view >= 9u && draw.view <= 11u) {
    return vec4f(gamma(color), 1.0); // feature maps show the raw values
  }

  let light = 0.55 + 0.45 * max(dot(n, climate.sunDir), 0.0);
  return vec4f(gamma(color * light), 1.0);
}
