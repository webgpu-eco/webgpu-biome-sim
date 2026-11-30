// terrain feature maps for stylized shading
// one texel per grid cell:
// r: sun visibility // 1 is fully lit, 0 is cast shadow, blending in between
// g: ambient occlusion (1 is sky)
// b: curvature (laplacian of height, valleys: > 0, ridges < 0)
// a: moisture wetness (blurred over cells and averaged over seconds)
// reads heightfield ONLY and follows erosion + seasonal sun
// frame refreshes band of rows to disperse cost over multiple frames

struct Params {
    rowStart: u32,
    rows: u32,
    wetBlend: f32,
    _pad: f32
}

@group(0) @binding(0) var heightTex: texture_2d<f32>;
@group(0) @binding(1) var featureOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> climate: Climate;
@group(0) @binding(3) var<uniform> params: Params;
@group(0) @binding(4) var moistureTex: texture_2d<f32>;
@group(0) @binding(5) var wetState: texture_storage_2d<r32float, read_write>; // running average

const CELL = WORLD_SIZE / f32(GRID); // world units per texel
const SHADOW_STEPS = 48;
const SHADOW_BIAS = 0.05; // keep flat ground from shadowing itself
const AO_DIRECTIONS = 8;
const AO_STEPS = 12;

// height in world units
fn h(p: vec2i) -> f32 {
    return loadHeight(heightTex, p) * HEIGHT_SCALE;
}

fn inside(q: vec2f) -> bool {
    return all(q >= vec2f(0.0)) && all(q < vec2f(f32(GRID)));
}

// march toward sun over heightfield (steps grow geometrically)
// 48 of them can reach across whole map as a result
fn sunVisibility(p: vec2i) -> f32 {
    let sun = climate.sunDir;
    let horiz = max(length(sun.xz), 1e-4);
    let dirXZ = sun.xz / horiz;
    let rise = sun.y / horiz; // height gained per world unit along the ray
    let start = h(p) + SHADOW_BIAS;

    var vis = 1.0;
    var dist = CELL;

    for (var i = 0; i < SHADOW_STEPS; i++) {
        let q = vec2f(p) + 0.5 + dirXZ * (dist / CELL);
        
        if (!inside(q)) {
            break;
        }
        
        let ground = h(vec2i(q));
        let ray = start + rise * dist;
        let soft = max(climate.shadowSoftness * dist, 1e-3);
        vis = min(vis, clamp((ray - ground) / soft + 0.5, 0.0, 1.0));

        if (vis <= 0.0) {
            break;
        }

        dist = dist * 1.08 + CELL;
    }

    return vis;
}

// ambient occlusion based on horizon (in each direction, steepest rise interrain ahead)
// sine of horizon angle is how much of that "slice" of sky gets blocked
fn ambientOcclusion(p: vec2i) -> f32 {
    let start = h(p);
    var blocked = 0.0;

    for (var k = 0; k < AO_DIRECTIONS; k++) {
        let a = f32(k) * (6.2831853 / f32(AO_DIRECTIONS));
        let d = vec2f(cos(a), sin(a));
        var maxSlope = 0.0;

        for (var s = 1; s <= AO_STEPS; s++) {
            let texels = f32(s * s) * 0.5 + 1.0; // quadratic spacing: dense nearby, reaches ~73 texels
            let q = vec2f(p) + 0.5 + d * texels;

            if (!inside(q)) {
                break;
            }
            
            maxSlope = max(maxSlope, (h(vec2i(q)) - start) / (texels * CELL));
        }

        blocked += maxSlope / sqrt(1.0 + maxSlope * maxSlope);
    }

    return 1.0 - blocked / f32(AO_DIRECTIONS);
}

fn curvature(p: vec2i) -> f32 {
    let lap = h(p + vec2i(1, 0)) +
              h(p - vec2i(1, 0)) +
              h(p + vec2i(0, 1)) +
              h(p - vec2i(0, 1)) -
              4.0 * h(p);
    return lap / (CELL * CELL);
}

// "tent" filter covers a 5x5 area with 9 reads
fn blurredMoisture(p: vec2i) -> f32 {
    var sum = 0.0;
    var weight = 0.0;

    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let w = f32((2 - abs(x)) * (2 - abs(y)));
            let q = clamp(
                p + 2 * vec2i(x, y),
                vec2i(0),
                vec2i(i32(GRID) - 1)
            );
            sum += w * textureLoad(moistureTex, q, 0).r;
            weight += w;
        }
    }

    return sum / weight;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
    let p = vec2i(gid.xy + vec2u(0u, params.rowStart));
    if (gid.y >= params.rows || p.y >= i32(GRID)) {
        return;
    }

    let wet = mix(textureLoad(wetState, p).r, blurredMoisture(p), params.wetBlend);
    textureStore(wetState, p, vec4f(wet, 0.0, 0.0, 0.0));
    textureStore(featureOut, p, vec4f(sunVisibility(p), ambientOcclusion(p), curvature(p), wet));
}