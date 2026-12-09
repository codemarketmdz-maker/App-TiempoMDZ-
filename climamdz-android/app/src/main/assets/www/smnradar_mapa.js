/* Radar del SMN (Santa Rosa, RMA19_240) como capa del mapa. Calibración tomada de smnradar.js. */
(function (root) {
  'use strict';
  const API = 'https://ws1.smn.gob.ar/v1/images/radar/', IMG = 'https://estaticos.smn.gob.ar/vmsr/radar/';
  const OVF = {};
  const km = (a, b, c, d) => { const R = Math.PI / 180, p = (c - a) * R, q = (d - b) * R, h = Math.sin(p / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin(q / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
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
  const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2));
  /* Rectángulo (en lat/lon) que cubre el círculo de 240 km y tamaño del lienzo en proyección Mercator (la del mapa) */
  function overlayGeometry(W) {
    const g = GEO, la0 = g.lat0 * D2R, lo0 = g.lon0 * D2R, del = g.rangeKm / ER;
    let s = 90, n = -90, wst = 1e9, e = -1e9;
    for (let a = 0; a < 360; a += 2) {
      const th = a * D2R, la = Math.asin(Math.sin(la0) * Math.cos(del) + Math.cos(la0) * Math.sin(del) * Math.cos(th));
      const lo = lo0 + Math.atan2(Math.sin(th) * Math.sin(del) * Math.cos(la0), Math.cos(del) - Math.sin(la0) * Math.sin(la));
      s = Math.min(s, la / D2R); n = Math.max(n, la / D2R); wst = Math.min(wst, lo / D2R); e = Math.max(e, lo / D2R);
    }
    const Xmin = wst * D2R, Xmax = e * D2R, Ymin = merc(s), Ymax = merc(n);
    return { south: s, north: n, west: wst, east: e, Xmin, Xmax, Ymin, Ymax, W, H: Math.round(W * (Ymax - Ymin) / (Xmax - Xmin)) };
  }
  function alphaFor(dbz) { return dbz < PAL_MIN ? 0 : dbz < 25 ? 115 : dbz < 35 ? 180 : 225; }
  /* mapa de clases (proyección del radar) -> imagen RGBA en Mercator lista para L.imageOverlay */
  function reprojectRadar(cls, w, h, W) {
    const G = overlayGeometry(W), g = GEO, la0 = g.lat0 * D2R, lo0 = g.lon0 * D2R, sinL0 = Math.sin(la0), cosL0 = Math.cos(la0), maxC = g.rangeKm / ER, sc = g.pxkm * ER;
    const out = new Uint8ClampedArray(G.W * G.H * 4), cosD = new Float64Array(G.W), sinD = new Float64Array(G.W);
    for (let i = 0; i < G.W; i++) { const dl = G.Xmin + (i + .5) / G.W * (G.Xmax - G.Xmin) - lo0; cosD[i] = Math.cos(dl); sinD[i] = Math.sin(dl); }
    for (let j = 0; j < G.H; j++) {
      const ym = G.Ymax - (j + .5) / G.H * (G.Ymax - G.Ymin), lat = 2 * Math.atan(Math.exp(ym)) - Math.PI / 2, sinP = Math.sin(lat), cosP = Math.cos(lat);
      for (let i = 0; i < G.W; i++) {
        const cd = cosD[i], cosc = sinL0 * sinP + cosL0 * cosP * cd, c = Math.acos(cosc > 1 ? 1 : cosc < -1 ? -1 : cosc);
        if (c > maxC) continue;
        const k = c < 1e-6 ? 1 : c / Math.sin(c), x = k * cosP * sinD[i], y = k * (cosL0 * sinP - sinL0 * cosP * cd);
        const sx = Math.round(g.cx + sc * x), sy = Math.round(g.cy - sc * y);
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        const v = cls[sy * w + sx]; if (!v) continue;
        const p = v > PAL.length ? WHITE : PAL[v - 1], o = (j * G.W + i) * 4;
        out[o] = p[0]; out[o + 1] = p[1]; out[o + 2] = p[2]; out[o + 3] = alphaFor(p[3]);
      }
    }
    return { rgba: out, geo: G };
  }
  /* lat/lon -> píxel de la imagen del SMN (para comprobar la calibración) */
  function geoToPx(lat, lon) {
    const g = GEO, la = lat * D2R, lo = lon * D2R, la0 = g.lat0 * D2R, lo0 = g.lon0 * D2R;
    const c = Math.acos(Math.min(1, Math.sin(la0) * Math.sin(la) + Math.cos(la0) * Math.cos(la) * Math.cos(lo - lo0))), k = c < 1e-9 ? 1 : c / Math.sin(c);
    const x = ER * k * Math.cos(la) * Math.sin(lo - lo0), y = ER * k * (Math.cos(la0) * Math.sin(la) - Math.sin(la0) * Math.cos(la) * Math.cos(lo - lo0));
    return [g.cx + g.pxkm * x, g.cy - g.pxkm * y];
  }
  function kmFromRadar(lat, lon) { return km(GEO.lat0, GEO.lon0, lat, lon); }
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

  async function fetchT(url, ms) { const a = new AbortController(), t = setTimeout(() => a.abort(), ms); try { return await fetch(url, { signal: a.signal }); } finally { clearTimeout(t); } }
  async function buildOvFrame(name) {
    if (OVF[name]) return OVF[name];
    const r = await fetchT(IMG + name, 25000);
    if (!r.ok) throw new Error('http' + r.status);
    const bmp = await createImageBitmap(await r.blob());
    if (bmp.width !== 1341 || bmp.height !== 1336) { if (bmp.close) bmp.close(); throw new Error('size'); } // si el SMN cambia el formato, la calibración ya no vale
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const id = cx.getImageData(0, 0, cv.width, cv.height);
    const o = reprojectRadar(healGaps(classifyRadar(id.data, id.width, id.height), id.width, id.height), id.width, id.height, 1000);
    const oc = document.createElement('canvas'); oc.width = o.geo.W; oc.height = o.geo.H;
    oc.getContext('2d').putImageData(new ImageData(o.rgba, o.geo.W, o.geo.H), 0, 0);
    const keys = Object.keys(OVF); if (keys.length >= 12) delete OVF[keys[0]];
    return (OVF[name] = { url: oc.toDataURL('image/png'), geo: o.geo });
  }

  const O = { on: false, layer: null, names: [], idx: 0, timer: 0, auto: 0, play: false, token: 0, op: 0.85 };
  const box = document.createElement('div'); box.id = 'srOv';
  box.innerHTML = '<b id="srT"></b><div class="r"><button id="srP">◀</button><button id="srPlay">▶</button><button id="srN">▶|</button><span style="flex:1;font-size:10px">Fuente: SMN</span><button id="srX">✕</button></div>';
  document.getElementById('mapWrap').appendChild(box);
  const el = id => document.getElementById(id);
  function label(extra) {
    const n = O.names[O.idx], t = n ? frameTime(n) : null;
    let s = '📡 Radar SMN · Santa Rosa';
    if (t != null) { const m = Math.round((Date.now() - t) / 60e3); s += ' · ' + new Date(t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) + ' (hace ' + m + ' min' + (m > 45 ? ', imagen vieja' : '') + ')'; }
    el('srT').textContent = s + (extra ? ' · ' + extra : '');
  }
  function show(i) {
    const f = OVF[O.names[i]]; if (!f) return false;
    O.idx = i; const G = f.geo, b = [[G.south, G.west], [G.north, G.east]];
    if (!O.layer) O.layer = L.imageOverlay(f.url, b, { opacity: O.op, interactive: false }).addTo(map); else O.layer.setUrl(f.url);
    label(); return true;
  }
  function stop() { O.play = false; clearTimeout(O.timer); el('srPlay').textContent = '▶'; }
  function move(d) { for (let i = O.idx + d; i >= 0 && i < O.names.length; i += d) if (show(i)) return true; return false; }
  function tick() { if (!O.play) return; if (!move(1)) { for (let i = 0; i < O.names.length; i++) if (show(i)) break; } O.timer = setTimeout(tick, 800); }
  async function load() {
    const tk = ++O.token; stop(); label('cargando…');
    try {
      const r = await fetchT(API + 'RMA19_240', 15000);
      if (!r.ok) throw new Error('lista HTTP ' + r.status);
      const list = (await r.json()).list || [];
      if (tk !== O.token) return;
      if (!list.length) { label('sin imágenes ahora'); return; }
      O.names = list.slice(0, 6).reverse(); O.idx = O.names.length - 1;
      await buildOvFrame(O.names[O.idx]); if (tk !== O.token) return; show(O.idx);
      for (let i = O.names.length - 2; i >= 0; i--) { try { await buildOvFrame(O.names[i]); } catch (e) { } if (tk !== O.token) return; }
    } catch (e) { if (tk === O.token) label('no se pudo cargar (' + (e && e.message) + ')'); }
  }
  function set(v) {
    if (v === O.on) return; O.on = v; box.classList.toggle('show', v); clearInterval(O.auto);
    if (v) {
      const c = map.getCenter(); if (km(GEO.lat0, GEO.lon0, c.lat, c.lng) > 230 || map.getZoom() > 9) map.setView([GEO.lat0, GEO.lon0], 7);
      load(); O.auto = setInterval(() => { if (!document.hidden && !O.play) load(); }, 5 * 60e3);
    } else { O.token++; stop(); if (O.layer) { map.removeLayer(O.layer); O.layer = null; } O.names = []; }
  }
  el('srX').onclick = () => set(false);
  el('srP').onclick = () => { stop(); move(-1); };
  el('srN').onclick = () => { stop(); move(1); };
  el('srPlay').onclick = () => { if (O.play) stop(); else { O.play = true; el('srPlay').textContent = '⏸'; tick(); } };
  root.SMNMAP = { set, isOn: () => O.on };
})(window);
