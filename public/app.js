/* Track Challenge — single-page app. No build step: plain JS, rendered with a tiny h() helper. */
(() => {
  'use strict';

  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TZ = 'America/Toronto';

  const state = {
    config: null, user: null, board: null, me: null, lastSave: null,
    route: null, introDone: false, cleanups: [],
    log: { mode: 'laps', laps: 0, km: '', day: null },
  };

  /* ================= helpers ================= */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    applyProps(el, props);
    appendKids(el, kids);
    return el;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function s(tag, props, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    applyProps(el, props);
    appendKids(el, kids);
    return el;
  }
  function applyProps(el, props) {
    if (!props) return;
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.setAttribute('class', v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && !(el instanceof SVGElement) && k !== 'list' && k !== 'form') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  function appendKids(el, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
  }
  const icon = (d, size = 20, sw = 2.2) =>
    s('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      ...[].concat(d).map((p) => s('path', { d: p })));
  const ICONS = {
    back: 'M15 18l-6-6 6-6',
    close: ['M6 6l12 12', 'M18 6L6 18'],
    chev: 'M9 6l6 6-6 6',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
    bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
    cal: ['M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M16 2v4M8 2v4M3 10h18'],
    trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'],
    share: ['M12 3v12', 'M8 7l4-4 4 4', 'M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7'],
    crown: 'M2 20h20L19 7l-5 6-2-9-2 9-5-6z',
    ticket: ['M15 5v2M15 11v2M15 17v2', 'M5 5h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4V7a2 2 0 0 1 2-2'],
  };

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && state.user) { state.user = null; go('#/signin', 'fade'); }
      const err = new Error(data.error || 'Something went wrong. Please try again.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg, ms = 2800) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), ms);
  }

  /** Let a bottom sheet be swiped down to close (like iOS). Scrolling lists inside it still scroll. */
  function swipeToClose(sheet, onClose) {
    const card = sheet.querySelector('.ask-card');
    const scrim = sheet.querySelector('.ask-scrim');
    card.prepend(h('span', { class: 'ask-grab', 'aria-hidden': 'true' }));
    let y0 = 0, t0 = 0, dy = 0, dragging = false, scroller = null;
    card.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      y0 = e.touches[0].clientY; t0 = e.timeStamp; dy = 0; dragging = false;
      scroller = e.target.closest('.rt-grid');
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
      const d = e.touches[0].clientY - y0;
      if (!dragging) {
        if (d < 6) return;                                     // only downward swipes
        if (scroller && scroller.scrollTop > 0) return;        // let the list scroll back up first
        dragging = true; y0 = e.touches[0].clientY;
        card.style.transition = 'none'; scrim.style.transition = 'none';
      }
      e.preventDefault();
      dy = Math.max(0, e.touches[0].clientY - y0);
      card.style.transform = `translateY(${dy}px)`;
      scrim.style.opacity = String(Math.max(0, 1 - dy / (card.offsetHeight * 1.2)));
    }, { passive: false });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      const fast = dy / Math.max(1, e.timeStamp - t0) > 0.6;
      card.style.transition = ''; scrim.style.transition = '';
      card.style.transform = ''; scrim.style.opacity = '';
      if (dy > Math.min(120, card.offsetHeight * 0.3) || (fast && dy > 30)) onClose();
    };
    card.addEventListener('touchend', end);
    card.addEventListener('touchcancel', end);
  }

  /** A small bottom sheet. Resolves 'main' (big button), 'alt' (text button) or false (tapped outside / Esc). */
  function askSheet({ title, body, main, alt }) {
    return new Promise((resolve) => {
      const close = (v) => {
        sheet.classList.remove('show');
        setTimeout(() => sheet.remove(), reduceMotion ? 0 : 260);
        document.removeEventListener('keydown', onKey);
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') close(false); };
      const keep = h('button', { class: 'btn btn-ink btn-block', type: 'button', onclick: () => close('main') }, main);
      const sheet = h('div', { class: 'ask', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'askTitle' },
        h('div', { class: 'ask-scrim', onclick: () => close(false) }),
        h('div', { class: 'ask-card' },
          h('h2', { id: 'askTitle', class: 'ask-title' }, title),
          h('p', { class: 'ask-body' }, body),
          keep,
          h('button', { class: 'btn btn-text btn-block ask-yes', type: 'button', onclick: () => close('alt') }, alt)));
      document.body.append(sheet);
      document.addEventListener('keydown', onKey);
      swipeToClose(sheet, () => close(false));
      requestAnimationFrame(() => { sheet.classList.add('show'); keep.focus(); });
    });
  }

  const km1 = (m) => (m / 1000).toFixed(1);
  const km2 = (m) => (m / 1000).toFixed(2);
  const kmUp = (m) => (Math.ceil(m / 100) / 10).toFixed(1); // gap rounded up so "0.3 km to pass" is always enough
  // Letters only, and whole characters (so emoji in a name never shows up as a broken box).
  const initials = (name) => (String(name || '').replace(/\./g, '').split(/\s+/).map((p) => (p.match(/[\p{L}\p{N}]/u) || [''])[0]).join('').slice(0, 2).toLocaleUpperCase() || '?');

  function todayLocal() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }
  function addDays(d, n) {
    const [y, m, dd] = d.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
  }
  const asUTC = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd, 12)); };
  const fmtDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => asUTC(d).toLocaleDateString('en-CA', { ...opts, timeZone: 'UTC' });
  function dayLabel(d) {
    const t = todayLocal();
    if (d === t) return 'Today';
    if (d === addDays(t, -1)) return 'Yesterday';
    return fmtDay(d);
  }
  function dateRangeText(cfg, upper = false) {
    const a = asUTC(cfg.startDate), b = asUTC(cfg.endDate);
    const mo = (x) => x.toLocaleDateString('en-CA', { month: 'short', timeZone: 'UTC' }).replace('.', '');
    const txt = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()
      ? `${mo(a)} ${a.getUTCDate()} – ${b.getUTCDate()}, ${b.getUTCFullYear()}`
      : `${mo(a)} ${a.getUTCDate()} – ${mo(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}`;
    return upper ? txt.toUpperCase() : txt;
  }
  const phaseNow = () => {
    const now = Date.now(), c = state.config;
    if (now < Date.parse(c.startAt)) return 'upcoming';
    if (now <= Date.parse(c.endAt)) return 'live';
    return 'ended';
  };
  const canLog = () => phaseNow() === 'live' || state.config.allowEarlyLogging;
  const hourLabel = (hr) => `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`;

  /** Animate a number from 0 (or `from`) to `to`. */
  function countUp(el, to, { from = 0, decimals = 1, duration = 900, prefix = '', suffix = '' } = {}) {
    if (reduceMotion) { el.textContent = prefix + to.toFixed(decimals) + suffix; return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      const txt = prefix + (from + (to - from) * e).toFixed(decimals) + suffix;
      if (txt !== el.textContent) el.textContent = txt;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  /** Run fn once the current screen has finished arriving (after the view transition). */
  function afterScreenIn(fn) {
    setTimeout(() => {
      const vt = state.vt;
      if (vt && vt.finished) vt.finished.then(() => setTimeout(fn, 40), () => fn());
      else setTimeout(fn, state.introDone ? 120 : 0);
    }, 0);
  }
  function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  /** Same little scale pop as bump(), via the Web Animations API (no forced reflow). */
  function pop(el) { if (!reduceMotion) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' }); }

  /* ---- Raffle: one entry for every full km of your total ---- */
  const entriesOf = (m) => Math.floor(m / 1000);
  const daysOf = (walks) => new Set(walks.map((w) => w.date)).size;
  const entriesText = (n) => `${n} raffle ${n === 1 ? 'entry' : 'entries'}`;
  const toNextEntry = (m) => ((1000 - (m % 1000)) / 1000).toFixed(1);
  /**
   * A red ticket pops out at (x, y) with confetti, then flies into `target`; `land` runs as it arrives.
   * Perf: one reusable element parked at the top-left; it moves only with transform/opacity
   * (compositor-only, no layout), its size is measured once, and a new flight finishes the last one.
   */
  const fly = { el: null, label: null, w: 0, h: 0, anim: null };
  function flyTicket(x, y, target, n, land) {
    if (reduceMotion || !target.isConnected) { land(); return; }
    if (fly.anim) fly.anim.finish();                     // quick taps: land the previous ticket now
    if (!fly.el) {
      fly.label = h('span', null, '');
      fly.el = h('div', { class: 'ticket-fly', 'aria-hidden': 'true' }, icon(ICONS.ticket, 20, 2.2), fly.label);
      fly.label.textContent = '+8';                      // widest likely label, so the size fits all
      document.body.append(fly.el);
      fly.w = fly.el.offsetWidth; fly.h = fly.el.offsetHeight;
    }
    fly.label.textContent = `+${n}`;
    const r = target.getBoundingClientRect();
    const x0 = x - fly.w / 2, y0 = y - fly.h / 2;
    const x1 = r.left + r.width / 2 - fly.w / 2, y1 = r.top + r.height / 2 - fly.h / 2;
    const at = (px, py, sc, rot) => `translate3d(${px}px, ${py}px, 0) scale(${sc}) rotate(${rot}deg)`;
    setTimeout(() => confetti(x, y), 110);               // burst as the ticket reaches full size
    const a = fly.anim = fly.el.animate([
      { transform: at(x0, y0, 0.5, -14), opacity: 0 },
      { transform: at(x0, y0, 1.15, 4), opacity: 1, offset: 0.1 },
      { transform: at(x0, y0, 1, 0), opacity: 1, offset: 0.45 },
      { transform: at(x1, y1, 0.3, 18), opacity: 0.4 },
    ], { duration: 1250, easing: 'cubic-bezier(.3,.7,.3,1)' });
    const done = () => { if (fly.anim === a) fly.anim = null; land(); };
    a.finished.then(done, done);
  }
  /** Ticket icon + count, used on Log a walk. */
  function entriesChip(onOpen) {
    const num = h('b', null, '–');
    const el = h('button', { class: 'entries-chip', type: 'button', 'aria-label': 'Raffle entries', onclick: onOpen }, icon(ICONS.ticket, 18, 2.2), num);
    return { el, num };
  }

  /** Which walk earned each ticket: walk in date order, one ticket each time the running total passes a full km. */
  function ticketsFrom(walks) {
    const sorted = [...walks].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    let total = 0;
    const tickets = [];
    for (const w of sorted) {
      const before = entriesOf(total);
      total += w.meters;
      for (let n = before + 1; n <= entriesOf(total); n++) tickets.push({ n, date: w.date });
    }
    return { tickets, total };
  }

  /** Bottom sheet listing your raffle tickets. `pendingMeters` = a walk being logged but not added yet. */
  async function openTickets(pendingMeters = 0) {
    let me = state.me;
    if (!me) { try { me = state.me = await api('/me'); } catch (e) { toast(e.message); return; } }
    const { tickets, total } = ticketsFrom(me.walks);
    const pending = entriesOf(total + pendingMeters) - entriesOf(total);
    const ticket = (n, sub, extra = '') => h('li', { class: `rt${extra}` }, h('span', { class: 'rt-no' }, `#${n}`), h('span', { class: 'rt-sub' }, sub));
    const items = [];
    for (let i = pending; i >= 1; i--) items.push(ticket(tickets.length + i, 'With these laps', ' pending'));
    for (let i = tickets.length - 1; i >= 0; i--) items.push(ticket(tickets[i].n, fmtDay(tickets[i].date, { month: 'short', day: 'numeric' })));
    const done = h('button', { class: 'btn btn-ink btn-block', type: 'button' }, 'Done');
    const sheet = h('div', { class: 'ask no-scrim', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tkTitle' },
      h('div', { class: 'ask-scrim' }),
      h('div', { class: 'ask-card tickets-card' },
        h('h2', { id: 'tkTitle', class: 'ask-title' }, 'Your Raffle Tickets'),
        h('p', { class: 'ask-body' }, '1 ticket for every full km.',
          h('span', { class: 'ask-note' }, `Drawn for a gift card after ${fmtDay(state.config.endDate, { month: 'short', day: 'numeric' })}`)),
        raffleRow(total + pendingMeters),
        items.length ? h('ol', { class: `rt-grid${items.length > 12 ? ' many' : ''}` }, items) : h('p', { class: 'raffle-line', style: 'padding:18px 0' }, 'Your first full km earns a ticket.'),
        done));
    const close = () => {
      sheet.classList.remove('show');
      setTimeout(() => sheet.remove(), reduceMotion ? 0 : 260);
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    done.addEventListener('click', close);
    sheet.firstChild.addEventListener('click', close);
    swipeToClose(sheet, close);
    document.body.append(sheet);
    document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => { sheet.classList.add('show'); done.focus({ preventScroll: true }); });
    state.cleanups.push(close);
  }

  /** First emoji in a name, kept whole (flags, skin tones, 👨‍👩‍👧 …), or ''. */
  const firstEmoji = (name) => {
    const s = String(name || '');
    if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s)) return '';
    const parts = window.Intl && Intl.Segmenter ? Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s), (x) => x.segment) : Array.from(s);
    return parts.find((g) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g)) || '';
  };

  function avatar(person, cls = '') {
    const emoji = firstEmoji(person.name);
    // With an emoji: first initial + the emoji ("R🏃"); otherwise the usual two initials.
    const el = h('span', { class: `avatar ${cls}${emoji ? ' emoji' : ''}`, 'aria-hidden': 'true' },
      emoji ? [initials(person.name).replace('?', '').slice(0, 1), h('span', { class: 'avatar-emoji' }, emoji)] : initials(person.name));
    if (person.picture) {
      const img = h('img', { src: person.picture, alt: '', referrerPolicy: 'no-referrer', loading: 'lazy' });
      img.addEventListener('load', () => { el.textContent = ''; el.append(img); });
    }
    return el;
  }

  /* ================= push ================= */
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const needsInstall = isIOS && !isStandalone;

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function ensurePush() {
    if (needsInstall) throw Object.assign(new Error('Add Track Challenge to your Home Screen first, then turn reminders on.'), { code: 'install' });
    if (!pushSupported) throw new Error('This browser can’t show reminders.');
    if (!state.config.vapidPublicKey) throw new Error('Reminders aren’t set up on the server yet.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications are blocked — allow them in your browser settings.');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(state.config.vapidPublicKey) }));
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    return true;
  }
  async function currentSubscription() {
    if (!pushSupported) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }

  /* ================= router + transitions ================= */
  const ORDER = { signin: 0, reminders: 1, home: 2, log: 3, me: 3, walker: 3, saved: 4 };
  const ROUTES = { signin: renderSignin, reminders: renderReminders, home: renderHome, log: renderLog, saved: renderSaved, me: renderMe, walker: renderWalker };

  let pendingDir = null;
  const confirmLeave = (unsaved) => askSheet({ title: 'Leave without adding?', body: `You haven’t added your ${unsaved} yet.`, main: 'Save Laps', alt: 'Discard Laps' });
  // What the leave sheet does: save, discard and go on, or (tapped outside) stay.
  const afterLeave = (choice, onDiscard) => {
    if (choice === 'main' && state.saveWalk) state.saveWalk();
    else if (choice === 'alt') { state.leaveGuard = null; onDiscard(); }
  };
  function go(hash, dir) {
    const unsaved = state.route === 'log' && !/log$/.test(hash) && state.leaveGuard && state.leaveGuard();
    if (unsaved) {
      confirmLeave(unsaved).then((c) => afterLeave(c, () => go(hash, dir)));
      return;
    }
    pendingDir = dir || null;
    if (location.hash === hash) show();
    else location.hash = hash;
  }

  function routeName() {
    const name = (location.hash.replace(/^#\/?/, '') || 'home').split('?')[0];
    return ROUTES[name] ? name : 'home';
  }

  function show() {
    let name = routeName();
    if (!state.user && name !== 'signin') { history.replaceState(null, '', '#/signin'); name = 'signin'; }
    if (state.user && name === 'signin') { history.replaceState(null, '', '#/home'); name = 'home'; }
    const prev = state.route;
    // Leaving Log a walk with laps or a distance entered but not added? Ask first.
    const unsaved = prev === 'log' && name !== 'log' && state.leaveGuard && state.leaveGuard();
    if (unsaved) {
      // Back button / swipe: put Log a walk back in history, then ask.
      const target = location.hash;
      pendingDir = null;
      history.pushState(null, '', '#/log');
      confirmLeave(unsaved).then((c) => afterLeave(c, () => go(target, 'down')));
      return;
    }
    let dir = pendingDir;
    if (!dir) {
      if (prev == null) dir = 'fade';
      else if (name === 'log' && (prev === 'home' || prev === 'me')) dir = 'up';
      else if (name === 'me' && prev === 'log') dir = 'down';
      else if (name === 'home' && (prev === 'log' || prev === 'saved')) dir = 'down';
      else dir = ORDER[name] >= ORDER[prev] ? 'fwd' : 'back';
    }
    if (name === prev && !pendingDir) dir = 'fade';
    pendingDir = null;

    state.cleanups.forEach((fn) => fn());
    state.cleanups = [];
    state.route = name;
    state.vt = null;
    const el = ROUTES[name]();
    document.title = { home: 'Track Challenge', log: 'Log Laps · Track Challenge', saved: 'Saved · Track Challenge', me: 'My Laps · Track Challenge', walker: `${(state.walker && state.walker.name) || 'Walker'} · Track Challenge`, reminders: 'Reminders · Track Challenge', signin: 'Track Challenge · Variety Village' }[name];

    const settled = () => el.classList.add('in');
    if (!state.introDone || reduceMotion || !$app.firstElementChild) {
      $app.replaceChildren(el); window.scrollTo(0, 0); settled();
      return;
    }
    state.vt = { finished: slide($app.firstElementChild, el, dir).then(settled) };
  }

  /* ---- iOS-style screen transitions, driven directly (no snapshots: both screens stay live). ---- */
  const IOS = 'cubic-bezier(.32,.72,0,1)';
  let running = null;
  function slide(oldEl, newEl, dir) {
    if (running) running.finish();               // a quick second tap jumps the last slide to its end
    const y = window.scrollY, vh = window.innerHeight;
    const shadowX = '-8px 0 24px -12px rgba(0,0,0,.3)', shadowY = '0 -12px 30px -14px rgba(0,0,0,.35)';
    $app.classList.add('sliding');
    $app.style.height = vh + 'px';
    Object.assign(oldEl.style, { position: 'absolute', top: -y + 'px', left: 0, right: 0, transformOrigin: `50% ${y + vh / 2}px` });
    Object.assign(newEl.style, { position: 'absolute', top: 0, left: 0, right: 0, transformOrigin: `50% ${vh / 2}px` });
    $app.append(newEl);
    window.scrollTo(0, 0);

    const T = { duration: 500, easing: IOS, fill: 'both' };
    const frames = {
      fwd:  [newEl, [{ transform: 'translateX(100%)' }, { transform: 'none' }], oldEl, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-30%)', opacity: 0.82 }], shadowX],
      back: [oldEl, [{ transform: 'none' }, { transform: 'translateX(100%)' }], newEl, [{ transform: 'translateX(-30%)', opacity: 0.82 }, { transform: 'none', opacity: 1 }], shadowX],
      up:   [newEl, [{ transform: 'translateY(100%)' }, { transform: 'none' }], oldEl, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.94)', opacity: 0.7 }], shadowY],
      down: [oldEl, [{ transform: 'none' }, { transform: 'translateY(100%)' }], newEl, [{ transform: 'scale(.94)', opacity: 0.7 }, { transform: 'none', opacity: 1 }], shadowY],
    };
    let anims;
    if (frames[dir]) {
      const [top, topKf, under, underKf, shadow] = frames[dir];
      top.style.zIndex = 2; top.style.boxShadow = shadow; under.style.zIndex = 1;
      anims = [top.animate(topKf, T), under.animate(underKf, T)];
    } else {
      oldEl.style.zIndex = 1; newEl.style.zIndex = 2;
      const F = { duration: 300, easing: 'ease', fill: 'both' };
      anims = [oldEl.animate([{ opacity: 1 }, { opacity: 0 }], F), newEl.animate([{ opacity: 0 }, { opacity: 1 }], F)];
    }
    let done = false;
    const cleanup = () => {
      if (done) return; done = true;
      anims.forEach((a) => a.cancel());
      oldEl.remove();
      newEl.removeAttribute('style');
      $app.classList.remove('sliding');
      $app.style.height = '';
      running = null;
    };
    const finished = Promise.all(anims.map((a) => a.finished)).catch(() => {}).then(cleanup);
    running = { finish: () => { anims.forEach((a) => { try { a.finish(); } catch (_) { /* ignore */ } }); cleanup(); } };
    return finished;
  }
  window.addEventListener('hashchange', show);

  /* ================= shared pieces ================= */
  function trackSvg({ peek = false } = {}) {
    const lanes = [[10, 90], [19, 81], [28, 72], [37, 63], [46, 54]];
    // Each lane has two strokes: the previous round's colour underneath, the current round drawing on top.
    const litPaths = [40.5, 31.5, 22.5, 13.5, 4.5].map((inset) => {
      const r = 90 - inset;
      const d = `M170 ${190 - inset} H240 A${r} ${r} 0 0 0 240 ${10 + inset} H100 A${r} ${r} 0 0 0 100 ${190 - inset} Z`;
      return s('g', { class: 't-lane-glow' }, s('path', { class: 't-base', d }), s('path', { class: 't-lit', pathLength: 100, d }));
    });
    const courts = [103, 150, 197].map((x) => [
      s('rect', { class: 't-court', x, y: 62, width: 40, height: 76 }),
      s('line', { class: 't-court', x1: x, y1: 100, x2: x + 40, y2: 100 }),
      s('circle', { class: 't-court', cx: x + 20, cy: 100, r: 6 }),
    ]);
    const base = s('svg', { class: 'track', viewBox: peek ? '0 0 340 112' : '0 0 340 200', role: 'img', 'aria-label': 'Top-down view of the Variety Village track' },
      s('rect', { class: 't-apron', x: 2, y: 2, width: 336, height: 196, rx: 98 }),
      lanes.map(([o, r], i) => s('rect', { class: i === 0 ? 't-surface' : 't-lane', x: o, y: o, width: 340 - 2 * o, height: 200 - 2 * o, rx: r })),
      s('rect', { class: 't-infield', x: 55, y: 55, width: 230, height: 90, rx: 45 }),
      courts,
      s('line', { class: 't-finish', x1: 170, y1: 145, x2: 170, y2: 190 }));
    if (peek) return base;
    // The lit lanes live on their own layer, so drawing them never repaints the static track underneath.
    return h('div', { class: 'track-stack' }, base, s('svg', { class: 'track track-lanes', viewBox: '0 0 340 200', 'aria-hidden': 'true' }, litPaths));
  }

  // Every 5 laps the track fills in a new colour instead of resetting.
  const ROUND_COLOURS = ['#FFFFFF', '#9E1217']; // white, deep red — alternating
  /* ---------- Confetti ----------
     One engine, run on a background thread (OffscreenCanvas + Worker) where the browser allows it,
     otherwise on the main thread. Paper pieces burst up, then flutter and tumble down for ~5 s. */
  function confettiEngine(scope) {
    // Each colour has a darker twin for the back of the paper; pieces are drawn in colour batches.
    const STYLES = ['#D42A2F', '#A82025', '#FFFFFF', '#D6D2CB', '#9E1217', '#7A0D11', '#121212', '#000000'];
    const PICK = [0, 2, 4, 2, 0, 6];                 // front-colour index per piece (back = index + 1)
    let cv, ctx, dpr = 1, W = 0, H = 0, bits = [], running = false, last = 0, box = null;
    const buckets = STYLES.map(() => []);
    const tick = scope.requestAnimationFrame ? (f) => scope.requestAnimationFrame(f) : (f) => setTimeout(() => f(performance.now()), 16);
    function size(w, h, d) { dpr = d; W = w; H = h; cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    scope.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'init') { cv = m.canvas; ctx = cv.getContext('2d'); size(m.w, m.h, m.dpr); }
      else if (m.type === 'resize') size(m.w, m.h, m.dpr);
      else if (m.type === 'burst') {
        for (let i = 0; i < m.count; i++) {
          const a = (-90 + (Math.random() * 2 - 1) * 58) * Math.PI / 180, v = 10 + Math.random() * 8;
          bits.push({
            x: m.x + (Math.random() - 0.5) * 30, y: m.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
            w: 8 + Math.random() * 6, h: 4 + Math.random() * 4,
            rot: Math.random() * 6.283, vr: (Math.random() - 0.5) * 0.25,
            tilt: Math.random() * 6.283, vt: 0.08 + Math.random() * 0.12,
            sway: Math.random() * 6.283, vs: 0.03 + Math.random() * 0.05,
            c: PICK[i % PICK.length], age: 0, life: 4200 + Math.random() * 1600,
          });
        }
        if (!running) { running = true; last = performance.now(); tick(frame); }
      }
    };
    function frame(now) {
      const dt = Math.min(48, now - last); last = now;
      const k = dt / 16.67, drag = Math.pow(0.97, k), grav = 0.17 * k, bottom = H + 40;
      // Clear only where confetti was last frame.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (box) ctx.clearRect(box[0] * dpr, box[1] * dpr, (box[2] - box[0]) * dpr, (box[3] - box[1]) * dpr);
      let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < bits.length; i++) {
        const b = bits[i];
        b.age += dt;
        if (b.age >= b.life || b.y > bottom) continue;
        bits[n++] = b;
        b.vx *= drag; b.vy = b.vy * drag + grav; if (b.vy > 1.9) b.vy = 1.9;
        b.sway += b.vs * k; b.tilt += b.vt * k; b.rot += b.vr * k;
        b.x += (b.vx + Math.sin(b.sway) * 1.1) * k; b.y += b.vy * k;
        const flip = Math.cos(b.tilt);
        b.f = flip;
        buckets[b.c + (flip < 0 ? 1 : 0)].push(b);
        if (b.x < x0) x0 = b.x; if (b.x > x1) x1 = b.x; if (b.y < y0) y0 = b.y; if (b.y > y1) y1 = b.y;
      }
      bits.length = n;
      for (let s = 0; s < buckets.length; s++) {
        const list = buckets[s];
        if (!list.length) continue;
        ctx.fillStyle = STYLES[s];
        for (let i = 0; i < list.length; i++) {
          const b = list[i], left = b.life - b.age;
          ctx.globalAlpha = left < 1100 ? left / 1100 : 1;
          const c = Math.cos(b.rot), sn = Math.sin(b.rot), f = b.f;
          ctx.setTransform(c * dpr, sn * dpr, -sn * f * dpr, c * f * dpr, b.x * dpr, b.y * dpr);
          ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        }
        list.length = 0;
      }
      ctx.globalAlpha = 1;
      box = n ? [Math.max(0, x0 - 12), Math.max(0, y0 - 12), Math.min(W, x1 + 12), Math.min(H, y1 + 12)] : null;
      if (n) tick(frame);
      else { running = false; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); scope.postMessage('idle'); }
    }
  }

  const confettiFx = { canvas: null, port: null };
  function confetti(x, y) {
    if (reduceMotion) return;
    const fx = confettiFx;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (!fx.port) {
      fx.canvas = h('canvas', { 'aria-hidden': 'true', style: `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;pointer-events:none;z-index:40;visibility:hidden` });
      document.body.append(fx.canvas);
      const onIdle = () => { fx.canvas.style.visibility = 'hidden'; };
      let worker = null;
      if (fx.canvas.transferControlToOffscreen && window.Worker) {
        try {
          const src = `(${confettiEngine.toString()})(self);`;
          worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
          const off = fx.canvas.transferControlToOffscreen();
          worker.postMessage({ type: 'init', canvas: off, w: innerWidth, h: innerHeight, dpr }, [off]);
          worker.onmessage = onIdle;
          fx.port = worker;
        } catch (_) { worker = null; }
      }
      if (!worker) {
        // Main-thread fallback: same engine, with a stand-in for the worker scope.
        const scope = { requestAnimationFrame: (f) => requestAnimationFrame(f), postMessage: onIdle };
        confettiEngine(scope);
        scope.onmessage({ data: { type: 'init', canvas: fx.canvas, w: innerWidth, h: innerHeight, dpr } });
        fx.port = { postMessage: (data) => scope.onmessage({ data }) };
      }
      addEventListener('resize', () => {
        fx.canvas.style.width = innerWidth + 'px'; fx.canvas.style.height = innerHeight + 'px';
        fx.port.postMessage({ type: 'resize', w: innerWidth, h: innerHeight, dpr: Math.min(1.5, window.devicePixelRatio || 1) });
      });
    }
    fx.canvas.style.visibility = 'visible';
    fx.port.postMessage({ type: 'burst', x, y, count: (navigator.hardwareConcurrency || 8) <= 4 ? 60 : 90 });
    if (navigator.vibrate) { try { navigator.vibrate(25); } catch (_) { /* ignore */ } }
  }

  function paintTrack(svg, laps) {
    // Finish any half-done "unwind" right away if the user taps again.
    if (svg._pending) { clearTimeout(svg._pendingT); const f = svg._pending; svg._pending = null; f(); }
    const colour = (r) => ROUND_COLOURS[r % ROUND_COLOURS.length];
    const round = laps === 0 ? 0 : Math.floor((laps - 1) / 5);
    const lit = laps === 0 ? 0 : ((laps - 1) % 5) + 1;
    const lanes = [...svg.querySelectorAll('.t-lane-glow')].map((g) => ({ base: g.firstChild, lap: g.lastChild }));
    const prev = svg._round;
    svg._round = round;

    // Steady state: previous round's colour underneath, current round drawing on top.
    const settle = (instant) => {
      if (instant) {
        // Invisible swap to the resting layers: no transitions may run.
        lanes.forEach(({ base, lap }, i) => {
          base.style.transition = 'none'; lap.style.transition = 'none';
          base.style.color = round > 0 ? colour(round - 1) : 'transparent';
          base.classList.toggle('on', round > 0);
          lap.style.color = colour(round);
          lap.classList.toggle('on', i < lit);
        });
        void svg.getBoundingClientRect();
        lanes.forEach(({ base, lap }) => { base.style.transition = ''; lap.style.transition = ''; });
        return;
      }
      lanes.forEach(({ base, lap }, i) => {
        base.style.color = round > 0 ? colour(round - 1) : 'transparent';
        base.classList.toggle('on', round > 0);
        lap.style.color = colour(round);
        lap.classList.toggle('on', i < lit);
      });
    };

    if (prev === undefined || prev === round) { settle(false); return round; }

    if (round > prev) {
      // Going up a round: the finished round becomes the base, new colour draws in on top.
      lanes.forEach(({ lap }) => { lap.style.transition = 'none'; lap.classList.remove('on'); });
      lanes.forEach(({ base }) => { base.style.color = colour(round - 1); base.classList.add('on'); });
      void svg.getBoundingClientRect();
      lanes.forEach(({ lap }, i) => { lap.style.transition = ''; lap.style.color = colour(round); lap.classList.toggle('on', i < lit); });
      return round;
    }

    // Going down a round: put the full older colour underneath, peel the newer colour away, then settle.
    lanes.forEach(({ base }) => { base.style.transition = 'none'; base.style.color = colour(round); base.classList.add('on'); });
    void svg.getBoundingClientRect();
    lanes.forEach(({ base, lap }) => { base.style.transition = ''; lap.classList.remove('on'); });
    svg._pending = () => settle(true);
    svg._pendingT = setTimeout(() => { const f = svg._pending; svg._pending = null; if (f) f(); }, 950);
    return round;
  }

  /** Split-flap number card: static halves plus two flaps that fold when the value changes. */
  function flipCard(v) {
    const el = h('div', { class: 'flip', 'aria-label': v },
      h('div', { class: 'flip-top' }, h('span', null, v)),
      h('div', { class: 'flip-bottom' }, h('span', null, v)));
    el._v = v;
    return el;
  }
  function setFlip(el, v, animate) {
    if (el._v === v) return;
    const old = el._v;
    el._v = v;
    el.setAttribute('aria-label', v);
    const top = el.children[0].firstChild, bottom = el.children[1].firstChild;
    el.querySelectorAll('.flap').forEach((n) => n.remove());
    bottom.textContent = old;
    top.textContent = v;
    if (!animate || reduceMotion) { bottom.textContent = v; return; }
    const ft = h('div', { class: 'flap flap-top' }, h('span', null, old));
    const fb = h('div', { class: 'flap flap-bottom' }, h('span', null, v));
    el.append(ft, fb);
    fb.addEventListener('animationend', () => { if (el._v === v) bottom.textContent = v; ft.remove(); fb.remove(); }, { once: true });
  }

  function countdownCard() {
    const cfg = state.config;
    const label = h('span', { class: 'countdown-label' });
    const pill = h('span', { class: 'pill-dark' });
    const units = ['Days', 'Hrs', 'Min', 'Sec'];
    // First visit: cards flip in from 00. After that, they open on the real numbers.
    const startVals = (() => {
      const ph0 = phaseNow();
      if (!state.flipSeen || ph0 === 'ended') return ['00', '00', '00', '00'];
      const sec = Math.floor(Math.max(0, (ph0 === 'upcoming' ? Date.parse(cfg.startAt) : Date.parse(cfg.endAt)) - Date.now()) / 1000);
      return [Math.floor(sec / 86400), Math.floor((sec % 86400) / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((n) => String(n).padStart(2, '0'));
    })();
    state.flipSeen = true;
    const nums = startVals.map((v) => flipCard(v));
    const digits = h('div', { class: 'digits', role: 'timer' }, units.map((u, i) => h('div', { class: 'digit' }, nums[i], h('span', { class: 'digit-unit' }, u.toUpperCase()))));
    const winner = h('div', { class: 'winner', hidden: true });
    const dateMain = h('span', { style: 'font-size:15px;font-weight:700' }, dateRangeText(cfg));
    const dateSub = h('span', { style: 'font-size:12px' });
    const card = h('section', { class: 'countdown', 'aria-label': 'Challenge countdown' },
      h('div', { class: 'countdown-top' }, label, pill),
      digits, winner,
      h('div', { class: 'date-row' }, icon(ICONS.cal, 22, 2), h('div', { style: 'display:flex;flex-direction:column;gap:1px' }, dateMain, dateSub)));

    const start = new Date(cfg.startAt), end = new Date(cfg.endAt);
    const dayFmt = (d) => d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: TZ });
    const timeFmt = (d) => d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(':00', '').replace(/\s?a\.m\./i, ' AM').replace(/\s?p\.m\./i, ' PM');
    let lastPhase = null;
    const tick = () => {
      const ph = phaseNow();
      if (ph !== lastPhase) {
        lastPhase = ph;
        label.textContent = ph === 'upcoming' ? 'Challenge starts in' : ph === 'live' ? 'Challenge ends in' : 'Challenge complete';
        pill.replaceChildren(...(ph === 'live' ? [h('span', { class: 'live-dot' }), 'Live'] : [ph === 'upcoming' ? 'Get ready' : 'Final']));
        dateSub.textContent = (ph === 'upcoming' ? `Starts ${dayFmt(start)}` : ph === 'live' ? `Ends ${dayFmt(end).replace(/^\w+,\s*/, '')}` : `Ended ${dayFmt(end).replace(/^\w+,\s*/, '')}`) + ` · ${cfg.venue}`;
        digits.hidden = ph === 'ended';
        winner.hidden = ph !== 'ended';
        if (ph === 'ended') {
          const top = state.board && state.board.standings[0];
          winner.textContent = top && top.meters > 0 ? `${top.name} wins with ${km1(top.meters)} km` : 'Thanks for taking part!';
        }
      }
      if (ph === 'ended' || !card.isConnected) return;
      const ms = Math.max(0, (ph === 'upcoming' ? start : end) - Date.now());
      const sec = Math.floor(ms / 1000);
      const vals = [Math.floor(sec / 86400), Math.floor((sec % 86400) / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((n) => String(n).padStart(2, '0'));
      vals.forEach((v, i) => setFlip(nums[i], v, card.isConnected));
    };
    tick();
    // Cards start at 00 and flip to the real numbers once the screen is in place.
    let iv;
    const startT = setTimeout(() => { tick(); iv = setInterval(tick, 1000); }, startVals[0] === '00' && startVals[3] === '00' ? 450 : 1000 - (Date.now() % 1000));
    state.cleanups.push(() => clearTimeout(startT));
    state.cleanups.push(() => clearInterval(iv));
    return card;
  }

  function brandHeader(right) {
    return h('header', { class: 'row' },
      h('div', { class: 'brand grow' },
        h('div', { class: 'logo-badge' }, h('img', { src: '/logo-small.png', alt: 'Variety Village' })),
        h('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
          h('span', { class: 'brand-sub' }, state.config.venue),
          h('span', { class: 'brand-title' }, 'Track Challenge'))),
      right);
  }

  function pageHeader(title, backTo, right, sheet = false) {
    return h('header', { class: 'page-head' },
      h('a', { href: backTo, class: 'icon-btn', 'aria-label': sheet ? 'Close' : 'Back', onclick: (e) => { e.preventDefault(); go(backTo, sheet ? 'down' : 'back'); } }, icon(sheet ? ICONS.close : ICONS.back)),
      h('h1', { class: 'page-title grow' }, title),
      right);
  }

  /* ================= SIGN IN ================= */
  function renderSignin() {
    const cfg = state.config;
    const btnSlot = h('div', { class: 'gbtn' });
    const err = h('p', { class: 'muted', style: 'text-align:center;font-size:13px;margin:0', hidden: true });
    const ph = phaseNow();
    const daysTo = (iso) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));
    const when = ph === 'upcoming' ? `Starts in ${daysTo(cfg.startAt)} days` : ph === 'live' ? `Happening now · ${daysTo(cfg.endAt)} days left` : 'The challenge is over — see the results';

    const afterLogin = (user) => {
      state.user = user;
      state.board = null;
      go(user.onboarded || phaseNow() === 'ended' ? '#/home' : '#/reminders', 'fwd');
    };

    if (cfg.googleClientId) {
      loadGoogle().then(() => {
        google.accounts.id.initialize({
          client_id: cfg.googleClientId,
          callback: async ({ credential }) => {
            try { afterLogin((await api('/auth/google', { method: 'POST', body: { credential } })).user); }
            catch (e) { err.textContent = e.message; err.hidden = false; }
          },
          auto_select: true, cancel_on_tap_outside: true, itp_support: true,
        });
        google.accounts.id.renderButton(btnSlot, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: Math.min(340, (btnSlot.clientWidth || 320)) });
        google.accounts.id.prompt();
      }).catch(() => { err.textContent = 'Couldn’t load Google sign-in. Check your connection.'; err.hidden = false; });
    } else if (cfg.nameLogin) {
      const input = h('input', { id: 'nameInput', type: 'text', placeholder: 'First and last name', autocomplete: 'name', autocapitalize: 'words', enterKeyHint: 'go', maxLength: 40, required: true });
      const go_ = h('button', { class: 'btn btn-red', type: 'submit' }, 'Continue');
      btnSlot.append(h('form', { class: 'name-login', onsubmit: async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        go_.disabled = true;
        go_.replaceChildren(h('span', { class: 'spinner' }));
        try {
          const res = await api('/auth/name', { method: 'POST', body: { name } });
          if (res.existing) toast(`Welcome back, ${res.user.name.split(' ')[0]}`);
          afterLogin(res.user);
        } catch (ex) { toast(ex.message); go_.disabled = false; go_.replaceChildren('Continue'); }
      } },
        h('label', { for: 'nameInput', class: 'label' }, 'Your name'),
        h('div', { class: 'name-row' }, input, go_)));
    } else {
      err.textContent = 'Sign-in isn’t configured yet.';
      err.hidden = false;
    }

    return h('div', { class: 'screen' },
      h('div', { class: 'signin' },
        h('div', { class: 'signin-hero stagger' },
          h('div', { class: 'signin-logo' }, h('img', { src: '/logo-square.png', alt: 'Variety Village' })),
          h('h1', null, 'Track', h('br'), 'Challenge'),
          h('span', { class: 'date-pill' }, dateRangeText(cfg, true)),
          h('p', { style: 'margin:0;font-size:15px;line-height:1.5;color:var(--soft);max-width:310px' }, `Walk or run the ${cfg.venue} track all ${asUTC(cfg.startDate).toLocaleDateString('en-CA', { month: 'long', timeZone: 'UTC' })}. Log your laps and climb the leaderboard.`)),
        h('div', { class: 'signin-track' }, trackSvg()),
        h('div', { class: 'signin-panel' },
          h('span', { style: 'text-align:center;font-size:14px;font-weight:600' }, when),
          btnSlot, err,
          h('span', { class: 'muted', style: 'text-align:center;font-size:12px;white-space:nowrap' }, 'The leaderboard shows first name + last initial.'))));
  }

  let googleLoading;
  function loadGoogle() {
    if (window.google && google.accounts) return Promise.resolve();
    googleLoading = googleLoading || new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client';
      sc.async = true; sc.onload = res; sc.onerror = rej;
      document.head.append(sc);
    });
    return googleLoading;
  }

  /* ================= REMINDERS (onboarding) ================= */
  function renderReminders() {
    const u = state.user;
    let hour = [8, 12, 18].includes(u.reminderHour) ? u.reminderHour : 18;
    const first = (u.name || '').split(' ')[0];
    const samples = () => [
      { when: `Daily · ${hourLabel(hour)}`, title: 'You’re #4 · 12.4 km', body: '1.0 km to pass Dana. 🎟 12 raffle entries' },
    ];
    const list = h('div', { style: 'display:flex;flex-direction:column;gap:10px' });
    const drawSamples = (animate) => list.replaceChildren(...samples().map((n, i) =>
      h('div', { class: 'notif', style: animate ? `--i:${i}` : 'animation:none' },
        h('div', { class: 'logo-badge' }, h('img', { src: '/logo-small.png', alt: '' })),
        h('div', { class: 'grow', style: 'display:flex;flex-direction:column;gap:2px' },
          h('div', { style: 'display:flex;justify-content:space-between;font-size:12px;color:var(--muted)' }, h('span', { style: 'font-weight:600' }, 'TRACK CHALLENGE'), h('span', null, n.when)),
          h('span', { style: 'font-size:14px;font-weight:700' }, n.title),
          h('span', { style: 'font-size:14px;line-height:1.35;color:var(--soft)' }, n.body)))));
    drawSamples(true);

    const timeBtns = [8, 12, 18].map((hr) => h('button', { type: 'button', 'aria-pressed': String(hr === hour), onclick: () => {
      hour = hr; timeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String([8, 12, 18][i] === hour))); drawSamples(false);
    } }, hourLabel(hr)));

    const primary = h('button', { class: 'btn btn-red btn-block cta', type: 'button' }, needsInstall ? 'Continue' : 'Turn On Reminders');
    const finish = async (body) => {
      try { state.user = (await api('/me/settings', { method: 'PATCH', body: { ...body, reminderHour: hour, onboarded: true } })).user; } catch (e) { toast(e.message); }
      go('#/home', 'fade');
    };
    primary.addEventListener('click', async () => {
      if (needsInstall) { toast('Once it’s on your Home Screen, turn reminders on in My walks.', 4000); return finish({ remindersOn: true }); }
      primary.disabled = true;
      primary.replaceChildren(h('span', { class: 'spinner' }));
      try { await ensurePush(); toast('Reminders are on.'); await finish({ remindersOn: true }); }
      catch (e) { toast(e.message, 4000); primary.disabled = false; primary.replaceChildren('Turn On Reminders'); }
    });

    return h('div', { class: 'screen' },
      h('div', { class: 'body', style: 'padding-top:calc(28px + var(--safe-top))' },
        h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
          h('h1', { class: 'display', style: 'margin:0;font-size:40px' }, first ? `${first}, want a daily nudge?` : 'Want a daily nudge?'),
          h('p', { style: 'margin:0;font-size:15px;line-height:1.45;color:var(--soft)' }, 'One reminder a day while the challenge is on, with where you stand. Plus one when it ends.')),
        list,
        h('div', { style: 'display:flex;flex-direction:column;gap:12px' }, h('span', { class: 'label' }, 'Remind me at'), h('div', { class: 'times' }, timeBtns)),
        needsInstall && installHint(),
        h('div', { class: 'grow' }),
        h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
          primary,
          h('button', { class: 'btn btn-text', type: 'button', onclick: () => finish({ remindersOn: false }) }, 'Not Now'))));
  }

  function installHint() {
    return h('div', { class: 'notice' }, icon(ICONS.share, 22, 2),
      h('span', null, h('strong', { style: 'color:var(--ink)' }, 'On iPhone: '), 'tap the Share button, then “Add to Home Screen”.',
        h('span', { style: 'display:block;white-space:nowrap;margin-top:2px' }, 'Open it from there to get reminders.')));
  }

  /* ================= HOME ================= */
  async function loadBoard() {
    const b = await api('/leaderboard');
    state.board = b;
    return b;
  }

  function renderHome() {
    const cfg = state.config;
    const standingSlot = h('div');
    const boardSlot = h('section', { 'aria-label': 'Leaderboard', style: 'display:flex;flex-direction:column;gap:12px' });
    const me = state.user;

    const meBtn = h('a', { href: '#/me', class: 'icon-btn', 'aria-label': 'My Laps and settings', style: 'padding:0;overflow:hidden', onclick: (e) => { e.preventDefault(); go('#/me', 'fwd'); } },
      avatar({ name: me.name, picture: me.picture }, 'lg'));

    const ended = phaseNow() === 'ended';
    const logBtn = h('a', { href: '#/log', class: 'btn btn-red cta', style: 'flex:2', onclick: (e) => { e.preventDefault(); if (canLog()) openLog(); else toast(`Logging opens ${fmtDay(cfg.startDate, { month: 'short', day: 'numeric' })}. See you at the track!`); } },
      icon(ICONS.plus, 20, 2.6), canLog() ? 'Log Laps' : `Opens ${fmtDay(cfg.startDate, { month: 'short', day: 'numeric' })}`);
    if (!canLog()) logBtn.style.opacity = '.55';
    const bar = h('nav', { class: 'bar', 'aria-label': 'Actions' },
      !ended && logBtn,
      h('a', { href: '#/me', class: 'btn btn-outline', style: 'flex:1', onclick: (e) => { e.preventDefault(); go('#/me', 'fwd'); } }, 'My Laps'));

    let firstFill = true;
    let lastJson = '';
    const fill = (b) => {
      const json = JSON.stringify(b);
      if (json === lastJson) return;
      lastJson = json;
      const animate = firstFill;
      firstFill = false;
      if (phaseNow() === 'ended') { fillFinal(b, standingSlot, boardSlot, animate); return; }
      standingSlot.replaceChildren(standingCard(b.me, animate, b));
      boardSlot.replaceChildren(...boardSection(b, animate));
    };

    // Instant paint from cache, then refresh.
    if (state.board) fill(state.board);
    else boardSlot.replaceChildren(...[0, 1, 2, 3, 4].map(() => h('div', { class: 'skel', style: 'height:58px' })));
    const refresh = () => loadBoard().then(fill).catch((e) => { if (e.status !== 401) toast(e.message); });
    refresh();
    const iv = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 45000);
    const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVis);
    state.cleanups.push(() => { clearInterval(iv); document.removeEventListener('visibilitychange', onVis); });

    return h('div', { class: 'screen' },
      h('div', { class: 'body' }, brandHeader(meBtn), countdownCard(), standingSlot, boardSlot),
      bar);
  }

  function standingCard(pos, animate, board) {
    if (!pos) return h('div');
    if (pos.meters === 0 && canLog()) {
      // Empty state: no walks yet — invite the first one.
      state.shownMeters = 0;
      const others = board ? board.walkers : 0;
      const nudge = others > 0
        ? `${others} ${others === 1 ? 'person has' : 'people have'} logged ${km1(board.totalMeters)} km.`
        : 'Nobody’s on the board yet. Your first lap puts you in first.';
      // The whole card opens Log Laps; the red row just says so.
      return h('a', { href: '#/log', class: 'card first-walk standing-link', 'aria-label': `Your first lap awaits. ${nudge} Log your first laps`, onclick: (e) => { e.preventDefault(); openLog(); } },
        h('div', { class: 'first-walk-art', 'aria-hidden': 'true' }, trackSvg({ peek: true })),
        h('div', { class: 'first-walk-body' },
          h('span', { class: 'label' }, 'Your standing'),
          h('h2', { class: 'first-walk-title' }, 'Your first lap awaits'),
          h('p', { class: 'first-walk-text' }, nudge),
          h('span', { class: 'first-walk-cta', 'aria-hidden': 'true' }, 'Log your first laps', icon(ICONS.arrow, 18, 2.4))));
    }
    if (phaseNow() === 'upcoming') {
      state.shownMeters = 0;
      return h('section', { class: 'card standing', 'aria-label': 'Your status' },
        h('span', { class: 'label' }, 'You’re in'),
        h('span', { class: 'standing-big none' }, 'Ready to go'),
        h('div', { class: 'chase plain' }, h('span', null,
          h('b', { class: 'chase-lead' }, `Starts ${fmtDay(state.config.startDate)}.`), h('br'),
          'Laps and the leaderboard start then.')));
    }
    const from = state.shownMeters != null ? state.shownMeters : 0;
    const kmEl = h('span', null, km1(animate ? from : pos.meters));
    let chase;
    if (pos.meters === 0) chase = canLog() ? 'Log your first laps to get on the board.' : 'You’re in! Logging opens on day one.';
    else if (pos.ahead) chase = `${kmUp(pos.ahead.gapMeters + 1)} km to pass ${pos.ahead.name} for #${pos.ahead.rank}`;
    else chase = 'You’re in first place — keep it up!';
    const laps = Math.round(pos.meters / state.config.lapMeters);
    const card = h('a', { href: '#/me', class: 'card standing standing-link', 'aria-label': `Your standing: #${pos.rank} of ${pos.total}, ${km1(pos.meters)} km. Open My Laps`, onclick: (e) => { e.preventDefault(); go('#/me', 'fwd'); } },
      h('span', { class: 'standing-chev', 'aria-hidden': 'true' }, icon(ICONS.chev, 18, 2.4)),
      h('div', { style: 'display:flex;align-items:flex-end;justify-content:space-between;gap:12px' },
        h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
          h('span', { class: 'label' }, 'Your standing'),
          pos.meters > 0 ? h('span', { class: 'standing-big' }, `#${pos.rank}`, h('small', null, ` of ${pos.total}`)) : h('span', { class: 'standing-big none' }, 'Not ranked yet')),
        h('div', { style: 'display:flex;flex-direction:column;align-items:flex-end' },
          h('span', { class: 'standing-km' }, kmEl, ' km'),
          h('span', { class: 'muted', style: 'font-size:13px' }, `≈ ${laps} laps · ${pos.walks} ${pos.walks === 1 ? 'day' : 'days'}`))),
      h('div', { class: 'chase' }, chase),
      pos.meters > 0 && raffleRow(pos.meters, () => openTickets()));
    if (animate && from !== pos.meters) afterScreenIn(() => countUp(kmEl, pos.meters / 1000, { from: from / 1000, duration: from ? 1100 : 1000 }));
    else kmEl.textContent = km1(pos.meters);
    state.shownMeters = pos.meters;
    return card;
  }

  /** Ticket count with progress to the next entry. */
  function raffleRow(m, onOpen) {
    const n = entriesOf(m), over = phaseNow() === 'ended';
    const tap = onOpen ? {
      role: 'button', tabindex: '0', 'aria-label': `${entriesText(n)}. See your raffle tickets`,
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); onOpen(); },
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpen(); } },
    } : {};
    return h('div', { class: `raffle-row${onOpen ? ' tappable' : ''}`, ...tap },
      h('div', { class: 'raffle-top' }, icon(ICONS.ticket, 18, 2.2),
        h('span', { class: 'grow' }, h('b', null, `${n} Raffle ${n === 1 ? 'Entry' : 'Entries'}`)),
        !over && h('span', { class: 'muted', style: 'font-size:13px' }, `next in ${toNextEntry(m)} km`)),
      !over && h('div', { class: 'raffle-bar' }, h('i', { style: `width:${(m % 1000) / 10}%` })));
  }

  /** A leaderboard row that opens that walker's page (or My walks for you). */
  function openLog() {
    state.logFrom = state.route === 'me' ? 'me' : 'home';
    go('#/log', 'up');
  }

  function rowLink(p, props, ...kids) {
    const isMe = p.me || (state.user && p.id === state.user.id);
    const a = h('a', {
      href: isMe ? '#/me' : '#/walker', class: props.class, style: props.style,
      'aria-label': `${isMe ? 'You' : p.name}, rank ${p.rank}, ${km1(p.meters)} km. ${isMe ? 'Open My Laps' : 'See their laps'}`,
      onclick: (e) => { e.preventDefault(); openWalker(p); },
    }, ...kids, h('span', { class: 'lb-chev', 'aria-hidden': 'true' }, icon(ICONS.chev, 16, 2.4)));
    return h('li', null, a);
  }
  function openWalker(p) {
    if (p.me || (state.user && p.id === state.user.id)) { go('#/me', 'fwd'); return; }
    state.walker = { id: p.id, name: p.name, picture: p.picture, rank: p.rank, meters: p.meters };
    state.walkerFrom = state.route || 'home';
    go('#/walker', 'fwd');
  }

  function boardSection(b, animate) {
    const top = b.standings[0] ? b.standings[0].meters : 0;
    if (phaseNow() === 'upcoming') {
      // Before the start: just who's in — no ranks or distances yet.
      const n = b.standings.length;
      const head = h('div', { class: 'board-head' },
        h('h2', null, 'Participants'),
        h('span', { class: 'muted' }, `${n} signed up`));
      if (!n) return [head, h('div', { class: 'empty' }, 'No one has signed up yet.')];
      const sorted = [...b.standings].sort((a, z) => (z.me ? 1 : 0) - (a.me ? 1 : 0) || a.name.localeCompare(z.name));
      return [head, h('ol', { class: 'board' }, sorted.map((r, i) => h('li', null,
        h('div', { class: `lb-row${r.me ? ' me' : ''}`, style: animate ? `--i:${Math.min(i, 14)}` : 'animation:none' },
          avatar(r),
          h('div', { class: 'grow lb-name' }, r.me ? `${r.name} (you)` : r.name)))))];
    }
    const head = h('div', { class: 'board-head' },
      h('h2', null, 'Leaderboard'),
      h('span', { class: 'muted', style: 'font-size:12px' }, `${b.walkers} ${b.walkers === 1 ? 'walker' : 'walkers'} · ${km1(b.totalMeters)} km together`));
    if (!b.standings.length) return [head, h('div', { class: 'empty' }, 'No one’s on the board yet.')];
    const items = b.standings.map((r, i) => {
      const bar = h('i');
      const li = rowLink(r, { class: `lb-row${r.me ? ' me' : ''}`, style: animate ? `--i:${Math.min(i, 14)}` : 'animation:none' },
        h('span', { class: `lb-rank${r.rank <= 3 && r.meters > 0 ? ' podium' : ''}` }, r.rank),
        avatar(r),
        h('div', { class: 'grow' }, h('div', { class: 'lb-name' }, r.me ? `${r.name} (you)` : r.name), h('div', { class: 'lb-bar' }, bar)),
        h('div', { class: 'lb-km' }, h('b', null, km1(r.meters)), h('span', null, 'km')));
      const pct = top > 0 ? Math.max(r.meters > 0 ? 3 : 0, (r.meters / top) * 100) : 0;
      bar.style.width = pct + '%';
      if (animate && !reduceMotion) afterScreenIn(() => bar.classList.add('on'));
      else { bar.style.transition = 'none'; bar.classList.add('on'); }
      return li;
    });
    return [head, h('ol', { class: 'board' }, items)];
  }

  function fillFinal(b, standingSlot, boardSlot, animate) {
    const [p1, p2, p3] = b.standings;
    const pod = (p, place, height, bg) => p ? h('a', { class: 'pod', href: '#/walker', 'aria-label': `${p.name}, ${place === 1 ? 'first' : place === 2 ? 'second' : 'third'} place, ${km1(p.meters)} km`, onclick: (e) => { e.preventDefault(); openWalker(p); } },
      place === 1 && s('svg', { width: 28, height: 22, viewBox: '0 0 28 22', 'aria-hidden': 'true' }, s('path', { d: 'M2 20h24L23 6l-5 6-4-10-4 10-5-6z', fill: 'var(--red)' })),
      avatar(p, 'lg'),
      h('span', { class: 'pod-name' }, p.name),
      h('span', { class: 'muted', style: 'font-size:13px' }, `${km1(p.meters)} km`),
      h('div', { class: 'pod-block', style: `height:${height}px;background:${bg};font-size:${place === 1 ? 52 : 40}px;${animate ? '' : 'animation:none'}` }, place)) : h('div');
    const me = b.me;
    const win = document.querySelector('.winner');
    if (win) win.textContent = p1 && p1.meters > 0 ? `${p1.name} wins with ${km1(p1.meters)} km` : 'Thanks for taking part!';
    standingSlot.replaceChildren(
      h('div', { class: 'card', style: 'padding:0;overflow:hidden' },
        h('div', { class: 'podium-grid' }, pod(p2, 2, 84, 'var(--ink)'), pod(p1, 1, 118, 'var(--red)'), pod(p3, 3, 62, 'var(--muted)'))),
      me && me.meters > 0 ? h('div', { class: 'rank-card', style: 'margin-top:16px;animation-delay:.3s' },
        h('div', { style: 'display:flex;flex-direction:column;gap:2px' }, h('span', { class: 'label', style: 'color:#D6D3D1' }, 'You finished'), h('span', { style: 'font-size:14px' }, `${km1(me.meters)} km · ${me.walks} walks`)),
        h('span', { class: 'rank-to', style: 'animation-delay:.6s' }, `#${me.rank}`)) : null);
    const items = b.standings.slice(3).map((r, i) => rowLink(r, { class: `lb-row${r.me ? ' me' : ''}`, style: animate ? `--i:${Math.min(i, 14)}` : 'animation:none' },
      h('span', { class: 'lb-rank' }, r.rank), avatar(r), h('div', { class: 'grow lb-name' }, r.name), h('div', { class: 'lb-km' }, h('b', null, km1(r.meters)), h('span', null, 'km'))));
    boardSlot.replaceChildren(
      h('div', { class: 'board-head' }, h('h2', null, 'Everyone'), h('span', { class: 'muted', style: 'font-size:12px' }, `${b.walkers} ${b.walkers === 1 ? 'person' : 'people'} · ${km1(b.totalMeters)} km together`)),
      items.length ? h('ol', { class: 'board' }, items) : null);
  }

  /* ================= LOG A WALK ================= */
  function renderLog() {
    const cfg = state.config;
    // Always start fresh (0 laps, today) — unless Undo just brought the last entry back to fix.
    const prefilled = !!(state.logPrefill && state.logPrefill.laps);
    state.log = { mode: 'laps', laps: 0, km: '', day: null, ...(state.logPrefill || {}) };
    state.logPrefill = null;
    const L = state.log;
    const today = todayLocal();
    const earliest = cfg.allowEarlyLogging ? addDays(today, -60) : cfg.startDate;
    const latest = today < cfg.endDate ? today : cfg.endDate;
    if (!L.day || L.day < earliest || L.day > latest) L.day = latest;
    const yesterday = addDays(today, -1);

    // --- raffle entries: your total so far + this walk
    const chip = entriesChip(() => openTickets(meters()));
    let baseMeters = state.me ? state.me.position && state.me.position.meters : state.board && state.board.me ? state.board.me.meters : null;
    let shownEntries = null;
    const syncEntries = (how) => {
      if (baseMeters == null) return;
      const n = entriesOf(baseMeters + meters());
      const prev = shownEntries;
      shownEntries = n;
      chip.el.setAttribute('aria-label', entriesText(n));
      if (prev == null || n <= prev || how === 'quiet') { chip.num.textContent = n; return false; }
      if (how === 'fly') {
        setTimeout(() => {
          if (!track.isConnected) { chip.num.textContent = shownEntries; return; }
          const tr = track.getBoundingClientRect();
          flyTicket(tr.left + tr.width / 2, tr.top + tr.height / 2, chip.el, n - prev, () => { chip.num.textContent = shownEntries; pop(chip.el); });
        }, 420);
      } else {
        chip.num.textContent = n; bump(chip.el);
        const r = chip.el.getBoundingClientRect();
        confetti(r.left + r.width / 2, r.top + r.height / 2);
      }
      return true;
    };
    if (baseMeters == null) api('/me').then((d) => { state.me = d; baseMeters = d.position ? d.position.meters : 0; syncEntries('quiet'); }).catch(() => {});

    // --- day chips
    const dateInput = h('input', { type: 'date', min: earliest, max: latest, 'aria-label': 'Pick a day' });
    const pickChip = h('label', { class: 'chip date-chip', style: 'display:inline-flex;align-items:center;gap:6px' }, icon(ICONS.cal, 16, 2), h('span'), dateInput);
    const todayChip = h('button', { class: 'chip', type: 'button', disabled: today > latest || today < earliest }, 'Today');
    const yChip = h('button', { class: 'chip', type: 'button', disabled: yesterday < earliest || yesterday > latest }, 'Yesterday');
    const syncDays = () => {
      todayChip.setAttribute('aria-pressed', String(L.day === today));
      yChip.setAttribute('aria-pressed', String(L.day === yesterday));
      const custom = L.day !== today && L.day !== yesterday;
      pickChip.setAttribute('aria-pressed', String(custom));
      pickChip.querySelector('span').textContent = custom ? fmtDay(L.day) : 'Pick a day';
      dateInput.value = L.day;
      syncCta();
    };
    todayChip.addEventListener('click', () => { L.day = today; syncDays(); });
    yChip.addEventListener('click', () => { L.day = yesterday; syncDays(); });
    dateInput.addEventListener('change', () => { if (dateInput.value >= earliest && dateInput.value <= latest) L.day = dateInput.value; syncDays(); });

    // --- mode toggle with sliding pill
    const lapsTab = h('button', { type: 'button' }, 'Laps');
    const kmTab = h('button', { type: 'button' }, 'Distance');
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Log by laps or distance' }, h('span', { class: 'seg-ind', 'aria-hidden': 'true' }), lapsTab, kmTab);

    // --- laps pane
    const track = trackSvg();
    const trackHint = h('span', { class: 'hint' }, `Each lap is ${cfg.lapMeters}m`);
    const lapNum = h('span', { class: 'big-num', 'aria-live': 'polite' }, '0');
    const lapSub = h('span', { class: 'muted', style: 'font-size:14px' });
    const setLaps = (n, quiet) => {
      const prev = L.laps;
      L.laps = Math.max(0, Math.min(250, n));
      lapNum.textContent = L.laps;
      bump(lapNum);
      lapSub.textContent = `laps · ${km2(L.laps * cfg.lapMeters)} km`;
      paintTrack(track, L.laps);
      syncEntries(quiet ? 'quiet' : 'fly');
      syncCta();
    };
    const lapsPane = h('div', { class: 'pane' },
      h('div', { class: 'track-card' }, track, trackHint),
      h('div', { class: 'stepper' },
        h('button', { class: 'round', type: 'button', 'aria-label': 'Remove a lap', onclick: () => setLaps(L.laps - 1) }, icon(ICONS.minus, 24, 2.6)),
        h('div', { style: 'display:flex;flex-direction:column;align-items:center' }, lapNum, lapSub),
        h('button', { class: 'round red', type: 'button', 'aria-label': 'Add a lap', onclick: () => setLaps(L.laps + 1) }, icon(ICONS.plus, 24, 2.6))),
      h('div', { class: 'quick', style: 'grid-template-columns:repeat(3,minmax(0,1fr))' },
        [5, 10, 25].map((n) => h('button', { type: 'button', onclick: () => setLaps(L.laps + n) }, `+${n}`))));

    // --- distance pane
    const kmInput = h('input', { class: 'km-input', id: 'kmInput', inputMode: 'decimal', autocomplete: 'off', placeholder: '0.0', value: L.km });
    const kmHint = h('span', { class: 'muted', style: 'font-size:14px' });
    const kmVal = () => { const n = parseFloat(String(L.km).replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
    const setKm = (v, fromInput) => {
      L.km = fromInput ? v : String(Math.max(0, Math.round(v * 10) / 10));
      if (!fromInput) { kmInput.value = L.km; bump(kmInput); }
      kmHint.textContent = `≈ ${Math.round((kmVal() * 1000) / cfg.lapMeters)} laps of the track`;
      syncCta();
      syncEntries('bump');
    };
    kmInput.addEventListener('input', () => setKm(kmInput.value.replace(/[^\d.,]/g, ''), true));
    const kmPane = h('div', { class: 'pane' },
      h('div', { class: 'km-card' },
        h('label', { for: 'kmInput', class: 'label' }, 'Distance'),
        h('div', { style: 'display:flex;align-items:baseline;gap:6px' }, kmInput, h('span', { class: 'display', style: 'font-size:32px' }, 'km')),
        kmHint),
      h('div', { style: 'display:flex;justify-content:center;gap:16px' },
        h('button', { class: 'round', type: 'button', 'aria-label': 'Less 0.1 km', style: 'font-size:16px;font-weight:700', onclick: () => setKm(kmVal() - 0.1) }, '−0.1'),
        h('button', { class: 'round red', type: 'button', 'aria-label': 'More 0.1 km', style: 'font-size:16px;font-weight:700', onclick: () => setKm(kmVal() + 0.1) }, '+0.1')),
      h('div', { class: 'quick', style: 'grid-template-columns:repeat(4,minmax(0,1fr))' },
        [1, 2, 3, 5].map((k) => h('button', { type: 'button', onclick: () => setKm(k) }, `${k} km`))));

    const setMode = (m) => {
      if (L.mode === m && seg.dataset.mode) return;
      // Carry the amount across: 4 laps ⇄ 0.8 km (km rounds to the nearest whole lap).
      if (seg.dataset.mode) {
        if (m === 'km' && L.laps > 0) {
          L.km = String(+((L.laps * cfg.lapMeters) / 1000).toFixed(2));
          kmInput.value = L.km;
          kmHint.textContent = `≈ ${L.laps} laps of the track`;
        } else if (m === 'laps' && kmVal() > 0) {
          setLaps(Math.round((kmVal() * 1000) / cfg.lapMeters), true);
        }
      }
      L.mode = m;
      seg.dataset.mode = m;
      lapsTab.setAttribute('aria-pressed', String(m === 'laps'));
      kmTab.setAttribute('aria-pressed', String(m === 'km'));
      lapsPane.hidden = m !== 'laps';
      kmPane.hidden = m !== 'km';
      syncCta();
      syncEntries('quiet');
    };
    lapsTab.addEventListener('click', () => setMode('laps'));
    kmTab.addEventListener('click', () => setMode('km'));

    // --- save
    const cta = h('button', { class: 'btn btn-ink btn-block cta', type: 'button' });
    const meters = () => (L.mode === 'laps' ? L.laps * cfg.lapMeters : Math.round(kmVal() * 1000));
    state.leaveGuard = () => (meters() > 0 && canLog() ? (L.mode === 'laps' ? `${L.laps} ${L.laps === 1 ? 'lap' : 'laps'} (${km2(meters())} km)` : `${km1(meters())} km`) : null);
    state.cleanups.push(() => { state.leaveGuard = null; state.saveWalk = null; });
    function syncCta() {
      const m = meters();
      cta.disabled = m <= 0 || !canLog();
      cta.textContent = m > 0 ? `Add ${L.laps} ${L.laps === 1 ? 'Lap' : 'Laps'}${L.day !== today ? ` · ${fmtDay(L.day, { month: 'short', day: 'numeric' })}` : ''}` : (L.mode === 'laps' ? 'Add Your Laps' : 'Enter a distance');
    }
    state.saveWalk = () => { if (!cta.disabled) cta.click(); };
    cta.addEventListener('click', async () => {
      const body = L.mode === 'laps' ? { date: L.day, laps: L.laps } : { date: L.day, km: kmVal() };
      cta.disabled = true;
      cta.replaceChildren(h('span', { class: 'spinner' }));
      try {
        const res = await api('/walks', { method: 'POST', body });
        state.lastSave = { ...res, dayLabel: dayLabel(L.day) };
        state.log = { mode: L.mode, laps: 0, km: '', day: null };
        state.board = null; state.me = null;
        state.leaveGuard = null;
        go('#/saved', 'fwd');
      } catch (e) { toast(e.message); syncCta(); }
    });

    const closed = !canLog() && h('div', { class: 'notice' }, icon(ICONS.cal, 22, 2), h('span', null, `Logging opens ${fmtDay(cfg.startDate)}. See you at the track!`));

    // initial state (no animation on first paint)
    setMode(L.mode);
    lapNum.textContent = L.laps; lapSub.textContent = `laps · ${km2(L.laps * cfg.lapMeters)} km`;
    setKm(L.km || '', true);
    syncDays();
    if (prefilled) {
      // Back from Undo: lanes already lit, no draw-in. Painting before the screen is in the page
      // means there's no earlier style to transition from, so it appears finished.
      lapNum.textContent = L.laps;
      lapSub.textContent = `laps · ${km2(L.laps * cfg.lapMeters)} km`;
      paintTrack(track, L.laps);
      syncEntries('quiet');
      syncCta();
    } else if (L.laps > 0) {
      // Light the lanes after the screen arrives, so they draw in.
      setTimeout(() => setLaps(L.laps), 350);
    }

    return h('div', { class: 'screen' },
      h('div', { class: 'body', style: 'gap:14px' },
        pageHeader('Log Laps', `#/${state.logFrom || 'home'}`, canLog() ? chip.el : null, true),
        closed,
        h('div', { class: 'days' }, todayChip, yChip, pickChip),
        h('div', { class: 'panes' }, lapsPane)),
      h('div', { class: 'bar' }, cta));
  }

  /* ================= SAVED ================= */
  function renderSaved() {
    const r = state.lastSave;
    if (!r) { setTimeout(() => go('#/home', 'fade'), 0); return h('div', { class: 'screen' }); }
    const cfg = state.config;
    const kmEl = h('span', null, '+0.0');
    const howText = r.walk.laps ? `${r.walk.laps} ${r.walk.laps === 1 ? 'lap' : 'laps'}` : 'Distance entered';

    let label, sub, move;
    const firstWalk = r.before.meters === 0;
    if (firstWalk) {
      label = 'You’re on the board'; sub = r.after.rank === 1 ? 'Straight into first!' : 'Welcome to the race.';
      move = h('span', { class: 'rank-to' }, `#${r.after.rank}`);
    } else if (r.after.rank < r.before.rank) {
      const firsts = r.passed.map((n) => n.split(' ')[0]);
      const names = firsts.length > 2 ? `${firsts.slice(0, 2).join(', ')} +${firsts.length - 2}` : firsts.join(' & ');
      label = 'You moved up'; sub = names ? `You passed ${names}` : 'Up the leaderboard!';
      move = h('div', { class: 'rank-move' },
        h('span', { class: 'rank-from' }, `#${r.before.rank}`),
        h('span', { class: 'arrow' }, icon(ICONS.arrow, 22, 2.6)),
        h('span', { class: 'rank-to' }, `#${r.after.rank}`));
    } else {
      label = `You’re #${r.after.rank}`;
      sub = r.after.ahead ? `${kmUp(r.after.ahead.gapMeters + 1)} km to pass ${r.after.ahead.name.split(' ')[0]}` : 'Still in first place!';
      move = h('span', { class: 'rank-to' }, `#${r.after.rank}`);
    }

    const rows = r.around.map((p, i) => rowLink(p, { class: `lb-row${p.me ? ' me' : ''}`, style: `--i:${i + 8}` },
      h('span', { class: `lb-rank${p.rank <= 3 ? ' podium' : ''}` }, p.rank), avatar(p),
      h('div', { class: 'grow lb-name', style: p.me ? 'font-weight:800' : '' }, p.me ? 'You' : p.name),
      h('div', { class: 'lb-km' }, h('b', null, km1(p.meters)), h('span', null, 'km'))));

    const gained = entriesOf(r.after.meters) - entriesOf(r.before.meters);
    const total = entriesOf(r.after.meters);
    const raffle = gained > 0
      ? h('div', { class: 'ticket-card' }, icon(ICONS.ticket, 28, 2),
          h('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
            h('span', { class: 'ticket-big' }, `+${gained} raffle ${gained === 1 ? 'entry' : 'entries'}`),
            h('span', { style: 'font-size:13px' }, `You now have ${total} for the gift card draw`)))
      : h('div', { class: 'raffle-line' }, icon(ICONS.ticket, 18, 2.2),
          h('span', null, total ? `${entriesText(total)} · ${toNextEntry(r.after.meters)} km to the next` : `${toNextEntry(r.after.meters)} km to your first raffle entry`));

    if (gained > 0) afterScreenIn(() => setTimeout(() => {
      if (!raffle.isConnected) return;
      const b = raffle.getBoundingClientRect();
      confetti(b.left + b.width / 2, b.top + b.height / 2);
    }, 650));

    const undo = h('button', { class: 'btn btn-text', type: 'button' }, 'Undo — That Wasn’t Right');
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      try {
        await api(`/walks/${r.walk.id}`, { method: 'DELETE' });
        state.lastSave = null; state.board = null; state.me = null;
        state.logPrefill = { laps: r.walk.laps || 0, day: r.walk.date || null };
        toast('Laps removed.');
        go('#/log', 'back');
      } catch (e) { toast(e.message); undo.disabled = false; }
    });

    const el = h('div', { class: 'screen' },
      h('div', { class: 'body' },
        h('div', { class: 'saved-hero' },
          s('svg', { class: 'check', viewBox: '0 0 80 80', 'aria-hidden': 'true' }, s('circle', { cx: 40, cy: 40, r: 38 }), s('path', { d: 'M24 41l10 10 22-22', pathLength: 1 })),
          h('span', { class: 'label' }, `Laps saved · ${r.dayLabel}`),
          h('span', { class: 'saved-km' }, kmEl, ' km'),
          h('span', { style: 'font-size:15px;color:var(--soft)' }, `${howText} · your total is now `, h('strong', { style: 'color:var(--ink)' }, `${km1(r.after.meters)} km`))),
        raffle,
        h('div', { class: 'rank-card' },
          h('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
            h('span', { class: 'label', style: 'color:#D6D3D1' }, label),
            h('span', { class: 'rank-sub' }, sub)),
          move),
        h('section', { style: 'display:flex;flex-direction:column;gap:8px' },
          h('span', { class: 'label' }, 'Around you'),
          h('ol', { class: 'board' }, rows),
          r.after.ahead && h('span', { style: 'font-size:13px;color:var(--soft);padding:4px 2px' }, `${kmUp(r.after.ahead.gapMeters + 1)} km to catch ${r.after.ahead.name} for #${r.after.ahead.rank} (≈ ${Math.ceil((r.after.ahead.gapMeters + 1) / cfg.lapMeters)} laps).`))),
      h('div', { class: 'bar', style: 'flex-direction:column;gap:4px' },
        h('a', { href: '#/home', class: 'btn btn-red btn-block cta', onclick: (e) => { e.preventDefault(); go('#/home', 'down'); } }, 'See the leaderboard'),
        undo));
    afterScreenIn(() => countUp(kmEl, r.walk.meters / 1000, { prefix: '+', duration: 1100 }));
    return el;
  }

  /* ================= ANOTHER WALKER ================= */
  function renderWalker() {
    const w = state.walker;
    if (!w) { setTimeout(() => go('#/home', 'fade'), 0); return h('div', { class: 'screen' }); }
    const cfg = state.config;
    const backTo = `#/${state.walkerFrom && state.walkerFrom !== 'walker' ? state.walkerFrom : 'home'}`;
    const statsSlot = h('div', { class: 'stats' }, [0, 1, 2].map(() => h('div', { class: 'skel', style: 'height:72px' })));
    const compareSlot = h('div');
    const listSlot = h('ol', { class: 'list' }, [0, 1, 2].map(() => h('li', { class: 'skel', style: 'height:64px' })));

    api(`/walkers/${w.id}`).then((d) => {
      const kmB = h('b', null, '0.0');
      statsSlot.replaceChildren(
        h('div', { class: 'stat' }, kmB, h('span', null, 'km total')),
        h('div', { class: 'stat' }, h('b', null, daysOf(d.walks)), h('span', null, daysOf(d.walks) === 1 ? 'day' : 'days')),
        h('div', { class: 'stat red' }, h('b', null, d.position.meters > 0 ? `#${d.position.rank}` : '—'), h('span', null, `${phaseNow() === 'ended' ? 'Final · ' : ''}of ${d.position.total}`)));
      afterScreenIn(() => countUp(kmB, d.position.meters / 1000));

      const me = d.me, first = w.name.replace(/\.$/, '');
      if (me) {
        const diff = d.position.meters - me.meters;
        const over = phaseNow() === 'ended';
        let main, sub;
        if (over) {
          sub = `Final results · ${w.name} #${d.position.rank}, you #${me.rank}`;
          if (diff > 0) main = `${w.name} finished ${km1(diff)} km ahead of you`;
          else if (diff < 0) main = `You finished ${km1(-diff)} km ahead of ${w.name}`;
          else main = `You and ${w.name} finished tied`;
        } else if (diff > 0) { main = `${w.name} is ${km1(diff)} km ahead of you`; sub = `About ${Math.ceil((diff + 1) / cfg.lapMeters)} laps to pass ${first}.`; }
        else if (diff < 0) { main = `You’re ${km1(-diff)} km ahead of ${w.name}`; sub = `${first} needs about ${Math.ceil((-diff + 1) / cfg.lapMeters)} laps to pass you.`; }
        else { main = `You and ${w.name} are tied`; sub = 'One lap breaks the tie.'; }
        compareSlot.replaceChildren(h('div', { class: 'card compare' },
          h('span', { class: 'label' }, 'You vs. ' + w.name),
          h('span', { class: 'compare-main' }, main),
          h('span', { class: 'muted', style: 'font-size:14px' }, sub)));
      }

      if (!d.walks.length) { listSlot.replaceChildren(h('li', { class: 'empty' }, `${w.name} hasn’t logged any laps yet.`)); return; }
      listSlot.replaceChildren(...d.walks.map((wk) => h('li', { class: 'walk', style: 'padding-right:16px' },
        h('div', { class: 'grow', style: 'display:flex;flex-direction:column;gap:2px' },
          h('span', { style: 'font-size:15px;font-weight:600' }, dayLabel(wk.date)),
          h('span', { class: 'muted', style: 'font-size:13px' }, wk.laps ? `${wk.laps} ${wk.laps === 1 ? 'lap' : 'laps'}` : `Entered ${km1(wk.meters)} km`)),
        h('b', null, `${km1(wk.meters)} km`))));
    }).catch((e) => toast(e.message));

    return h('div', { class: 'screen' },
      h('div', { class: 'body' },
        pageHeader(w.name, backTo, avatar(w, 'lg')),
        statsSlot,
        compareSlot,
        h('section', { style: 'display:flex;flex-direction:column;gap:12px' }, h('span', { class: 'label' }, 'Laps'), listSlot)));
  }

  /* ================= ME ================= */
  function renderMe() {
    const u = state.user;
    const statsSlot = h('div', { class: 'stats' }, [0, 1, 2].map(() => h('div', { class: 'skel', style: 'height:68px' })));
    const raffleSlot = h('div');
    const listSlot = h('ol', { class: 'list' }, [0, 1, 2].map(() => h('li', { class: 'skel', style: 'height:62px' })));
    const editable = phaseNow() !== 'ended' || state.config.allowEarlyLogging;

    const fillStats = (d, animate) => {
      const kmB = h('b', null, km1(d.position.meters));
      statsSlot.replaceChildren(
        h('div', { class: 'stat' }, kmB, h('span', null, 'km total')),
        h('div', { class: 'stat' }, h('b', null, daysOf(d.walks)), h('span', null, daysOf(d.walks) === 1 ? 'day' : 'days')),
        h('div', { class: 'stat red' }, h('b', null, d.position.meters > 0 ? `#${d.position.rank}` : '—'), h('span', null, `${phaseNow() === 'ended' ? 'Final · ' : ''}of ${d.position.total}`)));
      if (animate) { kmB.textContent = '0.0'; afterScreenIn(() => countUp(kmB, d.position.meters / 1000)); }
      raffleSlot.replaceChildren(h('button', { class: 'card raffle-card raffle-btn', type: 'button', 'aria-label': `${entriesText(entriesOf(d.position.meters))}. See your raffle tickets`, onclick: () => openTickets() },
        raffleRow(d.position.meters),
        h('span', { class: 'muted', style: 'font-size:13px' }, `1 entry for every full km. Drawn after ${fmtDay(state.config.endDate, { month: 'short', day: 'numeric' })}.`)));
    };
    const fillList = (d) => {
      if (!d.walks.length) { listSlot.replaceChildren(h('li', { class: 'empty' }, 'No laps yet — they’ll show up here.')); return; }
      listSlot.replaceChildren(...d.walks.map((w, i) => {
        const del = h('button', { class: 'del', type: 'button', 'aria-label': `Delete laps from ${fmtDay(w.date)}` }, icon(ICONS.trash, 18, 2));
        let armed = null;
        const li = h('li', { class: 'walk' },
          h('div', { class: 'grow', style: 'display:flex;flex-direction:column;gap:2px' },
            h('span', { style: 'font-size:15px;font-weight:600' }, dayLabel(w.date)),
            h('span', { class: 'muted', style: 'font-size:13px' }, w.laps ? `${w.laps} ${w.laps === 1 ? 'lap' : 'laps'}` : `Entered ${km1(w.meters)} km`)),
          h('b', null, `${km1(w.meters)} km`),
          editable && del);
        del.addEventListener('click', async () => {
          if (!armed) {
            del.classList.add('confirm'); del.replaceChildren('Delete?');
            armed = setTimeout(() => { armed = null; del.classList.remove('confirm'); del.replaceChildren(icon(ICONS.trash, 18, 2)); }, 3000);
            return;
          }
          clearTimeout(armed);
          del.disabled = true;
          try {
            await api(`/walks/${w.id}`, { method: 'DELETE' });
            state.board = null;
            // Everything after the row on screen (rest of the list, then the sections below it) glides up together.
            const below = [];
            for (let node = li; node && !node.classList.contains('body'); node = node.parentElement) {
              for (let n = node.nextElementSibling; n; n = n.nextElementSibling) below.push(n);
            }
            const shift = li.offsetHeight + 8;
            const out = reduceMotion ? null : li.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(40px)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' });
            const close = () => {
              li.remove();
              if (!reduceMotion) below.forEach((n) => n.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 340, easing: IOS }));
              setTimeout(load, reduceMotion ? 0 : 360);
            };
            if (out) out.finished.then(close, close); else close();
          } catch (e) { toast(e.message); del.disabled = false; }
        });
        return li;
      }));
    };
    let first = true;
    const load = () => api('/me').then((d) => { state.me = d; fillStats(d, first); fillList(d); first = false; }).catch((e) => toast(e.message));
    if (state.me) { fillStats(state.me, true); fillList(state.me); first = false; }
    load();

    // settings
    const sw = h('button', { class: 'switch', role: 'switch', type: 'button', 'aria-checked': String(u.remindersOn), 'aria-label': 'Daily reminder' });
    const swSub = h('small');
    const sel = h('select', { 'aria-label': 'Reminder time' }, Array.from({ length: 16 }, (_, i) => i + 6).map((hr) => h('option', { value: hr, selected: hr === u.reminderHour }, hourLabel(hr))));
    const testBtn = h('button', { class: 'setting', type: 'button' }, 'Send Me a Test Reminder');
    const syncSw = () => {
      sw.setAttribute('aria-checked', String(state.user.remindersOn));
      swSub.textContent = state.user.remindersOn ? `Every day at ${hourLabel(state.user.reminderHour)} during the challenge` : 'Off';
    };
    syncSw();
    const saveSettings = async (body) => { state.user = (await api('/me/settings', { method: 'PATCH', body })).user; syncSw(); };
    sw.addEventListener('click', async () => {
      const turningOn = !state.user.remindersOn;
      sw.setAttribute('aria-checked', String(turningOn));
      try {
        if (turningOn) await ensurePush();
        await saveSettings({ remindersOn: turningOn });
        toast(turningOn ? 'Reminders are on.' : 'Reminders are off.');
      } catch (e) { syncSw(); toast(e.message, 4000); }
    });
    sel.addEventListener('change', () => saveSettings({ reminderHour: Number(sel.value) }).then(() => toast(`Reminders at ${hourLabel(Number(sel.value))}.`)).catch((e) => toast(e.message)));
    testBtn.addEventListener('click', async () => {
      try {
        const sub = await currentSubscription();
        if (!sub) await ensurePush();
        const { sent } = await api('/push/test', { method: 'POST' });
        toast(sent ? 'Sent — check your notifications.' : 'No device is set up for reminders yet.');
      } catch (e) { toast(e.message, 4000); }
    });
    const signOut = h('button', { class: 'setting danger', type: 'button' }, 'Sign Out');
    signOut.addEventListener('click', async () => {
      try {
        const sub = await currentSubscription();
        if (sub) { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
        await api('/auth/logout', { method: 'POST' });
        if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
      } catch (_) { /* ignore */ }
      state.user = null; state.board = null; state.me = null; state.shownMeters = null;
      go('#/signin', 'fade');
    });

    return h('div', { class: 'screen' },
      h('div', { class: 'body' },
        pageHeader('My Laps', '#/home', avatar({ name: u.name, picture: u.picture }, 'lg')),
        h('span', { class: 'muted', style: 'margin-top:-8px;font-size:14px;line-height:1.4' }, `Signed in as ${u.fullName || u.name} · shown as ${u.name}`),
        statsSlot,
        raffleSlot,
        h('section', { style: 'display:flex;flex-direction:column;gap:12px' }, h('span', { class: 'label' }, 'History'), listSlot),
        h('section', { style: 'display:flex;flex-direction:column;gap:12px' },
          h('span', { class: 'label' }, 'Settings'),
          needsInstall && phaseNow() !== 'ended' && installHint(),
          h('div', { class: 'settings' },
            phaseNow() === 'ended'
              ? h('div', { class: 'setting' }, h('div', { class: 'grow' }, 'Daily reminders', h('small', null, 'The challenge is over, so reminders have stopped.')))
              : [h('div', { class: 'setting' }, h('div', { class: 'grow' }, 'Daily reminder', swSub), sw),
                 h('div', { class: 'setting' }, h('div', { class: 'grow' }, 'Reminder time'), sel),
                 testBtn],
            signOut))),
      canLog() && h('div', { class: 'bar' },
        h('a', { href: '#/log', class: 'btn btn-red btn-block', onclick: (e) => { e.preventDefault(); openLog(); } }, icon(ICONS.plus, 20, 2.6), 'Log Laps')));
  }

  /* ================= intro ================= */
  function runIntro() {
    const intro = document.getElementById('intro');
    const seen = sessionStorage.getItem('tc_intro');
    if (seen || reduceMotion) {
      intro.classList.add('skip');
      return { ready: Promise.resolve(), finish: () => {} };
    }
    sessionStorage.setItem('tc_intro', '1');
    let skip;
    const skipped = new Promise((r) => { skip = r; });
    intro.addEventListener('pointerdown', () => skip(), { once: true });
    intro.classList.add('go');
    const lap = document.getElementById('introLap');
    const t1 = setTimeout(() => { intro.classList.add('run'); try { lap.beginElement(); } catch (_) { /* no SMIL */ } }, 520);
    const t2 = setTimeout(() => intro.classList.add('land'), 1120);
    const ready = Promise.race([new Promise((r) => setTimeout(r, 1650)), skipped]);
    return {
      ready,
      finish: () => {
        clearTimeout(t1); clearTimeout(t2);
        intro.classList.add('done');
        setTimeout(() => intro.remove(), 600);
      },
    };
  }

  /* ================= boot ================= */
  async function boot() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    const intro = runIntro();
    try {
      state.config = await api('/config');
      state.user = state.config.user;
      if (state.user) await loadBoard().catch(() => {});
    } catch (e) {
      await intro.ready; intro.finish();
      $app.replaceChildren(h('div', { class: 'screen' }, h('div', { class: 'body', style: 'justify-content:center;text-align:center' },
        h('h1', { class: 'display', style: 'font-size:40px;margin:0' }, 'Can’t reach the track'),
        h('p', { class: 'muted' }, 'Check your connection and try again.'),
        h('button', { class: 'btn btn-ink', onclick: () => location.reload() }, 'Try Again'))));
      return;
    }
    await intro.ready;
    show();
    intro.finish();
    setTimeout(() => { state.introDone = true; }, 50);
  }

  boot();
})();

// No zooming: iOS Safari ignores user-scalable=no, so block pinch gestures directly.
['gesturestart', 'gesturechange'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
// iOS can still zoom on a quick double-tap in some views (e.g. inside other apps' web views).
// Swallow the second tap's zoom and replay it as a normal tap, so fast lap tapping still counts.
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = e.timeStamp;
  if (now - lastTouchEnd < 350 && e.changedTouches.length === 1 && e.touches.length === 0) {
    e.preventDefault();
    const t = e.target.closest && e.target.closest('button, a, label, input, select, textarea, [role="button"]');
    if (t && !t.disabled) {
      if (t.matches('input, select, textarea')) t.focus();
      else t.click();
    }
  }
  lastTouchEnd = now;
}, { passive: false });
