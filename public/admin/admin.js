/* Track Challenge — admin page: view, rename and delete people and their walks. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const list = $('users'), search = $('search');
  let users = [], lapMeters = 200;
  const openWalks = new Set();

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const km = (m) => (m / 1000).toFixed(1);
  const day = (d) => { const [y, mo, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, dd, 12)).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); };
  const hour = (x) => `${x % 12 || 12} ${x < 12 ? 'AM' : 'PM'}`;
  let tt;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 2800); }

  async function api(path, opts = {}) {
    const res = await fetch('/api/admin' + path, {
      method: opts.method || 'GET', credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  async function load() {
    const d = await api('/users');
    users = d.users; lapMeters = d.lapMeters;
    $('tUsers').textContent = users.length;
    $('tWalks').textContent = users.reduce((s, u) => s + u.walks, 0);
    $('tKm').textContent = km(users.reduce((s, u) => s + u.meters, 0));
    render();
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    const shown = users.map((u, i) => ({ ...u, rank: i + 1 })).filter((u) => !q || `${u.fullName} ${u.name}`.toLowerCase().includes(q));
    if (!shown.length) { list.replaceChildren(h('li', { class: 'empty' }, users.length ? 'No one matches that search.' : 'No one has signed up yet.')); return; }
    list.replaceChildren(...shown.map(card));
  }

  function card(u) {
    const li = h('li', { class: 'u' });
    const reminders = !u.remindersOn ? 'Reminders off' : u.devices ? `Reminders ${hour(u.reminderHour)}` : 'No reminders set up';
    const walksBtn = h('button', { class: 'mini', type: 'button', onclick: () => toggleWalks(u, li, walksBtn) }, `Walks (${u.walks})`);
    const renameBtn = h('button', { class: 'mini', type: 'button', onclick: () => startRename(u, li) }, 'Rename');
    const delBtn = h('button', { class: 'mini danger', type: 'button', onclick: () => removeUser(u) }, 'Delete');
    li.append(
      h('div', { class: 'u-top' },
        h('span', { class: 'u-rank' }, u.meters > 0 ? u.rank : '–'),
        h('div', { class: 'grow' },
          h('div', { class: 'u-name' }, u.fullName || u.name, ' ', h('span', { class: 'pill' }, u.signIn === 'google' ? 'Google' : u.signIn === 'test' ? 'Test' : 'Name')),
          h('div', { class: 'u-sub' }, `Shown as ${u.name} · joined ${new Date(u.createdAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}`),
          h('div', { class: 'u-sub' }, `${u.lastWalk ? 'Last walk ' + day(u.lastWalk) : 'No walks yet'} · ${reminders}`),
          h('div', { class: 'u-sub' }, `🎟 ${Math.floor(u.meters / 1000)} raffle ${Math.floor(u.meters / 1000) === 1 ? 'entry' : 'entries'}`)),
        h('div', { class: 'u-km' }, h('b', null, km(u.meters)), h('span', null, 'km'))),
      h('div', { class: 'u-actions' }, walksBtn, renameBtn, delBtn));
    if (openWalks.has(u.id)) toggleWalks(u, li, walksBtn, true);
    return li;
  }

  async function toggleWalks(u, li, btn, force) {
    const existing = li.querySelector('.walks');
    if (existing && !force) { existing.remove(); openWalks.delete(u.id); btn.textContent = `Walks (${u.walks})`; return; }
    openWalks.add(u.id);
    btn.textContent = 'Hide walks';
    const ol = h('ol', { class: 'walks' }, h('li', null, 'Loading…'));
    li.append(ol);
    try {
      const { walks } = await api(`/users/${u.id}/walks`);
      if (!walks.length) { ol.replaceChildren(h('li', null, h('span', { class: 'grow' }, 'No walks logged.'))); return; }
      ol.replaceChildren(...walks.map((w) => h('li', null,
        h('span', { style: 'width:110px;font-weight:600' }, day(w.date)),
        h('span', { class: 'grow' }, w.laps ? `${w.laps} ${w.laps === 1 ? 'lap' : 'laps'}` : 'Distance'),
        h('b', null, `${km(w.meters)} km`),
        h('button', { class: 'del-walk', type: 'button', 'aria-label': `Delete walk on ${day(w.date)}`, onclick: () => removeWalk(u, w) }, '✕'))));
    } catch (e) { ol.replaceChildren(h('li', null, e.message)); }
  }

  function startRename(u, li) {
    if (li.querySelector('.rename')) return;
    const input = h('input', { type: 'text', value: u.fullName || u.name, 'aria-label': `New name for ${u.fullName || u.name}`, maxlength: '40' });
    const form = h('form', { class: 'rename', onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api(`/users/${u.id}`, { method: 'PATCH', body: { fullName: input.value } });
        toast(u.signIn === 'name' ? 'Renamed — they sign in with the new name now.' : 'Renamed.');
        await load();
      } catch (ex) { toast(ex.message); }
    } }, input, h('button', { class: 'mini primary', type: 'submit' }, 'Save'), h('button', { class: 'mini', type: 'button', onclick: () => form.remove() }, 'Cancel'));
    li.querySelector('.u-actions').after(form);
    input.focus(); input.select();
  }

  async function removeUser(u) {
    if (!confirm(`Delete ${u.fullName || u.name} and all ${u.walks} of their walks? This can't be undone.`)) return;
    try { await api(`/users/${u.id}`, { method: 'DELETE' }); openWalks.delete(u.id); toast('Deleted.'); await load(); }
    catch (e) { toast(e.message); }
  }

  async function removeWalk(u, w) {
    if (!confirm(`Delete ${u.fullName || u.name}'s ${km(w.meters)} km walk on ${day(w.date)}?`)) return;
    try { await api(`/walks/${w.id}`, { method: 'DELETE' }); toast('Walk deleted.'); await load(); }
    catch (e) { toast(e.message); }
  }

  search.addEventListener('input', render);
  load().catch((e) => toast(e.message));
})();
