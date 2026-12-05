import GUI, { type Controller } from 'lil-gui';
import { NODES, type Input, type Mapping, type Node, type Stages, type Switch } from './stages';

// The stage editor's panel, top left: a card per stage with its switches and inputs, and
// between cards a clickable line for what flows into the next. Stop values are edited here;
// everything else stays in the main GUI, and clicking a name here finds it there.
// root is the main GUI, so call this after every stage has added its own.

// Where each stage's own controls are in the main GUI: folder titles, or the top level.
const CONTROLS: Record<Node, string[] | 'top'> = {
  Season: ['Seasons'],
  Weather: ['Sky', 'Clouds', 'Rain', 'Wind'],
  Erosion: ['Erosion'],
  Ecosystem: 'top',
  Flowers: ['Flowers'],
};

// Bring something in the main GUI into view and flash it, so the eye lands on it.
function reveal(els: HTMLElement[]) {
  els[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  for (const el of els) {
    el.animate([{ background: 'rgba(44, 201, 255, 0.6)' }, { background: 'rgba(44, 201, 255, 0)' }], { duration: 1400 });
  }
}

function openUpTo(gui: GUI | undefined) {
  for (let g = gui; g; g = g.parent) g.open();
}

function revealController(c: Controller | undefined) {
  if (!c) return;
  openUpTo(c.parent);
  reveal([c.domElement]);
}

function revealStage(node: Node, root: GUI) {
  const where = CONTROLS[node];
  if (where === 'top') {
    root.open();
    reveal([root.$title]);
    return;
  }
  const folders = root.foldersRecursive().filter((f) => where.includes(f._title));
  folders.forEach((f) => openUpTo(f));
  reveal(folders.map((f) => f.$title));
}

export function addStagesPanel(stages: Stages, root: GUI) {
  const panel = new GUI({ title: 'Stages', width: 270 });
  Object.assign(panel.domElement.style, {
    left: '0',
    right: 'auto',
    top: '52px', // under the FPS counter (48 px tall)
    maxHeight: 'calc(100% - 52px)',
    background: 'transparent', // only the cards are solid, so the lines sit in open gaps
  });

  // How to use it, on a solid background of its own since the panel is see-through.
  const hint = document.createElement('div');
  hint.textContent = 'Click a bold name to find its controls on the right. Click a line to connect or disconnect it.';
  hint.style.cssText =
    'padding:6px 8px;margin-bottom:8px;border-radius:0 0 4px 4px;line-height:1.45;' +
    'background:var(--background-color);color:var(--text-color);';
  panel.$children.appendChild(hint);

  const refreshers: (() => void)[] = [];
  const refresh = () => refreshers.forEach((f) => f());
  stages.onChange = refresh;

  NODES.forEach((node, i) => {
    const card = panel.addFolder(node);
    card.domElement.style.background = 'var(--background-color)';
    card.domElement.style.borderRadius = '4px';
    // Stage names are the top level; make them read as headers.
    Object.assign(card.$title.style, {
      fontSize: '12px',
      letterSpacing: '0.06em',
      textTransform: 'uppercase',
      borderLeft: '3px solid var(--number-color)',
      background: 'var(--widget-color)',
    });
    // The cards stay open: a click on the name finds the stage on the right instead.
    card.$title.title = 'click to find this stage on the right';
    // Capturing, so this runs before lil-gui's own click handler and can stop it collapsing the card.
    card.$title.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      revealStage(node, root);
    }, { capture: true });
    if (node === 'Season') stages.season.addCard(card);
    for (const sw of stages.switches.filter((x) => x.node === node)) refreshers.push(addSwitch(card, sw, root, refresh));
    for (const input of stages.inputs.filter((x) => x.node === node)) {
      refreshers.push(addInput(card, input, root, refresh));
    }
    if (node === 'Flowers') addFlowerSliders(card, stages, root);
    if (i + 1 < NODES.length) refreshers.push(addConnector(panel, stages, node, NODES[i + 1], refresh));
  });
  refresh();
}

// The Flowers card's own sliders. Each sets every species at once, so clicking its name
// finds the sliders it moves, one per species.
function addFlowerSliders(card: GUI, stages: Stages, root: GUI) {
  const species: object[] = stages.flowers.species;
  for (const { slider, sets } of stages.flowers.addCard(card)) {
    slider.$name.style.fontWeight = '700';
    slider.$name.style.cursor = 'pointer';
    slider.$name.title = 'click to find this on the right';
    slider.$name.addEventListener('click', () => {
      const own = root.controllersRecursive().filter((c) => species.includes(c.object) && sets.includes(c.property));
      own.forEach((c) => openUpTo(c.parent));
      reveal(own.map((c) => c.domElement));
    });
  }
}

// A stage's on/off, e.g. whether erosion is running.
// Returns a function that brings it up to date.
function addSwitch(card: GUI, sw: Switch, root: GUI, changed: () => void) {
  const state = { on: sw.isOn() };
  const box = card.add(state, 'on').name(sw.label).onChange((on: boolean) => {
    sw.set(on);
    changed();
  });
  box.$name.style.fontWeight = '700';
  const mirror = sw.mirror;
  const own = mirror && root.controllersRecursive().find((c) => c.object === mirror.object && c.property === mirror.property);
  own?.listen();
  if (own) {
    box.$name.style.cursor = 'pointer';
    box.$name.title = 'click to find this on the right';
    // The name is the checkbox's label, so stop the click from also toggling it.
    box.$name.addEventListener('click', (e) => {
      e.preventDefault();
      revealController(own);
    });
  }
  return () => {
    state.on = sw.isOn();
    box.updateDisplay();
  };
}

// The input's value at each stop, in one row of small boxes to keep the panel short.
function addStops(card: GUI, m: Mapping) {
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:4px;padding:0 var(--padding) 0 calc(var(--padding) + 16px);height:var(--widget-height);margin:var(--spacing) 0;';
  m.source.stops.forEach((stop, i) => {
    const label = document.createElement('span');
    // Four names do not fit in full; two letters each do, and the tooltip has the rest.
    label.textContent = m.source.stops.length > 2 ? stop.slice(0, 2) : stop;
    label.title = stop;
    label.style.cssText = 'opacity:0.7;flex:none;';
    const box = document.createElement('input');
    box.type = 'number';
    box.min = String(m.range[0]);
    box.max = String(m.range[1]);
    box.step = 'any';
    box.value = String(m.at[i]);
    box.title = `at ${stop}`;
    box.style.cssText =
      'flex:1;min-width:0;height:100%;border:0;padding:0 4px;border-radius:var(--widget-border-radius);' +
      'background:var(--widget-color);color:var(--number-color);font:inherit;';
    box.oninput = () => {
      const v = parseFloat(box.value);
      if (!Number.isNaN(v)) m.at[i] = Math.min(Math.max(v, m.range[0]), m.range[1]);
    };
    row.append(label, box);
  });
  card.$children.appendChild(row);
  return row;
}

// One input: where it comes from, and under it, while connected, its value at each stop.
// Disconnected, the stage's own slider sets it; clicking the name finds that slider.
// Returns a function that brings the rows up to date.
function addInput(card: GUI, input: Input, root: GUI, changed: () => void) {
  const onName = input.mapping?.source.name ?? input.from;
  const choice = { source: onName };
  const dropdown = card.add(choice, 'source', [onName, input.fallback]).name(input.label).onChange((v: string) => {
    input.set(v === onName);
    changed();
    // Now it is set by hand, so show where.
    if (v !== onName) revealController(own);
  });
  // Set apart from the input above, with a stronger name: the second level.
  dropdown.domElement.style.marginTop = '6px';
  dropdown.$name.style.fontWeight = '700';

  // The stage's own control for this in the main GUI, e.g. `cover` in the Clouds folder.
  // For a number, while connected it only shows what the mapping gives.
  const m = input.mapping;
  const at = m ? { object: m.target as object, property: m.key } : input.mirror;
  const own = at && root.controllersRecursive().find((c) => c.object === at.object && c.property === at.property);
  own?.listen();
  if (own) {
    dropdown.$name.style.cursor = 'pointer';
    dropdown.$name.title = 'click to find this on the right';
    dropdown.$name.addEventListener('click', () => revealController(own));
  }

  // The value at each of the source's stops, shown while connected.
  const stops = m && !m.pass && !m.fixed ? addStops(card, m) : undefined;

  return () => {
    const on = input.isOn();
    choice.source = on ? onName : input.fallback;
    dropdown.updateDisplay();
    if (m) own?.enable(!on);
    if (stops) stops.style.display = on ? 'flex' : 'none';
  };
}

// The line between two cards and what it carries: solid with an arrow when all of it is
// connected, dotted when some is, faint and dashed when none. Click to cut or restore all.
// Returns a function that redraws it.
function addConnector(panel: GUI, stages: Stages, from: Node, to: Node, changed: () => void) {
  const carried = stages.inputs.filter((x) => x.node === to && x.from === from);
  const el = document.createElement('div');
  const line = document.createElement('span');
  const head = document.createElement('span');
  const label = document.createElement('span');
  el.append(line, head, label);
  el.style.cssText = 'position:relative;height:36px;cursor:pointer;user-select:none;';
  el.title = 'click to connect or disconnect';
  // A pill, so the text stays readable over the scene behind the gap.
  label.style.cssText =
    'position:absolute;left:48px;top:50%;transform:translateY(-50%);padding:2px 9px;border-radius:10px;' +
    'background:var(--background-color);color:var(--text-color);white-space:nowrap;';
  panel.$children.appendChild(el);

  el.onclick = () => {
    const allOn = carried.every((x) => x.isOn());
    carried.forEach((x) => x.set(!allOn));
    changed();
  };
  return () => {
    const on = carried.filter((x) => x.isOn()).length;
    const style = on === carried.length ? 'solid' : on ? 'dotted' : 'dashed';
    const fade = on ? 1 : 0.5;
    line.style.cssText = `position:absolute;left:26px;top:0;bottom:${on ? 7 : 0}px;border-left:4px ${style} var(--number-color);opacity:${fade};`;
    // Arrowhead into the card below; gone when nothing flows.
    head.style.cssText =
      `position:absolute;left:21px;bottom:0;border-left:7px solid transparent;border-right:7px solid transparent;` +
      `border-top:8px solid var(--number-color);display:${on ? 'block' : 'none'};`;

    label.replaceChildren();
    carried.forEach((x, i) => {
      if (i) label.append(', ');
      const name = document.createElement('span');
      name.textContent = x.label;
      if (!x.isOn()) name.style.cssText = 'text-decoration:line-through;opacity:0.55;';
      label.append(name);
    });
    // With a single thing on the line there is room to say what replaces it.
    if (carried.length === 1 && !on) label.append(` → ${carried[0].fallback}`);
  };
}
