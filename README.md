# WebGPU Biome Simulator

Erosion, ecology and procedural flowers, all on the GPU in the browser.
CIS 5650 final project, Fall 2026. Anna Dai, Lilian Xiao, Ximing Luo.

Terrain is shaped by hydraulic erosion, an ecosystem pass decides which plant species
lives where and when it dies, and the flowers themselves are generated on the GPU and
drawn with indirect instancing. No 3D assets are downloaded.

## Run

```
npm install
npm run dev
```

Open `http://localhost:5173/` for the full scene (the `ecosystem` track), or add `?track=<name>` for another track. Needs a browser with WebGPU (Chrome 113+).

## Milestone 1

Each Milestone 1 track is a class in `src/tracks/` registered in `src/main.ts`.

| track | owner | what it shows |
|---|---|---|
| `clear` | | placeholder, clears to a color |
| `erosion` | Anna | fBm heightfield, Mei '07 hydraulic erosion + thermal erosion, height/moisture export (branch `erosion`) |
| `parametric` | Lilian | GPU-generated parametric flower (branch `parametric`) |
| `ecosystem` | Ximing | species placement over terrain, live/die time stepping, compacted plant instances drawn indirectly |

### Erosion track

Planned for M1: terrain + one erosion pass. Done:

- full Mei et al. 2007 hydraulic erosion pipeline
- thermal erosion and a water-depth factor on erosion strength, both from Jákó & Tóth 2011 (not in Mei '07)

![0 to 30 s timelapse](media/erosion/erosion_m1_timelapse.gif)

| Initial (t = 1 s) | After 30 s |
| --- | --- |
| ![](media/erosion/erosion_m1_initial.png) | ![](media/erosion/erosion_m1_after30s.png) |

*Timelapse and before/after: 512 x 512 grid, dt 0.05, 1 step/frame at ~60 fps; rain 0.02, pipe 1.0, Kc 0.05, Ks 0.3, Kd 0.5, Ke 0.5, Kt 0.5, talus 0.01, maxDepth 0.01. Taken before the velocity clamp fix; with the clamp active the same look needs Kc 0.01, the M1 default.*

Passes per step: rain -> flux -> water (moves the water and the sediment it carries) -> erosion/deposition -> evaporation -> thermal, then an export pass writes the shared height and moisture textures. At M1 sediment moved in its own semi-Lagrangian transport pass; M2 replaced it (see below).

State:
- ping-ponged `rgba32float` textures: height / water / sediment, and flux in four directions
- one `rg32float` velocity texture

Thermal erosion is there because hydraulic erosion alone is unstable on a grid:
- if two neighboring cells differ slightly in height, the lower one collects more water, erodes faster and gets lower still
- the slope term can't stop this, because a central-difference gradient can't see an every-other-cell pattern
- left running, the terrain turns into a field of one-cell pillars; by 18 000 steps it is pillars everywhere (left image below)

The fix has two parts:

- thermal erosion: material steeper than the talus angle slides downhill, so pillars collapse as fast as they form
- water-depth factor: a thin film of rain carves nothing, so only concentrated flow erodes

| Kt = 0 (no thermal) | Kt = 0.5 (default) |
| --- | --- |
| ![](media/erosion/erosion_m1_no_thermal.png) | ![](media/erosion/erosion_m1_with_thermal.png) |

*Same seed (1) and camera, 18 000 steps each (20 steps/frame for 900 frames), all other parameters default.*

GUI: `view` switches between shaded, height and moisture; the Simulation folder exposes every rate constant.

| Shaded close-up | Height view | Moisture view |
| --- | --- | --- |
| ![](media/erosion/erosion_m1_shaded_closeup.png) | ![](media/erosion/erosion_m1_height_view.png) | ![](media/erosion/erosion_m1_moisture_view.png) |

*Same settings as the timelapse, except moistureScale 25 (M1 default 2) for the moisture view.*

M1 timing (the M1 passes and defaults, before the M2 transport rewrite): one full sim step took about 0.12 ms on the GPU at 512 x 512, under 1% of a 60 fps frame. No single pass dominates: water is the slowest at about 20% of the step, and every pass is a full-grid read and write of float textures, so the cost is spread evenly. Timed with `?track=erosion&bench=300&steps=10&warmup=600&csv`, which records GPU timestamps around each pass of the first step in a frame.

![GPU time per erosion pass](media/erosion/erosion_timing_512.svg)

*NVIDIA RTX 3090 Ti, AMD Ryzen 9 5950X, Windows 11 25H2, Chrome 157. 10 steps/frame to keep the GPU clock steady; only the first step of each frame is timed. Median of 300 samples, raw data in `media/erosion/erosion_timing_512.csv`. Needs Chrome's WebGPU developer features flag; without it timestamps are coarsely quantized (65 us steps on this machine) and these numbers are meaningless.*


### Ecosystem track

Planned for M1: species placement over a terrain and a live or die time step. Done, on a placeholder terrain until the erosion track merged.

Rules follow Cordonnier et al. 2017, cut down to live or die. Every cell scores each species on height, slope and moisture. Empty cells get seeded from plants nearby, and occupied cells age and die faster the worse they fit.

It runs on the GPU in three passes. A compute pass applies the rules to every cell, a second one packs the living plants into an instance list and counts them, and one indirect draw call draws them all, so the CPU never learns how many there are.

`play` steps the simulation and `view` switches between the shaded scene and the height, moisture, slope, species and viability maps.

### Parametric track

Moving from the terrain and ecosystem to actual parametric flowers.  In the pipeline, the terrain is drawn first, and then the plants are drawn in a single indirect call.  This ensures that the CPU is never responsible for how many plants there are, or any vertex geometry information.  Similar parametric no-geometry mesh ideation as with the Kuth et. al. (2025) Real Time GPU Tree Generation paper.  This step replaces the dummy placeholder vertex shader flowers previously used for testing.

![](media/parametric/image-1.png)

![](media/parametric/image-2.png)

![](media/parametric/image.png)

Each flower reads its “vertex instance”, looks up its flower species for the correct parameters, then decodes the vertex index into a specific part (stem, leaf, etc.).  Vertex indices are separated into these patches; quads defined by some uv, usually u is part length and v is part breadth.

The uv is simply discarded if toggled off, but if toggled on, is calculated positionally using a placement surface function unique to each part of the plant.  This is how the stem is placed first, then the leaves going along the stem, then the disc center and the petals.  A plant instance has position, species, age, viability attributes; specific flower params include toggles, counts, shape floats, and colors.

By keeping a shape per species, variation per instance model, we can keep flowers as fixed sets of parts.  lil gui then edits flower species object and packs all four species into one write buffer.  Ultimately, no geometry is stored, allowing for massive flower instancing.

## Milestone 2

### Anna: erosion in the ecosystem, rain and clouds

Planned: connect live erosion to the ecosystem, and add moving procedural clouds and visible rain tied to the rain-rate control. All three are done. Two fixes came up during the integration, conservative sediment transport and open map edges.

![Rain and clouds over the eroding terrain](media/erosion/eco_m2.gif)

#### Erosion in the ecosystem

`?track=ecosystem` now runs on the live erosion sim instead of the noise stub. Add `&terrain=stub` to get the stub back. The sim is its own class in `src/sim/` and writes into textures the caller passes in, so any track can drive it. It also shares the shader prelude with the ecosystem, so both use the same fBm noise.

- the starting terrain uses the same shaping as the stub, so a seed gives the same map either way
- moisture is a height/noise baseline plus a moving average of water depth, so species follow where water actually flows. The time constant `moistureTau` is in sim seconds and does not depend on dt or steps per frame
- `pause erosion` freezes the terrain while rain, flow and evaporation keep running. Erosion works on geological time and the ecosystem on seasons, so the terrain is shaped first and then held still
- the slope term now uses world units. Before, slopes were underestimated by a factor of `HEIGHT_SCALE` (18)
- water lasts about 670 steps instead of 40 (Ke 0.5 -> 0.03), long enough to reach the valleys

| Noise stub (`&terrain=stub`) | Eroded, paused at 30k steps |
| --- | --- |
| <img src="media/erosion/erosion_m2_stub.png" width="420"> | <img src="media/erosion/erosion_m2_eroded.png" width="420"> |

*Seed 1, default camera and sim settings, clouds hidden.*

#### Rain and clouds

Both show up in the gif above.

- rain is drawn as instanced streaks with no vertex buffer. The streak count follows the sim's `rainRate`, up to 20 000 at the slider max
- clouds are a few stacked layers of domain-warped fBm that drift with the wind and fade out past the map edge. Higher layers use a higher cutoff, so the stack narrows toward the top

`cloudDensity()` is in the shared `common.wgsl`, so other passes can sample the same cloud pattern, for example for a cloud-driven rain map or cloud shadows in M3. For now rain falls over the whole map and does not follow the clouds.

#### Fix: conservative sediment transport

At M1 the transport pass moved sediment with semi-Lagrangian advection, where each cell samples the sediment upstream along its velocity. Sampling does not conserve mass. A probe (`?probe`, which logs grid totals of land, sediment and water once a second) showed the land losing about 95% of its mass in 100k steps.

Now sediment moves with the water in the water pass. Water flows between neighbors through four virtual pipes per cell (the flux texture from M1). Each pipe carries sediment in proportion to its water flow and the sender's concentration, so whatever one cell sends, its neighbor receives. Land plus sediment is conserved between cells, and the only way out is the map edge, covered in the next section. The transport pass now only evaporates.

#### Fix: open sea boundary

The map edges used to be closed, so sediment could never leave and every basin silted up. The ecosystem draws water wherever height <= `WATER_LEVEL` (0.05), so lakes disappeared as their floors filled.

Now the neighbor past the edge is the sea.

- sea edges drain to sea level, and dry-land edges see level ground past them, so the map does not end in a cliff. The outside water surface is `max(WATER_LEVEL, own bed height)`
- edge cells are topped up to `WATER_LEVEL`, and water that flows out through the edge pipes takes its sediment with it
- the initial terrain already falls below `WATER_LEVEL` toward the edges, so the fixed water plane is now the sim's actual sea level

| Closed edges, 66k steps | Open edges, 66k steps |
| --- | --- |
| <img src="media/erosion/erosion_m2_closed_edges.png" width="420"> | <img src="media/erosion/erosion_m2_open_edges.png" width="420"> |

| Cells at or below `WATER_LEVEL` | start | 66k steps | 150k steps |
| --- | --- | --- | --- |
| closed edges | 19.7% | 7.2% | 0.9% |
| open edges | 19.8% | 19.4% | 25.2% |

*Default sim settings, 512 x 512. Images use seed 1 and the default camera, with erosion paused at 66k steps and clouds hidden.*

With open edges, land is no longer conserved. What leaves is sediment that water carries off the map, not a numerical error. Over 150k steps the mean land height drops by about 11%, and about 59% of the eroded material leaves within the first 40k steps. Inland basins with no path to the edge still fill up. Drawing water from the sim's water depth instead of a fixed level could be a potentail M3 fix.

### Ximing: walking, wind, population census, lifecycle

Planned: walking on the ground, wind controls with flower sway, a check of where species grow on the eroded terrain, live population counts on the GPU, and lifecycle state for the flower animation. All done, plus three fixes found while testing the merged terrain.

![Walking through the meadow in wind and rain](media/ecosystem/eco_m2_walk.jpg)

#### Walking and wind

`walk (WASD)` puts the camera at eye height. The terrain only exists on the GPU, so the height under the camera is read back one texel at a time. The `Wind` folder sets one direction and strength for the whole scene. Flowers bend with it, clouds drift along it and rain slants with it.

#### Population census

`showPopulation` opens a panel with living plants, mean viability and habitat for each species. A compute pass counts everything every frame and only 144 bytes come back to the CPU.

![Population panel over the map](media/ecosystem/eco_m2_census.jpg)

The step pass also counts births and deaths by cause. Births minus deaths has to equal the number of living plants, and the panel checks that on every update. The stress rule predicts 0.00521 deaths per plant per step, and counted over 1,001 steps it was 0.00514.

Census cost on the GPU (`?track=ecosystem&bench=300&steps=20&tile=N`):

| Cells summed per thread | Pass time |
| --- | --- |
| 1 x 1 | 23.9 us |
| 2 x 2 (default) | 22.6 us |
| 4 x 4 | 26.8 us |
| 8 x 8 | 65.4 us |

*RTX 4070 Laptop, 512 x 512, seed 1, about 11,000 plants. Chrome's WebGPU developer flag was off, so timestamps are rounded to 65.5 us and each figure is a mean of 800 to 2,200 samples.*

Skipping atomic adds of zero is what made it cheap. The version that added every cell took 78.2 us.

#### Lifecycle

A dying plant wilts for a few steps before its cell frees up. The lifecycle and its animation are Lilian's. On the ecosystem side a wilting plant keeps its cell but does not seed or crowd its neighbours, and the census counts it separately.

#### Species on the eroded terrain

| | Species 1 | Species 2 | Species 3 | Species 4 | All |
| --- | --- | --- | --- | --- | --- |
| Habitat before erosion | 23.3% | 7.9% | 8.5% | 2.8% | 42.5% |
| Habitat at 30k steps | 20.0% | 5.8% | 8.0% | 3.0% | 36.8% |
| Viability at 30k steps of plants placed before erosion | 0.61 | 0.55 | 0.58 | 0.73 | |
| Viability after reseeding and 300 steps of `play` | 0.88 | 0.89 | 0.83 | 0.85 | |
| Plants after reseeding and 300 steps of `play` | 8,675 | 1,224 | 2,433 | 1,257 | 13,589 |

*Seed 1, default settings, 512 x 512.*

All four species keep habitat after erosion. Plants placed before erosion end up on ground that no longer fits them, and with `play` on the population sorts itself back.

#### Fix: soil creep

Left running, erosion turned all the land into needles. Water only cuts where it is deep and fast, so channels kept deepening while the ground between them never moved. The thermal pass now has a small flow down every slope (`soil creep`, default 0.002).

| No creep, 100k steps | Creep 0.002, 100k steps |
| --- | --- |
| <img src="media/ecosystem/eco_m2_creep_off.jpg" width="420"> | <img src="media/ecosystem/eco_m2_creep_on.jpg" width="420"> |

| At 100k steps | No creep | Creep 0.002 | Creep 0.004 |
| --- | --- | --- | --- |
| Land at 60 to 70 degrees | 52.0% | 26.6% | 18.0% |
| Spikes per 1,000 land cells | 13.4 | 2.7 | 0.6 |

*Seed 1, default settings. A spike is a land cell more than 0.003 above all four neighbours.*

Erosion still never settles, so pausing it is how a map is kept.

#### Fix: time step limit

A large erosion time step covered the ground in a dotted texture. The water passes go unstable past a step of `cell size / (2 x sqrt(flow speed))` and the water depth breaks into a checkerboard. The step is now held at 90% of that limit whatever the sliders say.

| dt | Flow speed | Limit | Water roughness |
| --- | --- | --- | --- |
| 0.095 | 1 | 0.098 | 0.11 |
| 0.10 | 1 | 0.098 | 1.26 |
| 0.05 | 6 | 0.040 | 1.04 |
| 0.20 | 0.2 | 0.218 | 0.08 |

*Seed 1, 300 simulated seconds each, measured before the limit was added. Water roughness is the mean difference between a wet cell's depth and its four neighbours, over the mean depth.*

#### Fix: flooded plants

Erosion moves the coast, so some plants ended up standing in the sea. They are no longer drawn, and they die normally once `play` is on. At 400k steps with `play` off, 3,284 of 11,070 plants were in flooded cells.

### Lilian: parametric tuning, lifecycle animations, optimization, and shading

#### Plant lifecycle animation

Smooth motion is done between animation steps. Growth, opening and wilt are evaluated using plant age and a step phase through the plant’s life cycle, so they move every frame instead of jumping each step.  Each plant instance now possesses position, species, rotation, size, petal openness, and wilt.  The size combines growth, viability, wilt shrinking, and cull fading parameters.

#### Flower shading

Flowers are now subjected to a per-part shader that more rigorously colors each petal, with slight transmission to help the effect of petal thinness, gradient coloration across each petal, sin-based petal veining, ambient and fog lighting, and health-based translucency.  An array of parameters affect the shading of each flower; translucency lessens as a petal wilts, simulating flower dryness as it approaches death.  Transmissive light is stronger at thin edges and when facing the sun, tinted by albedo for saturation.

<img width="776" height="564" alt="Screenshot 2026-11-18 125900" src="https://github.com/user-attachments/assets/73ee6944-7a7b-4cf9-9e43-84cdc9abd2e8" />

<img width="911" height="589" alt="Screenshot 2026-11-18 125824" src="https://github.com/user-attachments/assets/faf31f3c-764d-4e8e-8fae-ba5511ca6982" />

#### Wilting and browning

The vertex shader is improved to modify each species' FlowerParams locally, as the wilt parameter goes from 0 to 1.  The stem bends further, and the head frame follows (center and petals); the petals droop below the horizontal and each petal will randomly drop, seeded by plant rotation.  This is because the instance index changes order per frame.  Brown wilting and size shrinking is applied to a flower as it approaches death.  VSOut carries patch uv information, part type, a per-petal variation value (for petal jittering), and wilt value to the fragment shader.

<img width="770" alt="image" src="https://github.com/user-attachments/assets/89a83320-24ce-475d-b521-9d88f4d72ddc" />

<img width="770" alt="image" src="https://github.com/user-attachments/assets/a278688d-718a-46be-b088-d63e067b979b" />

#### Fix: Plant culling

A considerably large simulation of unculled flowers can be significantly slow.  A bounding sphere is computed per species on the CPU, then stored in two parameters (bounding center and radius), scaled per plant by its size.  A frustum test is run against six planes from the viewProj matrix rows, using [Gribb-Hartmann's method for extracting view-frustum planes](https://www.gamedevs.org/uploads/fast-extraction-viewing-frustum-planes-from-world-view-projection-matrix.pdf).  A screen size test is run using the projected radius; plants under 1 pixel are culled, and between 1-4 pixels, they are shrunk using a fade factor, so there is no abrupt visual culling behavior.

The above describes the whole-flower culling method.  There is an additional per-part culling method, partVisible, that drops a plant part when its on-screen size falls below a per-part size threshold.  Leaves: 3 px, petals: 1.5 px, center: 1 px, and the stem is culled only if the entire flower must be culled.  This improves rasterization and per-pixel work, whereas whole flower culling addresses improved vertex work.

A freeze-culling tool is toggleable as a debug option to help visualize with and without culling.

<img width="1061" height="575" alt="image" src="https://github.com/user-attachments/assets/08319c3f-c99c-409f-b632-e4996cc185f2" />

#### Fix: Plant head frame rotation

Originally, petals did not follow stem orientation.  This has since been corrected by adding stem-tip rotation offset using the stem spine function, which is applied to the petal and center positions.  Plants are no longer flat and uniform.

<img width="905" height="560" alt="Screenshot 2026-11-18 132124" src="https://github.com/user-attachments/assets/10751550-386b-4660-bc9c-5579a4d694fc" />

<img width="965" height="560" alt="Screenshot 2026-11-18 132257" src="https://github.com/user-attachments/assets/6e376071-13cd-4f86-8661-d45c8baa723f" />

## Milestone 3

### Anna: seasons in the sky and weather, snow, stage editor

Planned: a sky and fog for each season, rain in spring and falling snow in winter, and an editable Season -> Cloud Cover connection with manual control when it is disconnected. All three are done. The cloud-driven rain map is half done: rain is only drawn under clouds, but the clouds do not yet decide where the erosion sim adds water.

![One year passing: sky, fog, cloud cover and rain or snow follow the season](media/weather/weather_m3_year.gif)

One value drives all of it: the time of year from the season clock (`src/sim/season.ts`, in Ximing's section), 0 to 1 over the year (0 spring, 0.25 summer, 0.5 fall, 0.75 winter).

#### Sky and fog

- `Sky` (`src/sim/sky.ts`) is a 32-byte uniform holding the sky color, fog density and fog start distance. In M2 these were constants in the shaders
- the terrain and plant shaders bind it. Fog is `1 - exp(-max(d - fogStart, 0) * fogDensity)` toward the sky color, the ambient term takes half the sky color on upward-facing normals, the water mixes in 35% of it, and the render pass clears to it
- each season has a look, and the CPU blends the two nearest with smoothstep, so a season holds for a while before it turns

| season | sky | fog density | fog start |
| --- | --- | --- | --- |
| spring | light blue | 0.002 | 60 |
| summer | deeper blue | 0.001 | 80 |
| fall | warm haze | 0.003 | 50 |
| winter | pale grey | 0.004 | 40 |

| spring | summer |
| --- | --- |
| <img src="media/weather/weather_m3_spring.jpg" width="420"> | <img src="media/weather/weather_m3_summer.jpg" width="420"> |

| fall | winter |
| --- | --- |
| <img src="media/weather/weather_m3_fall.jpg" width="420"> | <img src="media/weather/weather_m3_winter.jpg" width="420"> |

#### Rain and snow

Rain was already stateless in M2: every instance is a camera-facing quad whose landing point and phase come from hashing the instance ID. Snow reuses the same quads and the same draw call.

- `Rain` (`src/sim/rain.ts`) keeps two sets of numbers, a rain look and a snow look. One control, `snow` from 0 to 1, blends all of them on the CPU before the uniform is written
- toward snow the fall speed drops from 25 to 3, the quad goes from a 1.2 x 0.04 streak to a 0.2 x 0.2 square, it picks up a quarter as much wind drift, and there are 1.2 times as many
- in the fragment shader a raindrop is a streak that fades from head to tail and a flake is a soft round dot, `1 - smoothstep(0.3, 0.5, d)` from the center of the quad. `snow` mixes the two
- each flake gets a size of 0.6 to 1.4 from its hash and wanders on two sines with its own phase. Every drop, rain or snow, falls at 0.8 to 1.2 of the base speed so they do not move as one sheet
- `snow` follows the season: 0 until fall, 1 in winter, eased in between. Halfway there the blended numbers give short, thick, slow streaks, which reads as sleet
- the count is `rainRate / 0.005 * 20000`, times 1.2 for snow

| rain | sleet | snow |
| --- | --- | --- |
| <img src="media/weather/weather_m3_close_rain.jpg" width="280"> | <img src="media/weather/weather_m3_close_sleet.jpg" width="280"> | <img src="media/weather/weather_m3_close_snow.jpg" width="280"> |

Same seed and camera, with the rain rate raised to 0.003 so the drops show at this size.

Rain and snow only fall under clouds:

- a drop starts at the cloud base and is carried by the wind as it falls, so it lands downwind of where it started. The vertex shader works that start point out, `landing - drift * fallTime`, and samples `cloudDensity()` there. That is the function the cloud layers draw with, so the two always agree
- `smoothstep(0, 0.3, density)` scales the alpha, which thins the rain at the edge of a cloud. At zero the vertex is written outside the clip volume, so the quad is clipped before it is rasterized
- with the clouds hidden it falls over the whole map

#### Stage editor

The Stages panel (`src/editor/`) shows the pipeline as five nodes, Season, Weather, Erosion, Ecosystem and Flowers, with a line between them for each input.

- a numeric input is a mapping: a source in 0..1 with named stops, one target value per stop, and a blend between the two nearest, eased when the source is the season. The per-stop values are edited in the panel
- clicking a line disconnects that input. Its mapping is skipped and the stage keeps whatever its own control says
- inputs are evaluated in order once a frame, before the stages update, so cloud cover is current by the time rain rate reads it
- the stages only hold plain values and do not know what drives them, so the editor adds no GPU work
- Erosion and Ecosystem each have a switch for whether their simulation is running, and clicking a bold name finds its controls in the main GUI

| input | from | connected | disconnected |
| --- | --- | --- | --- |
| sky | Season | the season, passed through | season slider |
| cloud cover | Season | 0.4, 0.25, 0.45, 0.53 from spring to winter | cover slider |
| cloud alpha | Season | 0.85, 0.85, 0.8, 0.75 | alpha slider |
| snow | Season | 0, 0, 0, 1 | snow slider |
| rain area | Clouds | only under clouds | everywhere |
| rain rate | Weather | 0.0001 clear to 0.0006 overcast, by cloud cover | rain rate slider (the default) |
| terrain | Erosion | the live erosion sim | noise stub |
| plants | Ecosystem | drawn | none |

| the whole panel | cloud cover follows the season | that link disconnected |
| --- | --- | --- |
| <img src="media/weather/editor_m3_flow.png" width="200"> | <img src="media/weather/editor_m3_connected.png" width="330"> | <img src="media/weather/editor_m3_link_cut.png" width="330"> |

Disconnected, cloud cover is struck through on the Season link, its dropdown reads manual, and its per-season values are hidden.

The Season card holds the season clock's own controls, and every Season input above reads that clock.

#### Performance

GPU time of the main render pass (terrain, plants, clouds, rain), from timestamp queries, with the season and snow passes merged in. 250 frames per setup at 2290 x 1118 with 4x MSAA on an RTX 3090 Ti; each number is the median of three runs. `?renderbench=250` reruns it and prints this table to the console (`src/sim/render_bench.ts`).

| setup | ms |
| --- | --- |
| terrain and plants, no weather | 1.44 |
| rain, 1.2k drops (the default rain rate) | 1.54 |
| rain, 5k drops | 1.69 |
| rain, 20k drops | 1.70 |
| snow, 24k flakes | 1.68 |
| clouds, 1 layer | 1.85 |
| clouds, 3 layers (the default) | 2.03 |
| clouds, 5 layers | 2.09 |
| 3 layers and 20k drops, falling everywhere | 1.78 |
| 3 layers and 20k drops, only under clouds | 1.85 |
| 3 layers and 24k flakes, falling everywhere | 2.13 |
| 3 layers and 24k flakes, only under clouds | 1.92 |

- the clouds are most of the cost: about 0.4 ms for one layer and 0.6 ms for three or five. Each layer is a quad wider than the map with two fbm lookups per fragment
- rain and snow add about 0.1 ms at the default rain rate and 0.25 ms at the maximum count
- falling only under clouds makes no measurable difference. It is there for the look, not as an optimization
- the three runs differ by up to 0.35 ms on a row, so anything smaller is not resolved. That is why three layers with rain reads lower than three layers alone
- the season and snow merge did not change this pass measurably: the build from before it, timed in the same session, read 2.03 ms for three cloud layers against 2.03 here
- absolute times move between sessions. A day earlier this machine read about 0.4 ms lower on every row (1.07 ms with no weather), so compare rows within one run
- the frame loop runs unpaced for this. Paced at 60 fps the GPU clocks down between frames and the same scene reads anywhere from 1 to 7 ms
- the 250 frames are taken in five rounds over the whole list, so drift in the background load is spread over every setup instead of landing on a few

### Ximing: seasons, snow, dormancy, competition

Planned: a season clock with manual selection, auto cycle and adjustable lengths, ground colours that change with the season, snow that builds up and melts in patches, and seasonal rules for when plants sprout, sleep, die and compete. All done.

![The four seasons, walking and from above](media/ecosystem/eco_m3_seasons.jpg)

![A year from one spot on the ground and from above](media/ecosystem/eco_m3_seasons.gif)

#### Seasons and temperature

The Season card picks a season or runs the whole year, with a length for each season. Each season sets an air temperature and ground colours. Every cell gets its own temperature from that. Higher ground is colder and slopes facing the sun are warmer, following Cordonnier et al. 2018. The temperature is not stored anywhere. Each GPU pass works it out for its own cell.

![Summer and winter, with the temperature view underneath](media/ecosystem/eco_m3_temperature.jpg)

#### Snow

Snow is one more compute pass. When a cell is freezing, the rain that would have fallen there is kept as snow. When it warms up the snow melts in patches and the water goes back into the erosion sim. The ground gets about a third of its usual water in winter and double during the melt.

| Snow melting | Water reaching the ground over a year |
| --- | --- |
| <img src="media/ecosystem/eco_m3_melt.gif" width="420"> | <img src="media/ecosystem/eco_m3_water_year.png" width="420"> |

#### Plants through the year

Each species has a cold limit, a chance of surviving frost, a thirst and a crowding limit.

| Species | Cold limit | Frost survival | Thirst | Crowd |
| --- | --- | --- | --- | --- |
| 1 pink | 4 | 0 | 0.05 | 3 |
| 2 yellow | 3 | 0.8 | 0.02 | 2 |
| 3 purple | 0 | 0.9 | 0.04 | 3 |
| 4 white | -4 | 0.98 | 0.01 | 3 |

Below its cold limit a plant dies back and sleeps until it is warm again. Tough species mostly wake up in the same spot. Delicate ones are killed by frost and come back from seed, and seeds wait for warm ground with no snow on it. A plant only has 4 bytes on the GPU and they were all used, so whether it is asleep is not stored. It is worked out from the temperature each time.

Plants also compete with the 8 cells around them. Thirst is how much soil moisture a plant takes from each of those cells, where 0 is dry and 1 is soaked. Eight pink neighbours take 0.4, which can leave wet ground too dry for another pink flower. Crowd is how many of those 8 cells can be taken before a plant is crowded. A crowded plant has a one in four chance of dying each step, and seeds only land where there is still room. Plants that are asleep take no water and no room.

#### Fix: rain did not matter to the plants

Turning the rain off for 20 seconds only removed 3% of the pink flowers. Soil moisture was almost entirely a fixed map and only 4% of it came from water. After raising the water weight, the same drought kills about a third of them, yellow flowers take over the dry ground, and everything recovers when the rain comes back.

| Pink flowers during 20 s without rain | The same drought in the app |
| --- | --- |
| <img src="media/ecosystem/eco_m3_drought.png" width="420"> | <img src="media/ecosystem/eco_m3_drought.gif" width="420"> |

| Rain off for 20 s | Soil moisture from water | Pink flowers | Yellow flowers |
| --- | --- | --- | --- |
| Before the fix | 4% | 14,375 to 13,902 | 894 to 1,131 |
| After the fix | 18% | 7,123 to 4,550 | 5,425 to 7,051 |

*Summer, seed 1, erosion paused at 30k steps.*

#### Cost and checks

| | Before | After |
| --- | --- | --- |
| Frame time | 6.6 ms | 7.0 ms |

*Median of five 900 frame runs at 2878 x 1530, RTX 4070 Laptop. Runs differ by about 0.4 ms.*

| Check | Result |
| --- | --- |
| Snow cover | 100% of land in midwinter, 3% in summer |
| Water on land, summer = 1 | 0.34 in winter, 1.99 at the melt |
| Plants over five summers | about 6,850 / 5,430 / 4,550 / 1,680, steady |
| Old rules, new numbers switched off | same census as before, to the plant |
| Erosion with nothing frozen | same totals as before |

### Lilian: Improved Shading, Stylized Lighting, Terrain Features

#### Seasonal sun elevations

#### X-Toon stylized shading

In "traditional" toon shading, a 1D texture is used for tone lookup.  The [X-Toon shader](https://dl.acm.org/doi/epdf/10.1145/1124728.1124749) details an improved method that extends basic toon shading, importantly using a 2D texture, with the second dimension being responsible for tone detail.  When implemented, this can vary based on depth, which can help contribute to some distance-based visual effects and clarity.



<img width="800" height="437" alt="webgpu-biome-sim-GoogleChrome2026-11-3012-46-42-ezgif com-video-to-gif-converter" src="https://github.com/user-attachments/assets/ec7e229b-bdfd-420d-8a0c-3c5d5c8488f4" />

<img height="550" alt="Screenshot 2026-11-30 092919" src="https://github.com/user-attachments/assets/22a9aca1-062d-4104-ae8d-6874bdeeff3c" />

<img height="400" alt="Screenshot 2026-11-30 093007" src="https://github.com/user-attachments/assets/04496717-e5ac-4877-be6d-4e3423c65529" />

<img height="400" alt="Screenshot 2026-11-30 092957" src="https://github.com/user-attachments/assets/2a72e758-fc92-474f-850f-70da02e4a8fd" />

<img idth="175" height="518" alt="Screenshot 2026-11-30 093309" src="https://github.com/user-attachments/assets/0564b953-9e81-40eb-bebb-758e1dc5db46" />



#### Compute Terrain features

From Milestone 2, our terrain still looked rather plain.  To improve shading, there are now four new maps in a terrain compute pass feature.

**Sun visibility:** For each frame, a single thread per cell will compute cast shadows by raymarching toward the sun.  This involves cast shadows and valleys occluded by ridges, creating heightfield based shadows.

**Ambient Occlusion:**

<img width="824" height="563" alt="Screenshot 2026-11-30 100728" src="https://github.com/user-attachments/assets/54a6fd11-d0eb-4094-b1ac-2cc508310191" />

Ambient occlusion is calculated based on the angle relative to the horizon; it searches in 8 directions to find the place of steepest rise; the sine of the horizon angle then dictates the portion of the sky that gets blocked.

**Curvature:** this mainly helps for cavity and ridge shading.

**Moisture-based ground wetness.**  When water recedes, they now leave behind a delayed ring of slightly darker terrain, simulating damp ground where water is evaporating from.  The wetness is computed based on the moisture map.

#### Fix: Flickering moisture

The darkened terrain was originally colored where moisture is high.  However, because rain and snowmelt from erosion constantly move the water film each frame, the terrain darkening becomes noisy and there is a jittering effect.  To amend this, terrain wetness is now a feature pass that uses a spatial blurring method to smooth out the jittering.  A running average updates independent of framerate.  The blurring comes from a tent filter that cleans per-cell noise and softens edges.  Visual smoothing can be increased using a time-based blending parameter.  Although it is not perfect for all procedural terrains (especially where there are drastic changes in height and topology), this largely fixes the issue.

<img width="698" height="353" alt="Screenshot 2026-11-30 125317" src="https://github.com/user-attachments/assets/37a9493b-a145-407e-9bd1-c00481db990e" />

## Shared layout

Defined in `src/core/layout.ts` so the three tracks merge cleanly:

- grid 512 x 512 cells over a 100-unit world
- height and moisture: `r32float` textures, values in [0, 1]
- plant state: `rgba8uint` texture, r = species (0 empty), g = age, b = viability, a = plant seed in the low 4 bits and wilt steps left in the high 4 (0 healthy)
- `PlantInstance`: 32 bytes, position, species, rotation, size, open, wilt
- `Wind`: 24-byte uniform with direction, offset, strength and time, bound by the flowers, clouds and rain
- `Sky`: 32-byte uniform with sky color, fog density and fog start, bound by the terrain and plants and passed to `shade()`, `applyFog()` and `ambientLight()`
- `Climate`: 48 bytes, the season's air temperature, ground colours and light tint
- snow: `r32float` texture, stored as the water it holds
- indirect draw args, instance count filled on the GPU

## References

- G. Cordonnier et al., *Authoring Landscapes by Combining Ecosystem and Terrain Erosion Simulation*, ACM TOG 36(4), 2017
- G. Cordonnier et al., *Interactive Generation of Time-evolving, Snow-Covered Landscapes with Avalanches*, Computer Graphics Forum 37(2), 2018
- X. Mei, P. Decaudin, B.-G. Hu, *Fast Hydraulic Erosion Simulation and Visualization on GPU*, Pacific Graphics 2007
- B. Jákó, B. Tóth, *Fast Hydraulic and Thermal Erosion on the GPU*, CESCG 2011
- P. Barla, J. Thollot, L. Markosian, *X-Toon: An Extended Toon Shader*, ACM NPAR '06, 2006

Pitch slides and milestone presentations live in `milestones/`.
