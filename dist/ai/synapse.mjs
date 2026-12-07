import {byId as $, element, row, readStored, saveFile} from './ui.mjs';
import {createRun, sample, validateWorkflow} from './synapse-core.mjs';
import {createKnowledgeBase} from './orbit-core.mjs';

const kb = createKnowledgeBase();
const sampleRun = query => kb.ask({role: 'staff'}, {question: query}).evidence;
const graph = $('graph');
const canvas = graph.querySelector('canvas');
const ctx = canvas.getContext('2d');
const nodes = graph.querySelector('.nodes');
let definition = validateWorkflow(sample);
let buttons = new Map();
let run;
let timer;
let selected;
const savedHistory = readStored('synapse-history-v1', []);
let history = Array.isArray(savedHistory) ? savedHistory.filter(record => Array.isArray(record?.entries)) : [];
const titles = {input:'Input', retrieve:'Retrieve', condition:'Evidence?', tool:'Cite tool', memory:'Memory', answer:'Answer'};

function layout() {
  graph.style.minHeight = Math.max(302, Math.ceil(definition.length / 3) * 65 + 80) + 'px';
  for (const node of definition) {
    const index = definition.indexOf(node);
    node.x ??= .15 + (index % 3) * .35;
    const rows = Math.ceil(definition.length / 3);
    node.y ??= (Math.floor(index / 3) + .5) / rows;
    const button = buttons.get(node.id);
    button.style.left = node.x * 100 + '%';
    button.style.top = node.y * 100 + '%';
  }
  const rect = graph.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  ctx.scale(ratio, ratio);
  for (const node of definition) for (const dep of node.deps) {
    const first = buttons.get(dep).getBoundingClientRect();
    const second = buttons.get(node.id).getBoundingClientRect();
    const x = first.left + first.width / 2 - rect.left, y = first.top + first.height / 2 - rect.top;
    const endX = second.left + second.width / 2 - rect.left, endY = second.top + second.height / 2 - rect.top;
    ctx.strokeStyle = buttons.get(dep).dataset.state === 'completed' ? '#be9cff' : '#776a95';
    ctx.lineWidth = 2;
    const middle = (x + endX) / 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(middle, y, middle, endY, endX, endY); ctx.stroke();
  }
}
function displayJSON() { $('workflow').value = JSON.stringify(definition, null, 2); }
function select(node) {
  selected = node.id;
  for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected));
  $('node-info').replaceChildren(row(node.id + ' · ' + titles[node.type], node.deps.length ? 'Depends on: ' + node.deps.join(', ') : 'No dependencies'));
}
function renderGraph() {
  buttons = new Map();
  nodes.replaceChildren();
  for (const node of definition) {
    const button = element('button', titles[node.type], 'node');
    button.setAttribute('aria-label', node.id + ' · ' + titles[node.type]);
    button.onclick = () => select(node);
    let dragging = false;
    button.onpointerdown = event => { dragging = true; button.setPointerCapture(event.pointerId); select(node); };
    button.onlostpointercapture = () => { dragging = false; displayJSON(); };
    button.onpointermove = event => {
      if (!dragging) return;
      const bounds = nodes.getBoundingClientRect();
      node.x = Math.min(.87, Math.max(.13, (event.clientX - bounds.left) / bounds.width));
      node.y = Math.min(.91, Math.max(.09, (event.clientY - bounds.top) / bounds.height));
      layout();
    };
    button.onkeydown = event => {
      const directions = {ArrowLeft:[-.035,0], ArrowRight:[.035,0], ArrowUp:[0,-.035], ArrowDown:[0,.035]};
      if (!directions[event.key]) return;
      event.preventDefault();
      const [dx, dy] = directions[event.key];
      node.x = Math.min(.87, Math.max(.13, node.x + dx));
      node.y = Math.min(.91, Math.max(.09, node.y + dy));
      layout();
      displayJSON();
    };
    buttons.set(node.id, button);
    nodes.append(button);
  }
  layout();
  displayJSON();
  select(definition[0]);
}
function paintHistory() {
  $('history').replaceChildren(...history.map(record => row(record.outcome + ' · ' + record.entries.length + ' trace events',
    record.entries.map(entry => entry.node + ':' + entry.status).join(' → '))));
  if (!history.length) $('history').append(element('p', 'Completed runs appear here.', 'small'));
}
function stop() {
  clearInterval(timer);
  timer = undefined;
  $('pause').disabled = true;
  $('step').disabled = false;
}
function next() {
  if (!run || run.done) {
    if (!$('question').value.trim()) { $('status').textContent = 'Enter a question.'; return; }
    run = createRun(definition, $('question').value.trim(), sampleRun, {injectFailure: $('retry').checked});
    $('question').disabled = $('retry').disabled = true;
    for (const button of buttons.values()) delete button.dataset.state;
  }
  run.step();
  const timeline = [...run.trace].reverse();
  for (const entry of run.trace) buttons.get(entry.node).dataset.state = entry.status;
  $('trace').replaceChildren(...timeline.map(entry => row(entry.node + ' · ' + entry.status + ' · ' + entry.ms.toFixed(2) + ' ms', entry.detail)));
  layout();
  if (!run.done) {
    $('start').textContent = timer ? 'Running…' : 'Resume workflow';
    $('status').textContent = (timer ? 'Running' : 'Paused after') + ' · ' + (timeline[0]?.node || 'input');
    return;
  }
  stop();
  const outcome = run.failed ? 'Failed' : 'Completed';
  $('question').disabled = $('retry').disabled = false;
  $('start').textContent = 'Run workflow';
  $('status').textContent = outcome + ' · ' + run.memory.length + ' memory entries';
  history.unshift({outcome, entries: run.trace.map(({node, status}) => ({node, status}))});
  history = history.slice(0, 10);
  try { localStorage.setItem('synapse-history-v1', JSON.stringify(history)); } catch {}
  paintHistory();
}
$('start').onclick = () => {
  if (timer) return;
  if (!$('question').value.trim()) { $('status').textContent = 'Enter a question.'; return; }
  $('pause').disabled = false;
  $('step').disabled = true;
  timer = setInterval(next, matchMedia('(prefers-reduced-motion: reduce)').matches ? 80 : 260);
  next();
};
$('step').onclick = next;
$('pause').onclick = () => { stop(); $('start').textContent = 'Resume workflow'; $('status').textContent = 'Paused. Step or run to resume.'; };
function replace(input) {
  const validated = validateWorkflow(input);
  stop(); run = undefined; definition = validated;
  $('question').disabled = $('retry').disabled = false;
  $('start').textContent = 'Run workflow';
  $('trace').replaceChildren();
  $('status').textContent = 'Workflow ready · ' + definition.length + ' nodes';
  renderGraph();
}
$('load').onclick = () => {
  try { replace(JSON.parse($('workflow').value)); }
  catch (error) { $('status').textContent = error.message; }
};
$('reset').onclick = () => replace(sample);
$('export').onclick = () => saveFile('synapse-workflow.json', definition);
$('clear-history').onclick = () => {
  history = [];
  try { localStorage.removeItem('synapse-history-v1'); } catch {}
  paintHistory();
};
new ResizeObserver(layout).observe(graph);
renderGraph();
paintHistory();
