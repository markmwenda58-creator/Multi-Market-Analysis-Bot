/* ============================================================
   NEON RUSH GP — top-down PC racing game. No dependencies.
   Keyboard: W/Up gas, S/Down brake, A/D steer, Space handbrake,
             P pause, R restart, M mute.
   ============================================================ */
(() => {
  'use strict';
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const mini = document.getElementById('minimap');
  const mctx = mini.getContext('2d');

  const $ = id => document.getElementById(id);
  const hud = $('hud'), menuEl = $('menu'), pauseEl = $('pause'), resEl = $('results');

  /* ---------------- input ---------------- */
  const keys = {};
  addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    keys[e.key.toLowerCase()] = true;
    if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') togglePause();
    if (e.key === 'r' || e.key === 'R') { if (state === 'racing' || state === 'paused' || state === 'finished') startRace(); };
    if (e.key === 'm' || e.key === 'M') toggleMute();
  });
  addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
  const pressed = (...ks) => ks.some(k => keys[k]);

  /* ---------------- audio (tiny synth) ---------------- */
  let AC = null, engineOsc = null, engineGain = null, muted = false;
  function audio() {
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth';
      engineGain = AC.createGain(); engineGain.gain.value = 0;
      const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
      engineOsc.connect(f); f.connect(engineGain); engineGain.connect(AC.destination);
      engineOsc.start();
    }
    if (AC.state === 'suspended') AC.resume();
    return AC;
  }
  function beep(freq, dur = 0.15, type = 'square', vol = 0.18) {
    if (muted) return;
    try {
      const ac = audio(), o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
    } catch { }
  }
  function engineUpdate(ratio, off) {
    if (!AC || muted) { if (engineGain) engineGain.gain.value = 0; return; }
    const t = AC.currentTime;
    engineGain.gain.setTargetAtTime(off ? 0 : 0.05 + ratio * 0.06, t, 0.05);
    engineOsc.frequency.setTargetAtTime(55 + ratio * 165, t, 0.05);
  }
  function toggleMute() {
    muted = !muted;
    toast(muted ? '🔇 MUTED' : '🔊 SOUND ON');
    if (muted && engineGain) engineGain.gain.value = 0;
  }

  /* ---------------- tracks ---------------- */
  const TRACKS = [
    {
      name: 'Sunset Circuit', roadW: 230, ctrl: [
        [-1050, -620], [-450, -700], [150, -680], [750, -600], [1050, -380], [1150, 50], [950, 420], [500, 620], [0, 540], [-450, 680], [-950, 560], [-1200, 150], [-1250, -300]
      ]
    },
    {
      name: 'Neon Bay Loop', roadW: 210, ctrl: [
        [-900, -550], [-200, -650], [500, -600], [1000, -450], [1150, -50], [800, 150], [950, 500], [450, 650], [-50, 450], [-350, 620], [-900, 550], [-1200, 150], [-1150, -300], [-700, -250], [-750, -480]
      ]
    },
  ];
  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return {
      x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
    };
  }
  function buildTrack(def) {
    const c = def.ctrl.map(([x, y]) => ({ x, y }));
    const pts = [], N = c.length, PER = 34;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < PER; j++) {
        pts.push(catmull(c[(i - 1 + N) % N], c[i], c[(i + 1) % N], c[(i + 2) % N], j / PER));
      }
    }
    const n = pts.length, dirs = [], normals = [];
    for (let i = 0; i < n; i++) {
      const a = pts[(i + 1) % n], b = pts[(i - 1 + n) % n];
      const dx = a.x - b.x, dy = a.y - b.y, L = Math.hypot(dx, dy) || 1;
      dirs.push({ x: dx / L, y: dy / L }); normals.push({ x: -dy / L, y: dx / L });
    }
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    pts.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    return { def, pts, dirs, normals, n, halfW: def.roadW / 2, bounds: { minX, maxX, minY, maxY } };
  }
  function nearestIdx(tr, x, y) {
    let best = 0, bd = 1e18;
    for (let i = 0; i < tr.n; i++) {
      const dx = tr.pts[i].x - x, dy = tr.pts[i].y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return { idx: best, dist: Math.sqrt(bd) };
  }

  /* ---------------- state ---------------- */
  let state = 'menu', track = buildTrack(TRACKS[0]), lapsTotal = 3, aiCount = 5;
  let cars = [], particles = [], skids = [], cam = { x: 0, y: 0 }, trees = [], decals = [];
  let raceTime = 0, countdownT = 0, countdownShown = '', finishT = 0, playerFinished = false;
  const PLAYER_COLORS = ['#29f3ff', '#ff2e88', '#ffc233', '#3dff8e', '#b98cff', '#ff7a3d', '#7dffce', '#ff5c5c'];
  const AI_NAMES = ['Vex', 'Nova', 'Blitz', 'Kilo', 'Rogue', 'Sable', 'Jinx', 'Onyx'];

  function toast(msg, ms = 1600) {
    const t = $('toast'); t.textContent = msg; t.style.opacity = 1;
    clearTimeout(t._h); t._h = setTimeout(() => t.style.opacity = 0, ms);
  }

  /* ---------------- cars ---------------- */
  function makeCar(isPlayer, lane, name, color, maxSpd, skill) {
    const p = track.pts[0];
    return {
      isPlayer, name, color, x: p.x, y: p.y, angle: 0, speed: 0, maxSpd, accel: isPlayer ? 440 : 400 + Math.random() * 40,
      skill: skill ?? 1, lane: lane ?? 0, lap: 1, prog: 0, prevIdx: 0, totalProg: 0, wrongWay: 0,
      lapStart: 0, curLap: 0, lastLap: null, bestLap: null, finished: false, finishTime: 0,
      offroad: false, drift: 0, spin: 0, stuck: 0, honk: Math.random() * 10
    };
  }
  function gridPlace(car, i, total) {
    // grid slots behind the start line
    const back = 90 + Math.floor(i / 2) * 85;
    const side = (i % 2 === 0 ? -1 : 1) * 52;
    let idx = ((0 - back) % track.n + track.n) % track.n;
    const p = track.pts[idx], nrm = track.normals[idx], d = track.dirs[idx];
    car.x = p.x + nrm.x * side; car.y = p.y + nrm.y * side;
    car.angle = Math.atan2(d.y, d.x);
    car.prevIdx = idx; car.totalProg = -back; // negative = metres behind the start line
  }

  /* ---------------- race setup ---------------- */
  function startRace() {
    audio();
    const laps = parseInt($('opt-laps').value, 10) || 3;
    const ai = parseInt($('opt-ai').value, 10) || 5;
    track = buildTrack(TRACKS[parseInt($('opt-track').value, 10) || 0]);
    lapsTotal = laps; aiCount = ai;
    cars = []; particles = []; skids = [];
    const me = makeCar(true, 0, 'YOU', PLAYER_COLORS[0], 545, 1);
    cars.push(me);
    for (let i = 0; i < ai; i++) {
      const skill = 0.82 + Math.random() * 0.16;
      const c = makeCar(false, (Math.random() * 2 - 1) * 55, AI_NAMES[i % AI_NAMES.length],
        PLAYER_COLORS[(i + 1) % PLAYER_COLORS.length], 478 + Math.random() * 42, skill);
      cars.push(c);
    }
    cars.forEach((c, i) => gridPlace(c, i, cars.length));
    // scenery
    trees = []; decals = [];
    let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < 260; i++) {
      const x = track.bounds.minX - 200 + rnd() * (track.bounds.maxX - track.bounds.minX + 400);
      const y = track.bounds.minY - 200 + rnd() * (track.bounds.maxY - track.bounds.minY + 400);
      const { dist } = nearestIdx(track, x, y);
      if (dist > track.halfW + 70) trees.push({ x, y, s: 14 + rnd() * 26, h: rnd() });
    }
    for (let i = 0; i < 40; i++) {
      const idx = Math.floor(rnd() * track.n);
      const side = rnd() > 0.5 ? 1 : -1, off = track.halfW + 50 + rnd() * 160;
      decals.push({
        x: track.pts[idx].x + track.normals[idx].x * off * side,
        y: track.pts[idx].y + track.normals[idx].y * off * side, r: rnd() * Math.PI, c: rnd() > 0.5 ? '#ff2e88' : '#29f3ff'
      });
    }
    cam.x = me.x; cam.y = me.y;
    raceTime = 0; playerFinished = false; finishT = 0;
    cars.forEach(c => { c.lapStart = 0; c.curLap = 0; c.lastLap = null; c.bestLap = null; c.finished = false; c.lap = 1; /* totalProg already set negative by gridPlace */ });
    menuEl.classList.add('hidden'); resEl.classList.add('hidden'); pauseEl.classList.add('hidden');
    hud.classList.remove('hidden');
    state = 'countdown'; countdownT = 3.6; countdownShown = '';
  }
  function togglePause() {
    if (state === 'racing') { state = 'paused'; pauseEl.classList.remove('hidden'); engineUpdate(0, true); }
    else if (state === 'paused') { state = 'racing'; pauseEl.classList.add('hidden'); }
  }

  /* ---------------- physics ---------------- */
  function wrapDelta(d) { if (d > track.n / 2) d -= track.n; if (d < -track.n / 2) d += track.n; return d; }

  function updatePlayer(c, dt) {
    const up = pressed('w', 'arrowup'), down = pressed('s', 'arrowdown');
    const left = pressed('a', 'arrowleft'), right = pressed('d', 'arrowright');
    const hb = pressed(' ');
    const grip = c.offroad ? 0.55 : 1;
    if (up) c.speed += c.accel * dt * (c.offroad ? 0.55 : 1);
    else if (down) {
      c.speed -= (c.speed > 20 ? 620 : 300) * dt;
      if (c.speed < 0 && !up) c.speed = Math.max(c.speed, -160);
    }
    // drag + rolling resistance
    c.speed -= c.speed * (c.offroad ? 1.35 : 0.35) * dt;
    if (!up && !down) c.speed -= Math.sign(c.speed) * Math.min(Math.abs(c.speed), 60 * dt);
    const maxF = c.offroad ? c.maxSpd * 0.42 : c.maxSpd;
    c.speed = Math.min(Math.max(c.speed, -170), maxF);
    const sf = Math.min(Math.abs(c.speed) / 160, 1);
    const turn = (hb ? 3.4 : 2.5) * grip;
    if (left) c.angle -= turn * sf * dt * (c.speed < 0 ? -1 : 1);
    if (right) c.angle += turn * sf * dt * (c.speed < 0 ? -1 : 1);
    c.drift = (hb && Math.abs(c.speed) > 200 && (left || right)) ? 1 : 0;
    if (hb) c.speed -= c.speed * 1.2 * dt;
    c.x += Math.cos(c.angle) * c.speed * dt;
    c.y += Math.sin(c.angle) * c.speed * dt;
  }

  function updateAI(c, dt, t) {
    const look = 26 + Math.abs(c.speed) * 0.045;
    const { idx } = nearestIdx(track, c.x, c.y);
    const ahead = track.pts[(idx + Math.floor(look)) % track.n];
    // curvature ahead → target speed
    const i1 = (idx + 8) % track.n, i2 = (idx + 34) % track.n;
    const a1 = Math.atan2(track.dirs[i1].y, track.dirs[i1].x);
    const a2 = Math.atan2(track.dirs[i2].y, track.dirs[i2].x);
    let da = Math.abs(a2 - a1); if (da > Math.PI) da = 2 * Math.PI - da;
    let target = c.maxSpd * c.skill * (da > 1.5 ? 0.42 : da > 0.9 ? 0.62 : da > 0.45 ? 0.82 : 1);
    // avoid the car ahead
    for (const o of cars) {
      if (o === c) continue;
      const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
      if (d < 110) {
        const dot = (dx * Math.cos(c.angle) + dy * Math.sin(c.angle)) / (d || 1);
        if (dot > 0.7) { target = Math.min(target, Math.max(120, o.speed * 0.92)); c._evade = (o.x * track.normals[idx].x + o.y * track.normals[idx].y) > 0 ? -1 : 1; c._evT = 0.6; }
      }
    }
    if (c._evT > 0) c._evT -= dt;
    const desAng = Math.atan2(ahead.y - c.y, ahead.x - c.x);
    let diff = desAng - c.angle; while (diff > Math.PI) diff -= 2 * Math.PI; while (diff < -Math.PI) diff += 2 * Math.PI;
    const sf = Math.min(Math.abs(c.speed) / 150, 1) + 0.15;
    c.angle += Math.max(-3.1 * dt * sf * 1.4, Math.min(3.1 * dt * sf * 1.4, diff * 4 * dt + diff * 0.5 * dt));
    if (Math.abs(diff) > 1.9) { c.speed -= c.speed * 2 * dt; } // spun — scrub speed
    if (c.speed < target) c.speed += c.accel * 0.9 * dt;
    else c.speed -= Math.min(c.speed - target, 520 * dt);
    c.speed -= c.speed * (c.offroad ? 1.2 : 0.15) * dt;
    c.x += Math.cos(c.angle) * c.speed * dt;
    c.y += Math.sin(c.angle) * c.speed * dt;
    c.stuck = (Math.abs(c.speed) < 30) ? c.stuck + dt : 0;
    if (c.stuck > 1.6) { // unstuck: shove back onto the line
      const p = track.pts[idx];
      c.x = p.x; c.y = p.y; c.speed = 120;
      c.angle = Math.atan2(track.dirs[idx].y, track.dirs[idx].x);
      c.stuck = 0;
    }
  }

  function collideAndProgress(c, dt) {
    // keep on the island: slide along the outer wall instead of sticking to it
    const { idx, dist } = nearestIdx(track, c.x, c.y);
    c.offroad = dist > track.halfW;
    const wall = track.halfW + 26;
    if (dist > wall) {
      const p = track.pts[idx];
      let nx = c.x - p.x, ny = c.y - p.y; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      c.x = p.x + nx * wall; c.y = p.y + ny * wall;
      // split velocity into wall-normal and wall-tangent parts; kill the into-wall part, keep sliding
      const vx = Math.cos(c.angle) * c.speed, vy = Math.sin(c.angle) * c.speed;
      const dot = vx * nx + vy * ny;
      if (dot > 0) {
        const tx = vx - dot * nx, ty = vy - dot * ny; // tangential velocity survives
        const tSpd = Math.hypot(tx, ty) * 0.94;
        const tAng = Math.atan2(ty, tx);
        // blend car heading toward the slide direction so it doesn't snap backwards
        let dh = tAng - c.angle; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
        c.angle += Math.max(-1.2, Math.min(1.2, dh * 0.35));
        c.speed = Math.sign(c.speed || 1) * Math.max(Math.abs(c.speed) * 0.55, tSpd);
        if (Math.abs(dot) > 260 && c.isPlayer) { beep(90, 0.12, 'sawtooth', 0.12); spawnSparks(c.x, c.y, 8); }
      }
    }
    // car-car bump
    for (const o of cars) {
      if (o === c) continue;
      const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy);
      if (d < 46 && d > 0.01) {
        const push = (46 - d) / 2, ux = dx / d, uy = dy / d;
        c.x += ux * push; c.y += uy * push; o.x -= ux * push; o.y -= uy * push;
        const avg = (c.speed + o.speed) / 2; c.speed = o.speed = avg * 0.97;
        if (c.isPlayer && Math.abs(avg) > 150) beep(140, 0.08, 'square', 0.08);
      }
    }
    // lap / progress
    const dIdx = wrapDelta(idx - c.prevIdx);
    c.prevIdx = idx; c.totalProg += dIdx;
    if (dIdx < -track.n * 0.4) {/* jumped — ignore */ }
    c.wrongWay = (dIdx < 0) ? c.wrongWay + dt : Math.max(0, c.wrongWay - dt * 2);
    if (c.totalProg >= track.n) {
      c.totalProg -= track.n; c.lap++;
      onLap(c);
    }
  }

  function onLap(c) {
    if (c.finished) return;
    const t = raceTime - c.lapStart;
    c.lastLap = t; c.lapStart = raceTime;
    if (!c.bestLap || t < c.bestLap) c.bestLap = t;
    if (c.lap > lapsTotal) {
      c.finished = true; c.finishTime = raceTime;
      if (c.isPlayer) { playerFinished = true; finishT = raceTime; beep(880, 0.4, 'square', 0.2); setTimeout(() => beep(1174, 0.5, 'square', 0.2), 180); }
      else beep(660, 0.15, 'square', 0.08);
    } else if (c.isPlayer) {
      beep(520, 0.12, 'square', 0.15);
      toast(c.lap === lapsTotal ? 'FINAL LAP!' : `LAP ${c.lap}/${lapsTotal}`);
    }
  }

  function rank() {
    return [...cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1; if (b.finished) return 1;
      const sa = (a.lap - 1) * track.n + a.totalProg, sb = (b.lap - 1) * track.n + b.totalProg;
      return sb - sa;
    });
  }
  const fmt = t => { if (t == null) return '—'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };

  /* ---------------- particles ---------------- */
  function spawnSmoke(x, y) { particles.push({ x, y, vx: (Math.random() - 0.5) * 60, vy: (Math.random() - 0.5) * 60, life: 0.6, max: 0.6, c: 'rgba(200,200,210,' }); }
  function spawnSparks(x, y, n) { for (let i = 0; i < n; i++)particles.push({ x, y, vx: (Math.random() - 0.5) * 400, vy: (Math.random() - 0.5) * 400, life: 0.4, max: 0.4, c: 'rgba(255,190,60,', spark: true }); }

  /* ---------------- update ---------------- */
  function update(dt) {
    raceTime += dt;
    const me = cars[0];
    for (const c of cars) {
      if (c.finished && !c.isPlayer) { c.speed -= c.speed * 0.4 * dt; c.x += Math.cos(c.angle) * c.speed * dt; c.y += Math.sin(c.angle) * c.speed * dt; continue; }
      if (c.isPlayer) updatePlayer(c, dt); else updateAI(c, dt, raceTime);
      collideAndProgress(c, dt);
      if (Math.abs(c.speed) > 300 && c.offroad && Math.random() < 0.4) spawnSmoke(c.x, c.y);
      if (c.drift) {
        spawnSmoke(c.x - Math.cos(c.angle) * 20, c.y - Math.sin(c.angle) * 20);
        skids.push({ x1: c.x, x2: c.x - Math.cos(c.angle) * 8, y1: c.y, y2: c.y - Math.sin(c.angle) * 8, life: 4 });
      }
    }
    particles = particles.filter(p => { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.life > 0; });
    skids = skids.filter(s => { s.life -= dt * 0.25; return s.life > 0; });
    if (skids.length > 600) skids.splice(0, skids.length - 600);
    // camera
    cam.x += (me.x - cam.x) * Math.min(1, dt * 5);
    cam.y += (me.y - cam.y) * Math.min(1, dt * 5);
    engineUpdate(Math.min(1, Math.abs(me.speed) / me.maxSpd), state !== 'racing');
    // HUD
    const r = rank(), pos = r.indexOf(me) + 1;
    $('lap-num').textContent = Math.min(me.lap, lapsTotal);
    $('pos-num').textContent = pos;
    $('cur-lap').textContent = fmt(raceTime - me.lapStart);
    $('last-lap').textContent = 'LAST ' + fmt(me.lastLap);
    $('best-lap').textContent = 'BEST ' + fmt(me.bestLap);
    $('speed-num').textContent = Math.round(Math.abs(me.speed) * 0.42);
    $('msg').textContent = me.wrongWay > 0.6 ? '⚠ WRONG WAY!' : (pos === 1 ? 'P1 — LEADING!' : '');
    $('msg').style.color = me.wrongWay > 0.6 ? '#ff5c5c' : '#3dff8e';
    drawMinimap(r);
    if (playerFinished && raceTime - finishT > 2.2 && state === 'racing') showResults();
    else if (!playerFinished && cars.every(c => c.finished) && state === 'racing') showResults();
  }

  function showResults() {
    state = 'finished'; engineUpdate(0, true);
    beep(523, 0.2, 'square', 0.15); setTimeout(() => beep(659, 0.2, 'square', 0.15), 200); setTimeout(() => beep(784, 0.4, 'square', 0.15), 400);
    const r = rank(), me = cars[0], pos = r.indexOf(me) + 1;
    $('res-title').textContent = pos === 1 ? '🏆 VICTORY!' : `🏁 P${pos} FINISH!`;
    $('res-sub').textContent = `${track.def.name} · ${lapsTotal} laps · best lap ${fmt(me.bestLap)}`;
    $('res-table').innerHTML = '<tr><th></th><th>Driver</th><th>Best</th><th>Time</th></tr>' + r.map((c, i) =>
      `<tr class="${c.isPlayer ? 'me' : ''}"><td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `P${i + 1}`}</td><td>${c.name}</td><td>${fmt(c.bestLap)}</td><td>${c.finished ? fmt(c.finishTime) : 'DNF'}</td></tr>`).join('');
    resEl.classList.remove('hidden');
  }

  /* ---------------- render ---------------- */
  function drawRoad() {
    const p = track.pts, n = track.n, half = track.halfW;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const path = () => { ctx.beginPath(); ctx.moveTo(p[0].x, p[0].y); for (let i = 1; i < n; i++)ctx.lineTo(p[i].x, p[i].y); ctx.closePath(); };
    // outer glow + dirt runoff
    path(); ctx.strokeStyle = '#151b36'; ctx.lineWidth = track.def.roadW + 70; ctx.stroke();
    // asphalt
    path(); ctx.strokeStyle = '#2b3048'; ctx.lineWidth = track.def.roadW; ctx.stroke();
    path(); ctx.strokeStyle = '#343a55'; ctx.lineWidth = track.def.roadW - 26; ctx.stroke();
    // curbs: alternating blocks on both edges
    for (let i = 0; i < n; i += 6) {
      const c = track.pts[i], nr = track.normals[i], d = track.dirs[i];
      const col = (Math.floor(i / 6) % 2 === 0) ? '#e33' : '#f4f4f4';
      ctx.fillStyle = col;
      for (const s of [1, -1]) {
        ctx.save(); ctx.translate(c.x + nr.x * half * s, c.y + nr.y * half * s); ctx.rotate(Math.atan2(d.y, d.x));
        ctx.fillRect(-9, -8, 18, 16); ctx.restore();
      }
    }
    // centre dashes
    ctx.save(); path(); ctx.setLineDash([34, 40]); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 5; ctx.stroke(); ctx.restore();
    // start line (checkered)
    const s0 = track.pts[0], nr0 = track.normals[0], dd = track.dirs[0];
    ctx.save(); ctx.translate(s0.x, s0.y); ctx.rotate(Math.atan2(dd.y, dd.x));
    for (let rI = 0; rI < 2; rI++)for (let cI = 0; cI < Math.floor(track.def.roadW / 16); cI++) {
      ctx.fillStyle = (rI + cI) % 2 ? '#111' : '#fff';
      ctx.fillRect(-8 + rI * 8, -track.def.roadW / 2 + cI * 16, 8, 16);
    }
    ctx.restore();
  }
  function drawCar(c) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.angle);
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(-23, -11 + 3, 46, 24, 7); ctx.fill();
    // body
    const g = ctx.createLinearGradient(0, -12, 0, 12); g.addColorStop(0, c.color); g.addColorStop(1, '#0d1024');
    ctx.fillStyle = c.isPlayer ? '#0e1526' : g; ctx.beginPath(); ctx.roundRect(-24, -12, 48, 24, 7); ctx.fill();
    ctx.fillStyle = c.color; ctx.beginPath(); ctx.roundRect(-24, -12, 48, 24, 7); ctx.globalAlpha = .28; ctx.fill(); ctx.globalAlpha = 1;
    if (c.isPlayer) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-24, -12, 48, 24, 7); ctx.stroke(); }
    // cockpit + stripe
    ctx.fillStyle = '#0a0e20'; ctx.beginPath(); ctx.roundRect(-4, -8, 14, 16, 4); ctx.fill();
    ctx.fillStyle = c.color; ctx.fillRect(8, -2, 14, 4);
    // wheels
    ctx.fillStyle = '#05060d';
    ctx.fillRect(-15, -15, 10, 5); ctx.fillRect(6, -15, 10, 5); ctx.fillRect(-15, 10, 10, 5); ctx.fillRect(6, 10, 10, 5);
    // headlights
    ctx.fillStyle = 'rgba(255,255,180,.9)'; ctx.fillRect(22, -9, 3, 4); ctx.fillRect(22, 5, 3, 4);
    ctx.restore();
    if (!c.isPlayer) {
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = '700 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(c.name, c.x, c.y - 24);
    }
  }
  function render() {
    // grass
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0e2a1a'); g.addColorStop(1, '#0a2013');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.scale(1, 1); ctx.translate(-cam.x, -cam.y);
    // grass texture dots (stable)
    ctx.fillStyle = 'rgba(255,255,255,.03)';
    for (let i = 0; i < trees.length; i += 3) { const t = trees[i]; ctx.fillRect(t.x, t.y, 6, 6); }
    // sponsor decals
    for (const d of decals) {
      ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.r);
      ctx.strokeStyle = d.c; ctx.globalAlpha = .5; ctx.lineWidth = 4; ctx.strokeRect(-26, -14, 52, 28); ctx.globalAlpha = 1; ctx.restore();
    }
    // trees
    for (const t of trees) {
      ctx.fillStyle = t.h > 0.5 ? '#14532d' : '#166534';
      ctx.beginPath(); ctx.arc(t.x, t.y, t.s, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.arc(t.x - t.s / 3, t.y - t.s / 3, t.s / 2, 0, 7); ctx.fill();
    }
    drawRoad();
    // dropped shadow under the road for depth
    // (drawn first so cars/particles sit on top)
    // skid marks
    ctx.strokeStyle = 'rgba(10,10,10,.5)'; ctx.lineWidth = 5;
    for (const s of skids) { ctx.globalAlpha = Math.min(1, s.life); ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); }
    ctx.globalAlpha = 1;
    // particles
    for (const p of particles) { ctx.fillStyle = p.c + (p.life / p.max * 0.6) + ')'; ctx.beginPath(); ctx.arc(p.x, p.y, p.spark ? 3 : 7 * (p.life / p.max) + 2, 0, 7); ctx.fill(); }
    // cars (AI first, player last) + white ring on the player so it's findable in a pack
    [...cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0)).forEach(c => {
      drawCar(c);
      if (c.isPlayer) {
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(c.x, c.y, 34, 0, 7); ctx.stroke();
      }
    });
    ctx.restore();
    // vignette
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.45)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }
  function drawMinimap(r) {
    const { minX, maxX, minY, maxY } = track.bounds;
    const ww = maxX - minX + 200, hh = maxY - minY + 200;
    const s = Math.min((mini.width - 20) / ww, (mini.height - 20) / hh);
    const ox = (mini.width - ww * s) / 2, oy = (mini.height - hh * s) / 2;
    const X = x => ox + (x - minX + 100) * s, Y = y => oy + (y - minY + 100) * s;
    mctx.clearRect(0, 0, mini.width, mini.height);
    mctx.beginPath(); track.pts.forEach((p, i) => i ? mctx.lineTo(X(p.x), Y(p.y)) : mctx.moveTo(X(p.x), Y(p.y))); mctx.closePath();
    mctx.strokeStyle = '#8b94b3'; mctx.lineWidth = Math.max(3, track.def.roadW * s); mctx.lineJoin = 'round'; mctx.stroke();
    for (const c of r) {
      mctx.fillStyle = c.isPlayer ? '#29f3ff' : c.color;
      mctx.beginPath(); mctx.arc(X(c.x), Y(c.y), c.isPlayer ? 5 : 3.5, 0, 7); mctx.fill();
      if (c.isPlayer) { mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.5; mctx.stroke(); }
    }
  }

  /* ---------------- main loop ---------------- */
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 0.05);
    if (state === 'countdown') {
      countdownT -= dt;
      const label = countdownT > 0.6 ? Math.ceil(countdownT - 0.6) : 'GO!';
      const el = $('countdown');
      if (label !== countdownShown) {
        countdownShown = label; el.textContent = label;
        el.classList.toggle('go', label === 'GO!');
        beep(label === 'GO!' ? 880 : 440, label === 'GO!' ? 0.4 : 0.15, 'square', 0.2);
        if (label === 'GO!') cars.forEach(c => c.lapStart = 0);
      }
      if (countdownT <= 0) { el.textContent = ''; state = 'racing'; raceTime = 0; cars.forEach(c => c.lapStart = 0); toast('GO! 🏁'); }
      render(); return;
    }
    if (state === 'racing') update(dt);
    render();
  }

  /* ---------------- wiring ---------------- */
  $('btn-start').addEventListener('click', startRace);
  $('btn-again').addEventListener('click', startRace);
  $('btn-resume').addEventListener('click', togglePause);
  $('btn-restart2').addEventListener('click', () => { pauseEl.classList.add('hidden'); startRace(); });
  $('btn-quit2').addEventListener('click', () => { pauseEl.classList.add('hidden'); state = 'menu'; menuEl.classList.remove('hidden'); hud.classList.add('hidden'); engineUpdate(0, true); });
  $('btn-quit').addEventListener('click', () => { resEl.classList.add('hidden'); state = 'menu'; menuEl.classList.remove('hidden'); hud.classList.add('hidden'); });
  render();
  requestAnimationFrame(frame);
})();
