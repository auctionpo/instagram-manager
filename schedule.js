// Shared scheduling logic — used by the editor page (browser) and by scripts/publish.js (GitHub Action).
// Keeping one copy means the dates you see in the editor are exactly the dates the poster uses.

// If the daily slot has passed by more than this, today's slot is skipped and the queue starts tomorrow.
export const LATE_GRACE_MIN = 120;
export const WINDOW_MIN = 10;
export const WINDOW_MAX = 60;

// ---------- time zone helpers (no libraries) ----------

function fmtParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = {};
  for (const { type, value } of f.formatToParts(new Date(ms))) p[type] = value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}

function tzOffset(ms, tz) {
  const p = fmtParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** "YYYY-MM-DD" of a moment, in the given time zone */
export function ymdInTz(ms, tz) {
  const p = fmtParts(ms, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** minutes since local midnight of a moment, in the given time zone */
export function minutesInTz(ms, tz) {
  const p = fmtParts(ms, tz);
  return p.h * 60 + p.mi;
}

/** wall-clock date "YYYY-MM-DD" + time "HH:MM" in tz → UTC milliseconds */
export function zonedToUtc(ymd, hm, tz) {
  const [y, m, d] = ymd.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - tzOffset(guess, tz);
  t = guess - tzOffset(t, tz); // second pass handles DST edges
  return t;
}

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function hmToMin(hm) {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

// ---------- the schedule ----------

/**
 * Works out when every queued post will go out.
 * Rules (agreed in design):
 *  - Daily-interval posts go out one per day, in list order, at settings.interval.time ± window/2.
 *  - Exact posts go out at their own date/time and take that day: daily posts skip it.
 *  - HOLD posts give up their slot; the queue closes the gap.
 *  - If something was already published today, the daily queue starts tomorrow.
 * Returns { [postId]: { date: 'YYYY-MM-DD', at: utcMs, kind: 'interval'|'exact' } }
 */
export function computeSchedule(data, nowMs = Date.now()) {
  const tz = data.settings?.timezone || 'UTC';
  const iv = data.settings?.interval || { time: '15:30', window: 10 };
  const half = (iv.window || WINDOW_MIN) / 2;
  const today = ymdInTz(nowMs, tz);
  const out = {};
  const taken = new Set();

  for (const p of data.posts) {
    if (p.mode === 'exact' && p.exact && p.status === 'queue') {
      const [date, time] = p.exact.split('T');
      out[p.id] = { date, at: zonedToUtc(date, time, tz), kind: 'exact' };
      taken.add(date);
    }
    if (p.status === 'live' && p.publishedAt && ymdInTz(Date.parse(p.publishedAt), tz) === today) {
      taken.add(today);
    }
  }

  let day = today;
  if (minutesInTz(nowMs, tz) > hmToMin(iv.time) + half + LATE_GRACE_MIN) day = addDays(today, 1);

  for (const p of data.posts) {
    if (p.status !== 'queue' || p.mode !== 'interval') continue;
    while (taken.has(day)) day = addDays(day, 1);
    const jitter = typeof p.jitter === 'number' ? p.jitter : 0;
    const at = zonedToUtc(day, iv.time, tz) + Math.round(jitter * half * 60000);
    out[p.id] = { date: day, at, kind: 'interval' };
    day = addDays(day, 1);
  }
  return out;
}

/** Posts that should be published right now (oldest first). */
export function duePosts(data, nowMs = Date.now()) {
  const sched = computeSchedule(data, nowMs);
  return data.posts
    .filter((p) => p.status === 'queue' && (p.publishNow || (sched[p.id] && sched[p.id].at <= nowMs)))
    .sort((a, b) => (a.publishNow ? -1 : b.publishNow ? 1 : sched[a.id].at - sched[b.id].at));
}

/** Instagram rules the editor checks before COMMIT. */
export const IG = {
  minRatio: 4 / 5,      // tallest feed image (portrait 4:5)
  maxRatio: 1.91,       // widest feed image (landscape 1.91:1)
  maxCarousel: 20,
  captionMax: 2200,
  hashtagMax: 30,
  mentionMax: 20,
  outWidth: 1080,
  video: { minSec: 3, maxSec: 15 * 60, maxMB: 300, githubMaxMB: 100, types: ['video/mp4', 'video/quicktime'] },
};
