<h1 align="center">WebGPU Biome Simulator</h1>

<p align="center">
  A terrain that erodes under rain and snowmelt as the seasons turn,<br>
  with four flower species living and competing on it, in a browser tab.<br>
  Built with WebGPU, TypeScript and WGSL, with no 3D assets.
</p>

<p align="center">
  <img src="media/season/season_final_meadow.gif" width="840"><br>
  <i>A year in one meadow, in 12 seconds. The terrain, the weather and the flowers are all simulated and drawn on the GPU.</i>
</p>

<p align="center">
  <a href="https://webgpu-eco.github.io/webgpu-biome-sim/"><b>[Live demo]</b></a><br>
  CIS 5650 final project, Fall 2026<br>
  Anna Dai (<a href="https://www.linkedin.com/in/nanru-dai-8b33a9261/">LinkedIn</a>, <a href="https://annanrudai.com/">Portfolio</a>) ·
  Lilian Xiao (<a href="https://www.linkedin.com/in/lilian-xiao/">LinkedIn</a>, <a href="https://lilianxiao.carrd.co/">Portfolio</a>) ·
  Ximing Luo (<a href="https://www.linkedin.com/in/ximingluo/">LinkedIn</a>, <a href="https://ximingluo.com">Portfolio</a>)
</p>

<p align="center">
  <a href="#run">Run</a> ·
  <a href="#pipeline-overview">Pipeline</a> ·
  <a href="#performance">Performance</a> ·
  <a href="#debugging">Debugging</a> ·
  <a href="#contributions">Contributions</a>
</p>

<p align="center">
  <a href="#season">Season</a> ·
  <a href="#weather">Weather</a> ·
  <a href="#snow">Snow</a> ·
  <a href="#erosion">Erosion</a> ·
  <a href="#ecosystem">Ecosystem</a> ·
  <a href="#flowers">Flowers</a>
</p>

| Season | Weather | Snow |
| --- | --- | --- |
| <img src="media/season/season_final_year.gif" width="220"> | <img src="media/weather/weather_final_clouds.gif" width="220"> | <img src="media/snow/snow_final_melt.gif" width="220"> |
| *One year, from above.* | *Clouds drifting on the wind.* | *Snow melting into spring.* |
| **Erosion** | **Ecosystem** | **Flowers** |
| <img src="media/erosion/erosion_final_pond_timelapse.gif" width="220"> | <img src="media/ecosystem/eco_final_drought.gif" width="220"> | <img src="media/flowers/flowers_final_meadow_walk.gif" width="220"> |
| *Rain carving the valleys.* | *Flowers through a drought.* | *A walk through the meadow.* |

## Run

```
npm install
npm run dev
```

Open `http://localhost:5173/`. Needs a browser with WebGPU (Chrome 113+).

| track | what it shows |
| --- | --- |
| `?track=ecosystem` | the full scene (default): Stages panel on the left, all controls on the right |
| `?track=erosion` | the erosion sim on its own, from Milestone 1 |
| `?track=clear` | an empty track that only clears the screen, the starting point for a new track |

<details>
<summary>URL parameters for benchmarks and debugging</summary>

| URL parameter | what it does |
| --- | --- |
| `&terrain=stub` | noise terrain instead of the live erosion sim (ecosystem) |
| `&grid=1024` | a 1024 x 1024 grid over the same land, also in the `grid` menu |
| `&bench=300&steps=10&warmup=600&csv` | time each erosion pass (ecosystem, erosion) |
| `&bench=300&spawn=1&terrain=stub&csv` | time the snow, plant step, census and plant list passes, with `spawn` setting how densely the map is planted (ecosystem) |
| `?renderbench=100&setups=flowers` | time the main render pass against the number of flowers, with one detail level and with two (ecosystem) |
| `?renderbench=100&setups=culling` | the same pass with the plant list pass culling switched off and on (ecosystem) |
| `&camera=low` | start at walking height at the edge of a meadow on the stub terrain, for the flower and culling benches (ecosystem) |
| `&tile=N` | cells summed per thread in the population census, default 2 (ecosystem) |
| `?renderbench=250` | time the main render pass for each weather setup, printed to the console (ecosystem) |
| `?probe` | log grid totals of land, sediment and water once a second |

> GPU timings need Chrome's WebGPU developer features flag. Without it timestamps are rounded to about 65 us.

</details>

## Pipeline Overview

<img src="media/pipeline/editor_final_flow.png" width="200" align="right">

The scene runs in stages, each feeding the next:

- Season: a clock gives the time of year
- Weather: the season sets the sky, fog, clouds and rain or snow
- Snow: freezing cells hold the rain as snow and release it when they melt
- Erosion: rain and meltwater carve the terrain and write height and moisture maps
- Ecosystem: each cell picks and ages its plant from height, slope, moisture and temperature
- Flowers: living plants are generated and drawn

The erosion step also reads the plant map, so ground with flowers on it is carved more slowly than bare ground.

The Stages panel (pictured right) draws this graph with a link for each input. A linked input follows its source through a small mapping, for example one cloud cover value per season. Cutting the link returns control to that input's own slider.

<br clear="right">

A numeric input is a mapping: a source in 0..1 with named stops, one target value per stop, and a blend between the two nearest. Inputs are evaluated in order once a frame before the stages update, so cloud cover is current by the time rain rate reads it. The stages store plain values and have no reference to what drives them, so the editor runs on the CPU and adds no GPU work.

Erosion and Ecosystem each have a switch for whether their sim runs, and the Flowers card sets flower size, stem height, petal size and petal count for every species at once.

<details>
<summary>Stage inputs, linked and cut</summary>

| input | from | linked | cut |
| --- | --- | --- | --- |
| sky | Season | the season, passed through | season slider |
| cloud cover | Season | 0.4, 0.25, 0.45, 0.53 from spring to winter | cover slider |
| cloud alpha | Season | 0.85, 0.85, 0.8, 0.75 | alpha slider |
| snow | Season | 0, 0, 0, 1 | snow slider |
| rain area | Clouds | rain falls, erodes and settles as snow only under clouds | everywhere |
| rain rate | Weather | 0.0001 clear to 0.0006 overcast, by cloud cover | rain rate slider (the default) |
| terrain | Erosion | the live erosion sim | noise stub |
| plants | Ecosystem | drawn | none |

</details>

| cloud cover follows the season | that link cut |
| --- | --- |
| <img src="media/pipeline/editor_m3_connected.png" height="260"> | <img src="media/pipeline/editor_m3_link_cut.png" height="260"> |

### Season

In the Season card a season can be picked by hand, or auto cycle steps through all four with a length in seconds for each. A season is an air temperature at sea level (14, 20, 10 and -6 degrees from spring to winter), grass colors and a tint for the sunlight, and the clock blends from each season into the next.

<img src="media/season/season_m3_year.gif" width="720">

Every cell then gets its own temperature, after Cordonnier et al. 2018. It falls by 20 degrees from sea level to the highest point, and sun on a slope moves it by up to 10 more. Snow, dormancy and seeding all read this temperature, so a slope that faces away from the sun keeps its snow longer and gets its flowers back later.

<img src="media/season/season_m3_temperature.jpg" width="480">

*Summer and winter, each with its `temperature` view underneath.*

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
| <img src="media/weather/weather_final_spring.jpg" width="170"> | <img src="media/weather/weather_final_summer.jpg" width="170"> | <img src="media/weather/weather_final_fall.jpg" width="170"> | <img src="media/weather/weather_final_winter.jpg" width="170"> |

*Seed 1 with default settings. `season` is set to each season in turn, with sky, cloud cover, cloud alpha and snow linked to it.*

#### Clouds

Clouds are three stacked layers of domain-warped fBm drifting at half the wind speed. Each layer is a quad 2.2 times the map width, so the clouds fade out beyond the map edge rather than at it. Higher layers use a higher density cutoff, so the stack narrows toward the top.

`cloudDensity()` in `common.wgsl` is shared by every pass that needs the clouds: the cloud layers, the rain, the erosion sim, the snow pass and the cloud shadows. They read the same `CloudParams` uniform, so all five are computed from the same density field.

#### Rain and snow

Rain and snow are one instanced draw with no vertex buffer. Each instance is a camera-facing quad whose landing point and phase come from hashing its ID, so no per-particle state is stored or updated.

A single `snow` control from 0 to 1 blends the rain parameters into the snow parameters on the CPU. Toward snow:

- the fall speed drops from 25 to 3
- the quad changes from a 1.2 x 0.04 streak to a 0.2 x 0.2 square
- the fragment shader changes from a streak fading from head to tail to a soft round dot
- the wind drift drops to a quarter

Intermediate values give short, thick, slow streaks, which are used as sleet. Flake size varies from 0.6 to 1.4, flakes sway along two sine waves, and each drop falls at 0.8 to 1.2 times the base speed.

| rain | sleet | snow |
| --- | --- | --- |
| <img src="media/weather/weather_final_close_rain.gif" width="230"> | <img src="media/weather/weather_final_close_sleet.gif" width="230"> | <img src="media/weather/weather_final_close_snow.gif" width="230"> |

*Seed 1 in spring. `rain area` is cut to everywhere and `snow` is cut from the season and set to 0, 0.5 and 1. `rain rate` is 0.003, ten times the default, with `evaporation (Ke)` raised to 0.2 so the ground does not flood.*

#### Rain under clouds

Rain only falls under clouds, both on screen and in the erosion sim. Both use `rainShare()`, which is `smoothstep(0, 0.3, cloudDensity)`, so the amount of rain falls off from 1 to 0 across a cloud's edge.

- drawn rain: a drop drifts with the wind on its way down, so the vertex shader samples the cloud upwind of where the drop lands, at `landing - drift * fallTime`. Where the share is 0, the vertex is placed outside the clip volume and the quad is not rasterized
- erosion sim and snow: the rain pass and the snow pass both multiply the rain rate by the share at the cell's own position (`rainFactor()`), so snow also only builds up under clouds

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

Flowers are shaded the same way. Direct sunlight on the petals, stems and leaves and the light that passes through the petals are reduced by the same factor, and sky light is dimmed as on the terrain. The plant list pass (`compact.wgsl`) calls `cloudShadow()` once per plant, at its root, and stores the result in the `PlantInstance`, so a flower is as dark as the ground it stands on and the vertex shader does not repeat the lookup for every vertex.

<img src="media/weather/weather_final_cloud_shadow_flowers.gif" width="480">

*Seed 1 in spring, `cloud cover` cut from the season and set to 0.5.*

Turning off `show` in the `Clouds` folder also removes the shadows: the cloud alpha is uploaded as 0 while the clouds are hidden. Rain then falls everywhere, on screen and in the sim, because it only follows the clouds while they are shown.

### Snow

Snow on the ground is a compute pass of its own (`src/shaders/snow.wgsl`), separate from the flakes drawn in the air. Where a cell is below freezing, the rain that would have landed on it goes into a snow texture and is kept out of the water sim. When the cell warms up the snow melts and its water is added back as extra rain. Noise makes some spots melt faster than others, so the cover breaks up into patches, and snow does not stick to cliffs or settle on the sea.

| snow melting in spring | water reaching the ground over a year |
| --- | --- |
| <img src="media/snow/snow_m3_melt.gif" height="210"> | <img src="media/snow/snow_m3_water_year.png" height="210"> |

The texture stores how much water the snow holds, so what melts in spring is what was stored over the winter. The ground gets about a third of its summer water in winter and about double during the melt, and erosion slows down and then speeds up with it.

The snow pass uses the same cloud map as the rain in the water sim, read straight overhead in both, so snow only builds up where it is actually snowing. Before this it stored the full rain rate on every frozen cell, and under a clear sky that took water out of the sim that had never fallen there. The table is one winter minute on the stub terrain with `only under clouds` on.

| cloud cover | map under snow, before | map under snow, now |
| --- | --- | --- |
| 0 | 76% | 0% |
| 0.25 | 76% | 32% |
| 0.53, the winter default | 76% | 72% |
| 1 | 76% | 76% |

<img src="media/snow/snow_final_under_cloud.jpg" width="720">

*The same winter at a cloud cover of 0.25.*

The cloud lookup is two six-octave fBm evaluations per cell, and run on every cell it took the pass from 23 to 91 us, so it is skipped where the ground is too warm or too steep to hold snow and where the snow is already at its full depth. That leaves the pass at 29 us in summer and 77 us in winter. These three numbers were measured at 512 x 512 on an RTX 4070 Laptop, before all the timings moved to one machine, so they do not compare directly with the Performance section.

### Erosion

Hydraulic erosion after Mei et al. 2007, with thermal erosion and a water-depth factor from Jako and Toth 2011. The sim (`src/sim/erosion_sim.ts`, shaders in `src/shaders/erosion/`) writes into height and moisture textures the caller passes in, so any track can drive it. Its starting terrain uses the same shaping as the noise stub, so a seed gives the same map either way.

State is ping-ponged `rgba32float` textures holding bed height, water depth and sediment, plus the outflow to four neighbors and a velocity texture. Each step runs seven compute passes:

1. rain: rain under the clouds, plus snowmelt or minus what is stored as snow
2. flux: outflow to each neighbor through a virtual pipe, driven by the difference in water surface
3. water: moves the water and the sediment it carries, and computes the velocity
4. erode/deposit: moves sediment toward the capacity `Kc * sin(slope) * speed`, faded in over the first `maxDepth` of water. Pickup is slower where plant roots hold the soil (see Roots and soil, under Ecosystem)
5. transport: evaporation
6. thermal: material on slopes steeper than the talus angle moves downhill, and soil creep moves a small amount down every slope
7. export: writes the height, moisture and water depth maps

The water passes are explicit and become unstable above a time step of `cell size / (2 sqrt(pipe coefficient))`, where the water depth develops a checkerboard pattern. The time step is clamped to 90% of this limit.

Moisture is a height and noise baseline plus a running average of water depth, so the species distribution responds to where water flows. `pause erosion` freezes the terrain while rain, flow and evaporation continue. Erosion acts on a much longer time scale than the ecosystem, so the terrain is usually eroded first and then frozen.

| noise stub (`&terrain=stub`) | eroded, 30,000 steps |
| --- | --- |
| <img src="media/erosion/erosion_m2_stub.png" width="360"> | <img src="media/erosion/erosion_m2_eroded.png" width="360"> |

#### Conservative transport and open edges

The first version moved sediment with semi-Lagrangian advection, which does not conserve mass: `?probe` showed it losing about 95% of the land in 100,000 steps. Now each pipe carries sediment in proportion to its water flow and the sender's concentration, so the amount a cell sends equals the amount its neighbor receives, and land plus sediment is conserved everywhere except at the map edge.

With closed map edges, sediment could not leave the map and basins gradually filled in. The edges are now open: the water surface outside the map is `max(WATER_LEVEL, own bed height)`, so edge cells at sea level drain into the sea and dry edge cells treat the outside as level ground, with no artificial cliff at the boundary. Over 150,000 steps the share of cells at or below sea level went from 20% to 0.9% with closed edges, and to 25% with open ones.

#### Standing water

Lakes and ponds on land are drawn from the sim's water depth instead of only the fixed sea plane. Where there is enough water to draw, the terrain vertex is raised to the water surface and the normal is taken from that surface. Water fades in between depths of 0.006 and 0.010 and shallower water is not drawn, so thin runoff on slopes is not shown as water. Plants in cells with fully drawn water are left out of the instance list.

<img src="media/erosion/erosion_final_pond_fill.gif" width="480">

*Seed 1. `cloud cover` is cut from the season and set to 0.6, then 0, then 0.6 again: the pond drains when the rain stops and refills when it returns.*

Two changes reduce visible noise:

- the drawn depth is a running average with a time constant of 4 sim seconds (about 0.7 s at default settings). The depth at the shoreline changes every step, and drawn directly the shoreline flickered
- in deep water the flux is multiplied by `exp(-0.4 dt)` each step, fading in between depths of 0.015 and 0.03. Without damping, waves in lakes did not decay. Shallow flow is not damped, because applying friction everywhere reduced erosion by about 40%

Both reduce the noise without removing it: some flicker at the shoreline and some movement in lakes remain.

The `water` view shows the depth in four bands.

| shaded | `water` view | with plants |
| --- | --- | --- |
| <img src="media/erosion/erosion_final_pond_shaded.jpg" width="230"> | <img src="media/erosion/erosion_final_pond_water_view.jpg" width="230"> | <img src="media/erosion/erosion_final_pond_flowers.jpg" width="230"> |

*The same pond at about 15,600 erosion steps, with `pause erosion` on and `cloud cover` set to 0.6.*

#### Terrain shading

Terrain shading adds sun visibility, ambient occlusion, curvature and ground wetness maps.  The stylized shading is referenced from X-Toon (2006), which extends "traditional" toon shading from a 1D tonemap to a 2D texture, where the second dimension stores tone detailing.  The "banding" effect is clearer when closer, and at longer distances, falls off into a distance haze.  One texture layer exists per season, with user-editable tone palettes.  When stylized, cast shadows and occluded valleys will fall off into darker bands; without stylization, shadows contribute to diffuse and occlusion contributes to ambient lighting.

<img width="380" height="283" alt="seasoncycle-ezgif com-video-to-gif-converter" src="https://github.com/user-attachments/assets/b1b1eb84-35f1-4dad-b3d0-bcd74613af5f" />

The sun has seasonally-dependent elevations, with smooth blending during seasonal cycling.  Sun visibility contributes to heightfield-based shadows.  Additional quality of shading terrain features are done in a compute pass:

- Sun visibility
- Ambient occlusion
- Curvature mapping
- Ground wetness display

Each frame, a thread per cell computes ray-marched cast shadows.  Ambient occlusion (shown below) is calculated based on angle relative to the horizon; the steepest rise is found amongst 8 directions, and the sine of that angle dictates the portion of sky that becomes blocked.  Curvature mapping is beneficial for ridges and valley cavity shading.

<img src="media/erosion/terrain_m3_occlusion.jpg" width="480">

Paired with stylized shading, terrain acquires darker "banding" that can more realistically follow terrain features.  "Ground wetness" displays a slightly darkened terrain where water has receded, using the moisture map.  The moisture already includes the erosion simulation's average of water depth, so river channels and floodplains created by erosion become "wet" areas.  To mitigate flickering from rapidly changing moisture information, spatial blurring is used in a separate feature pass, using a filter that removes per-cell noise and softens edges.  For time-based smoothing, a running average with a time constant is used to improve blending, independent from framerate.  Therefore, wet ground areas only change when the water level experience a drastic change, such as when rain and erosion are intense.

<img width="659" height="350" alt="image" src="https://github.com/user-attachments/assets/09f38483-90d1-404e-8180-88950db1c97d" />

### Ecosystem

The ecosystem decides which of the four species, if any, grows on each cell of the 512 x 512 grid (or 1024 x 1024), with rules that start from Cordonnier et al. 2017. With `play` on it updates 10 times a second, so patches of flowers spread and die back as the ground and the weather change.

| moisture | where each species can grow | the plants |
| --- | --- | --- |
| <img src="media/ecosystem/eco_m2_step_moisture.jpg" width="230"> | <img src="media/ecosystem/eco_m2_step_habitat.jpg" width="230"> | <img src="media/ecosystem/eco_m2_step_flowers.jpg" width="230"> |

Each species has a height range, a moisture range and a steepest slope. A cell's viability for a species is 1 inside all three and fades to 0 outside, and the weakest of the three decides. The last four columns are for winter and competition, further down.

| species | height | moisture | steepest slope | cold limit | frost survival | thirst | crowd |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 pink | 0.06 to 0.40 | 0.5 to 1 | 39 degrees | 4 | 0 | 0.05 | 3 |
| 2 yellow | 0.05 to 0.40 | 0 to 0.45 | 45 degrees | 3 | 0.8 | 0.02 | 2 |
| 3 purple | 0.35 to 0.70 | 0.3 to 1 | 56 degrees | 0 | 0.9 | 0.04 | 3 |
| 4 white | 0.60 to 0.90 | 0 to 0.7 | 67 degrees | -4 | 0.98 | 0.01 | 3 |

On each step a plant gets older and can die of old age, of stress (more likely the lower its viability) or of crowding. A dying plant wilts for a few steps before its cell frees up. An empty cell looks at one random cell out of the 24 around it, and if a plant is there and there is still room, its seed can land. Now and then a species also sprouts on good ground with no parent nearby.

The paper keeps many plants per cell and assumes seeds are everywhere. Here it is one plant per cell and seeds come from neighbors, which is what makes the patches spread.

Seeds are carried downwind, because the 5 x 5 square an empty cell looks in is shifted upwind by a random distance of up to 4 cells for each unit of wind strength. A patch then grows downwind much faster than it grows back into the wind, and in calm air the square is centered and the result matches the old rule bit for bit. It also means the upwind edge of a patch is slow to fill in again, and at the default wind the map ends up with about 6% fewer plants than the same run with the drift switched off.

<img src="media/ecosystem/eco_final_seed_drift.gif" width="720">

*One planted strip left alone for 12 steps in calm air, at the default wind and at full wind, with one species made viable everywhere so that only seeding shapes the patch. The table below measures the same test as the distance from the strip within which at least half the cells are planted.*

| wind strength | reach downwind | reach upwind |
| --- | --- | --- |
| 0 | 7 cells | 7 cells |
| 0.5 | 13 cells | 4 cells |
| 1, the default | 20 cells | 2 cells |
| 2 | 36 cells | 1 cell |

#### On the GPU

A plant is 4 bytes, one `rgba8uint` texel holding species, age, viability, and a byte shared by a random seed and the wilt countdown. Three compute passes run over the grid, starting with the step pass (`ecosystem.wgsl`), which runs only when a step is due and has one thread per cell read the current plant texture and write the next one. The census pass (`census.wgsl`) counts plants and habitat for the population panel. The plant list pass (`compact.wgsl`) runs every frame and sorts the plants that pass culling into two lists by their size on screen, where a plant whose bounding radius is under `farPixels` (32 by default) counts as far. Both lists share one instance buffer, with the near list filling it from the front and the far list from the back, and a plant claims its slot with an `atomicAdd` on its list's counter.

Each counter is the instance count of an indirect draw, so all the flowers go out in two `drawIndirect` calls and the CPU side of a frame is the same however many plants are alive. The far draw is the same flower shader compiled with fewer quads in each part, 252 vertices a flower against 1,092, and it keeps every petal and leaf so the outline does not change at the switch. `tintFar` colors the far list.

<img src="media/ecosystem/eco_final_detail_levels.jpg" width="720">

*Right: `tintFar` on, with the far list in magenta.*

The `grid` menu reloads the scene on a 1024 x 1024 grid over the same 100 units of land, which is four times the cells and about four times the flowers. Erosion's slope limit and soil creep are set per cell, and so is the distance seeds drift, so all of them are rescaled for the finer grid. After the same simulated time the two grids agree on the shape of the land, with 19.6% of it steeper than 60 degrees at 512 and 19.4% at 1024.

<img src="media/ecosystem/eco_final_grid.jpg" width="720">

#### Winter

A plant goes dormant below its cold limit, so it wilts away and then grows back in the same spot when its cell warms up. A dormant plant has a 4% x (1 - frost survival) chance of dying each step, so the tough species mostly come back where they were. Pink has no frost survival, so it is killed off every winter and returns from seed. Seeds only sprout on ground that is warm and free of snow.

<img src="media/ecosystem/eco_m3_dormancy.gif" width="480">

All 4 bytes of a plant were taken before winter was added, so a pass that needs to know whether a plant is dormant compares its cell's temperature with the cold limit. One side effect is that a tough flower comes back as soon as its cell is warm enough, even with snow still on it, because snow only stops new seeds.

#### Water and room

Thirst is how much soil moisture a plant takes from each of the 8 cells around it, where 0 is dry and 1 is soaked. Eight pink neighbors take 0.4 between them, which can leave wet ground too dry for another pink flower. Crowd is how many of the 8 cells can be taken before a plant counts as crowded. A crowded plant has a one in four chance of dying each step, and seeds only land where there is room. Dormant plants are skipped in both, so they take no water and no room.

At first a drought barely touched the plants, because soil moisture was almost all a fixed map, and now about 18% of it comes from the water sim. With the rain off for 20 seconds about a third of the pink flowers die and yellow moves onto the dry ground. When the rain returns pink is back to 87% of its number within a minute and stays there, because the rain now follows the clouds and comes back to different ground than it left (with the wind at 0 the clouds stay put, and pink returns to 99%).

| pink flowers through 20 s without rain | the same drought in the app |
| --- | --- |
| <img src="media/ecosystem/eco_m3_drought.png" width="360"> | <img src="media/ecosystem/eco_m3_drought_panel.gif" width="360"> |

*Recorded before rain followed the clouds, when pink still came all the way back.*

#### Roots and soil

The erosion step reads the plant texture, and this is the one place where the plants change the land. In the pass that trades soil between the ground and the water, each cell adds up the plants on it and on the 8 cells around it. A healthy plant counts as up to 1 and so does a dormant one, since its roots are still alive, and a wilting plant counts in full until its last three steps. A total of 3 is full cover, and full cover takes `root hold` (0.7 by default) off the rate at which running water picks soil up, with the rest of the erosion step left as it was. Plants are sparse, about one land cell in ten, and a hold applied only under each plant would protect single cells, so the count is spread over 9 cells and a flower standing by itself holds very little.

<img src="media/ecosystem/eco_final_soil_hold.png" width="720">

For the table the same terrain with the same plants frozen in place was eroded twice for 30,000 steps, and the numbers are the mean depth of ground lost in world units. With `root hold` at 0 the terrain comes out identical to the build without this feature.

| ground | cells | lost with root hold 0 | lost with root hold 0.7 |
| --- | --- | --- | --- |
| no plant within one cell | 121,809 | 0.112 | 0.108 |
| partly covered | 52,537 | 0.157 | 0.128 |
| fully covered | 16,684 | 0.174 | 0.098 |

Covered ground also came out smoother, with peaks and pits a single cell wide down from 16.5 to 8.2 per 1,000 cells. At the default 2 erosion steps a frame the difference takes minutes to build up, and with `play` on the plants come and go, so the protection moves around with the meadows.

#### Population panel

`showPopulation` lists, for each species, the living plants, how many are dormant, their mean viability, the share of the map the species could live on, and births and deaths by cause, with a chart of the counts over time. The census pass adds all of it up on the GPU and 160 bytes come back to the CPU. The line at the bottom of the panel checks that births minus deaths equals the number of living plants. During a `?bench` run it is off, because the plant step is dispatched every frame for timing but only kept when a step is due, and the discarded dispatches still count their births and deaths.

<img src="media/ecosystem/eco_m2_census.jpg" width="480">

#### Walking and wind

`walk (WASD)` puts the camera at eye height, and since the terrain only exists in a GPU texture, the one height texel under the camera is read back and the camera eases toward it. The `Wind` folder sets one direction and strength for the whole scene. Flowers lean in gusts that travel across the meadow with the wind, and the same wind moves the clouds, slants the rain and carries the seeds.

<img src="media/ecosystem/eco_m2_walk.jpg" width="480">

### Flowers

Each flower is built in the vertex shader from its species parameters, in the spirit of Kuth et al. 2025: the vertex index decides which part (stem, leaf, center, petal) a vertex belongs to and where it sits on it. Each flower reads its vertex instance to look up its species for correctly specified parameters.  The indices are separated into "quad" patches, defined by uvs (part length from base to tip and part breadth).  Specific flower parameters are user editable in the GUI: specific part toggling, petal and leaf counts, curving/bending, width/thickness, and more. Flowers grow, open, wilt and brown over their lifecycle, and are culled by frustum and on-screen size.

There are two key culling features: flower culling and per-part culling.  Bounding spheres are computed per-species on the CPU, scaled per plant by size.  A part (such as petals and leaves) is dropped if its on-screen size falls below a part-specific threshold.  The larger culling feature comes from a view-frustum test using Gribb-Hartmann plane extraction, which is relatively cheap, since it avoids inverse matrices and corner calculations.  If a bounding sphere is fully behind any one plane, the entire flower is culled before obtaining an instance slot.

| petal shading | X-Toon shading |
| --- | --- |
| <img src="media/flowers/flowers_m2_closeup_2.jpg" height="250"> | <img src="media/flowers/flowers_m3_xtoon_1.jpg" height="250"> |

Each flower species has a scaling parameter to control the size of an individual flower.  During the compact pass, the plant's size is ultimately multiplied by this value.  The culling sphere also scales with the flower, ensuring that larger flowers will not be clipped early, and smaller flowers will be "dropped" once they are too small.  The flower drawing shader, flower-part culling, and physical deformations (wind sway) are unaffected.

| Scale (0.5) | Scale (1.0) |
| --- | --- |
| <img height="300" alt="image" src="https://github.com/user-attachments/assets/86503365-c870-4f53-915a-a0db5ff54947" /> | <img height="300" alt="image" src="https://github.com/user-attachments/assets/d3c20aaa-1c7e-4078-8c68-4f08d69342ba" /> |

In the simulation, only one plant is permitted per grid cell, so a very small scale might lead to a sparser look.  In compact, each occupied cell is treated as a "patch" of the current species, and draws roughly `1 / (scale^2)` (one over the scale squared of flowers there).  For instance, at half size, a cell will show up to four flowers.  At a doubled size, only around one out of four cells will show a flower.  This helps to balance plant ground coverage.  Flowers belonging in a patch will share the cell's lifecycle information (sprouting, blooming, wilting).

## Performance

The timings below are on an RTX 3090 Ti in Chrome, with WebGPU developer features on so that timestamps are not rounded to 65 us.

### Erosion step

One sim step takes 0.128 ms at 512 x 512, timed in the full scene with clouds, snow and the ecosystem running. At the default 2 steps per frame plus one export, erosion costs about 0.28 ms per frame, 1.7% of a 60 fps frame.

| pass | median (us) | p90 (us) | M1 median (us) |
| --- | --- | --- | --- |
| rain | 24.6 | 25.6 | 18.4 |
| flux | 21.5 | 22.5 | 21.5 |
| water | 24.6 | 25.6 | 24.6 |
| erode/deposit | 22.5 | 23.6 | 19.5 |
| transport | 16.4 | 17.4 | 19.5 |
| thermal | 17.4 | 18.4 | 17.4 |
| one step (six passes above) | 128.0 | | 119.8 |
| export, once per frame | 19.5 | 20.5 | 14.3 |

The M1 run used the same GPU. Since M1 the step has gained about 8 us, with conservative transport, soil creep, lake friction, rain under clouds, snow and root hold added in that time. Rain is 6 us slower and export 5 us slower, likely because rain now reads the clouds and the snow and export also writes the water depth map. Erode/deposit is 3 us slower, likely from reading the plant map in the 3 x 3 cells around each cell for root hold. Transport is 3 us faster.

In 7 of the 300 samples one pass took 0.26 to 1.7 ms, export six times and thermal once. An earlier run of the same bench had 58 such samples spread over every pass, so it does not appear to come from any one shader. The likely cause is that the timestamps include time the GPU spent on other work. For this reason the table reports the median and p90.

<img src="media/erosion/erosion_timing_full_512.svg" width="480">

*`?bench=300&steps=10&warmup=600&csv` on the default track, median of 300 samples. 10 steps per frame keep the GPU clock steady. Bar is the median, whisker is p90. Raw data in [erosion_timing_full_512.csv](media/erosion/erosion_timing_full_512.csv).*

### Rendering and weather

Main render pass at 2048 x 983, 10th percentile of 250 frames in 5 rounds per setup, with about 10,400 flowers drawn in every setup (see Flowers drawn below for how the pass grows with their number). The 10th percentile is used here instead of the median because it was more stable between runs: the median of one setup moved by 0.23 ms while its 10th percentile moved by 0.01 ms. The slower frames seem to come in bursts that can cover much of a setup's frames. The numbers are likely closer to the cost without interference than to a typical frame. The erosion step uses the median, because its slow samples barely move it: without the samples that contain a spike, the median step is still 0.128 ms.

| setup | ms |
| --- | --- |
| terrain and plants, clouds hidden | 0.43 |
| rain, 20k drops | 0.47 |
| snow, 24k flakes | 0.45 |
| cloud shadows only, layers not drawn | 0.81 |
| clouds, 1 layer | 0.97 |
| clouds, 3 layers (the default) | 1.28 |
| clouds, 5 layers | 1.59 |
| 3 layers + rain 20k, everywhere | 1.32 |
| 3 layers + rain 20k, under clouds | 1.29 |
| 3 layers + snow 24k, under clouds | 1.29 |

*`?renderbench=250&csv` at 2048 x 983. Raw data in [weather_final_3090ti_render.csv](media/weather/weather_final_3090ti_render.csv). Before each setup the bench runs 60 frames of the heaviest setup, 5 cloud layers with 20k drops everywhere. Without that, a light setup measured after other light ones read about 15% slower, which made rain appear to cost three times as much while the clouds were hidden.*

With the clouds on, they are about two thirds of the pass. Their shadows on the terrain and water take about 0.38 ms, more than two cloud layers, probably because every terrain fragment evaluates `cloudDensity()` once. Each layer adds about 0.16 ms. 20,000 raindrops add about 0.04 ms and 24,000 snowflakes about 0.02 ms. Restricting rain to the area under the clouds made little difference, 1.32 ms with rain everywhere and 1.29 ms with rain under clouds. While the clouds are hidden the shadow lookup is skipped.

Computing the flowers' cloud shadow once per plant in the plant list pass, instead of once per vertex, took 0.08 to 0.17 ms off the render pass in every setup. This was measured before the flowers had a far detail level, when every flower was drawn with 1,092 vertices. The per-plant lookup now runs in the plant list pass, which this bench does not time. This saving comes from an earlier round of the same bench, at 1842 x 899, so it does not line up exactly with the table above.

### Flowers drawn

The plant list pass sorts the flowers into a near and a far list, and a far flower is drawn with 252 vertices where a near one takes 1,092 (see On the GPU, under Ecosystem). The flowers are timed from two cameras, here and under Culling: the default camera above the whole map, where nearly every flower is small enough on screen to be far, and the low camera (`&camera=low`), at walking height at the edge of a meadow and looking across it. The chart is the main render pass against the number of flowers drawn from the default camera, with the weather off. The denser setups plant every cell a species can live on, which is several times what the sim settles at by itself.

<img src="media/ecosystem/eco_final_3090ti_flower_count.svg" width="720">

| grid | flowers drawn | one detail level | near and far |
| --- | --- | --- | --- |
| 512 | 21,330 | 2.16 ms | 0.62 ms |
| 512 | 70,463 | 5.93 ms | 1.68 ms |
| 1024 | 83,359 | 7.60 ms | 2.34 ms |
| 1024 | 275,312 | 22.83 ms | 5.85 ms |

From the default camera the far level makes the pass 3.5 to 3.9 times faster at the densest setups, and 275,000 flowers on the 1024 grid fit in 5.8 ms. This is the best case, since almost every flower is far, for example 6 near and 21,324 far at 512 with `spawn` 1.

From the low camera fewer flowers are in view and about 39% of them are near. Near flowers still take 1,092 vertices each, so the gain is smaller: from `spawn` 1 up the pass is 1.6 to 1.8 times faster with the far level, and in the sparsest setups only 1.2 to 1.5 times.

| grid | flowers drawn | of them near | one detail level | near and far |
| --- | --- | --- | --- | --- |
| 512 | 13,545 | 5,171 | 1.73 ms | 1.02 ms |
| 512 | 45,192 | 17,664 | 4.27 ms | 2.66 ms |
| 1024 | 53,229 | 21,107 | 5.20 ms | 3.16 ms |
| 1024 | 175,927 | 68,690 | 14.82 ms | 8.67 ms |

*`?renderbench=100&setups=flowers&terrain=stub` at 2048 x 983 with 4x MSAA, median of 100 frames per setup, and the same with `&camera=low` for the low camera. Raw data for the default camera in [512](media/ecosystem/eco_final_3090ti_flower_count_512.csv) and [1024](media/ecosystem/eco_final_3090ti_flower_count_1024.csv), and for the low camera in [512](media/ecosystem/eco_final_3090ti_flower_count_low_512.csv) and [1024](media/ecosystem/eco_final_3090ti_flower_count_low_1024.csv).*

### Culling

The plant list pass leaves out the plants outside the view and the ones smaller than about a pixel on screen. The table is the main render pass with that switched off and on (`culling` in the panel), with both detail levels and the weather off, from the same two cameras.

| camera | grid | flowers drawn without culling | with culling | render pass without | with |
| --- | --- | --- | --- | --- | --- |
| low | 512 | 21,534 | 13,545 | 1.17 ms | 1.00 ms |
| low | 512 | 71,108 | 45,192 | 3.27 ms | 2.65 ms |
| low | 1024 | 84,096 | 53,229 | 4.19 ms | 3.22 ms |
| low | 1024 | 277,809 | 175,927 | 11.91 ms | 8.65 ms |
| default | 512 | 71,108 | 70,463 | 1.63 ms | 1.62 ms |
| default | 1024 | 277,809 | 275,312 | 5.82 ms | 5.80 ms |

Without culling every living plant is drawn, so both cameras draw the same number of flowers. From the low camera, with much of the map behind it, culling removes about 37% of the flowers and the pass is 14 to 27% shorter. Most of the removed flowers were on the near list, 21,796 of 25,916 at 512 with `spawn` 3.3, since a plant close behind the camera still counts as near. From the default camera the whole map is in view, culling removes under 1% of the flowers, and the pass takes the same time either way.

Separately from culling, the vertex shader drops the leaves, petals and center of a flower when they are too small on screen, in both columns. This saves rasterization and pixel work but not vertex work, since the vertices of a dropped part are still processed, and it was not timed on its own.

*`?renderbench=100&setups=culling&terrain=stub` at 2048 x 983 with 4x MSAA, median of 100 frames per setup, and the same with `&camera=low` for the low camera. The table shows `spawn` 1 and 3.3 from the low camera and 3.3 from the default camera, and the CSVs also hold 0.2, 0.5 and 2. Raw data for the default camera in [512](media/ecosystem/eco_final_3090ti_culling_512.csv) and [1024](media/ecosystem/eco_final_3090ti_culling_1024.csv), and for the low camera in [512](media/ecosystem/eco_final_3090ti_culling_low_512.csv) and [1024](media/ecosystem/eco_final_3090ti_culling_low_1024.csv).*

### Ecosystem passes

Snow, the plant step, the census and the plant list are one compute pass each over the grid. Together they take 0.08 to 0.11 ms a frame at 512 and 0.18 to 0.34 ms at 1024. Snow and the census cost about the same at every density, because they visit every cell whether or not a plant is on it. The plant list grows with the number of plants, since it only writes and culls cells that have one: at 1024 it goes from 52 to 185 us between the sparsest and the densest setup. The plant step also grows at 1024, from 46 to 80 us, probably because an occupied cell does more work than an empty one. At 512 it stays between 23 and 28 us. The plant step normally runs 10 times a second and was run every frame for these numbers.

<img src="media/ecosystem/eco_final_3090ti_passes.svg" width="720">

| grid | plants | snow | plant step | census | plant list | all four |
| --- | --- | --- | --- | --- | --- | --- |
| 512 | 7,284 | 20 us | 23 us | 13 us | 26 us | 0.08 ms |
| 512 | 21,896 | 18 us | 24 us | 13 us | 29 us | 0.08 ms |
| 512 | 72,789 | 18 us | 28 us | 12 us | 55 us | 0.11 ms |
| 1024 | 28,495 | 35 us | 46 us | 43 us | 52 us | 0.18 ms |
| 1024 | 86,374 | 36 us | 48 us | 44 us | 67 us | 0.20 ms |
| 1024 | 283,546 | 37 us | 80 us | 38 us | 185 us | 0.34 ms |

*`?bench=300&warmup=100&terrain=stub&spawn=N&csv` for `spawn` 0.33, 1 and 3.3, in spring, median of 300 samples. Raw data in `media/ecosystem/eco_final_3090ti_passes_<grid>_spawn<N>.csv`. The CSVs hold only timings; the plant counts were read from the population panel at the end of each run.*

### Species counts

Each row changes one setting from the defaults and gives the plant count at midsummer, averaged over the second and third year of a run on terrain that was eroded for 10,000 steps and then frozen.

| setting changed | pink | yellow | purple | white | total |
| --- | --- | --- | --- | --- | --- |
| none | 9,529 | 6,321 | 5,739 | 1,445 | 23,034 |
| seasons of 5 s | 8,989 | 6,291 | 5,630 | 1,171 | 22,081 |
| seasons of 20 s | 9,436 | 6,734 | 5,998 | 1,780 | 23,948 |
| half the rain | 7,836 | 7,476 | 5,869 | 1,642 | 22,823 |
| double the rain | 11,298 | 5,121 | 5,655 | 1,308 | 23,382 |
| thirst off | 12,205 | 5,267 | 6,335 | 1,432 | 25,239 |
| seed drift off | 10,035 | 6,579 | 6,251 | 1,600 | 24,465 |

Rain moves pink and yellow in opposite directions, because pink needs wet ground and yellow needs dry ground. With thirst off pink has 28% more plants, which is the water its neighbors were taking from it. The last row is the same wind with the seeds made to ignore it, and the 6% it gains is what the drift costs, since a patch that only seeds downwind leaves its upwind side thin.

## Debugging

| Pillars: erosion alone, then with thermal erosion | Needles: no soil creep, then with it |
| --- | --- |
| <img src="media/erosion/erosion_m1_no_thermal.png" height="105"> <img src="media/erosion/erosion_m1_with_thermal.png" height="105"> | <img src="media/erosion/erosion_m2_creep_off.jpg" height="105"> <img src="media/erosion/erosion_m2_creep_on.jpg" height="105"> |
| **Silted lakes: closed edges, then open to the sea** | **Flat flower heads: before and after** |
| <img src="media/erosion/erosion_m2_closed_edges.png" height="105"> <img src="media/erosion/erosion_m2_open_edges.png" height="105"> | <img src="media/flowers/flowers_m2_head_before.jpg" height="105"> <img src="media/flowers/flowers_m2_head_after.jpg" height="105"> |

### In the erosion sim

- Pillars: left running, the terrain turned into one-cell pillars, and by 18,000 steps they were everywhere. Hydraulic erosion on a grid is unstable. Thermal erosion now slides anything steeper than the talus angle downhill, so the pillars collapse as they form.
- Needles: channels kept deepening while the ground between them never moved, because water only cuts where it is deep and fast. A small flow of soil down every slope (soil creep) took the spikes from 13.4 to 2.7 per 1,000 land cells at 100,000 steps. Erosion still never settles, so pausing it is how a map is kept.
- Vanishing land: the first transport pass sampled sediment upstream, which does not conserve mass, and a probe showed the land losing about 95% of its mass in 100,000 steps. Sediment now moves with the water through the same pipes, so whatever one cell sends its neighbor receives.
- Silted lakes: with closed map edges sediment could never leave, and the share of cells at or below the water level fell from 19.7% to 0.9% in 150,000 steps. The edges now drain to the sea and that share stays between 19% and 25%. Inland basins with no path to the edge still fill up.
- Checkerboard water: past a time step of `cell size / (2 sqrt(pipe coefficient))` the water depth broke into a checkerboard, and the moisture map copied it. The step is now held at 90% of that limit whatever the sliders say.
- Sloshing lakes: waves in lakes did not decay. Friction on the flow in deep water damps them, but some movement remains.
- Snow under a clear sky: the snow pass stored the full rain rate on every frozen cell, which took water out of the sim that had never fallen there. It now reads the same cloud map as the rain.

### In the ecosystem and the flowers

- Rain that did not matter: 20 seconds without rain killed only 3% of the pink flowers, because 4% of the soil moisture came from the water sim and the rest was a fixed map. With the water at 18%, the same drought kills about a third of them and they come back with the rain.
- Flowers in the sea: erosion moved the coast under the plants, and at 400,000 steps 3,284 of 11,070 stood in flooded cells. They are no longer drawn, and they die normally while the sim is playing.
- Flowers in ponds: plants were also drawn under standing water on land. They are now left out of the instance list where the water is drawn at full depth.
- Flat flower heads: the petals did not follow the stem, so every head lay flat however the stem bent. The petals and the center now take the rotation of the stem tip.

### In the drawing

- Flickering wet ground: the ground was darkened wherever moisture was high, and the water film moves every frame, so the dark patches jittered. Wetness is now blurred and averaged over time, which removes most of it.
- Flickering shorelines: the water depth at the shore changes every step. Drawing a running average reduces the flicker, but some remains.
- Shadows without clouds: hidden clouds still cast shadows, until their alpha was uploaded as 0.
- Shadows computed per vertex: the flowers' cloud shadow was first looked up for every vertex, 1,092 times per flower. It is now looked up once per plant in the plant list pass, which took 0.08 to 0.17 ms off the render pass in an earlier round of the render bench, at 1842 x 899.

### In the measuring

- Rain that looked expensive: in the render bench a light setup measured after other light ones read about 15% slower, so rain appeared to cost three times as much, until each setup was preceded by the heaviest one.
- A bench that did not finish: at 1024 the flower bench was stopped after half an hour without a result, most likely because the unpaced loop submitted frames faster than the GPU finished the heavy setups. The loop now holds while two frames are unfinished, and the run completes.

## Data layout

<details>
<summary>Shared GPU resources, defined in <code>src/core/layout.ts</code></summary>

- grid 512 x 512 cells over a world 100 units wide, or 1024 x 1024 with `?grid=1024`
- height and moisture: `r32float` textures, values in [0, 1]
- plant state: `rgba8uint` texture, r = species (0 empty), g = age, b = viability, a = plant seed in the low 4 bits and wilt steps left in the high 4 (0 healthy), also read by the erosion step
- `PlantInstance`: 32 bytes, position, species, rotation, size, open and wilt packed as two 16-bit values, and the direct sunlight left under the clouds
- plant instance buffer: room for 4 `PlantInstance`s per cell (`MAX_PLANT_COPIES`), because a species scaled below size 1 draws more than one flower per cell; 32 MB at 512 and 128 MB at 1024
- `Wind`: 24 bytes, direction, offset, strength and time, bound by the flowers, the clouds, the rain and the plant step
- `Sky`: 32-byte uniform with sky color, fog density and fog start, bound by the terrain and plants and passed to `shade()`, `applyFog()` and `ambientLight()`
- `Climate`: 64 bytes, the season's air temperature, ground colors, light tint and sun direction
- snow: `r32float` texture, stored as the water it holds
- water depth: `r32float` texture written by the erosion export pass, averaged over time, read by the terrain and the plant list
- `CloudParams`: 40-byte uniform with offset, cover, scale, alpha, height, size, layer count, spacing and the rain map view flag, bound by every pass that calls `cloudDensity()`
- indirect draw args for the near and the far flowers, 16 bytes each, instance counts filled on the GPU

</details>

## Glossary

<details>
<summary>Terms used in this README</summary>

| term | meaning here |
| --- | --- |
| plant list pass | the compute pass in `compact.wgsl`, also called the compact pass: writes every living, visible plant into the `PlantInstance` buffer, near plants from the front and far ones from the back, for the two indirect draws. It also culls plants and computes each plant's cloud shadow |
| linked / cut | a stage input in the Stages panel is linked when it follows its source through a mapping, and cut when its own slider sets it |
| fBm | fractional Brownian motion: several octaves of noise summed, each at a higher frequency and lower amplitude. The clouds use it for their density |
| domain warping | offsetting the noise lookup position by another noise, which gives the cloud shapes a swirled look |
| virtual pipe | the shallow-water model of Mei et al. 2007: each cell has a pipe to each of its four neighbors, and the flow in a pipe is driven by the difference in water surface height |
| ping-pong textures | two copies of the sim state: each pass reads one and writes the other, and the roles swap afterward |
| semi-Lagrangian advection | moving a quantity by tracing each cell back along the velocity and sampling there. It is stable but does not conserve mass, which is why the sediment transport was replaced |
| talus angle | the steepest slope that loose material holds. Thermal erosion moves material down slopes steeper than this |
| soil creep | a slow movement of soil down every slope, however shallow, added so that the ground between channels also wears down |
| sim step, sim seconds | one step of the erosion sim advances it by `dt` sim seconds: 0.05 by default, lowered to about 0.044 on the 1024 grid by the stability limit. At 2 steps per frame and 60 fps the sim runs about 6 sim seconds per real second |
| indirect draw | a draw call whose instance count is read from a GPU buffer, so the plant list pass can set the number of plants to draw without a readback to the CPU |
| frustum culling | skipping objects outside the camera's view volume. Plants are tested against the six frustum planes (Gribb and Hartmann 2001) and also skipped when they cover less than about a pixel |
| X-Toon | a toon shader (Barla et al. 2006) that looks up a 2D tone texture by lighting and by a second value such as distance, used for the flowers and the terrain |
| p10, p90 | the 10th and 90th percentile: 10% of the samples are faster than p10, and 10% are slower than p90 |
| timestamp query | a WebGPU feature that records GPU times at the start and end of a pass. Chrome rounds them coarsely unless its WebGPU developer features flag is on |

</details>

## Contributions

| | area | work |
| --- | --- | --- |
| Anna Dai | terrain, weather, nodes | erosion sim and integrating it into the ecosystem, conservative sediment transport, open sea edges, standing water, clouds, rain and snowfall, rain under clouds in the sim, cloud shadows, seasonal sky and fog, stage editor, the timings in Performance |
| Lilian Xiao | flowers and culling | parametric flowers, lifecycle animation, petal shading, wilting, culling, X-Toon shading, terrain feature maps, seasonal sun elevations, wet ground shading and smoothing, flower scaling per species |
| Ximing Luo | ecosystem, seasons, snow | ecosystem rules, walking, wind, population census, soil creep and erosion time-step limit, season clock and temperature, snow cover and melt, dormancy and competition, seeds on the wind, root hold, snow under cloud, near and far detail levels, the 1024 grid, ecosystem benchmarks |

Thanks to everyone in CIS 5650 who gave us feedback along the way, and to the people outside the class who got us through.

## Milestones

The project started as the three separate tracks planned in the [pitch](milestones/pitch.pdf), one per person, and was merged into one scene at Milestone 2. We expanded the project scope originally pitched after Milestone 1 presentation, so that it includes more shading and features like seasons.

| Erosion (Anna) | Ecosystem (Ximing) | Flowers (Lilian) |
| --- | --- | --- |
| <img src="media/erosion/erosion_m1_after30s.png" height="145"> | <img src="media/ecosystem/eco_m1_species.jpg" height="145"> | <img src="media/flowers/flowers_m1_valley.png" height="145"> |

*The three tracks at Milestone 1, before the merge.*

| | Anna | Lilian | Ximing | Resources |
| --- | --- | --- | --- | --- |
| M1, Nov 11 | hydraulic and thermal erosion | one parametric flower | four species that spread and die | [write-up](milestones/M1.md), [slides](milestones/M1_slides.pdf) |
| M2, Nov 18 | live erosion under the plants, clouds, rain | lifecycle-driven animation, petal shading, culling | walking, wind, population census | [write-up](milestones/M2.md), [slides](milestones/M2_slides.pdf) |
| M3, Nov 30 | season sky and fog, rain and snow under clouds, stage editor | stylized X-Toon shading, compute terrain feature maps, moisture shading | season clock, snow and melt, dormancy and competition | [write-up](milestones/M3.md), [slides](milestones/M3_slides.pdf) |
| Final, Dec 6 | rain under clouds in the sim, standing water, cloud shadows, performance measurements | per-species flower scale multiplier, fix buffer limiting | seeds on the wind, roots that hold the soil, snow under cloud, detail levels and a 1024 grid | [slides](milestones/final_slides.pdf), [Google Slides](https://docs.google.com/presentation/d/1t90biU_fPleChhjiTTj1dU3P7wTnGgUFTy0cQyKp5j8/edit?usp=sharing) |

## References

- G. Cordonnier et al., *Authoring Landscapes by Combining Ecosystem and Terrain Erosion Simulation*, ACM TOG 36(4), 2017
- G. Cordonnier et al., *Interactive Generation of Time-evolving, Snow-Covered Landscapes with Avalanches*, Computer Graphics Forum 37(2), 2018
- X. Mei, P. Decaudin, B.-G. Hu, *Fast Hydraulic Erosion Simulation and Visualization on GPU*, Pacific Graphics 2007
- B. Jako, B. Toth, *Fast Hydraulic and Thermal Erosion on the GPU*, CESCG 2011
- P. Barla, J. Thollot, L. Markosian, *X-Toon: An Extended Toon Shader*, NPAR 2006
- Kuth et al., *Real-Time GPU Tree Generation*, 2025
- G. Gribb, K. Hartmann, [*Fast Extraction of Viewing Frustum Planes from the World-View-Projection Matrix*](https://www.gamedevs.org/uploads/fast-extraction-viewing-frustum-planes-from-world-view-projection-matrix.pdf), 2001
