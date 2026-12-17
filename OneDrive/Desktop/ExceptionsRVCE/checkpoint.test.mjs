import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { monitor, seed } from './shipments.mjs';

test('signal loss escalates, deduplicates and resolves without changing the shipment stage', () => {
  const now = Date.now();
  const [item] = seed(now);
  item.silenced = true;
  monitor(item, now + 12_000);
  assert.equal(item.incidents[0].label, 'GPS signal lost');
  monitor(item, now + 16_000);
  monitor(item, now + 24_000);
  assert.equal(item.incidents.length, 1);
  assert.equal(item.incidents[0].label, 'Possibly missing');
  item.lastSignal = now + 26_000;
  item.silenced = false;
  monitor(item, item.lastSignal);
  assert.equal(item.incidents[0].resolved, item.lastSignal);
  assert.equal(item.stage, 'In transit');
});

test('two live clients see shipment updates, GPS permissions are scoped, and reset preserves user data', { timeout: 18_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dm-checkpoint-'));
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, HOST:'127.0.0.1', PORT:'0', DATA_FILE:join(directory, 'data.json'), OPERATOR_PASSWORD:'', TLS_CERT:'', TLS_KEY:'' },
    stdio: ['ignore','pipe','inherit'],
  });
  const abort = new AbortController();
  try {
    const [line] = await once(child.stdout, 'data');
    const base = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const dashboard = await fetch(base);
    assert.match(await dashboard.text(), /Dunder Mifflin/);
    async function live() {
      const response = await fetch(base+'/api/events', { signal:abort.signal });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let backlog = '';
      return async predicate => {
        while (true) {
          if (!backlog.includes('\n\n')) {
            const next = await reader.read();
            assert.equal(next.done, false);
            backlog += next.value;
            continue;
          }
          const end = backlog.indexOf('\n\n');
          const frame = backlog.slice(0,end);
          backlog = backlog.slice(end+2);
          if (frame.startsWith('data: ')) {
            const data = JSON.parse(frame.slice(6));
            if (predicate(data)) return data;
          }
        }
      };
    }
    const [first, second] = await Promise.all([live(), live()]);
    const post = (path, body, token) => fetch(base+path, {
      method:'POST',
      headers:{ 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer '+token } : {}) },
      body:JSON.stringify(body),
    });
    const created = await post('/api/shipments', {
      origin:'Albany', destination:'Scranton', product:'Test paper', quantity:50, due:Date.now()+2_000_000, mode:'phone',
    });
    assert.equal(created.status, 201);
    const {id} = await created.json();
    const path = '/api/shipments/'+id;
    assert.equal((await post(path, { action:'stage', stage:'Dispatched' })).status, 200);
    const dispatched = data => data.shipments.some(item => item.id === id && item.stage === 'Dispatched');
    await Promise.all([first(dispatched), second(dispatched)]);
    const {path:link} = await (await post(path,{action:'link'})).json();
    const token = link.split('#')[1];
    const position = { action:'position', lat:42, lng:-75, captured:Date.now(), accuracy:10 };
    assert.equal((await post('/api/driver',position,'invalid')).status, 401);
    assert.equal((await (await post('/api/driver',position,token)).json()).accepted, true);
    assert.equal((await (await post('/api/driver',position,token)).json()).accepted, false);
    await second(data => data.shipments.some(item => item.id === id && item.position?.[0] === 42));
    assert.equal((await post('/api/reset-demo',{})).status, 200);
    assert.equal((await post('/api/driver',{action:'deliver'},token)).status, 200);
    assert.equal((await post('/api/driver',position,token)).status, 401);
    await first(data => data.shipments.some(item => item.id === id && item.stage === 'Delivered'));
  } finally {
    abort.abort();
    const exited = once(child,'exit');
    child.kill();
    await exited;
    await rm(directory, { recursive:true, force:true });
  }
});
