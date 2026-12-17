const $ = id => document.getElementById(id);
const token = location.hash.slice(1);
let watch, lastSent = 0, sending = false, closed = false;

async function driver(data) {
  const headers = { Authorization: 'Bearer ' + token };
  const options = { headers };
  if (data) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api/driver', options);
  const result = await response.json();
  if (response.status === 401) {
    closed = true;
    stop();
    $('deliver').disabled = true;
  }
  if (!response.ok) throw new Error(result.error);
  return result;
}

function stop() {
  if (watch !== undefined) navigator.geolocation.clearWatch(watch);
  watch = undefined;
  $('start').disabled = closed || !isSecureContext || !navigator.geolocation;
  $('stop').disabled = true;
}

async function position(reading) {
  if (watch === undefined || sending || performance.now() - lastSent < 3200 && lastSent) return;
  sending = true;
  lastSent = performance.now();
  const { latitude:lat, longitude:lng, accuracy } = reading.coords;
  try {
    const result = await driver({ action:'position', lat, lng, accuracy, captured:reading.timestamp });
    if (result.accepted && watch !== undefined) $('status').textContent = `Position sent at ${new Date().toLocaleTimeString()} · ±${Math.round(accuracy)} m`;
  } catch (error) {
    if (watch !== undefined || closed) $('status').textContent = error.message;
  } finally { sending = false; }
}

$('start').onclick = () => {
  lastSent = 0;
  $('status').textContent = 'Waiting for GPS permission and a position…';
  $('start').disabled = true;
  $('stop').disabled = false;
  watch = navigator.geolocation.watchPosition(position, error => {
    $('status').textContent = error.code === 1 ? 'Location access denied. Allow it in your browser to share GPS.' : 'Waiting for a location fix. Move into an open area if possible.';
    if (error.code === 1) stop();
  }, { enableHighAccuracy:true, maximumAge:0, timeout:15_000 });
};
$('stop').onclick = () => {
  stop();
  $('status').textContent = 'Location sharing stopped.';
};
$('deliver').onclick = async () => {
  if (!confirm('Confirm that the shipment has been delivered?')) return;
  $('deliver').disabled = true;
  try {
    await driver({ action:'deliver' });
    closed = true;
    stop();
    $('status').textContent = 'Delivery confirmed. The tracking link is closed.';
  } catch (error) {
    $('status').textContent = error.message;
    $('deliver').disabled = closed;
  }
};
window.addEventListener('pagehide', () => { if (watch !== undefined) stop(); });

try {
  if (!token) throw new Error('Open the link provided by the shipment operator.');
  const info = await driver();
  $('shipment').textContent = `${info.id} · To ${info.destination} · ${info.stage}`;
  $('deliver').disabled = false;
  $('start').disabled = !isSecureContext || !navigator.geolocation;
  if ($('start').disabled) $('status').textContent = 'GPS sharing requires a supported browser and an HTTPS connection.';
} catch (error) {
  $('shipment').textContent = error.message;
}
