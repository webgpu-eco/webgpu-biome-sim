# WebGPU Biome Simulator

A living landscape in the browser: terrain carved by erosion, seasons and weather, and four flower species that grow, compete and die on it.
CIS 5650 final project, Fall 2026. Anna Dai, Lilian Xiao, Ximing Luo.

[Live demo](https://webgpu-eco.github.io/webgpu-biome-sim/) (needs WebGPU, Chrome 113+)

<!-- Final: demo video link -->


<!-- TODO Final: re-record the remaining four GIFs with the same settings so the grid lines up (Erosion and Weather are done):
     16:9, captured at 960 x 540, GUI and stats hidden, 6 to 8 s, 15 fps, looping
     Snow (Ximing): snow cover melting in patches in spring
     Ecosystem (Ximing): drought and recovery, or species taking over ground
     Flowers (Lilian): close walk through the meadow in wind, X-Toon on
     Seasons (Ximing): one year from a fixed camera, sky, ground and flowers changing -->
| Erosion | Weather | Snow |
| --- | --- | --- |
| <img src="media/erosion/erosion_final_pond_timelapse.gif" width="270"> | <img src="media/weather/weather_final_clouds.gif" width="270"> | <img src="media/snow/snow_m3_melt.gif" width="270"> |
| **Ecosystem** | **Flowers** | **Seasons** |
| <img src="media/ecosystem/eco_m3_drought.gif" width="270"> | <img src="media/flowers/flowers_m3_xtoon.gif" width="270"> | <img src="media/season/season_m3_year.gif" width="270"> |

Rain and snowmelt carve the terrain, the season sets the sky and weather, an ecosystem simulation decides which flower lives on each cell, and every flower is generated procedurally at draw time. Built with WebGPU, TypeScript and WGSL, with no 3D assets.

## Run

```
npm install
npm run dev
```

Open `http://localhost:5173/`. Needs a browser with WebGPU (Chrome 113+).

| track | what it shows |
| --- | --- |
| `?track=ecosystem` | the full scene (default) |
| `?track=erosion` | the erosion sim on its own, from Milestone 1 |
| `?track=clear` | an empty track that only clears the screen, the starting point for a new track |

<details>
<summary>URL parameters for benchmarks and debugging</summary>

| URL parameter | what it does |
| --- | --- |
| `&terrain=stub` | noise terrain instead of the live erosion sim (ecosystem) |
| `&bench=300&steps=10&warmup=600&csv` | time each erosion pass (erosion) |
| `&tile=N` | cells summed per thread in the population census, default 2 (ecosystem) |
| `?renderbench=250` | time the main render pass for each weather setup, printed to the console (ecosystem) |
| `?probe` | log grid totals of land, sediment and water once a second |

> GPU timings need Chrome's WebGPU developer features flag. Without it timestamps are rounded to about 65 us.

</details>

## Pipeline Overview

<img src="media/pipeline/editor_final_flow.png" width="200" align="right">

The scene is five stages, each feeding the next, with a snow pass between Weather and Erosion:

- Season: a clock gives the time of year
- Weather: the season sets the sky, fog, clouds and rain or snow
- Snow: freezing cells hold the rain as snow and release it when they melt
- Erosion: rain and meltwater carve the terrain and write height and moisture maps
- Ecosystem: each cell picks and ages its plant from height, slope, moisture and temperature
- Flowers: living plants are generated and drawn

The Stages panel (right) draws this graph with a link for each input. A linked input follows its source through a small mapping, for example one cloud cover value per season. Cutting the link returns control to that input's own slider.

<br clear="right">

A numeric input is a mapping: a source in 0..1 with named stops, one target value per stop, and a blend between the two nearest. Inputs are evaluated in order once a frame before the stages update, so cloud cover is current by the time rain rate reads it. The stages store plain values and have no reference to what drives them, so the editor runs on the CPU and adds no GPU work.

Erosion and Ecosystem each have a switch for whether their sim runs, and the Flowers card sets stem height, petal size and petal count for every species at once.

<details>
<summary>Stage inputs, linked and cut</summary>

| input | from | linked | cut |
| --- | --- | --- | --- |
| sky | Season | the season, passed through | season slider |
| cloud cover | Season | 0.4, 0.25, 0.45, 0.53 from spring to winter | cover slider |
| cloud alpha | Season | 0.85, 0.85, 0.8, 0.75 | alpha slider |
| snow | Season | 0, 0, 0, 1 | snow slider |
| rain area | Clouds | rain falls and erodes only under clouds | everywhere |
| rain rate | Weather | 0.0001 clear to 0.0006 overcast, by cloud cover | rain rate slider (the default) |
| terrain | Erosion | the live erosion sim | noise stub |
| plants | Ecosystem | drawn | none |

</details>

| cloud cover follows the season | that link cut |
| --- | --- |
| <img src="media/pipeline/editor_m3_connected.png" width="300"> | <img src="media/pipeline/editor_m3_link_cut.png" width="300"> |

### Season

A season clock with manual selection, auto cycle and a length per season. Each season sets an air temperature and ground colors, and every cell gets its own temperature from height and sun exposure (Cordonnier et al. 2018).

<img src="media/season/season_m3_temperature.jpg" width="480">

<!-- Lilian: seasonal sun elevations -->

### Weather

One value drives the weather: the time of year from the season clock, 0 to 1 (0 spring, 0.25 summer, 0.5 fall, 0.75 winter). The Stages panel maps it to sky, cloud cover, cloud alpha and snow.

#### Sky and fog

`Sky` (`src/sim/sky.ts`) is a 32-byte uniform with the sky color, fog density and fog start, bound by the terrain and plant shaders. Fog is `1 - exp(-max(d - fogStart, 0) * fogDensity)` toward the sky color, and the sky color is also used in the ambient term, the water color and the render pass clear color. Each season has its own set of values, and the CPU blends the two nearest with a smoothstep, so the values stay close to each season's setting and change mostly between seasons.

<details>
<summary>Sky and fog values per season</summary>

| season | sky | fog density | fog start |
| --- | --- | --- | --- |
| spring | light blue | 0.002 | 60 |
| summer | deeper blue | 0.001 | 80 |
| fall | warm haze | 0.003 | 50 |
| winter | pale gray | 0.004 | 40 |

</details>

| spring | summer | fall | winter |
| --- | --- | --- | --- |
| <img src="media/weather/weather_final_spring.jpg" width="200"> | <img src="media/weather/weather_final_summer.jpg" width="200"> | <img src="media/weather/weather_final_fall.jpg" width="200"> | <img src="media/weather/weather_final_winter.jpg" width="200"> |

*Seed 1 with default settings. `season` is set to each season in turn, with sky, cloud cover, cloud alpha and snow linked to it.*

#### Clouds

Clouds are three stacked layers of domain-warped fBm drifting at half the wind speed. Each layer is a quad 2.2 times the map width, so the clouds fade out beyond the map edge rather than at it. Higher layers use a higher density cutoff, so the stack narrows toward the top.

`cloudDensity()` in `common.wgsl` is shared by every pass that needs the clouds: the cloud layers, the rain, the erosion sim and the cloud shadows. They read the same `CloudParams` uniform, so all four are computed from the same density field.

#### Rain and snow

Rain and snow are one instanced draw with no vertex buffer. Each instance is a camera-facing quad whose landing point and phase come from hashing its ID, so no per-particle state is stored or updated.

A single `snow` control from 0 to 1 blends a rain look into a snow look on the CPU. Toward snow:

- the fall speed drops from 25 to 3
- the quad changes from a 1.2 x 0.04 streak to a 0.2 x 0.2 square
- the fragment shader changes from a streak fading from head to tail to a soft round dot
- the wind drift drops to a quarter

Intermediate values give short, thick, slow streaks, which are used as sleet. Flake size varies from 0.6 to 1.4, flakes sway along two sine waves, and each drop falls at 0.8 to 1.2 times the base speed.

| rain | sleet | snow |
| --- | --- | --- |
| <img src="media/weather/weather_final_close_rain.gif" width="240"> | <img src="media/weather/weather_final_close_sleet.gif" width="240"> | <img src="media/weather/weather_final_close_snow.gif" width="240"> |

*Seed 1 in spring. `rain area` is cut to everywhere and `snow` is cut from the season and set to 0, 0.5 and 1. `rain rate` is 0.003, ten times the default, with `evaporation (Ke)` raised to 0.2 so the ground does not flood.*

#### Rain under clouds

Rain only falls under clouds, both on screen and in the erosion sim. Both use `rainShare()`, which is `smoothstep(0, 0.3, cloudDensity)`, so the amount of rain falls off from 1 to 0 across a cloud's edge.

- drawn rain: a drop drifts with the wind on its way down, so the vertex shader samples the cloud upwind of where the drop lands, at `landing - drift * fallTime`. Where the share is 0, the vertex is placed outside the clip volume and the quad is not rasterized
- erosion sim: the rain pass multiplies the rain rate by the share at the cell's own position

Restricting rain to cloud-covered cells would lower the total water added to the map, so the rain rate is divided by the fraction of the map under cloud. This fraction was precomputed at cloud cover 0, 0.1, ... 1, averaged over 60 cloud positions, and is interpolated at runtime. The scale factor is capped at 8, so below a cover of about 0.3 the total rainfall decreases instead of being concentrated on a few cells.

The `rain map` view shows cells receiving rain in the sim in cyan, clouds in magenta and drawn drops in yellow. In this view a cloud's opacity is 0.3 times its density, so thin cloud edges are barely visible even where the ground below them already receives rain. The clouds are also above the ground, so at an oblique camera angle they appear offset from the cyan area below them.

| oblique | from above |
| --- | --- |
| <img src="media/weather/weather_final_rain_map.gif" width="360"> | <img src="media/weather/weather_final_rain_map_top.gif" width="360"> |

*Seed 1, `view` set to `rain map`, `showPlants` off.*

#### Cloud shadows

For each terrain fragment, `cloudShadow()` follows the line toward the sun up to the middle of the cloud stack and samples the cloud there. A shadow is therefore offset from its cloud, farther when the sun is low. The offset is capped at 30 world units, because the low winter sun would otherwise place shadows about 70 units away, beyond the area where the cloud layer fades out.

Under a cloud:

- direct sunlight is reduced by up to 85%, scaled by the cloud alpha, so the thinner winter clouds cast lighter shadows
- sky light is reduced to 70% in the darkest shadow
- the specular highlight on the water is reduced with the direct sunlight

<img src="media/weather/weather_final_cloud_shadow.gif" width="480">

*Seed 1 in summer, `showPlants` off. `cloud cover` is cut from the season and set to 0.45, because the summer value of 0.25 leaves few shadows on the map.*

The `cloud shadow` view shows the fraction of direct sunlight that remains.

| shaded | `cloud shadow` view |
| --- | --- |
| <img src="media/weather/weather_final_shadow_shaded.jpg" width="360"> | <img src="media/weather/weather_final_shadow_view.jpg" width="360"> |

*The same camera a few seconds apart, with `view` switched from `shaded` to `cloud shadow`.*

Flowers are shaded the same way. Direct sunlight on the petals, stems and leaves and the light that passes through the petals are reduced by the same factor, and sky light is dimmed as on the terrain. The compact pass calls `cloudShadow()` once per plant, at its root, and stores the result in the `PlantInstance`, so a flower is as dark as the ground it stands on and the vertex shader does not repeat the lookup for every vertex.

<img src="media/weather/weather_final_cloud_shadow_flowers.gif" width="480">

*Seed 1 in spring, `cloud cover` cut from the season and set to 0.5.*

Turning off `show` in the `Clouds` folder also removes the shadows: the cloud alpha is uploaded as 0 while the clouds are hidden. Rain then falls everywhere, on screen and in the sim, because it only follows the clouds while they are shown.

The `Wind` folder sets one direction and strength for the whole scene: flowers bend, clouds drift and rain slants with it.

### Snow

Where it is freezing, rain is stored as snow. It melts in patches when it warms up and the water goes back into the erosion sim, so the ground gets about a third of its usual water in winter and double during the melt.

<img src="media/snow/snow_m3_water_year.png" width="480">

### Erosion

Hydraulic erosion after Mei et al. 2007, with thermal erosion and a water-depth factor from Jako & Toth 2011. The sim (`src/sim/erosion_sim.ts`, shaders in `src/shaders/erosion/`) writes into height and moisture textures the caller passes in, so any track can drive it. Its starting terrain uses the same shaping as the noise stub, so a seed gives the same map either way.

State is ping-ponged `rgba32float` textures holding bed height, water depth and sediment, plus the outflow to four neighbors and a velocity texture. Each step runs seven compute passes:

1. rain: rain under the clouds, plus snowmelt or minus what is stored as snow
2. flux: outflow to each neighbor through a virtual pipe, driven by the difference in water surface
3. water: moves the water and the sediment it carries, and works out the velocity
4. erode/deposit: moves sediment toward the capacity `Kc * sin(slope) * speed`, faded in over the first `maxDepth` of water
5. transport: evaporation
6. thermal: material on slopes steeper than the talus angle moves downhill, and soil creep moves a small amount down every slope
7. export: writes the height, moisture and water depth maps

The water passes are explicit and become unstable above a time step of `cell size / (2 sqrt(pipe coefficient))`, where the water depth develops a checkerboard pattern. The time step is clamped to 90% of this limit.

Moisture is a height and noise baseline plus a running average of water depth, so the species distribution responds to where water flows. `pause erosion` freezes the terrain while rain, flow and evaporation continue. Erosion acts on a much longer time scale than the ecosystem, so the terrain is usually eroded first and then frozen.

| Noise stub (`&terrain=stub`) | Eroded, 30k steps |
| --- | --- |
| <img src="media/erosion/erosion_m2_stub.png" width="360"> | <img src="media/erosion/erosion_m2_eroded.png" width="360"> |

#### Conservative transport and open edges

The first version moved sediment with semi-Lagrangian advection, which does not conserve mass: `?probe` showed it losing about 95% of the land in 100k steps. Now each pipe carries sediment in proportion to its water flow and the sender's concentration, so the amount a cell sends equals the amount its neighbor receives, and land plus sediment is conserved everywhere except at the map edge.

With closed map edges, sediment could not leave the map and basins gradually filled in. The edges are now open: the water surface outside the map is `max(WATER_LEVEL, own bed height)`, so edge cells at sea level drain into the sea and dry edge cells treat the outside as level ground, with no artificial cliff at the boundary. Over 150k steps the share of cells at or below sea level went from 20% to 0.9% with closed edges, and to 25% with open ones.

#### Standing water

Lakes and ponds on land are drawn from the sim's water depth instead of only the fixed sea plane. Where there is enough water to draw, the terrain vertex is raised to the water surface and the normal is taken from that surface. Water fades in between depths of 0.006 and 0.010 and shallower water is not drawn, so thin runoff on slopes is not shown as water. Plants in cells with fully drawn water are left out of the instance list.

<img src="media/erosion/erosion_final_pond_fill.gif" width="480">

*Seed 1. `cloud cover` is cut from the season and set to 0.6, then 0, then 0.6 again: the pond drains when the rain stops and refills when it returns.*

Two changes reduce visible noise:

- the drawn depth is a running average with a time constant of 4 sim seconds (about 0.7 s at default settings). The depth at the shoreline changes every step, and drawn directly the shoreline flickered
- in deep water the flux is multiplied by `exp(-0.4 dt)` each step, fading in between depths of 0.015 and 0.03. Without damping, waves in lakes did not decay. Shallow flow is not damped, because applying friction everywhere reduced erosion by about 40%

The `water` view shows the depth in four bands.

| shaded | `water` view | with plants |
| --- | --- | --- |
| <img src="media/erosion/erosion_final_pond_shaded.jpg" width="240"> | <img src="media/erosion/erosion_final_pond_water_view.jpg" width="240"> | <img src="media/erosion/erosion_final_pond_flowers.jpg" width="240"> |

*The same pond at about 15,600 erosion steps, with `pause erosion` on and `cloud cover` set to 0.6.*

Terrain shading adds sun visibility, ambient occlusion, curvature and ground wetness maps.

<img src="media/erosion/terrain_m3_occlusion.jpg" width="480">

### Ecosystem

Rules after Cordonnier et al. 2017: each cell scores each species on height, slope and moisture, and plants seed, age and die by how well they fit. Each species has a cold limit, frost survival, thirst and crowding limit, so plants sleep or die back in winter and compete for water and space with their neighbors.

<img src="media/ecosystem/eco_m3_drought.png" width="480">

`showPopulation` shows live plant counts per species, and `walk (WASD)` puts the camera at eye height.

| Population panel | Walking |
| --- | --- |
| <img src="media/ecosystem/eco_m2_census.jpg" width="360"> | <img src="media/ecosystem/eco_m2_walk.jpg" width="360"> |

### Flowers

Each flower is built in the vertex shader from its species parameters, in the spirit of Kuth et al. 2025: the vertex index decides which part (stem, leaf, center, petal) a vertex belongs to and where it sits on it. Flowers grow, open, wilt and brown over their lifecycle, and are culled by frustum and on-screen size.

| Petal shading | X-Toon shading |
| --- | --- |
| <img src="media/flowers/flowers_m2_closeup_2.jpg" width="360"> | <img src="media/flowers/flowers_m3_xtoon_1.jpg" width="360"> |

## Performance

<!-- TODO Final (Ximing): assemble the combined performance results. The numbers below come from two machines (RTX 3090 Ti and RTX 4070 Laptop); rerun on one machine, or label every table with its GPU. -->

### Erosion step

<!-- TODO Final (Anna): redo. These are M1 passes and defaults, before the transport rewrite, soil creep, snow, rain under clouds and lake friction.
     Run ?track=erosion&bench=300&steps=10&warmup=600&csv with the developer features flag on, regenerate the per-pass chart and CSV, and note the GPU.
     The pass timer is only wired into the erosion track, where there are no clouds or snow; to time the step as it runs in the full scene, hook PassTimer up in tracks/ecosystem.ts too. -->

About 0.12 ms per step at 512 x 512 on an RTX 3090 Ti, under 1% of a 60 fps frame.

<img src="media/erosion/erosion_timing_512.svg" width="480">

### Rendering and weather

<!-- TODO Final (Lilian): add rendering with culling on and off. (Ximing): frame time against flower count, with near/far detail levels. -->

Main render pass, RTX 3090 Ti at 2290 x 1118. Clouds are most of the cost.

| setup | ms |
| --- | --- |
| terrain and plants, no weather | 1.44 |
| rain, 20k drops | 1.70 |
| snow, 24k flakes | 1.68 |
| clouds, 3 layers (the default) | 2.03 |

### Population census

<!-- TODO Final (Ximing): replace with the ecosystem pass benchmark: snow, plant step, census and plant list at three plant densities and two grid sizes. M2 number, RTX 4070 Laptop, developer flag off. -->

About 23 us per frame at 512 x 512 with about 11,000 plants (RTX 4070 Laptop).

### Seasons and snow

<!-- TODO Final (Ximing): species counts across season length, rainfall and thirst on/off. -->

Seasons, snow, dormancy and competition together added about 0.4 ms to a 7 ms frame (RTX 4070 Laptop).

## What went wrong

| Pillars: erosion alone, then with thermal erosion | Needles: no soil creep, then with it |
| --- | --- |
| <img src="media/erosion/erosion_m1_no_thermal.png" width="180"> <img src="media/erosion/erosion_m1_with_thermal.png" width="180"> | <img src="media/erosion/erosion_m2_creep_off.jpg" width="180"> <img src="media/erosion/erosion_m2_creep_on.jpg" width="180"> |
| **Silted lakes: closed edges, then open to the sea** | **Flat flower heads: before and after** |
| <img src="media/erosion/erosion_m2_closed_edges.png" width="180"> <img src="media/erosion/erosion_m2_open_edges.png" width="180"> | <img src="media/flowers/flowers_m2_head_before.jpg" width="180"> <img src="media/flowers/flowers_m2_head_after.jpg" width="180"> |

- Pillars: hydraulic erosion on a grid is unstable, and thermal erosion collapses the pillars as they form
- Needles: channels kept deepening while the ground between them never moved, until soil creep was added
- Vanishing land: the first sediment transport lost about 95% of the land in 100k steps
- Silted lakes: with closed map edges every basin filled up
- Checkerboard water: too large a time step, now clamped below the stability limit
- Rain that did not matter: a drought barely touched the plants until soil moisture followed the water
- Flowers in the sea: erosion moved the coast under them
- Flat flower heads: petals ignored the stem's bend
- Flickering wet ground: now blurred and averaged over time

## Data layout

<details>
<summary>Shared GPU resources, defined in <code>src/core/layout.ts</code></summary>

- grid 512 x 512 cells over a 100-unit world
- height and moisture: `r32float` textures, values in [0, 1]
- plant state: `rgba8uint` texture, r = species (0 empty), g = age, b = viability, a = plant seed in the low 4 bits and wilt steps left in the high 4 (0 healthy)
- `PlantInstance`: 32 bytes, position, species, rotation, size, open and wilt packed as two 16-bit values, and the direct sunlight left under the clouds
- `Wind`: 24-byte uniform with direction, offset, strength and time, bound by the flowers, clouds and rain
- `Sky`: 32-byte uniform with sky color, fog density and fog start, bound by the terrain and plants and passed to `shade()`, `applyFog()` and `ambientLight()`
- `Climate`: 48 bytes, the season's air temperature, ground colors and light tint
- snow: `r32float` texture, stored as the water it holds
- water depth: `r32float` texture written by the erosion export pass, averaged over time, read by the terrain and the plant list
- `CloudParams`: 40-byte uniform with offset, cover, scale, alpha, height, size, layer count, spacing and the rain map view flag, bound by every pass that calls `cloudDensity()`
- indirect draw args, instance count filled on the GPU

</details>

## Contributions

| | area | work |
| --- | --- | --- |
| Anna Dai | terrain, weather, nodes | erosion sim and integrating it into the ecosystem, conservative sediment transport, open sea edges, standing water, clouds, rain and snowfall, rain under clouds in the sim, cloud shadows, seasonal sky and fog, stage editor |
| Lilian Xiao | flowers and culling | parametric flowers, lifecycle animation, petal shading, wilting, culling, X-Toon shading, terrain feature maps, wet ground smoothing |
| Ximing Luo | navigation, wind, seasons, snow | ecosystem rules, walking, wind, population census, soil creep and erosion time-step limit, season clock and temperature, snow cover and melt, dormancy and competition |

## Milestones

The project started as three separate tracks, one per person, and was merged into one scene at Milestone 2. The [pitch](milestones/pitch.pdf) has the original plan.

| Erosion (Anna) | Ecosystem (Ximing) | Flowers (Lilian) |
| --- | --- | --- |
| <img src="media/erosion/erosion_m1_after30s.png" width="240"> | <img src="media/ecosystem/eco_m1_species.jpg" width="240"> | <img src="media/flowers/flowers_m1_valley.png" width="240"> |

*The three tracks at Milestone 1, before the merge.*

| | Anna | Lilian | Ximing | Resources |
| --- | --- | --- | --- | --- |
| M1, Nov 11 | hydraulic and thermal erosion | one parametric flower | four species that spread and die | [write-up](milestones/M1.md), [slides](milestones/M1_slides.pdf) |
| M2, Nov 18 | live erosion under the plants, clouds, rain | lifecycle animation, petal shading, culling | walking, wind, population census | [write-up](milestones/M2.md), [slides](milestones/M2_slides.pdf) |
| M3, Nov 30 | season sky and fog, rain and snow under clouds, stage editor | X-Toon shading, terrain feature maps | season clock, snow and melt, dormancy and competition | [write-up](milestones/M3.md), [slides](milestones/M3_slides.pdf) |
| Final, Dec 6 | rain under clouds in the sim, standing water, cloud shadows | | | |

## References

- G. Cordonnier et al., *Authoring Landscapes by Combining Ecosystem and Terrain Erosion Simulation*, ACM TOG 36(4), 2017
- G. Cordonnier et al., *Interactive Generation of Time-evolving, Snow-Covered Landscapes with Avalanches*, Computer Graphics Forum 37(2), 2018
- X. Mei, P. Decaudin, B.-G. Hu, *Fast Hydraulic Erosion Simulation and Visualization on GPU*, Pacific Graphics 2007
- B. Jako, B. Toth, *Fast Hydraulic and Thermal Erosion on the GPU*, CESCG 2011
- P. Barla, J. Thollot, L. Markosian, *X-Toon: An Extended Toon Shader*, NPAR 2006
- Kuth et al., *Real-Time GPU Tree Generation*, 2025
- G. Gribb, K. Hartmann, [*Fast Extraction of Viewing Frustum Planes from the World-View-Projection Matrix*](https://www.gamedevs.org/uploads/fast-extraction-viewing-frustum-planes-from-world-view-projection-matrix.pdf), 2001
