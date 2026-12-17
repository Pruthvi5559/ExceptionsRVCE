import { createMap } from './map.js';

const $ = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const date = value => new Intl.DateTimeFormat(undefined, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }).format(value);
const open = item => item.incidents.filter(incident => !incident.resolved);
const moving = item => !['Created','Delivered'].includes(item.stage);
const detail = $('detail-dialog');
const createDialog = $('new-dialog');
const map = createMap($('map'), select);
let model, selected, filter = 'all', pending = false;

const stream = new EventSource('/api/events');
stream.onmessage = ({data}) => {
  const first = !model;
  model = JSON.parse(data);
  if (first) {
    for (const name of ['origin', 'destination']) {
      const select = $('new-form').elements[name];
      for (const branch of Object.keys(model.branches)) select.add(new Option(branch, branch));
      select.selectedIndex = name === 'origin' ? 0 : 1;
    }
  }
  render();
};
stream.onopen = () => connection('Live updates', true);
stream.onerror = () => connection('Reconnecting', false);

function connection(label, online) {
  $('connection').textContent = label;
  $('connection').classList.toggle('online', online);
}

function render() {
  const { shipments } = model;
  const affected = shipments.filter(item => open(item).length);
  const filters = [
    ['all','Total shipments',shipments.length],
    ['active','Active shipments',shipments.filter(moving).length],
    ['delivered','Delivered',shipments.filter(item => item.stage === 'Delivered').length],
    ['incident','With incidents',affected.length],
  ];
  for (const [key,label,count] of filters) {
    let button = $('metrics').querySelector(`[data-filter="${key}"]`);
    if (!button) {
      button = document.createElement('button');
      button.className = 'metric';
      button.dataset.filter = key;
      button.append(label, document.createElement('strong'));
      $('metrics').append(button);
    }
    button.lastElementChild.textContent = count;
  }
  const incidents = affected.flatMap(item => open(item).map(alert => ({...alert,id:item.id,destination:item.destination})))
    .sort((a,b) => Number(b.kind === 'signal') - Number(a.kind === 'signal') || b.opened-a.opened);
  $('nav-count').textContent = incidents.length || '';
  $('alert-count').textContent = incidents.length + ' open';
  const markup = incidents.map(alert => `<button class="alert-card ${alert.kind === 'signal' ? 'critical' : ''}" data-id="${esc(alert.id)}"><strong>${esc(alert.label)}</strong><small>${esc(alert.id)} · ${esc(alert.destination)}</small><small>${esc(alert.action)}</small></button>`).join('');
  replaceIfChanged($('alert-list'), markup || '<p class="empty">No open incidents.</p>');
  renderRows();
  map.update(model, selected);
  if (detail.open) renderDetail();
}

function replaceIfChanged(element, html) {
  if (element.lastMarkup === html) return;
  const active = document.activeElement;
  const id = element.contains(active) ? active.dataset.id : null;
  const key = element.contains(active) ? active.dataset.action : null;
  element.innerHTML = html;
  element.lastMarkup = html;
  if (id || key) {
    [...element.querySelectorAll('button')].find(button => id ? button.dataset.id === id : button.dataset.action === key)?.focus({ preventScroll: true });
  }
}

function renderRows() {
  if (!model) return;
  const query = $('search').value.trim().toLowerCase();
  const matches = model.shipments.filter(item => {
    if (filter === 'active' && !moving(item) || filter === 'delivered' && item.stage !== 'Delivered' ||
        filter === 'incident' && !open(item).length) return false;
    return [item.id,item.product,item.destination,item.origin,item.stage].join(' ').toLowerCase().includes(query);
  });
  $('table-count').textContent = `${matches.length} of ${model.shipments.length} shipments`;
  const markup = matches.map(item => {
    const alert = open(item).find(i => i.kind === 'signal') || open(item)[0];
    const shade = item.stage === 'Delivered' ? 'good' : item.stage === 'Created' ? 'neutral' : '';
    return `<tr><td><strong>${esc(item.id)}</strong><small>${esc(item.product)} · ${item.quantity} reams</small></td>
      <td>${esc(item.destination)}<small>From ${esc(item.origin)}</small></td>
      <td><span class="pill ${shade}">${esc(item.stage)}</span>${alert ? `<small><span class="pill ${alert.kind === 'signal' ? 'danger' : 'warn'}">${esc(alert.label)}</span></small>` : ''}</td>
      <td>${date(item.due)}</td><td>${item.mode === 'phone' ? 'Phone GPS' : 'Simulation'}</td>
      <td><button data-id="${esc(item.id)}" aria-label="View shipment ${esc(item.id)}">View →</button></td></tr>`;
  }).join('');
  replaceIfChanged($('rows'), markup || '<tr><td colspan="6" class="empty">No shipments match these filters.</td></tr>');
}

function select(id) {
  selected = id;
  $('link-area').hidden = true;
  $('driver-link').value = '';
  $('detail-message').textContent = '';
  renderDetail();
  if (!detail.open) detail.showModal();
  map.update(model, selected);
}

function renderDetail() {
  const item = model.shipments.find(item => item.id === selected);
  if (!item) return;
  $('detail-heading').textContent = item.id;
  const next = model.stages[model.stages.indexOf(item.stage) + 1];
  const actions = [
    next && [`Set ${next.toLowerCase()}`,'stage',next],
    moving(item) && next !== 'Delivered' && ['Confirm delivery','stage','Delivered'],
    moving(item) && item.mode === 'simulated' && [item.silenced ? 'Restore GPS signal' : 'Simulate GPS loss','signal'],
    moving(item) && item.mode === 'simulated' && [item.delay ? 'Clear traffic delay' : 'Simulate traffic delay','traffic'],
    moving(item) && item.mode === 'phone' && ['Generate driver link','link'],
  ].filter(Boolean);
  const incidents = item.incidents.map(alert => `<li><strong>${esc(alert.label)}</strong> · ${alert.resolved ? 'Resolved ' + date(alert.resolved) : 'Open · ' + esc(alert.action)}</li>`).join('');
  const time = item.lastSignal ? date(item.lastSignal) : 'Awaiting first position';
  replaceIfChanged($('detail-body'), `
    <p><strong>${esc(item.origin)} → ${esc(item.destination)}</strong> · ${esc(item.stage)}</p>
    <p>${esc(item.product)} · ${item.quantity} reams · ${item.mode === 'phone' ? 'Phone GPS' : 'Simulation'}</p>
    <h3>Tracking</h3><p>Promised delivery · ${date(item.due)}</p>
    <p>Simulated ETA · ${item.eta ? date(item.eta) : 'Unavailable'}</p>
    <p>Last signal · ${time}</p>
    ${item.position ? `<p>Last known coordinates · ${item.position.map(n => n.toFixed(4)).join(', ')}</p>` : ''}
    ${item.silenced ? '<p>The demo checks for signal loss after 12 seconds.</p>' : ''}
    <div class="detail-actions">${actions.map(([label,action,stage]) => `<button data-action="${action}" data-stage="${stage || ''}">${label}</button>`).join('')}</div>
    <h3>Incident history</h3>${incidents ? `<ul>${incidents}</ul>` : '<p>No incidents recorded.</p>'}
    <h3>Event timeline</h3><ul>${item.events.map(log => `<li>${date(log.at)} · ${esc(log.label)}</li>`).join('')}</ul>`);
}

async function post(path, data) {
  const response = await fetch(path, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

$('metrics').onclick = event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  $('filter').value = filter = button.dataset.filter;
  renderRows();
  $('shipments').scrollIntoView();
};
$('filter').onchange = () => { filter = $('filter').value; renderRows(); };
$('search').oninput = renderRows;
for (const id of ['rows','alert-list']) $(id).onclick = event => {
  const button = event.target.closest('[data-id]');
  if (button) select(button.dataset.id);
};
for (const [id,amount] of [['zoom-in',1.35],['zoom-out',1/1.35],['zoom-reset',0]]) $(id).onclick = () => map.zoom(amount);
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();
$('create').onclick = () => {
  if (!model) return;
  const due = new Date(Date.now() + 90 * 60_000);
  $('new-form').elements.due.value = new Date(due - due.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  $('new-form').querySelector('.form-error').textContent = '';
  createDialog.showModal();
};
$('reset').onclick = async () => {
  if (!confirm('Reset the 12 demo samples? Shipments you created will be kept.')) return;
  try {
    await post('/api/reset-demo', {});
    $('notice').hidden = false;
    $('notice').textContent = 'Demo samples reset.';
  } catch (error) {
    $('notice').hidden = false;
    $('notice').textContent = error.message;
  }
};
$('new-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const values = Object.fromEntries(new FormData(form));
    const { id } = await post('/api/shipments', { ...values, quantity:Number(values.quantity), due:new Date(values.due).getTime() });
    createDialog.close();
    $('notice').hidden = false;
    $('notice').textContent = `Shipment ${id} created.`;
    filter = $('filter').value = 'all';
    $('search').value = '';
    renderRows();
    $('shipments').scrollIntoView();
  } catch (error) {
    form.querySelector('.form-error').textContent = error.message;
  } finally { button.disabled = false; }
};
$('detail-body').onclick = async event => {
  const button = event.target.closest('[data-action]');
  if (!button || pending) return;
  pending = true;
  const id = selected;
  const { action, stage } = button.dataset;
  $('detail-message').textContent = '';
  try {
    const result = await post(`/api/shipments/${id}`, { action, stage });
    if (selected !== id || !detail.open) return;
    if (result.path) {
      $('link-area').hidden = false;
      $('driver-link').value = new URL(result.path, location.href).href;
    } else if (stage === 'Delivered') {
      $('link-area').hidden = true;
      $('driver-link').value = '';
    }
  } catch (error) {
    $('detail-message').textContent = error.message;
  } finally { pending = false; }
};
$('copy-link').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('driver-link').value);
    $('detail-message').textContent = 'Driver link copied.';
  } catch {
    $('driver-link').select();
    $('detail-message').textContent = 'Select and copy the driver link.';
  }
};
