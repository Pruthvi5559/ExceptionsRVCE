import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branches, stages, seed, makeShipment, event, transition, monitor, simulate, estimate } from './shipments.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const file = resolve(process.env.DATA_FILE || resolve(root, '.data', 'shipments.json'));
const host = process.env.HOST || '127.0.0.1';
const pass = process.env.OPERATOR_PASSWORD;
const tls = process.env.TLS_CERT && process.env.TLS_KEY;
if (!['localhost', '127.0.0.1', '::1'].includes(host) && (!tls || !pass)) {
  throw new Error('A non-loopback host requires TLS_CERT, TLS_KEY and OPERATOR_PASSWORD.');
}
const digest = value => createHash('sha256').update(value).digest('hex');
let state;
try {
  state = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  state = { nextId: 1013, shipments: seed(), sessions: {} };
  save();
}

const listeners = new Set();
const lookup = id => state.shipments.find(item => item.id === id);
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/map.js', ['map.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/driver', ['driver.html', 'text/html']],
  ['/driver.js', ['driver.js', 'text/javascript']],
].map(([url, [name, type]]) => [url, [readFileSync(resolve(root, 'public', name)), type]]));

function save() {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(state));
  renameSync(file + '.tmp', file);
}

function snapshot() {
  const now = Date.now();
  return { now, branches, stages, shipments: state.shipments.map(item => ({ ...item, eta: estimate(item, now) })) };
}

function publish() {
  save();
  const message = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const listener of listeners) {
    if (listener.writableLength > 256_000) listener.destroy();
    else listener.write(message);
  }
}

function json(response, code, result) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(result));
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new Error('Send an application/json request.');
  }
  let data = '';
  for await (const chunk of request) {
    data += chunk;
    if (data.length > 8192) throw new Error('Request is too large.');
  }
  const result = JSON.parse(data);
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Expected an object.');
  return result;
}

function driverSession(request) {
  const auth = request.headers.authorization || '';
  const key = auth.startsWith('Bearer ') ? digest(auth.slice(7)) : '';
  const session = state.sessions[key];
  const shipment = session && lookup(session.id);
  if (!shipment || session.expires <= Date.now() || shipment.stage === 'Delivered') return null;
  return shipment;
}

function revoke(id) {
  for (const [key, session] of Object.entries(state.sessions)) {
    if (session.id === id || session.expires <= Date.now()) delete state.sessions[key];
  }
}

async function handle(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  const path = new URL(request.url, 'http://localhost').pathname;
  const { method } = request;
  const now = Date.now();
  if (path === '/api/driver') {
    const shipment = driverSession(request);
    if (!shipment) return json(response, 401, { error: 'Tracking link is invalid, expired or closed.' });
    if (method === 'GET') return json(response, 200, { id: shipment.id, destination: shipment.destination, stage: shipment.stage });
    if (method !== 'POST') return json(response, 405, { error: 'Method unavailable.' });
    const input = await body(request);
    if (driverSession(request) !== shipment) {
      return json(response, 401, { error: 'Tracking link is invalid, expired or closed.' });
    }
    if (input.action === 'deliver') {
      transition(shipment, 'Delivered', now);
      revoke(shipment.id);
    } else if (input.action === 'position') {
      if (!stages.slice(1, -1).includes(shipment.stage)) throw new Error('Dispatch the shipment before sharing location.');
      const { lat, lng, accuracy, captured } = input;
      if (![lat, lng, accuracy, captured].every(Number.isFinite) ||
          Math.abs(lat) > 90 || Math.abs(lng) > 180 || accuracy < 0 || accuracy > 1000 ||
          captured < now - 120_000 || captured > now + 30_000) throw new Error('Waiting for a recent, accurate GPS fix.');
      if (shipment.lastCaptured !== null && captured <= shipment.lastCaptured ||
          shipment.lastSignal !== null && now - shipment.lastSignal < 2500) {
        return json(response, 200, { accepted: false });
      }
      const first = shipment.lastSignal === null;
      shipment.position = [lat, lng];
      shipment.lastCaptured = captured;
      shipment.lastSignal = now;
      if (first) event(shipment, 'Phone GPS connected', now);
    } else throw new Error('Unknown driver action.');
    monitor(shipment, now);
    publish();
    return json(response, 200, { accepted: true });
  }
  if (!['/driver', '/driver.js', '/style.css'].includes(path) && pass) {
    const expected = digest('Basic ' + Buffer.from(`operator:${pass}`).toString('base64'));
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(digest(request.headers.authorization || '')))) {
      response.setHeader('WWW-Authenticate', 'Basic realm="Dunder Mifflin"');
      return json(response, 401, { error: 'Operator sign-in required.' });
    }
  }
  if (method === 'GET' && assets.has(path)) {
    const [content, type] = assets.get(path);
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return response.end(content);
  }
  if (method === 'GET' && path === '/api/events') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    response.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    listeners.add(response);
    response.on('close', () => listeners.delete(response));
    return;
  }
  if (method === 'POST' && path === '/api/shipments') {
    const input = await body(request);
    const shipment = makeShipment(input, `DM-${state.nextId}`, now);
    state.nextId += 1;
    state.shipments.unshift(shipment);
    publish();
    return json(response, 201, { id: shipment.id });
  }
  if (method === 'POST' && path === '/api/reset-demo') {
    await body(request);
    const samples = seed(now);
    const ids = new Set(samples.map(item => item.id));
    state.shipments = state.shipments.filter(item => !ids.has(item.id)).concat(samples);
    publish();
    return json(response, 200, { ok: true });
  }
  if (method === 'POST' && /^\/api\/shipments\/DM-\d+$/.test(path)) {
    const shipment = lookup(path.split('/').at(-1));
    if (!shipment) return json(response, 404, { error: 'Shipment not found.' });
    const { action, stage } = await body(request);
    if (action === 'stage') {
      transition(shipment, stage, now);
      if (stage === 'Delivered') revoke(shipment.id);
    } else if (action === 'link' && shipment.mode === 'phone' && stages.slice(1, -1).includes(shipment.stage)) {
      revoke(shipment.id);
      const token = randomBytes(32).toString('base64url');
      state.sessions[digest(token)] = { id: shipment.id, expires: now + 2 * 60 * 60 * 1000 };
      save();
      return json(response, 200, { path: '/driver#' + token });
    } else if (['signal', 'traffic'].includes(action) && shipment.mode === 'simulated' && stages.slice(1, -1).includes(shipment.stage)) {
      if (action === 'signal') {
        shipment.silenced = !shipment.silenced;
        shipment.lastSignal = now;
        event(shipment, shipment.silenced ? 'Simulation stopped sending GPS updates' : 'Simulated GPS reporting restored', now);
      } else {
        shipment.delay = shipment.delay ? 0 : 120;
        event(shipment, shipment.delay ? 'Traffic delay simulated' : 'Normal traffic restored', now);
      }
    } else throw new Error('This action is unavailable for the shipment.');
    monitor(shipment, now);
    publish();
    return json(response, 200, { ok: true });
  }
  return json(response, 404, { error: 'Page not found.' });
}

const handler = (request, response) => handle(request, response).catch(error => {
  if (error.code && !(error instanceof SyntaxError)) {
    console.error(error);
    if (!response.headersSent) json(response, 500, { error: 'The server could not save the update.' });
  } else if (!response.headersSent) json(response, 400, { error: error.message });
});
const server = tls
  ? httpsServer({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) }, handler)
  : httpServer(handler);
const port = Number(process.env.PORT || 3000);
server.listen(port, host, () => console.log(`Dunder Mifflin Shipment Tracker · ${tls ? 'https' : 'http'}://${host}:${server.address().port}`));
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const shipment of state.shipments) {
    const moved = simulate(shipment, now);
    const alerts = monitor(shipment, now);
    changed = moved || alerts || changed;
  }
  if (changed) {
    try { publish(); } catch (error) { console.error(error); }
  } else {
    for (const listener of listeners) listener.write(': heartbeat\n\n');
  }
}, 4000).unref();
