// Runs scripts/publish.js against a fake Instagram API and a temp copy of the repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

function setup(posts, mock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'igm-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'schedule.js'), path.join(dir, 'schedule.js'));
  fs.copyFileSync(path.join(ROOT, 'scripts/publish.js'), path.join(dir, 'scripts/publish.js'));
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(dir, 'package.json'));
  fs.writeFileSync(path.join(dir, 'posts.json'), JSON.stringify({ settings: { timezone: 'America/New_York', interval: { time: '15:30', window: 10 } }, system: {}, posts }));
  fs.writeFileSync(path.join(dir, 'mock.mjs'), mock);
  return dir;
}
function run(dir, env = {}) {
  const log = path.join(dir, 'calls.json');
  const out = execFileSync('node', ['--import', './mock.mjs', 'scripts/publish.js'], {
    cwd: dir, env: { ...process.env, IG_ACCESS_TOKEN: 'tok', GITHUB_REPOSITORY: 'OPeter/instagram-manager', RESULTS_FILE: path.join(dir, 'res.json'), CALLS: log, ...env }, encoding: 'utf8',
  });
  return { out, data: JSON.parse(fs.readFileSync(path.join(dir, 'posts.json'), 'utf8')), calls: fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [] };
}

const MOCK = (failOn = '') => `
import fs from 'node:fs';
const calls = []; let n = 0;
const save = () => fs.writeFileSync(process.env.CALLS, JSON.stringify(calls));
globalThis.setTimeout = ((orig) => (fn, ms, ...a) => orig(fn, 0, ...a))(globalThis.setTimeout);
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); const body = opts.body ? Object.fromEntries(new URLSearchParams(opts.body)) : null;
  calls.push({ method: opts.method || 'GET', url, body }); save();
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if ((opts.method) === 'HEAD') return new Response('', { status: 200 });
  if (url.includes('/me?')) return json({ user_id: '1784', username: 'opeter' });
  if (${JSON.stringify(failOn)} && body && JSON.stringify(body).includes(${JSON.stringify(failOn)})) return json({ error: { message: 'Only photo or video can be accepted as media type.', code: 9004 } }, 400);
  if (url.endsWith('/media_publish')) return json({ id: 'M' + (++n) });
  if (url.endsWith('/media')) return json({ id: 'C' + (++n) });
  if (url.includes('fields=status_code')) return json({ status_code: 'FINISHED' });
  if (url.includes('fields=permalink')) return json({ permalink: 'https://www.instagram.com/p/abc/' });
  return json({ error: { message: 'unexpected ' + url } }, 500);
};`;

const due = { id: 'a', status: 'queue', mode: 'interval', jitter: 0, publishNow: true, caption: 'Hi #test', media: [{ path: 'media/a-1.jpg', type: 'image' }] };

test('single image: publishes, marks LIVE with link, uses Pages URL', () => {
  const dir = setup([due, { ...due, id: 'b', publishNow: false, status: 'hold' }], MOCK());
  const { data, calls } = run(dir);
  const a = data.posts.find((p) => p.id === 'a');
  assert.equal(a.status, 'live');
  assert.equal(a.permalink, 'https://www.instagram.com/p/abc/');
  assert.equal(a.publishNow, false);
  assert.equal(data.posts.find((p) => p.id === 'b').status, 'hold');
  assert.equal(data.system.account, 'opeter');
  const create = calls.find((c) => c.url.endsWith('/1784/media'));
  assert.equal(create.body.image_url, 'https://opeter.github.io/instagram-manager/media/a-1.jpg');
  assert.equal(create.body.caption, 'Hi #test');
});

test('carousel with a video: child containers, then CAROUSEL parent', () => {
  const post = { ...due, media: [{ path: 'media/a-1.jpg', type: 'image' }, { path: 'media/a-2.mp4', type: 'video' }] };
  const { data, calls } = run(setup([post], MOCK()));
  const creates = calls.filter((c) => c.url.endsWith('/media')).map((c) => c.body);
  assert.equal(creates[0].is_carousel_item, 'true');
  assert.equal(creates[1].media_type, 'VIDEO');
  assert.equal(creates[2].media_type, 'CAROUSEL');
  assert.equal(creates[2].children, 'C1,C2');
  assert.equal(data.posts[0].status, 'live');
});

test('single video posts as REELS', () => {
  const post = { ...due, media: [{ path: 'media/a-1.mp4', type: 'video' }] };
  const { calls } = run(setup([post], MOCK()));
  assert.equal(calls.find((c) => c.url.endsWith('/media')).body.media_type, 'REELS');
});

test('Instagram error → FAILED with reason', () => {
  const { data } = run(setup([due], MOCK('a-1.jpg')));
  assert.equal(data.posts[0].status, 'failed');
  assert.equal(data.posts[0].error, 'File type rejected');
  assert.match(data.posts[0].errorDetail, /Only photo or video/);
});

test('nothing due → posts.json untouched after first run', () => {
  const dir = setup([{ ...due, publishNow: false, mode: 'exact', exact: '2099-01-01T10:00' }], MOCK());
  run(dir); // first run records the account name
  const before = fs.readFileSync(path.join(dir, 'posts.json'), 'utf8');
  run(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'posts.json'), 'utf8'), before);
});

test('--apply re-applies saved results without calling Instagram', () => {
  const dir = setup([due], MOCK());
  run(dir);
  fs.writeFileSync(path.join(dir, 'posts.json'), JSON.stringify({ settings: { timezone: 'America/New_York', interval: { time: '15:30', window: 10 } }, system: {}, posts: [due] }));
  fs.rmSync(path.join(dir, 'calls.json'));
  execFileSync('node', ['--import', './mock.mjs', 'scripts/publish.js', '--apply', path.join(dir, 'res.json')], { cwd: dir, env: { ...process.env, CALLS: path.join(dir, 'calls.json') } });
  const d = JSON.parse(fs.readFileSync(path.join(dir, 'posts.json'), 'utf8'));
  assert.equal(d.posts[0].status, 'live');
  assert.equal(fs.existsSync(path.join(dir, 'calls.json')), false);
});
