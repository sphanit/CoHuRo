// The page: wires the simulation (sim.js), the 3D view (render.js), the editor windows, speech (speech.js, voice.js)
// and the ROS 2 bridge (ros.js) together.
//
// How it fits together:
//   - `scenario` is the editable scenario (plain JSON). Every edit calls changed(), which rebuilds `sim`, a fresh
//     Sim from t = 0 with the same seed, so a run is always the scenario as shown in the editors.
//   - loop() runs once per animation frame: advance() steps the simulation at a fixed DT (as many steps as the
//     speed setting asks for), then the renderer draws it, interpolated between the last two steps.
//   - Every editor (World, People, Robots, Script, Talk, Results, ROS 2, Help) is a floating window whose content is
//     rebuilt from `scenario` by its pane function (paneWorld, panePeople, ...).
//   - Clicking the floor either selects a robot or person, or applies the active tool (place a region, an
//     obstacle, a robot, waypoints...).
// Entry point: boot(), at the bottom of the file.
import { Sim, DT, normalizeScenario, ROBOT_TYPES, PLANNERS, HUMAN_TASKS, ROBOT_TASKS, registerRobotType,
  parseDialogue, dialogueText, RESPONSES, PHASES } from './sim.js';
import { Voice } from './voice.js';
import { KEYS } from './storage.js';
import { Speech } from './speech.js';
import { buildEnv, ENV_PRESETS, OBSTACLE_TYPES, WORLDS } from './env.js';
import { MODELS, loadManifest, importFiles, loadImported, registerFromRos, forgetImported, modelMeta, instantiate, setBodySensors, bodySensorsSaved } from './urdf.js';
import { ensureWorldMesh, importWorldFile, loadImportedWorlds } from './world.js';
import { SCENARIOS } from './scenarios.js';
import { Renderer } from './render.js';
import { RosLink } from './ros.js';
import { SensorHub, SENSOR_TYPES, normalizeSensor, sensorSummary, sensorTopics, mergedSpec } from './sensors.js';

// ---------- tiny DOM helpers ----------
const $ = s => document.querySelector(s);
// Create a DOM element. props: attributes, plus 'class', 'style' (CSS text), 'value' and on<event> handlers.
// kids: elements or text, nested arrays allowed; null and false are skipped. Example:
//   h('button', { class: 'btn', onclick: go }, 'Start')
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'value') e.value = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
// A labelled form row; several controls share the right-hand column.
const row = (label, ...ctrl) => h('div', { class: 'row' }, h('label', {}, label), ctrl.length > 1 ? h('div', { class: 'row2' }, ...ctrl) : ctrl[0]);
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = (v, d = 2) => v == null || !Number.isFinite(v) ? '–' : v.toFixed(d);
const typeLabel = t => ROBOT_TYPES[t]?.label || (String(t).startsWith('urdf:') ? t.slice(5) + ' (URDF, not loaded)' : t);
// Colours of the people groups in the People window.
const COLORS = ['#3ad1c4', '#ff9f43', '#a78bfa', '#f472b6', '#facc15', '#60a5fa', '#4ade80', '#fb7185'];

const ICON_PLAY = '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5l9 5.5-9 5.5z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="2.5" width="3" height="11" rx=".5"/><rect x="9.5" y="2.5" width="3" height="11" rx=".5"/></svg>';
const ICON_SOUND = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5z" fill="currentColor"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.8a6 6 0 0 1 0 8.4"/></svg>';
const ICON_MUTE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5z" fill="currentColor"/><path d="M11 6l3.5 4M14.5 6L11 10"/></svg>';

// ---------- state ----------
// scenario: the scenario being edited; presetKey: the library key it came from (null once edited from a file or
// JSON); sim: the running Sim; R: the Renderer. running / speed: play state; acc: simulation time owed to the fixed
// step loop; tool: the active click-on-the-floor tool; envKey: the environment the 3D world was last built for;
// results: finished trials for the Results window; loggedEnd: the current trial's end has been recorded.
// selectedGroup / selectedRobotSpec: the group or robot open in its editor (its regions are drawn on the floor).
let scenario = null, presetKey = null, sim = null, R = null;
let running = false, speed = 1, acc = 0, tool = null, envKey = '', rebuildTimer = 0, results = [], loggedEnd = false;
let selectedGroup = null, selectedRobotSpec = null;
const voice = new Voice();  // speech through the speakers
const sensorHub = new SensorHub();  // runs the robots' lidars and schedules their cameras (sensors.js)
const openSensors = new Set();      // robots whose Sensors card is open in the Robots window
let talkDirty = true;        // the Talk window needs refreshing

// A short message at the bottom of the screen.
function toast(text, ms = 4500) {
  const t = h('div', { class: 'toast' }, text); $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}
// Play or pause (an ended trial cannot run until it is restarted).
function setRunning(on) {
  running = on && !(sim && sim.ended);
  $('#playBtn').innerHTML = running ? ICON_PAUSE : ICON_PLAY;
  updateStatus();
}
function updateStatus() {
  const s = $('#status');
  if (sim?.ended) { s.textContent = 'Ended'; s.className = 'chip end'; }
  else if (running) { s.textContent = 'Running'; s.className = 'chip run'; }
  else { s.textContent = 'Paused'; s.className = 'chip pause'; }
}

// ---------- scenario lifecycle ----------
// Load a scenario from the library (SCENARIOS) by key, replacing the whole setup, and start it.
async function loadPreset(key) {
  const p = SCENARIOS.find(s => s.key === key) || SCENARIOS[0];
  presetKey = p.key;
  const { key: _k, ...spec } = clone(p);
  scenario = normalizeScenario(spec);
  $('#scenarioSel').value = presetKey;
  await rebuild(true);
  renderPanes();
  setRunning(true);
}

// Start the scenario again from t = 0: load its world mesh if any, rebuild the 3D world when the environment
// changed (or when forced), then create a new Sim and give it to the renderer. Keeps the play state.
async function rebuild(force) {
  const wasRunning = running;
  const ek = JSON.stringify(scenario.env);
  if (scenario.env.model?.url) {
    try { await ensureWorldMesh(scenario.env.model); }
    catch (e) { toast(`World mesh not loaded: ${e.message}`, 7000); }
  }
  if (force || ek !== envKey) { envKey = ek; await R.setWorld(buildEnv(scenario.env)); }
  R.clearAgents();
  sensorHub.reset();
  voice.stopAll();
  sim = new Sim(scenario);
  sim.audio = true;  // scripted lines last until their audio has played
  talkDirty = true;
  R.sync(sim);
  acc = 0; loggedEnd = false;
  if (!R.selected || R.camMode !== 'orbit') R.selected = sim.robots[0] || null;
  updateRegions();
  setRunning(wasRunning);
}
// Call after any edit: rebuilds after a short pause (so typing in a field doesn't rebuild on every key).
// structural: the edit changes what the editors show (e.g. a new group), so the windows are redrawn too.
function changed(structural) {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(async () => { await rebuild(false); if (structural) renderPanes(); }, 220);
}

// ---------- region overlays for the item being edited ----------
// Draw the spawn, goal, area and waypoint regions of the group or robot being edited, plus waypoints being drawn.
function updateRegions() {
  const list = [];
  const g = scenario.humans.find(x => x.id === selectedGroup);
  if (g) {
    if (g.spawn) list.push({ reg: g.spawn, color: 0x60a5fa });
    if (g.goal) list.push({ reg: g.goal, color: 0x4ade80 });
    if (g.at) list.push({ reg: { r: 0.4, ...g.at }, color: 0xff9f43 });
    if (g.exit) list.push({ reg: g.exit, color: 0xf472b6 });
    if (g.area) list.push({ reg: g.area, color: 0xa78bfa });
    if (g.waypoints?.length) list.push({ reg: { x: g.waypoints[0][0], z: g.waypoints[0][1], r: 0.25, path: g.waypoints, loop: true }, color: 0xfacc15 });
  }
  const r = scenario.robots.find(x => x.id === selectedRobotSpec);
  if (r) {
    if (r.start) list.push({ reg: { x: r.start.x, z: r.start.z, r: 0.35 }, color: 0x60a5fa });
    if (r.goal) list.push({ reg: { x: r.goal.x, z: r.goal.z, r: 0.35 }, color: 0x4ade80 });
    if (r.waypoints?.length) list.push({ reg: { x: r.waypoints[0][0], z: r.waypoints[0][1], r: 0.25, path: r.waypoints, loop: true }, color: 0xfacc15 });
  }
  if (tool?.kind === 'waypoints' && tool.pts.length) list.push({ reg: { x: tool.pts[0][0], z: tool.pts[0][1], r: 0.25, path: tool.pts }, color: 0xfacc15 });
  R.setRegions(list);
}

// ---------- tools (click on the floor) ----------
// Make t the active tool (null = none) and show its hint. Tools: region, pose, waypoints, obstacle, erase,
// addRobot, addGroup; each is applied by applyTool when the floor is clicked.
function setTool(t, hint) {
  tool = t;
  const el = $('#hint');
  if (t) { el.hidden = false; el.textContent = hint + ' · Esc to cancel'; } else el.hidden = true;
  if (t?.kind === 'obstacle') R.setGhost(t.type, { ...OBSTACLE_TYPES[t.type], type: t.type, x: 0, z: 0, rot: t.rot || 0, shape: OBSTACLE_TYPES[t.type].shape });
  else R.setGhost(null);
  updateRegions();
}
// Before the first obstacle edit, copy the preset's furniture into the scenario, so it can be edited one by one.
function materializeObstacles() {
  if (scenario.env.props === false) return;
  const e = buildEnv(scenario.env);
  scenario.env.obstacles = e.obstacles.filter(o => !o.auto && !o.level && !o.levels).map(o => {   // (level 0's own; other floors keep theirs in env.levels)
    const r = { type: o.type, x: +o.x.toFixed(2), z: +o.z.toFixed(2) }, T = OBSTACLE_TYPES[o.type];
    if (o.rot) r.rot = o.rot;
    // keep sizes that differ from the type's (custom layouts size their walls and furniture), and labels
    if (o.shape === 'circle' && o.r !== T?.r) r.r = o.r;
    if (o.shape === 'box') { if (o.w !== T?.w) r.w = o.w; if (o.d !== T?.d) r.d = o.d; }
    if (o.label != null) r.label = o.label;
    if (o.down) r.down = true;
    for (const k of ['id', 'h', 'double', 'style']) if (o[k] != null) r[k] = o[k];
    for (const k of ['fixed', 'leaf', 'swing', 'hinge', 'partial']) if (o[k] != null) r[k] = o[k];
    if (o.type === 'door') r.open = o.open === 1 ? true : o.open || false;
    return r;
  });
  scenario.env.props = false;
}
// A click on the floor at p = {x, z} with the active tool.
function applyTool(p) {
  const t = tool; if (!t) return;
  const x = +p.x.toFixed(2), z = +p.z.toFixed(2);
  // On a world with several floors, what is placed goes on the floor being viewed (View → Floor).
  const lv = R.viewLevel != null && R.env?.floors?.length > 1 ? R.viewLevel : 0, L = lv ? { level: lv } : {};
  if (t.kind === 'region') {
    const prev = t.obj[t.key] || {};
    t.obj[t.key] = t.key === 'at' ? { x, z, r: prev.r ?? 0, ...L } : { ...(prev.w != null ? { w: prev.w, d: prev.d } : { r: prev.r ?? (t.defR ?? 1) }), x, z, ...L };
    setTool(null); changed(true); return;
  }
  if (t.kind === 'pose') {
    const prev = t.obj[t.key] || {};
    t.obj[t.key] = t.key === 'start' ? { x, z, yaw: prev.yaw ?? 0, ...L } : { x, z, ...L };
    if (t.key === 'goal' && t.obj.task === 'idle') t.obj.task = 'goto';
    setTool(null); changed(true); return;
  }
  if (t.kind === 'waypoints') { t.pts.push([x, z]); setTool(t, `Waypoint ${t.pts.length} added. Click to add more, Enter to finish`); return; }
  const floorList = () => lv ? (scenario.env.levels?.find(f => (f.level | 0) === lv)?.obstacles ?? []) : scenario.env.obstacles;
  if (t.kind === 'obstacle') {
    materializeObstacles();
    const o = { type: t.type, x, z }; if (t.rot) o.rot = t.rot;
    const F = lv && scenario.env.levels?.find(f => (f.level | 0) === lv); if (F) (F.obstacles ??= []).push(o); else scenario.env.obstacles.push(o);
    changed(true); return;
  }
  if (t.kind === 'erase') {
    materializeObstacles();
    let bi = -1, bd = 1.5; const list = floorList();
    list.forEach((o, i) => { const d = Math.hypot(o.x - x, o.z - z); if (d < bd) { bd = d; bi = i; } });
    if (bi >= 0) { list.splice(bi, 1); changed(true); } else toast('No obstacle within 1.5 m of that point.');
    return;
  }
  if (t.kind === 'addRobot') {
    const id = uniqueId('r', scenario.robots.map(r => r.id));
    const b = buildEnv(scenario.env).bounds;
    const type = t.type || 'delivery', T = ROBOT_TYPES[type] || {};
    scenario.robots.push({ id, type, planner: 'dwa_social', task: 'goto', maxSpeed: T.vmax, start: { x, z, yaw: 0 }, goal: { x: +(b[0] + b[2] - x).toFixed(2), z: +(b[1] + b[3] - z).toFixed(2) } });
    selectedRobotSpec = id; setTool(null); changed(true); return;
  }
  if (t.kind === 'addGroup') {
    const id = uniqueId('p', scenario.humans.map(g => g.id));
    scenario.humans.push({ id, task: 'wander', count: 5, spawn: { x, z, r: 2 }, speed: [0.9, 1.3], awareness: 0.7 });
    selectedGroup = id; setTool(null); changed(true); return;
  }
}
// Enter, Esc or a double click: store the drawn waypoints and switch the group or robot to its patrol task.
function finishWaypoints() {
  if (tool?.kind !== 'waypoints') return;
  const t = tool;
  if (t.pts.length) { t.obj.waypoints = t.pts; if (t.obj.task !== 'patrol') t.obj.task = 'patrol'; }
  setTool(null); changed(true);
}
const uniqueId = (p, ids) => { let i = 1; while (ids.includes(p + i)) i++; return p + i; };

// ---------- bound controls ----------
// Form controls bound to a field of a scenario object: editing the control writes obj[key] and calls changed().
//   num     number input (o.idx edits one element of an array field, e.g. speed[0]; empty deletes the field)
//   sel     dropdown from an { value: label } object
//   slider  range input with its value shown beside it
let uid = 0;
function num(obj, key, o = {}) {
  const id = o.id || 'n' + (uid++);
  const get = () => o.idx != null ? obj[key]?.[o.idx] : obj[key];
  return h('input', {
    class: 'f', type: 'number', id, step: o.step ?? 0.1, min: o.min, max: o.max, value: get() ?? '', placeholder: o.ph || '',
    oninput: e => {
      const v = e.target.value === '' ? null : +e.target.value;
      if (o.idx != null) { obj[key] ??= [0, 0]; obj[key][o.idx] = v ?? 0; }
      else if (v == null) delete obj[key]; else obj[key] = v;
      (o.onchange || (() => changed(o.structural)))();
    },
  });
}
function sel(obj, key, options, o = {}) {
  const s = h('select', { class: 'f', id: o.id || 's' + (uid++) }, Object.entries(options).map(([v, l]) => h('option', { value: v }, l)));
  s.value = obj[key] ?? Object.keys(options)[0];
  s.addEventListener('change', e => { obj[key] = e.target.value; (o.onchange || (() => changed(o.structural ?? true)))(); });
  return s;
}
function slider(obj, key, o = {}) {
  const out = h('span', { style: 'font:12px var(--font-data);min-width:34px;text-align:right' }, fmt(obj[key] ?? o.def ?? 0, o.d ?? 2));
  const r = h('input', { type: 'range', id: o.id || 'r' + (uid++), min: o.min ?? 0, max: o.max ?? 1, step: o.step ?? 0.05, value: obj[key] ?? o.def ?? 0,
    oninput: e => { obj[key] = +e.target.value; out.textContent = fmt(+e.target.value, o.d ?? 2); changed(false); } });
  return h('div', { style: 'display:flex;gap:8px;align-items:center' }, r, out);
}
// Editor row for a region or pose (spawn, goal, start...): its fields, a Pick button that places it with a click
// on the floor, and × to clear it when optional.
function regionRow(label, obj, key, color, o = {}) {
  const reg = obj[key];
  const pick = h('button', { class: 'btn sm', onclick: () => { if (o.kind === 'pose') setTool({ kind: 'pose', obj, key }, `Click the floor to set ${label.toLowerCase()}`); else setTool({ kind: 'region', obj, key, defR: o.defR }, `Click the floor to place ${label.toLowerCase()}`); } }, 'Pick');
  const sw = h('span', { class: 'dot', style: `background:${color}` });
  if (!reg) return row(h('span', {}, label), h('div', { class: 'btns', style: 'align-items:center' }, sw, h('span', { class: 'sub' }, o.none || 'Anywhere'), pick));
  const fields = [num(reg, 'x', { step: 0.5, onchange: () => changed(false) }), num(reg, 'z', { step: 0.5, onchange: () => changed(false) })];
  if (o.kind === 'pose' && key === 'start') fields.push(num(reg, 'yaw', { step: 15, ph: 'yaw°', onchange: () => changed(false) }));
  else if (o.kind !== 'pose' && key !== 'at') fields.push(reg.w != null ? num(reg, 'w', { step: 0.5, min: 0 }) : num(reg, 'r', { step: 0.25, min: 0, ph: 'radius' }));
  if (o.kind !== 'pose' && reg.w != null) fields.push(num(reg, 'd', { step: 0.5, min: 0 }));
  const clear = o.optional ? h('button', { class: 'btn sm', title: 'Clear', onclick: () => { delete obj[key]; changed(true); } }, '×') : null;
  return h('div', { style: 'display:grid;gap:4px' },
    h('div', { style: 'display:flex;align-items:center;gap:6px' }, sw, h('span', { class: 'sub', style: 'flex:1' }, label + (o.kind === 'pose' ? '' : reg.w != null ? '  (x, z, w, d)' : '  (x, z, radius)')), pick, clear),
    h('div', { style: `display:grid;grid-template-columns:repeat(${fields.length},1fr);gap:6px` }, fields));
}

// Conversation settings of a person group or a robot (scenario field `interaction`), kept out of the JSON until used.
function talkSettings(o, kind) {
  const ix = o.interaction || {};
  const set = (k, v) => {
    o.interaction ??= {};
    if (v == null || v === '') delete o.interaction[k]; else o.interaction[k] = v;
    if (!Object.keys(o.interaction).length) delete o.interaction;
    changed(false);
  };
  const pick = (opts, v, on) => { const s = h('select', { class: 'f' }, Object.entries(opts).map(([k, l]) => h('option', { value: k }, l))); s.value = v; s.onchange = () => on(s.value); return s; };
  const range = (v, on) => {
    const out = h('span', { style: 'font:12px var(--font-data);min-width:34px;text-align:right' }, fmt(v));
    return h('div', { style: 'display:flex;gap:8px;align-items:center' }, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: v, oninput: e => { out.textContent = fmt(+e.target.value); on(+e.target.value); } }), out);
  };
  const rows = [];
  if (kind === 'human') {
    rows.push(row('Answers a robot', pick(RESPONSES, ix.respond ?? 'random', v => set('respond', v === 'random' ? null : v))));
    rows.push(row('Accept chance', range(ix.accept ?? 0.75, v => set('accept', v))));
  }
  rows.push(row('Starts talking', range(ix.initiate ?? 0, v => set('initiate', v || null))),
    row('Within (m)', h('input', { class: 'f', type: 'number', step: 0.5, min: 0.5, value: ix.range ?? '', placeholder: '3', oninput: e => set('range', e.target.value === '' ? null : +e.target.value) })));
  const alts = Array.isArray(ix.dialogue) && ix.dialogue.length > 1 && ix.dialogue.every(x => Array.isArray(x) || (typeof x === 'string' && x.includes('\n')));
  if (alts) rows.push(h('p', { class: 'note' }, `${ix.dialogue.length} alternative dialogues, one picked per conversation. Edit them in the scenario JSON (Script window).`));
  else rows.push(h('div', { style: 'display:grid;gap:4px' }, h('label', { class: 'sub' }, 'Dialogue (one turn per line)'),
    h('textarea', { class: 'f dlg', spellcheck: 'false', placeholder: kind === 'human' ? 'H: Excuse me, where is the exit?\nR: Straight ahead, on the left.\nH: Thank you!' : 'R: Hello! Can I help you?\nH: [wait 15]\nR: Have a nice day.',
      onchange: e => { const t = dialogueText(e.target.value); set('dialogue', t ? t.split('\n') : null); } }, dialogueText(ix.dialogue))));
  if (kind === 'human') rows.push(row('Says when declining', h('input', { class: 'f', value: typeof ix.decline === 'string' ? ix.decline : '', placeholder: 'Sorry, not now.', onchange: e => set('decline', e.target.value.trim() || null) })));
  const on = ix.initiate > 0 || ix.dialogue || ix.respond;
  return h('details', { class: 'card' },
    h('summary', {}, h('span', { class: 'dot', style: 'background:var(--talk)' }), h('span', { class: 'meta', style: 'color:var(--fg)' }, 'Conversations'),
      h('span', { class: 'meta', style: 'text-align:right' }, on ? [ix.respond && RESPONSES[ix.respond] ? 'answers: ' + ix.respond : '', ix.initiate > 0 ? `starts ${Math.round(ix.initiate * 100)}%` : '', ix.dialogue ? 'scripted' : ''].filter(Boolean).join(' · ') : 'defaults')),
    h('div', { class: 'body' }, rows,
      h('p', { class: 'note' }, kind === 'human'
        ? 'How these people answer a robot that asks to talk, how often they start a conversation with a robot that comes within range, and what they say (spoken with text to speech). R: is the robot, H: the person; "R: [wait 15]" waits up to 15 s for the robot to say something from ROS or the Talk window.'
        : 'How often this robot starts a conversation with someone who comes within range, and its default dialogue (a person group\'s dialogue comes first).')));
}

// ---------- panes ----------
// Redraw every editor window from the scenario.
function renderPanes() { paneWorld(); panePeople(); paneRobots(); paneScript(); paneResults(); paneRos(); paneTalk(); if (isOpen('library')) paneLibrary(); if (isOpen('camera')) paneCamera(); }

// The World window holds the whole scenario setup: run settings, environment, obstacles and the library.
function scenarioSection() {
  return [
    h('div', { style: 'display:grid;gap:4px' }, h('h3', {}, 'Scenario'),
      h('input', { class: 'f', id: 'scName', value: scenario.name, oninput: e => { scenario.name = e.target.value; } , style: 'font:600 16px var(--font-head);letter-spacing:.02em' }),
      h('textarea', { class: 'f', id: 'scDesc', style: 'min-height:56px;font:13px var(--font-ui);white-space:normal', oninput: e => { scenario.description = e.target.value; } }, scenario.description || '')),
    row('Random seed', h('div', { style: 'display:flex;gap:6px' }, num(scenario, 'seed', { step: 1, id: 'scSeed' }), h('button', { class: 'btn sm', onclick: () => { scenario.seed = (Math.random() * 1e6) | 0; paneWorld(); changed(false); } }, 'New'))),
    row('Duration (s)', num(scenario, 'duration', { step: 5, min: 0, ph: 'no limit', id: 'scDur' })),
    row('End when done', (() => { const c = h('input', { type: 'checkbox', id: 'scEnd' }); c.checked = scenario.endWhenDone !== false; c.onchange = () => { scenario.endWhenDone = c.checked; changed(false); }; return h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted)' }, c, 'Stop when every robot has reached its goal'); })()),
    h('p', { class: 'note' }, 'Edits restart the scenario from t = 0 with the same seed, so runs stay reproducible.'),
  ];
}
// Help → Scenario library: a read-only overview. Loading is left to the scenario picker in the play controls,
// so browsing never replaces what you are working on.
function paneLibrary() {
  const p = $('[data-pane="library"]'); if (!p) return; p.replaceChildren();
  const ENV = Object.fromEntries(Object.entries(ENV_PRESETS).map(([k, v]) => [k, v.label]));
  p.append(
    h('p', { class: 'sub' }, 'The built-in scenarios. To load one, pick it from the scenario list in the play controls. Loading replaces the whole setup: world, people, robots and script.'),
    ...SCENARIOS.map(sc => {
      const people = (sc.humans || []).reduce((n, g) => n + (g.count || 1), 0), robots = (sc.robots || []).length;
      const place = sc.env?.model ? 'imported world' : (ENV[sc.env?.preset] || sc.env?.preset || '');
      const facts = [place, `${people} ${people === 1 ? 'person' : 'people'}`, `${robots} ${robots === 1 ? 'robot' : 'robots'}`, sc.duration ? `${sc.duration} s` : 'no time limit'].filter(Boolean);
      return h('div', { class: 'preset' + (sc.key === presetKey ? ' cur' : ''), style: 'cursor:default' },
        h('b', {}, sc.name), h('span', {}, sc.description), h('span', { style: 'font:11.5px var(--font-data)' }, facts.join(' · ')));
    }));
}

// Switch to a built-in place, or to a world from worlds/index.json ('world:<key>').
function setPlace(v) {
  const env = scenario.env;
  if (v.startsWith('world:')) { const w = WORLDS.find(x => 'world:' + x.key === v); scenario.env = clone(w.env); }
  else { env.preset = v; env.lighting = v === 'custom' ? 'bright' : ENV_PRESETS[v].lighting[0]; delete env.obstacles; env.props = true; delete env.model; delete env.walk; }
  changed(true);
}
function lightingOptions(env) {
  if (env.preset !== 'custom') return (ENV_PRESETS[env.preset] || ENV_PRESETS.plaza).lighting;
  return (sim?.env || buildEnv(env)).outdoor ? ['day', 'sunset', 'overcast', 'night'] : ['bright', 'warm', 'dim'];
}
// The World window: scenario settings, place, lighting, place-specific sizes, floor, and the obstacle palette.
function paneWorld() {
  const p = $('[data-pane="world"]'); p.replaceChildren();
  const env = scenario.env;
  const envOpts = Object.fromEntries([...Object.entries(ENV_PRESETS).map(([k, v]) => [k, v.label]), ...WORLDS.map(w => ['world:' + w.key, '★ ' + (w.label || w.key)])]);
  const lightList = lightingOptions(env);
  const lights = Object.fromEntries(lightList.map(l => [l, l[0].toUpperCase() + l.slice(1)]));
  const pick = { v: env.preset };
  const items = [
    ...scenarioSection(),
    h('h3', {}, 'Environment'),
    row('Place', sel(pick, 'v', envOpts, { id: 'envPreset', onchange: () => setPlace(pick.v) })),
    row('Lighting', sel(env, 'lighting', lights, { id: 'envLight' })),
  ];
  if (env.preset === 'custom') items.push(...customWorldEditor(env));
  if (env.preset === 'corridor') {
    items.push(row('Layout', sel(env, 'layout', { straight: 'Straight', L: 'L corner', T: 'T junction', cross: 'Crossroads' }, { id: 'envLayout' })));
    items.push(row('Width (m)', slider(env, 'width', { min: 1.6, max: 5, step: 0.1, def: 3, d: 1 })));
  }
  if (env.preset === 'doorway') items.push(row('Door width (m)', slider(env, 'doorWidth', { min: 0.7, max: 2.5, step: 0.05, def: 1.2 })));
  if (env.preset === 'plaza') items.push(row('Size (m)', num(env, 'size', { idx: 0, step: 2, min: 10, ph: '30' }), num(env, 'size', { idx: 1, step: 2, min: 8, ph: '20' })));
  const floorOpts = { '': 'Default', paving: 'Stone paving', concrete: 'Concrete', tiles: 'Polished tiles', vinyl: 'Vinyl', carpet: 'Carpet tiles', wood: 'Oak boards' };
  items.push(row('Floor', sel(env, 'floor', floorOpts, { id: 'envFloor', onchange: () => { if (!env.floor) delete env.floor; changed(true); } })));
  const props = h('input', { type: 'checkbox', id: 'envProps' }); props.checked = env.props !== false;
  props.onchange = () => { env.props = props.checked; if (props.checked) delete env.obstacles; changed(true); };
  if (env.preset !== 'custom') items.push(row('Furniture', h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted)' }, props, 'Use the preset layout')));

  const rot = { v: 0 };
  items.push(h('h3', {}, 'Obstacles'),
    h('p', { class: 'sub' }, 'Pick a type, then click the floor to place it. Every placed item becomes part of the scenario.'),
    h('div', { class: 'palette' }, Object.entries(OBSTACLE_TYPES).filter(([, v]) => !v.internal).map(([k, v]) =>
      h('button', { class: 'btn' + (tool?.kind === 'obstacle' && tool.type === k ? ' on' : ''), onclick: () => setTool({ kind: 'obstacle', type: k, rot: rot.v }, `Click to place: ${v.label}`) }, v.label))),
    row('Rotation', sel(rot, 'v', { 0: '0°', 45: '45°', 90: '90°', 135: '135°' }, { onchange: () => { rot.v = +rot.v; if (tool?.kind === 'obstacle') setTool({ ...tool, rot: rot.v }, 'Click to place'); } })),
    h('div', { class: 'btns' },
      h('button', { class: 'btn danger', onclick: () => setTool({ kind: 'erase' }, 'Click near an obstacle to remove it') }, 'Remove by clicking'),
      h('button', { class: 'btn', onclick: () => { materializeObstacles(); scenario.env.obstacles = []; changed(true); } }, 'Clear all')),
    h('p', { class: 'sub' }, `${sim ? sim.env.obstacles.length : 0} obstacles in the scene.`));
  p.append(...items);
}

function groupMeta(g) { return `${HUMAN_TASKS[g.task]?.split(' (')[0] || g.task} · ${g.count} ${g.count === 1 ? 'person' : 'people'}`; }

// The People window: one card per group, showing only the settings that apply to its task.
function panePeople() {
  const p = $('[data-pane="people"]'); p.replaceChildren();
  p.append(h('div', { class: 'btns' },
    h('button', { class: 'btn accent', onclick: () => setTool({ kind: 'addGroup' }, 'Click the floor where the new group should appear') }, '+ Add group'),
    h('span', { class: 'sub', style: 'align-self:center' }, `${sim ? sim.humans.length : 0} people in total`)));
  if (!scenario.humans.length) p.append(h('p', { class: 'sub' }, 'No people yet. Add a group, then choose what its members do.'));
  scenario.humans.forEach((g, gi) => {
    const color = COLORS[gi % COLORS.length];
    const d = h('details', { class: 'card', open: selectedGroup === g.id ? true : null, ontoggle: e => { if (e.target.open) { selectedGroup = g.id; updateRegions(); } else if (selectedGroup === g.id) { selectedGroup = null; updateRegions(); } } },
      h('summary', {}, h('span', { class: 'dot', style: `background:${color}` }), h('span', { class: 'id' }, g.id), h('span', { class: 'meta' }, groupMeta(g))));
    const b = h('div', { class: 'body' });
    b.append(row('Task', sel(g, 'task', HUMAN_TASKS, { onchange: () => { if (g.task === 'chat') g.groupSize = Math.max(2, g.groupSize || 3); changed(true); } })));
    b.append(row('People', num(g, 'count', { step: 1, min: 0, max: 120, structural: true })));
    if (g.task !== 'chat' && g.task !== 'queue' && g.task !== 'stand' && g.task !== 'sit')
      b.append(row('Speed (m/s)', num(g, 'speed', { idx: 0, step: 0.1, min: 0.2 }), num(g, 'speed', { idx: 1, step: 0.1, min: 0.2 })));
    if (['wander', 'goto', 'flow', 'patrol', 'chat'].includes(g.task)) b.append(row(g.task === 'chat' ? 'Circle size' : 'Walk together', num(g, 'groupSize', { step: 1, min: 1, max: 6, structural: true })));
    b.append(row('Robot awareness', slider(g, 'awareness', { def: 0.7 })));
    b.append(row('On their phone', slider(g, 'distracted', { def: 0 })));
    if (g.task !== 'sit') b.append(row('Carrying boxes', slider(g, 'carry', { def: 0 })), row('Walking frames', slider(g, 'walker', { def: 0 })));
    b.append(row('Appearance', sel(g, 'model', { mixed: 'Mixed', man: 'Men', woman: 'Women', child: 'Children', elder: 'Older people', family: 'Families (an adult with children)', xbot: 'Mannequins' })));
    b.append(row('Starts at (s)', num(g, 'startTime', { step: 0.5, min: 0 })));
    if (g.task === 'flow' || g.task === 'goto') b.append(row('Stagger (s)', num(g, 'interval', { step: 0.5, min: 0, ph: '0' })));
    if (g.task === 'goto') b.append(row('On arrival', sel(g, 'then', { stand: 'Stand still', return: 'Walk back and forth', loop: 'Respawn and repeat', despawn: 'Disappear' })));
    if (g.task === 'wander') b.append(row('Pause (s)', num(g, 'pause', { idx: 0, step: 0.5, min: 0 }), num(g, 'pause', { idx: 1, step: 0.5, min: 0 })));
    if (g.task === 'chat') b.append(regionRow('Circle centre', g, 'at', '#ff9f43', { none: 'Random spot' , optional: true }));
    else if (g.task === 'sit') b.append(regionRow('Seats in', g, 'area', '#a78bfa', { optional: true, none: 'Any desk, table or bench', defR: 4 }));
    else if (g.task === 'queue') {
      b.append(regionRow('Queue head', g, 'at', '#ff9f43'));
      b.append(row('Direction (°)', num(g, 'dir', { step: 15, ph: '0' })), row('Service time (s)', num(g, 'serviceTime', { step: 1, min: 1, ph: '6' })));
      b.append(regionRow('Exit', g, 'exit', '#f472b6', { optional: true, none: 'Beside the counter', defR: 1.5 }));
    } else b.append(regionRow('Spawn', g, 'spawn', '#60a5fa', { optional: true, defR: 1.5 }));
    if (g.task === 'goto' || g.task === 'flow') b.append(regionRow('Goal', g, 'goal', '#4ade80', { optional: true, defR: 1 }));
    if (g.task === 'wander') b.append(regionRow('Wander area', g, 'area', '#a78bfa', { optional: true, none: 'Whole map', defR: 4 }));
    if (g.task === 'patrol') b.append(row('Waypoints', h('div', { class: 'btns' }, h('span', { class: 'sub' }, `${g.waypoints?.length || 0} points`),
      h('button', { class: 'btn sm', onclick: () => { selectedGroup = g.id; setTool({ kind: 'waypoints', obj: g, pts: [] }, 'Click to add waypoints, Enter to finish'); } }, 'Draw'))));
    if (g.task === 'followRobot') b.append(row('Follows robot', sel(g, 'robot', Object.fromEntries(scenario.robots.map(r => [r.id, r.id])))));
    b.append(talkSettings(g, 'human'));
    b.append(h('div', { class: 'btns' },
      h('button', { class: 'btn sm', onclick: () => { const c = clone(g); c.id = uniqueId(g.id.replace(/\d+$/, '') || 'p', scenario.humans.map(x => x.id)); scenario.humans.splice(gi + 1, 0, c); changed(true); } }, 'Duplicate'),
      h('button', { class: 'btn sm danger', onclick: () => { scenario.humans.splice(gi, 1); changed(true); } }, 'Delete group')));
    d.append(b); p.append(d);
  });
}

// Custom layouts: walkable rectangles (+ walls), and/or an imported mesh sliced into an occupancy grid.
function customWorldEditor(env) {
  const out = [];
  const chk = (key, label, def) => { const c = h('input', { type: 'checkbox' }); c.checked = env[key] ?? def; c.onchange = () => { env[key] = c.checked; changed(true); }; return h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted)' }, c, label); };
  out.push(row('Setting', chk('outdoor', 'Outdoors (sky, city)', false)), row('Walls', chk('walls', 'Walls around the walkable area', !env.model)));
  if (!env.outdoor) out.push(row('Ceiling (m)', num(env, 'ceiling', { step: 0.1, min: 2, ph: '3' })));
  out.push(h('h3', {}, 'World mesh'));
  if (env.model) {
    const m = env.model;
    out.push(h('div', { class: 'card', style: 'padding:9px 10px;display:grid;gap:6px' },
      h('div', { style: 'font:12px var(--font-data);word-break:break-all' }, m.url),
      row('Scale', num(m, 'scale', { step: 0.1, min: 0.001, ph: '1' })), row('Rotation (°)', num(m, 'rotation', { step: 15, ph: '0' })),
      row('Position x, z', num(m, 'position', { idx: 0, step: 0.5, ph: '0' }), num(m, 'position', { idx: 2, step: 0.5, ph: '0' })),
      row('Axes', (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!m.zUp; c.onchange = () => { m.zUp = c.checked; changed(true); }; return h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted)' }, c, 'Z is up (CAD, STL, ROS meshes)'); })()),
      h('div', { class: 'btns' }, h('button', { class: 'btn sm danger', onclick: () => { delete env.model; changed(true); } }, 'Remove mesh'))));
    out.push(h('p', { class: 'note' }, 'Everything between 0.1 m and 1.8 m above the mesh floor becomes an obstacle for people and robots.'));
  } else {
    const path = { v: '' };
    out.push(h('div', { class: 'btns' }, h('button', { class: 'btn accent', onclick: () => pickFiles(false, onWorldFile, '.glb,.gltf,.obj,.stl') }, 'Import mesh…')),
      row('Or a file path', h('div', { style: 'display:flex;gap:6px' }, h('input', { class: 'f', placeholder: 'worlds/my_lab.glb', oninput: e => path.v = e.target.value.trim() }),
        h('button', { class: 'btn sm', onclick: () => { if (path.v) { env.model = { url: path.v, scale: 1 }; delete env.walk; changed(true); } } }, 'Use'))),
      h('p', { class: 'sub' }, 'GLB/glTF (Y up), OBJ or STL. A path is relative to the simulator page, e.g. a file you put in web/worlds/.'));
  }
  out.push(h('h3', {}, 'Walkable area'));
  const rects = env.walk || [];
  if (!rects.length) out.push(h('p', { class: 'sub' }, env.model ? 'Using the mesh footprint. Add rectangles to restrict it.' : 'Using a default 20 × 16 m room.'));
  rects.forEach((r, i) => out.push(h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr) auto;gap:4px' },
    ...[0, 1, 2, 3].map(k => num(r, k, { step: 0.5, ph: ['x min', 'z min', 'x max', 'z max'][k] })),
    h('button', { class: 'btn sm danger', title: 'Remove', onclick: () => { rects.splice(i, 1); if (!rects.length) delete env.walk; changed(true); } }, '×'))));
  out.push(h('div', { class: 'btns' }, h('button', { class: 'btn sm', onclick: () => { env.walk = [...rects, rects.length ? [rects.at(-1)[2], rects.at(-1)[1], rects.at(-1)[2] + 6, rects.at(-1)[1] + 3] : [-10, -8, 10, 8]]; changed(true); } }, '+ Rectangle')),
    h('p', { class: 'sub' }, 'Rectangles are [x min, z min, x max, z max] in metres. Their union is where people and robots can go; overlapping rectangles join into one space.'));
  return out;
}

// Make a loaded URDF model available as robot type 'urdf:<name>'.
// Build a URDF body's 3D model and make it a body type (the Body list of a robot). A body that can't be built keeps
// the reason in rec.error, shown on its card under Robot bodies.
async function buildBody(rec) {
  try { if (!rec.meta?.radius) await instantiate(rec.name); }
  catch (e) { rec.error = e?.message || String(e); console.warn('URDF not built', rec.name, e); return false; }
  rec.error = null; registerUrdfType(rec); return true;
}
function registerUrdfType(rec) {
  registerRobotType('urdf:' + rec.name, { label: rec.label || rec.name + ' (URDF)', r: rec.meta?.radius ?? 0.3, vmax: rec.maxSpeed ?? 0.8, urdf: rec.name,
    sensors: rec.sensors, tf: rec.tf, scanFrame: rec.scanFrame, lift: rec.meta?.lift ?? 0, h: rec.meta?.height });
}
const SOURCE = { manifest: ['Bundled', 'run'], import: ['Imported', 'pause'], ros: ['From ROS', 'run'] };
// The list of robot bodies (built in and URDF) under the Robots window, with the URDF import buttons.
function robotBodies() {
  const out = [h('h3', {}, 'Robot bodies')];
  const builtIn = Object.entries(ROBOT_TYPES).filter(([k]) => !k.startsWith('urdf:'));
  out.push(h('div', { class: 'sub' }, 'Built in: ' + builtIn.map(([, v]) => v.label).join(', ') + '.'));
  for (const rec of MODELS.values()) {
    const key = 'urdf:' + rec.name, m = rec.meta || {};
    out.push(h('div', { class: 'card', style: 'padding:9px 10px;display:grid;gap:6px' },
      h('div', { style: 'display:flex;gap:8px;align-items:center' }, h('b', { style: 'font:600 14px var(--font-head)' }, rec.label || rec.name), h('span', { class: 'chip ' + SOURCE[rec.source][1], style: 'margin-left:auto' }, SOURCE[rec.source][0])),
      h('div', { style: 'font:11.5px/1.6 var(--font-data);color:var(--muted)' }, `type "${key}" · footprint r ${m.radius ?? '?'} m · height ${m.height ?? '?'} m · ${(m.wheels || []).length} drive wheels · root link ${rec.rootLink}`),
      h('div', { style: 'font:11.5px/1.6 var(--font-data);color:var(--muted)' }, rec.sensors?.length
        ? (bodySensorsSaved(rec.name) ? 'sensors (saved in the Robots window): ' : 'sensors: ') + rec.sensors.map(s => `${s.id} (${s.model || SENSOR_TYPES[s.type]})`).join(', ') : 'no sensors found in the URDF: robots of this body get a default 2D lidar'),
      rec.error ? h('p', { class: 'note', style: 'border-color:var(--bad)' }, `Not available as a body: its 3D model could not be built (${rec.error}). Check that the files its URDF names (meshes) are where package:// paths point, then reload the page.`) : null,
      rec.replaces ? h('p', { class: 'note' }, `Imported in this browser, so it replaces the bundled "${rec.replaces}". Forget it to use the bundled one.`) : null,
      rec.missing?.length ? h('p', { class: 'note', style: 'border-color:var(--warn)' }, 'Missing files: ' + rec.missing.join(', ')) : null,
      ...(rec.warnings || []).map(w => h('p', { class: 'note', style: 'border-color:var(--warn)' }, w)),
      h('div', { class: 'btns' }, rec.error ? null : h('button', { class: 'btn sm accent', onclick: () => setTool({ kind: 'addRobot', type: key }, `Click the floor to place a ${rec.label || rec.name}`) }, 'Add to scenario'),
        rec.source === 'import' ? h('button', { class: 'btn sm danger', onclick: async () => {
          await forgetImported(rec.name); delete ROBOT_TYPES[key];
          const b = bundledModels.get(rec.name);   // the bundled body of that name comes back
          if (b) { MODELS.set(b.name, b); await buildBody(b); }
          paneRobots();
        } }, 'Forget') : null)));
  }
  out.push(h('div', { class: 'btns' },
    h('button', { class: 'btn', onclick: () => pickFiles(true, onUrdfFiles) }, 'Import URDF folder…'),
    h('button', { class: 'btn', onclick: () => pickFiles(false, onUrdfFiles, '.urdf,.xacro,.stl,.dae,.obj,.glb,.gltf,.png,.jpg,.jpeg') }, 'Import files…')),
    h('p', { class: 'sub' }, 'Pick the robot\'s description package folder (or the .urdf plus its meshes). package:// paths are matched to the files you pick. Plain URDF and simple xacro (args, properties) work; expand macros first with xacro. Imported robots stay in this browser.'));
  return out;
}

// The Robots window: one card per robot (body, planner, task, limits, social settings, start / goal).
// The Sensors card of a robot in the Robots window. Until customised, a robot uses its body's sensors (found in its
// URDF, or a default 2D lidar) and the card lists them. "Customise" copies them into the scenario (robots[].sensors),
// where every field can be edited, sensors added or removed; "Use the body's sensors" goes back.
const addSensorPick = { v: 'camera' };   // type of the next "+ Add sensor", remembered between redraws
const SENSOR_COLOR = { lidar2d: 'var(--warn)', lidar3d: '#f472b6', camera: 'var(--robot)', rgbd: 'var(--ok)' };
function sensorEditor(r) {
  const live = sim?.robots.find(x => x.id === r.id), own = Array.isArray(r.sensors), list = own ? r.sensors : live?.sensors || [];
  const body = h('div', { class: 'body' });
  const view = s => [h('button', { class: 'btn sm', title: 'Look through this camera (POV)', onclick: () => { if (live) { R.selected = live; R.povSensor = s.id; setCam('pov'); } } }, 'View'),
    h('button', { class: 'btn sm', title: 'Its colour and depth images, live', onclick: () => openCameraView(r.id, s.id) }, 'Images')];
  const body0 = /^urdf:/.test(r.type) ? r.type.slice(5) : null, bodyRec = body0 && MODELS.get(body0);
  if (!own) {
    body.append(h('p', { class: 'note' }, 'From the robot\'s body: its URDF, or a default 2D lidar. Customise to edit them, add or remove sensors.'),
      ...list.map(s => h('div', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px' }, h('span', { class: 'dot', style: `background:${SENSOR_COLOR[s.type]}` }),
        h('b', { style: 'font:500 12.5px var(--font-data)' }, s.id), h('span', { class: 'sub', style: 'flex:1' }, `${s.model || SENSOR_TYPES[s.type]} · ${sensorSummary(s)}`),
        ...(s.type === 'camera' || s.type === 'rgbd' ? view(s) : []))),
      h('div', { class: 'btns' }, h('button', { class: 'btn sm accent', onclick: () => { r.sensors = clone(list).map(s => { delete s.topic; return s; }); openSensors.add(r.id); changed(true); } }, 'Customise'),
        bodyRec && bodySensorsSaved(body0) ? h('button', { class: 'btn sm', title: 'Forget the sensors saved for this body and use the ones found in its URDF', onclick: () => {
          registerUrdfType(setBodySensors(body0, null)); changed(true); toast(`${bodyRec.label || body0}: back to the sensors found in its URDF.`); } }, 'Use the URDF\'s sensors') : null));
  } else {
    list.forEach((s, i) => {
      const n = (key, o = {}) => num(s, key, { step: 0.1, ...o }), en = h('input', { type: 'checkbox', title: 'Enabled' }); en.checked = s.enabled !== false;
      en.onchange = () => { s.enabled = en.checked; changed(false); };
      // Label above its fields, so three numbers get the window's full width.
      const fld = (label, ...ctrl) => h('div', { style: 'display:grid;gap:3px' }, h('label', { class: 'sub' }, label), h('div', { class: 'row2' }, ...ctrl));
      // Type: switching keeps the name, mount, frame and rate; the rest takes the new type's defaults.
      const type = h('select', { class: 'f', title: 'Sensor type' }, Object.entries(SENSOR_TYPES).map(([v, l]) => h('option', { value: v }, l)));
      type.value = s.type;
      type.onchange = () => {
        const keep = { id: s.id, enabled: s.enabled, frame: s.frame, xyz: s.xyz, rpy: s.rpy, rate: s.rate, topicOverride: s.topicOverride,
          optical: s.type === 'camera' || s.type === 'rgbd' ? s.optical : undefined, model: 'Edited in the Robots window' };
        const n = normalizeSensor({ ...keep, type: type.value }); delete n.topic;
        if ((s.type === 'camera' || s.type === 'rgbd') && (n.type === 'camera' || n.type === 'rgbd')) Object.assign(n, { hfov: s.hfov, width: s.width, height: s.height, near: s.near, far: s.far, jpegQuality: s.jpegQuality });
        r.sensors[i] = n; changed(true);
      };
      const rows = [
        fld('Type', type),
        fld('Mount x, y, z (m)', n('xyz', { idx: 0, step: 0.05 }), n('xyz', { idx: 1, step: 0.05 }), n('xyz', { idx: 2, step: 0.05 })),
        fld('Roll, pitch, yaw (°)', n('rpy', { idx: 0, step: 5 }), n('rpy', { idx: 1, step: 5 }), n('rpy', { idx: 2, step: 5 })),
        fld('FOV (°), rate (Hz)', n('hfov', { step: 5, min: 1, max: 360 }), n('rate', { step: 1, min: 0.1 })),
      ];
      if (s.type === 'lidar2d' || s.type === 'lidar3d') rows.push(fld('Range min, max (m)', n('rangeMin', { step: 0.05, min: 0 }), n('rangeMax', { step: 1, min: 0.1 })),
        fld(s.type === 'lidar3d' ? 'Rays per channel' : 'Rays', n('samples', { step: 10, min: 1 })));
      if (s.type === 'lidar3d') rows.push(fld('Channels, vertical (°)', n('channels', { step: 1, min: 1 }), n('vfov', { idx: 0, step: 1 }), n('vfov', { idx: 1, step: 1 })));
      if (s.type === 'camera' || s.type === 'rgbd') rows.push(fld('Image (px)', n('width', { step: 16, min: 16 }), n('height', { step: 16, min: 16 })),
        fld('JPEG quality (1–100, for image_raw/compressed)', n('jpegQuality', { step: 5, min: 1, max: 100 })));
      if (s.type === 'rgbd') rows.push(fld('Depth min, max (m)', n('depthMin', { step: 0.05, min: 0 }), n('depthMax', { step: 0.5, min: 0.1 })));
      rows.push(fld('Frame', h('input', { class: 'f', value: s.frame || '', placeholder: `${s.id}_link`, onchange: e => { s.frame = e.target.value.trim() || undefined; changed(false); } })));
      body.append(h('div', { class: 'card', style: 'padding:8px 10px;display:grid;gap:6px' },
        h('div', { style: 'display:flex;gap:8px;align-items:center' }, h('span', { class: 'dot', style: `background:${SENSOR_COLOR[s.type]}` }),
          h('input', { class: 'f', value: s.id, style: 'max-width:150px;font:500 12.5px var(--font-data)', onchange: e => { s.id = e.target.value.trim() || s.id; changed(true); } }),
          h('span', { class: 'sub', style: 'flex:1' }, s.model || SENSOR_TYPES[s.type]), en,
          ...(s.type === 'camera' || s.type === 'rgbd' ? view(s) : []),
          h('button', { class: 'btn sm danger', title: 'Remove this sensor', onclick: () => { r.sensors.splice(i, 1); changed(true); } }, '×')),
        h('div', { class: 'sub' }, `${SENSOR_TYPES[s.type]} · ${sensorSummary(normalizeSensor(s))}`), ...rows));
    });
    const pick = addSensorPick;
    body.append(h('div', { class: 'btns', style: 'align-items:center' }, h('span', { class: 'sub' }, 'New sensor:'), sel(pick, 'v', SENSOR_TYPES, { onchange: () => {} }),
      h('button', { class: 'btn sm accent', onclick: () => {
        const base = { lidar2d: { xyz: [0, 0, 0.3] }, lidar3d: { xyz: [0, 0, 1] }, camera: { xyz: [0.2, 0, 1] }, rgbd: { xyz: [0.2, 0, 1] } }[pick.v];
        const ids = new Set(r.sensors.map(s => s.id)); let id = pick.v, k = 2; while (ids.has(id)) id = pick.v + k++;
        const s = normalizeSensor({ ...base, type: pick.v, id, model: 'Added in the editor' }); delete s.topic;
        r.sensors.push(s); changed(true);
      } }, '+ Add sensor'),
      h('button', { class: 'btn sm', onclick: () => { delete r.sensors; changed(true); } }, 'Use the body\'s sensors')),
      bodyRec ? h('div', { class: 'btns' }, h('button', { class: 'btn sm', title: 'Every robot of this body gets these sensors, in every scenario, also after a reload (kept in this browser)', onclick: () => {
        registerUrdfType(setBodySensors(body0, clone(r.sensors).map(x => { delete x.topic; return x; })));
        delete r.sensors; changed(true); toast(`Saved as the sensors of ${bodyRec.label || body0}: every robot of this body now has them.`, 6000);
      } }, `Save to the ${bodyRec.label || body0} body`)) : null,
      h('p', { class: 'note' }, 'Changes apply at once (the scenario restarts) and belong to this scenario: File → Save scenario file keeps them.' +
        (bodyRec ? ' Save to the body to give them to every robot of this body.' : '') +
        ' Mounts are in the robot\'s base frame (x forward, y left, z up), like a URDF joint. View → Sensor rays shows what lidars measure; Images shows what a camera sees.'));
  }
  const on = list.filter(s => s.enabled !== false).length;
  return h('details', { class: 'card', open: openSensors.has(r.id) ? true : null, ontoggle: e => { if (e.target.open) openSensors.add(r.id); else openSensors.delete(r.id); } },
    h('summary', {}, h('span', { class: 'dot', style: 'background:var(--warn)' }), h('span', { class: 'meta', style: 'color:var(--fg)' }, 'Sensors'),
      h('span', { class: 'meta', style: 'text-align:right' }, `${on} on · ${own ? 'customised' : 'from the body'}`)),
    body);
}

// The Camera images window: what a robot's camera sees, as it would publish it on ROS. The colour image on top and,
// for RGB-D cameras, the depth image below it (near red, far blue, no reading black), for one camera picked in the
// window. Drawn on the GPU (render.js previewCamera) up to 30 times a second, reusing the image rendered for ROS when
// there is one in the same frame.
const camView = { robot: null, sensor: null, wait: 0 };
function cameraList() {
  return sim ? sim.robots.flatMap(r => (r.sensors || []).filter(s => s.enabled && (s.type === 'camera' || s.type === 'rgbd')).map(s => [r, s])) : [];
}
function openCameraView(robot, sensor) {
  if (robot) Object.assign(camView, { robot, sensor });
  if (isOpen('robots')) setPinned('robots', true);   // keep the editor open beside it
  openWin('camera'); setPinned('camera', true);
}
function paneCamera() {
  const p = $('[data-pane="camera"]'); p.replaceChildren();
  const cams = cameraList();
  if (!cams.length) { p.append(h('p', { class: 'sub' }, 'No robot in this scenario has a camera. Add one in the Robots window: Sensors → Customise → New sensor.')); return; }
  if (!cams.some(([r, s]) => r.id === camView.robot && s.id === camView.sensor)) [camView.robot, camView.sensor] = [cams[0][0].id, cams[0][1].id];
  const pick = { v: camView.robot + '/' + camView.sensor };
  const opts = Object.fromEntries(cams.map(([r, s]) => [r.id + '/' + s.id, `${r.id} · ${s.id} (${SENSOR_TYPES[s.type]})`]));
  p.append(row('Camera', sel(pick, 'v', opts, { onchange: () => { [camView.robot, camView.sensor] = pick.v.split('/'); camView.wait = 0; paneCamera(); } })));
  const [, s] = cams.find(([r, x]) => r.id === camView.robot && x.id === camView.sensor);
  camView.rgb = h('canvas', { style: 'width:100%;border-radius:6px;background:#000' });
  camView.depth = s.type === 'rgbd' ? h('canvas', { style: 'width:100%;border-radius:6px;background:#000' }) : null;
  p.append(h('div', { class: 'sub' }, `Colour, ${s.width} × ${s.height}`), camView.rgb);
  if (camView.depth) p.append(h('div', { class: 'sub' }, 'Depth'), camView.depth,
    h('div', { style: `height:8px;border-radius:4px;background:linear-gradient(90deg,${[0, 0.25, 0.5, 0.75, 1].map(u => `rgb(${turbo(u).join(',')})`).join(',')})` }),
    h('div', { class: 'sub', style: 'display:flex;justify-content:space-between' }, h('span', {}, `${s.depthMin} m`), h('span', {}, 'black: no reading'), h('span', {}, `${s.depthMax} m`)));
  p.append(h('p', { class: 'note' }, 'The same images the camera publishes on ROS 2' + (s.type === 'rgbd' ? ' (colour rgb8, depth 32FC1 in metres)' : ' (rgb8)') + ', live (up to 30 images a second) while this window is open.'));
  camView.wait = 0;
}
// Turbo colour map (polynomial fit, Google): u = 0 dark red ... 1 dark blue here, reversed so near is warm.
function turbo(u) {
  const q = 1 - u, c = v => Math.max(0, Math.min(255, Math.round(v)));
  return [c(34.61 + q * (1172.33 - q * (10793.56 - q * (33300.12 - q * (38394.49 - q * 14825.05))))),
    c(23.31 + q * (557.33 + q * (1225.33 - q * (3574.96 - q * (1073.77 + q * 707.56))))),
    c(27.2 + q * (3211.1 - q * (15327.97 - q * (27814 - q * (22569.18 - q * 6838.66))))) ];
}
function drawCameraView(dt) {
  camView.wait -= dt; if (camView.wait > 0) return;
  camView.wait = 1 / 30 - 0.004;   // up to 30 images a second, like a real camera (a little slack for frame jitter)
  const r = sim?.robots.find(x => x.id === camView.robot), s = r?.sensors?.find(x => x.id === camView.sensor && x.enabled);
  if (!r || !s || !camView.rgb?.isConnected) { paneCamera(); return; }
  try { R.previewCamera(r, s, camView.rgb, camView.depth); } catch (e) { console.warn('Camera preview failed:', e); }
}

function paneRobots() {
  const p = $('[data-pane="robots"]'); p.replaceChildren();
  p.append(h('div', { class: 'btns' }, h('button', { class: 'btn accent', onclick: () => setTool({ kind: 'addRobot' }, 'Click the floor to place a new robot') }, '+ Add robot')));
  if (!scenario.robots.length) p.append(h('p', { class: 'sub' }, 'No robots. Add one to start measuring interactions.'));
  const people = sim ? Object.fromEntries(sim.humans.map(x => [x.id, x.id])) : {};
  scenario.robots.forEach((r, ri) => {
    const d = h('details', { class: 'card', open: selectedRobotSpec === r.id ? true : null, ontoggle: e => { if (e.target.open) { selectedRobotSpec = r.id; const live = sim.robots.find(x => x.id === r.id); if (live) R.selected = live; updateRegions(); } else if (selectedRobotSpec === r.id) { selectedRobotSpec = null; updateRegions(); } } },
      h('summary', {}, h('span', { class: 'dot', style: 'background:var(--robot)' }), h('span', { class: 'id' }, r.id), h('span', { class: 'meta' }, `${typeLabel(r.type)} · ${PLANNERS[r.planner]}`)));
    const b = h('div', { class: 'body' });
    b.append(row('Body', sel(r, 'type', Object.fromEntries(Object.entries(ROBOT_TYPES).map(([k, v]) => [k, v.label])))));
    b.append(row('Planner', sel(r, 'planner', PLANNERS)));
    b.append(row('Task', sel(r, 'task', ROBOT_TASKS)));
    b.append(row('Max speed', num(r, 'maxSpeed', { step: 0.1, min: 0.1, max: 2.5 })));
    b.append(row('Comfort dist. (m)', slider(r, 'comfort', { min: 0.3, max: 2, step: 0.05, def: 1 })));
    b.append(row('Social weight', slider(r, 'socialWeight', { min: 0, max: 4, step: 0.1, def: 1.5, d: 1 })));
    b.append(regionRow('Start', r, 'start', '#60a5fa', { kind: 'pose' }));
    if (['goto', 'guide'].includes(r.task)) {
      b.append(regionRow('Goal', r, 'goal', '#4ade80', { kind: 'pose' }));
      if (r.task === 'goto') b.append(row('On arrival', sel(r, 'then', { stop: 'Stop (ends trial)', return: 'Shuttle back and forth', random: 'Pick a random goal' })));
    }
    if (r.task === 'patrol') b.append(row('Waypoints', h('div', { class: 'btns' }, h('span', { class: 'sub' }, `${r.waypoints?.length || 0} points`),
      h('button', { class: 'btn sm', onclick: () => { selectedRobotSpec = r.id; setTool({ kind: 'waypoints', obj: r, pts: [] }, 'Click to add waypoints, Enter to finish'); } }, 'Draw'))));
    if (r.task === 'follow' || r.task === 'guide') b.append(row(r.task === 'follow' ? 'Person to follow' : 'Person to guide', sel(r, 'target', { '': 'Choose…', ...people })));
    b.append(row('ROS pose topic', poseBtn(r.id)));
    b.append(sensorEditor(r));
    b.append(talkSettings(r, 'robot'));
    b.append(h('div', { class: 'btns' },
      h('button', { class: 'btn sm', onclick: () => { const live = sim.robots.find(x => x.id === r.id); if (live) { R.selected = live; setCam('follow'); } } }, 'Chase cam'),
      h('button', { class: 'btn sm danger', onclick: () => { scenario.robots.splice(ri, 1); changed(true); } }, 'Delete robot')));
    d.append(b); p.append(d);
  });
  p.append(...robotBodies().filter(Boolean));
}

// Script event triggers and actions offered in the Script window (see Sim._events and Sim._apply in sim.js).
const TRIGGERS = { t: 'At time (s)', near: 'When robot is near a point', humanWithin: 'When a person is within (m) of robot', reached: 'When robot reaches its goal',
  liftLanding: 'When robot waits at the elevator', liftCar: 'When robot waits in the elevator car', waitingDoor: 'When robot waits at a closed door', nearDoor: 'When robot is near a door' };
const ACTIONS = { note: 'Show a note', pause: 'Pause the simulation', end: 'End the trial', setGoal: 'Send robot/group to a point', setSpeed: 'Change speed', setTask: 'Change group task', remove: 'Remove robot/group',
  interact: 'Start a conversation', say: 'Say a line (spoken)', lift: 'Call or send the elevator', door: 'Open, part-open or close a door', holdDoor: 'Someone holds a door for the robot' };
// One-line description of a script event, for the timeline.
function eventText(e) {
  const trig = e.t != null ? `t=${e.t}s` : e.when?.near ? `${e.when.robot || 'robot'} near (${e.when.near.x}, ${e.when.near.z})` : e.when?.humanWithin != null ? `person within ${e.when.humanWithin} m of ${e.when.robot || 'robot'}` : e.when?.reached ? `${e.when.robot || 'robot'} reaches goal`
    : e.when?.waitingLift ? `${e.when.robot || 'robot'} waits ${e.when.waitingLift === 'car' ? 'in the elevator' : e.when.waitingLift === 'landing' ? 'at the elevator' : 'for the elevator'}`
    : e.when?.waitingDoor ? `${e.when.robot || 'robot'} waits at ${e.when.waitingDoor === true ? 'a door' : e.when.waitingDoor}` : e.when?.nearDoor ? `${e.when.robot || 'robot'} within ${e.when.r ?? 2.5} m of ${e.when.nearDoor}` : '?';
  const tgt = e.do === 'interact' ? `${e.robot || 'nearest robot'} ↔ ${e.human || (e.group ? 'someone in ' + e.group : 'nearest person')}${e.initiator === 'human' ? ' (person starts)' : ''}` : e.robot || e.group || e.human || '';
  const extra = e.do === 'note' || e.do === 'say' ? `“${e.text}”` : e.do === 'setGoal' ? `(${e.goal?.x}, ${e.goal?.z})` : e.do === 'setSpeed' ? JSON.stringify(e.speed) : e.do === 'setTask' ? e.task
    : e.do === 'interact' && e.dialogue ? `${parseDialogue(e.dialogue)?.length || 0} lines`
    : e.do === 'lift' ? [e.to != null && `to ${e.to === 'robot' ? "robot's floor" : e.to === 'goal' ? "robot's goal floor" : e.to}`, e.open != null && `doors ${e.open}`].filter(Boolean).join(', ')
    : e.do === 'door' || e.do === 'holdDoor' ? `${e.door} ${e.open ?? (e.do === 'door' ? 'toggle' : 'full')}` : '';
  return `${trig}${e.delay ? ` +${e.delay}s` : ''} → ${e.do} ${tgt} ${extra}`;
}
// The Script window: the event timeline, a form to add an event, and the whole scenario as editable JSON.
function paneScript() {
  const p = $('[data-pane="script"]'); p.replaceChildren();
  p.append(h('h3', {}, 'Timeline and triggers'));
  if (!scenario.events.length) p.append(h('p', { class: 'sub' }, 'No scripted events. Add one below, or edit the JSON directly.'));
  scenario.events.forEach((e, i) => p.append(h('div', { class: 'ev' }, h('span', { title: eventText(e) }, eventText(e)), h('button', { class: 'btn sm danger', onclick: () => { scenario.events.splice(i, 1); changed(true); } }, '×'))));
  // The "Add event" form's current values; sync() shows only the fields the chosen trigger and action use.
  const ne = { trig: 't', tval: 5, act: 'note', target: '', text: 'Something happens', x: 0, z: 0, speed: 0.5, task: 'wander', person: 'nearest', init: 'robot', dlg: '', liftTo: 'robot', delay: 0,
    door: sim?.doors[0]?.id || '', dopen: 'full', dpct: 50 };
  const targets = { '': '—', ...Object.fromEntries(scenario.robots.map(r => ['robot:' + r.id, 'robot ' + r.id])), ...Object.fromEntries(scenario.humans.map(g => ['group:' + g.id, 'group ' + g.id])) };
  const persons = { nearest: 'Nearest person', ...Object.fromEntries(scenario.humans.map(g => ['group:' + g.id, 'Nearest in group ' + g.id])), ...(sim ? Object.fromEntries(sim.humans.map(x => [x.id, x.id])) : {}) };
  const valLabel = h('span', { class: 'sub' }), txtLabel = h('label', {}, 'Note text');
  const R_delay = row('Delay (s)', num(ne, 'delay', { step: 0.5, min: 0, onchange: () => {} }), h('span', { class: 'sub' }, 'after the trigger'));
  const R_lift = row('Elevator to', sel(ne, 'liftTo', { robot: "The robot's floor (call it)", goal: "The robot's goal floor (send it)" }, { onchange: () => {} }));
  const R_val = row('Value', num(ne, 'tval', { step: 0.5, onchange: () => {} }), valLabel);
  const R_door = row('Door', sel(ne, 'door', Object.fromEntries((sim?.doors || []).map(d => [d.id, d.label && d.label !== d.id ? `${d.label} (${d.id})` : d.id])), { onchange: () => {} }));
  const R_dpct = row('Opening (%)', num(ne, 'dpct', { step: 5, min: 1, max: 100, onchange: () => {} }));
  const R_dopen = row('Opening', sel(ne, 'dopen', { full: 'Wide open', partial: 'Part open', pct: 'Percentage…', close: 'Closed (door only)' }, { onchange: () => sync() }));
  const R_pt = row('Point (x, z)', num(ne, 'x', { step: 0.5, onchange: () => {} }), num(ne, 'z', { step: 0.5, onchange: () => {} }));
  const R_tgt = row('Target', sel(ne, 'target', targets, { onchange: () => {} }));
  const R_txt = h('div', { class: 'row' }, txtLabel, h('input', { class: 'f', value: ne.text, oninput: e => { ne.text = e.target.value; } }));
  const R_spd = row('New speed (m/s)', num(ne, 'speed', { step: 0.1, onchange: () => {} }));
  const R_task = row('New task', sel(ne, 'task', HUMAN_TASKS, { onchange: () => {} }));
  const R_person = row('With', sel(ne, 'person', persons, { onchange: () => {} }));
  const R_init = row('Who starts', sel(ne, 'init', { robot: 'The robot asks', human: 'The person calls the robot' }, { onchange: () => {} }));
  const R_dlg = h('div', { style: 'display:grid;gap:4px' }, h('label', { class: 'sub' }, 'Dialogue (optional, one turn per line; empty = the group\'s, or a free conversation)'),
    h('textarea', { class: 'f dlg', spellcheck: 'false', placeholder: 'R: Hello! Can I help you?\nH: Yes, where is the exit?\nR: Straight ahead.', oninput: e => { ne.dlg = e.target.value; } }));
  const sync = () => {
    valLabel.textContent = { t: 'seconds', near: 'radius (m)', humanWithin: 'metres', reached: 'goals reached', nearDoor: 'radius (m)' }[ne.trig] || '';
    R_val.hidden = ['liftLanding', 'liftCar', 'waitingDoor'].includes(ne.trig); R_lift.hidden = ne.act !== 'lift';
    R_door.hidden = !['waitingDoor', 'nearDoor'].includes(ne.trig) && !['door', 'holdDoor'].includes(ne.act); R_dopen.hidden = !['door', 'holdDoor'].includes(ne.act);
    R_dpct.hidden = R_dopen.hidden || ne.dopen !== 'pct';
    R_pt.hidden = !(ne.trig === 'near' || ne.act === 'setGoal');
    R_tgt.hidden = ['note', 'pause', 'end'].includes(ne.act);
    R_txt.hidden = ne.act !== 'note' && ne.act !== 'say'; txtLabel.textContent = ne.act === 'say' ? 'Line' : 'Note text';
    R_spd.hidden = ne.act !== 'setSpeed'; R_task.hidden = ne.act !== 'setTask';
    R_person.hidden = R_init.hidden = R_dlg.hidden = ne.act !== 'interact';
  };
  const form = h('div', { class: 'card', style: 'padding:10px;display:grid;gap:8px' },
    h('h3', {}, 'Add event'),
    row('Trigger', sel(ne, 'trig', TRIGGERS, { onchange: sync })), R_val, R_delay, row('Action', sel(ne, 'act', ACTIONS, { onchange: sync })), R_door, R_dopen, R_dpct, R_pt, R_tgt, R_person, R_init, R_txt, R_spd, R_task, R_lift, R_dlg,
    h('button', { class: 'btn accent', onclick: () => {
      const ev = { do: ne.act };
      const [kind, id] = ne.target.split(':'); const rid = kind === 'robot' ? id : scenario.robots[0]?.id;
      if (ne.trig === 't') ev.t = ne.tval;
      else if (ne.trig === 'near') ev.when = { robot: rid, near: { x: ne.x, z: ne.z, r: ne.tval || 2 } };
      else if (ne.trig === 'humanWithin') ev.when = { robot: rid, humanWithin: ne.tval };
      else if (ne.trig === 'liftLanding' || ne.trig === 'liftCar') ev.when = { robot: rid, waitingLift: ne.trig === 'liftCar' ? 'car' : 'landing' };
      else if (ne.trig === 'waitingDoor') ev.when = { robot: rid, waitingDoor: ne.door || true };
      else if (ne.trig === 'nearDoor') ev.when = { robot: rid, nearDoor: ne.door, r: ne.tval || 2.5 };
      else ev.when = { robot: rid, reached: Math.max(1, ne.tval | 0) };
      if (ne.delay > 0) ev.delay = ne.delay;
      if (kind === 'robot') ev.robot = id; if (kind === 'group') ev.group = id;
      if (ne.act === 'note' || ne.act === 'say') ev.text = ne.text;
      if (ne.act === 'setGoal') ev.goal = { x: ne.x, z: ne.z, r: 0.5 };
      if (ne.act === 'setSpeed') ev.speed = ne.speed;
      if (ne.act === 'setTask') ev.task = ne.task;
      if (ne.act === 'lift') ev.to = ne.liftTo;
      if (ne.act === 'door' || ne.act === 'holdDoor') {
        if (!ne.door) { toast('This world has no doors.'); return; }
        ev.door = ne.door; ev.open = ne.dopen === 'pct' ? `${Math.min(100, Math.max(1, +ne.dpct || 50))}%` : ne.act === 'holdDoor' && ne.dopen === 'close' ? 'full' : ne.dopen;
      }
      if (ne.act === 'interact') {
        if (ne.person.startsWith('group:')) ev.group = ne.person.slice(6); else if (ne.person !== 'nearest') ev.human = ne.person;
        if (ne.init === 'human') ev.initiator = 'human';
        const d = dialogueText(ne.dlg); if (d) ev.dialogue = d.split('\n');
      }
      if (['setGoal', 'setSpeed', 'setTask', 'remove', 'say'].includes(ne.act) && !kind) { toast('Choose a target robot or group for this action.'); return; }
      if (ne.act === 'holdDoor' && kind === 'robot') ev.robot = id;
      scenario.events.push(ev); changed(true);
    } }, 'Add event'));
  p.append(form); sync();

  const ta = h('textarea', { class: 'f', id: 'jsonEd', spellcheck: 'false' }, JSON.stringify(scenario, null, 2));
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => { const f = e.target.files[0]; if (!f) return; ta.value = await f.text(); apply(); } });
  const apply = () => {
    try { const s = JSON.parse(ta.value); scenario = normalizeScenario(s); presetKey = null; rebuild(false).then(renderPanes); toast('Scenario applied.'); }
    catch (err) { toast('That JSON did not parse: ' + err.message, 7000); }
  };
  p.append(h('h3', {}, 'Scenario JSON'),
    h('p', { class: 'sub' }, 'The whole scenario as data: environment, people, robots and events. Edit, paste or load a file, then apply.'),
    ta,
    h('div', { class: 'btns' }, h('button', { class: 'btn accent', onclick: apply }, 'Apply'),
      h('button', { class: 'btn', onclick: () => copyText(JSON.stringify(scenario, null, 2), ta) }, 'Copy'),
      h('button', { class: 'btn', onclick: () => file.click() }, 'Load file…'), file),
    h('details', { class: 'card' }, h('summary', {}, h('span', { class: 'meta', style: 'color:var(--fg)' }, 'Field reference')),
      h('div', { class: 'body', style: 'font-size:12.5px;color:var(--muted);line-height:1.55' },
        h('div', {}, h('code', {}, 'env'), ' { preset: ', Object.keys(ENV_PRESETS).join(' | '), ', lighting, floor, props, obstacles: [{type, x, z, rot, r | w, d, level, label; doors: id, open, double, style, fixed, leaf, swing, hinge, partial}]; plaza: size: [w,d]; corridor: layout, width, length; doorway: doorWidth; custom: walk: [[x min, z min, x max, z max]…] (the walkable area: their union; everything else is solid), walls, outdoor, ceiling, model: {url, scale, rotation, position, zUp, ground}, storey, levelLabel, voids, levels: [{level, label, walk, voids, obstacles}], stairs, lifts }'),
        h('div', {}, h('code', {}, 'humans[]'), ' { id, task: ', Object.keys(HUMAN_TASKS).join(' | '), ', count, speed: [min,max], awareness 0–1, distracted 0–1, carry 0–1, walker 0–1, groupSize, model: mixed | man | woman | child | elder | family | xbot, startTime, interval, spawn/goal/area/exit/at: {x,z,r} or {x,z,w,d} (+ level), pause, face, dir, spacing, serviceTime, waypoints: [[x,z]…], then, robot, followDist, interaction, voice }'),
        h('div', {}, h('code', {}, 'robots[]'), ' { id, type: ', Object.keys(ROBOT_TYPES).join(' | '), ', planner: ', Object.keys(PLANNERS).join(' | '), ', task: ', Object.keys(ROBOT_TASKS).join(' | '), ', start: {x,z,yaw°,level}, goal: {x,z,level}, stairs, autoLift: false | true | "ask", liftHelp: {range, every, ask, send, reply, thanks}, then, waypoints, area, target, followDist, maxSpeed, maxAccel, maxTurn, radius, comfort, socialWeight, interaction, voice, sensors }'),
        h('div', {}, h('code', {}, 'sensors[]'), ' { id, type: ', Object.keys(SENSOR_TYPES).join(' | '), ', xyz: [fwd,left,up] m, rpy: [r,p,y]°, frame, enabled, rate, hfov°, samples, rangeMin, rangeMax, channels, vfov: [min,max]°, width, height, depthMin, depthMax } (leave out for the body\'s sensors)'),
        h('div', {}, h('code', {}, 'interaction'), ' { respond: ', Object.keys(RESPONSES).join(' | '), ', accept 0–1, initiate 0–1, range m, dialogue: ["R: …", "H: …", "R: [wait 15]"] (or several such lists), decline, talkGap, callDist, turnGap, timeout, cooldown, responseTimeout, approachTimeout, joinTimeout }'),
        h('div', {}, h('code', {}, 'voice'), ' { model (Piper voice), engine, variant: m1–m7 | f1–f5 | klatt | whisper… (espeak), pitch 0–99, rate wpm, lang } (voice for scripted lines)'),
        h('div', {}, h('code', {}, 'events[]'), ' { t | when: {robot, near:{x,z,r} | humanWithin | reached | time | waitingLift: landing | car | waitingDoor: id | nearDoor: id, r}, delay, do: note | pause | end | setGoal | setSpeed | setTask | spawn | remove | interact | say | door | holdDoor | lift, robot | group | human, text, goal, speed, task, humans, robotSpec, initiator, dialogue, respond, accept, door, lift, to: level | robot | goal, open: true | false | toggle | partial | full | 0 to 1 | release, release, timeout, say, thanks }'),
        h('div', {}, 'Yaw 0° faces +z, 90° faces +x. Distances in metres, times in seconds. Every field is explained under Help → Documentation → Scenario files.'))));
}

// Metrics rows of a run, tagged with the scenario name. COLS: the columns shown in the Results tables.
function summaryRows(s) { return s.summary().map(x => ({ scenario: scenario.name, ...x })); }
const COLS = [['robot', 'Robot'], ['planner', 'Planner'], ['success', 'Goal'], ['time_to_goal_s', 'Time (s)'], ['min_gap_m', 'Min gap (m)'], ['personal_s', '<1.2 m (s)'], ['intimate_s', '<0.45 m (s)'], ['collisions', 'Contacts'], ['freeze_s', 'Frozen (s)'], ['group_intrusion_s', 'In group (s)'], ['interactions', 'Talks'], ['path_m', 'Path (m)']];
function table(rows, cols) {
  return h('div', { class: 'tbl' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map(c => h('th', {}, c[1])))),
    h('tbody', {}, rows.map(r => h('tr', {}, cols.map(c => h('td', {}, typeof r[c[0]] === 'number' ? (Number.isInteger(r[c[0]]) ? r[c[0]] : r[c[0]].toFixed(2)) : (r[c[0]] ?? '–'))))))));
}
function toCSV(rows) { if (!rows.length) return ''; const k = Object.keys(rows[0]); return k.join(',') + '\n' + rows.map(r => k.map(c => JSON.stringify(r[c] ?? '')).join(',')).join('\n'); }
// Copy to the clipboard; where the clipboard is blocked, select the text in a textarea for the user to copy.
function copyText(text, fallbackEl) {
  const done = () => toast('Copied to clipboard.', 2000);
  try { navigator.clipboard.writeText(text).then(done, () => showCopy(text, fallbackEl)); } catch { showCopy(text, fallbackEl); }
}
function showCopy(text, el) {
  const ta = el && el.tagName === 'TEXTAREA' ? el : (() => { const t = h('textarea', { class: 'f', style: 'min-height:140px' }, text); $('[data-pane="results"]').append(t); return t; })();
  ta.value = text; ta.focus(); ta.select(); toast('Clipboard blocked here: the text is selected, press Ctrl/Cmd+C.', 5000);
}

// The Results window: this run's metrics (live), all finished trials, and the batch comparison.
function paneResults() {
  const p = $('[data-pane="results"]'); p.replaceChildren();
  p.append(h('h3', {}, 'This run'), h('div', { id: 'liveTbl' }), h('div', { class: 'btns' },
    h('button', { class: 'btn', onclick: () => copyText(sim.trajectoryCSV()) }, 'Copy trajectories (CSV)'),
    h('button', { class: 'btn', onclick: () => copyText(JSON.stringify(sim.summary(), null, 2)) }, 'Copy metrics (JSON)')));
  p.append(h('p', { class: 'note' }, 'Min gap is body-to-body distance. Hall’s proxemic zones: intimate under 0.45 m, personal under 1.2 m. Frozen is time the robot stood still while it still had somewhere to go. Talks counts conversations that got as far as talking; the person a robot is talking with does not count for min gap or the zones, and standing still to talk is not frozen.'));
  p.append(h('h3', {}, 'Trials'), results.length ? table(results, [['scenario', 'Scenario'], ['seed', 'Seed'], ...COLS]) : h('p', { class: 'sub' }, 'Each finished run is added here. Run a batch to compare planners across seeds.'));
  const B = { n: 5, planners: Object.fromEntries(Object.keys(PLANNERS).filter(k => k !== 'external').map(k => [k, k === 'dwa_social' || k === 'stop_wait'])) };
  const prog = h('span', { class: 'sub', id: 'batchProg' });
  p.append(h('div', { class: 'card', style: 'padding:10px;display:grid;gap:8px' }, h('h3', {}, 'Batch comparison'),
    row('Seeds per planner', num(B, 'n', { step: 1, min: 1, max: 50, onchange: () => {} })),
    h('div', { style: 'display:grid;gap:4px' }, Object.entries(PLANNERS).filter(([k]) => k !== 'external').map(([k, l]) => { const c = h('input', { type: 'checkbox' }); c.checked = B.planners[k]; c.onchange = () => B.planners[k] = c.checked; return h('label', { style: 'display:flex;gap:8px;font-size:12.5px' }, c, l); })),
    h('div', { class: 'btns' }, h('button', { class: 'btn accent', onclick: () => runBatch(B, prog) }, 'Run batch'), prog),
    h('p', { class: 'sub' }, 'Runs the current scenario without rendering, once per seed and planner. Scenarios without a duration run for 60 s.')));
  if (results.length) p.append(h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => copyText(toCSV(results)) }, 'Copy trials (CSV)'), h('button', { class: 'btn danger', onclick: () => { results = []; paneResults(); } }, 'Clear trials')));
  if (paneResults.agg) p.append(h('h3', {}, 'Planner comparison (mean ± sd)'), paneResults.agg);
  liveTable();
}
function liveTable() { const el = $('#liveTbl'); if (el && sim) el.replaceChildren(table(summaryRows(sim), COLS)); }

// Batch comparison: run the current scenario headless for each chosen planner and seed (seed, seed + 101, ...),
// yielding to the browser every 600 steps so the page stays responsive, then show mean ± sd per planner.
async function runBatch(B, prog) {
  const planners = Object.keys(B.planners).filter(k => B.planners[k]);
  if (!planners.length || !scenario.robots.length) { toast('Pick at least one planner, and make sure the scenario has a robot.'); return; }
  const rows = [], total = planners.length * B.n; let done = 0;
  for (const pl of planners) for (let i = 0; i < B.n; i++) {
    const sc = clone(scenario); sc.robots.forEach(r => r.planner = pl);
    const seed = (scenario.seed || 1) + i * 101;
    const s = new Sim(sc, { seed, record: false }), lim = sc.duration || 60;
    while (!s.ended && s.t < lim) { for (let k = 0; k < 600 && !s.ended && s.t < lim; k++) s.step(DT); prog.textContent = `${done}/${total} runs · ${pl} seed ${seed} · ${s.t.toFixed(0)} s`; await new Promise(r => setTimeout(r)); }
    s.summary().forEach(x => rows.push({ scenario: scenario.name, ...x }));
    done++;
  }
  results.push(...rows);
  const keys = ['success', 'time_to_goal_s', 'min_gap_m', 'personal_s', 'intimate_s', 'collisions', 'freeze_s', 'group_intrusion_s', 'interactions', 'path_m'];
  const agg = planners.map(pl => {
    const rs = rows.filter(r => r.planner === pl), out = { planner: PLANNERS[pl] };
    for (const k of keys) { const v = rs.map(r => r[k]).filter(x => x != null); if (!v.length) { out[k] = '–'; continue; } const m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); out[k] = `${m.toFixed(2)} ± ${sd.toFixed(2)}`; }
    return out;
  });
  paneResults.agg = table(agg, [['planner', 'Planner'], ['success', 'Goal'], ['time_to_goal_s', 'Time (s)'], ['min_gap_m', 'Min gap'], ['personal_s', '<1.2 m'], ['intimate_s', '<0.45 m'], ['collisions', 'Contacts'], ['freeze_s', 'Frozen'], ['group_intrusion_s', 'In group'], ['interactions', 'Talks'], ['path_m', 'Path']]);
  paneResults(); toast(`Batch finished: ${rows.length} results.`);
}

// ---------- readout + labels ----------
// Robot states shown in the inspector (label, chip style). render.js sets r.vizState each frame.
const STATE = { move: ['Moving', 'run'], wait: ['Waiting', 'pause'], close: ['Too close', 'end'], done: ['Arrived', 'run'], talk: ['Talking', 'talk'] };
// "talking with p-3", "asking p-3"... for the inspector
function talkLine(a) {
  const I = a.talk; if (!I) return null;
  const other = a === I.robot ? I.human.id : I.robot.id;
  return `${PHASES[I.phase] || I.phase} · with ${other}${I.dialogue ? ` · line ${Math.min(I.line, I.dialogue.length)}/${I.dialogue.length}` : ''}`;
}
let readoutHold = false;  // a button in the inspector is being pressed: don't replace it under the pointer
// The inspector (bottom right): the selected robot or person, refreshed four times a second.
function readout() {
  const el = $('#readout');
  const put = (...kids) => el.replaceChildren(...kids.filter(k => k != null));  // replaceChildren would print "null"
  if (readoutHold) return;
  const s = R.selected;
  if (!s) { el.replaceChildren(h('p', { class: 'sub' }, 'Click a robot or a person to inspect it.')); return; }
  if (s.kind === 'robot') {
    const m = s.m, st = STATE[s.vizState] || STATE.move;
    let gap = 9; for (const x of sim.humans) if (x.active) gap = Math.min(gap, Math.hypot(x.x - s.x, x.z - s.z) - x.r - s.r);
    // Proxemics gauge: the nearest person's gap on a 0-3.5 m scale, with Hall's 0.45 m and 1.2 m zones marked.
    const pos = Math.max(0, Math.min(100, gap / 3.5 * 100));
    const chip = h('span', { class: 'chip ' + st[1] }, st[0]); if (s.vizState === 'close') chip.style.color = 'var(--bad)';
    put(
      h('div', { class: 'hd', title: 'Show or hide details' }, h('span', { class: 'tw' }, '▾'), h('span', { class: 'dot', style: 'background:var(--robot)' }), h('b', {}, s.id), h('span', { class: 'sub' }, typeLabel(s.type)), chip),
      h('div', { class: 'sub' }, PLANNERS[s.planner] + ' · ' + ROBOT_TASKS[s.task]),
      s.talk ? h('div', { class: 'sub', style: 'color:var(--talk)' }, talkLine(s)) : null,
      h('div', {}, h('div', { class: 'gap-bar' }, h('i', { style: `left:${pos}%` })), h('div', { class: 'gap-scale' }, h('span', {}, '0'), h('span', {}, '0.45'), h('span', {}, '1.2'), h('span', {}, `nearest ${gap > 8 ? '>8' : gap.toFixed(2)} m`), h('span', {}, '3.5'))),
      h('div', { class: 'kv detail' },
        h('span', {}, 'Speed'), h('span', {}, fmt(Math.abs(s.v)) + ' m/s'),
        h('span', {}, 'Min gap so far'), h('span', {}, Number.isFinite(m.minGap) ? fmt(m.minGap) + ' m' : '–'),
        h('span', {}, 'In personal zone'), h('span', {}, fmt(m.personal, 1) + ' s'),
        h('span', {}, 'In intimate zone'), h('span', {}, fmt(m.intimate, 1) + ' s'),
        h('span', {}, 'Body contacts'), h('span', {}, m.collisions),
        h('span', {}, 'Frozen'), h('span', {}, fmt(m.freeze, 1) + ' s'),
        h('span', {}, 'Goals reached'), h('span', {}, m.goals + (m.ttg.length ? ` (first ${m.ttg[0]} s)` : '')),
        h('span', {}, 'Conversations'), h('span', {}, `${m.talks} (${fmt(m.talk, 0)} s)`),
        h('span', {}, 'Path length'), h('span', {}, fmt(m.path, 1) + ' m')),
      h('div', { class: 'btns detail' },
        s.talk ? h('button', { class: 'btn sm', onclick: () => talkCommand('end', s.id, 'gui') }, 'End conversation')
          : h('button', { class: 'btn sm', onclick: () => talkCommand('start', { robot: s.id, human: 'nearest' }, 'gui') }, 'Talk to the nearest person'),
        h('button', { class: 'btn sm', onclick: () => { talkForm.speaker = 'robot:' + s.id; openWin('talk'); } }, 'Speak as ' + s.id)));
  } else {
    const g = s.G.spec;
    put(
      h('div', { class: 'hd', title: 'Show or hide details' }, h('span', { class: 'tw' }, '▾'), h('span', { class: 'dot', style: 'background:var(--human)' }), h('b', {}, s.id), h('span', { class: 'sub' }, HUMAN_TASKS[g.task])),
      s.talk ? h('div', { class: 'sub', style: 'color:var(--talk)' }, talkLine(s)) : null,
      h('div', { class: 'kv detail' },
        h('span', {}, 'Speed'), h('span', {}, fmt(Math.hypot(s.vx, s.vz)) + ' m/s'),
        h('span', {}, 'Preferred speed'), h('span', {}, fmt(s.v0) + ' m/s'),
        h('span', {}, 'Robot awareness'), h('span', {}, fmt(s.awareness)),
        h('span', {}, 'On phone'), h('span', {}, s.distracted ? 'yes' : 'no'),
        h('span', {}, 'Looking at robot'), h('span', {}, Math.abs(s.gaze) > 0.01 ? 'yes' : 'no'),
        h('span', {}, 'Answers robots'), h('span', {}, g.interaction?.respond || 'random')),
      h('div', { class: 'btns detail' }, h('button', { class: 'btn sm', onclick: () => setCam('pov') }, 'See through their eyes'),
        s.talk && s.talk.phase === 'asking' && s.talk.decision === null ? [
          h('button', { class: 'btn sm accent', onclick: () => talkCommand('response', { human: s.id, accept: true }, 'gui') }, 'Accept'),
          h('button', { class: 'btn sm', onclick: () => talkCommand('response', { human: s.id, accept: false }, 'gui') }, 'Decline')] : null,
        s.talk ? h('button', { class: 'btn sm', onclick: () => talkCommand('end', s.id, 'gui') }, 'End conversation')
          : h('button', { class: 'btn sm', onclick: () => talkCommand('start', { human: s.id, initiator: 'human' }, 'gui') }, 'Call a robot over'),
        h('button', { class: 'btn sm', onclick: () => { talkForm.speaker = 'human:' + s.id; talkForm.human = s.id; openWin('talk'); } }, 'Speak as ' + s.id)));
  }
}
// Name labels: HTML elements kept over robots, the selected person and people in a conversation.
const labels = new Map();
// Height (m) of a name label: just above the robot, or above the person's head (lower when they sit).
const labelY = e => e.kind === 'robot' ? ({ delivery: 1.0, service: 1.55, base: 0.6, humanoid: 1.95 }[e.type] ?? (modelMeta(e.type.slice(5))?.height || 0.5) + 0.35)
  : (e.seat ? 1.5 : 1.95) * (e.height || 1);
function drawLabels() {
  const want = new Set();
  if (R.show.labels === false) { for (const [, el] of labels) el.remove(); labels.clear(); return; }
  for (const r of sim.robots) want.add(r);
  for (const x of sim.humans) if (x.active && (x.talk || x === R.selected)) want.add(x);  // people in a conversation too
  for (const [k, el] of labels) if (!want.has(k)) { el.remove(); labels.delete(k); }
  for (const e of want) {
    if ((R.camMode === 'pov' || R.camMode === 'human') && e === R.selected) { labels.get(e)?.remove(); labels.delete(e); continue; }
    let el = labels.get(e); if (!el) { el = h('div', { class: 'label' }); document.body.append(el); labels.set(e, el); }
    const p = R.screen(e.x, labelY(e) + (e.y || 0), e.z);
    el.hidden = p.behind || p.x < 0 || p.y < 0 || p.x > R.w || p.y > R.h;
    el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    el.textContent = e.id; el.style.borderColor = e.kind === 'robot' ? 'var(--robot)' : 'var(--human)';
  }
}

// ---------- speech bubbles ----------
// What each robot and person is saying, above their head (and above their name label) while it is being said,
// fading out shortly after. Audio without text shows a speaker symbol until its text arrives.
const bubbles = new Map();
const sourceTag = u => ({ gui: 'typed', ros: 'ROS' })[u.source] || '';  // how a line was said, when not scripted
function drawBubbles() {
  const now = performance.now(), seen = new Set();
  for (const a of [...sim.robots, ...sim.humans]) {
    const u = a.utter;
    if (!u || a.active === false) continue;
    const live = sim.speaking(a);
    let b = bubbles.get(a);
    if (!b) {
      if (!live) continue;
      b = { el: h('div', { class: 'bubble ' + a.kind }), u: null, gone: 0, text: null };
      document.body.append(b.el); bubbles.set(a, b);
    }
    if (b.u !== u) { b.u = u; b.gone = 0; b.text = null; }
    if (live) b.gone = 0; else if (!b.gone) b.gone = now + 1500;
    if (b.gone && now > b.gone) { b.el.remove(); bubbles.delete(a); continue; }
    seen.add(a);
    b.el.classList.toggle('out', !!b.gone && now > b.gone - 500);
    const tag = sourceTag(u);
    if (b.text !== u.text + tag) {
      b.text = u.text + tag;
      b.el.replaceChildren(h('b', {}, a.id, tag ? h('i', {}, tag) : null), u.text ? h('span', {}, u.text) : h('span', { class: 'snd' }, '🔊 …'));
    }
    const p = R.screen(a.x, labelY(a) + (a.y || 0), a.z);
    const hide = p.behind || p.x < -40 || p.y < 0 || p.x > R.w + 40 || p.y > R.h + 40 || ((R.camMode === 'pov' || R.camMode === 'human') && R.selected === a);
    b.el.hidden = hide;
    // kept on screen below the menu bar (a speaker near the top edge gets the bubble over them instead)
    if (!hide) { b.el.style.left = Math.max(130, Math.min(R.w - 130, p.x)) + 'px'; b.el.style.top = Math.max(p.y, 76 + b.el.offsetHeight) + 'px'; }
  }
  for (const [a, b] of bubbles) if (!seen.has(a)) { b.el.remove(); bubbles.delete(a); }
}

// ---------- conversations and speech ----------
// Lines go out to ROS and the speakers, and speech comes in from ROS, through `speech` (speech.js, made with `ros`).
// Conversations started or answered from ROS or the page are announced when the Talk window is closed.
function announceTalk(ev) {
  if ((ev.source !== 'ros' && ev.source !== 'gui') || isOpen('talk')) return;
  const msg = { started: ev.initiator === 'human' ? `${ev.human} calls ${ev.robot} over.` : `${ev.robot} asks ${ev.human} to talk.`, accepted: `${ev.human} agrees to talk.`,
    declined: `${ev.human} declines.`, ended: `Conversation ${ev.robot} ↔ ${ev.human} ended: ${ev.outcome}${ev.reason ? ' (' + ev.reason + ')' : ''}.` }[ev.event];
  if (msg) toast(msg, 3500);
}
// Speech for an agent that came in from ROS (text or audio).
function heard(kind, id, data) { speech.heard(sim, kind, id, data); talkDirty = true; }
// /interaction/start, response and end, from ROS or the page (parsed by Interactions.command in interact.js).
function talkCommand(cmd, data, source) {
  if (!sim) return null;
  const res = sim.talk.command(cmd, data, source);
  if (res?.error) toast(res.error, 6000);
  talkDirty = true;
  return res;
}

// The Talk window: sound, starting conversations, answering for people, typing lines as anyone, the transcript.
const talkForm = { robot: '', human: 'nearest', initiator: 'robot', respond: '', dialogue: '', speaker: '', text: '' };
let talkUI = null, talkHold = false;
// The Talk window. The dynamic parts (conversation list, transcript, speaker list) are kept in talkUI and updated
// by refreshTalk without rebuilding the form, so typing is never interrupted.
function paneTalk() {
  const p = $('[data-pane="talk"]'); if (!p || !sim) return; p.replaceChildren();
  const f = talkForm;
  const soundOn = h('input', { type: 'checkbox', onchange: e => voice.setOn(e.target.checked) }); soundOn.checked = voice.on;
  const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: voice.volume, title: 'Volume', oninput: e => voice.setVolume(+e.target.value) });
  const robots = { '': 'Nearest free robot', ...Object.fromEntries(sim.robots.map(r => [r.id, r.id])) };
  const people = { nearest: 'Nearest free person', ...Object.fromEntries(scenario.humans.map(g => ['group:' + g.id, `Nearest in group ${g.id}`])), ...Object.fromEntries(sim.humans.filter(x => x.active).map(x => [x.id, x.id])) };
  if (!(f.human in people)) f.human = 'nearest';
  if (!(f.robot in robots)) f.robot = '';
  const start = () => {
    const spec = { initiator: f.initiator };
    if (f.robot) spec.robot = f.robot;
    if (f.human.startsWith('group:')) spec.group = f.human.slice(6); else spec.human = f.human;
    if (f.respond) spec.respond = f.respond;
    const d = parseDialogue(f.dialogue); if (d) spec.dialogue = d;
    talkCommand('start', spec, 'gui');
  };
  const speaker = h('select', { class: 'f', onchange: e => { f.speaker = e.target.value; } });
  const send = () => {
    const i = (f.speaker || '').indexOf(':'), a = i > 0 && sim.findAgent(f.speaker.slice(i + 1), f.speaker.slice(0, i));
    if (!a) { toast('Choose who says it.'); return; }
    if (!f.text.trim()) return;
    sim.say(a, f.text, { source: 'gui' }); f.text = ''; text.value = ''; text.focus();
  };
  const text = h('input', { class: 'f', placeholder: 'Type a line, Enter to send', value: f.text, oninput: e => { f.text = e.target.value; },
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); send(); } } });
  const list = h('div', { style: 'display:grid;gap:6px', onpointerdown: () => { talkHold = true; } });
  const log = h('div', { class: 'tlog' }), soundNote = h('p', { class: 'sub' });
  p.append(
    h('h3', {}, 'Sound'),
    h('div', { style: 'display:flex;gap:12px;align-items:center' }, h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted);white-space:nowrap' }, soundOn, 'Play speech'), vol),
    soundNote,
    h('h3', {}, 'Start a conversation'),
    row('Robot', sel(f, 'robot', robots, { onchange: () => {} })),
    row('Person', sel(f, 'human', people, { onchange: () => {} })),
    row('Who starts', sel(f, 'initiator', { robot: 'The robot asks', human: 'The person calls the robot' }, { onchange: () => {} })),
    row('Answer', sel(f, 'respond', { '': 'As their group is set', ...RESPONSES }, { onchange: () => {} })),
    h('div', { style: 'display:grid;gap:4px' }, h('label', { class: 'sub' }, 'Dialogue (optional, one turn per line)'),
      h('textarea', { class: 'f dlg', spellcheck: 'false', oninput: e => { f.dialogue = e.target.value; },
        placeholder: 'R: Hello! Can I help you?\nH: Where is the exit?\nR: [wait 15]\n\nEmpty: the group\'s dialogue, or a free conversation (type the lines below, or send them from ROS).' }, f.dialogue)),
    h('div', { class: 'btns' }, h('button', { class: 'btn accent', onclick: start }, 'Start'), h('button', { class: 'btn', onclick: () => talkCommand('end', 'all', 'gui') }, 'End all')),
    h('h3', {}, 'Conversations'), list,
    h('h3', {}, 'Say something'),
    row('As', speaker),
    h('div', { style: 'display:flex;gap:6px' }, text, h('button', { class: 'btn', onclick: send }, 'Send')),
    h('p', { class: 'note' }, 'Typed lines appear above the speaker and go out on its audio_text topic; they are not spoken. Only scripted dialogue uses text to speech. Audio for any robot or person can come from its audio topic.'),
    h('h3', {}, 'Transcript'), log);
  talkUI = { list, log, speaker, soundNote, soundOn };
  talkDirty = true; refreshTalk();
}
// Update the Talk window's dynamic parts; each list is only rebuilt when its content key changes.
function refreshTalk() {
  if (!talkUI || !isOpen('talk') || !sim) return;
  const T = talkUI;
  T.soundOn.checked = voice.on;
  const eng = ros.tts ? `${ros.tts} on the ROS bridge (and published on the speaker's audio topic)` : speech.engine ? `${speech.engine} (from the page's server)` : window.speechSynthesis ? 'the browser\'s voices' : 'nothing (text only)';
  T.soundNote.textContent = (!voice.on ? 'Sound is off. ' : voice.blocked ? 'Click anywhere on the page to let the browser play sound. ' : '') + `Scripted lines are spoken with ${eng}.`;
  const agents = [...sim.robots.map(r => ['robot:' + r.id, 'Robot ' + r.id + (r.talk ? ' (talking)' : '')]),
    ...sim.humans.filter(x => x.active).sort((a, b) => (b.talk ? 1 : 0) - (a.talk ? 1 : 0)).map(x => ['human:' + x.id, x.id + (x.talk ? ' (talking)' : '')])];
  const keyS = agents.map(a => a.join('=')).join('|');
  if (keyS !== T.keyS) { T.keyS = keyS; T.speaker.replaceChildren(...agents.map(([v, l]) => h('option', { value: v }, l))); }
  if (!agents.some(a => a[0] === talkForm.speaker)) talkForm.speaker = agents[0]?.[0] || '';
  if (T.speaker.value !== talkForm.speaker) T.speaker.value = talkForm.speaker;
  const L = sim.talk.list, past = sim.talk.history.slice(-4).reverse();
  const keyA = L.map(I => [I.id, I.phase, I.decision, I.line].join(',')).join('|') + '/' + past.map(I => I.id).join('|');
  if (keyA !== T.keyA && !talkHold) {
    T.keyA = keyA;
    T.list.replaceChildren(...(L.length || past.length ? [...L, ...past].map(talkCard) : [h('p', { class: 'sub' }, 'None yet. Start one above, with a script event, or by publishing on /interaction/start.')]));
  }
  const tr = sim.transcript, last = tr.at(-1), keyT = tr.length + ':' + (last ? last.id + last.text : '');
  if (keyT !== T.keyT) {
    T.keyT = keyT;
    T.log.replaceChildren(...(tr.length ? tr.slice(-80).map(u => h('div', { class: 'tl ' + u.kind },
      h('span', { class: 't' }, fmt(u.t, 1)), h('b', {}, u.sid), h('span', {}, u.text || '🔊 (audio)'), h('i', {}, sourceTag(u) || 'script'))) : [h('p', { class: 'sub' }, 'Nothing said yet.')]));
    T.log.scrollTop = T.log.scrollHeight;
  }
}
// One conversation in the Talk window, with buttons to answer, speak as either side, or end it.
function talkCard(I) {
  const live = I.phase !== 'ended', waiting = live && (I.phase === 'asking' || I.phase === 'approach') && I.decision === null;
  const meta = [I.initiator === 'human' ? `${I.human.id} started it` : `${I.robot.id} asked`,
    I.decision === null ? `answer: ${RESPONSES[I.respond]?.split(' (')[0].toLowerCase()}` : `answer: ${I.decision ? 'yes' : 'no'}${I.by ? ' (' + I.by + ')' : ''}`,
    I.dialogue ? `line ${Math.min(I.line, I.dialogue.length)} of ${I.dialogue.length}` : 'free conversation', !live && I.reason ? I.reason : ''].filter(Boolean).join(' · ');
  return h('div', { class: 'card', style: 'padding:8px 10px;display:grid;gap:5px' + (live ? '' : ';opacity:.6') },
    h('div', { style: 'display:flex;gap:8px;align-items:center' }, h('span', { style: 'font:500 13px var(--font-data)' }, `${I.robot.id} ↔ ${I.human.id}`),
      h('span', { class: 'sub' }, I.id), h('span', { class: 'chip ' + (live ? 'talk' : 'end'), style: 'margin-left:auto' }, live ? PHASES[I.phase] : I.outcome)),
    h('div', { class: 'sub' }, meta),
    live ? h('div', { class: 'btns' },
      waiting ? [h('button', { class: 'btn sm accent', onclick: () => talkCommand('response', { human: I.human.id, accept: true }, 'gui') }, 'Accept'),
        h('button', { class: 'btn sm', onclick: () => talkCommand('response', { human: I.human.id, accept: false }, 'gui') }, 'Decline')] : null,
      h('button', { class: 'btn sm', onclick: () => { talkForm.speaker = 'robot:' + I.robot.id; refreshTalk(); } }, 'Speak as ' + I.robot.id),
      h('button', { class: 'btn sm', onclick: () => { talkForm.speaker = 'human:' + I.human.id; refreshTalk(); } }, 'Speak as ' + I.human.id),
      h('button', { class: 'btn sm danger', onclick: () => talkCommand('end', I.id, 'gui') }, 'End')) : null);
}

// ---------- camera + layers ----------
// Camera modes: orbit, top, follow (chase the selected robot), pov (robot sensor view, or 'human' eye view).
function setCam(mode) {
  if ((mode === 'follow' || mode === 'pov') && !R.selected) R.selected = sim.robots[0] || sim.humans[0] || null;
  if (mode === 'follow' && R.selected?.kind !== 'robot') R.selected = sim.robots[0] || R.selected;
  R.setCamera(mode === 'pov' && R.selected?.kind === 'human' ? 'human' : mode);
  document.querySelectorAll('#camSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.cam === mode));
}

// ---------- boot ----------
// ---------- menu bar and floating windows ----------
// The floating windows: key -> [title, function that fills its pane, optional extra CSS class].
// wins[key] = { el, pin, pinned, moved }. A pinned window stays open when another opens; a moved one stays put.
const WINDOWS = {
  world: ['World', () => paneWorld()], people: ['People', () => panePeople()],
  robots: ['Robots', () => paneRobots()], script: ['Script', () => paneScript(), 'wide'], talk: ['Talk', () => paneTalk(), 'wide'], results: ['Results', () => paneResults(), 'wide'],
  ros: ['ROS 2', () => paneRos()], camera: ['Camera images', () => paneCamera(), 'wide'], doors: ['Doors and elevators', () => paneDoors()], docs: ['Documentation', () => paneDocs(), 'docs'], library: ['Scenario library', () => paneLibrary(), 'wide'],
};
const wins = {}; let openDrop = null, hiddenSet = [], zTop = 7;
const svg = d => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); e.setAttribute('viewBox', '0 0 16 16'); e.setAttribute('fill', 'none'); e.setAttribute('stroke', 'currentColor'); e.setAttribute('stroke-width', '1.6'); e.innerHTML = d; return e; };
const isOpen = k => !!wins[k] && !wins[k].el.hidden;
const menuBtn = k => document.querySelector(`.menu[data-menu="${k}"]`);
function makeWindows() {
  for (const [k, [title, , cls]] of Object.entries(WINDOWS)) {
    const pane = $(`[data-pane="${k}"]`); pane.style.flex = '1';
    const pin = h('button', { title: 'Keep open', 'aria-pressed': 'false', 'aria-label': 'Keep open', onclick: e => { e.stopPropagation(); setPinned(k, !wins[k].pinned); } });
    pin.append(svg('<path d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6z"/><path d="M8 8.5V14"/>'));
    const close = h('button', { title: 'Close', 'aria-label': 'Close', onclick: () => closeWin(k) }); close.append(svg('<path d="M4 4l8 8M12 4l-8 8"/>'));
    const head = h('header', {}, h('b', {}, title), pin, close);
    const el = h('div', { class: 'win' + (cls ? ' ' + cls : ''), hidden: true, 'data-win': k, role: 'dialog', 'aria-label': title }, head, pane);
    $('#windows').append(el);
    wins[k] = { el, pin, pinned: false, moved: false };
    el.addEventListener('pointerdown', () => { el.style.zIndex = ++zTop; });
    // drag by the header; a moved window stays where you put it and stays open
    head.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId);
      const mv = ev => { el.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx)) + 'px'; el.style.top = Math.max(36, Math.min(innerHeight - 40, ev.clientY - dy)) + 'px'; wins[k].moved = true; };
      const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); if (wins[k].moved) setPinned(k, true); };
      head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up);
    });
  }
}
function setPinned(k, on) { wins[k].pinned = on; wins[k].pin.setAttribute('aria-pressed', on); updateMenuState(); }
// Open a window under its menu button, beside (not on top of) the windows that are already open.
function placeWin(el, anchor) {
  const top = $('#menubar').getBoundingClientRect().bottom + 6;
  const r = anchor?.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 12 };
  const w = el.offsetWidth, clampX = x => Math.max(8, Math.min(innerWidth - w - 8, x));
  // don't land on top of windows that are already open: try beside them, else cascade
  const others = Object.values(wins).filter(W => W.el !== el && !W.el.hidden).map(W => W.el.getBoundingClientRect());
  const hits = x => others.some(o => x < o.right && x + w > o.left && top < o.bottom);
  let x = clampX(r.left);
  if (hits(x)) {
    const cands = [...others.map(o => o.right + 8), ...others.map(o => o.left - w - 8)].filter(c => c >= 8 && c + w <= innerWidth - 8 && !hits(c));
    x = cands.length ? cands.sort((a, b) => Math.abs(a - r.left) - Math.abs(b - r.left))[0] : clampX(r.left + 28 * others.length);
  }
  el.style.top = (hits(x) ? top + 28 * others.length : top) + 'px';
  el.style.left = x + 'px';
  el.style.maxHeight = `calc(100vh - ${parseFloat(el.style.top) + 56}px)`;  // stop above the camera switcher (bottom left)
}
// Show a window (closing unpinned ones) and fill it.
function openWin(k, anchor) {
  const W = wins[k]; if (!W) return;
  for (const [o, X] of Object.entries(wins)) if (o !== k && !X.pinned && !X.el.hidden) X.el.hidden = true;
  closeDrop();
  W.el.hidden = false; W.el.style.zIndex = ++zTop;
  WINDOWS[k][1]();
  if (!W.moved) placeWin(W.el, anchor || menuBtn(k));
  updateMenuState();
}
function closeWin(k) { if (!wins[k]) return; wins[k].el.hidden = true; updateMenuState(); }
function toggleWin(k, anchor) { isOpen(k) ? closeWin(k) : openWin(k, anchor); }
function closeTransient() { closeDrop(); for (const [k, W] of Object.entries(wins)) if (!W.pinned && !W.el.hidden) closeWin(k); }
// E: hide every open window, or bring back the ones hidden last time.
function toggleAllWindows() {
  const open = Object.keys(wins).filter(isOpen);
  if (open.length) { hiddenSet = open; open.forEach(closeWin); }
  else hiddenSet.forEach(k => { wins[k].el.hidden = false; WINDOWS[k][1](); }), updateMenuState();
}
function updateMenuState() {
  for (const k of Object.keys(wins)) {
    const b = menuBtn(k); if (!b) continue;
    if (openDrop?.btn !== b) b.setAttribute('aria-expanded', 'false');
    b.classList.toggle('open', isOpen(k)); b.classList.toggle('pinned', isOpen(k) && wins[k].pinned);
  }
  for (const b of document.querySelectorAll('.menu')) if (openDrop?.btn !== b) b.setAttribute('aria-expanded', 'false');
}
function closeDrop() { if (!openDrop) return; openDrop.el.remove(); openDrop.btn.classList.remove('active'); openDrop = null; updateMenuState(); }
// Open the dropdown menu of a menu bar button. items: { label, run, checked, kbd } | { header } | '-' (separator).
function dropdown(btn, items) {
  closeDrop();
  const el = h('div', { class: 'dropdown', role: 'menu' }, items.filter(Boolean).map(it => it === '-' ? h('hr') : it.header ? h('div', { class: 'lbl' }, it.header)
    : h('button', { role: 'menuitem', onmousedown: e => e.preventDefault(), onclick: () => { closeDrop(); it.run(); } }, h('span', { class: 'ck' }, it.checked ? '✓' : ''), h('span', {}, it.label), h('kbd', {}, it.kbd || ''))));
  document.body.append(el);
  const r = btn.getBoundingClientRect();
  el.style.top = r.bottom + 'px'; el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left)) + 'px';
  el.style.zIndex = ++zTop + 10;
  btn.setAttribute('aria-expanded', 'true'); btn.classList.add('active'); openDrop = { btn, el };
}
function fileItems() {
  return [
    { label: 'New empty scenario', run: () => loadPreset('sandbox') },
    { label: 'Open scenario file…', run: () => pickFiles(false, openScenarioFile, '.json,application/json') },
    { label: 'Save scenario file', kbd: 'Ctrl S', run: saveScenario },
    '-',
    { label: 'Import URDF robot (folder)…', run: () => pickFiles(true, onUrdfFiles) },
    { label: 'Import URDF robot (files)…', run: () => pickFiles(false, onUrdfFiles, '.urdf,.xacro,.stl,.dae,.obj,.glb,.gltf,.png,.jpg,.jpeg') },
    { label: 'Import world mesh…', run: () => pickFiles(false, onWorldFile, '.glb,.gltf,.obj,.stl') },
    '-',
    { label: 'Copy trajectories (CSV)', run: () => copyText(sim.trajectoryCSV()) },
    { label: 'Copy metrics (JSON)', run: () => copyText(JSON.stringify(sim.summary(), null, 2)) },
  ];
}
// Floors (worlds with several): show them all, or one floor and those below it (PageUp / PageDown); and the window
// for doors and elevators.
function floorItems() {
  const F = R.env?.floors; if (!(F?.length > 1) && !sim?.doors.length && !sim?.lifts.length) return [];
  const out = ['-'];
  if (F?.length > 1) out.push({ header: 'Floor' }, { label: 'All floors', checked: R.viewLevel == null, run: () => setFloor(null) },
    ...[...F].reverse().map(f => ({ label: f.label, checked: R.viewLevel === f.level, run: () => setFloor(f.level) })));
  if (sim?.doors.length || sim?.lifts.length) out.push({ label: 'Doors and elevators…', checked: isOpen('doors'), run: () => toggleWin('doors', menuBtn('view')) });
  return out;
}
function setFloor(level) {
  R.setViewLevel(level);
  const f = level == null ? null : R.env.floors.find(x => x.level === level);
  toast(f ? `Showing ${f.label} (and the floors below)` : 'Showing all floors');
}
// Step the floor shown up or down.
function stepFloor(d) {
  const F = R.env?.floors; if (!(F?.length > 1)) return;
  const lv = F.map(f => f.level), i = R.viewLevel == null ? lv.length - 1 : lv.indexOf(R.viewLevel);
  const j = Math.max(0, Math.min(lv.length - 1, i + d)); setFloor(j === lv.length - 1 && d > 0 ? null : lv[j]);
}
// The Doors and elevators window: every door with its state, buttons to close it, part-open it or open it wide, its
// opening in per cent, and a button to have someone hold it for a robot (or let go); every elevator with its floor and
// buttons to call it and to open or close its doors.
function paneDoors() {
  const p = $('[data-pane="doors"]'); p.replaceChildren();
  if (!sim) return;
  const lvName = l => R.env?.floors?.find(f => f.level === l)?.label ?? `Level ${l}`;
  if (sim.lifts.length) p.append(h('h4', {}, 'Elevators'));
  for (const L of sim.lifts) {
    const state = L.phase === 'moving' ? `moving to ${lvName(L.target)}` : `at ${lvName(L.at)}, doors ${L.open ? 'open' : 'closed'}`;
    p.append(h('div', { class: 'sub' }, `${L.label} (${L.id}): ${state}`),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 10px' },
        ...[...L.levels].reverse().map(l => h('button', { class: 'btn', disabled: L.target === l && L.phase !== 'idle', onclick: () => { sim.callLift(L.id, l); paneDoors(); } }, lvName(l))),
        h('button', { class: 'btn', disabled: L.phase !== 'idle', onclick: () => { sim.liftDoors(L.id, 'toggle'); paneDoors(); } }, L.open ? 'Close doors' : 'Open doors')));
  }
  if (sim.doors.length) p.append(h('h4', {}, 'Doors'), h('p', { class: 'sub' }, 'Click a door in the view to open or close it, or use the buttons. A closed door blocks its doorway for people and robots; a part-open one leaves the gap beside its leaf. The % field sets how far it is open. Hold: the nearest free person opens it (as far as it is open now, wide open if shut) and holds it for the nearest robot; changing the opening while it is held moves the holder with it.'));
  for (const st of sim.doorStates()) {
    const set = v => () => { sim.setDoor(st.id, v); paneDoors(); };
    // (Hold: held as far open as the door is now, or wide open when it is shut)
    const hold = () => { const res = sim.holdDoor(st.holder ? { door: st.id, open: 'release' } : { door: st.id, open: st.open > 0 ? st.open : 'full' }); if (res.error) toast(`Door not held: ${res.error}`); paneDoors(); };
    // the opening in per cent: shuts, part-opens or opens the door (a person holding it moves with it; 0 lets go)
    const pct = h('input', { class: 'f', type: 'number', min: 0, max: 100, step: 5, value: st.percent, style: 'width:64px', title: 'Opening (%)',
      onchange: e => { const v = Math.min(100, Math.max(0, +e.target.value || 0)); sim.setDoor(st.id, v / 100); paneDoors(); } });
    const what = st.state === 'partial' ? `part open (${st.percent}%)` : st.state;
    p.append(h('div', { style: 'display:flex;align-items:center;gap:6px;margin:3px 0;flex-wrap:wrap' },
      h('span', { style: 'flex:1;min-width:140px' }, st.label, h('span', { class: 'sub' }, ` · ${st.id}${R.env?.floors?.length > 1 ? ' · ' + lvName(st.level) : ''} · ${what}${st.holder ? ` · held by ${st.holder} for ${st.robot}` : ''}`)),
      h('button', { class: 'btn sm', 'aria-pressed': st.state === 'closed', onclick: set(false) }, 'Close'),
      h('button', { class: 'btn sm', 'aria-pressed': st.state === 'partial', onclick: set('partial') }, 'Partial'),
      h('button', { class: 'btn sm', 'aria-pressed': st.state === 'open', onclick: set(true) }, 'Open'),
      pct, h('span', { class: 'sub' }, '%'),
      h('button', { class: 'btn sm', onclick: hold }, st.holder ? 'Let go' : 'Hold')));
  }
}
function viewItems() {
  const ov = (k, label) => ({ label, checked: R.show[k] !== false, run: () => { R.show[k] = R.show[k] === false; } });
  const cam = R.camMode === 'human' ? 'pov' : R.camMode;
  return [
    { header: 'Camera' },
    ...[['orbit', 'Orbit', '1'], ['top', 'Top-down', '2'], ['follow', 'Chase robot', '3'], ['pov', 'Robot / person view', '4']].map(([m, l, k]) => ({ label: l, kbd: k, checked: cam === m, run: () => setCam(m) })),
    { label: 'Frame the whole world', run: () => { setCam('orbit'); R._frameCamera(R.env); } },
    ...floorItems(),
    '-', { header: 'Overlays' },
    ov('space', 'Personal space'), ov('paths', 'Robot plans and goals'), ov('groups', 'Groups and queues'), ov('talk', 'Conversation links'), ov('regions', 'Spawn and goal regions'), ov('trails', 'Robot trails'), ov('labels', 'Name labels'), ov('sensors', 'Sensor rays'),
    { label: 'Camera images (colour and depth)', checked: isOpen('camera'), run: () => openCameraView() },
    '-', { header: 'Render quality' },
    ...[['low', 'Low (fast)'], ['medium', 'Medium'], ['high', 'High (soft shadows, AO)']].map(([q, l]) => ({ label: l, checked: R.quality === q, run: () => R.setQuality(q) })),
    { header: `${Math.round(fps)} fps on ${R.gpuSoftware ? 'no GPU (software)' : R.gpu}` },
    '-',
    { label: 'Inspector panel', checked: !$('#readout').hidden, run: () => { $('#readout').hidden = !$('#readout').hidden; } },
    { label: 'Hide or restore windows', kbd: 'E', run: toggleAllWindows },
  ];
}
// Each editor menu opens its window from the first item; the rest are shortcuts into that editor.
const editorItem = (k, label) => ({ label: label || WINDOWS[k][0] + ' editor', checked: isOpen(k), run: () => isOpen(k) ? closeWin(k) : openWin(k, menuBtn(k)) });
const MENU_ITEMS = {
  world: () => {
    const env = scenario.env, cur = env.model ? null : env.preset;
    return [
      editorItem('world'),
      '-',
      { label: running ? 'Pause' : 'Play', kbd: 'Space', run: () => $('#playBtn').click() },
      { label: 'Restart', kbd: 'R', run: () => rebuild(false) },
      { label: 'New random seed', run: () => { scenario.seed = (Math.random() * 1e6) | 0; changed(true); } },
      '-', { header: 'Place' },
      ...Object.entries(ENV_PRESETS).map(([k, v]) => ({ label: v.label, checked: cur === k, run: () => setPlace(k) })),
      ...WORLDS.map(w => ({ label: '★ ' + (w.label || w.key), run: () => setPlace('world:' + w.key) })),
      '-', { header: 'Lighting' },
      ...lightingOptions(env).map(l => ({ label: l[0].toUpperCase() + l.slice(1), checked: env.lighting === l, run: () => { env.lighting = l; changed(true); } })),
      '-',
      { label: 'Remove an obstacle by clicking', run: () => setTool({ kind: 'erase' }, 'Click near an obstacle to remove it') },
      { label: 'Clear all obstacles', run: () => { materializeObstacles(); scenario.env.obstacles = []; changed(true); } },
    ];
  },
  people: () => [
    editorItem('people'),
    '-',
    { label: 'Add a group…', run: () => setTool({ kind: 'addGroup' }, 'Click the floor where the new group should appear') },
  ],
  robots: () => [
    editorItem('robots'),
    '-',
    { label: 'Add a robot…', run: () => setTool({ kind: 'addRobot' }, 'Click the floor to place a new robot') },
    { label: 'Import URDF robot (folder)…', run: () => pickFiles(true, onUrdfFiles) },
  ],
  script: () => [editorItem('script'), '-', { label: 'Copy scenario JSON', run: () => copyText(JSON.stringify(scenario, null, 2)) }],
  talk: () => [
    editorItem('talk', 'Conversations and speech'),
    '-',
    { label: 'Robot talks to the nearest person', run: () => talkCommand('start', { human: 'nearest' }, 'gui') },
    R.selected?.kind === 'human' ? { label: `${R.selected.id} calls a robot over`, run: () => talkCommand('start', { human: R.selected.id, initiator: 'human' }, 'gui') } : null,
    sim?.talk.list.length ? { label: 'End all conversations', run: () => talkCommand('end', 'all', 'gui') } : null,
    '-',
    { label: 'Play speech', checked: voice.on, run: () => voice.setOn(!voice.on) },
  ],
  results: () => [
    editorItem('results', 'Results and batch runs'),
    '-',
    { label: 'Copy trajectories (CSV)', run: () => copyText(sim.trajectoryCSV()) },
    { label: 'Copy metrics (JSON)', run: () => copyText(JSON.stringify(sim.summary(), null, 2)) },
    results.length ? { label: `Copy trials (CSV, ${results.length})`, run: () => copyText(toCSV(results)) } : null,
    results.length ? { label: 'Clear trials', run: () => { results = []; if (isOpen('results')) paneResults(); } } : null,
  ],
  ros: () => [
    editorItem('ros', 'ROS 2 bridge'),
    '-',
    ros.connected || ros.state === 'connecting'
      ? { label: 'Disconnect', run: () => ros.disconnect() }
      : { label: 'Connect', run: () => { let u = ''; try { u = localStorage.getItem(ROS_URL_KEY) || ''; } catch {} ros.connect(ros.url || u || 'ws://localhost:9095'); } },
  ],
};
function helpItems() {
  return [
    { label: 'Documentation', kbd: 'F1', run: () => openWin('docs', menuBtn('help')) },
    { label: 'Scenario library', checked: isOpen('library'), run: () => isOpen('library') ? closeWin('library') : openWin('library', menuBtn('help')) },
    { label: 'Keyboard shortcuts', run: () => toast('Space play/pause · R restart · 1–4 cameras · T talk window · M sound on/off · E hide/restore windows · PageUp/PageDown floor above/below · Esc close windows or cancel a tool · Enter finish waypoints · Ctrl S save scenario · F1 documentation', 9000) },
    { label: 'About', run: () => toast('CoHuRo: a simulator for humans and robots sharing space, with URDF robots and a ROS 2 bridge. three.js (MIT), urdf-loader (Apache-2.0), TurtleBot3 (Apache-2.0), MakeHuman characters (CC0), Universal Animation Library by Quaternius (CC0), Poly Haven skies and textures (CC0).', 9000) },
  ];
}
// The menu bar: File, one menu per editor window, View and Help. Hovering another menu while one is open switches
// to it, and the arrow keys move between them.
function buildMenus() {
  makeWindows();
  const bar = $('#menubar');
  const items = { file: fileItems, ...MENU_ITEMS, view: viewItems, help: helpItems };
  const menus = [];
  const show = b => dropdown(b, items[b.dataset.menu]());
  const mk = (label, key) => {
    // mousedown is cancelled so the button never takes keyboard focus: Space then always means play/pause
    const b = h('button', { class: 'menu', 'data-menu': key, 'aria-expanded': 'false', 'aria-haspopup': 'true', onmousedown: e => e.preventDefault() }, label);
    b.addEventListener('click', () => { if (openDrop?.btn === b) closeDrop(); else show(b); });
    b.addEventListener('pointerenter', () => { if (openDrop && openDrop.btn !== b && menus.includes(openDrop.btn)) show(b); });
    bar.append(b); menus.push(b); return b;
  };
  mk('File', 'file');
  bar.append(h('span', { class: 'menu-sep' }));
  for (const k of ['world', 'people', 'robots', 'script', 'talk', 'results', 'ros']) mk(WINDOWS[k][0], k);
  bar.append(h('span', { class: 'menu-sep' }));
  mk('View', 'view');
  mk('Help', 'help');
  window.addEventListener('keydown', e => {
    if (!openDrop || !menus.includes(openDrop.btn) || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const i = menus.indexOf(openDrop.btn), n = menus.length;
    show(menus[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n]);
  });
  document.addEventListener('pointerdown', e => { if (openDrop && !openDrop.el.contains(e.target) && !openDrop.btn.contains(e.target)) closeDrop(); }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'F1') { e.preventDefault(); toggleWin('docs', menuBtn('help')); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveScenario(); }
  });
  window.addEventListener('resize', () => { for (const [k, W] of Object.entries(wins)) if (isOpen(k) && !W.moved) placeWin(W.el, menuBtn(k) || menuBtn('help')); });
}

// ---------- files ----------
// Open the browser's file picker (a whole folder when dir is true) and pass the chosen files to cb.
function pickFiles(dir, cb, accept) {
  const inp = h('input', { type: 'file', multiple: true, accept: accept || null, style: 'display:none' });
  if (dir) { inp.webkitdirectory = true; inp.setAttribute('directory', ''); }
  inp.onchange = () => { const f = [...inp.files]; inp.remove(); if (f.length) cb(f); };
  document.body.append(inp); inp.click();
}
async function openScenarioFile(files) {
  try { scenario = normalizeScenario(JSON.parse(await files[0].text())); presetKey = null; await rebuild(false); renderPanes(); toast(`Opened ${files[0].name}.`); }
  catch (e) { toast('That file is not a scenario: ' + e.message, 7000); }
}
// Download the scenario as JSON (on the hosted page, copy it instead).
function saveScenario() {
  const text = JSON.stringify(scenario, null, 2);
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: (scenario.name || 'scenario').toLowerCase().replace(/[^a-z0-9]+/g, '_') + '.json' });
  document.body.append(a); a.click(); a.remove();
  toast('Scenario saved to your downloads. Put it in web/scenarios/ and list it in scenarios/index.json to add it to the library.', 7000);
}
// Import a URDF robot from files picked in the browser.
async function onUrdfFiles(files) {
  toast(`Reading ${files.length} file${files.length > 1 ? 's' : ''}…`, 2500);
  try {
    const rec = await importFiles(files);
    if (bundledModels.has(rec.name)) rec.replaces = bundledModels.get(rec.name).label || rec.name;
    registerUrdfType(rec);
    const m = rec.meta;
    toast(`Imported ${rec.name}: footprint radius ${m.radius} m, ${m.wheels.length} drive wheels. Robots → Add to scenario places it.`, 8000);
    if (rec.missing.length) toast(`${rec.missing.length} mesh file(s) were not in the selection: ${rec.missing.slice(0, 3).join(', ')}${rec.missing.length > 3 ? '…' : ''}`, 9000);
    rec.warnings.forEach(w => toast(w, 9000));
    openWin('robots');
  } catch (e) { toast('URDF import failed: ' + e.message, 8000); }
}
// Import a world mesh: it becomes a custom place with the mesh as its world (STL files are assumed Z-up).
async function onWorldFile(files) {
  const f = files[0];
  try {
    const url = await importWorldFile(f);
    scenario.env = { preset: 'custom', model: { url, scale: 1, zUp: /\.stl$/i.test(f.name) }, lighting: 'bright' };
    await rebuild(true); renderPanes(); openWin('world');
    toast(`World mesh ${f.name} loaded. Use World to scale or rotate it; walls and furniture are obstacles now.`, 8000);
  } catch (e) { toast('World mesh import failed: ' + e.message, 8000); }
}

// ---------- documentation ----------
// Help -> Documentation: the documentation site (web/docs/, built from the pages in docs/ by tools/build_docs.py),
// shown in the window. Its pages link to each other, and its sidebar has a link to open it in a tab of its own.
function paneDocs() {
  const p = $('[data-pane="docs"]');
  if (p.querySelector('iframe')) return;
  p.style.padding = '0';
  p.replaceChildren(h('iframe', { src: 'docs/index.html', title: 'Documentation', class: 'docframe' }));
}

// ---------- libraries: robots, worlds and scenarios that ship next to the page ----------
// Load what ships next to the page: URDF robots (robots/index.json) and robots imported in this browser, extra
// scenarios (scenarios/index.json) and worlds (worlds/index.json). Missing or broken entries are skipped.
// Robot bodies: the bundled ones (robots/index.json), then the ones imported in this browser. An imported robot with
// a bundled one's name replaces it (its card says so; Forget brings the bundled one back). Loaded one after the other,
// so which one wins does not depend on which finished loading first.
const bundledModels = new Map();
async function loadLibraries() {
  for (const rec of await loadManifest('robots/index.json')) bundledModels.set(rec.name, rec);
  for (const rec of await loadImported()) if (bundledModels.has(rec.name)) rec.replaces = bundledModels.get(rec.name).label || rec.name;
  for (const rec of [...MODELS.values()]) await buildBody(rec);
  await loadImportedWorlds();
  const json = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  try {
    for (const f of await json('scenarios/index.json')) {
      try {
        const path = f.startsWith('scenarios/') ? f : 'scenarios/' + f, sc = await json(path);
        sc.key ??= path.replace(/^.*\//, '').replace(/\.json$/, '');
        if (!SCENARIOS.find(x => x.key === sc.key)) SCENARIOS.push(sc);
      } catch (e) { console.warn('Scenario file skipped:', f, e.message); }
    }
  } catch {}
  try { for (const w of await json('worlds/index.json')) if (w?.key && w.env) WORLDS.push(w); } catch {}
}

// ---------- ROS 2 bridge ----------
// The ROS 2 link and what it may do in the page: set goals, play / pause / reset / speed / load / seed, report
// frame names and joint states, build robots from /robot_description, load scenarios, deliver speech and
// conversation commands.
const ros = new RosLink({
  setGoal: (id, x, z, yaw = null) => { if (!sim.robots.find(r => r.id === id)) return; sim.setRobotGoal(id, x, z, undefined, yaw); const sp = scenario.robots.find(r => r.id === id); if (sp) { sp.goal = { x: +x.toFixed(2), z: +z.toFixed(2) }; } },
  control: (cmd, value) => {
    if (cmd === 'play') { if (sim.ended) rebuild(false).then(() => setRunning(true)); else setRunning(true); }
    else if (cmd === 'pause') setRunning(false);
    else if (cmd === 'reset') rebuild(false);
    else if (cmd === 'speed') { speed = Math.max(0.1, Math.min(8, +value || 1)); $('#speedSel').value = String(speed); }
    else if (cmd === 'load') { if (SCENARIOS.find(s => s.key === value)) loadPreset(value); else toast(`ROS asked for unknown scenario "${value}".`); }
    else if (cmd === 'seed') { scenario.seed = +value | 0; rebuild(false).then(renderPanes); }
    // door <id> [open|close|toggle|partial|full|<0 to 1>|<n>%]; lift <id> <level> | lift <id> open|close|toggle
    else if (cmd === 'door') { const [id, a = 'toggle'] = String(value || '').split(/\s+/); if (!sim.setDoor(id, a)) toast(`ROS: no door "${id}"`); if (isOpen('doors')) paneDoors(); }
    else if (cmd === 'lift') {
      const [id, a] = String(value || '').split(/\s+/);
      if (/^-?\d+$/.test(a)) sim.callLift(id, +a); else sim.liftDoors(id, a === 'open' ? true : a === 'close' ? false : 'toggle');
      if (isOpen('doors')) paneDoors();
    }
  },
  // /door/hold: "<door> [full|partial|<0 to 1>|<n>%|release] [robot <id>] [human <id>] [group <id>] [follow]", or JSON with the
  // fields of the holdDoor script event
  doorHold: data => {
    let spec = null;
    if (/^\s*\{/.test(data)) try { spec = JSON.parse(data); } catch (e) { toast('ROS: /door/hold is not valid JSON: ' + e.message); return; }
    if (!spec) {
      const w = String(data || '').trim().split(/\s+/); spec = { door: w[0] };
      for (let i = 1; i < w.length; i++) if (['robot', 'human', 'group'].includes(w[i])) spec[w[i]] = w[++i]; else if (w[i] === 'follow') spec.follow = true; else spec.open = w[i];
    }
    const res = sim.holdDoor(spec); if (res.error) toast(`ROS: door not held: ${res.error}`);
    if (isOpen('doors')) paneDoors();
  },
  // /humans/task: "<person> follow [<robot>] [<dist>]", "<person> lift [<robot>] [<level>] [follow]", "<person> stop", or
  // JSON with the fields of Sim.humanTask ({ human, task, robot, dist, lift, to, follow, timeout, say })
  humanTask: data => {
    if (!sim) return;
    let spec = null;
    if (/^\s*\{/.test(data)) try { spec = JSON.parse(data); } catch (e) { toast('ROS: /humans/task is not valid JSON: ' + e.message); return; }
    if (!spec) {
      const [human, task, ...rest] = String(data || '').trim().split(/\s+/); spec = { human, task };
      for (const w of rest) if (w.toLowerCase() === 'follow') spec.follow = true; else if (/^-?\d+(\.\d+)?$/.test(w)) spec[String(task).toLowerCase() === 'lift' ? 'to' : 'dist'] = +w; else spec.robot = w;
    }
    const res = sim.humanTask(spec); if (res.error) toast(`ROS: /humans/task: ${res.error}`);
  },
  baseFrame: r => /^urdf:/.test(r.type) ? (MODELS.get(r.type.slice(5))?.rootLink || 'base_link') : 'base_link',
  joints: r => R.jointState(r),
  robotTf: r => ROBOT_TYPES[r.type]?.tf || [],   // a URDF body's fixed joints, for static TF
  urdf: async (xml, port) => {
    let host = location.hostname || 'localhost'; try { host = new URL(ros.url).hostname; } catch {}
    try {
      const rec = await registerFromRos(xml, `http://${host}:${port}`);
      registerUrdfType(rec);
      toast(`Robot description "${rec.label}" received from ROS. Robots → Add to scenario uses it.`, 8000);
      if (isOpen('robots')) paneRobots();
    } catch (e) { toast('Could not build the robot from /robot_description: ' + e.message, 8000); }
  },
  loadJSON: obj => { scenario = normalizeScenario(obj); presetKey = null; rebuild(false).then(() => { renderPanes(); setRunning(true); }); toast('Scenario received from ROS.'); },
  speech: m => heard(m.kind, m.agent, { text: m.text }),
  speechAudio: m => heard(m.kind, m.agent, { bytes: Uint8Array.from(atob(m.data || ''), c => c.charCodeAt(0)) }),
  interaction: m => talkCommand(m.cmd, m.data, 'ros'),
});
const speech = new Speech({ voice, ros, voiceInfo: a => R.voiceInfo(a), warn: msg => toast(msg, 7000), onEvent: announceTalk,
  pageTTS: /^https?:$/.test(location.protocol) });
const ROS_URL_KEY = KEYS.rosUrl;
// Topic namespace and frames of a robot: the bridge's (once connected), else the default the bridge uses (the
// first robot at the root, others under /<id>).
function rosNaming(id, idx) {
  const info = ros.info?.robots?.[id];
  if (info) return info;
  const root = idx === 0;
  return { ns: root ? '' : '/' + id, frames: { odom: root ? 'odom' : id + '/odom', base: root ? 'base_link' : id + '/base_link' } };
}
// The button that puts a robot on /robot_pose, in its card in the Robots and the ROS 2 window. /robot_pose is one topic
// for one robot, and the bridge holds the choice: choosing a robot takes the topic from the one that had it. Without a
// bridge that has the topic the button is greyed out and says why.
function poseBtn(id) {
  const b = h('button', { class: 'btn sm', style: 'justify-self:start', 'data-pose-robot': id, onclick: () => ros.send({ op: 'pose_robot', id: ros.info?.pose_robot === id ? 'none' : id }) });
  syncPoseBtn(b); return b;
}
function syncPoseBtn(b) {
  const id = b.dataset.poseRobot, can = ros.connected && !!ros.info && 'pose_robot' in ros.info, posed = can && ros.info.pose_robot === id;
  b.disabled = !can;
  b.textContent = posed ? 'Stop publishing /robot_pose' : !ros.connected ? 'Publish /robot_pose (connect to ROS 2 first)' : !can ? 'Publish /robot_pose (restart the bridge first)' : 'Publish /robot_pose for this robot';
  b.classList.toggle('on', posed);
  b.title = !ros.connected ? 'Connect to the ROS 2 bridge first (ROS 2 window).'
    : !can ? 'The bridge that is running does not have /robot_pose. Restart it (after colcon build, if it was not built with --symlink-install).'
    : posed ? 'This robot\'s pose in the map frame is on /robot_pose.'
    : 'One robot at a time has its pose on /robot_pose. Choosing this one takes the topic from ' + (ros.info.pose_robot || 'no one') + '.';
}
// The ROS 2 window: connection, and the topics of every robot in this scenario.
function paneRos() {
  const p = $('[data-pane="ros"]'); if (!p) return; p.replaceChildren();
  let saved = ''; try { saved = localStorage.getItem(ROS_URL_KEY) || ''; } catch {}
  const url = h('input', { class: 'f', id: 'rosUrl', value: ros.url || saved || 'ws://localhost:9095', spellcheck: 'false', style: 'font:12.5px var(--font-data)' });
  const st = { off: ['Not connected', 'end'], connecting: ['Connecting…', 'pause'], connected: ['Connected', 'run'], closed: ['Disconnected', 'end'], error: ['Not connected', 'end'] }[ros.state];
  p.append(...[
    h('h3', {}, 'ROS 2 bridge'),
    h('p', { class: 'sub' }, 'Publishes /clock, /tf, /map, odometry, every robot\'s sensors (2D and 3D lidars, RGB and RGB-D cameras) and people markers to ROS 2, and takes /cmd_vel and goals back. Start the bridge (ros2 launch cohuro_bridge sim.launch.py), then connect.'),
    row('Bridge URL', url),
    h('div', { class: 'btns', style: 'align-items:center' },
      ros.connected || ros.state === 'connecting'
        ? h('button', { class: 'btn', onclick: () => ros.disconnect() }, 'Disconnect')
        : h('button', { class: 'btn accent', onclick: () => { try { localStorage.setItem(ROS_URL_KEY, url.value.trim()); } catch {} ros.connect(url.value.trim()); } }, 'Connect'),
      h('span', { class: 'chip ' + st[1] }, st[0]),
      ros.connected ? h('span', { class: 'sub', style: 'font:11.5px var(--font-data)' }, `↑${ros.tx} ↓${ros.rx}`) : null,
      ros.connected && ros.dropped ? h('span', { class: 'sub', style: 'font:11.5px var(--font-data)', title: 'Point clouds and images left out because the link could not keep up. /clock, /tf, odometry and 2D scans are never left out.' }, `${ros.dropped} sensor frames dropped`) : null),
    ros.error ? h('p', { class: 'note', style: 'border-color:var(--bad)' }, ros.error) : null,
    h('h3', {}, 'Topics for this scenario'),
    ...sim.robots.map((r, i) => {
      const n = rosNaming(r.id, i), ext = r.planner === 'external';
      const posed = ros.connected && ros.info?.pose_robot === r.id;
      return h('div', { class: 'card', style: 'padding:9px 10px;display:grid;gap:4px' },
        h('div', { style: 'display:flex;gap:8px;align-items:center' }, h('span', { class: 'dot', style: 'background:var(--robot)' }), h('span', { class: 'id', style: 'font:500 13px var(--font-data)' }, r.id),
          h('span', { class: 'chip ' + (ext ? 'run' : 'end'), style: 'margin-left:auto' }, ext ? 'Driven by ROS' : 'Built-in planner')),
        h('div', { style: 'font:11.5px/1.6 var(--font-data);color:var(--muted)' },
          h('div', {}, `${n.ns}/cmd_vel  ← Twist`), h('div', {}, `${n.ns}/odom`),
          posed ? h('div', { style: 'color:var(--fg)' }, '/robot_pose', h('span', { style: 'color:var(--muted)' }, '  (PoseStamped, this robot in the map frame)')) : null, h('div', {}, `${n.ns}/goal_pose ← PoseStamped`),
          ...(r.sensors || []).filter(s => s.enabled).map(s => h('div', { style: 'color:var(--fg)' }, sensorTopics(s).map(t => `${n.ns}/${t}`).join('  '),
            h('span', { style: 'color:var(--muted)' }, `  (${SENSOR_TYPES[s.type].split(' (')[0]}, frame ${s.frame})`))),
          mergedSpec(r) ? h('div', { style: 'color:var(--fg)' }, `${n.ns}/scan`, h('span', { style: 'color:var(--muted)' }, `  (all 2D lidars merged, frame ${mergedSpec(r).frame})`)) : null,
          h('div', {}, `${n.ns}/audio  ${n.ns}/audio_text  ⇄ speech`),
          ext ? h('div', {}, `${n.ns}/sim_goal → (for Nav2)`) : null, h('div', {}, `tf: map → ${n.frames.odom} → ${n.frames.base}`),
          /^urdf:/.test(r.type) ? h('div', {}, `${n.ns}/joint_states (wheel joints)`) : null),
        !ext ? h('button', { class: 'btn sm', style: 'justify-self:start', onclick: () => { const sp = scenario.robots.find(x => x.id === r.id); if (sp) { sp.planner = 'external'; changed(true); } } }, 'Let ROS drive this robot') : null,
        poseBtn(r.id));
    }),
    h('div', { style: 'font:11.5px/1.6 var(--font-data);color:var(--muted)' },
      h('div', {}, 'Shared: /clock /map /tf /tf_static'), h('div', {}, '/humans/markers /humans/poses /humans/state'),
      h('div', {}, '/sim/metrics /sim/status /sim/notes'), h('div', {}, '/robot_description ← URDF becomes a robot body'), h('div', {}, '/sim/control ← "play" | "pause" | "reset" | "load <key>" | "pose_robot <id>"'), h('div', {}, '/sim/scenario ← scenario JSON'),
      h('div', {}, '/humans/<person>/audio, audio_text ⇄ speech' + (ros.info && !ros.info.human_topics ? ' (off: human_topics:=false)' : '')),
      h('div', {}, '/interaction/start | response | end ← conversations'), h('div', {}, '/interaction/state  /sim/speech →'),
      h('div', {}, '/door/hold ← "<door> full | partial | <n>% | release"'), h('div', {}, '/door/state →'),
      h('div', {}, 'Text to speech: ' + (ros.tts || (ros.connected ? 'none on the bridge' : '–')))),
    h('p', { class: 'note' }, 'The first robot in the scenario uses root topics and frames (/cmd_vel, odom, base_link), so Nav2 and RViz work with their defaults. Other robots are namespaced by id.'),
  ].filter(Boolean));
}
ros.onChange(() => {
  const chip = $('#rosChip');
  if (chip) { chip.hidden = ros.state === 'off'; chip.textContent = ros.connected ? 'ROS 2' : ros.state === 'connecting' ? 'ROS…' : 'ROS ✕'; chip.className = 'chip ' + (ros.connected ? 'run' : ros.state === 'connecting' ? 'pause' : 'end'); }
  if (isOpen('ros') || ros.state === 'error') paneRos();
  document.querySelectorAll('[data-pose-robot]').forEach(syncPoseBtn);  // the Robots window: only its buttons, so an edit under way keeps its focus
  if (ros.state === 'error' && ros.error) toast(ros.error, 6000);
});
// Connect to the bridge automatically: from ?ros=ws://... in the URL, or from ros.json, which the bridge's own web
// server provides (serve.py has none, so the page then runs without ROS).
async function autoConnectRos() {
  try {
    const q = new URLSearchParams(location.search).get('ros');
    if (q) { ros.connect(q); return; }
    if (!/^https?:$/.test(location.protocol)) return;
    const r = await fetch('ros.json', { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    if (j && j.ws_port) ros.connect(`ws://${location.hostname || 'localhost'}:${j.ws_port}`);
  } catch {}
}

// Start-up: renderer, characters, libraries, then the scenario named in the URL hash (or the plaza).
// window.__cohuro exposes the internals to automated tests (tools/check_animation.mjs) and the browser console.
async function boot() {
  const canvas = $('#view');
  R = new Renderer(canvas, 'assets/');
  const fit = () => R.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', fit); fit();
  R.setQuality(window.innerWidth < 820 ? 'low' : 'medium');
  R.onWarn = msg => toast(msg, 7000);
  if (R.gpuSoftware) toast('The browser is drawing without a GPU (software WebGL), so the frame rate will be low. Turn on hardware acceleration in the browser settings; see Rendering speed in the documentation.', 12000);
  R.levelOf = r => voice.level('robot:' + r.id);  // robot lights pulse with their voice
  R.sensors = sensorHub;                          // the sensor-ray overlay draws the hub's results
  speech.probe();
  $('#loadMsg').textContent = 'Loading people…';
  await R.loadHumans(f => { $('#loadBar').style.width = (f * 70) + '%'; });
  $('#loadMsg').textContent = 'Loading robots and scenarios…'; $('#loadBar').style.width = '78%';
  await loadLibraries();
  $('#loadMsg').textContent = 'Lighting the scene…'; $('#loadBar').style.width = '88%';
  $('#scenarioSel').append(...SCENARIOS.map(s => h('option', { value: s.key }, s.name)), h('option', { value: '__custom', disabled: true }, 'Custom (edited)'));
  const start = (location.hash || '').slice(1);
  await loadPreset(SCENARIOS.find(s => s.key === start) ? start : 'plaza');
  $('#loadBar').style.width = '100%';
  $('#loading').remove();
  wire(); loop(); autoConnectRos();
  window.__cohuro = { R, get sim() { return sim; }, setCam, loadPreset, get scenario() { return scenario; }, rebuild, voice, ros, talkCommand, heard };
}

// Connect the static controls of index.html (play bar, sound button, inspector, camera buttons, viewport clicks,
// keyboard shortcuts).
function wire() {
  $('#scenarioSel').onchange = e => loadPreset(e.target.value);
  $('#playBtn').onclick = () => { if (sim.ended) { rebuild(false).then(() => setRunning(true)); } else setRunning(!running); };
  $('#resetBtn').onclick = () => rebuild(false);
  $('#stepBtn').onclick = () => { setRunning(false); for (let i = 0; i < 3; i++) sim.step(DT); };
  $('#speedSel').onchange = e => speed = +e.target.value;
  // sound: off / on / waiting for a click (browsers only play sound after one)
  const snd = $('#soundBtn'), soundIcon = () => {
    const st = !voice.on ? 'off' : voice.blocked ? 'blocked' : 'on';
    snd.dataset.state = st; snd.innerHTML = st === 'off' ? ICON_MUTE : ICON_SOUND;
    snd.title = st === 'off' ? 'Speech is muted (M)' : st === 'blocked' ? 'Click to let the browser play speech' : 'Speech plays on this computer (M to mute)';
  };
  snd.onclick = () => { if (voice.on && voice.blocked) voice.unlock(); else voice.setOn(!voice.on); };
  voice.onChange(soundIcon); soundIcon();
  $('#readout').addEventListener('pointerdown', () => { readoutHold = true; });
  window.addEventListener('pointerup', () => setTimeout(() => { readoutHold = talkHold = false; }), true);
  buildMenus();
  document.querySelectorAll('#camSeg button').forEach(b => b.onclick = () => setCam(b.dataset.cam));
  $('#readout').addEventListener('click', e => {
    if (!e.target.closest('.hd')) return;
    const c = $('#readout').classList.toggle('collapsed');
    try { localStorage.setItem(KEYS.inspector, c ? 'collapsed' : 'open'); } catch {}
  });
  try { if (localStorage.getItem(KEYS.inspector) !== 'open') $('#readout').classList.add('collapsed'); } catch { $('#readout').classList.add('collapsed'); }
  // A click in the viewport (pointer moved less than 6 px, so not a camera drag) selects or applies the tool.
  const cv = $('#view'); let down = null;
  cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; closeDrop(); });
  cv.addEventListener('pointermove', e => { if (tool?.kind === 'obstacle') { const p = R.ground(e.clientX, e.clientY); if (p) R.moveGhost(p.x, p.z); } });
  cv.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
    down = null;
    const p = R.ground(e.clientX, e.clientY); if (!p) return;
    if (tool) { applyTool(p); return; }
    closeTransient();  // a plain click in the viewport closes unpinned windows
    const hit = R.pick(sim, p.x, p.z);
    // no one there: a click on (or next to) a door opens or closes it; on an elevator's landing door, calls the car
    // to that floor, or opens and closes its doors when it is there
    const door = !hit && R.pickDoor(p.x, p.z);
    if (door?.type === 'door') { const d = sim.setDoor(door.id, 'toggle'); if (d) toast(`${d.label || d.id}: ${d.open ? 'open' : 'closed'}`); if (isOpen('doors')) paneDoors(); }
    else if (door?.type === 'liftdoor') {
      const L = sim.lifts.find(l => l.id === door.lift), lv = door.level || 0;
      if (L) { if (L.at === lv && L.phase === 'idle') sim.liftDoors(L.id, 'toggle'); else sim.callLift(L.id, lv); toast(`${L.label}: ${L.at === lv && L.phase === 'idle' ? (L.open ? 'doors open' : 'doors closed') : 'called'}`); }
      if (isOpen('doors')) paneDoors();
    }
    R.selected = hit;
    if (hit?.kind === 'robot') selectedRobotSpec = hit.id;
    if (R.camMode === 'pov') setCam('pov');
  });
  cv.addEventListener('dblclick', () => finishWaypoints());
  window.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.key === 'Escape') { if (tool?.kind === 'waypoints') finishWaypoints(); else if (tool) setTool(null); else closeTransient(true); }
    else if (e.key === 'Enter') finishWaypoints();
    else if (e.key === ' ') { e.preventDefault(); if (document.activeElement?.matches?.('button, summary, a')) document.activeElement.blur(); closeDrop(); $('#playBtn').click(); }
    else if (e.key === 'r' || e.key === 'R') rebuild(false);
    else if (e.key === 'e' || e.key === 'E') toggleAllWindows();
    else if (e.key === 't' || e.key === 'T') toggleWin('talk');
    else if (e.key === 'm' || e.key === 'M') voice.setOn(!voice.on);
    else if ('1234'.includes(e.key)) setCam(['orbit', 'top', 'follow', 'pov'][+e.key - 1]);
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); stepFloor(e.key === 'PageUp' ? 1 : -1); }
  });
}

let uiT = 0, last = performance.now(), fps = 60;
// Wall-clock time since the last frame, capped at 0.25 s so a stalled tab does not make the simulation jump.
function frameDt() { const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now; return dt; }
// Time budget for the simulation in each frame drawn. Sensors are rendered for every simulation step they are due in,
// so the work per simulated second is set by the sensors, not by the frame rate. When a computer cannot do it in real
// time, the frames got further apart, each had more steps to catch up, and the view fell to a few frames a second
// while the simulation still fell behind. Now a frame stops stepping once its budget is spent (the view keeps at
// least MIN_FPS frames a second) and at most MAX_BEHIND seconds are carried over: the simulation runs slower than
// real time instead (shown next to the clock). Sensors keep their rates in simulation time, and ROS follows /clock.
// frameRest: what the rest of a frame takes (posing, drawing the view, labels), smoothed, in ms.
const MIN_FPS = 10, MAX_BEHIND = 0.25;
let frameRest = 0;
// Fixed time step: real time (times the speed setting) accumulates in acc and is spent in steps of DT, at most 40
// per frame and within the frame's budget (from t0, when the frame's simulation work began). Then scripted pauses
// and notes, the end of a trial (its metrics go to Results), speech, and ROS.
function advance(dt, t0 = performance.now()) {
  if (running && !sim.ended) {
    acc += dt * speed; let n = 0;
    // (a hidden page draws no view: the worker's ticks come at 60 Hz and are skipped while the page is busy)
    const budget = document.hidden ? 250 : Math.max(8, 1000 / MIN_FPS - frameRest);
    while (acc >= DT && n < 40) { sim.step(DT); acc -= DT; n++; stepSensors(); if (performance.now() - t0 > budget) break; }
    if (n >= 40) acc = 0; else acc = Math.min(acc, MAX_BEHIND);
    if (sim.wantPause) { sim.wantPause = false; setRunning(false); }
    while (sim.notes.length) { const nt = sim.notes.shift(); toast(nt.text); ros.send({ op: 'note', t: nt.t, text: nt.text }); }
    if (sim.ended && !loggedEnd) {
      loggedEnd = true; results.push(...summaryRows(sim));
      // With ROS connected, keep the world going so the ROS side never sees the sim stall.
      if (ros.connected) { sim.ended = false; sim.keepRunning = true; toast('Trial finished. Metrics added to Results. The simulation keeps running while ROS is connected.', 7000); }
      else { setRunning(false); toast('Trial finished. Metrics added to Results.'); }
    }
  }
  if (!glLost()) R.flushReads();   // this frame's sensor reads go to the GPU as one batch, ahead of the view
  if (speech.flush(sim)) talkDirty = true;  // also while paused: lines typed or sent from ROS
  ros.tick(sim);   // doors, goals, people (and a first state message) also while paused
}
const glLost = () => R.renderer.getContext().isContextLost();
// People's animations follow simulation time: animAt is the time the scene was last posed at. The scene is posed for
// each simulation step that has a sensor due (alpha 1) and for each frame drawn (between the last two steps).
let animAt = 0, shadowAt = -1;
function poseScene(alpha) {
  const at = sim.t - (1 - alpha) * DT, d = at - animAt;
  animAt = at;
  R.update(sim, alpha, d > 0 && d < 1 ? d : 0);   // backwards (a new trial) or a jump: no animation step
}
// One simulation step's sensors, timed by simulation steps rather than by frames drawn, so a sensor gives its rate
// however few frames the page draws (and while it draws none: a hidden window). The scene is posed at this step,
// then lidars run (for ROS and the ray overlay) and the cameras ROS has subscribers for render and start their
// read-back; lidar sweeps and images are taken when the GPU has written them (collectReads), everything read in one
// frame in one batch (advance closes it). Then the state message for this step. Lidars use the CPU ray caster only when the page has lost its WebGL context.
function stepSensors() {
  const lidars = ros.connected || R.show.sensors, cams = ros.connected && !ros.congested;
  if (glLost()) { ros.tick(sim, lidars ? sensorHub.tick(sim) : []); return; }
  if ((lidars || cams) && sensorHub.anyDue(sim)) {
    poseScene(1);
    // Camera images use the view's shadow map. With no view drawn (a hidden window) it is redrawn twice a second of
    // sim time: every image would cost a shadow render each.
    if (document.hidden && cams && !(sim.t >= shadowAt && sim.t < shadowAt + 0.5)) { R.renderer.shadowMap.needsUpdate = true; shadowAt = sim.t; }
    if (lidars) ros.queueLidars(sensorHub.tick(sim, (s0, r, s, done) => R.lidarScan(s0, r, s, done)));
    if (cams) for (const [r, s] of sensorHub.dueCameras(sim)) {
      const want = ros.wants(r, s);
      if (!want.raw && !want.jpeg && !want.depth) continue;
      const t = sim.t, sm = sim;
      try { R.captureCameraAsync(r, s, want, img => { if (sm === sim && ros.connected) ros.sendImage(r, s, img, t); }); }
      catch (e) { console.warn('Camera image failed:', s.id, e); }
    }
  }
  ros.tick(sim);
}
// Browsers stop requestAnimationFrame in hidden or minimised windows and throttle page timers to once a second or
// less. Worker timers are not throttled, so while the page is hidden a worker drives the simulation, the sensors
// (WebGL still renders into textures; only the view itself is not drawn) and the ROS stream. A tick that waited
// more than 50 ms behind slower ones is skipped, so they never pile up.
let bgTicker = null;
function onVisibility() {
  if (document.hidden && !bgTicker) {
    try {
      bgTicker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(Date.now()), 1000 / 60)'], { type: 'text/javascript' })));
      bgTicker.onmessage = e => { if (document.hidden && Date.now() - e.data < 50) hiddenFrame(); };
    } catch { bgTicker = null; }
  } else if (!document.hidden && bgTicker) { bgTicker.terminate(); bgTicker = null; }
}
document.addEventListener('visibilitychange', onVisibility);
function hiddenFrame() {
  const t0 = performance.now();
  collectReads();
  advance(frameDt(), t0);
}
// Sensor results the GPU has finished since the last frame: camera images go out (their callbacks), lidar sweeps join
// the next state message.
function collectReads() {
  if (glLost()) return;
  R.pollReads();
  ros.queueLidars(sensorHub.take());
}
// Real-time factor: simulation seconds per wall-clock second over the last two seconds of running; null when there is
// nothing to measure (paused, just started, a new trial).
let rtf = null, rtfSim = null;
const rtfHist = [];
function trackRtf() {
  const now = performance.now() / 1000;
  if (!running || sim.ended || document.hidden || rtfSim !== sim || (rtfHist.length && sim.t < rtfHist[rtfHist.length - 1][1])) { rtfHist.length = 0; rtfSim = sim; rtf = null; }
  if (!running || sim.ended) return;
  rtfHist.push([now, sim.t]);
  while (rtfHist.length > 2 && now - rtfHist[1][0] > 2) rtfHist.shift();
  const [w0, t0] = rtfHist[0];
  rtf = now - w0 > 1 ? (sim.t - t0) / (now - w0) : null;
}
// One animation frame. alpha = how far we are between the last step and the next, for smooth drawing.
// The inspector, clock and windows are refreshed only four times a second.
function loop() {
  requestAnimationFrame(loop);
  const dt = frameDt();
  if (dt > 0) fps += (1 / dt - fps) * 0.05;   // frame rate, smoothed (View -> Render quality)
  const t0 = performance.now();
  collectReads();
  advance(dt, t0);
  const t1 = performance.now();
  poseScene(running ? Math.min(1, acc / DT) : 1);
  if (isOpen('camera')) drawCameraView(dt);
  R.render();
  drawLabels();
  drawBubbles();
  frameRest += (performance.now() - t1 - frameRest) * 0.1;
  uiT -= dt;
  if (uiT <= 0) {
    uiT = 0.25;
    trackRtf();
    const clock = $('#clock'), slow = rtf != null && rtf < 0.95 * speed;
    clock.textContent = sim.t.toFixed(1) + ' s' + (slow ? ` · ${rtf.toFixed(2)}×` : '');
    clock.title = slow ? `The simulation runs at ${rtf.toFixed(2)} × real time: this computer cannot render the robots' sensors at their rates in real time. ` +
      'Sensor rates hold in simulation time, and ROS follows /clock. Lower sensor rates, samples or image sizes in the Sensors card, or switch off sensors not needed, to speed it up.' : '';
    updateStatus(); readout();
    if (isOpen('results')) liveTable();
    if (isOpen('doors') && !document.querySelector('[data-pane="doors"]:hover') && !document.activeElement?.closest?.('[data-pane="doors"] input')) paneDoors();
    if (talkDirty || isOpen('talk')) { refreshTalk(); talkDirty = false; }
    $('#scenarioSel').value = presetKey || '__custom';
  }
}

boot().catch(err => { console.error(err); const e = $('#err'); if (e) { e.hidden = false; e.textContent = 'Could not start: ' + (err?.message || err); } });
