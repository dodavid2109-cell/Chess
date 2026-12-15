// Small synthesized sounds: a metal ting or a wooden knock, so nothing has to be downloaded.
let ctx = null, enabled = true;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function noiseBuf(c, dur) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  return b;
}
function hit(material, gain = 0.5, pitch = 1) {
  if (!enabled) return;
  const c = ac(), t = c.currentTime, out = c.createGain();
  out.gain.value = gain; out.connect(c.destination);
  if (material === 'metal') {
    // a few inharmonic partials with a fast decay: aluminium
    for (const [f, a, d] of [[1840, 0.22, 0.32], [2970, 0.14, 0.22], [4410, 0.08, 0.15], [6120, 0.05, 0.1]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = f * pitch * (0.97 + Math.random() * 0.06); o.type = 'sine';
      g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.02);
    }
  } else {
    // a damped hollow knock: wood
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(520 * pitch, t); o.frequency.exponentialRampToValueAtTime(260 * pitch, t + 0.08);
    g.gain.setValueAtTime(0.45, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.14);
  }
  const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  n.buffer = noiseBuf(c, 0.05); f.type = 'bandpass'; f.frequency.value = material === 'metal' ? 5200 : 1800; f.Q.value = 1.2;
  g.gain.value = material === 'metal' ? 0.25 : 0.4; n.connect(f).connect(g).connect(out); n.start(t);
}
export const sfx = {
  set enabled(v) { enabled = v; }, get enabled() { return enabled; },
  unlock() { try { ac(); } catch {} },
  lift(m) { /* quiet: the hum of a piece leaving the board */ if (!enabled) return; const c = ac(), t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.linearRampToValueAtTime(220, t + 0.35); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.03, t + 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.5); },
  land(m, type) { hit(m, 0.35, type === 'k' || type === 'q' ? 0.85 : 1); },
  clatter(m, v) { hit(m, 0.15 + 0.45 * v, 0.9 + Math.random() * 0.35); },
  promote() { if (!enabled) return; for (let i = 0; i < 3; i++) setTimeout(() => hit('metal', 0.2, 1 + i * 0.25), i * 90); },
};
