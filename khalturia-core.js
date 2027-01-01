/* khalturia-core 1.0 — panic, limiter, WAV, tempo sync, presets, offline.
   Use: KH.register({id, ...}) once, and connect to KH.out(ctx) instead of ctx.destination. */
(() => {
  'use strict';
  const LIMIT = `class L extends AudioWorkletProcessor{
    constructor(){super();this.n=Math.round(sampleRate*.003);this.b=[new Float32Array(this.n),new Float32Array(this.n)];this.pk=new Float32Array(this.n);this.i=0;this.g=1;this.h=[[0,0,0],[0,0,0]]}
    process(inp,out){const a=inp[0],o=out[0],c=.891;for(let s=0;s<o[0].length;s++){let p=0;
      for(let ch=0;ch<2;ch++){const x=a.length?(a[ch]||a[0])[s]:0,h=this.h[ch];
        const m=(-h[0]+9*h[1]+9*h[2]-x)/16;p=Math.max(p,Math.abs(x),Math.abs(m));h[0]=h[1];h[1]=h[2];h[2]=x;
        const d=this.b[ch],y=d[this.i];d[this.i]=x;if(o[ch])o[ch][s]=y}
      this.pk[this.i]=p;let mx=0;for(let k=0;k<this.n;k++)if(this.pk[k]>mx)mx=this.pk[k];
      const t=mx>c?c/mx:1;this.g=t<this.g?this.g+(t-this.g)*.06:this.g+(t-this.g)*.0004;
      for(let ch=0;ch<o.length;ch++){const v=o[ch][s]*this.g;o[ch][s]=v>c?c:v<-c?-c:v}
      this.i=(this.i+1)%this.n}return true}}
    registerProcessor('kh-limit',L);
    class C extends AudioWorkletProcessor{process(i){const a=i[0];if(a&&a[0])this.port.postMessage([currentFrame,a[0].slice(),(a[1]||a[0]).slice()]);return true}}
    registerProcessor('kh-cap',C);`;

  let app = null, A = null;           // A = audio side, one per AudioContext
  const $ = (h, t = 'div') => { const e = document.createElement(t); e.innerHTML = h; return e; };
  const store = k => app.id + '-' + k;
  const save = (k, v) => { try { localStorage.setItem(store(k), JSON.stringify(v)); } catch (e) {} };
  const load = k => { try { return JSON.parse(localStorage.getItem(store(k))); } catch (e) { return null; } };
  let toastEl, toastT;
  function toast(m) { if (!toastEl) return; toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => toastEl.hidden = true, 2500); }

  /* ---------- output chain ---------- */
  function out(ctx) {
    if (A && A.ctx === ctx) return A.in;
    const input = ctx.createGain(), gate = ctx.createGain();
    input.gain.value = app.trim || 1;
    A = { ctx, in: input, gate, listeners: new Set() };
    gate.connect(ctx.destination);
    const a = A;
    a.ready = (async () => {
      try {
        const url = URL.createObjectURL(new Blob([LIMIT], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(url);
        const lim = new AudioWorkletNode(ctx, 'kh-limit', { outputChannelCount: [2] });
        input.connect(lim); lim.connect(gate);
        const cap = new AudioWorkletNode(ctx, 'kh-cap', { channelCount: 2, channelCountMode: 'explicit' });
        cap.port.onmessage = e => a.listeners.forEach(f => f(e.data[0], e.data[1], e.data[2]));
        gate.connect(cap); cap.connect(ctx.destination);
        a.capture = true;
      } catch (e) { input.connect(gate); a.capture = false; }
    })();
    return input;
  }

  /* ---------- panic ---------- */
  let muted = false, mutedAt = 0;
  function panic() {
    cancelRec();
    if (A) { const g = A.gate.gain, t = A.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.008); muted = true; mutedAt = performance.now(); }
    setTimeout(() => { try { app.panic(); } catch (e) { console.warn(e); } }, 10);
    if (sync.leader) setPlaying(false);
    toast('قطع فوری صدا');
  }
  function unmute(e) {
    if (!muted || performance.now() - mutedAt < 600 || (e && e.key === 'Escape') || (e && e.target.closest && e.target.closest('[data-kh-panic]'))) return;
    muted = false; const g = A.gate.gain, t = A.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(1, t + 0.02);
  }

  /* ---------- WAV ---------- */
  function wav(L, R, sr) {
    const n = L.length, b = new ArrayBuffer(44 + n * 6), v = new DataView(b);
    const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + n * 6, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); s(36, 'data'); v.setUint32(40, n * 6, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (const x of [L[i], R[i]]) { const q = Math.round(Math.max(-1, Math.min(1, x)) * 8388607); v.setUint8(o++, q & 255); v.setUint8(o++, q >> 8 & 255); v.setUint8(o++, q >> 16 & 255); }
    return new Blob([b], { type: 'audio/wav' });
  }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  const fileName = extra => `${app.id}_${(app.presetName && app.presetName()) || 'live'}_${Math.round(sync.bpm)}bpm_${extra}_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`.replace(/[^\w\u0600-\u06FF-]+/g, '-');

  let rec = null;
  function cancelRec() { if (rec && A) A.listeners.delete(rec.fn); rec = null; paintRec(); }
  function join(parts) { const n = parts.reduce((a, p) => a + p[0].length, 0), L = new Float32Array(n), R = new Float32Array(n); let o = 0; parts.forEach(([a, b]) => { L.set(a, o); R.set(b, o); o += a.length; }); return [L, R]; }
  async function ensure() {
    if (app.ensureAudio) await app.ensureAudio();
    if (!A) { toast('اول صدای ساز را روشن کنید'); return false; }
    await A.ready; if (!A.capture) { toast('این مرورگر ضبط WAV را پشتیبانی نمی‌کند'); return false; }
    unmute(); return true;
  }
  async function toggleFree() {
    if (rec) { const r = rec; cancelRec(); if (r.kind === 'free' && r.parts.length) { const [L, R] = join(r.parts); download(wav(L, R, A.ctx.sampleRate), fileName('take') + '.wav'); toast('ذخیره شد'); } return; }
    if (!await ensure()) return;
    const r = rec = { kind: 'free', parts: [], n: 0 };
    r.fn = (f, l, rr) => { r.parts.push([l, rr]); r.n += l.length; if (r.n > A.ctx.sampleRate * 600) toggleFree(); };
    A.listeners.add(r.fn); paintRec();
  }
  async function loop(bars) {
    if (rec) { cancelRec(); return; }
    if (!await ensure()) return;
    if (app.loopStart) app.loopStart();
    const sr = A.ctx.sampleRate, bar = 240 / sync.bpm, len = Math.round(bars * bar * sr);
    const x = Math.round(sr * (app.crossfade || 0.25));
    let t = A.ctx.currentTime + 0.15;
    if (sync.playing) t = sync.anchor + Math.ceil((t - sync.anchor) / bar) * bar; // next bar line
    const s0 = Math.round(t * sr), L = new Float32Array(len + x), R = new Float32Array(len + x);
    const r = rec = { kind: 'loop' };
    r.fn = (f, l, rr) => {
      for (let i = 0; i < l.length; i++) { const k = f + i - s0; if (k >= 0 && k < L.length) { L[k] = l[i]; R[k] = rr[i]; } }
      if (f - s0 < L.length) return;
      cancelRec();
      const a = L.slice(0, len), b = R.slice(0, len); // overflow crossfades into the head: seamless loop
      for (let i = 0; i < x; i++) { const u = i / x * Math.PI / 2, up = Math.sin(u), dn = Math.cos(u); a[i] = a[i] * up + L[len + i] * dn; b[i] = b[i] * up + R[len + i] * dn; }
      let p = 0; for (let i = 0; i < len; i++) p = Math.max(p, Math.abs(a[i]), Math.abs(b[i]));
      if (p < 1e-4) { toast('صدایی ضبط نشد'); return; }
      download(wav(a, b, sr), fileName(bars + 'bar') + '.wav'); toast('لوپ ذخیره شد');
    };
    A.listeners.add(r.fn); paintRec();
  }

  /* ---------- tempo: tab sync (state based) + MIDI clock ---------- */
  const sync = { bpm: 120, playing: false, anchor: 0, mode: 'int', leader: false, midiOut: false };
  const me = Math.random().toString(36).slice(2);
  let bc = null, midi = null, clockTimer = null, nextPulse = 0, pulses = [], pulseN = 0;
  const epochNow = () => performance.timeOrigin + performance.now();
  const ctxToEpoch = t => epochNow() + (t - (A ? A.ctx.currentTime : 0)) * 1000;
  const epochToCtx = e => (A ? A.ctx.currentTime : 0) + (e - epochNow()) / 1000;
  function announce() { if (bc && sync.mode !== 'follow') bc.postMessage({ type: 'state', from: me, playing: sync.playing, bpm: sync.bpm, anchorEpochMs: ctxToEpoch(sync.anchor) }); }
  function setBpm(v, fromApp) {
    v = Math.max(40, Math.min(240, +v || 120)); if (v === sync.bpm) return;
    if (sync.playing && A) { const q = 60 / sync.bpm, beats = (A.ctx.currentTime - sync.anchor) / q; sync.anchor = A.ctx.currentTime - beats * 60 / v; }
    sync.bpm = v; if (!fromApp && app.setBpm) app.setBpm(v); paintSync(); announce();
  }
  function setPlaying(on, at) {
    sync.playing = on; if (on) sync.anchor = at != null ? at : (A ? A.ctx.currentTime + 0.1 : 0);
    midiSend(on ? 0xFA : 0xFC); nextPulse = sync.anchor;
    if (app.transport) app.transport(on, sync.anchor);
    paintSync(); announce();
  }
  function midiSend(b, t) { if (!midi || !sync.midiOut) return; midi.outputs.forEach(o => { try { o.send([b], t); } catch (e) {} }); }
  function pumpClock() {
    if (!sync.playing || !sync.midiOut || !A) return;
    const d = 60 / sync.bpm / 24, now = A.ctx.currentTime;
    if (nextPulse < now) nextPulse = sync.anchor + Math.ceil((now - sync.anchor) / d) * d;
    while (nextPulse < now + 0.1) { midiSend(0xF8, performance.now() + (nextPulse - now) * 1000); nextPulse += d; }
  }
  async function setMode(m) {
    sync.mode = m; sync.leader = m === 'int';
    if (m === 'midi' || sync.midiOut) {
      if (!navigator.requestMIDIAccess) { toast('این مرورگر MIDI ندارد'); sync.mode = 'int'; paintSync(); return; }
      try { midi = midi || await navigator.requestMIDIAccess(); } catch (e) { toast('دسترسی MIDI رد شد'); return; }
      midi.inputs.forEach(i => i.addEventListener('midimessage', onMidi));
    }
    paintSync();
  }
  function onMidi(e) {
    if (sync.mode !== 'midi') return; const b = e.data[0];
    if (b === 0xF8) { pulses.push(e.timeStamp); if (pulses.length > 49) pulses.shift(); if (pulses.length > 24 && ++pulseN % 12 === 0) setBpm(Math.round(60000 / ((e.timeStamp - pulses[0]) / (pulses.length - 1) * 24) * 2) / 2); }
    else if (b === 0xFA || b === 0xFB) { pulses = []; setPlaying(true); } else if (b === 0xFC) setPlaying(false);
  }
  function onTab(e) {
    const m = e.data || {}; if (m.type !== 'state' || m.from === me || sync.mode !== 'follow') return;
    setBpm(m.bpm);
    const at = epochToCtx(m.anchorEpochMs);
    if (m.playing !== sync.playing) setPlaying(m.playing, at); else if (m.playing) { sync.anchor = at; if (app.align) app.align(at); }
  }

  /* ---------- presets ---------- */
  function clamp(src, ref) { // keep only keys/types the instrument already has
    if (Array.isArray(ref)) return Array.isArray(src) ? src.slice(0, 64) : ref;
    if (ref && typeof ref === 'object') { const o = {}; for (const k in ref) o[k] = src && k in src ? clamp(src[k], ref[k]) : ref[k]; return o; }
    if (typeof ref === 'number') return Number.isFinite(src) ? src : ref;
    return typeof src === typeof ref ? src : ref;
  }
  const snapshot = () => ({ instrument: app.id, version: 1, params: app.getState() });
  function restore(o) { if (!o || o.instrument !== app.id || !o.params) throw new Error('bad preset'); app.setState(clamp(o.params, app.getState())); }

  /* ---------- dock ---------- */
  let ui;
  function paintRec() { if (!ui) return; const w = ui.querySelector('[data-kh=rec]'); w.classList.toggle('on', !!rec && rec.kind === 'free'); w.textContent = rec && rec.kind === 'free' ? '■ پایان' : '● WAV'; ui.querySelector('[data-kh=loop]').classList.toggle('on', !!rec && rec.kind === 'loop'); }
  let paintSync = function () { if (!ui) return; const i = ui.querySelector('[data-kh=bpm]'); if (document.activeElement !== i) i.value = sync.bpm; ui.querySelector('[data-kh=mode]').value = sync.mode; const p = ui.querySelector('[data-kh=play]'); if (p) p.classList.toggle('on', sync.playing); };
  function dock() {
    const css = `.kh{position:fixed;left:0;right:0;bottom:0;height:44px;box-sizing:border-box;padding:7px 8px;background:#0b131c;border-top:1px solid #739ab955;z-index:900;direction:rtl;font:700 12px Vazirmatn,Tahoma,sans-serif;color:#f3efe4}
    .kh button,.kh select,.kh input,.kh a{font:inherit;background:#162330;color:#f3efe4;border:1px solid #739ab977;border-radius:6px;min-height:32px;padding:3px 9px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
    .kh .on{background:#e34251}.kh-row{display:flex;gap:5px}.kh-p{position:absolute;bottom:46px;right:8px;background:#0e1822;border:1px solid #739ab977;border-radius:10px;padding:10px;margin-bottom:6px;display:grid;gap:7px;width:250px}
    .kh [hidden]{display:none!important}.kh input[type=number]{width:70px}.kh-t{position:absolute;bottom:52px;left:8px;white-space:nowrap;background:#0e1822;border:1px solid #ffe16b;border-radius:6px;padding:4px 10px}`;
    document.head.appendChild($(css, 'style'));
    ui = $(`<div class="kh-t" hidden role="status"></div><div class="kh-p" hidden>
      <div class="kh-row"><select data-kh="bars" aria-label="طول لوپ"><option value="1">۱ میزان</option><option value="2" selected>۲ میزان</option><option value="4">۴ میزان</option><option value="8">۸ میزان</option></select><button data-kh="loop">● ضبط لوپ</button></div>
      <div class="kh-row"><input data-kh="bpm" type="number" min="40" max="240" aria-label="BPM"><select data-kh="mode" aria-label="همگامی"><option value="int">راهبر</option><option value="follow">پیرو (تب)</option><option value="midi">پیرو (MIDI)</option></select></div>
      <div class="kh-row">${app.transport ? '' : '<button data-kh="play">▶ کلاک</button>'}<button data-kh="mout">ارسال MIDI Clock</button></div>
      <div class="kh-row"><button data-kh="exp">ذخیره پری‌ست</button><button data-kh="imp">بارگذاری</button><input data-kh="file" type="file" accept=".json" hidden></div>
      <div class="kh-row"><a href="guide.html" target="_blank" rel="noopener">راهنما</a><a href="https://thechurchofzacidriver.github.io/synths/">خالتوریا</a></div>
    </div><div class="kh-row"><button data-kh="panic" data-kh-panic title="Esc">■ قطع</button>${app.ownRecorder ? '' : '<button data-kh="rec">● WAV</button>'}<button data-kh="more" aria-expanded="false">خالتوریا ☰</button></div>`);
    ui.className = 'kh'; document.body.appendChild(ui); toastEl = ui.querySelector('.kh-t');
    if (app.ownRecorder) { ui.querySelector('[data-kh=loop]').parentNode.remove(); const b = $('', 'button'); b.dataset.kh = 'rec'; b.hidden = true; const c = $('', 'button'); c.dataset.kh = 'loop'; c.hidden = true; ui.append(b, c); }
    const q = k => ui.querySelector(`[data-kh=${k}]`);
    ui.addEventListener('click', e => {
      const b = e.target.closest('[data-kh]'); if (!b) return; const k = b.dataset.kh;
      if (k === 'more') { const p = ui.querySelector('.kh-p'); p.hidden = !p.hidden; b.setAttribute('aria-expanded', !p.hidden); }
      else if (k === 'panic') panic(); else if (k === 'rec') toggleFree(); else if (k === 'loop') loop(+q('bars').value);
      else if (k === 'play') ensure().then(() => setPlaying(!sync.playing));
      else if (k === 'mout') { sync.midiOut = !sync.midiOut; b.classList.toggle('on', sync.midiOut); setMode(sync.mode); }
      else if (k === 'exp') download(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' }), app.id + '-preset.json');
      else if (k === 'imp') q('file').click();
    });
    q('bpm').addEventListener('change', e => setBpm(e.target.value));
    q('mode').addEventListener('change', e => setMode(e.target.value));
    q('file').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; try { restore(JSON.parse(await f.text())); toast('پری‌ست بارگذاری شد'); } catch (x) { toast('فایل پری‌ست معتبر نیست'); } e.target.value = ''; });
    if (!app.getState) q('exp').parentNode.remove();
    if (app.noSync) { q('bpm').parentNode.remove(); q('mout').parentNode.remove(); paintSync = () => {}; }
    else paintSync();
  }

  function register(cfg) {
    app = cfg; sync.leader = true;
    if (app.getBpm) sync.bpm = app.getBpm();
    dock();
    window.addEventListener('keydown', e => { if (e.key === 'Escape') panic(); }, true);
    window.addEventListener('pointerdown', unmute, true); window.addEventListener('keydown', unmute, true);
    if (app.space) { // Space = play / stop in every instrument; typing fields keep it
      const typing = t => t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|file)$/.test(t.type)));
      const mine = e => e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target);
      window.addEventListener('keydown', e => { if (!mine(e)) return; e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) app.space(); }, true);
      window.addEventListener('keyup', e => { if (mine(e)) e.preventDefault(); }, true);
    }
    if ('BroadcastChannel' in window) { bc = new BroadcastChannel('acidriver-clock'); bc.onmessage = onTab; }
    setInterval(pumpClock, 25); setInterval(() => { if (sync.playing) announce(); }, 1000);
    if (app.setState) {
      const last = load('last'); if (last) try { restore(last); } catch (e) {}
      let initial = JSON.stringify(snapshot());
      const keep = () => { const s = JSON.stringify(snapshot()); if (s !== initial) { initial = s; save('last', JSON.parse(s)); } };
      setInterval(keep, 3000); window.addEventListener('pagehide', keep);
    }
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  window.KH = { register, out, panic, wav, setBpm: v => app && setBpm(v, true), setPlaying, sync };
})();
