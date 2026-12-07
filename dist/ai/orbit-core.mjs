import {chunkDocuments, createIndex, tokens} from './retrieval.mjs';
import {corpus} from './corpus.mjs';

const groups = new Set(['Engineering', 'Finance', 'Security', 'Support']);
const roles = new Set(['staff', 'admin']);
const evidenceWords = text => tokens(text).map(word => {
  if (['retain', 'retains', 'retained', 'retention'].includes(word)) return 'retain';
  return word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
});
const seedIds = new Set(corpus.map(doc => doc.id));
const normalized = text => text.normalize('NFKC').replace(/\r\n/g, '\n').trim();

export function createKnowledgeBase(initial = corpus) {
  const sources = new Map(initial.map(doc => [doc.tenant ? doc.tenant + '/' + doc.id : doc.id, {...doc, chunks: chunkDocuments([doc], 48, 8, 'sentence')}]));
  const indexes = new Map();
  let revision = 1;
  const allowed = (principal, source) => roles.has(principal?.role) && (source.role === 'staff' || principal.role === 'admin') &&
    (principal.tenant ? source.tenant === principal.tenant || !source.tenant : !source.tenant);
  const current = (principal, department) => [...sources.values()].filter(doc =>
    allowed(principal, doc) && (department === 'All' || doc.department === department) &&
    (doc.tenant || !principal.tenant || !sources.has(principal.tenant + '/' + doc.id)));

  function ingest(principal, input) {
    if (!roles.has(principal?.role)) throw Error('Sign in to ingest documents.');
    const id = typeof input.id === 'string' ? input.id.trim() : '';
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const text = typeof input.text === 'string' ? normalized(input.text) : '';
    const {department, role} = input;
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(id || '') || !title || title.length > 100 || !text || text.length > 6000 || !groups.has(department) || !roles.has(role)) {
      throw Error('Provide a valid ID, title, department, visibility and text up to 6,000 characters.');
    }
    const key = (principal.tenant ? principal.tenant + '/' : '') + id;
    const previous = sources.get(key);
    if (principal.tenant && !previous && seedIds.has(id)) throw Error('Choose a document ID different from the built-in sources.');
    if (previous && (!allowed(principal, previous) || (previous.owner && previous.owner !== principal.id && principal.role !== 'admin') || (!previous.owner && principal.role !== 'admin'))) {
      throw Error('You do not have permission to replace this document.');
    }
    if (role === 'admin' && principal.role !== 'admin') throw Error('Only an administrator can index restricted documents.');
    if (previous && previous.text === text && previous.title === title && previous.department === department && previous.role === role) {
      return {status: 'unchanged', version: previous.version, chunksChanged: 0};
    }
    if (!previous && [...sources.values()].filter(doc => doc.tenant === principal.tenant).length >= 30) throw Error('Document capacity reached.');
    const document = {id, title, department, role, text, version: (previous?.version || 0) + 1, owner: previous?.owner || principal.id, tenant: principal.tenant};
    const chunks = chunkDocuments([document], 48, 8, 'sentence');
    if (chunks.length > 36) throw Error('Keep the document to at most 36 passages.');
    const workspaceChunks = [...sources.values()].filter(source => !source.tenant || source.tenant === principal.tenant)
      .reduce((total, source) => total + source.chunks.length, 0);
    if (workspaceChunks - (previous?.chunks.length || 0) + chunks.length > 240) throw Error('Passage capacity reached.');
    const prior = new Map(previous?.chunks.map(chunk => [chunk.id, chunk.text]) || []);
    const chunksChanged = chunks.filter(chunk => prior.get(chunk.id) !== chunk.text).length + (previous?.chunks.filter(chunk => !chunks.some(current => current.id === chunk.id)).length || 0);
    sources.set(key, {...document, chunks});
    revision++;
    indexes.clear();
    return {status: previous ? 'updated' : 'created', version: document.version, chunksChanged};
  }

  function ask(principal, {question, department = 'All', previous = '', previousDocument = ''}) {
    if (!roles.has(principal?.role)) throw Error('Sign in to query documents.');
    if (typeof question !== 'string' || !question.trim() || question.length > 400) throw Error('Enter a question up to 400 characters.');
    const started = performance.now();
    const followup = /^(and\b|also\b|what about\b)|\b(it|they|them|that rule|this policy)\b/i.test(question);
    const memorySource = followup && previousDocument ? current(principal, department).find(doc => doc.id === previousDocument) : undefined;
    const useMemory = followup && (!!memorySource || (!previousDocument && typeof previous === 'string' && !!previous));
    const context = memorySource ? memorySource.title : typeof previous === 'string' ? previous : '';
    const query = useMemory ? question + ' ' + context.slice(0, 600) : question;
    const key = JSON.stringify([principal.tenant ?? null, principal.role, department]);
    if (!indexes.has(key)) {
      if (indexes.size >= 24) indexes.clear();
      indexes.set(key, createIndex(current(principal, department).flatMap(doc => doc.chunks), 24));
    }
    const index = indexes.get(key);
    const words = [...new Set(evidenceWords(question))];
    const specific = words.filter(word => !['and', 'also', 'about', 'long', 'many', 'much', 'say', 'happen', 'apply', 'thi', 'they', 'them'].includes(word));
    const hits = index.search(query, {mode: 'hybrid', k: 12, rerank: true}).hits;
    const answerHits = hits.filter(hit => !memorySource || hit.chunk.docId === memorySource.id).map(hit => {
      const passageTerms = new Set(evidenceWords(hit.chunk.text));
      const sourceTerms = new Set(evidenceWords(hit.chunk.title + ' ' + hit.chunk.text));
      return {...hit, evidenceOverlap: specific.filter(word => passageTerms.has(word)).length,
        sourceOverlap: specific.filter(word => sourceTerms.has(word)).length};
    }).filter(({sourceOverlap, similarity}) => useMemory ? similarity > .25 && (specific.length === 0 || sourceOverlap / specific.length >= .5) :
      (sourceOverlap >= 2 && sourceOverlap / Math.max(1, specific.length) >= .50) ||
      (sourceOverlap === 1 && specific.length === 1 && similarity > .38))
      .sort((a, b) => b.evidenceOverlap - a.evidenceOverlap || b.similarity - a.similarity);
    const best = answerHits[0];
    const selected = answerHits.filter(hit => hit.evidenceOverlap === best.evidenceOverlap).slice(0, 2);
    const evidence = selected.map(({chunk}) => ({
      id: chunk.docId, title: chunk.title, department: chunk.department, version: chunk.version, text: chunk.text, start: chunk.start, end: chunk.end
    }));
    return {evidence, usedMemory: useMemory, query, traces: {eligibleChunks: index.chunks.length, candidates: hits.length, ms: performance.now() - started},
      status: evidence.length ? 'cited' : 'abstained', revision};
  }

  return {
    ingest, ask,
    list: (principal, department = 'All') => current(principal, department).map(({chunks, text, ...doc}) => ({...doc, chunks: chunks.length})),
    export: () => [...sources].map(([key, {chunks, ...doc}]) => [key, doc]),
    revision: () => revision
  };
}

