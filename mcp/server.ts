#!/usr/bin/env node
// OpenLeague's MCP server and local API. Runs on your own computer, needs no packages of its own, and does two jobs:
//   1. speaks MCP over stdin/stdout, so an AI app can build maps with the game's own build tools;
//   2. serves the game at http://127.0.0.1:8787 and keeps the open page and the map in step, both ways.
// Other programs can POST to /api/<tool> with JSON. See docs/mcp.md.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS, describe, problems, run, type Arg, type Draft } from '../web/src/commands.ts';
import { TWISTS } from '../web/src/pieces.ts';
import { BUILT_IN_MAPS } from '../web/src/maps.ts';
import { DEFAULT_CREATIVE, type Creative } from '../web/src/settings.ts';
import { exportMod, importMod, modToText } from '../web/src/mod.ts';

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const log = (...a: unknown[]) => console.error('[openleague]', ...a); // stdout belongs to MCP
const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist'), KEY = randomBytes(18).toString('base64url');
let file = resolve(arg('file') ?? 'openleague-map.olmod'), port = Number(arg('port') ?? 8787);

// ---------------- the map ----------------
const blobs = new Map<string, Uint8Array>(), access = { bytes: (id: string) => blobs.get(id) ?? null, add: async (r: { id: string }, b: Uint8Array) => { blobs.set(r.id, b); } } as unknown as Parameters<typeof exportMod>[2];
let mod: Creative = structuredClone(DEFAULT_CREATIVE), touched = false; const undo: string[] = [];
const draft = (): Draft => ({ name: mod.name, physics: mod.physics as Draft['physics'], map: mod.map, pieces: mod.pieces, zones: mod.zones });
const pages = new Set<ServerResponse>(), waiting = new Map<string, (url: string) => void>();
const tell = (event: string, data: unknown, to: Iterable<ServerResponse> = pages) => { for (const p of to) p.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
let saving: Promise<void> = Promise.resolve();
const save = () => (saving = saving.then(async () => { await writeFile(file, await exportMod(mod, 'player', access)); }).catch((e) => log('could not save:', (e as Error).message)));
async function change(f: () => string | void | Promise<string | void>): Promise<string> { const was = JSON.stringify(draft()), msg = (await f()) ?? 'Done'; undo.push(was); if (undo.length > 100) undo.shift(); touched = true; tell('map', draft()); await save(); return msg; }
async function open(path: string) { const p = olmod(path), m = await importMod(new Uint8Array(await readFile(p)), access as never); file = p; mod = m; }
const olmod = (p: unknown) => { const q = resolve(String(p ?? '')); if (extname(q) !== '.olmod') throw new Error('The file name must end in .olmod'); return q; };

// ---------------- tools ----------------
type Schema = { type: string; properties: Record<string, unknown>; required?: string[]; additionalProperties: boolean };
interface Tool { name: string; description: string; schema: Schema; read?: boolean; call(a: Record<string, any>): Promise<{ text: string; image?: string }>; }
const schemaOf = (args: Arg[], place?: boolean, need: string[] = []): Schema => {
  const p: Record<string, unknown> = place ? { x: { type: 'number', default: 0, description: 'uu, + is right when facing 90' }, y: { type: 'number', default: 0, description: 'uu, + is forward when facing 90' }, z: { type: 'number', default: 0, description: 'uu above the stadium floor' }, facing: { type: 'number', default: 90, description: 'degrees: 0 = +x, 90 = +y' } } : {};
  for (const a of args) { const d = [a.label, a.help].filter(Boolean).join('. '), def = a.def === undefined ? {} : { default: a.def };
    p[a.id] = a.type === 'number' ? { type: 'number', minimum: a.min, maximum: a.max, description: d, ...def } : a.type === 'check' ? { type: 'boolean', description: d, ...def } : a.type === 'select' ? { type: 'string', enum: a.options!.map(([k]) => k), description: `${d}. ${a.options!.map(([k, n]) => `${k} = ${n}`).join('; ')}`, ...def } : a.type === 'json' ? { type: ['points', 'pieces', 'zones'].includes(a.id) ? 'array' : 'object', description: d } : { type: 'string', description: d }; }
  return { type: 'object', properties: p, ...(need.length ? { required: need } : {}), additionalProperties: false };
};
const NEED: Record<string, string[]> = { road: ['points'], edit: ['list', 'index', 'set'], add_piece: ['kind'], add_zone: ['kind'] };
const text = (t: unknown) => ({ text: typeof t === 'string' ? t : JSON.stringify(t) }), none: Schema = { type: 'object', properties: {}, additionalProperties: false };
const TOOLS: Tool[] = [
  { name: 'describe_map', read: true, description: 'The current map: settings, every piece and every gameplay zone with its number, position and size. Lengths are in uu (Unreal units): a car is about 118 x 84 x 36, drives at 1400 and boosts to 2300 uu/s, and jumps about 230 high. The stadium floor is 8192 x 10240 at z = 0.', schema: none, call: async () => text(describe(draft())) },
  { name: 'check_map', read: true, description: 'Looks for things that would stop the map from playing: missing starts, places no car can reach, teleports to nowhere. Run it when you finish building.', schema: none, call: async () => { const p = problems(draft(), { assets: () => null }); return text(p.length ? p.join('\n') : 'No problems found.'); } },
  { name: 'picture', read: true, description: 'A picture of the map from the game page. Needs the page open at the local address. Leave both out for a view of the whole map.', schema: { type: 'object', properties: { from: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Camera position [x, y, z]' }, at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Point to look at [x, y, z]' } }, additionalProperties: false },
    async call(a) { if (!pages.size) throw new Error(`No game page is open. Ask the person to open http://127.0.0.1:${port} and press Play`); const id = randomBytes(6).toString('hex'); const url = await new Promise<string>((ok, no) => { const t = setTimeout(() => { waiting.delete(id); no(new Error('The game page did not answer. Is its tab in front?')); }, 15000); waiting.set(id, (u) => { clearTimeout(t); waiting.delete(id); ok(u); }); tell('picture', { id, from: a.from, at: a.at }, [[...pages][pages.size - 1]]); }); if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('The page could not take a picture'); return { text: 'Picture of the map', image: url.slice(23) }; } },
  ...COMMANDS.filter((c) => c.mode !== 'twists').map((c): Tool => ({ name: c.id, description: `${c.title}. ${c.help}`, schema: schemaOf(c.args, c.place, NEED[c.id]), call: async (a) => text(await change(() => { const d = draft(), m = run(d, c.id, a); Object.assign(mod, d); return m; })) })),
  { name: 'twist', description: `Bend a rule of the game, matches included. ${TWISTS.map((t) => `${t.id}: ${t.help}${t.unit ? ` (value = ${t.unit}, ${t.min} to ${t.max}, usually ${t.def})` : ''}`).join(' ')}`, schema: { type: 'object', properties: { id: { type: 'string', enum: TWISTS.map((t) => t.id) }, on: { type: 'boolean', default: true }, value: { type: 'number' } }, required: ['id'], additionalProperties: false }, call: async (a) => text(await change(() => { if (!TWISTS.some((t) => t.id === a.id)) throw new Error('Unknown twist'); const d = draft(), m = run(d, `twist_${a.id}`, { on: a.on ?? true, ...(a.value === undefined ? {} : { value: a.value }) }); Object.assign(mod, d); return m; })) },
  { name: 'list_templates', read: true, description: 'Ready-made maps to start from or learn from.', schema: none, call: async () => text(BUILT_IN_MAPS.map((m) => ({ id: m.id, name: m.name, mode: m.mode, about: m.blurb }))) },
  { name: 'load_template', description: 'Replace the current map with a template. undo brings the old map back.', schema: { type: 'object', properties: { id: { type: 'string', enum: BUILT_IN_MAPS.map((m) => m.id) } }, required: ['id'], additionalProperties: false }, call: async (a) => text(await change(() => { const m = BUILT_IN_MAPS.find((q) => q.id === a.id); if (!m) throw new Error('Unknown template'); Object.assign(mod, structuredClone({ name: m.name, map: m.map, pieces: m.pieces, zones: m.zones }), { assets: [] }); return `${m.name} loaded`; })) },
  { name: 'undo', description: 'Take back the last change to the map.', schema: none, async call() { const s = undo.pop(); if (!s) return text('Nothing to undo'); Object.assign(mod, JSON.parse(s)); tell('map', draft()); await save(); return text('Undone'); } },
  { name: 'open_map', description: 'Open an .olmod file from this computer. Later changes are saved to it.', schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false }, call: async (a) => text(await change(async () => { await saving; await open(a.path); return `Opened ${mod.name}`; })) },
  { name: 'save_map', description: 'Save the map as an .olmod file at a path. Later changes are saved there too.', schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false }, async call(a) { file = olmod(a.path); await writeFile(file, await exportMod(mod, 'player', access)); return text(`Saved to ${file}`); } },
  { name: 'export_text', read: true, description: 'The map as text that can be pasted into any copy of the game: Esc, Creative, Mod file, Import pasted text.', schema: none, call: async () => text(modToText(await exportMod(mod, 'player', access))) },
];
const call = async (name: string, a: unknown) => { const t = TOOLS.find((q) => q.name === name); if (!t) throw new Error(`Unknown tool: ${name}`); if (a !== undefined && (typeof a !== 'object' || a === null || Array.isArray(a))) throw new Error('Arguments must be an object'); return t.call((a ?? {}) as Record<string, any>); };

// ---------------- MCP over stdin/stdout ----------------
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const out = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
async function rpc(line: string) {
  let m: { id?: string | number; method?: string; params?: any }; try { m = JSON.parse(line); } catch { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } }); return; }
  if (m.id === undefined || !m.method) return; // a notification, or an answer we didn't ask for
  const ok = (result: unknown) => out({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[1], capabilities: { tools: {} }, serverInfo: { name: 'openleague', title: 'OpenLeague map builder', version: '0.8.0' },
    instructions: `Builds maps for OpenLeague, a rocket-car soccer game. Changes show up live in the game page at http://127.0.0.1:${port} (the person opens it and presses Play) and are saved to an .olmod file. Prefer the big tools (ring_run, road + gates + obstacles, pitch, sumo, building, scatter, twist) over single pieces. Use describe_map before editing, picture to look, and check_map at the end. x is right, y is forward, z is up. To build away from the stadium, set_map with base "open" first unless a big tool does it for you.` });
  else if (m.method === 'ping') ok({});
  else if (m.method === 'tools/list') ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema, annotations: { readOnlyHint: !!t.read, openWorldHint: false } })) });
  else if (m.method === 'tools/call') { try { const r = await call(m.params?.name, m.params?.arguments); ok({ content: [{ type: 'text', text: r.text }, ...(r.image ? [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }] : [])] }); } catch (e) { ok({ content: [{ type: 'text', text: (e as Error).message }], isError: true }); } }
  else out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } });
}

// ---------------- the game page and the HTTP API, this computer only ----------------
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' };
const body = (q: IncomingMessage) => new Promise<any>((ok, no) => { let n = 0; const b: Buffer[] = []; q.on('data', (c: Buffer) => { n += c.length; if (n > 24e6) { no(new Error('Too big')); q.destroy(); } else b.push(c); }); q.on('end', () => { try { ok(b.length ? JSON.parse(Buffer.concat(b).toString()) : {}); } catch { no(new Error('The body must be JSON')); } }); q.on('error', no); });
const http = createServer(async (q, r) => {
  const json = (code: number, v: unknown) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
  try {
    const own = [`127.0.0.1:${port}`, `localhost:${port}`], url = new URL(q.url ?? '/', `http://127.0.0.1:${port}`), path = decodeURIComponent(url.pathname);
    // Web pages from elsewhere must not reach this server, whatever address they use for it
    if (!own.includes(q.headers.host ?? '') || (q.headers.origin && !own.some((o) => q.headers.origin === `http://${o}`))) { json(403, { error: 'Only pages from this server may use it' }); return; }
    if (q.method === 'POST' && !/^application\/json/.test(q.headers['content-type'] ?? '')) { json(415, { error: 'Send JSON with content-type: application/json' }); return; }
    if (path === '/api' && q.method === 'GET') { json(200, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, input: t.schema })) }); return; }
    if (path.startsWith('/api/') && q.method === 'POST') { try { const v = await call(path.slice(5), await body(q)); let res: unknown = v.text; try { res = JSON.parse(v.text); } catch { /* plain words */ } json(200, { ok: true, result: res, ...(v.image ? { jpeg: v.image } : {}) }); } catch (e) { json(400, { ok: false, error: (e as Error).message }); } return; }
    if (path.startsWith('/live/')) {
      if ((q.headers['x-openleague-key'] ?? url.searchParams.get('key')) !== KEY) { json(403, { error: 'Reload the page' }); return; }
      if (path === '/live/events') { r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); r.write(': hello\n\n'); pages.add(r); if (touched) tell('map', draft(), [r]); q.on('close', () => pages.delete(r)); return; }
      const b = await body(q);
      if (path === '/live/picture') { waiting.get(b.id)?.(String(b.url ?? '')); json(200, {}); return; }
      if (path === '/live/map') { undo.push(JSON.stringify(draft())); Object.assign(mod, { name: b.name, physics: b.physics, map: b.map, pieces: b.pieces, zones: b.zones }); touched = true; tell('map', draft()); await save(); json(200, {}); return; }
    }
    if (q.method !== 'GET') { json(405, { error: 'Not here' }); return; }
    const f = normalize(join(DIST, path === '/' ? 'index.html' : path)); if (!f.startsWith(DIST + sep)) { json(404, { error: 'Not found' }); return; }
    let data: Buffer | string = await readFile(f); if (f === join(DIST, 'index.html')) data = data.toString().replace('<head>', `<head>\n<meta name="openleague-live" content="${KEY}">`);
    r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'content-length': Buffer.byteLength(data), 'cache-control': 'no-store' }); r.end(data);
  } catch (e) { const gone = (e as NodeJS.ErrnoException).code === 'ENOENT'; if (!r.headersSent) json(gone ? 404 : 400, { error: gone ? (q.url === '/' ? 'The game is not built yet. Run: cd web && npm install && npm run build' : 'Not found') : (e as Error).message }); }
});

try { await open(file); touched = true; log(`opened ${file}`); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { log(`${file} could not be opened (${(e as Error).message}). Move it away or pass --file with another name.`); process.exit(1); } }
await new Promise<void>((ok) => { let tries = 0; http.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EADDRINUSE' && ++tries < 10) http.listen(++port, '127.0.0.1'); else { log('no web page:', e.message); ok(); } }); http.on('listening', () => { log(`game: http://127.0.0.1:${port}   map file: ${file}`); ok(); }); http.listen(port, '127.0.0.1'); });
const rl = createInterface({ input: process.stdin }); let queue: Promise<void> = Promise.resolve();
rl.on('line', (l) => { if (l.trim()) queue = queue.then(() => rpc(l)); });
rl.on('close', () => { if (!process.argv.includes('--keep')) queue.then(() => saving).then(() => process.exit(0)); }); // the AI app went away
