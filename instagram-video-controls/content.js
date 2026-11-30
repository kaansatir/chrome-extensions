// Instagram Video Controls — content script
//
// Instagram covers every <video> with an invisible layer that swallows clicks
// (tap-to-pause, double-tap-to-like), and it adds/removes videos constantly as
// you scroll or move through a carousel. So instead of turning on the native
// `controls` (which end up underneath that layer), this script draws its own
// control bar *above* the layer and keeps re-scanning the page for new videos.

(() => {
  'use strict';

  // If an older copy of this script is running in this page, shut it down first
  // (happens when the extension is reloaded and re-injects itself into open tabs).
  if (window.__igvc && typeof window.__igvc.teardown === 'function') {
    try { window.__igvc.teardown(); } catch (_) { /* ignore */ }
  }
  // Bars left behind by a copy we couldn't reach (e.g. from before an extension reload),
  // and by version 1 of this extension (which marked its bars data-igvc-host), so
  // switching versions doesn't leave two bars on a page that's already open.
  document.querySelectorAll('[data-igvc], [data-igvc-host]').forEach((n) => n.remove());

  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const SEEK_STEP = 5;        // seconds skipped by the ±5s buttons, J / L and ← / →
  const HIDE_AFTER = 2500;    // ms without mouse movement before the bar hides (while playing)
  const MIN_W = 160;          // ignore tiny preview videos
  const MIN_H = 120;
  const COMPACT_W = 420;      // below this width, drop the volume slider (mute button stays)
  const NARROW_W = 340;       // below this width, also drop ±5s, picture-in-picture and total time

  // When this runs as the extension's content script and the extension is then
  // reloaded or removed, this copy is orphaned and should remove itself.
  const extensionId = (() => { try { return chrome.runtime.id || null; } catch (_) { return null; } })();
  function orphaned() {
    if (!extensionId) return false;
    try { return !chrome.runtime || !chrome.runtime.id; } catch (_) { return true; }
  }

  const prefs = { rate: 1, volume: 1 };
  const controllers = new Map();   // <video> -> controller
  let hovered = null;              // controller under the mouse pointer

  // ---------------------------------------------------------------- helpers

  const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1);
  const validRate = (n) => (Number.isFinite(n) && n >= 0.0625 && n <= 16 ? n : 1);

  function fmt(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  // Elements are built with createElement (no innerHTML) so this keeps working
  // even if Instagram ever enforces Trusted Types.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids) if (kid) el.append(kid);
    return el;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    back5: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8zm-1.3 8.9l.25-2.17h2.39v.71h-1.7l-.11.92c.03-.02.07-.03.11-.05s.09-.04.15-.05.12-.03.18-.04.13-.02.2-.02c.21 0 .39.03.55.1s.3.16.41.28.2.27.25.45.09.38.09.6c0 .19-.03.37-.09.54s-.15.32-.27.45-.27.24-.45.31-.39.12-.64.12c-.18 0-.36-.03-.53-.08s-.32-.14-.46-.24-.24-.24-.32-.39-.13-.33-.13-.53h.84c.02.18.08.32.19.42s.25.15.42.15c.11 0 .2-.02.27-.06s.14-.1.18-.17.08-.15.1-.25.03-.2.03-.31-.01-.21-.04-.31-.07-.17-.13-.24-.13-.12-.21-.15-.19-.05-.3-.05c-.08 0-.15.01-.2.02s-.11.03-.15.05-.08.05-.12.07-.07.06-.1.09l-.67-.16z',
    fwd5: 'M17.95 13c0 3.31-2.69 6-6 6s-6-2.69-6-6 2.69-6 6-6v4l5-5-5-5v4c-4.42 0-8 3.58-8 8s3.58 8 8 8 8-3.58 8-8h-2zm-5.52 2.15c-.05.07-.11.13-.18.17s-.17.06-.27.06c-.17 0-.31-.05-.42-.15s-.17-.24-.19-.41h-.84c.01.2.05.37.13.53s.19.28.32.39.29.19.46.24.35.08.53.08c.24 0 .46-.04.64-.12s.33-.18.45-.31.21-.28.27-.45.09-.35.09-.54c0-.22-.03-.43-.09-.6s-.14-.33-.25-.45-.25-.22-.41-.28-.34-.1-.55-.1c-.07 0-.14.01-.2.02s-.13.02-.18.04-.1.03-.15.05-.08.04-.11.05l.11-.92h1.7v-.71H10.9l-.25 2.17.67.17c.03-.03.06-.06.1-.09s.07-.05.12-.07.1-.04.15-.05.13-.02.2-.02c.12 0 .22.02.3.05s.16.09.21.15.1.14.13.24.04.19.04.31-.01.22-.03.31-.06.17-.1.24z',
    volHigh: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    volLow: 'M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z',
    volOff: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    pip: 'M19 7h-8v6h8V7zm2-4H3c-1.1 0-2 .9-2 2v14c0 1.1.9 1.98 2 1.98h18c1.1 0 2-.88 2-1.98V5c0-1.1-.9-2-2-2zm0 16.01H3V4.98h18v14.03z',
    fs: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
    fsExit: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
  };

  function iconButton(name, label, extraClass) {
    const btn = h('button', {
      class: 'btn' + (extraClass ? ' ' + extraClass : ''),
      type: 'button', tabindex: '-1', title: label, 'aria-label': label,
    });
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    btn.append(svg);
    btn.dataset.icon = name;
    return btn;
  }

  function setIcon(btn, name) {
    if (btn.dataset.icon === name) return;
    btn.dataset.icon = name;
    btn.querySelector('path').setAttribute('d', ICONS[name]);
  }

  // ---------------------------------------------------------------- preferences

  let store = null;
  try { store = (globalThis.chrome && chrome.storage && chrome.storage.local) || null; } catch (_) { store = null; }

  if (store) {
    try {
      store.get({ igvcRate: 1, igvcVolume: 1 }, (res) => {
        if (!res) return;
        prefs.rate = validRate(Number(res.igvcRate));
        prefs.volume = clamp01(Number(res.igvcVolume));
        controllers.forEach((c) => c.applyPrefs());
      });
    } catch (_) { /* extension was reloaded; keep defaults */ }
  }

  function savePrefs() {
    if (!store) return;
    try { store.set({ igvcRate: prefs.rate, igvcVolume: prefs.volume }); } catch (_) { /* ignore */ }
  }

  // ---------------------------------------------------------------- styles

  const CSS = `
:host { all: initial; }
.wrap {
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
  font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #fff; direction: ltr; user-select: none; -webkit-user-select: none;
}
.bar {
  position: absolute; left: 0; right: 0; bottom: 0;
  padding: 26px 6px 2px;
  background: linear-gradient(to top, rgba(0,0,0,.72) 0%, rgba(0,0,0,.38) 55%, rgba(0,0,0,0) 100%);
  opacity: 0; transform: translateY(6px);
  transition: opacity .16s ease, transform .16s ease;
  pointer-events: none;
}
.wrap.show .bar { opacity: 1; transform: none; }
.wrap.show .seek, .wrap.show .row { pointer-events: auto; }

.seek {
  position: relative; height: 20px; margin: 0 6px;
  display: flex; align-items: center; cursor: pointer; touch-action: none;
}
.track {
  position: relative; flex: 1; height: 3px; border-radius: 3px;
  background: rgba(255,255,255,.28); transition: height .1s ease;
}
.seek:hover .track, .seek.drag .track { height: 5px; }
.buf, .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; border-radius: inherit; }
.buf { background: rgba(255,255,255,.42); }
.fill { background: #fff; }
.knob {
  position: absolute; top: 50%; left: 0; width: 13px; height: 13px; margin: -6.5px 0 0 -6.5px;
  border-radius: 50%; background: #fff; box-shadow: 0 0 3px rgba(0,0,0,.45);
  transform: scale(0); transition: transform .1s ease;
}
.seek:hover .knob, .seek.drag .knob { transform: scale(1); }
.tip {
  position: absolute; bottom: 21px; left: 0; transform: translateX(-50%);
  padding: 3px 6px; border-radius: 4px; background: rgba(0,0,0,.82);
  font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap;
  opacity: 0; transition: opacity .1s ease; pointer-events: none;
}
.seek:hover .tip, .seek.drag .tip { opacity: 1; }

.row { display: flex; align-items: center; gap: 2px; height: 36px; }
.btn {
  all: unset; box-sizing: border-box; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  height: 32px; min-width: 32px; padding: 0 5px; border-radius: 6px;
  cursor: pointer; color: #fff; font: inherit;
}
.btn:hover { background: rgba(255,255,255,.16); }
.btn svg { width: 22px; height: 22px; fill: currentColor; filter: drop-shadow(0 0 1px rgba(0,0,0,.5)); }

.vol { display: flex; align-items: center; flex: none; }
.vslider {
  -webkit-appearance: none; appearance: none;
  width: 0; height: 16px; margin: 0; padding: 0; opacity: 0;
  background: transparent; cursor: pointer;
  transition: width .15s ease, opacity .15s ease, margin .15s ease;
}
.vol:hover .vslider, .vslider.active { width: 64px; opacity: 1; margin: 0 6px 0 2px; }
.vslider::-webkit-slider-runnable-track {
  height: 3px; border-radius: 3px;
  background: linear-gradient(to right, #fff var(--v, 100%), rgba(255,255,255,.3) var(--v, 100%));
}
.vslider::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none;
  width: 12px; height: 12px; margin-top: -4.5px; border: 0; border-radius: 50%; background: #fff;
}

.time {
  flex: none; padding: 0 6px; white-space: nowrap;
  font-variant-numeric: tabular-nums; text-shadow: 0 0 2px rgba(0,0,0,.6);
}
.spacer { flex: 1; }

.speedwrap { position: relative; flex: none; }
.speed { min-width: 42px; font-weight: 600; font-variant-numeric: tabular-nums; }
.menu {
  position: absolute; right: 0; bottom: 38px; display: none;
  min-width: 88px; overflow-y: auto; padding: 4px 0; border-radius: 8px;
  background: rgba(24,24,24,.95); box-shadow: 0 6px 20px rgba(0,0,0,.45);
}
.menu.open { display: block; }
.opt {
  all: unset; box-sizing: border-box; display: block; width: 100%;
  padding: 6px 14px; cursor: pointer; font: inherit; color: #fff; font-variant-numeric: tabular-nums;
}
.opt:hover { background: rgba(255,255,255,.12); }
.opt.on { color: #4cb5f9; font-weight: 600; }

.wrap.compact .vslider { display: none; }
.wrap.narrow .pip, .wrap.narrow .skip, .wrap.narrow .dur-sep, .wrap.narrow .dur { display: none; }

.toast {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  padding: 8px 14px; border-radius: 18px; background: rgba(0,0,0,.62);
  font-size: 14px; font-weight: 600; white-space: nowrap;
  opacity: 0; transition: opacity .2s ease; pointer-events: none;
}
.toast.show { opacity: 1; }
`;

  let sharedSheet = null;
  function styleShadow(root) {
    // Constructed stylesheets aren't affected by the page's Content-Security-Policy.
    try {
      if (!sharedSheet) {
        sharedSheet = new CSSStyleSheet();
        sharedSheet.replaceSync(CSS);
      }
      root.adoptedStyleSheets = [sharedSheet];
    } catch (_) {
      root.append(h('style', { text: CSS }));
    }
  }

  // ---------------------------------------------------------------- where to put the bar

  // Walk up from the video while the parent box is exactly the video's box.
  // The top of that chain wraps both the video and Instagram's click layer
  // (in a carousel it's the slide <li>), so a bar appended there sits above it
  // and moves/clips together with the slide.
  function findContainer(video) {
    const vr = video.getBoundingClientRect();
    if (vr.width < MIN_W || vr.height < MIN_H) return null;
    const sameBox = (el) => {
      const r = el.getBoundingClientRect();
      return Math.abs(r.left - vr.left) < 2 && Math.abs(r.top - vr.top) < 2 &&
             Math.abs(r.width - vr.width) < 2 && Math.abs(r.height - vr.height) < 2;
    };
    let best = video.parentElement;
    if (!best) return null;
    let el = best.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      if (!sameBox(el)) break;
      if (el.querySelectorAll('video').length > 1) break;
      best = el;
      el = el.parentElement;
    }
    return best;
  }

  // ---------------------------------------------------------------- one controller per video

  function createController(video, container) {
    const cleanups = [];
    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      cleanups.push(() => target.removeEventListener(type, fn, opts));
    };

    let restorePosition = null;
    if (getComputedStyle(container).position === 'static') {
      const before = container.style.position;
      container.style.position = 'relative';
      restorePosition = () => { container.style.position = before; };
    }

    const host = document.createElement('div');
    host.setAttribute('data-igvc', '');
    host.style.cssText = [
      'position:absolute !important', 'inset:0 !important', 'display:block !important',
      'z-index:10 !important', 'pointer-events:none !important', 'margin:0 !important',
      'padding:0 !important', 'border:0 !important', 'background:none !important',
    ].join(';');
    const root = host.attachShadow({ mode: 'open' });
    styleShadow(root);

    // --- build the UI
    const buf = h('div', { class: 'buf' });
    const fill = h('div', { class: 'fill' });
    const knob = h('div', { class: 'knob' });
    const track = h('div', { class: 'track' }, buf, fill, knob);
    const tip = h('div', { class: 'tip', text: '0:00' });
    const seek = h('div', { class: 'seek', role: 'slider', 'aria-label': 'Seek' }, track, tip);

    const playBtn = iconButton('play', 'Play / pause (k)', 'play');
    const backBtn = iconButton('back5', 'Back 5s (j)', 'skip back');
    const fwdBtn = iconButton('fwd5', 'Forward 5s (l)', 'skip fwd');
    const muteBtn = iconButton('volHigh', 'Mute (m)', 'mute');
    const vslider = h('input', {
      class: 'vslider', type: 'range', min: '0', max: '1', step: '0.01', tabindex: '-1', 'aria-label': 'Volume',
    });
    const vol = h('div', { class: 'vol' }, muteBtn, vslider);
    const cur = h('span', { class: 'cur', text: '0:00' });
    const durSep = h('span', { class: 'dur-sep', text: ' / ' });
    const durEl = h('span', { class: 'dur', text: '0:00' });
    const time = h('span', { class: 'time' }, cur, durSep, durEl);
    const speedBtn = h('button', { class: 'btn speed', type: 'button', tabindex: '-1', title: 'Playback speed', text: '1×' });
    const menu = h('div', { class: 'menu', role: 'menu' });
    for (const s of SPEEDS) {
      menu.append(h('button', { class: 'opt', type: 'button', tabindex: '-1', 'data-rate': String(s), text: s === 1 ? 'Normal' : `${s}×` }));
    }
    const speedWrap = h('div', { class: 'speedwrap' }, speedBtn, menu);
    const pipBtn = iconButton('pip', 'Picture-in-picture', 'pip');
    const fsBtn = iconButton('fs', 'Fullscreen (f)', 'fs');
    const row = h('div', { class: 'row' }, playBtn, backBtn, fwdBtn, vol, time, h('span', { class: 'spacer' }), speedWrap, pipBtn, fsBtn);
    const bar = h('div', { class: 'bar' }, seek, row);
    const toast = h('div', { class: 'toast' });
    const wrap = h('div', { class: 'wrap' }, toast, bar);
    root.append(wrap);
    container.append(host);

    if (!document.pictureInPictureEnabled || video.disablePictureInPicture) pipBtn.style.display = 'none';

    // --- keep our clicks away from Instagram (tap-to-pause, double-tap-to-like, story taps)
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
                        'touchstart', 'touchend', 'contextmenu', 'keydown', 'keyup']) {
      on(bar, type, (e) => e.stopPropagation());
    }
    // Clicking a control shouldn't move focus (e.g. out of the comment box).
    on(bar, 'mousedown', (e) => { if (e.target !== vslider) e.preventDefault(); });

    // --- state
    let shown = false;
    let hideTimer = 0;
    let raf = 0;
    let dragging = false;
    let dragTime = 0;
    let overBar = false;
    let toastTimer = 0;
    let pendingSeek = null;
    let seekRaf = 0;
    let fsPrev = null;

    const duration = () => {
      const d = video.duration;
      if (Number.isFinite(d) && d > 0) return d;
      const s = video.seekable;
      return s && s.length ? s.end(s.length - 1) : 0;
    };

    // --- rendering
    function setProgress(f) {
      const pct = (Math.min(1, Math.max(0, f)) * 100).toFixed(3) + '%';
      fill.style.width = pct;
      knob.style.left = pct;
    }

    function renderProgress() {
      const d = duration();
      const t = dragging ? dragTime : video.currentTime;
      if (!dragging) setProgress(d ? t / d : 0);
      cur.textContent = fmt(t);
      durEl.textContent = fmt(d);
      let end = 0;
      const b = video.buffered;
      for (let i = 0; b && i < b.length; i++) {
        if (b.start(i) <= video.currentTime + 0.5) end = Math.max(end, b.end(i));
      }
      buf.style.width = (d ? Math.min(100, (end / d) * 100) : 0).toFixed(3) + '%';
    }

    function render() {
      setIcon(playBtn, video.paused || video.ended ? 'play' : 'pause');
      const v = video.muted ? 0 : video.volume;
      setIcon(muteBtn, v === 0 ? 'volOff' : v < 0.5 ? 'volLow' : 'volHigh');
      vslider.value = String(v);
      vslider.style.setProperty('--v', (v * 100).toFixed(1) + '%');
      const r = video.playbackRate;
      speedBtn.textContent = `${Number(r.toFixed(2))}×`;
      setIcon(fsBtn, document.fullscreenElement === video ? 'fsExit' : 'fs');
      renderProgress();
    }

    // Instagram draws a few small things in the same strip as our bar: its mute and
    // tagged-people buttons, and the carousel position dots. Hide them while the
    // bar is showing so they don't show through it; they come back when it hides.
    let hiddenIG = [];
    function hideTemporarily(el) {
      if (hiddenIG.some(([el2]) => el2 === el)) return;
      hiddenIG.push([el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')]);
      el.style.setProperty('visibility', 'hidden', 'important');
    }
    function hideInstagramButtons() {
      const cr = container.getBoundingClientRect();
      const barTop = cr.bottom - bar.offsetHeight;
      for (const el of container.querySelectorAll('button, [role="button"]')) {
        let target = el;
        const r = target.getBoundingClientRect();
        if (!r.width || r.width > 96 || r.height > 96 || r.bottom < barTop || r.top > cr.bottom) continue;
        // Climb to the outermost wrapper that is still button-sized (e.g. its round background).
        while (target.parentElement && target.parentElement !== container) {
          const pr = target.parentElement.getBoundingClientRect();
          if (pr.width > 96 || pr.height > 96) break;
          target = target.parentElement;
        }
        hideTemporarily(target);
      }
      // Carousel dots live outside the slide, a few levels up, so look at the
      // ancestors' other children for thin strips lying inside our bar's area.
      let anc = container.parentElement;
      for (let depth = 0; anc && anc !== document.body && depth < 10; depth++, anc = anc.parentElement) {
        for (const el of anc.children) {
          if (el.contains(container)) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || r.height > 24 || r.top < barTop - 2 || r.bottom > cr.bottom + 2 ||
              r.left < cr.left - 2 || r.right > cr.right + 2) continue;
          hideTemporarily(el);
        }
      }
    }
    function restoreInstagramButtons() {
      for (const [el, value, priority] of hiddenIG) {
        if (value) el.style.setProperty('visibility', value, priority);
        else el.style.removeProperty('visibility');
      }
      hiddenIG = [];
    }

    function loop() {
      cancelAnimationFrame(raf);
      const tick = () => {
        renderProgress();
        raf = shown && !video.paused ? requestAnimationFrame(tick) : 0;
      };
      raf = requestAnimationFrame(tick);
    }

    // --- show / hide
    function show() {
      if (!shown) {
        shown = true;
        wrap.classList.toggle('compact', container.clientWidth < COMPACT_W);
        wrap.classList.toggle('narrow', container.clientWidth < NARROW_W);
        wrap.classList.add('show');
        hideInstagramButtons();
        render();
        loop();
      }
      clearTimeout(hideTimer);
      hideTimer = setTimeout(autoHide, HIDE_AFTER);
    }
    function autoHide() {
      if (dragging || overBar || menu.classList.contains('open') || video.paused) return;
      hide();
    }
    function hide() {
      clearTimeout(hideTimer);
      if (!shown) return;
      shown = false;
      wrap.classList.remove('show');
      restoreInstagramButtons();
      closeMenu();
      vslider.classList.remove('active');
      cancelAnimationFrame(raf);
      raf = 0;
    }

    function flash(text) {
      toast.textContent = text;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('show'), 700);
    }

    // --- actions
    function togglePlay() {
      if (video.paused || video.ended) {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } else {
        video.pause();
      }
    }

    function toggleMute() {
      if (video.muted || video.volume === 0) {
        video.muted = false;
        if (video.volume === 0) video.volume = prefs.volume > 0 ? prefs.volume : 0.5;
      } else {
        video.muted = true;
      }
    }

    function skip(delta) {
      const d = duration();
      let t = video.currentTime + delta;
      t = Math.max(0, d ? Math.min(t, d - 0.05) : t);
      try { video.currentTime = t; } catch (_) { /* not seekable yet */ }
      flash(`${delta > 0 ? '+' : '−'}${Math.abs(delta)}s`);
    }

    function applyPrefs() {
      if (video.playbackRate !== prefs.rate) {
        video.defaultPlaybackRate = prefs.rate;
        video.playbackRate = prefs.rate;
      }
      if (Math.abs(video.volume - prefs.volume) > 0.001) video.volume = prefs.volume;
    }

    function openMenu() {
      menu.style.maxHeight = Math.max(80, container.clientHeight - 70) + 'px';
      for (const opt of menu.children) opt.classList.toggle('on', Number(opt.dataset.rate) === video.playbackRate);
      menu.classList.add('open');
    }
    function closeMenu() { menu.classList.remove('open'); }

    function toggleFullscreen() {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
        return;
      }
      // In fullscreen there is no Instagram layer on top, so Chrome's own controls work there.
      // Reels use object-fit: cover, which would crop the video on a wide screen, so use contain.
      fsPrev = {
        controls: video.controls,
        fit: video.style.getPropertyValue('object-fit'),
        fitPriority: video.style.getPropertyPriority('object-fit'),
      };
      video.controls = true;
      video.style.setProperty('object-fit', 'contain', 'important');
      const p = video.requestFullscreen();
      if (p && p.catch) {
        p.catch(() => {
          restoreFullscreenState();
          flash('Fullscreen not available');
        });
      }
    }
    function restoreFullscreenState() {
      if (!fsPrev) return;
      video.controls = fsPrev.controls;
      if (fsPrev.fit) video.style.setProperty('object-fit', fsPrev.fit, fsPrev.fitPriority);
      else video.style.removeProperty('object-fit');
      fsPrev = null;
    }

    async function togglePip() {
      try {
        if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch (_) {
        flash('Picture-in-picture not available');
      }
    }

    // --- seek bar (click or drag)
    const fracAt = (e) => {
      const r = track.getBoundingClientRect();
      return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
    };
    function seekToFrac(f) {
      const d = duration();
      if (!d) return;
      dragTime = f * d;
      setProgress(f);
      cur.textContent = fmt(dragTime);
      pendingSeek = dragTime;
      if (!seekRaf) {
        seekRaf = requestAnimationFrame(() => {
          seekRaf = 0;
          if (pendingSeek === null) return;
          try { video.currentTime = pendingSeek; } catch (_) { /* ignore */ }
          pendingSeek = null;
        });
      }
    }
    function updateTip(e) {
      const f = fracAt(e);
      tip.textContent = fmt(f * duration());
      const w = track.clientWidth;
      tip.style.left = Math.min(w - 18, Math.max(18, f * w)) + 'px';
    }
    on(seek, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      seek.classList.add('drag');
      try { seek.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      updateTip(e);
      seekToFrac(fracAt(e));
    });
    on(seek, 'pointermove', (e) => {
      updateTip(e);
      if (dragging) seekToFrac(fracAt(e));
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      seek.classList.remove('drag');
      renderProgress();
      show();
    };
    on(seek, 'pointerup', endDrag);
    on(seek, 'pointercancel', endDrag);
    on(seek, 'lostpointercapture', endDrag);

    // --- buttons
    on(playBtn, 'click', () => { togglePlay(); show(); });
    on(backBtn, 'click', () => { skip(-SEEK_STEP); show(); });
    on(fwdBtn, 'click', () => { skip(SEEK_STEP); show(); });
    on(muteBtn, 'click', () => { toggleMute(); show(); });
    on(vslider, 'pointerdown', () => vslider.classList.add('active'));
    on(vslider, 'input', () => {
      const v = Number(vslider.value);
      video.volume = v;
      video.muted = v === 0;
      if (v > 0) prefs.volume = v;
    });
    on(vslider, 'change', () => {
      vslider.classList.remove('active');
      vslider.blur();
      savePrefs();
      controllers.forEach((c) => { if (c.video !== video) c.applyPrefs(); });
    });
    on(speedBtn, 'click', () => (menu.classList.contains('open') ? closeMenu() : openMenu()));
    on(menu, 'click', (e) => {
      const opt = e.target.closest('.opt');
      if (!opt) return;
      setGlobalRate(Number(opt.dataset.rate));
      closeMenu();
      show();
    });
    on(bar, 'click', (e) => { if (!speedWrap.contains(e.target)) closeMenu(); });
    on(pipBtn, 'click', () => togglePip());
    on(fsBtn, 'click', () => toggleFullscreen());

    // --- hover tracking (the container also receives events from Instagram's layer inside it)
    const onPointer = () => { hovered = api; show(); };
    on(container, 'pointerenter', onPointer);
    on(container, 'pointermove', onPointer);
    on(container, 'pointerleave', () => {
      if (hovered === api) hovered = null;
      if (!dragging) hide();
    });
    on(bar, 'pointerenter', () => { overBar = true; });
    on(bar, 'pointerleave', () => { overBar = false; });

    // --- keep the UI in sync with the video
    for (const type of ['play', 'pause', 'ended', 'volumechange', 'ratechange', 'durationchange',
                        'loadedmetadata', 'progress', 'seeked', 'emptied']) {
      on(video, type, () => { if (shown) render(); });
    }
    on(video, 'play', () => { if (shown) { show(); loop(); } });
    // Instagram sometimes resets speed/volume when it (re)loads a video.
    on(video, 'loadedmetadata', applyPrefs);
    on(video, 'play', applyPrefs);

    // In fullscreen, clicks land on the <video> itself; don't let Instagram treat them as taps.
    for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup']) {
      on(video, type, (e) => { if (document.fullscreenElement === video) e.stopPropagation(); });
    }
    on(document, 'fullscreenchange', () => {
      if (document.fullscreenElement !== video) restoreFullscreenState();
      if (shown) render();
    });

    applyPrefs();

    function valid() {
      return host.isConnected && host.parentNode === container && container.contains(video);
    }

    function destroy() {
      hide();
      clearTimeout(toastTimer);
      cancelAnimationFrame(seekRaf);
      cleanups.forEach((fn) => fn());
      cleanups.length = 0;
      restoreFullscreenState();
      restoreInstagramButtons();
      host.remove();
      if (restorePosition && !container.querySelector('[data-igvc]')) restorePosition();
      if (hovered === api) hovered = null;
    }

    const api = {
      video, container, host,
      applyPrefs, togglePlay, toggleMute, toggleFullscreen, skip, flash, show, valid, destroy,
    };
    return api;
  }

  function setGlobalRate(rate) {
    prefs.rate = validRate(rate);
    savePrefs();
    controllers.forEach((c) => c.applyPrefs());
    if (hovered) hovered.flash(prefs.rate === 1 ? 'Normal speed' : `${prefs.rate}×`);
  }

  function stepRate(dir) {
    let i = SPEEDS.findIndex((s) => s >= prefs.rate - 1e-6);
    if (i === -1) i = SPEEDS.length - 1;
    i = Math.min(SPEEDS.length - 1, Math.max(0, i + dir));
    setGlobalRate(SPEEDS[i]);
  }

  // ---------------------------------------------------------------- find videos (now and later)

  function scan() {
    if (orphaned()) {
      teardown();
      return;
    }
    for (const video of document.querySelectorAll('video')) {
      let c = controllers.get(video);
      if (c && !c.valid()) {
        c.destroy();
        controllers.delete(video);
        c = null;
      }
      if (!c) {
        const container = findContainer(video);
        if (container) controllers.set(video, createController(video, container));
      }
    }
    for (const [video, c] of controllers) {
      if (!video.isConnected) {
        c.destroy();
        controllers.delete(video);
      }
    }
  }

  let scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => { scanQueued = false; scan(); }, 250);
  }

  const observer = new MutationObserver(queueScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const interval = setInterval(scan, 1500);   // safety net for layout changes the observer can't see
  const onMediaEvent = (e) => { if (e.target instanceof HTMLVideoElement) queueScan(); };
  document.addEventListener('play', onMediaEvent, true);
  document.addEventListener('loadeddata', onMediaEvent, true);

  // ---------------------------------------------------------------- keyboard (only while hovering a video)

  function onKeyDown(e) {
    const c = hovered;
    if (!c || !c.video.isConnected) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;

    let handled = true;
    switch (e.key) {
      case ' ':
      case 'k':
      case 'K': c.togglePlay(); c.flash(c.video.paused ? 'Paused' : 'Playing'); break;
      case 'j':
      case 'J':
      case 'ArrowLeft': c.skip(-SEEK_STEP); break;
      case 'l':
      case 'L':
      case 'ArrowRight': c.skip(SEEK_STEP); break;
      case 'm':
      case 'M': c.toggleMute(); c.flash(c.video.muted ? 'Muted' : 'Sound on'); break;
      case 'f':
      case 'F': c.toggleFullscreen(); break;
      case '<': stepRate(-1); break;
      case '>': stepRate(1); break;
      default: handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      c.show();
    }
  }
  window.addEventListener('keydown', onKeyDown, true);

  // ---------------------------------------------------------------- teardown (used when the script is re-injected)

  function teardown() {
    observer.disconnect();
    clearInterval(interval);
    document.removeEventListener('play', onMediaEvent, true);
    document.removeEventListener('loadeddata', onMediaEvent, true);
    window.removeEventListener('keydown', onKeyDown, true);
    controllers.forEach((c) => c.destroy());
    controllers.clear();
  }
  window.__igvc = { teardown, controllers, version: '2.0.0' };

  scan();
})();
