# WebGPU Biome Simulator

A living landscape in the browser: terrain carved by erosion, seasons and weather, and four flower species that grow, compete and die on it.
CIS 5650 final project, Fall 2026. Anna Dai, Lilian Xiao, Ximing Luo.

[Live demo](https://webgpu-eco.github.io/webgpu-biome-sim/) (needs WebGPU, Chrome 113+)

<!-- Final: demo video link -->


<!-- TODO Final: re-record all six GIFs with the same settings so the grid lines up:
     16:9, captured at 960 x 540, GUI and stats hidden, 6 to 8 s, 15 fps, looping, under 3 MB each -->
| Erosion | Weather | Snow |
| --- | --- | --- |
| <img src="media/erosion/erosion_m2_rain_clouds.gif" width="270"> | <img src="media/weather/weather_m3_year.gif" width="270"> | <img src="media/snow/snow_m3_melt.gif" width="270"> |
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

| URL parameter | what it does |
| --- | --- |
| `&terrain=stub` | noise terrain instead of the live erosion sim (ecosystem) |
| `&bench=300&steps=10&warmup=600&csv` | time each erosion pass (erosion) |
| `&tile=N` | cells summed per thread in the population census, default 2 (ecosystem) |
| `?renderbench=250` | time the main render pass for each weather setup, printed to the console (ecosystem) |
| `?probe` | log grid totals of land, sediment and water once a second |

> GPU timings need Chrome's WebGPU developer features flag. Without it timestamps are rounded to about 65 us.

## Pipeline Overview

<img src="media/pipeline/editor_m3_flow.png" width="200" align="right">

The scene is five stages, each feeding the next, with a snow pass between Weather and Erosion:

- Season: a clock gives the time of year
- Weather: the season sets the sky, fog, clouds and rain or snow
- Snow: freezing cells hold the rain as snow and release it when they melt
- Erosion: rain and meltwater carve the terrain and write height and moisture maps
- Ecosystem: each cell picks and ages its plant from height, slope, moisture and temperature
- Flowers: living plants are generated and drawn

The Stages panel (right) draws this graph with a link for each input. A linked input follows its source through a small mapping, for example one cloud cover value per season. Cutting the link hands it back to its own slider.

<br clear="right">

| cloud cover follows the season | that link cut |
| --- | --- |
| <img src="media/pipeline/editor_m3_connected.png" width="300"> | <img src="media/pipeline/editor_m3_link_cut.png" width="300"> |

### Season

A season clock with manual selection, auto cycle and a length per season. Each season sets an air temperature and ground colors, and every cell gets its own temperature from height and sun exposure (Cordonnier et al. 2018).

<img src="media/season/season_m3_temperature.jpg" width="480">

<!-- Lilian: seasonal sun elevations -->

### Weather

Each season has its own sky color and fog, blended smoothly between seasons. Clouds are drifting layers of fBm noise. Rain turns into sleet and then snow toward winter, and only falls under clouds. The erosion sim adds water under the same clouds, scaled up so the map gets the same total unless the sky is nearly clear.

| spring | summer | fall | winter |
| --- | --- | --- | --- |
| <img src="media/weather/weather_m3_spring.jpg" width="200"> | <img src="media/weather/weather_m3_summer.jpg" width="200"> | <img src="media/weather/weather_m3_fall.jpg" width="200"> | <img src="media/weather/weather_m3_winter.jpg" width="200"> |

| rain | sleet | snow |
| --- | --- | --- |
| <img src="media/weather/weather_m3_close_rain.jpg" width="240"> | <img src="media/weather/weather_m3_close_sleet.jpg" width="240"> | <img src="media/weather/weather_m3_close_snow.jpg" width="240"> |

The `Wind` folder sets one direction and strength for the whole scene: flowers bend, clouds drift and rain slants with it.

### Snow

Where it is freezing, rain is stored as snow. It melts in patches when it warms up and the water goes back into the erosion sim, so the ground gets about a third of its usual water in winter and double during the melt.

<img src="media/snow/snow_m3_water_year.png" width="480">

### Erosion

Hydraulic erosion after Mei et al. 2007, with thermal erosion and a water-depth factor from Jako & Toth 2011. Water and sediment move through virtual pipes between cells, the map edges drain to the sea, and soil creep keeps slopes from turning into spikes. `pause erosion` holds the terrain while water keeps flowing.

| Noise stub (`&terrain=stub`) | Eroded, 30k steps |
| --- | --- |
| <img src="media/erosion/erosion_m2_stub.png" width="360"> | <img src="media/erosion/erosion_m2_eroded.png" width="360"> |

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

<!-- TODO Final (Anna): redo. These are M1 passes and defaults, before the transport rewrite, soil creep and snow. Capture erosion timings for the current step. -->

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
- `PlantInstance`: 32 bytes, position, species, rotation, size, open, wilt
- `Wind`: 24-byte uniform with direction, offset, strength and time, bound by the flowers, clouds and rain
- `Sky`: 32-byte uniform with sky color, fog density and fog start, bound by the terrain and plants and passed to `shade()`, `applyFog()` and `ambientLight()`
- `Climate`: 48 bytes, the season's air temperature, ground colors and light tint
- snow: `r32float` texture, stored as the water it holds
- indirect draw args, instance count filled on the GPU

</details>

## Contributions

| | area | work |
| --- | --- | --- |
| Anna Dai | terrain, weather, nodes | erosion sim and integrating it into the ecosystem, conservative sediment transport, open sea edges, clouds, rain and snowfall, seasonal sky and fog, stage editor |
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
|Final, Dec 6 (in progress)| | | |

## References

- G. Cordonnier et al., *Authoring Landscapes by Combining Ecosystem and Terrain Erosion Simulation*, ACM TOG 36(4), 2017
- G. Cordonnier et al., *Interactive Generation of Time-evolving, Snow-Covered Landscapes with Avalanches*, Computer Graphics Forum 37(2), 2018
- X. Mei, P. Decaudin, B.-G. Hu, *Fast Hydraulic Erosion Simulation and Visualization on GPU*, Pacific Graphics 2007
- B. Jako, B. Toth, *Fast Hydraulic and Thermal Erosion on the GPU*, CESCG 2011
- P. Barla, J. Thollot, L. Markosian, *X-Toon: An Extended Toon Shader*, NPAR 2006
- Kuth et al., *Real-Time GPU Tree Generation*, 2025
- G. Gribb, K. Hartmann, [*Fast Extraction of Viewing Frustum Planes from the World-View-Projection Matrix*](https://www.gamedevs.org/uploads/fast-extraction-viewing-frustum-planes-from-world-view-projection-matrix.pdf), 2001
