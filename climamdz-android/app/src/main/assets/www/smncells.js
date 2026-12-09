/* Seguimiento de celdas del radar SMN Santa Rosa: movimiento y hora estimada de llegada a un punto. */
(function (root) {
  'use strict';
  /* COMP_ARG_ZH_CMAX_20261119_224000Z.png -> milisegundos UTC (o null) */
  function frameTime(name) {
    const m = /_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})Z\.png$/.exec(String(name || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
  }

  /* ---------- Radar sobre el mapa: la imagen del SMN se convierte a la proyección del mapa ----------
     La imagen es una proyección azimutal equidistante centrada en el radar (círculo de 240 km = 520,17 px).
     Calibrada con la imagen real y 9 ciudades: error medio ~0,8 km. Solo vale para el radar de Santa Rosa (RMA19_240). */
  const GEO = { id: 'RMA19_240', lat0: -33.2551, lon0: -68.0984, cx: 554.85, cy: 691.59, pxkm: 520.17 / 240, rangeKm: 240, x0: 15, y0: 154, x1: 1095, y1: 1229 };
  const ER = 6371.0088, D2R = Math.PI / 180;
  // [r, g, b, dBZ] sacados de la barra de colores de la propia imagen
  const PAL = [
    [61,65,109,-15.5],
    [60,78,122,-9.7],
    [61,89,137,-5.1],
    [63,99,149,-2.8],
    [61,100,151,-0.5],
    [58,113,163,3.9],
    [55,124,174,6.4],
    [54,125,176,7.9],
    [46,138,187,10.5],
    [44,141,190,12.0],
    [40,151,198,13.6],
    [38,162,209,15.8],
    [44,175,218,17.3],
    [83,243,56,19.0],
    [75,224,49,20.4],
    [71,209,46,21.9],
    [64,195,44,22.8],
    [64,193,45,23.5],
    [59,177,37,24.9],
    [49,162,30,25.8],
    [52,161,33,26.6],
    [45,138,29,27.9],
    [34,113,23,29.3],
    [237,239,60,30.9],
    [225,229,56,32.3],
    [214,218,51,33.8],
    [204,210,49,35.3],
    [191,198,43,36.8],
    [202,175,29,37.7],
    [206,173,29,38.4],
    [215,152,23,39.8],
    [219,128,20,41.2],
    [235,11,45,42.9],
    [203,0,26,44.4],
    [193,1,22,45.8],
    [182,0,16,46.6],
    [179,0,10,47.4],
    [155,0,0,48.8],
    [193,0,95,50.4],
    [215,0,161,51.7],
    [217,0,165,52.4],
    [232,1,234,53.3],
    [202,0,205,54.8],
    [179,0,182,56.3],
    [153,0,161,57.7]
  ];
  const WHITE = [255, 255, 255, 60];
  const PAL_MIN = 15; // por debajo de 15 dBZ no se dibuja (ruido y llovizna muy débil)
  const TOL2 = 26 * 26;
  function nearestPal(r, g, b) {
    let best = -1, bd = TOL2;
    for (let i = 0; i < PAL.length; i++) {
      if (PAL[i][3] < PAL_MIN) continue;
      const dr = r - PAL[i][0], dg = g - PAL[i][1], db = b - PAL[i][2], d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /* RGBA de la imagen del SMN -> mapa de clases (0 = nada, n = PAL[n-1], PAL.length+1 = blanco >=60 dBZ). Descarta fondo, mapa, textos y polígonos. */
  function classifyRadar(px, w, h) {
    const g = GEO, cls = new Uint8Array(w * h), r2 = Math.pow(g.pxkm * g.rangeKm - 3, 2), cache = new Map(), whites = [];
    for (let y = g.y0; y <= g.y1 && y < h; y++) {
      for (let x = g.x0; x <= g.x1 && x < w; x++) {
        const dx = x - g.cx, dy = y - g.cy; if (dx * dx + dy * dy > r2) continue;
        const o = (y * w + x) * 4, r = px[o], gg = px[o + 1], b = px[o + 2];
        if (r + gg + b < 90) continue;
        if (r >= 235 && gg >= 235 && b >= 235) { whites.push(y * w + x); continue; }
        const key = (r << 16) | (gg << 8) | b;
        let v = cache.get(key);
        if (v === undefined) { v = nearestPal(r, gg, b); cache.set(key, v); }
        if (v >= 0) cls[y * w + x] = v + 1;
      }
    }
    // El blanco (≥ 60 dBZ) solo cuenta si está pegado a un eco fuerte; el blanco de textos, bordes y círculo se descarta
    const strong = [];
    whites.forEach(i => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const j = i + dy * w + dx, c = cls[j]; if (c && c <= PAL.length && PAL[c - 1][3] >= 48) { strong.push(i); return; }
      }
    });
    strong.forEach(i => { cls[i] = PAL.length + 1; });
    // Saca puntitos sueltos y líneas finas (bordes, polígonos de aviso): cada eco necesita al menos 3 vecinos
    const keep = new Uint8Array(w * h);
    for (let y = g.y0 + 1; y < g.y1 && y < h - 1; y++) for (let x = g.x0 + 1; x < g.x1 && x < w - 1; x++) {
      const i = y * w + x; if (!cls[i]) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && cls[i + dy * w + dx]) n++;
      if (n >= 3) keep[i] = 1;
    }
    for (let i = 0; i < cls.length; i++) if (cls[i] && !keep[i]) cls[i] = 0;
    return cls;
  }
  /* Los bordes de provincia y el círculo (blancos, ~3 px) dejan rayas sin eco que cortan las celdas: se rellenan los huecos de hasta 4 px entre dos ecos (usa la clase más débil de los dos) */
  function healGaps(cls, w, h) {
    const g = GEO, out = Uint8Array.from(cls), MAXG = 4;
    for (let y = g.y0; y <= g.y1 && y < h; y++) {
      let last = -1;
      for (let x = g.x0; x <= g.x1 && x < w; x++) {
        const c = cls[y * w + x]; if (!c) continue;
        if (last >= 0 && x - last > 1 && x - last - 1 <= MAXG) { const m = Math.min(cls[y * w + last], c); for (let k = last + 1; k < x; k++) out[y * w + k] = m; }
        last = x;
      }
    }
    for (let x = g.x0; x <= g.x1 && x < w; x++) {
      let last = -1;
      for (let y = g.y0; y <= g.y1 && y < h; y++) {
        const c = cls[y * w + x]; if (!c) continue;
        if (last >= 0 && y - last > 1 && y - last - 1 <= MAXG) { const m = Math.min(cls[last * w + x], c); for (let k = last + 1; k < y; k++) if (!out[k * w + x]) out[k * w + x] = m; }
        last = y;
      }
    }
    return out;
  }

  /* Ecos reales del radar SMN (Santa Rosa) alrededor de un punto: máximo dBZ, distancia al eco ≥ 40 y ≥ 50 dBZ y si se acerca (compara los últimos 3 cuadros).
     Sirve para el aviso de granizo por distancia. Devuelve {ok, maxDbz, km40, km50, approaching, closingKmh, radiusKm, when}. */
  const ECHO = {};


  const CELL = 2, N = 240; // grilla de 2 km que cubre 480 x 480 km alrededor del radar
  /* clases del radar -> grilla de dBZ máximo (solo >= 35 dBZ: lluvia fuerte) */
  function toGrid(cls) {
    const G = new Uint8Array(N * N), g = GEO;
    for (let y = g.y0; y <= g.y1; y++) for (let x = g.x0; x <= g.x1; x++) {
      const c = cls[y * 1341 + x]; if (!c) continue;
      const dbz = c > PAL.length ? 60 : PAL[c - 1][3]; if (dbz < 35) continue;
      const i = Math.floor((x - g.cx) / g.pxkm / CELL + N / 2), j = Math.floor((y - g.cy) / g.pxkm / CELL + N / 2);
      if (i >= 0 && j >= 0 && i < N && j < N && dbz > G[j * N + i]) G[j * N + i] = dbz;
    }
    return G;
  }
  /* desplazamiento (en celdas) que mejor superpone la imagen A con la B */
  function shift(A, B, max) {
    const pts = []; let nb = 0;
    for (let k = 0; k < A.length; k++) { if (A[k]) pts.push(k); if (B[k]) nb++; }
    if (pts.length < 8 || nb < 8) return null;
    let best = null;
    for (let dy = -max; dy <= max; dy++) for (let dx = -max; dx <= max; dx++) {
      let n = 0;
      for (const k of pts) { const i = k % N + dx, j = (k / N | 0) + dy; if (i >= 0 && j >= 0 && i < N && j < N && B[j * N + i]) n++; }
      const s = n / Math.sqrt(pts.length * nb);
      if (!best || s > best.s) best = { dx, dy, s };
    }
    return best.s >= 0.25 && Math.abs(best.dx) < max && Math.abs(best.dy) < max ? best : null;
  }
  /* frames: [{t, grid}] del más viejo al más nuevo; x/y del punto en km desde el radar (y hacia el sur) */
  function analyze(frames, px, py, now) {
    const v = [];
    for (let k = 1; k < frames.length; k++) {
      const h = (frames[k].t - frames[k - 1].t) / 3600e3; if (!(h > 0 && h <= 0.5)) continue;
      const s = shift(frames[k - 1].grid, frames[k].grid, Math.ceil(110 * h / CELL) + 1);
      if (s) v.push({ x: s.dx * CELL / h, y: s.dy * CELL / h });
    }
    if (v.length < 2) return null; // hacen falta dos mediciones que coincidan
    const vx = v.reduce((a, b) => a + b.x, 0) / v.length, vy = v.reduce((a, b) => a + b.y, 0) / v.length;
    if (v.some(q => Math.hypot(q.x - vx, q.y - vy) > 25)) return null;
    const speed = Math.hypot(vx, vy), last = frames[frames.length - 1], age = (now - last.t) / 60e3;
    if (speed < 8) return null;
    for (let t = Math.max(0, age); t <= age + 150; t += 2) {
      const x = px - vx * t / 60, y = py - vy * t / 60, r = 2; // zona de 2 km alrededor del punto
      let n = 0, top = 0;
      const ci = Math.floor(x / CELL + N / 2), cj = Math.floor(y / CELL + N / 2), R = Math.ceil(r / CELL) + 1;
      for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N || Math.hypot(Math.max(0, Math.abs((i + 0.5 - N / 2) * CELL - x) - CELL / 2), Math.max(0, Math.abs((j + 0.5 - N / 2) * CELL - y) - CELL / 2)) > r) continue; // celdas que tocan el círculo
        const d = last.grid[j * N + i]; if (d) { n++; top = Math.max(top, d); }
      }
      if (n >= 2) {
        const from = ['norte', 'noreste', 'este', 'sudeste', 'sur', 'sudoeste', 'oeste', 'noroeste'][Math.round(((Math.atan2(-vx, vy) * 180 / Math.PI + 360) % 360) / 45) % 8];
        return { eta: Math.round(t - age), speed: Math.round(speed), from, dbz: top, km: Math.round(speed * t / 60) };
      }
    }
    return null;
  }
  /* ---------- Radar de la Dirección de Contingencias Climáticas (DCC) de Mendoza ---------- */
  const DCC = 'https://www2.contingencias.mendoza.gov.ar/radar/web/';
  const DBZ = [[211, 211, 211, 75], [128, 128, 128, 67], [253, 52, 28, 62], [254, 95, 5, 58], [254, 154, 88, 55], [254, 250, 3, 52], [250, 196, 49, 49], [210, 136, 59, 46], [192, 100, 135, 43], [200, 15, 134, 40], [110, 13, 198, 37], [28, 71, 232, 35], [8, 127, 219, 30], [0, 112, 0, 20], [0, 90, 0, 10], [72, 61, 139, 5]];
  const HAIL = [[255, 0, 0, 95], [255, 69, 0, 85], [255, 127, 80, 75], [154, 205, 50, 65], [0, 100, 0, 55]];
  const mercY = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
  const DB = { s: -34 - 250 / 110.924 + 0.046, n: -34 + 450 / 110.924 + 0.046, w: -68 - 250 / 92.425, e: -68 + 250 / 92.425 };
  DB.my0 = mercY(DB.n); DB.my1 = mercY(DB.s);
  const near = (r, g, b, pal) => { let best = null, bd = 1e9; for (const p of pal) { const d = (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2; if (d < bd) { bd = d; best = p; } } return bd < 3600 ? best[3] : 0; };
  async function dccImage(url) {
    const bmp = await createImageBitmap(await get(url, 'blob')), cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, d: cx.getImageData(0, 0, bmp.width, bmp.height).data };
  }
  const dccCache = {};
  async function dccFrame(folder, hhmmss) {
    const key = folder + hhmmss; if (dccCache[key]) return dccCache[key];
    const im = await dccImage(DCC + folder + '/' + hhmmss + '_dbz.png'), G = new Uint8Array(N * N);
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      const o = (y * im.w + x) * 4; if (im.d[o + 3] < 180) continue;
      const v = near(im.d[o], im.d[o + 1], im.d[o + 2], DBZ); if (v < 35) continue;
      const my = DB.my0 - (y + 0.5) / im.h * (DB.my0 - DB.my1), lat = Math.atan(Math.sinh(my)) * 180 / Math.PI, lon = DB.w + (x + 0.5) / im.w * (DB.e - DB.w);
      const p = geoToPx(lat, lon), i = Math.floor((p[0] - GEO.cx) / GEO.pxkm / CELL + N / 2), j = Math.floor((p[1] - GEO.cy) / GEO.pxkm / CELL + N / 2);
      if (i >= 0 && j >= 0 && i < N && j < N && v > G[j * N + i]) G[j * N + i] = v;
    }
    const keys = Object.keys(dccCache).sort(); if (keys.length >= 6) delete dccCache[keys[0]];
    const t = Date.parse(folder.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') + 'T' + hhmmss.replace(/(\d{2})(\d{2})(\d{2})/, '$1:$2:$3') + 'Z');
    return (dccCache[key] = { t, grid: G, folder, h: hhmmss });
  }
  /* últimos cuadros del radar DCC (del más viejo al más nuevo); [] si está atrasado o caído */
  async function dccFrames(n) {
    const data = await get(DCC + 'file_list.json?v=' + Math.floor(Date.now() / 60000), 'json'), items = [];
    for (const f of Object.keys(data).sort().slice(-2)) for (const file of data[f]) { const m = /^(\d{6})_dbz\.png$/.exec(file) || /^(\d{6})\.png$/.exec(file); if (m) items.push([f, m[1]]); }
    items.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
    const last = items.slice(-n), out = [];
    if (!last.length) return out;
    for (const [f, h] of last) out.push(await dccFrame(f, h));
    return Date.now() - out[out.length - 1].t > 20 * 60e3 ? [] : out;
  }
  /* probabilidad de granizo (DCC) a menos de 2 km del punto, en la última pasada */
  async function dccHail(lat, lon, fr) {
    try {
      const last = fr[fr.length - 1], im = await dccImage(DCC + last.folder + '/' + last.h + '_granizo.png');
      const px = (lon - DB.w) / (DB.e - DB.w) * im.w, py = (DB.my0 - mercY(lat)) / (DB.my0 - DB.my1) * im.h; let best = 0;
      for (let y = Math.floor(py) - 2; y <= py + 2; y++) for (let x = Math.floor(px) - 2; x <= px + 2; x++) {
        if (x < 0 || y < 0 || x >= im.w || y >= im.h) continue; const o = (y * im.w + x) * 4;
        if (im.d[o + 3] >= 180) best = Math.max(best, near(im.d[o], im.d[o + 1], im.d[o + 2], HAIL));
      }
      return best;
    } catch (e) { return 0; }
  }
  /* rayos GLM que publica la DCC (últimos minutos): cercanos al punto */
  async function lightning(lat, lon) {
    try {
      const L0 = await get('https://www2.contingencias.mendoza.gov.ar/rayos/rayos.json?nocache=' + Date.now(), 'json'); let n3 = 0, n10 = 0, min = Infinity;
      for (const r of L0) { const la = parseFloat(r.lat), lo = parseFloat(r.lng !== undefined ? r.lng : r.lon); if (isNaN(la) || isNaN(lo)) continue; const d = km(lat, lon, la, lo); if (d <= 10) n10++; if (d <= 3) n3++; if (d < min) min = d; }
      return { n3, n10, min };
    } catch (e) { return null; }
  }
  const cache = {};
  async function get(url, type) {
    const a = new AbortController(), tm = setTimeout(() => a.abort(), 15000);
    try { const r = await fetch(url, { signal: a.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r[type](); } finally { clearTimeout(tm); }
  }
  async function frame(name) {
    if (cache[name]) return cache[name];
    const bmp = await createImageBitmap(await get('https://estaticos.smn.gob.ar/vmsr/radar/' + name, 'blob'));
    if (bmp.width !== 1341 || bmp.height !== 1336) throw new Error('formato');
    const cv = document.createElement('canvas'); cv.width = 1341; cv.height = 1336;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
    const f = { t: frameTime(name), grid: toGrid(healGaps(classifyRadar(cx.getImageData(0, 0, 1341, 1336).data, 1341, 1336), 1341, 1336)) };
    const keys = Object.keys(cache).sort(); if (keys.length >= 6) delete cache[keys[0]];
    return (cache[name] = f);
  }
  /* Devuelve [] o un aviso para el punto */
  root.smnCellEvents = async function (lat, lon, place) {
    const p = geoToPx(lat, lon), px = (p[0] - GEO.cx) / GEO.pxkm, py = (p[1] - GEO.cy) / GEO.pxkm, out = [], res = [];
    if (Math.hypot(px, py) > 235) return out;
    try { // radar SMN (Santa Rosa)
      const list = ((await get('https://ws1.smn.gob.ar/v1/images/radar/RMA19_240', 'json')).list || []).slice(0, 4).reverse();
      if (list.length && Date.now() - frameTime(list[list.length - 1]) <= 30 * 60e3) {
        const frames = []; for (const n of list) frames.push(await frame(n));
        const r = analyze(frames, px, py, Date.now()); if (r) res.push(Object.assign(r, { src: 'SMN' }));
      }
    } catch (e) { }
    let dfr = [];
    try { // radar de Contingencias (DCC)
      dfr = await dccFrames(4);
      if (dfr.length) { const r = analyze(dfr, px, py, Date.now()); if (r) res.push(Object.assign(r, { src: 'Contingencias' })); }
    } catch (e) { }
    const lg = await lightning(lat, lon);
    const rayos = lg && lg.n10 ? ' Rayos en los últimos minutos: ' + lg.n10 + ' a menos de 10 km' + (lg.n3 ? ' (' + lg.n3 + ' a menos de 3 km)' : '') + '.' : '';
    if (res.length) {
      const r = res.reduce((a, b) => (b.eta < a.eta ? b : a)), strong = res.some(x => x.dbz >= 45), when = r.eta <= 10 ? 'en los próximos minutos' : 'en ~' + r.eta + ' min';
      const srcs = res.map(x => x.src).join(' y '), conf = res.length > 1 ? 'Confirmado por los dos radares (' + srcs + ').' : 'Fuente: radar ' + srcs + '.';
      out.push({ type: 'stormApproach', level: strong || res.length > 1 ? 3 : 2, key: 'cell:smn', place, title: (strong ? 'Tormenta fuerte' : 'Tormenta') + ' acercándose ' + when,
        detail: 'A menos de 2 km de tu ubicación: hay una celda' + (strong ? ' intensa' : '') + ' que viene del ' + r.from + ' a unos ' + r.speed + ' km/h. Llegada estimada ' + when + '. ' + conf + rayos + ' Puede cambiar de rumbo, crecer o deshacerse.' });
    }
    if (dfr.length) {
      const hp = await dccHail(lat, lon, dfr);
      if (hp >= 65) out.push({ type: 'stormApproach', level: 3, key: 'cell:hail', place, title: 'Probabilidad de granizo sobre tu zona (' + hp + '%)', detail: 'El radar de Contingencias estima ' + hp + '% de probabilidad de granizo a menos de 2 km de tu ubicación en la última pasada.' + rayos });
    }
    return out;
  };
  const DIR = ['norte', 'noreste', 'este', 'sudeste', 'sur', 'sudoeste', 'oeste', 'noroeste'];
  /* eco fuerte más cercano al punto en la última imagen; null = radar no disponible */
  async function nearestEcho(lat, lon) {
    try {
      const p = geoToPx(lat, lon), px = (p[0] - GEO.cx) / GEO.pxkm, py = (p[1] - GEO.cy) / GEO.pxkm;
      if (Math.hypot(px, py) > 235) return null;
      let g = new Uint8Array(0), ok = false, best = { km: Infinity };
      try { const name = ((await get('https://ws1.smn.gob.ar/v1/images/radar/RMA19_240', 'json')).list || [])[0]; if (name && Date.now() - frameTime(name) <= 30 * 60e3) { g = (await frame(name)).grid; ok = true; } } catch (e) { }
      if (!ok) { const d = await dccFrames(1).catch(() => []); if (!d.length) return null; }
      for (let k = 0; k < g.length; k++) {
        if (!g[k]) continue;
        const dx = (k % N + 0.5 - N / 2) * CELL - px, dy = ((k / N | 0) + 0.5 - N / 2) * CELL - py, d = Math.max(0, Math.hypot(dx, dy) - 1);
        if (d < best.km) best = { km: d, dir: DIR[Math.round(((Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360) / 45) % 8] };
      }
      try { // el radar de Contingencias también cuenta
        const d = await dccFrames(1);
        if (d.length) for (let k = 0; k < d[0].grid.length; k++) {
          if (!d[0].grid[k]) continue;
          const dx = (k % N + 0.5 - N / 2) * CELL - px, dy = ((k / N | 0) + 0.5 - N / 2) * CELL - py, dd = Math.max(0, Math.hypot(dx, dy) - 1);
          if (dd < best.km) best = { km: dd, dir: DIR[Math.round(((Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360) / 45) % 8] };
        }
      } catch (e) { }
      return best;
    } catch (e) { return null; }
  }
  /* satélite GOES a ~10 km: IR con colores = topes muy fríos; visible muy brillante = nube espesa (solo de día) */
  async function satFraction(layer, z, lat, lon, test) {
    const n = 2 ** z, x = (lon + 180) / 360 * n, r = lat * Math.PI / 180, y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
    const url = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/' + layer + '/default/default/GoogleMapsCompatible_Level' + z + '/' + z + '/' + Math.floor(y) + '/' + Math.floor(x) + '.png?t=' + Math.floor(Date.now() / 600000);
    const bmp = await createImageBitmap(await get(url, 'blob')), cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
    const R = z === 6 ? 5 : 10, d = cx.getImageData(Math.floor((x % 1) * 256) - R, Math.floor((y % 1) * 256) - R, 2 * R, 2 * R).data;
    let hit = 0, tot = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { tot++; if (test(d[i], d[i + 1], d[i + 2])) hit++; }
    return tot > R * R ? hit / tot : null;
  }
  async function satText(lat, lon) {
    const out = [];
    try { const f = await satFraction('GOES-East_ABI_Band13_Clean_Infrared', 6, lat, lon, (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) > 80); if (f != null) out.push(f > 0.2 ? 'el infrarrojo ve topes nubosos fríos' : 'el infrarrojo no ve topes fríos'); } catch (e) { }
    try { const f = await satFraction('GOES-East_ABI_Band2_Red_Visible_1km', 7, lat, lon, r => r > 170); if (f != null && f > 0.3) out.push('el visible ve nubosidad espesa'); } catch (e) { } // de noche no aporta
    return out.length ? ' Satélite sobre tu zona: ' + out.join(' y ') + '.' : '';
  }
  /* El aeropuerto solo avisa fuerte si el radar ve la tormenta a 2 km o menos del punto */
  root.smnFuseAirport = async function (events, lat, lon) {
    const isStorm = e => /^obs:.*:(ts|vcts|ltg|cb)$/.test(e.key || '');
    if (!events.some(isStorm)) return events;
    const echo = await nearestEcho(lat, lon), lg = await lightning(lat, lon), sat = await satText(lat, lon) + (lg && lg.n10 ? ' La red de rayos registra ' + lg.n10 + ' a menos de 10 km.' : '');
    return events.map(e => {
      if (!isStorm(e)) return e;
      if ((echo && echo.km <= 2) || (lg && lg.n3 >= 2)) return Object.assign({}, e, { title: 'Tormenta sobre tu zona (' + (echo && echo.km <= 2 ? 'radar' : 'rayos') + ' y aeropuerto)', detail: (echo && echo.km <= 2 ? 'El radar ve lluvia fuerte a menos de 2 km tuyo. ' : 'Hay rayos a menos de 3 km tuyo. ') + e.detail + sat });
      const where = !echo ? 'Radar no disponible: sin ubicación exacta.' : echo.km === Infinity ? 'El radar no ve lluvia fuerte: sin ubicación exacta.' : 'El radar ve la lluvia fuerte más cercana a ' + Math.round(echo.km) + ' km al ' + echo.dir + ' tuyo.';
      return Object.assign({}, e, { type: 'stormWeak', level: 1, quiet: true, key: e.key.replace(/^obs:/, 'unc:'), title: 'Tormenta informada en el aeropuerto', detail: where + ' ' + e.detail + sat });
    });
  };
  root.__smnCells = { analyze, shift, toGrid, N, CELL };
})(typeof window !== 'undefined' ? window : globalThis);
