const skipped = Symbol('skipped');
const types = new Set(['input', 'retrieve', 'condition', 'tool', 'memory', 'answer']);
export const sample = [
  {id: 'question', type: 'input', deps: []},
  {id: 'search', type: 'retrieve', deps: ['question']},
  {id: 'evidence', type: 'condition', deps: ['search']},
  {id: 'summarize', type: 'tool', deps: ['search', 'evidence']},
  {id: 'remember', type: 'memory', deps: ['question', 'summarize']},
  {id: 'reply', type: 'answer', deps: ['summarize', 'evidence']}
];

export function validateWorkflow(input) {
  if (!Array.isArray(input) || !input.length || input.length > 24) throw Error('A workflow needs 1–24 nodes.');
  const graph = new Map();
  for (const node of input) {
    if (!node || typeof node.id !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(node.id) || !types.has(node.type) ||
        graph.has(node.id) || !Array.isArray(node.deps) || node.deps.length > 8 || new Set(node.deps).size !== node.deps.length) throw Error('Invalid node definition or duplicate ID.');
    graph.set(node.id, {id: node.id, type: node.type, deps: [...node.deps], ...(Number.isFinite(node.x) && Number.isFinite(node.y) ? {
      x: Math.max(0, Math.min(1, node.x)), y: Math.max(0, Math.min(1, node.y))} : {})});
  }
  if (![...graph.values()].some(node => node.type === 'input')) throw Error('Add an input node.');
  const done = new Set();
  const visiting = new Set();
  const order = [];
  function visit(node) {
    if (!node) throw Error('A dependency refers to a missing node.');
    if (visiting.has(node.id)) throw Error('Workflow contains a cycle.');
    if (done.has(node.id)) return;
    visiting.add(node.id);
    for (const id of node.deps) visit(graph.get(id));
    visiting.delete(node.id);
    done.add(node.id);
    order.push(node);
  }
  for (const node of graph.values()) visit(node);
  return order;
}

export function createRun(definition, question, retrieve, {injectFailure = false} = {}) {
  const order = validateWorkflow(definition);
  const values = new Map();
  const trace = [];
  const memory = [];
  let cursor = 0;
  let failed = false;
  function step() {
    if (cursor >= order.length || failed) return;
    const node = order[cursor++];
    const start = performance.now();
    const dependencies = node.deps.map(id => values.get(id));
    const inputs = dependencies.filter(value => value !== undefined);
    const input = inputs.find(value => typeof value === 'string');
    const passages = inputs.find(Array.isArray) || [];
    const record = (status, detail, attempt) => trace.push({node: node.id, status, detail, attempt, ms: performance.now() - start});
    const blocked = inputs.includes(false) || inputs.includes(skipped);
    if (blocked && node.type !== 'answer') {
      values.set(node.id, skipped);
      record('skipped', 'An upstream evidence branch was skipped.', 0);
      return;
    }
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        let value;
        switch (node.type) {
          case 'input': value = question; break;
          case 'retrieve':
            if (!input) throw Error('Connect a question input.');
            value = retrieve(input);
            break;
          case 'condition': value = passages.length > 0; break;
          case 'tool':
            if (injectFailure && attempt === 1) throw Error('Injected retryable tool failure.');
            value = passages.map((source, i) => ({...source, citation: i + 1}));
            break;
          case 'memory':
            if (input && passages.length) memory.push({question: input, citations: passages.map(source => source.id)});
            value = memory.at(-1);
            break;
          case 'answer':
            value = blocked || !passages.length ? 'Abstained: no matching evidence.' :
              passages.map((source, i) => source.text + ' [' + (i + 1) + '] ' + source.title).join('\n');
            break;
        }
        values.set(node.id, value);
        record('completed', Array.isArray(value) ? value.length + ' passages' : typeof value === 'boolean' ? 'Evidence check: ' + value : typeof value === 'string' ? value : value ? 'Session memory written.' : 'No evidence to save.', attempt);
        break;
      } catch (error) {
        const retry = injectFailure && node.type === 'tool' && attempt === 1;
        record(retry ? 'retrying' : 'failed', error.message, attempt);
        if (!retry) { failed = true; break; }
      }
    }
  }
  return {step, trace, memory, get done() { return failed || cursor >= order.length; }, get failed() { return failed; }};
}
