// Typing data collection: people type passages on a real keyboard while the webcam
// tracks their hands. Every key press/release is timestamped on the same clock as the
// hand landmarks, so each recording is exact training data for the camera keyboard.
//
// Output (format 'keyless-recording', version 2): the v1 fields (frames, keys) that
// tools/evaluate.mjs understands, plus keyEvents (down/up), passages, segments
// (still/pause) and participant info. Optional camera video saved alongside.
import { HandTracker } from '../tracker.js';
import { Recorder } from '../recorder.js';
import { PASSAGES, wordDrill, mulberry32 } from './passages.js';
import { submitSession, dbConfigured } from './submit.js';

const $ = (id) => document.getElementById(id);
const GOAL_MS = 10 * 60 * 1000;
const STILL_MS = 5000;
const MIN_KEYS = 50;
const TIPS = [4, 8, 12, 16, 20];
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

let toastTimer;
function toast(msg, ms = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

// ---- steps ------------------------------------------------------------------------------
let step = 'intro';
function show(s) {
  step = s;
  for (const el of document.querySelectorAll('.c-step')) el.classList.toggle('hidden', el.dataset.step !== s);
}

// ---- 1. intro ---------------------------------------------------------------------------
const form = {
  alias: $('f-alias'),
  style: $('f-style'),
  hand: $('f-hand'),
  keyboard: $('f-keyboard'),
  layout: $('f-layout'),
  camera: $('f-camera'),
  video: $('f-video'),
  consent: $('f-consent'),
};
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
if (!isLocal) {
  form.video.checked = false;
  form.video.closest('label').classList.add('hidden');
}
// Remember answers for the next session on this computer.
try {
  const saved = JSON.parse(localStorage.getItem('kk.collect.form') || '{}');
  for (const [k, v] of Object.entries(saved)) if (form[k] && k !== 'consent') form[k].type === 'checkbox' ? (form[k].checked = v) : (form[k].value = v);
} catch {}
function participant() {
  return {
    alias: form.alias.value.trim().slice(0, 32),
    style: form.style.value,
    hand: form.hand.value,
    keyboard: form.keyboard.value,
    layout: form.layout.value,
    camera: form.camera.value,
  };
}
function checkIntro() {
  $('btn-intro-next').disabled = !(form.consent.checked && form.style.value);
}
for (const el of Object.values(form)) el.addEventListener('input', checkIntro);
for (const el of Object.values(form)) el.addEventListener('change', checkIntro);
checkIntro();
$('btn-intro-next').onclick = () => {
  const p = participant();
  localStorage.setItem('kk.collect.form', JSON.stringify({ ...p, video: form.video.checked }));
  show('setup');
  startCamera();
};

// ---- camera + tracking ------------------------------------------------------------------
const video = $('video');
const mini = $('mini');
const tracker = new HandTracker(video);
let camInfo = null;
let trackerReady = null;
let loopGen = 0;
const q = { fps: 0, lastT: 0, recent: [], light: null, lastLightAt: 0 };

async function startCamera(deviceId) {
  const msg = $('video-msg');
  if (!window.isSecureContext) {
    msg.textContent = 'The camera needs a secure page: open this over https or from localhost.';
    return;
  }
  try {
    msg.textContent = 'Starting camera…';
    msg.classList.remove('hidden');
    tracker.video = video;
    if (deviceId) {
      localStorage.setItem('kk.collect.camera', deviceId); // a manual choice sticks
      camInfo = await tracker.startCamera(deviceId);
    } else camInfo = await tracker.startBestCamera(localStorage.getItem('kk.collect.camera'));
    await fillCameras();
    msg.textContent = 'Loading hand tracking…';
    trackerReady = trackerReady || tracker.init();
    await trackerReady;
    msg.classList.add('hidden');
    trackOn(video, $('overlay'));
  } catch (e) {
    console.error(e);
    msg.textContent =
      e.name === 'NotAllowedError' ? 'Camera permission was blocked. Allow the camera for this page (address bar) and reload.' : `Camera error: ${e.message}`;
  }
}

async function fillCameras() {
  const sel = $('cam-select');
  const cams = await HandTracker.listCameras();
  sel.innerHTML = '';
  for (const c of cams) {
    const o = document.createElement('option');
    o.value = c.deviceId;
    o.textContent = c.label || 'Camera';
    if (c.deviceId === tracker.currentDeviceId()) o.selected = true;
    sel.appendChild(o);
  }
}
$('cam-select').onchange = (e) => startCamera(e.target.value);
tracker.watchForPhone(
  () => step === 'setup' && !localStorage.getItem('kk.collect.camera'),
  async (info) => {
    camInfo = info;
    await fillCameras();
    toast('Switched to your iPhone camera.');
  },
);

/**
 * Camera details that are safe to save. The raw name must never be saved: phones are
 * usually called "<real name>'s iPhone", and device ids identify a browser.
 */
function safeCamera(info) {
  if (!info) return null;
  const l = info.label || '';
  const type = /desk view/i.test(l) ? 'iphone-desk-view' : /iphone|continuity/i.test(l) ? 'iphone' : /facetime|built-?in|integrated/i.test(l) ? 'built-in' : 'other';
  return { type, width: info.width, height: info.height, fps: info.fps };
}

/** Run tracking on a (visible) video element, drawing landmarks on its canvas. */
function trackOn(el, canvas) {
  if (el.srcObject !== tracker.stream) {
    el.srcObject = tracker.stream;
    el.muted = true;
    el.play().catch(() => {});
  }
  tracker.video = el;
  const gen = ++loopGen;
  const cb = (now, meta) => {
    if (gen !== loopGen) return;
    let t = now;
    // Not every browser reports when a frame was captured. The fallback is later by the
    // camera's delay, so count which clock was used: training has to know.
    const captured = !!(meta && meta.captureTime && Math.abs(meta.captureTime - now) < 1000);
    if (captured) t = meta.captureTime;
    if (session && session.recording && !session.paused) {
      session.clock[captured ? 'capture' : 'callback']++;
      if (captured) session.clock.delaySum += now - t;
    }
    try {
      onFrame(t, canvas);
    } catch (e) {
      console.error(e);
    }
    el.requestVideoFrameCallback(cb);
  };
  el.requestVideoFrameCallback(cb);
}

function onFrame(t, canvas) {
  const frame = tracker.detect(t);
  if (!frame) return;
  q.lastFrameAt = performance.now();
  if (q.lastT) {
    const inst = 1000 / Math.max(1, t - q.lastT);
    q.fps = q.fps ? q.fps * 0.93 + inst * 0.07 : inst;
  }
  q.lastT = t;
  const two = frame.hands.length >= 2;
  const tipsIn = two && frame.hands.every((h) => TIPS.every((i) => h.image[i].x > 0.01 && h.image[i].x < 0.99 && h.image[i].y > 0.01 && h.image[i].y < 0.99));
  q.recent.push({ t, two, tipsIn });
  while (q.recent.length && q.recent[0].t < t - 1500) q.recent.shift();
  const now = performance.now();
  if (now - q.lastLightAt > 1000) {
    q.lastLightAt = now;
    q.light = brightness(tracker.video);
  }
  draw(canvas, frame);
  if (session && session.recording && !session.paused) {
    session.rec.frame(frame);
    session.frames++;
    if (two) session.framesTwo++;
    session.fpsSum += q.fps;
  }
  if (step === 'setup') updateChecks();
  if (step === 'type') updateSessionUI();
}

const lightCanvas = document.createElement('canvas');
lightCanvas.width = 32;
lightCanvas.height = 18;
function brightness(el) {
  try {
    const ctx = lightCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(el, 0, 0, 32, 18);
    const d = ctx.getImageData(0, 0, 32, 18).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return s / (d.length / 4);
  } catch {
    return null;
  }
}

function draw(canvas, frame) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // object-fit: cover mapping from normalized image coords to the canvas.
  const vw = tracker.video.videoWidth || 16;
  const vh = tracker.video.videoHeight || 9;
  const s = Math.max(w / vw, h / vh);
  const ox = (w - vw * s) / 2;
  const oy = (h - vh * s) / 2;
  const P = (p) => [ox + p.x * vw * s, oy + p.y * vh * s];
  for (const hand of frame.hands) {
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of BONES) {
      const [x1, y1] = P(hand.image[a]);
      const [x2, y2] = P(hand.image[b]);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    ctx.fillStyle = '#7c9cff';
    for (const i of TIPS) {
      const [x, y] = P(hand.image[i]);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function frac(key) {
  if (!q.recent.length) return 0;
  return q.recent.filter((r) => r[key]).length / q.recent.length;
}

function setCheck(name, state) {
  const el = document.querySelector(`[data-check="${name}"]`);
  el.classList.toggle('ok', state === 'ok');
  el.classList.toggle('warn', state === 'warn');
}

function updateChecks() {
  const hands = frac('two') > 0.9;
  const tips = frac('tipsIn') > 0.9;
  const fpsOk = q.fps >= 24;
  const lightOk = q.light === null || q.light > 55;
  setCheck('hands', hands ? 'ok' : 'warn');
  setCheck('tips', tips ? 'ok' : 'warn');
  setCheck('fps', fpsOk ? 'ok' : 'warn');
  setCheck('light', lightOk ? 'ok' : 'warn');
  $('btn-setup-next').disabled = !hands;
  const notes = [];
  if (!fpsOk) notes.push(`Only ${q.fps.toFixed(0)} fps: add light or close other apps.`);
  if (!lightOk) notes.push('It looks dark: turn on a light facing your hands.');
  if (hands && !tips) notes.push('Some fingertips are at the edge of the picture: move the keyboard or camera a little.');
  $('setup-note').textContent = notes.join(' ');
  $('c-status').textContent = `${q.fps.toFixed(0)} fps · ${camInfo ? camInfo.width + '×' + camInfo.height : ''}`;
}

$('btn-setup-back').onclick = () => show('intro');
$('btn-setup-next').onclick = () => startSession();

// ---- 3. session -------------------------------------------------------------------------
let session = null;

function makeQueue(seed) {
  const rng = mulberry32(seed);
  const order = PASSAGES.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const queue = [];
  order.forEach((idx, n) => {
    queue.push({ kind: 'passage', idx, text: PASSAGES[idx] });
    if (n % 4 === 3) queue.push({ kind: 'words', idx: null, text: wordDrill(rng) });
  });
  return queue;
}

function pickMime() {
  const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

function startSession() {
  const seed = (Math.random() * 2 ** 31) | 0;
  const rec = new Recorder();
  const p = participant();
  rec.start({
    kind: `collect-${p.alias.replace(/[^A-Za-z0-9_-]/g, '') || 'anon'}`,
    participant: p,
    camera: safeCamera(camInfo),
    tracker: { delegate: tracker.delegate },
    screen: { dpr: window.devicePixelRatio },
    seed,
  });
  Object.assign(rec.data, { version: 2, sessionId: crypto.randomUUID ? crypto.randomUUID() : String(seed), keyEvents: [], passages: [], segments: [], video: null });
  session = {
    rec,
    queue: makeQueue(seed),
    qi: 0,
    cur: null,
    typed: '',
    recording: true,
    paused: false,
    advancing: false,
    activeMs: 0,
    lastTick: performance.now(),
    startedAt: performance.now(),
    frames: 0,
    framesTwo: 0,
    fpsSum: 0,
    keyCount: 0,
    typedChars: 0,
    typingMs: 0,
    clock: { capture: 0, callback: 0, delaySum: 0 },
    still: null,
    media: null,
    chunks: [],
    saved: false,
  };
  if (form.video.checked && isLocal) startVideo();
  show('type');
  q.lastFrameAt = performance.now();
  trackOn(mini, $('mini-overlay'));
  startStill();
}

// Keys without hand data are useless, so stop if the camera does (e.g. an iPhone that
// disconnects) instead of letting someone type on for nothing.
setInterval(() => {
  if (step !== 'type' || !session || !session.recording || session.paused || document.hidden) return;
  if (performance.now() - q.lastFrameAt < 2500) return;
  setPaused(true);
  const ended = !tracker.stream || tracker.stream.getVideoTracks().every((t) => t.readyState === 'ended');
  $('type-hint').textContent = ended
    ? 'The camera disconnected, so recording is paused. Click “Finish & save” to keep what you typed so far, then start another session.'
    : 'The camera stopped sending pictures, so recording is paused. Check it, then click Resume.';
}, 500);

function startVideo() {
  const mimeType = pickMime();
  if (!mimeType) {
    toast('This browser cannot record video. Only hand points will be saved.');
    return;
  }
  try {
    const mr = new MediaRecorder(tracker.stream, { mimeType, videoBitsPerSecond: 1_500_000 });
    mr.ondataavailable = (e) => e.data.size && session.chunks.push(e.data);
    mr.onstart = () => {
      session.rec.data.video = { mime: mimeType, startT: performance.now(), width: camInfo?.width, height: camInfo?.height };
    };
    mr.start(1000);
    session.media = mr;
  } catch (e) {
    console.warn(e);
    toast('Video recording failed. Only hand points will be saved.');
  }
}

function startStill() {
  session.still = { t0: performance.now() };
  $('still').classList.remove('hidden');
  $('passage-wrap').classList.add('hidden');
  const tick = () => {
    if (!session || !session.still) return;
    const left = STILL_MS - (performance.now() - session.still.t0);
    $('still-count').textContent = Math.max(0, Math.ceil(left / 1000));
    if (left <= 0) {
      session.rec.data.segments.push({ type: 'still', t0: session.still.t0, t1: performance.now() });
      session.still = null;
      $('still').classList.add('hidden');
      $('passage-wrap').classList.remove('hidden');
      nextPassage();
      return;
    }
    requestAnimationFrame(tick);
  };
  tick();
}

function nextPassage() {
  if (session.qi >= session.queue.length) session.queue.push(...makeQueue((Math.random() * 2 ** 31) | 0));
  const item = session.queue[session.qi++];
  session.cur = { ...item, shownAt: performance.now(), t0: null, t1: null, typed: '' };
  session.typed = '';
  session.advancing = false;
  const n = session.rec.data.passages.length + 1;
  $('passage-label').textContent = item.kind === 'words' ? `Passage ${n} · common words` : `Passage ${n}`;
  renderPassage();
}

function renderPassage() {
  const el = $('passage');
  const text = session.cur.text;
  const typed = session.typed;
  el.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (let i = 0; i < text.length; i++) {
    const s = document.createElement('span');
    s.textContent = text[i];
    if (i < typed.length) s.className = typed[i] === text[i] ? 'ok' : 'bad';
    else if (i === typed.length) s.className = 'cur';
    frag.appendChild(s);
  }
  el.appendChild(frag);
}

function finishPassage() {
  const c = session.cur;
  c.t1 = performance.now();
  c.typed = session.typed;
  session.rec.data.passages.push({ kind: c.kind, idx: c.idx, text: c.text, shownAt: c.shownAt, t0: c.t0, t1: c.t1, typed: c.typed });
  if (c.t0) {
    session.typingMs += c.t1 - c.t0;
    session.typedChars += c.typed.length;
  }
  session.advancing = true;
  setTimeout(() => session && session.cur === c && nextPassage(), 450);
}

const NAV_KEYS = new Set([' ', "'", '/', 'Tab', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter']);

window.addEventListener(
  'keydown',
  (e) => {
    if (step !== 'type' || !session || !session.recording) return;
    if (e.metaKey || e.ctrlKey) return; // browser shortcuts stay usable (and aren't typing)
    if (NAV_KEYS.has(e.key) || e.key.length === 1) e.preventDefault();
    if (session.paused) return;
    const t = e.timeStamp;
    session.rec.data.keyEvents.push([Math.round(t * 10) / 10, 'd', e.key, e.code, e.repeat ? 1 : 0]);
    if (!e.repeat) {
      session.rec.data.keys.push([Math.round(t * 10) / 10, e.key, e.code]);
      session.keyCount++;
    }
    if (session.still || session.advancing || !session.cur) return;
    const c = session.cur;
    if (e.key.length === 1) {
      if (!c.t0) c.t0 = t;
      session.typed += e.key;
    } else if (e.key === 'Backspace') {
      if (e.altKey) session.typed = session.typed.replace(/\S*\s*$/, '');
      else session.typed = session.typed.slice(0, -1);
    } else if (e.key === 'Enter' && session.typed.length >= c.text.length * 0.8) {
      finishPassage();
      return;
    } else return;
    renderPassage();
    if (session.typed.length >= c.text.length) finishPassage();
  },
  true,
);

window.addEventListener(
  'keyup',
  (e) => {
    if (step !== 'type' || !session || !session.recording || session.paused) return;
    session.rec.data.keyEvents.push([Math.round(e.timeStamp * 10) / 10, 'u', e.key, e.code, 0]);
  },
  true,
);

function setPaused(p) {
  if (!session || session.paused === p) return;
  session.paused = p;
  if (!p) q.lastFrameAt = performance.now();
  const segs = session.rec.data.segments;
  if (p) segs.push({ type: 'pause', t0: performance.now(), t1: null });
  else {
    const last = segs[segs.length - 1];
    if (last && last.type === 'pause' && last.t1 === null) last.t1 = performance.now();
  }
  $('btn-pause').textContent = p ? 'Resume' : 'Pause';
  document.querySelector('.c-session').classList.toggle('c-paused', p);
  $('type-hint').textContent = p ? 'Paused. Nothing is being recorded. Click Resume when you are ready.' : 'Type the text above at your normal speed. Mistakes are fine, fix them or keep going, whatever you would normally do.';
}
$('btn-pause').onclick = (e) => {
  setPaused(!session.paused);
  e.target.blur();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && step === 'type') setPaused(true);
});

function updateSessionUI() {
  const now = performance.now();
  if (!session.paused) session.activeMs += Math.min(200, now - session.lastTick);
  session.lastTick = now;
  $('goal-bar').style.width = `${Math.min(100, (session.activeMs / GOAL_MS) * 100).toFixed(1)}%`;
  const mins = Math.floor(session.activeMs / 60000);
  const secs = Math.floor((session.activeMs % 60000) / 1000);
  const wpm = session.typingMs > 3000 ? session.typedChars / 5 / (session.typingMs / 60000) : 0;
  $('session-stats').textContent =
    `${mins}:${String(secs).padStart(2, '0')} / 10:00 · ${session.rec.data.passages.length} passages · ${session.keyCount} keys` + (wpm ? ` · ${wpm.toFixed(0)} wpm` : '');
  const warn = $('mini-warn');
  let w = '';
  if (frac('two') < 0.6) w = 'Keep both hands in view of the camera';
  else if (q.fps < 20) w = `Low frame rate (${q.fps.toFixed(0)} fps): add light`;
  warn.textContent = w;
  warn.classList.toggle('hidden', !w);
}

// ---- 4. finish & save ----------------------------------------------------------------------
$('btn-finish').onclick = () => finishSession();

async function finishSession() {
  if (!session) return;
  setPaused(false);
  session.recording = false;
  if (session.cur && session.typed && !session.advancing) {
    // Keep the partly typed passage too.
    const c = session.cur;
    session.rec.data.passages.push({ kind: c.kind, idx: c.idx, text: c.text, shownAt: c.shownAt, t0: c.t0, t1: performance.now(), typed: session.typed, partial: true });
  }
  const data = session.rec.stop('');
  const s = session;
  const nCap = s.clock.capture;
  data.meta.clock = { capture: nCap, callback: s.clock.callback, meanDelayMs: nCap ? Math.round((s.clock.delaySum / nCap) * 10) / 10 : null };
  data.summary = {
    activeMs: Math.round(s.activeMs),
    frames: s.frames,
    bothHandsFrac: s.frames ? s.framesTwo / s.frames : 0,
    meanFps: s.frames ? s.fpsSum / s.frames : 0,
    keys: s.keyCount,
    passages: data.passages.length,
    wpm: s.typingMs > 3000 ? s.typedChars / 5 / (s.typingMs / 60000) : 0,
  };
  let videoBlob = null;
  if (s.media && s.media.state !== 'inactive') {
    await new Promise((res) => {
      s.media.onstop = res;
      s.media.stop();
    });
    videoBlob = new Blob(s.chunks, { type: s.media.mimeType });
  }
  show('done');
  trackOn(video, $('overlay')); // keep the camera loop alive for another session
  renderDone(data, videoBlob);
}

function stampName(data) {
  const alias = data.meta.participant.alias.replace(/[^A-Za-z0-9_-]/g, '') || 'anon';
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `keyless-data-${alias}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 2000);
}

async function saveToServer(data, videoBlob) {
  // Works when the page is served by Keyless's own server.py (saves into recordings/).
  try {
    const r = await fetch('api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!r.ok) return null;
    const j = await r.json();
    let videoFile = null;
    if (videoBlob) {
      const ext = videoBlob.type.includes('mp4') ? 'mp4' : 'webm';
      const base = j.file.replace(/^recordings\//, '').replace(/\.json$/, '');
      const rv = await fetch(`api/save-blob?name=${encodeURIComponent(base + '.' + ext)}`, { method: 'POST', headers: { 'Content-Type': videoBlob.type.split(';')[0] }, body: videoBlob });
      if (rv.ok) videoFile = (await rv.json()).file;
    }
    return { file: j.file, videoFile };
  } catch {
    return null;
  }
}

function renderDone(data, videoBlob) {
  const sm = data.summary;
  const mins = (sm.activeMs / 60000).toFixed(1);
  const good = sm.bothHandsFrac > 0.85 && sm.meanFps >= 22;
  $('done-summary').innerHTML = `
    <div class="c-summary">
      <div>Time typing</div><b>${mins} min</b>
      <div>Keystrokes</div><b>${sm.keys}</b>
      <div>Passages</div><b>${sm.passages}</b>
      <div>Speed</div><b>${sm.wpm ? sm.wpm.toFixed(0) + ' wpm' : '–'}</b>
      <div>Both hands visible</div><b>${(sm.bothHandsFrac * 100).toFixed(0)}%</b>
      <div>Frame rate</div><b>${sm.meanFps.toFixed(0)} fps</b>
    </div>
    <div class="c-quality ${good ? 'good' : 'meh'}">${
      good
        ? 'The recording looks good.'
        : 'Usable, but the camera often missed a hand or ran slowly. More light and keeping both hands fully in view would make the next session better.'
    }</div>`;
  const base = stampName(data);
  const jsonBlob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const actions = $('done-actions');
  const note = $('done-note');
  actions.innerHTML = '';
  const addBtn = (label, onclick, primary = false) => {
    const b = document.createElement('button');
    if (primary) b.className = 'primary';
    b.textContent = label;
    b.onclick = onclick;
    actions.appendChild(b);
    return b;
  };
  const addDownloads = (primary) => {
    addBtn(`Download data (${(jsonBlob.size / 1e6).toFixed(1)} MB)`, () => {
      downloadBlob(jsonBlob, `${base}.json`);
      session.saved = true;
    }, primary);
    if (videoBlob) {
      const ext = videoBlob.type.includes('mp4') ? 'mp4' : 'webm';
      addBtn(`Download video (${(videoBlob.size / 1e6).toFixed(0)} MB)`, () => downloadBlob(videoBlob, `${base}.${ext}`));
    }
  };

  if (sm.keys < MIN_KEYS || !sm.frames) {
    session.saved = true; // nothing worth keeping
    note.textContent = 'That session was too short to be useful, so it was not submitted. Click below to try again.';
    return;
  }
  if (isLocal) {
    // Running on the Keyless computer itself: save into recordings/ (and the database).
    addDownloads(false);
    note.textContent = 'Saving…';
    saveToServer(data, videoBlob).then((r) => {
      if (r) {
        session.saved = true;
        note.textContent = `Saved on this computer: ${r.file}${r.videoFile ? ' and ' + r.videoFile : ''}.`;
      } else note.textContent = 'Could not save into recordings/. Use the download button.';
      if (dbConfigured()) upload(data, note, actions, addDownloads, true);
    });
    return;
  }
  if (dbConfigured()) {
    upload(data, note, actions, addDownloads, false);
    return;
  }
  addDownloads(true);
  note.textContent = 'Send the downloaded file(s) to the person who asked you to do this. Thanks for helping!';
}

/** Submit to the database automatically, with progress and a retry button on failure. */
function upload(data, note, actions, addDownloads, quiet) {
  const prefix = quiet ? note.textContent + ' ' : '';
  note.textContent = prefix + 'Submitting… 0%';
  submitSession(data, (f) => (note.textContent = `${prefix}Submitting… ${(f * 100).toFixed(0)}%`))
    .then(() => {
      session.saved = true;
      note.innerHTML = `${prefix}<b>Submitted, thank you!</b> You can close this page.`;
    })
    .catch((e) => {
      console.error(e);
      note.textContent = `${prefix}Submitting failed (${e.message}). Check your internet and try again, or download the file and send it instead.`;
      actions.innerHTML = '';
      const retry = document.createElement('button');
      retry.className = 'primary';
      retry.textContent = 'Try again';
      retry.onclick = () => upload(data, note, actions, addDownloads, quiet);
      actions.appendChild(retry);
      addDownloads(false);
    });
}

$('btn-again').onclick = () => {
  if (session && !session.saved && !confirm('This session has not been submitted or saved yet. Start a new one anyway?')) return;
  session = null;
  show('setup');
};

window.addEventListener('beforeunload', (e) => {
  if ((step === 'type' && session) || (step === 'done' && session && !session.saved)) {
    e.preventDefault();
    e.returnValue = '';
  }
});
