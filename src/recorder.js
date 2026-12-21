// Records landmark frames, real keyboard presses and detected events to a JSON file.
//
// Type on a real keyboard while recording and you get perfectly labelled training data:
// every real keystroke is timestamped on the same clock as the hand landmarks. Replay a
// recording offline with:  node tools/evaluate.mjs recording.json
const r4 = (x) => Math.round(x * 1e4) / 1e4;

export class Recorder {
  constructor() {
    this.active = false;
    this.data = null;
  }

  start(meta = {}) {
    this.active = true;
    this.data = {
      format: 'keyless-recording',
      version: 1,
      created: new Date().toISOString(),
      userAgent: navigator.userAgent,
      meta,
      frames: [], // [t, [[label, score, image(63), world(63)], ...]]
      keys: [], // [t, key, code] real keyboard presses
      events: [], // detected events: [t, type, fid]
      text: '',
    };
  }

  frame(f) {
    if (!this.active) return;
    this.data.frames.push([
      Math.round(f.t * 10) / 10,
      f.hands.map((h) => [
        h.label,
        r4(h.score),
        h.image.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z)]),
        h.world.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z)]),
      ]),
      r4(f.aspect),
    ]);
  }

  key(e) {
    if (!this.active) return;
    this.data.keys.push([Math.round(e.timeStamp * 10) / 10, e.key, e.code]);
  }

  event(ev) {
    if (!this.active) return;
    this.data.events.push([Math.round(ev.t * 10) / 10, ev.type, ev.fid ?? null]);
  }

  stop(text = '') {
    this.active = false;
    if (this.data) this.data.text = text;
    return this.data;
  }

  stats() {
    if (!this.data) return { frames: 0, keys: 0, seconds: 0 };
    const fr = this.data.frames;
    const seconds = fr.length > 1 ? (fr[fr.length - 1][0] - fr[0][0]) / 1000 : 0;
    return { frames: fr.length, keys: this.data.keys.length, seconds };
  }

  static download(data, name) {
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  /** Convert a recorded frame back into an engine frame. */
  static toEngineFrame(rec) {
    const [t, hands, aspect] = rec;
    const unflat = (arr) => {
      const out = [];
      for (let i = 0; i < arr.length; i += 3) out.push({ x: arr[i], y: arr[i + 1], z: arr[i + 2] });
      return out;
    };
    return {
      t,
      aspect: aspect || 16 / 9,
      hands: hands.map(([label, score, image, world]) => ({ label, score, image: unflat(image), world: unflat(world) })),
    };
  }
}
