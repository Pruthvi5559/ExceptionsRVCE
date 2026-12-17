export const branches = {
  Scranton: [41.41, -75.66], Stamford: [41.05, -73.54],
  Buffalo: [42.89, -78.87], Albany: [42.65, -73.76],
  Syracuse: [43.05, -76.15], Philadelphia: [39.95, -75.17],
  Newark: [40.74, -74.17], Pittsfield: [42.45, -73.25],
  Hartford: [41.76, -72.68], Binghamton: [42.10, -75.91],
};

export const stages = ['Created', 'Dispatched', 'In transit', 'Out for delivery', 'Delivered'];
const active = new Set(stages.slice(1, -1));
const minute = 60_000;

export function event(shipment, label, now = Date.now()) {
  shipment.events.unshift({ label, at: now });
  shipment.events = shipment.events.slice(0, 60);
}

export function makeShipment(input, id, now = Date.now()) {
  const { origin, destination, product, quantity, due, mode } = input;
  if (!Object.hasOwn(branches, origin) || !Object.hasOwn(branches, destination) || origin === destination) {
    throw new Error('Choose two different branches.');
  }
  if (typeof product !== 'string' || !product.trim() || product.length > 80 ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 100000 ||
      !Number.isFinite(due) || Math.abs(due - now) > 365 * 24 * 60 * minute) {
    throw new Error('Enter a product, valid quantity and delivery deadline within one year.');
  }
  if (!['simulated', 'phone'].includes(mode)) throw new Error('Choose a tracking source.');
  return {
    id, origin, destination, product: product.trim(), quantity, due, mode,
    stage: 'Created', position: null, progress: 0, lastSignal: null, lastCaptured: null,
    created: now, started: null, delivered: null, silenced: false, delay: 0,
    incidents: [], events: [{ label: 'Shipment created', at: now }],
  };
}

export function routePoint(shipment, progress) {
  const [startLat, startLng] = branches[shipment.origin];
  const [endLat, endLng] = branches[shipment.destination];
  const bend = Math.sin(progress * Math.PI);
  return [
    startLat + (endLat - startLat) * progress + bend * (endLng - startLng) * .07,
    startLng + (endLng - startLng) * progress - bend * (endLat - startLat) * .12,
  ];
}

export function transition(shipment, stage, now) {
  if (shipment.stage === stage) return;
  const next = stages.indexOf(stage);
  if (next < 0 || (next !== stages.indexOf(shipment.stage) + 1 &&
      !(stage === 'Delivered' && active.has(shipment.stage)))) {
    throw new Error('Choose the next shipment status.');
  }
  shipment.stage = stage;
  if (active.has(stage)) shipment.started ??= now;
  if (stage === 'Delivered') {
    shipment.delivered = now;
    shipment.silenced = false;
    if (shipment.mode === 'simulated') {
      shipment.progress = 1;
      shipment.position = branches[shipment.destination];
    }
  }
  event(shipment, stage, now);
}

export function estimate(shipment, now) {
  if (shipment.mode !== 'simulated' || !active.has(shipment.stage) || shipment.silenced) return null;
  return now + ((1 - shipment.progress) * 65 + shipment.delay) * minute;
}

export function monitor(shipment, now) {
  const before = shipment.events[0];
  const tracking = active.has(shipment.stage);
  const threshold = shipment.mode === 'simulated' ? 12_000 : 90_000;
  const signalAge = shipment.lastSignal === null ? 0 : now - shipment.lastSignal;
  const lost = tracking && signalAge >= threshold;
  const level = signalAge >= threshold * 2 ? 'Possibly missing' : 'GPS signal lost';
  const late = tracking && now > shipment.due;
  const eta = estimate(shipment, now);
  const risk = tracking && !late && eta !== null && eta > shipment.due;
  const desired = [
    ['signal', lost, level, 'Contact the driver and verify the last reported location.'],
    ['overdue', late, 'Delivery overdue', 'Confirm the revised arrival time and notify the destination branch.'],
    ['eta', risk, 'Delay predicted', 'Confirm the arrival estimate with the driver.'],
  ];
  for (const [kind, condition, label, action] of desired) {
    const current = shipment.incidents.find(item => item.kind === kind && !item.resolved);
    if (condition && !current) {
      shipment.incidents.unshift({ kind, label, action, opened: now, resolved: null });
      shipment.incidents = shipment.incidents.slice(0, 40);
      event(shipment, label, now);
    } else if (condition && current.label !== label) {
      current.label = label;
      event(shipment, label, now);
    } else if (!condition && current) {
      current.resolved = now;
      event(shipment, shipment.stage === 'Delivered' ? `Closed at delivery · ${current.label}` : `Resolved · ${current.label}`, now);
    }
  }
  return before !== shipment.events[0];
}

export function simulate(shipment, now) {
  if (shipment.mode !== 'simulated' || !active.has(shipment.stage) || shipment.silenced) return false;
  shipment.progress = Math.min(1, shipment.progress + (shipment.delay ? .009 : .017));
  shipment.position = routePoint(shipment, shipment.progress);
  shipment.lastSignal = now;
  if (shipment.progress >= 1) transition(shipment, 'Delivered', now);
  return true;
}

export function seed(now = Date.now()) {
  const examples = [
    ['Albany', 'Scranton', 'Premium Copy Paper', 480, 'In transit', .45],
    ['Buffalo', 'Syracuse', 'Recycled Paper', 320, 'In transit', .56],
    ['Scranton', 'Stamford', 'A4 Copy Paper', 720, 'In transit', .26],
    ['Philadelphia', 'Newark', 'Cardstock', 240, 'Out for delivery', .81],
    ['Hartford', 'Stamford', 'Legal Paper', 180, 'Delivered', 1],
    ['Syracuse', 'Binghamton', 'A4 Copy Paper', 660, 'Dispatched', .08],
    ['Newark', 'Albany', 'Premium Copy Paper', 510, 'In transit', .33],
    ['Pittsfield', 'Hartford', 'Recycled Paper', 290, 'Created', 0],
    ['Binghamton', 'Scranton', 'Cardstock', 300, 'Delivered', 1],
    ['Albany', 'Pittsfield', 'A4 Copy Paper', 180, 'Delivered', 1],
    ['Stamford', 'Scranton', 'Legal Paper', 410, 'In transit', .34],
    ['Syracuse', 'Buffalo', 'Premium Copy Paper', 540, 'Delivered', 1],
  ];
  return examples.map(([origin, destination, product, quantity, stage, progress], index) => {
    const due = now + (index === 6 || index === 11 ? -18 : index === 10 ? 20 : 95 + index * 5) * minute;
    const item = makeShipment({ origin, destination, product, quantity, due, mode: 'simulated' },
      `DM-${1001 + index}`, now - 55 * minute);
    item.stage = stage;
    item.progress = progress;
    if (stage !== 'Created') {
      item.started = now - 37 * minute;
      item.lastSignal = now;
      item.position = routePoint(item, progress);
      event(item, 'Dispatched', item.started);
    }
    if (stage === 'Delivered') item.delivered = index === 11 ? due + 12 * minute : now - 5 * minute;
    if (stage !== 'Created' && stage !== 'Dispatched') event(item, stage, item.delivered ?? now - 5 * minute);
    monitor(item, now);
    return item;
  });
}
