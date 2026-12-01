// Instagram Manager — editor page.
// Saves the queue (posts.json) and media to a GitHub repo; a GitHub Action does the posting.
import { computeSchedule, zonedToUtc, IG, WINDOW_MIN, WINDOW_MAX } from './schedule.js';

const $ = (id) => document.getElementById(id);
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const CFG_KEY = 'igm-config';

// ======================================================================
// STATE
// ======================================================================
let store = null;            // GitHubStore or DemoStore
let data = emptyData();      // posts.json contents
let tab = 'all';
let draft = newDraft();      // the post open in the editor
const cardIdx = {};          // which carousel image each card is showing
const localMedia = new Map(); // path -> object URL (so fresh uploads show instantly)
let busy = false;

function emptyData() {
  return {
    settings: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', interval: { time: '15:30', window: 10 } },
    system: { account: '', lastRun: '', lastError: '' },
    posts: [],
  };
}

function newDraft() {
  return { id: uid(), isNew: true, status: 'queue', mode: 'interval', exact: '', caption: '', items: [], idx: 0, canvasRatio: null, confirmed: false, dirty: false };
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
const tz = () => data.settings.timezone;

// ======================================================================
// STORAGE — GitHub (real) and Demo (in memory)
// ======================================================================
function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function strToB64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function blobToB64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

class GitHubStore {
  constructor(cfg) { Object.assign(this, cfg); this.demo = false; }
  async api(path, opts = {}) {
    const res = await fetch(`https://api.github.com/repos/${this.owner}/${this.repo}${path}`, {
      ...opts, cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg += ' ' + (await res.json()).message; } catch {}
      const e = new Error(msg); e.status = res.status; throw e;
    }
    return res.status === 204 ? null : res.json();
  }
  mediaUrl(path) { return `https://raw.githubusercontent.com/${this.owner}/${this.repo}/${this.branch}/${path}`; }
  async readAt(ref) {
    try {
      const f = await this.api(`/contents/posts.json?ref=${ref}`);
      return JSON.parse(b64ToUtf8(f.content));
    } catch (e) { if (e.status === 404) return emptyData(); throw e; }
  }
  async load() {
    const ref = await this.api(`/git/ref/heads/${this.branch}`);
    return this.readAt(ref.object.sha);
  }
  // Applies `mutate` to the freshest posts.json and writes everything in ONE commit.
  async mutate(mutate, { uploads = [], message = 'Update queue' } = {}) {
    const blobs = [];
    for (const u of uploads) {
      const b = await this.api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: await blobToB64(u.blob), encoding: 'base64' }) });
      blobs.push({ path: u.path, mode: '100644', type: 'blob', sha: b.sha });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const ref = await this.api(`/git/ref/heads/${this.branch}`);
      const head = ref.object.sha;
      const commit = await this.api(`/git/commits/${head}`);
      const fresh = await this.readAt(head);
      const deletes = (mutate(fresh) || {}).deletes || [];
      const pj = await this.api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: strToB64(JSON.stringify(fresh, null, 2) + '\n'), encoding: 'base64' }) });
      const entries = [...blobs, { path: 'posts.json', mode: '100644', type: 'blob', sha: pj.sha }];
      let tree;
      try {
        tree = await this.api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree: [...entries, ...deletes.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: null }))] }) });
      } catch { // a file to delete was already gone — commit without deletions
        tree = await this.api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree: entries }) });
      }
      const c = await this.api('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [head] }) });
      try {
        await this.api(`/git/refs/heads/${this.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
        return fresh;
      } catch (e) { if (e.status !== 422 || attempt === 2) throw e; } // someone else committed first — retry on top
    }
  }
  async runPublisher() {
    await this.api('/actions/workflows/publish.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: this.branch }) });
  }
}

class DemoStore {
  constructor(seed) { this.demo = true; this.data = seed; }
  mediaUrl() { return ''; }
  async load() { return structuredClone(this.data); }
  async mutate(mutate, { uploads = [] } = {}) {
    for (const u of uploads) localMedia.set(u.path, URL.createObjectURL(u.blob));
    const fresh = structuredClone(this.data);
    mutate(fresh);
    this.data = fresh;
    await new Promise((r) => setTimeout(r, 150));
    return structuredClone(fresh);
  }
  async runPublisher() {
    setTimeout(() => {
      for (const p of this.data.posts) if (p.publishNow) Object.assign(p, { status: 'live', publishNow: false, publishedAt: new Date().toISOString(), permalink: 'https://www.instagram.com/' });
      refresh();
    }, 1500);
  }
}

const mediaUrl = (path) => localMedia.get(path) || store.mediaUrl(path);

async function save(mutate, opts = {}) {
  if (busy) { toast('STILL SAVING — ONE MOMENT', true); return false; }
  busy = true; toast(opts.saving || 'SAVING…', false, true);
  try {
    data = await store.mutate(mutate, opts);
    toast(opts.done || 'SAVED');
    renderAll();
    return true;
  } catch (e) {
    console.error(e);
    toast('COULD NOT SAVE: ' + e.message.toUpperCase(), true);
    return false;
  } finally { busy = false; }
}

async function refresh() {
  if (busy || !store) return;
  try { data = await store.load(); renderAll(); } catch (e) { console.warn(e); }
}

// ======================================================================
// FORMATTING
// ======================================================================
function partsInTz(ms) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz(), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const p = {}; for (const { type, value } of f.formatToParts(new Date(ms))) p[type] = value;
  return { y: p.year, m: MONTHS[+p.month - 1], d: +p.day, hm: `${String(+p.hour % 24).padStart(2, '0')}:${p.minute}` };
}
function exactParts(exact) { // "YYYY-MM-DDTHH:MM" (wall clock) → parts
  const [d, t] = exact.split('T'); const [y, m, dd] = d.split('-');
  return { y, m: MONTHS[+m - 1], d: +dd, hm: t };
}
const winLabel = (w) => `±${w / 2} MIN`;
const clampRatio = (r) => Math.min(IG.maxRatio, Math.max(IG.minRatio, r));

// ======================================================================
// RENDER — header, counts, editor
// ======================================================================
function renderAll() { renderHeader(); renderEditor(); renderList(); }

function renderHeader() {
  const acc = data.system?.account;
  const a = $('account');
  a.textContent = acc ? '@' + acc.toUpperCase() : (store?.demo ? '@DEMO' : 'NOT CONNECTED YET');
  if (acc) a.href = `https://www.instagram.com/${acc}/`; else a.removeAttribute('href');
  const err = data.system?.lastError;
  $('sysError').hidden = !err; $('sysError').textContent = err ? 'POSTER: ' + err.toUpperCase() : '';
  const c = { queue: 0, live: 0, hold: 0, failed: 0 };
  for (const p of data.posts) c[p.status] = (c[p.status] || 0) + 1;
  $('btnHoldAll').textContent = c.queue === 0 && c.hold > 0 ? 'QUEUE ALL' : 'HOLD ALL';
  const iv = data.settings.interval;
  $('intervalTime').textContent = '≈' + iv.time;
  $('winValue').textContent = winLabel(iv.window);
  $('winDown').disabled = iv.window <= WINDOW_MIN; $('winUp').disabled = iv.window >= WINDOW_MAX;
}

function renderEditor() {
  $('editLabel').textContent = draft.isNew ? 'NEW' : 'EDITING';
  document.querySelectorAll('.st-opt').forEach((b) => { const on = b.dataset.status === draft.status; b.classList.toggle('on', on); b.classList.toggle('u', on); });
  document.querySelectorAll('.radio').forEach((b) => b.classList.toggle('on', b.dataset.mode === draft.mode));
  $('rowExact').classList.toggle('off', draft.mode !== 'exact');
  $('rowInterval').classList.toggle('off', draft.mode !== 'interval');
  if (draft.exact) { const p = exactParts(draft.exact); $('exactValue').textContent = `${p.y} / ${p.m} ${p.d} / ${p.hm}`; }
  else $('exactValue').textContent = 'PICK…';
  if ($('caption').value !== draft.caption) $('caption').value = draft.caption;
  updateCount();
  const n = draft.items.length;
  if (draft.idx >= n) draft.idx = Math.max(0, n - 1);
  $('mediaCounter').textContent = n ? `${draft.idx + 1}/${n}` : '0/0';
  $('prevMedia').disabled = n < 2; $('nextMedia').disabled = n < 2;
  $('btnClearMedia').disabled = !n;
  renderPreview();
  renderThumbs();
}

function updateCount() {
  const left = IG.captionMax - $('caption').value.length;
  $('capCount').textContent = left;
  $('capCount').classList.toggle('over', left < 0);
}

function renderPreview() {
  const box = $('preview'); box.innerHTML = '';
  const it = draft.items[draft.idx];
  if (!it) return;
  box.appendChild(itemVisual(it, 343, 343, true));
}

function renderThumbs() {
  const t = $('thumbs'); t.innerHTML = '';
  draft.items.forEach((it, i) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (i === draft.idx ? ' on' : '');
    d.draggable = true;
    d.appendChild(itemVisual(it, 76, 74, false));
    const rm = document.createElement('button'); rm.className = 'rm'; rm.innerHTML = '<i class="x"></i>'; rm.title = 'Remove';
    rm.onclick = (e) => { e.stopPropagation(); draft.items.splice(i, 1); draft.confirmed = false; draft.dirty = true; if (!imagesOf().length) draft.canvasRatio = null; renderEditor(); };
    d.appendChild(rm);
    d.onclick = () => { draft.idx = i; renderEditor(); };
    d.ondragstart = (e) => e.dataTransfer.setData('text/thumb', String(i));
    d.ondragover = (e) => { if (e.dataTransfer.types.includes('text/thumb')) e.preventDefault(); };
    d.ondrop = (e) => {
      const from = +e.dataTransfer.getData('text/thumb'); if (isNaN(from) || from === i) return;
      e.preventDefault(); const [m] = draft.items.splice(from, 1); draft.items.splice(i, 0, m); draft.idx = i; draft.dirty = true; renderEditor();
    };
    t.appendChild(d);
  });
}

/** A canvas showing exactly what will be posted (or a video element). */
function itemVisual(it, maxW, maxH, controls) {
  if (it.kind === 'video') return videoEl(it.url, it.t, controls);
  const r = draft.canvasRatio || 1;
  let w = maxW, h = Math.round(maxW / r); if (h > maxH) { h = maxH; w = Math.round(maxH * r); }
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px';
  paint(c.getContext('2d'), it, c.width, c.height);
  return c;
}

/** A video element showing a frame from inside the clip (25% in by default), not the often-black first frame. */
function videoEl(src, t, controls) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; if (controls) v.controls = true;
  v.onloadedmetadata = () => {
    const at = typeof t === 'number' && isFinite(t) ? t : v.duration * 0.25;
    try { v.currentTime = Math.max(0, Math.min(at, v.duration - 0.1)); } catch {}
  };
  v.src = src;
  return v;
}

/** Draws one image onto a canvas of size cw×ch using its size/position/background. */
function paint(ctx, it, cw, ch) {
  ctx.fillStyle = it.bg || '#ffffff'; ctx.fillRect(0, 0, cw, ch);
  if (!it.el) return;
  const { x, y, w, h } = place(it, cw, ch);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(it.el, x, y, w, h);
}
function place(it, cw, ch) {
  const contain = Math.min(cw / it.w, ch / it.h);
  const sc = contain * (it.s || 1);
  const w = it.w * sc, h = it.h * sc;
  return { x: (cw - w) / 2 + (it.ox || 0) * cw, y: (ch - h) / 2 + (it.oy || 0) * ch, w, h };
}
const coverScale = (it, ratio) => { const cw = ratio, ch = 1; return Math.max(cw / it.w, ch / it.h) / Math.min(cw / it.w, ch / it.h); };

async function renderJpeg(it) {
  const ratio = draft.canvasRatio || 1;
  const c = document.createElement('canvas');
  c.width = IG.outWidth; c.height = Math.round(IG.outWidth / ratio);
  paint(c.getContext('2d'), it, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

// ======================================================================
// RENDER — queue list
// ======================================================================
function displayList() {
  const sched = computeSchedule(data);
  const failed = data.posts.filter((p) => p.status === 'failed').sort((a, b) => (a.failedAt || '').localeCompare(b.failedAt || ''));
  const live = data.posts.filter((p) => p.status === 'live').sort((a, b) => (a.publishedAt || '').localeCompare(b.publishedAt || ''));
  const key = new Map();
  let pending = [], last = -Infinity;
  for (const p of data.posts) {
    if (p.status === 'queue') key.set(p.id, p.publishNow ? -1e15 : sched[p.id]?.at ?? 9e15);
    if (p.status === 'hold' && p.mode === 'exact' && p.exact) key.set(p.id, zonedToUtc(...p.exact.split('T'), tz()));
    if (p.mode !== 'interval' || (p.status !== 'queue' && p.status !== 'hold')) continue;
    if (p.status === 'hold') { pending.push(p); continue; }
    const k = key.get(p.id);
    pending.forEach((h, i) => key.set(h.id, k - (pending.length - i)));
    pending = []; last = k;
  }
  pending.forEach((h, i) => key.set(h.id, (last === -Infinity ? 8e15 : last) + i + 1));
  const upcoming = data.posts.filter((p) => p.status === 'queue' || p.status === 'hold')
    .sort((a, b) => (key.get(a.id) ?? 9e15) - (key.get(b.id) ?? 9e15));
  let k = 0;
  upcoming.forEach((p) => { p._n = p.status === 'queue' ? ++k : null; }); // only active posts are numbered
  return { sched, failed, live, upcoming };
}

function renderList() {
  const { sched, failed, live, upcoming } = displayList();
  let rows;
  if (tab === 'all') rows = [...failed, ...live, ...upcoming];
  else if (tab === 'queue') rows = upcoming.filter((p) => p.status === 'queue');
  else if (tab === 'hold') rows = upcoming.filter((p) => p.status === 'hold');
  else if (tab === 'live') rows = live;
  else rows = failed;
  const cnt = { queue: 0, hold: 0, live: 0, failed: 0, all: data.posts.length };
  for (const p of data.posts) cnt[p.status] = (cnt[p.status] || 0) + 1;
  document.querySelectorAll('#tabs button').forEach((b) => {
    const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.classList.toggle('u', on); b.classList.toggle('du', !on);
    b.textContent = `${b.dataset.tab.toUpperCase()}(${cnt[b.dataset.tab]})`;
  });
  const list = $('list'); list.innerHTML = '';
  $('empty').hidden = rows.length > 0;
  $('install').hidden = data.posts.length > 0; // first-run instructions, only while the queue is empty
  for (const p of rows) list.appendChild(card(p, sched[p.id]));
}

function card(p, s) {
  const editing = !draft.isNew && draft.id === p.id;
  const movable = p.mode === 'interval' && (p.status === 'queue' || p.status === 'hold') && !editing;
  const failed = p.status === 'failed';
  const el = document.createElement('section');
  el.className = 'card' + (editing ? ' editing' : '') + (failed ? ' failed' : '');
  el.dataset.id = p.id;

  // --- top bar ---
  const up = btn('', () => moveInterval(p.id, -1), 'tri up'), down = btn('', () => moveInterval(p.id, 1), 'tri down');
  up.setAttribute('aria-label', 'Move up'); down.setAttribute('aria-label', 'Move down');
  up.disabled = down.disabled = !movable;
  if (p.mode === 'exact' && (p.status === 'queue' || p.status === 'hold')) up.title = down.title = 'Exact-date posts are placed by their date — change it with EDIT';
  const stl = span('STATUS : ', 'st-l');
  const [dotc, lbl] = editing ? ['blue', 'EDITING'] : { queue: ['yellow', 'QUEUE'], hold: ['red', 'HOLD'], live: ['green', 'LIVE'], failed: ['black', 'FAILED : ' + (p.error || 'UNKNOWN REASON').toUpperCase()] }[p.status];
  const dot = document.createElement('i'); dot.className = 'dot ' + dotc;
  const stv = span(lbl, 'st-v'); if (failed) stv.title = p.errorDetail || lbl;
  if ((p.status === 'queue' || p.status === 'hold') && !editing) {
    el.classList.add('toggle');
    for (const e of [stl, dot, stv]) { e.title = 'Click to switch between QUEUE and HOLD'; e.onclick = () => toggleStatus(p.id); }
  }
  const edit = btn('EDIT', () => editPost(p.id), 'u sb c-edit');
  if (p.status === 'live') { edit.disabled = true; edit.title = 'Instagram does not allow editing a published post'; }
  let action;
  if (p.status === 'live') {
    action = document.createElement('a'); action.className = 'u sb c-act'; action.textContent = 'PUBLISHED'; action.target = '_blank'; action.rel = 'noopener';
    if (p.permalink) action.href = p.permalink;
  } else if (failed) action = btn('MOVE BACK TO QUEUE', () => moveBack(p.id), 'u sb c-act');
  else { action = btn(p.publishNow ? 'PUBLISHING…' : 'PUBLISH NOW', () => publishNow(p.id), 'u sb c-act'); action.disabled = !!p.publishNow; }
  const del = btn('DELETE', () => deletePost(p.id), 'u sb c-del');
  const x = document.createElement('i'); x.className = 'x c-x';
  const dots = document.createElement('i'); dots.className = 'dots';

  // --- body ---
  const dia = document.createElement('div');
  dia.className = 'dia ' + (editing ? 'editing' : p.status === 'live' ? 'live' : failed ? 'failed' : '');
  dia.innerHTML = '<svg class="d" width="39" height="39" viewBox="0 0 39 39"><rect y="19.0919" width="27" height="27" transform="rotate(-45 0 19.0919)"/></svg>';
  if (failed) dia.innerHTML += '<svg class="bang" width="2" height="14" viewBox="0 0 2 14"><line x1="1" y1="0" x2="1" y2="10" stroke-width="2" stroke="#fff"/><line x1="1" y1="12" x2="1" y2="14" stroke-width="2" stroke="#fff"/></svg>';
  else if (p._n) dia.appendChild(span(String(p._n)));

  const n = p.media.length; const i = Math.min(cardIdx[p.id] || 0, Math.max(0, n - 1));
  const prev = btn('←', () => { cardIdx[p.id] = (i - 1 + n) % n; renderList(); }, 'big-arrow ar l');
  const next = btn('→', () => { cardIdx[p.id] = (i + 1) % n; renderList(); }, 'big-arrow ar r');
  prev.disabled = next.disabled = n < 2;
  const box = document.createElement('div'); box.className = 'box';
  const m = p.media[i];
  if (m) {
    if (m.type === 'video') box.appendChild(videoEl(mediaUrl(m.path), m.t, false));
    else { const v = document.createElement('img'); v.src = mediaUrl(m.path); v.loading = 'lazy'; v.alt = ''; box.appendChild(v); }
  }
  const cnt = span(n ? `${i + 1}/${n}` : '0/0', 'n');
  const timeH = span(p.mode === 'exact' ? 'TIME (exact)' : 'TIME (interval)', 'time-h');
  const time = document.createElement('div'); time.className = 'time'; time.innerHTML = timeHtml(p, s);
  const textH = span('TEXT:', 'text-h');
  const cap = document.createElement('p'); cap.className = 'cap'; cap.textContent = p.caption || '';

  el.append(up, down, stl, dot, stv, edit, action, del, x, dots, dia, prev, box, next, cnt, timeH, time, textH, cap);

  if (movable) {
    el.draggable = true;
    el.ondragstart = (e) => { e.dataTransfer.setData('text/post', p.id); el.classList.add('dragging'); };
    el.ondragend = () => el.classList.remove('dragging');
  }
  el.ondragover = (e) => { if (movable && e.dataTransfer.types.includes('text/post')) { e.preventDefault(); el.classList.add('drop-before'); } };
  el.ondragleave = () => el.classList.remove('drop-before');
  el.ondrop = (e) => { el.classList.remove('drop-before'); const from = e.dataTransfer.getData('text/post'); if (from && from !== p.id) { e.preventDefault(); dropBefore(from, p.id); } };
  return el;
}

function span(text, cls) { const e = document.createElement('span'); e.textContent = text; if (cls) e.className = cls; return e; }

function timeHtml(p, s) {
  const iv = data.settings.interval;
  const lines = (pp, approx) => `${pp.y}\n${pp.m} ${pp.d}\n${approx ? '≈ ' : ''}${pp.hm}`;
  const head = p.mode === 'exact' ? '' : `DAILY INTERVAL\n≈${iv.time}\n${winLabel(iv.window)}\n\n`;
  if (p.status === 'live') return head + lines(partsInTz(Date.parse(p.publishedAt)), false);
  if (p.status === 'failed') return head + (p.mode === 'exact' && p.exact ? lines(exactParts(p.exact), false) : p.failedAt ? lines(partsInTz(Date.parse(p.failedAt)), false) : '');
  if (p.publishNow) return head + 'PUBLISHING NOW…';
  if (p.status === 'hold') return head + `<span class="grey">${p.mode === 'exact' && p.exact ? lines(exactParts(p.exact), false) + '\n' : ''}ON HOLD</span>`;
  if (!s) return head;
  return head + (p.mode === 'exact' ? lines(exactParts(p.exact), false) : lines(partsInTz(zonedToUtc(s.date, iv.time, tz())), true));
}

function btn(label, fn, cls = '') {
  const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; return b;
}

// ======================================================================
// LIST ACTIONS
// ======================================================================
function toggleStatus(id) {
  save((d) => { const p = d.posts.find((x) => x.id === id); if (p && (p.status === 'queue' || p.status === 'hold')) { p.status = p.status === 'queue' ? 'hold' : 'queue'; p.publishNow = false; } },
    { message: 'Switch queue/hold', done: 'STATUS CHANGED' });
}

function intervalIdx(posts) { return posts.map((p, i) => [p, i]).filter(([p]) => p.mode === 'interval' && (p.status === 'queue' || p.status === 'hold')).map(([, i]) => i); }

function moveInterval(id, dir) {
  save((d) => {
    const idx = intervalIdx(d.posts);
    const k = idx.findIndex((i) => d.posts[i].id === id);
    const j = k + dir; if (k < 0 || j < 0 || j >= idx.length) return;
    const a = idx[k], b = idx[j];
    [d.posts[a], d.posts[b]] = [d.posts[b], d.posts[a]];
  }, { message: 'Reorder queue', done: 'MOVED' });
}

function dropBefore(fromId, toId) {
  save((d) => {
    const from = d.posts.findIndex((p) => p.id === fromId); if (from < 0) return;
    const [m] = d.posts.splice(from, 1);
    const to = d.posts.findIndex((p) => p.id === toId);
    d.posts.splice(to < 0 ? d.posts.length : to, 0, m);
  }, { message: 'Reorder queue', done: 'MOVED' });
}

function deletePost(id) {
  const p = data.posts.find((x) => x.id === id);
  if (!confirm(p.status === 'live' ? 'Remove this post from the list? (It stays on Instagram.)' : 'Delete this post?')) return;
  if (draft.id === id) { draft = newDraft(); }
  save((d) => {
    const i = d.posts.findIndex((x) => x.id === id); if (i < 0) return;
    const [gone] = d.posts.splice(i, 1);
    return { deletes: gone.media.map((m) => m.path) };
  }, { message: 'Delete post', done: 'DELETED' });
}

function publishNow(id) {
  if (!confirm('Publish this post to Instagram now?')) return;
  save((d) => { const p = d.posts.find((x) => x.id === id); if (p) { p.publishNow = true; p.status = 'queue'; } }, { message: 'Publish now', saving: 'SENDING…', done: 'POSTING — USUALLY TAKES 1–2 MINUTES' })
    .then(async (ok) => {
      if (!ok) return;
      try { await store.runPublisher(); }
      catch { toast('SAVED, BUT COULD NOT START THE POSTER — IT WILL POST ON THE NEXT SCHEDULED RUN', true); }
      [30, 75, 120, 180].forEach((s) => setTimeout(refresh, s * 1000));
    });
}

function moveBack(id, e) {
  const p = data.posts.find((x) => x.id === id);
  if (p.mode === 'exact') { // time has passed: pick a new one
    editPost(id, { status: 'queue', fromFailed: true }).then(openExactPicker);
    showMsg('PICK A NEW DATE / TIME, THEN COMMIT.');
    return;
  }
  save((d) => {
    const i = d.posts.findIndex((x) => x.id === id); if (i < 0) return;
    const [m] = d.posts.splice(i, 1);
    Object.assign(m, { status: 'queue', error: null, failedAt: null, publishNow: false });
    d.posts.unshift(m); // top of the queue
  }, { message: 'Move back to queue', done: 'BACK IN QUEUE' });
}

$('btnClearPublished').onclick = () => {
  if (!data.posts.some((p) => p.status === 'live')) return toast('NOTHING PUBLISHED TO CLEAR');
  if (!confirm('Remove all published posts from the list? (They stay on Instagram.)')) return;
  save((d) => { const gone = d.posts.filter((p) => p.status === 'live'); d.posts = d.posts.filter((p) => p.status !== 'live'); return { deletes: gone.flatMap((p) => p.media.map((m) => m.path)) }; }, { message: 'Clear published', done: 'CLEARED' });
};
$('btnHoldAll').onclick = () => {
  const toHold = data.posts.some((p) => p.status === 'queue');
  save((d) => { for (const p of d.posts) { if (toHold && p.status === 'queue' && !p.publishNow) p.status = 'hold'; else if (!toHold && p.status === 'hold') p.status = 'queue'; } }, { message: toHold ? 'Hold all' : 'Queue all', done: toHold ? 'ALL ON HOLD' : 'ALL BACK IN QUEUE' });
};
$('btnClearAll').onclick = () => {
  if (!data.posts.length) return;
  if (!confirm('Delete EVERY post in the list, including queued ones? This cannot be undone.')) return;
  draft = newDraft();
  save((d) => { const gone = d.posts; d.posts = []; return { deletes: gone.flatMap((p) => p.media.map((m) => m.path)) }; }, { message: 'Clear all', done: 'CLEARED' });
};
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; renderList(); }; });

// ======================================================================
// EDITOR ACTIONS
// ======================================================================
function confirmDiscard() { return !draft.dirty || confirm('Discard the changes in the editor?'); }

$('btnNew').onclick = () => { if (!confirmDiscard()) return; draft = newDraft(); hideMsg(); renderAll(); };

async function editPost(id, extra = {}) {
  if (draft.id !== id && !confirmDiscard()) return;
  const p = data.posts.find((x) => x.id === id); if (!p) return;
  draft = { ...newDraft(), id: p.id, isNew: false, status: p.status === 'hold' ? 'hold' : 'queue', mode: p.mode, exact: p.mode === 'exact' && !extra.fromFailed ? p.exact || '' : '', caption: p.caption || '', ...extra };
  draft.items = p.media.map((m) => ({ kind: m.type, remotePath: m.path, url: mediaUrl(m.path), w: m.w || 1, h: m.h || 1, t: m.t, s: 1, ox: 0, oy: 0, bg: '#ffffff', dirty: false }));
  const first = p.media.find((m) => m.type === 'image');
  draft.canvasRatio = first && first.w ? first.w / first.h : 1;
  draft.confirmed = true; // already-posted-format files don't need the editor
  hideMsg(); renderAll();
  await Promise.all(draft.items.filter((it) => it.kind === 'image').map((it) => loadImage(it.url, true).then((img) => { it.el = img; it.w = img.naturalWidth; it.h = img.naturalHeight; }).catch(() => {})));
  if (draft.id === p.id) renderEditor();
}

document.querySelectorAll('.st-opt').forEach((b) => { b.onclick = () => { draft.status = b.dataset.status; draft.dirty = true; renderEditor(); }; });
document.querySelectorAll('.radio').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
function setMode(mode) { draft.mode = mode; draft.dirty = true; renderEditor(); }

function openExactPicker() {
  openPicker({ mode: 'datetime', value: draft.exact, top: 218, onOk: (v) => { draft.exact = v; draft.mode = 'exact'; draft.dirty = true; hideMsg(); renderEditor(); } });
}
$('exactLabel').onclick = $('exactValue').onclick = () => { if (draft.mode !== 'exact') setMode('exact'); openExactPicker(); };

// Daily interval: ONE rule for all interval posts — changes save right away.
let ivTimer = null;
function changeInterval(fn) {
  fn(data.settings.interval); renderHeader(); renderList();
  clearTimeout(ivTimer);
  const snapshot = { ...data.settings.interval };
  ivTimer = setTimeout(() => save((d) => { d.settings.interval = snapshot; }, { message: 'Change daily interval', done: 'DAILY INTERVAL UPDATED FOR ALL POSTS' }), 900);
}
$('intervalLabel').onclick = () => setMode('interval');
$('intervalTime').onclick = () => {
  if (draft.mode !== 'interval') setMode('interval');
  openPicker({ mode: 'time', value: data.settings.interval.time, top: 241, onOk: (v) => changeInterval((iv) => { iv.time = v; }) });
};

// ---------- date / time picker (calendar + hour/minute) ----------
let dtp = null;
const pad2 = (n) => String(n).padStart(2, '0');
function nowInTz() {
  const s = new Intl.DateTimeFormat('sv-SE', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now()));
  const [d, t] = s.split(' '); const [y, m, dd] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number);
  return { y, m, d: dd, h, mi, ymd: d };
}
function openPicker(opts) {
  const now = nowInTz();
  let y = now.y, m = now.m, d = null, h = 12, mi = 0;
  if (opts.mode === 'time' && opts.value) [h, mi] = opts.value.split(':').map(Number);
  if (opts.mode === 'datetime' && opts.value) { const [ds, ts] = opts.value.split('T'); [y, m, d] = ds.split('-').map(Number); [h, mi] = ts.split(':').map(Number); }
  dtp = { ...opts, y, m, d, h, mi, vy: y, vm: m, now };
  $('dtp').style.top = opts.top + 'px';
  $('dtp').classList.toggle('time-only', opts.mode === 'time');
  $('dtp').hidden = false;
  renderPicker();
}
function closePicker() { dtp = null; $('dtp').hidden = true; }
function renderPicker() {
  const p = dtp, now = p.now;
  const first = (new Date(Date.UTC(p.vy, p.vm - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(p.vy, p.vm, 0)).getUTCDate();
  const atStart = p.vy < now.y || (p.vy === now.y && p.vm <= now.m);
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w) => `<span class="wd">${w}</span>`).join('') + '<span></span>'.repeat(first);
  for (let i = 1; i <= days; i++) {
    const ymd = `${p.vy}-${pad2(p.vm)}-${pad2(i)}`;
    const sel = p.d && p.y === p.vy && p.m === p.vm && p.d === i;
    cells += `<button class="day${sel ? ' sel' : ''}${ymd === now.ymd ? ' today' : ''}" data-day="${i}"${ymd < now.ymd ? ' disabled' : ''}>${i}</button>`;
  }
  $('dtp').innerHTML = `
    <div class="cal-head"><button class="xb" data-act="pm"${atStart ? ' disabled' : ''}>←</button><span class="month">${MONTHS[p.vm - 1]} ${p.vy}</span><button class="xb" data-act="nm">→</button></div>
    <div class="grid">${cells}</div>
    <div class="time-row"><span class="sb">TIME</span>
      <button class="xb" data-act="h-">←</button><span class="num">${pad2(p.h)}</span><button class="xb" data-act="h+">→</button>
      <span>:</span>
      <button class="xb" data-act="m-">←</button><span class="num">${pad2(p.mi)}</span><button class="xb" data-act="m+">→</button></div>
    <div class="foot"><button class="u sb rel" data-act="ok">OK</button></div>`;
}
$('dtp').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !dtp) return;
  const p = dtp, act = b.dataset.act;
  if (b.dataset.day) { p.y = p.vy; p.m = p.vm; p.d = +b.dataset.day; }
  else if (act === 'pm') { p.vm--; if (p.vm < 1) { p.vm = 12; p.vy--; } }
  else if (act === 'nm') { p.vm++; if (p.vm > 12) { p.vm = 1; p.vy++; } }
  else if (act === 'h-') p.h = (p.h + 23) % 24;
  else if (act === 'h+') p.h = (p.h + 1) % 24;
  else if (act === 'm-') p.mi = (Math.ceil(p.mi / 5) * 5 + 55) % 60;  // 5-minute steps
  else if (act === 'm+') p.mi = (Math.floor(p.mi / 5) * 5 + 5) % 60;
  else if (act === 'ok') {
    if (p.mode === 'datetime' && !p.d) { toast('PICK A DAY FIRST', true); return; }
    const v = p.mode === 'time' ? `${pad2(p.h)}:${pad2(p.mi)}` : `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.h)}:${pad2(p.mi)}`;
    const ok = p.onOk; closePicker(); ok(v); return;
  }
  renderPicker();
});
// close panels on outside click / Escape
document.addEventListener('mousedown', (e) => {
  if (dtp && !e.target.closest('#dtp, #exactLabel, #exactValue, #intervalTime')) closePicker();
  if (!$('accPanel').hidden && !e.target.closest('#accPanel, #btnAccount')) $('accPanel').hidden = true;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (dtp) closePicker(); $('accPanel').hidden = true; } });
$('winDown').onclick = () => changeInterval((iv) => { iv.window = Math.max(WINDOW_MIN, iv.window - 10); });
$('winUp').onclick = () => changeInterval((iv) => { iv.window = Math.min(WINDOW_MAX, iv.window + 10); });

$('caption').oninput = (e) => { draft.caption = e.target.value; draft.dirty = true; updateCount(); };

// ---------- loading media ----------
$('btnLoad').onclick = () => $('fileInput').click();
$('btnClearMedia').onclick = () => { // removes the image/video currently shown
  if (!draft.items.length) return;
  draft.items.splice(draft.idx, 1); draft.confirmed = false; draft.dirty = true;
  if (!imagesOf().length && !draft.userCanvas) draft.canvasRatio = null;
  renderEditor();
};
$('fileInput').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
const pv = $('preview');
pv.ondragover = (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); pv.classList.add('drag'); } };
pv.ondragleave = () => pv.classList.remove('drag');
pv.ondrop = (e) => { e.preventDefault(); pv.classList.remove('drag'); addFiles([...e.dataTransfer.files]); };
pv.onclick = () => { if (draft.items.length) openPopup(false); else $('fileInput').click(); };
$('prevMedia').onclick = () => { const n = draft.items.length; draft.idx = (draft.idx - 1 + n) % n; renderEditor(); };
$('nextMedia').onclick = () => { const n = draft.items.length; draft.idx = (draft.idx + 1) % n; renderEditor(); };

function loadImage(src, cors) {
  return new Promise((res, rej) => { const i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
function videoMeta(url) {
  return new Promise((res, rej) => {
    const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
    v.onloadedmetadata = () => res({ w: v.videoWidth, h: v.videoHeight, sec: v.duration });
    v.onerror = rej; v.src = url;
  });
}

async function addFiles(files) {
  const problems = [];
  for (const f of files) {
    if (draft.items.length >= IG.maxCarousel) { problems.push(`A POST CAN HOLD AT MOST ${IG.maxCarousel} IMAGES/VIDEOS.`); break; }
    const url = URL.createObjectURL(f);
    if (f.type.startsWith('video/')) {
      const V = IG.video; const mb = f.size / 1048576;
      if (!V.types.includes(f.type)) { problems.push(`${f.name}: VIDEO MUST BE MP4 OR MOV.`); continue; }
      if (mb > V.githubMaxMB) { problems.push(`${f.name}: ${mb.toFixed(0)} MB — GITHUB ONLY ACCEPTS FILES UNDER ${V.githubMaxMB} MB.`); continue; }
      let meta; try { meta = await videoMeta(url); } catch { problems.push(`${f.name}: COULD NOT READ THIS VIDEO.`); continue; }
      if (meta.sec < V.minSec || meta.sec > V.maxSec) { problems.push(`${f.name}: VIDEO MUST BE 3 SECONDS TO 15 MINUTES LONG.`); continue; }
      if (meta.w > 1920) problems.push(`${f.name}: WIDER THAN 1920 PX — INSTAGRAM MAY REJECT IT.`);
      draft.items.push({ kind: 'video', file: f, url, w: meta.w, h: meta.h, t: Math.round(meta.sec * 25) / 100, ext: f.type === 'video/quicktime' ? 'mov' : 'mp4' });
    } else if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name)) {
      try {
        const img = await loadImage(url);
        draft.items.push({ kind: 'image', file: f, url, el: img, w: img.naturalWidth, h: img.naturalHeight, s: 1, ox: 0, oy: 0, bg: '#ffffff', dirty: true });
      } catch { problems.push(`${f.name}: THIS BROWSER CAN'T READ IT${/heic/i.test(f.name) ? ' (HEIC — EXPORT AS JPG FIRST)' : ''}.`); }
    } else problems.push(`${f.name}: NOT AN IMAGE OR VIDEO.`);
  }
  const imgs = imagesOf();
  if (imgs.length && !draft.userCanvas) draft.canvasRatio = clampRatio(imgs[0].w / imgs[0].h);
  draft.confirmed = false; draft.dirty = true;
  draft.idx = Math.max(0, draft.items.length - 1);
  problems.length ? showMsg(problems.join('\n')) : hideMsg();
  renderEditor();
}
const imagesOf = () => draft.items.filter((i) => i.kind === 'image');

/** Agreed rule: open the image editor on COMMIT when a single image is outside Instagram's shape
 *  limits, or a carousel has images of different shapes. */
function needsEditor() {
  if (draft.confirmed) return false;
  const imgs = imagesOf(); if (!imgs.length) return false;
  const rs = imgs.map((i) => i.w / i.h);
  const outside = rs.some((r) => r < IG.minRatio - 0.005 || r > IG.maxRatio + 0.005);
  const differ = rs.some((r) => Math.abs(r - rs[0]) > 0.01);
  return outside || differ;
}

// ---------- commit ----------
$('btnCommit').onclick = () => commit();

async function commit() {
  hideMsg();
  const errs = [];
  if (!draft.items.length) errs.push('ADD AT LEAST ONE IMAGE OR VIDEO.');
  const cap = draft.caption;
  if (cap.length > IG.captionMax) errs.push(`TEXT IS ${cap.length - IG.captionMax} CHARACTERS TOO LONG.`);
  if ((cap.match(/#[\p{L}\p{N}_]+/gu) || []).length > IG.hashtagMax) errs.push(`MAX ${IG.hashtagMax} HASHTAGS.`);
  if ((cap.match(/@[\w.]+/g) || []).length > IG.mentionMax) errs.push(`MAX ${IG.mentionMax} @MENTIONS.`);
  if (draft.mode === 'exact') {
    if (!draft.exact) errs.push('PICK A DATE / TIME.');
    else if (draft.status === 'queue' && zonedToUtc(...draft.exact.split('T'), tz()) < Date.now() + 60000) errs.push('THAT DATE / TIME HAS ALREADY PASSED.');
  }
  if (errs.length) return showMsg(errs.join('\n'));
  if (needsEditor()) { openPopup(true); return; }
  if (busy) return toast('STILL SAVING — ONE MOMENT', true);

  // Render images to Instagram-ready JPGs (1080 px wide); videos go up as they are.
  const uploads = [], media = [];
  let n = 0;
  toast('PREPARING IMAGES…', false, true);
  for (const it of draft.items) {
    if (it.remotePath && !it.dirty) { media.push({ path: it.remotePath, type: it.kind, w: it.w, h: it.h, ...(it.kind === 'video' ? { t: it.t } : {}) }); continue; }
    n++;
    if (it.kind === 'image') {
      const blob = await renderJpeg(it);
      const path = `media/${draft.id}-${n}-${uid().slice(-5)}.jpg`;
      uploads.push({ path, blob });
      media.push({ path, type: 'image', w: IG.outWidth, h: Math.round(IG.outWidth / (draft.canvasRatio || 1)) });
    } else {
      const path = `media/${draft.id}-${n}-${uid().slice(-5)}.${it.ext || 'mp4'}`;
      uploads.push({ path, blob: it.file });
      media.push({ path, type: 'video', w: it.w, h: it.h, t: it.t });
    }
  }
  const d0 = draft;
  const ok = await save((d) => {
    let p = d.posts.find((x) => x.id === d0.id);
    const old = p ? p.media.map((m) => m.path) : [];
    const fields = { status: d0.status, mode: d0.mode, exact: d0.mode === 'exact' ? d0.exact : '', caption: d0.caption, media, error: null, failedAt: null };
    if (p) Object.assign(p, fields);
    else { p = { id: d0.id, createdAt: new Date().toISOString(), jitter: Math.round((Math.random() * 2 - 1) * 1000) / 1000, ...fields }; d.posts.push(p); }
    const keep = new Set(media.map((m) => m.path));
    return { deletes: old.filter((x) => !keep.has(x)) };
  }, { uploads, message: d0.isNew ? 'Add post' : 'Edit post', saving: 'UPLOADING…', done: 'COMMITTED' });
  if (ok) {
    for (const u of uploads) if (!localMedia.has(u.path)) localMedia.set(u.path, URL.createObjectURL(u.blob));
    if (draft === d0) { draft = newDraft(); renderAll(); }
  }
}

function showMsg(t) { toast(t, true); }
function hideMsg() {}

// ======================================================================
// IMAGE EDITOR POPUP
// ======================================================================
let pop = null; // { i, fromCommit }
const sliderToRatio = (v) => (v <= 0 ? 1 + -v * (IG.maxRatio - 1) : 1 / (1 + v * (1 / IG.minRatio - 1)));
const ratioToSlider = (r) => (r >= 1 ? -(r - 1) / (IG.maxRatio - 1) : (1 / r - 1) / (1 / IG.minRatio - 1));

function openPopup(fromCommit) {
  if (!draft.items.length) return;
  if (!draft.canvasRatio) draft.canvasRatio = 1;
  pop = { i: draft.items[draft.idx]?.kind === 'image' ? draft.idx : Math.max(0, draft.items.findIndex((x) => x.kind === 'image')), fromCommit };
  $('popup').hidden = false;
  drawGradient();
  drawStage();
}
function popItem() { return draft.items[pop.i]; }
function markDirty(all) { (all ? imagesOf() : [popItem()]).forEach((it) => { it.dirty = true; }); draft.dirty = true; draft.confirmed = false; }

/** Figma-style slider: 1px track, small triangle knob under it. value 0..1 */
function makeSlider(el, onInput) {
  const knob = el.querySelector('.knob');
  const api = {
    set(v) { api.v = Math.max(0, Math.min(1, v)); knob.style.left = (api.v * 74) + 'px'; },
    disabled(d) { el.classList.toggle('disabled', d); },
  };
  let drag = false;
  const at = (e) => { const r = el.getBoundingClientRect(); api.set((e.clientX - r.left) / r.width); onInput(api.v); };
  el.onpointerdown = (e) => { drag = true; el.setPointerCapture(e.pointerId); at(e); };
  el.onpointermove = (e) => { if (drag) at(e); };
  el.onpointerup = el.onpointercancel = () => { drag = false; };
  return api;
}
const canvasSlider = makeSlider($('canvasSlider'), (v) => { draft.canvasRatio = sliderToRatio(v * 2 - 1); draft.userCanvas = true; markDirty(true); drawStage(); });
const sizeSlider = makeSlider($('sizeSlider'), (v) => { popItem().s = Math.exp((v * 2 - 1) * 1.6); markDirty(); drawStage(); });

function drawStage() {
  const it = popItem();
  const n = draft.items.length;
  $('popCount').textContent = `${pop.i + 1}/${n}`;
  $('popPrev').disabled = $('popNext').disabled = n < 2;
  const isImg = it.kind === 'image';
  canvasSlider.disabled(!isImg); sizeSlider.disabled(!isImg);
  $('fitCanvas').disabled = $('fitImage').disabled = !isImg;
  $('stageNote').hidden = isImg; $('stageNote').textContent = isImg ? '' : 'VIDEO — NO EDITING. IT WILL BE POSTED AS IS.';
  const cv = $('stageCanvas'); cv.style.display = isImg ? 'block' : 'none';
  canvasSlider.set((ratioToSlider(draft.canvasRatio) + 1) / 2);
  if (!isImg) return;
  sizeSlider.set((Math.log(it.s || 1) / 1.6 + 1) / 2);
  const maxW = 727, maxH = 676; // inside the black frame (1px sides, Figma's 71/81px top/bottom balance)
  const r = draft.canvasRatio;
  let w = maxW, h = w / r; if (h > maxH) { h = maxH; w = h * r; }
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = Math.round(w) + 'px'; cv.style.height = Math.round(h) + 'px';
  paint(cv.getContext('2d'), it, cv.width, cv.height);
}

$('fitCanvas').onclick = () => { Object.assign(popItem(), { s: 1, ox: 0, oy: 0 }); markDirty(); drawStage(); };
$('fitImage').onclick = () => {
  const it = popItem();
  draft.canvasRatio = clampRatio(it.w / it.h); draft.userCanvas = true;
  Object.assign(it, { s: coverScale(it, draft.canvasRatio), ox: 0, oy: 0 });
  markDirty(true); drawStage();
};
$('popPrev').onclick = () => { pop.i = (pop.i - 1 + draft.items.length) % draft.items.length; drawStage(); };
$('popNext').onclick = () => { pop.i = (pop.i + 1) % draft.items.length; drawStage(); };
$('popOk').onclick = closePopup;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) closePopup(); });
function closePopup() {
  const fromCommit = pop.fromCommit;
  draft.confirmed = true; draft.idx = pop.i; pop = null;
  $('popup').hidden = true; renderEditor();
  if (fromCommit) commit();
}

// drag to move, wheel to scale
(() => {
  const cv = $('stageCanvas'); let start = null;
  cv.onpointerdown = (e) => { const it = popItem(); start = { x: e.clientX, y: e.clientY, ox: it.ox || 0, oy: it.oy || 0 }; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = (e) => {
    if (!start) return; const it = popItem(); const r = cv.getBoundingClientRect();
    it.ox = start.ox + (e.clientX - start.x) / r.width; it.oy = start.oy + (e.clientY - start.y) / r.height; markDirty(); drawStage();
  };
  cv.onpointerup = cv.onpointercancel = () => { start = null; };
  cv.onwheel = (e) => { e.preventDefault(); const it = popItem(); it.s = Math.min(5, Math.max(0.2, (it.s || 1) * Math.exp(-e.deltaY * 0.0015))); markDirty(); drawStage(); };
})();

// colour picker: hue left→right, lighter toward the top, darker toward the bottom
function drawGradient() {
  const c = $('gradient'), dpr = window.devicePixelRatio || 1;
  c.width = Math.round(181 * dpr); c.height = Math.round(65 * dpr);
  const ctx = c.getContext('2d'), w = c.width, h = c.height;
  const hue = ctx.createLinearGradient(0, 0, w, 0);
  ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'].forEach((col, i, a) => hue.addColorStop(i / (a.length - 1), col));
  ctx.fillStyle = hue; ctx.fillRect(0, 0, w, h);
  const v = ctx.createLinearGradient(0, 0, 0, h);
  v.addColorStop(0, 'rgba(255,255,255,0.92)'); v.addColorStop(0.45, 'rgba(255,255,255,0)'); v.addColorStop(0.55, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.9)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
}
function setBg(col) { const it = popItem(); if (!it || it.kind !== 'image') return; it.bg = col; markDirty(); drawStage(); }
document.querySelectorAll('.picker .swatch[data-color]').forEach((s) => { s.onclick = () => setBg(s.dataset.color); });
(() => {
  const c = $('gradient'); let down = false;
  const pick = (e) => {
    const r = c.getBoundingClientRect();
    const x = Math.max(0, Math.min(c.width - 1, Math.round((e.clientX - r.left) * c.width / r.width)));
    const y = Math.max(0, Math.min(c.height - 1, Math.round((e.clientY - r.top) * c.height / r.height)));
    const [R, G, B] = c.getContext('2d').getImageData(x, y, 1, 1).data;
    setBg('#' + [R, G, B].map((n) => n.toString(16).padStart(2, '0')).join(''));
  };
  c.onpointerdown = (e) => { down = true; c.setPointerCapture(e.pointerId); pick(e); };
  c.onpointermove = (e) => { if (down) pick(e); };
  c.onpointerup = () => { down = false; };
})();

// ======================================================================
// MISC
// ======================================================================
let toastTimer;
function toast(msg, err = false, sticky = false) {
  const t = $('toast'); t.hidden = false; t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer); if (!sticky) toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 2500);
}
window.addEventListener('beforeunload', (e) => { if (draft.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('focus', () => refresh());
setInterval(() => { if (!document.hidden && !pop) refresh(); }, 60000);

// ======================================================================
// CONNECT + START
// ======================================================================
function guessRepo() {
  const h = location.hostname;
  if (!h.endsWith('.github.io')) return '';
  const owner = h.split('.')[0];
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return `${owner}/${seg && !seg.includes('.') ? seg : h}`;
}

async function start() {
  if (new URLSearchParams(location.search).has('demo')) return startDemo();
  let cfg = null;
  try { cfg = JSON.parse(localStorage.getItem(CFG_KEY)); } catch {}
  if (!cfg) return showConnect();
  store = new GitHubStore(cfg);
  try { data = await store.load(); renderAll(); }
  catch (e) { showConnect('COULD NOT LOAD: ' + e.message.toUpperCase()); }
}

function showConnect(msg) {
  $('connect').hidden = false;
  $('cfgRepo').value = $('cfgRepo').value || guessRepo();
  if (msg) { $('cfgMsg').hidden = false; $('cfgMsg').textContent = msg; }
}
$('cfgSave').onclick = async () => {
  const [owner, repo] = $('cfgRepo').value.trim().split('/');
  const cfg = { owner, repo, branch: $('cfgBranch').value.trim() || 'main', token: $('cfgToken').value.trim() };
  if (!owner || !repo || !cfg.token) { $('cfgMsg').hidden = false; $('cfgMsg').textContent = 'FILL IN ALL THREE FIELDS.'; return; }
  store = new GitHubStore(cfg);
  try {
    data = await store.load();
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch {}
    $('connect').hidden = true; renderAll();
  } catch (e) { $('cfgMsg').hidden = false; $('cfgMsg').textContent = 'COULD NOT CONNECT: ' + e.message.toUpperCase(); }
};
$('cfgDemo').onclick = () => { $('connect').hidden = true; startDemo(); };
// ---------- account panel ----------
function renderAccount() {
  const acc = data.system?.account, err = data.system?.lastError;
  const a = $('apHandle'); a.textContent = acc ? '@' + acc.toUpperCase() : 'NOT CONNECTED YET';
  if (acc) a.href = `https://www.instagram.com/${acc}/`; else a.removeAttribute('href');
  $('apDot').className = 'dot inl ' + (err ? 'red' : acc ? 'green' : 'yellow');
  $('apStatus').textContent = err ? err.toUpperCase() : acc ? 'OK — READY TO POST' : 'WAITING FOR THE FIRST CHECK';
  $('apRepo').textContent = store?.demo ? 'DEMO — NOTHING IS SAVED' : `${store.owner}/${store.repo}`;
  $('apDisconnect').disabled = !!store?.demo;
}
$('btnAccount').onclick = () => { const p = $('accPanel'); if (p.hidden) { renderAccount(); $('apMsg').textContent = ''; p.hidden = false; } else p.hidden = true; };
$('accClose').onclick = () => { $('accPanel').hidden = true; };
$('apDisconnect').onclick = () => { if (confirm('Disconnect this browser from GitHub? (Your queue stays safe in GitHub.)')) { try { localStorage.removeItem(CFG_KEY); } catch {} location.reload(); } };
$('apSave').onclick = async () => {
  const key = $('apKey').value.trim(), msg = $('apMsg');
  msg.className = 'ap-msg';
  if (!key) { msg.textContent = 'PASTE A KEY FIRST.'; return; }
  msg.textContent = 'CHECKING THE KEY…';
  let username = '';
  if (store.demo) username = 'new_account';
  else {
    try { // ask Meta which Instagram account the key belongs to (new "Unified login" keys first, then older Instagram-login keys)
      const k = encodeURIComponent(key);
      let r = await fetch(`https://graph.facebook.com/v26.0/me/assigned_instagram_accounts?fields=id,username&access_token=${k}`);
      let j = await r.json();
      if (r.ok && !j.error) {
        if (!(j.data || []).length) { msg.textContent = 'THIS KEY HAS NO INSTAGRAM ACCOUNT. ADD THE ACCOUNT TO YOUR BUSINESS PORTFOLIO AND GENERATE THE KEY AGAIN.'; return; }
        username = j.data[0].username || '';
      } else {
        r = await fetch(`https://graph.instagram.com/v26.0/me?fields=user_id,username&access_token=${k}`);
        j = await r.json();
        if (!r.ok || j.error) { msg.textContent = 'META DID NOT ACCEPT THIS KEY. COPY IT AGAIN?'; return; }
        username = j.username || '';
      }
    } catch { /* the browser couldn't reach Meta directly — the poster will confirm the account */ }
    try { // store it as the encrypted GitHub secret the poster reads
      msg.textContent = 'SAVING…';
      const { sealToBase64 } = await import('./sealedbox.js');
      const pk = await store.api('/actions/secrets/public-key');
      await store.api('/actions/secrets/IG_ACCESS_TOKEN', { method: 'PUT', body: JSON.stringify({ encrypted_value: sealToBase64(key, pk.key), key_id: pk.key_id }) });
    } catch (e) {
      msg.textContent = e.status === 403 || e.status === 404 ? 'YOUR GITHUB KEY NEEDS “SECRETS: READ AND WRITE” (SETUP.md, STEP 5).' : 'COULD NOT SAVE: ' + String(e.message).toUpperCase();
      return;
    }
  }
  const ok = await save((d) => { d.system ||= {}; d.system.account = username; d.system.lastError = ''; }, { message: 'Change Instagram account', done: 'ACCOUNT SAVED' });
  if (!ok) { msg.textContent = 'THE KEY IS SAVED, BUT THE PAGE COULD NOT UPDATE. RELOAD TO SEE IT.'; return; }
  $('apKey').value = '';
  msg.className = 'ap-msg ok';
  msg.textContent = username ? `SAVED. NOW POSTING AS @${username.toUpperCase()}.` : 'SAVED. THE ACCOUNT NAME APPEARS AFTER THE NEXT CHECK.';
  if (!store.demo) { try { await store.runPublisher(); } catch {} }
  renderAccount();
};

async function startDemo() {
  const swatch = async (w, h, hue, label) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.fillStyle = `hsl(${hue} 45% 62%)`; x.fillRect(0, 0, w, h);
    x.fillStyle = `hsl(${hue} 50% 35%)`; x.font = `600 ${w / 9}px Inter, Arial`; x.textAlign = 'center'; x.fillText(label, w / 2, h / 2 + w / 30);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    const path = `media/demo-${label}.jpg`; localMedia.set(path, URL.createObjectURL(blob));
    return { path, type: 'image', w, h };
  };
  const now = Date.now(), day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  const local = (ms) => { const p = new Intl.DateTimeFormat('sv-SE', { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)); return p.replace(' ', 'T'); };
  const seed = emptyData();
  seed.system.account = 'demo';
  seed.posts = [
    { id: 'd1', status: 'live', mode: 'interval', caption: 'Morning light over the studio. #process #studio', media: [await swatch(1080, 1080, 140, 'A1'), await swatch(1080, 1080, 160, 'A2'), await swatch(1080, 1080, 180, 'A3')], publishedAt: iso(now - day), permalink: 'https://www.instagram.com/', jitter: 0 },
    { id: 'd2', status: 'failed', mode: 'interval', caption: 'Sketchbook pages, week 12.', media: [await swatch(1080, 1350, 20, 'B1')], error: 'File not reachable', errorDetail: 'Instagram could not download the image from GitHub Pages (404).', failedAt: iso(now - day / 3), jitter: 0 },
    { id: 'd3', status: 'queue', mode: 'exact', exact: local(now + 2 * day).slice(0, 11) + '11:30', caption: 'Opening night — see you there! #exhibition', media: [await swatch(1080, 1080, 210, 'C1')], jitter: 0 },
    { id: 'd4', status: 'hold', mode: 'interval', caption: 'Work in progress, not sure about this one yet.', media: [await swatch(1080, 1080, 0, 'D1'), await swatch(1080, 1080, 30, 'D2')], jitter: 0.4 },
    { id: 'd5', status: 'queue', mode: 'interval', caption: 'New series: ceramics, part one. #ceramics #handmade', media: [await swatch(1080, 1350, 45, 'E1')], jitter: -0.3 },
    { id: 'd6', status: 'queue', mode: 'interval', caption: 'Ceramics, part two.', media: [await swatch(1080, 566, 260, 'F1')], jitter: 0.8 },
  ];
  store = new DemoStore(seed);
  data = await store.load();
  renderAll();
  // test hook (demo mode only): load fixed content to compare against the Figma frames
  window.__igm = {
    async load(d, dr, t) {
      store.data = structuredClone(d); data = structuredClone(d);
      if (dr) {
        draft = { ...newDraft(), ...dr };
        for (const it of draft.items) { it.el = await loadImage(it.url); Object.assign(it, { s: 1, ox: 0, oy: 0, bg: '#ffffff' }); }
      }
      if (t) tab = t;
      renderAll();
    },
    openPopup: () => openPopup(false),
    async setItems(items, ratio) { draft.items = items; for (const it of items) { it.el = await loadImage(it.url); Object.assign(it, { s: 1, ox: 0, oy: 0, bg: '#ffffff' }); } draft.canvasRatio = ratio; draft.idx = 0; renderEditor(); },
  };
  toast('DEMO MODE — NOTHING IS SAVED');
}

start();
