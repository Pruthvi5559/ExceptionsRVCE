export function createMap(canvas, select) {
  const ctx = canvas.getContext('2d');
  let state, selected, zoom = 1, hits = [];
  const water = [
    [43.72,-79.8],[44.1,-74.7],[43.97,-76.1],[43.81,-76.23],[43.6,-76.55],
    [43.43,-77.05],[43.31,-77.75],[43.37,-78.7],[43.25,-79.08],[43.24,-79.8],
  ];
  const coast = [
    [42.28,-71.5],[41.77,-71.61],[41.28,-71.92],[41.25,-72.48],[41.08,-73.11],
    [40.91,-73.72],[40.63,-74.08],[40.46,-74.19],[40.02,-74.06],[39.54,-74.44],[39.4,-75.01],
    [39.15,-76],[38.6,-76],[38.6,-70],[42.28,-70],
  ];
  const boundaries = [
    [[42,-79.8],[42,-75.35],[41.42,-74.75],[40.99,-73.66]],
    [[42.75,-73.28],[42.05,-73.49],[41,-73.67]], [[42.05,-73.49],[42.03,-71.8]],
    [[41.42,-74.75],[40.91,-75.1],[40.31,-74.86],[39.83,-75.43],[39.82,-76.3]],
  ];

  function draw() {
    if (!state) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.scale(ratio, ratio);
    const focused = state.shipments.find(item => item.id === selected);
    const center = zoom > 1 && focused?.position ? focused.position : [41.98,-75.25];
    const scale = Math.min(width / 9, height / 4.5) * zoom;
    const project = ([lat, lng]) => [width/2 + (lng-center[1]) * scale, height/2 - (lat-center[0]) * scale * 1.16];
    function path(points, fill, stroke, lineWidth = 1) {
      ctx.beginPath();
      points.forEach((point, index) => ctx[index ? 'lineTo' : 'moveTo'](...project(point)));
      if (fill) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#e8eeec';
    ctx.fillRect(0, 0, width, height);
    // The map uses a compact schematic of branch locations and regional geography.
    for (let lat = 39; lat < 45; lat += .5) path([[lat,-82],[lat,-69]], null, '#dce6e3');
    for (let lng = -81; lng < -69; lng += .75) path([[38,lng],[45,lng]], null, '#dce6e3');
    path(water, '#cbdfe9', '#b6d0dc');
    path(coast, '#cbdfe9', '#b6d0dc');
    ctx.setLineDash([4,4]);
    boundaries.forEach(points => path(points, null, '#a1b1b4'));
    ctx.setLineDash([]);
    ctx.font = '700 10px system-ui';
    ctx.fillStyle = '#647d81';
    for (const [name, lat, lng] of [['NEW YORK',43.42,-75.15],['PENNSYLVANIA',40.78,-77.8],['LAKE ONTARIO',43.65,-78.25],['ATLANTIC OCEAN',39.84,-72.9]]) {
      ctx.fillText(name, ...project([lat,lng]));
    }
    const visible = state.shipments.filter(item => item.position && !['Created','Delivered'].includes(item.stage));
    for (const item of visible) {
      const [a, b] = [state.branches[item.origin], state.branches[item.destination]];
      const points = Array.from({length:17}, (_, index) => {
        const t = index / 16;
        return [a[0] + (b[0]-a[0])*t + Math.sin(t*Math.PI)*(b[1]-a[1])*.07,
          a[1] + (b[1]-a[1])*t - Math.sin(t*Math.PI)*(b[0]-a[0])*.12];
      });
      const emphasis = selected === item.id;
      path(points, null, emphasis ? '#4582cc' : '#acc3d0', emphasis ? 3 : 1.6);
    }
    for (const [name, coords] of Object.entries(state.branches)) {
      const [x,y] = project(coords);
      ctx.beginPath();
      ctx.arc(x,y,3.7,0,Math.PI*2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#4e6d81';
      ctx.stroke();
      ctx.font = '600 10px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#e8eeec';
      const offset = ['Stamford','Pittsfield','Philadelphia'].includes(name) ? 13 : -7;
      ctx.strokeText(name,x+6,y+offset);
      ctx.fillStyle = '#354e63';
      ctx.fillText(name,x+6,y+offset);
    }
    hits = [];
    visible.sort((a,b) => Number(a.id === selected) - Number(b.id === selected));
    for (const item of visible) {
      const [x,y] = project(item.position);
      const alerts = item.incidents.filter(incident => !incident.resolved);
      const color = alerts.some(alert => alert.kind === 'signal') ? '#b2394e' : alerts.length ? '#aa6710' : '#2162bb';
      ctx.beginPath();
      ctx.arc(x,y,item.id === selected ? 12 : 9,0,Math.PI*2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillRect(x-4,y-2,5,4);
      ctx.fillRect(x+1,y-1,3,3);
      ctx.fillRect(x-3,y+3,2,1);
      ctx.fillRect(x+2,y+3,2,1);
      hits.unshift({ x, y, id: item.id });
    }
  }

  new ResizeObserver(draw).observe(canvas);
  canvas.addEventListener('click', e => {
    const hit = hits.find(({ x,y }) => Math.hypot(x-e.offsetX,y-e.offsetY) <= 14);
    if (hit) select(hit.id);
  });
  return {
    update(next, id) { state = next; selected = id; draw(); },
    zoom(delta) { zoom = delta ? Math.max(1, Math.min(4, zoom * delta)) : 1; draw(); },
  };
}
