import assert from 'node:assert/strict';
import test from 'node:test';
import {corpus, judgments} from '../dist/ai/corpus.mjs';
import {benchmark, chunkDocuments, cosine, createIndex, project3D} from '../dist/ai/retrieval.mjs';
import {createKnowledgeBase} from '../dist/ai/orbit-core.mjs';
import {createRun, sample, validateWorkflow} from '../dist/ai/synapse-core.mjs';

test('Synapse validates cycles and missing dependencies', () => {
  assert.throws(() => validateWorkflow([{...sample[0],deps:['search']}, sample[1]]), /cycle/);
  assert.throws(() => validateWorkflow([{...sample[0],deps:['missing']}]), /missing/);
  assert.throws(() => validateWorkflow([sample[0], sample[0]]), /duplicate/);
});

test('Synapse retries a recoverable failure just once and abstains on an empty branch', () => {
  const result = createRun(sample, 'example', () => [{id:'1',title:'Sample',text:'Evidence'}], {injectFailure:true});
  result.step();
  assert.equal(result.trace.length, 1);
  while (!result.done) result.step();
  assert.deepEqual(result.trace.filter(entry => entry.node === 'summarize').map(entry => entry.status), ['retrying','completed']);
  assert.equal(result.memory.length, 1);
  const noEvidence = createRun(sample, 'example', () => []);
  while (!noEvidence.done) noEvidence.step();
  assert.ok(noEvidence.trace.some(entry => entry.status === 'skipped'));
  assert.match(noEvidence.trace.at(-1).detail, /Abstained/);
});

test('Synapse propagates a skipped branch across a chain of tools', () => {
  const definition = [...sample.slice(0, 4), {id:'extra', type:'tool', deps:['summarize']}, {id:'end', type:'answer', deps:['extra']}];
  const run = createRun(definition, 'Question without sources?', () => []);
  while (!run.done) run.step();
  assert.equal(run.trace.find(entry => entry.node === 'extra').status, 'skipped');
  assert.match(run.trace.find(entry => entry.node === 'end').detail, /Abstained/);
});
