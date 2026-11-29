import type { Sky } from '../sim/sky';
import type { Clouds } from '../sim/clouds';
import type { Rain } from '../sim/rain';

// The stage editor's model: the stages, what each one takes in, where it comes from,
// and whether the stage is running.
// stages_panel.ts draws it.

// The pipeline, top to bottom: the season sets the weather, weather falls on the terrain,
// the terrain decides what grows, and what grows is drawn as flowers.
export const NODES = ['Season', 'Weather', 'Erosion', 'Ecosystem', 'Flowers'] as const;
export type Node = (typeof NODES)[number];

export const SEASONS = ['spring', 'summer', 'fall', 'winter'] as const;

// A value in 0..1 that an input can follow, with named stops spread evenly along it.
export type Source = {
  name: string;
  stops: string[];
  cyclic: boolean; // the last stop leads back to the first (seasons)
  value: () => number;
};

// How a number follows a source: a value per stop, blended in between.
export type Mapping = {
  source: Source;
  target: Record<string, unknown>;
  key: string;
  at: number[]; // target value at each of the source's stops
  range: [number, number];
  connected: boolean;
  pass?: boolean; // hand the source's own value straight through; the stop values are unused
  fixed?: boolean; // the stop values are not worth editing, so the panel does not list them
};

// Where a source's value sits between its stops: stop i and stop j, f of the way across.
export function between(source: Source) {
  const n = source.stops.length;
  const x = Math.min(Math.max(source.value(), 0), 1) * (source.cyclic ? n : n - 1);
  const i = Math.min(Math.floor(x), source.cyclic ? n - 1 : n - 2);
  return { i, j: (i + 1) % n, f: x - i };
}

function sample(m: Mapping) {
  if (m.pass) return m.source.value();
  const { i, j, f } = between(m.source);
  // Eased, so a season holds for a while before it turns into the next.
  const t = m.source.cyclic ? f * f * (3 - 2 * f) : f;
  return m.at[i] + (m.at[j] - m.at[i]) * t;
}

// One thing a stage takes in. Connected, it comes from `from`; disconnected, the stage
// falls back to `fallback` (its own slider, the noise stub, nothing).
export type Input = {
  node: Node; // the stage that receives it
  from: string; // where it comes from when connected: another node, or a source inside this one
  label: string;
  fallback: string;
  isOn: () => boolean;
  set: (on: boolean) => void;
  mapping?: Mapping; // for numbers; other inputs are just on or off
  // A switch in the main GUI that shows the same state, kept in step with this one.
  mirror?: { object: object; property: string };
};

// Whether a stage's own simulation is advancing. Not a connection: it sits on the stage.
export type Switch = {
  node: Node;
  label: string;
  isOn: () => boolean;
  set: (on: boolean) => void;
  mirror?: { object: object; property: string }; // the same switch in the main GUI, if any
};

// What the editor needs from the track. Each stage only owns plain values and switches;
// nothing in them knows what drives them.
export type StageHooks = {
  sky: Sky;
  clouds: Clouds;
  rain: Rain;
  erosion: { rainRate: number };
  terrain: { isLive: () => boolean; setLive: (on: boolean) => void }; // erosion sim or noise stub
  plants: { showPlants: boolean };
  running: { erosion: Omit<Switch, 'node' | 'label'>; ecosystem: Omit<Switch, 'node' | 'label'> };
};

export class Stages {
  // TEMPORARY season clock, pending Ximing's season system (selection, auto-cycle and
  // durations are Ximing's). It exists so the weather has a season to follow in the
  // meantime. There are three pieces to swap out, each marked "TEMPORARY season clock":
  // this object, the lines in update() that advance and name it, and addSeason() in
  // stages_panel.ts. What stays is the one thing the rest reads, the `season` source in
  // the constructor: a value in 0..1 over the year (0 spring, 0.25 summer, 0.5 fall,
  // 0.75 winter).
  season = {
    value: 0,
    now: 'spring', // the nearest season, for the panel
    play: false,
    yearSeconds: 40, // one full year, spring back to spring
  };
  readonly inputs: Input[];
  readonly switches: Switch[];
  // Called when any input is connected or disconnected, from here or from the main GUI.
  onChange?: () => void;
  private state = '';

  constructor(h: StageHooks) {
    // The only place the weather reads the season from. Point `value` at the real season
    // once it exists; if it is not 0..1 over the year, convert here.
    const season: Source = { name: 'Season', stops: [...SEASONS], cyclic: true, value: () => this.season.value };
    const cover: Source = { name: 'Cloud cover', stops: ['clear', 'overcast'], cyclic: false, value: () => h.clouds.params.cover };

    const number = (
      node: Node, from: string, label: string, source: Source,
      target: Record<string, unknown>, key: string, at: number[], range: [number, number],
      opts: { connected?: boolean; pass?: boolean; fixed?: boolean } = {},
    ): Input => {
      const mapping: Mapping = { source, target, key, at, range, connected: opts.connected ?? true, pass: opts.pass, fixed: opts.fixed };
      return {
        node, from, label, fallback: 'manual', mapping,
        isOn: () => mapping.connected,
        set: (on) => (mapping.connected = on),
      };
    };

    this.switches = [
      // Paused, the terrain is frozen but rain still falls, flows and evaporates.
      { node: 'Erosion', label: 'eroding', ...h.running.erosion },
      { node: 'Ecosystem', label: 'growing', ...h.running.ecosystem },
    ];

    // Order matters: an input is computed after the ones above it, so cloud cover is
    // up to date by the time rain rate reads it.
    this.inputs = [
      // The sky has its own look per season (sim/sky.ts), so it just takes the season.
      number('Weather', 'Season', 'sky', season, h.sky.params, 'season', [], [0, 1], { pass: true }),
      // Spring to winter. Summer is clearest; winter is cloudiest, but thin enough to see through.
      number('Weather', 'Season', 'cloud cover', season, h.clouds.params, 'cover', [0.4, 0.25, 0.45, 0.53], [0, 1]),
      number('Weather', 'Season', 'cloud alpha', season, h.clouds.params, 'alpha', [0.85, 0.85, 0.8, 0.75], [0, 1]),
      // Snow in winter, rain the rest of the year, sleet as winter comes and goes.
      number('Weather', 'Season', 'snow', season, h.rain.params, 'snow', [0, 0, 0, 1], [0, 1], { fixed: true }),
      // Inside Weather: rain and snow only fall where there is cloud overhead.
      {
        node: 'Weather', from: 'Clouds', label: 'rain area', fallback: 'everywhere',
        isOn: () => h.rain.params.underClouds, set: (on) => (h.rain.params.underClouds = on),
        mirror: { object: h.rain.params, property: 'underClouds' },
      },
      // More cloud, more rain; spring's 0.4 cover gives the sim's default 0.0003. Off by
      // default: winter water should fall as snow, and nothing builds snow up yet.
      number('Erosion', 'Weather', 'rain rate', cover, h.erosion, 'rainRate', [0.0001, 0.0006], [0, 0.005], { connected: false }),
      {
        node: 'Ecosystem', from: 'Erosion', label: 'terrain', fallback: 'noise stub',
        isOn: h.terrain.isLive, set: h.terrain.setLive,
      },
      {
        node: 'Flowers', from: 'Ecosystem', label: 'plants', fallback: 'none',
        isOn: () => h.plants.showPlants, set: (on) => (h.plants.showPlants = on),
        mirror: { object: h.plants, property: 'showPlants' },
      },
    ];
  }

  // Call before the stages update, so they read this frame's values.
  update(dt: number) {
    const s = this.season;
    // TEMPORARY season clock: advancing and naming the season belong to the season system.
    if (s.play) s.value = (s.value + dt / s.yearSeconds) % 1;
    s.now = SEASONS[Math.round(s.value * SEASONS.length) % SEASONS.length];
    for (const { mapping: m } of this.inputs) {
      if (!m?.connected) continue;
      // Rounded so the sliders that show it do not fill up with float noise.
      m.target[m.key] = +sample(m).toFixed(6);
    }
    // Watch for changes, since some of these are also flipped from the main GUI.
    const state = [...this.inputs, ...this.switches].map((i) => +i.isOn()).join('');
    if (state !== this.state) {
      this.state = state;
      this.onChange?.();
    }
  }
}
