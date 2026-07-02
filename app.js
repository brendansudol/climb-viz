/* Climb Profile — Axonometric
 *
 * Minimal, dependency-free renderer with:
 * - Axonometric orthographic projection (yaw/pitch/roll).
 * - Centered fit of the entire projected world (platform + face + ribbon).
 * - PNG-safe colors (CSS variables are inlined on <svg> before export).
 * - All controls in CONFIG (no UI knobs).
 *
 * NOTE: Vertical exaggeration is applied ONCE (in the projector).
 *       If your earlier build looked "taller", increase CONFIG.axon.verticalExaggeration.
 */
(() => {
  // =========================
  // CONFIG — edit to customize
  // =========================
  const CONFIG = {
    canvas: {
      width: 1180,
      height: 720,
      // Margins reserve space for labels; graphic is centered *within* the inner area.
      // Top margin clears the title, subtitle, and the horizontal legend beneath them.
      margin: { top: 118, right: 64, bottom: 90, left: 60 }
    },

    // Axonometric camera (orthographic)
    axon: {
      yawDeg: 30,
      pitchDeg: 30,
      rollDeg: 0,
      xScale: 1.0,
      verticalExaggeration: 3
    },

    // Ribbon depth (thickness along Z). Default = 10% of distance; can override in km.
    roof: {
      depthFrac: 0.10,        // 10% of climb distance
      depthOverrideKm: null,  // e.g., 0.8 to force 0.8 km; null => use depthFrac
      anchor: 'back',         // 'front' | 'center' | 'back' (back = shifted behind ridge)
      zOffsetKm: 0,           // + pushes deeper into scene; − pulls forward
      showGradeLabels: true,  // print "7.4%" on each ribbon tile
      gradeLabelMinPx: 26,    // skip labels on tiles narrower than this (screen px)
      gradeLabelFontSize: 11
    },

    // Platform shelf below face
    platform: {
      heightM: 300,                 // gap between x-axis and profile base (meters)
      fill: 'var(--platform)',      // solid shelf color
      wallFill: 'var(--platform-wall)' // small vertical wall at x=0 (darker)
    },

    // Chart decoration
    grid: { distStepKm: 1, elevLines: 8 },
    road: { strokeWidth: 2.4, dash: '10 10' },
    face: { stroke: 'var(--face-stroke)', strokeWidth: 1.25 },
    legend: { show: true, title: 'Gradient' },
    titleFontSize: 26,
    labelFontSize: 13,

    // Roof tile colors by slope (%).
    // These stay as literal hexes on purpose: they're written straight into
    // fill attributes, so they survive SVG/PNG export without inlining, and
    // per-tile label contrast is computed from them (see hexLuminance).
    slopeColors: [
      { upTo: 4.0,  color: '#39A7FF' },
      { upTo: 6.0,  color: '#1261A0' },
      { upTo: 8.0,  color: '#121212' },
      { upTo: 10.0, color: '#D0282F' },
      { upTo: Infinity, color: '#7E0000' }
    ]
  };

  // Data actually rendered (set at bootstrap; used for export filenames too,
  // regardless of which source the data came from).
  let ACTIVE_DATA = null;

  // ==========
  // Data input
  // ==========
  // Source precedence:
  // 1) window.CLIMB_DATA (programmatic override)
  // 2) URL param ?data=... (JSON or base64 JSON) — per-visit override, so a
  //    shared link beats the page's baked-in default data
  // 3) <script type="application/json" id="climb-data">...</script>
  // 4) SAMPLE fallback
  const SAMPLE = {
    name: 'Grand Colombier',
    startElevation: 305, // meters at km 0 (optional; axis shows true altitude)
    segments: [
      { km: 1.0, grade: 5.8 }, { km: 1.0, grade: 7.4 }, { km: 1.0, grade: 9.1 },
      { km: 1.0, grade: 9.3 }, { km: 1.0, grade: 5.9 }, { km: 1.0, grade: 11.9 },
      { km: 1.0, grade: 10.4 }, { km: 1.0, grade: 5.0 }, { km: 1.0, grade: 4.1 },
      { km: 1.0, grade: 8.6 }, { km: 1.0, grade: 7.9 }, { km: 1.0, grade: 9.3 },
      { km: 1.0, grade: 5.1 }, { km: 1.0, grade: 3.8 }, { km: 1.0, grade: 4.4 },
      { km: 1.0, grade: 7.3 }, { km: 0.7, grade: 6.2 }
    ]
  };

  function loadData() {
    if (typeof window !== 'undefined' && window.CLIMB_DATA && Array.isArray(window.CLIMB_DATA.segments)) {
      return window.CLIMB_DATA;
    }
    const sp = new URLSearchParams(location.search);
    if (sp.has('data')) {
      // URLSearchParams.get() already percent-decodes — do NOT decode again,
      // or any '%' inside the JSON (e.g. a name like "Mur 20%") throws.
      const raw = sp.get('data');
      try { return JSON.parse(raw); }
      catch { try { return JSON.parse(atob(raw)); } catch {} }
    }
    const tag = document.getElementById('climb-data');
    if (tag && tag.textContent.trim()) {
      try { return JSON.parse(tag.textContent); } catch {}
    }
    return SAMPLE;
  }

  // =========
  // Utilities
  // =========
  const $ = sel => document.querySelector(sel);
  const toFixedN = (v, n) => Number.isFinite(v) ? Number(v.toFixed(n)) : v;

  function colorForGrade(g, buckets){
    return (buckets.find(s => g <= s.upTo) || buckets.at(-1)).color;
  }

  // Relative luminance of a hex color (0 = black, 1 = white).
  // Used to pick a readable text color on top of each roof tile.
  function hexLuminance(hex){
    const h = String(hex).replace('#', '');
    const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return 0;
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  function accumulate({ segments = [] }){
    // Build cumulative distance (km) and relative elevation (m), starting at 0.
    const pts = [{ d: 0, elev: 0 }];
    let d = 0, elev = 0, gain = 0;
    for (const { km, grade } of segments){
      const len = Math.max(0, +km || 0);
      const g = +grade || 0;
      d += len;
      const rise = len * g * 10; // 1 km @ 7% = 70 m
      elev += rise;
      if (rise > 0) gain += rise;
      pts.push({ d, elev });
    }
    return { points: pts, totalKm: d, totalGainM: Math.round(gain) };
  }

  function niceStep(range, maxTicks){
    // Choose a "pleasant" tick step for a numeric range: the smallest
    // candidate >= the rough step, so we never exceed maxTicks.
    const rough = range / Math.max(1, maxTicks);
    const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
    const cand = [1, 2, 2.5, 5, 10].map(m => m * pow10);
    return cand.find(v => v >= rough) ?? cand.at(-1);
  }

  // 3D → 2D orthographic projector (yaw→pitch→roll).
  // X and Y can be pre-scaled via xScale / yScale; the returned `depth`
  // (larger = closer to the viewer) is used to paint back-to-front.
  const DEG = d => d * Math.PI / 180;
  function axonProject(X, Y, Z, params){
    const Xs = X * (params.xScale ?? 1);
    const Ys = Y * (params.yScale ?? 1);
    const Zs = Z;

    // Rotate around Y (yaw)
    const cy = Math.cos(params.yaw), sy = Math.sin(params.yaw);
    let x1 =  cy*Xs + sy*Zs;
    let y1 =  Ys;
    let z1 = -sy*Xs + cy*Zs;

    // Rotate around X (pitch)
    const cp = Math.cos(params.pitch), sp = Math.sin(params.pitch);
    let x2 = x1;
    let y2 = cp*y1 - sp*z1;
    let z2 = sp*y1 + cp*z1;

    // Rotate around Z (roll) — does not affect depth
    const cr = Math.cos(params.roll), sr = Math.sin(params.roll);
    let xp = cr*x2 - sr*y2;
    let yp = sr*x2 + cr*y2;

    // Orthographic projection: drop z2 for position, keep it as depth
    return { x: xp, y: yp, depth: z2 };
  }

  // Fit the projected world into the canvas *and center it inside the inner area*.
  // W, H are world sizes in km (unscaled); zMin/zMax are world Z bounds.
  function fitAxonBoundingRangeCentered(W, H, zMin, zMax, width, height, margin, params){
    // Project the eight corners of the world box (at both z extremes).
    const corners = [
      [0,0,zMin],[W,0,zMin],[0,H,zMin],[W,H,zMin],
      [0,0,zMax],[W,0,zMax],[0,H,zMax],[W,H,zMax]
    ].map(([X,Y,Z]) => axonProject(X,Y,Z, params));

    // Projected bounding box in screen coordinates (pre-scale).
    let minX=+Infinity, minY=+Infinity, maxX=-Infinity, maxY=-Infinity;
    for (const p of corners){
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;
    const worldW = Math.max(1e-6, maxX - minX);
    const worldH = Math.max(1e-6, maxY - minY);
    const scale = Math.min(innerW / worldW, innerH / worldH);

    // Center of projected world box
    const xc = (minX + maxX) / 2;
    const yc = (minY + maxY) / 2;

    // Center of inner viewport
    const cx = margin.left + innerW / 2;
    const cy = margin.top  + innerH / 2;

    // Affine map: screen = (p * scale) + offset, with Y inverted for SVG
    const ox = cx - xc * scale;
    const oy = cy + yc * scale;

    return {
      project(X,Y,Z){
        const p = axonProject(X,Y,Z, params);
        return { x: ox + p.x * scale, y: oy - p.y * scale, depth: p.depth };
      },
      scale
    };
  }

  function unitVec(a, b){
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx,dy) || 1;
    return { x: dx/len, y: dy/len };
  }

  function avgGrade(segments){
    const dist = segments.reduce((s,r)=>s + (+r.km||0), 0) || 1;
    const rise = segments.reduce((s,r)=>s + ((+r.km||0)*(+r.grade||0)*10), 0);
    return (rise / (dist*1000)) * 100;
  }

  // Inline CSS custom properties on the <svg> so serialized SVGs (and PNGs) keep theme colors.
  function inlineThemeVars(svg){
    const root = getComputedStyle(document.documentElement);
    const FALLBACK = {
      '--chart-bg':'#ffffff',
      '--face-yellow':'#f7e84a',
      '--face-stroke':'#9aa1aa',
      '--grid':'rgba(0,0,0,.18)',
      '--road-stroke':'#2c2c2c',
      '--centerline':'#ffffff',
      '--axis':'#111827',
      '--axis-muted':'#6b7280',
      '--label':'#374151',
      '--platform':'#d1d5db',
      '--platform-wall':'#c0c6cf'
    };
    const parts = Object.keys(FALLBACK).map(v => {
      const val = (root.getPropertyValue(v) || '').trim() || FALLBACK[v];
      return `${v}: ${val}`;
    });
    const existed = (svg.getAttribute('style') || '').trim();
    svg.setAttribute('style', parts.join('; ') + (existed ? '; ' + existed : ''));
  }

  // Horizontal legend for the slope-color buckets, laid out as a single row
  // centered at `centerX` with its vertical mid at `midY` (screen px). Sits
  // just under the title/subtitle instead of in a reserved side margin.
  function buildLegend(CFG, centerX, midY){
    const g = el('g', {
      'font-family': 'system-ui, sans-serif',
      'font-size': 12,
      fill: 'var(--label)'
    });

    const SW = 14;        // swatch size (px)
    const SW_GAP = 6;     // swatch \u2192 label gap
    const ITEM_GAP = 18;  // gap between adjacent items
    const CHAR_W = 6.6;   // rough glyph advance at 12px (for centering)

    // Build item descriptors with estimated widths.
    const items = CFG.slopeColors.map((b, i) => {
      const prevUpTo = i === 0 ? null : CFG.slopeColors[i-1].upTo;
      let label;
      if (i === 0)                  label = `< ${b.upTo}%`;
      else if (b.upTo === Infinity) label = `> ${prevUpTo}%`;
      else                          label = `${prevUpTo}\u2013${b.upTo}%`;
      return { color: b.color, label, w: SW + SW_GAP + label.length * CHAR_W };
    });

    const title = CFG.legend.title || '';
    const titleW = title ? title.length * CHAR_W + 12 : 0;
    const totalW = titleW
      + items.reduce((s, it) => s + it.w, 0)
      + ITEM_GAP * (items.length - 1);

    let x = centerX - totalW / 2;

    if (title){
      const heading = el('text', { x, y: midY + 4, 'font-weight': 700, fill: 'var(--axis)' });
      heading.appendChild(document.createTextNode(title));
      g.appendChild(heading);
      x += titleW;
    }

    for (const it of items){
      g.appendChild(el('rect', {
        x, y: midY - SW / 2, width: SW, height: SW, rx: 3,
        fill: it.color, stroke: 'var(--road-stroke)', 'stroke-width': .6
      }));
      const t = el('text', { x: x + SW + SW_GAP, y: midY + 4 });
      t.appendChild(document.createTextNode(it.label));
      g.appendChild(t);
      x += it.w + ITEM_GAP;
    }
    return g;
  }

  // =======
  // Render
  // =======
  function render(data, CFG){
    const { width, height, margin } = CFG.canvas;
    const segments = data.segments || [];
    const { points, totalKm, totalGainM } = accumulate({ segments });
    const avg = avgGrade(segments);

    // Elevation span in meters (relative), then convert to km for world Y.
    const elevMin = Math.min(...points.map(p => p.elev));
    const elevMax = Math.max(...points.map(p => p.elev));
    const elevSpanM = Math.max(10, elevMax - elevMin);

    // Optional true altitude at km 0. Defaults to 0, which reproduces the
    // old relative axis exactly.
    const startElev = Number.isFinite(+data.startElevation) ? +data.startElevation : 0;
    const absMin = startElev + elevMin;
    const absMax = startElev + elevMax;

    // Platform height (km)
    const Ybuf = Math.max(0, CFG.platform.heightM || 0) / 1000;

    // World dimensions (km, unscaled)
    const W = Math.max(0.001, totalKm);
    const H = elevSpanM / 1000;

    // Ribbon thickness: override (km) or fraction of distance
    const Dbase = Math.max(0.01, (CFG.roof.depthOverrideKm ?? (W * CFG.roof.depthFrac)));

    // Roof Z placement (zNear..zFar)
    const zOffset = CFG.roof.zOffsetKm || 0;
    let zNear;
    switch (CFG.roof.anchor) {
      case 'front': zNear = 0 + zOffset;      break; // [0, D]
      case 'back':  zNear = -Dbase + zOffset; break; // [-D, 0]
      default:      zNear = -Dbase/2 + zOffset; // [-D/2, +D/2]
    }
    const zFar = zNear + Dbase;

    // Projector parameters — vertical exaggeration is applied once here.
    const params = {
      yaw:   DEG(CFG.axon.yawDeg),
      pitch: DEG(CFG.axon.pitchDeg),
      roll:  DEG(CFG.axon.rollDeg),
      xScale: CFG.axon.xScale,
      yScale: CFG.axon.verticalExaggeration
    };

    // Fit and center the projected world (include the Y buffer in world height).
    const proj = fitAxonBoundingRangeCentered(
      W, H + Ybuf,
      Math.min(zNear, zFar), Math.max(zNear, zFar),
      width, height, margin, params
    );
    const P = (X, Y, Z) => proj.project(X, Y, Z);

    // Elevation ticks: computed ONCE, shared by grid lines and axis labels
    // so they can never drift apart. Ticks snap to nice absolute altitudes.
    const stepM = niceStep(elevSpanM, CFG.grid.elevLines);
    const elevTicks = []; // { mAbs (absolute meters), yk (world Y, km) }
    for (let mAbs = Math.ceil(absMin / stepM) * stepM; mAbs <= absMax + 1e-6; mAbs += stepM){
      elevTicks.push({ mAbs, yk: Ybuf + (mAbs - absMin) / 1000 });
    }

    // Prepare SVG (viewBox only — CSS scales it responsively; exports set
    // explicit dimensions on a clone).
    const host = $('#profile-host');
    while (host.firstChild) host.removeChild(host.firstChild);
    // No manual xmlns attribute: createElementNS supplies the namespace and
    // XMLSerializer emits the declaration on export; setting it by hand
    // produces a duplicate that strict XML parsers reject.
    const svg = el('svg', {
      viewBox: `0 0 ${width} ${height}`,
      role: 'img'
    });
    inlineThemeVars(svg); // ensure CSS variables travel with exports

    // Accessible name/description for the generated graphic
    const svgTitle = el('title');
    svgTitle.textContent = data.name || 'Climb profile';
    const svgDesc = el('desc');
    svgDesc.textContent =
      `${toFixedN(totalKm,1)} km, ${totalGainM} m of climbing, ${toFixedN(avg,1)}% average gradient.`;
    svg.appendChild(svgTitle);
    svg.appendChild(svgDesc);

    // Opaque background so exports never render transparent (dark text on a
    // dark viewer background would otherwise be unreadable). Fixes SVG and
    // PNG output in one place.
    svg.appendChild(el('rect', { x: 0, y: 0, width, height, fill: 'var(--chart-bg)' }));

    // World points (km)
    const worldPts = points.map(p => ({ X: p.d, Y: (p.elev - elevMin)/1000 }));

    // ------------------------
    // PLATFORM (z = 0 plane)
    // ------------------------
    if (Ybuf > 0){
      const p00 = P(0, 0, 0), p10 = P(W, 0, 0), p01 = P(0, Ybuf, 0), p11 = P(W, Ybuf, 0);
      svg.appendChild(el('path', {
        d: `M ${p00.x} ${p00.y} L ${p01.x} ${p01.y} L ${p11.x} ${p11.y} L ${p10.x} ${p10.y} Z`,
        fill: CFG.platform.fill
      }));
      // Vertical wall at x=0 (extruded across ribbon zNear..zFar)
      const w0 = P(0, 0, zNear), w1 = P(0, 0, zFar), w2 = P(0, Ybuf, zFar), w3 = P(0, Ybuf, zNear);
      svg.appendChild(el('polygon', {
        points: `${w0.x},${w0.y} ${w1.x},${w1.y} ${w2.x},${w2.y} ${w3.x},${w3.y}`,
        fill: CFG.platform.wallFill
      }));
    }

    // ----------------------------------------
    // FRONT FACE (yellow wedge) in the z=0 plane
    // ----------------------------------------
    const baseL = P(0, Ybuf, 0), baseR = P(W, Ybuf, 0);
    const topPts2D = worldPts.map(pt => P(pt.X, Ybuf + pt.Y, 0)); // Y scaled by projector
    const facePathD = [
      `M ${baseL.x} ${baseL.y}`,
      ...topPts2D.map(q => `L ${q.x} ${q.y}`),
      `L ${baseR.x} ${baseR.y}`,
      `Z`
    ].join(' ');

    const defs = el('defs');
    const clipId = 'face-clip-' + Math.random().toString(36).slice(2);
    defs.appendChild(el('clipPath', { id: clipId }, [ el('path', { d: facePathD }) ]));
    svg.appendChild(defs);

    svg.appendChild(el('path', {
      d: facePathD, fill: 'var(--face-yellow)',
      stroke: CFG.face.stroke, 'stroke-width': CFG.face.strokeWidth
    }));

    // ----------------
    // GRID (clipped)
    // ----------------
    const grid = el('g', { 'clip-path': `url(#${clipId})` });
    const distStep = CFG.grid.distStepKm || 1;

    // Vertical grid lines (distance)
    for (let xk = 0; xk <= W + 1e-6; xk += distStep) {
      const p1 = P(xk, 0, 0), p2 = P(xk, H + Ybuf, 0);
      grid.appendChild(el('line', {
        x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
        stroke: 'var(--grid)', 'stroke-width': 1, 'stroke-dasharray': '4 8'
      }));
    }
    // Horizontal grid lines (elevation) — same ticks as the axis labels
    for (const t of elevTicks) {
      const p1 = P(0, t.yk, 0), p2 = P(W, t.yk, 0);
      grid.appendChild(el('line', {
        x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
        stroke: 'var(--grid)', 'stroke-width': 1, 'stroke-dasharray': '8 8'
      }));
    }
    svg.appendChild(grid);

    // --------------------------
    // ROOF / RIBBON (zNear..zFar)
    // --------------------------
    const slopeColors = CFG.slopeColors;
    const nearPts2D = worldPts.map(pt => P(pt.X, Ybuf + pt.Y, zNear));
    const farPts2D  = worldPts.map(pt => P(pt.X, Ybuf + pt.Y, zFar));

    // Build quads first, then paint back-to-front (ascending depth) so
    // profiles with descents/valleys can't produce wrong overlaps.
    const quads = [];
    for (let i = 0; i < worldPts.length - 1; i++){
      const a = nearPts2D[i], b = nearPts2D[i+1];
      const a2 = farPts2D[i],  b2 = farPts2D[i+1];
      quads.push({
        i,
        pts: `${a.x},${a.y} ${b.x},${b.y} ${b2.x},${b2.y} ${a2.x},${a2.y}`,
        depth: (a.depth + b.depth + a2.depth + b2.depth) / 4,
        cx: (a.x + b.x + a2.x + b2.x) / 4,
        cy: (a.y + b.y + a2.y + b2.y) / 4,
        widthPx: Math.hypot(b.x - a.x, b.y - a.y),
        grade: segments[i]?.grade ?? 0
      });
    }

    const roofGroup = el('g', {});
    for (const q of [...quads].sort((u, v) => u.depth - v.depth)){
      roofGroup.appendChild(el('polygon', {
        points: q.pts,
        fill: colorForGrade(q.grade, slopeColors),
        stroke: 'var(--road-stroke)', 'stroke-width': .9
      }));
    }
    // Center dashed line
    const mid = nearPts2D.map((f,i) => {
      const b = farPts2D[i];
      return `${(f.x + b.x)/2},${(f.y + b.y)/2}`;
    });
    roofGroup.appendChild(el('polyline', {
      points: mid.join(' '), fill: 'none',
      stroke: 'var(--centerline)', 'stroke-width': CFG.road.strokeWidth,
      'stroke-linecap': 'round', 'stroke-dasharray': CFG.road.dash
    }));
    svg.appendChild(roofGroup);

    // Per-tile grade labels (classic race-poster style), on top of the ribbon.
    if (CFG.roof.showGradeLabels){
      const labels = el('g', {
        'font-family': 'system-ui, sans-serif',
        'font-size': CFG.roof.gradeLabelFontSize,
        'font-weight': 600,
        'text-anchor': 'middle'
      });
      for (const q of quads){
        if (q.widthPx < CFG.roof.gradeLabelMinPx) continue; // too cramped to read
        const tileColor = colorForGrade(q.grade, slopeColors);
        const t = el('text', {
          x: q.cx, y: q.cy,
          'dominant-baseline': 'central',
          fill: hexLuminance(tileColor) > 0.55 ? '#111827' : '#ffffff'
        });
        t.appendChild(document.createTextNode(`${toFixedN(q.grade, 1)}%`));
        labels.appendChild(t);
      }
      svg.appendChild(labels);
    }

    // -----------
    // AXES (z=0)
    // -----------
    const axis = el('g', { 'font-size': CFG.labelFontSize, 'font-family': 'system-ui, sans-serif', fill: 'var(--label)' });

    // Distance axis (bottom edge of the shelf)
    const axisL = P(0, 0, 0), axisR = P(W, 0, 0);
    axis.appendChild(el('line', { x1: axisL.x, y1: axisL.y, x2: axisR.x, y2: axisR.y, stroke: 'var(--axis)' }));
    const tVec = unitVec(axisL, axisR);
    const nVec = { x: -tVec.y, y: tVec.x };
    for (let xk = 0; xk <= W + 1e-6; xk += distStep){
      const p = P(xk, 0, 0);
      axis.appendChild(el('line', { x1: p.x, y1: p.y, x2: p.x + nVec.x*8, y2: p.y + nVec.y*8, stroke: 'var(--axis)' }));
      axis.appendChild(el('text', { x: p.x + nVec.x*18, y: p.y + nVec.y*18, 'text-anchor': 'middle' }))
        .appendChild(document.createTextNode(String(xk % 1 === 0 ? xk : toFixedN(xk,1))));
    }
    axis.appendChild(el('text', {
      x: (axisL.x+axisR.x)/2 + nVec.x*32,
      y: (axisL.y+axisR.y)/2 + nVec.y*32,
      fill: 'var(--axis-muted)', 'text-anchor': 'middle'
    })).appendChild(document.createTextNode('Distance (km)'));

    // Elevation axis at X = W — reuses the same tick list as the grid.
    const yA = P(W, 0, 0), yB = P(W, H + Ybuf, 0);
    axis.appendChild(el('line', { x1: yA.x, y1: yA.y, x2: yB.x, y2: yB.y, stroke: 'var(--axis)' }));
    const yT = unitVec(yA, yB), yN = { x: -yT.y, y: yT.x };
    for (const t of elevTicks) {
      const p = P(W, t.yk, 0);
      axis.appendChild(el('line', { x1: p.x, y1: p.y, x2: p.x + yN.x*6, y2: p.y + yN.y*6, stroke: 'var(--axis)' }));
      axis.appendChild(el('text', { x: p.x + yN.x*14, y: p.y + yN.y*14 }))
        .appendChild(document.createTextNode(`${Math.round(t.mAbs)} m`));
    }
    svg.appendChild(axis);

    // -------
    // Legend
    // -------
    if (CFG.legend?.show) svg.appendChild(buildLegend(CFG, width / 2, 90));

    // -------
    // Title
    // -------
    const centerX = width / 2;
    const titleG = el('g', { 'font-family': 'system-ui, sans-serif', 'text-anchor': 'middle' });
    titleG.appendChild(el('text', {
      x: centerX, y: 34, 'font-size': CFG.titleFontSize, 'font-weight': 800, fill: 'var(--axis)'
    })).appendChild(document.createTextNode(data.name || 'Climb'));

    let subtitle = `${toFixedN(totalKm,1)} km • ${totalGainM} m gain • ${toFixedN(avg,1)}% avg`;
    if (Number.isFinite(+data.startElevation)) {
      subtitle += ` • summit ${Math.round(absMax)} m`;
    }
    titleG.appendChild(el('text', { x: centerX, y: 60, fill: 'var(--axis-muted)' }))
      .appendChild(document.createTextNode(subtitle));
    svg.appendChild(titleG);

    host.appendChild(svg);

    // Enable downloads once we have an SVG
    $('#download-svg').disabled = false;
    $('#download-png').disabled = false;
  }

  // =============
  // Download utils
  // =============
  function exportName(){
    return safeFileName(ACTIVE_DATA?.name || 'climb');
  }

  // Serialize the on-page SVG with explicit pixel dimensions (the live SVG is
  // viewBox-only so it can be responsive; exports need concrete sizes).
  function serializeForExport(svg){
    inlineThemeVars(svg); // ensure variables are present at serialization time
    const vb = svg.viewBox.baseVal;
    const w = vb?.width  || svg.clientWidth  || 1180;
    const h = vb?.height || svg.clientHeight || 720;
    const clone = svg.cloneNode(true);
    clone.setAttribute('width', w);
    clone.setAttribute('height', h);
    return { markup: new XMLSerializer().serializeToString(clone), w, h };
  }

  function downloadSVG(){
    const svg = document.querySelector('#profile-host svg');
    if (!svg) return;
    const { markup } = serializeForExport(svg);
    const blob = new Blob([markup], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportName() + '.svg';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function downloadPNG(scale = 2){
    const svg = document.querySelector('#profile-host svg');
    if (!svg) return;
    const { markup, w, h } = serializeForExport(svg);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
    const img = new Image();
    // Note: no crossOrigin needed since we use a data URL.
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext('2d');
      // The SVG already carries an opaque background rect; this fill is a
      // belt-and-braces guarantee against transparent PNGs.
      const bg = (getComputedStyle(document.documentElement)
        .getPropertyValue('--chart-bg') || '').trim() || '#ffffff';
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // (No quality argument: it's ignored for image/png.)
      canvas.toBlob(blob => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = exportName() + '.png';
        a.click();
        URL.revokeObjectURL(a.href);
      }, 'image/png');
    };
    img.src = url;
  }

  function safeFileName(s){
    return (s || 'climb').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'') || 'climb';
  }

  // ==================
  // Live control panel
  // ==================
  // Declarative list of knobs. `path` is a dot-path into CONFIG; the control's
  // value is written straight back onto CONFIG, then the chart re-renders.
  const CONTROLS = [
    { path: 'axon.verticalExaggeration', label: 'Vertical exaggeration', type: 'range', min: 1,    max: 6,   step: 0.25 },
    { path: 'axon.yawDeg',               label: 'Yaw',                    type: 'range', min: 0,    max: 60,  step: 1, unit: '°' },
    { path: 'axon.pitchDeg',             label: 'Pitch',                  type: 'range', min: 0,    max: 60,  step: 1, unit: '°' },
    { path: 'axon.rollDeg',              label: 'Roll',                   type: 'range', min: -30,  max: 30,  step: 1, unit: '°' },
    { path: 'axon.xScale',               label: 'Horizontal scale',       type: 'range', min: 0.5,  max: 2,   step: 0.05 },
    { path: 'roof.depthFrac',            label: 'Ribbon depth',           type: 'range', min: 0.02, max: 0.30, step: 0.01 },
    { path: 'platform.heightM',          label: 'Platform height',        type: 'range', min: 0,    max: 600, step: 20, unit: ' m' },
    { path: 'grid.distStepKm',           label: 'Distance grid step',     type: 'range', min: 1,    max: 5,   step: 1, unit: ' km' },
    { path: 'roof.anchor',               label: 'Ribbon anchor',          type: 'select', options: ['front', 'center', 'back'] },
    { path: 'roof.showGradeLabels',      label: 'Grade labels',           type: 'checkbox' },
    { path: 'legend.show',               label: 'Legend',                 type: 'checkbox' }
  ];

  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  function setPath(obj, path, val){
    const keys = path.split('.');
    const last = keys.pop();
    keys.reduce((o, k) => o[k], obj)[last] = val;
  }

  function buildControls(CFG, onChange){
    const host = document.getElementById('controls');
    if (!host) return;

    // Snapshot the initial (default) value of every knob for the Reset button.
    const defaults = CONTROLS.map(c => getPath(CFG, c.path));

    host.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'controls-head';
    const h2 = document.createElement('h2');
    h2.textContent = 'Controls';
    const reset = document.createElement('button');
    reset.id = 'reset-controls';
    reset.textContent = 'Reset';
    head.append(h2, reset);
    host.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'ctrl-grid';
    host.appendChild(grid);

    // Keep references so Reset can push default values back into the inputs.
    const rows = CONTROLS.map(c => {
      const field = document.createElement('label');
      field.className = 'ctrl' + (c.type === 'checkbox' ? ' checkbox' : '');
      const cur = getPath(CFG, c.path);

      let input, valOut;
      if (c.type === 'checkbox'){
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!cur;
        field.append(input, document.createTextNode(c.label));
      } else if (c.type === 'select'){
        const cap = document.createElement('span');
        cap.className = 'ctrl-label';
        cap.textContent = c.label;
        input = document.createElement('select');
        for (const opt of c.options){
          const o = document.createElement('option');
          o.value = opt; o.textContent = opt;
          if (opt === cur) o.selected = true;
          input.appendChild(o);
        }
        field.append(cap, input);
      } else { // range
        const cap = document.createElement('span');
        cap.className = 'ctrl-label';
        const name = document.createElement('span');
        name.textContent = c.label;
        valOut = document.createElement('span');
        valOut.className = 'val';
        cap.append(name, valOut);
        input = document.createElement('input');
        input.type = 'range';
        input.min = c.min; input.max = c.max; input.step = c.step;
        input.value = cur;
        field.append(cap, input);
      }

      const fmt = v => c.type === 'range' ? `${(+v).toFixed(c.step < 1 ? 2 : 0)}${c.unit || ''}` : '';
      const readValue = () =>
        c.type === 'checkbox' ? input.checked :
        c.type === 'select'   ? input.value :
        Number(input.value);

      const apply = () => {
        if (valOut) valOut.textContent = fmt(input.value);
        setPath(CFG, c.path, readValue());
        onChange();
      };
      input.addEventListener('input', apply);
      if (valOut) valOut.textContent = fmt(cur);

      grid.appendChild(field);
      return { c, input, valOut, fmt };
    });

    reset.addEventListener('click', () => {
      rows.forEach((r, i) => {
        const d = defaults[i];
        setPath(CFG, r.c.path, d);
        if (r.c.type === 'checkbox') r.input.checked = !!d;
        else r.input.value = d;
        if (r.valOut) r.valOut.textContent = r.fmt(d);
      });
      onChange();
    });
  }

  // ==========
  // Bootstrap
  // ==========
  document.addEventListener('DOMContentLoaded', () => {
    ACTIVE_DATA = loadData();
    const rerender = () => render(ACTIVE_DATA, CONFIG);
    buildControls(CONFIG, rerender);
    rerender();
    $('#download-svg').addEventListener('click', downloadSVG);
    $('#download-png').addEventListener('click', () => downloadPNG(2));
  });

  // -----
  // SVG el
  // -----
  function el(name, attrs={}, children=[]){
    const n = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k,v] of Object.entries(attrs)) n.setAttribute(k, v);
    for (const c of children) n.appendChild(c);
    return n;
  }
})();
