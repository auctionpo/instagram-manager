// Posts whatever is due from posts.json to Instagram. Run by .github/workflows/publish.yml.
//
//   node scripts/publish.js                      publish due posts, update posts.json, save results
//   node scripts/publish.js --apply <file>       only re-apply saved results (used if the push had to retry)
//
// Env: IG_ACCESS_TOKEN (required), PAGES_URL (optional),
//      IG_API_VERSION (default v26.0), DRY_RUN=1 (log only), RESULTS_FILE (default /tmp/publish-results.json)

import fs from 'node:fs';
import { duePosts } from '../schedule.js';

const FILE = new URL('../posts.json', import.meta.url);
const RESULTS = process.env.RESULTS_FILE || '/tmp/publish-results.json';
const VER = process.env.IG_API_VERSION || 'v26.0';
// Two kinds of Instagram key exist:
//  - "Unified login" (all Meta apps created since late Oct 2026): a business system-user key, used on graph.facebook.com
//  - "Instagram login" (older apps): an Instagram user key, used on graph.instagram.com
// The poster works out which one it was given.
const HOSTS = { unified: `https://graph.facebook.com/${VER}`, instagram: `https://graph.instagram.com/${VER}` };
let API = HOSTS.unified;
const TOKEN = process.env.IG_ACCESS_TOKEN || '';
const DRY = process.env.DRY_RUN === '1';
const MAX_PER_RUN = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readData = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const writeData = (d) => fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + '\n');

class IgError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}
class NotReady extends Error {}

/** Finds the Instagram account the key belongs to, and which Meta address to use. */
async function whichAccount(preferred) {
  // Unified-login key: list the Instagram accounts shared with it
  API = HOSTS.unified;
  try {
    const r = await ig('GET', '/me/assigned_instagram_accounts', { fields: 'id,username' });
    const list = r.data || [];
    if (list.length) {
      const pick = list.find((a) => preferred && a.username?.toLowerCase() === preferred.toLowerCase()) || list[0];
      console.log(`Unified-login key → @${pick.username} (${list.length} account(s) shared)`);
      return pick;
    }
    throw new Error('No Instagram account is shared with this key — add it to the business portfolio and generate the key again');
  } catch (e) {
    if (/No Instagram account is shared/.test(e.message)) throw e;
  }
  // Instagram-login key (older apps)
  API = HOSTS.instagram;
  try {
    const me = await ig('GET', '/me', { fields: 'user_id,username' });
    console.log(`Instagram-login key → @${me.username}`);
    return { id: me.user_id || me.id, username: me.username };
  } catch {
    throw new Error('Instagram key not accepted — use ACCOUNT to add a new one');
  }
}

function pagesBase() {
  if (process.env.PAGES_URL) return process.env.PAGES_URL.replace(/\/?$/, '/');
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
  const host = `${owner.toLowerCase()}.github.io`;
  return repo.toLowerCase() === host ? `https://${host}/` : `https://${host}/${repo}/`;
}

async function ig(method, path, params = {}) {
  const url = new URL(API + path);
  let body;
  if (method === 'GET') { for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v); url.searchParams.set('access_token', TOKEN); }
  else body = new URLSearchParams({ ...params, access_token: TOKEN });
  const res = await fetch(url, { method, body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    throw new IgError((e.error_user_msg || e.message || `HTTP ${res.status}`).slice(0, 140), e.code);
  }
  return json;
}

async function waitUntilReachable(url) {
  for (let i = 0; i < 18; i++) { // up to 3 minutes — GitHub Pages may still be deploying a fresh upload
    const r = await fetch(url, { method: 'HEAD' }).catch(() => null);
    if (r && r.ok) return;
    await sleep(10000);
  }
  throw new NotReady(`File not online yet: ${url}`);
}

async function waitForContainer(id) {
  for (let i = 0; i < 60; i++) { // up to 5 minutes (videos need processing)
    const { status_code: s, status } = await ig('GET', `/${id}`, { fields: 'status_code,status' });
    if (s === 'FINISHED' || s === 'PUBLISHED') return;
    if (s === 'ERROR' || s === 'EXPIRED') throw new IgError(`Instagram could not process the file (${status || s})`);
    await sleep(5000);
  }
  throw new IgError('Instagram took too long to process the file');
}

async function publish(post, igId) {
  const base = pagesBase();
  const items = post.media.map((m) => ({ ...m, url: base + m.path }));
  for (const it of items) await waitUntilReachable(it.url);
  if (DRY) { console.log(`[dry run] would publish ${post.id}:`, items.map((i) => i.url)); return { permalink: '', igId: 'dry-run' }; }

  let creationId;
  if (items.length === 1) {
    const it = items[0];
    const params = it.type === 'video'
      ? { media_type: 'REELS', video_url: it.url, caption: post.caption || '' }
      : { image_url: it.url, caption: post.caption || '' };
    creationId = (await ig('POST', `/${igId}/media`, params)).id;
  } else {
    const children = [];
    for (const it of items) {
      const params = it.type === 'video'
        ? { media_type: 'VIDEO', video_url: it.url, is_carousel_item: 'true' }
        : { image_url: it.url, is_carousel_item: 'true' };
      const c = (await ig('POST', `/${igId}/media`, params)).id;
      await waitForContainer(c);
      children.push(c);
    }
    creationId = (await ig('POST', `/${igId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption: post.caption || '' })).id;
  }
  await waitForContainer(creationId);
  const { id: mediaId } = await ig('POST', `/${igId}/media_publish`, { creation_id: creationId });
  let permalink = '';
  try { permalink = (await ig('GET', `/${mediaId}`, { fields: 'permalink' })).permalink || ''; } catch {}
  return { permalink, igId: mediaId };
}

/** A short, readable reason for the card ("FAILED : …"); the full message is kept in errorDetail. */
export function shortReason(e) {
  const m = String(e.message || '').toLowerCase();
  if (/aspect ratio|ratio/.test(m)) return 'Wrong image shape';
  if (/media type|format|only photo or video|jpeg/.test(m)) return 'File type rejected';
  if (/fetch|download|url|404|not found|could not be retrieved/.test(m)) return 'File not reachable';
  if (/limit|too many|rate/.test(m) || [4, 9, 17, 32, 613].includes(e.code)) return 'Daily limit reached';
  if (/took too long/.test(m)) return 'Processing timed out';
  if (/process/.test(m)) return 'File not processed';
  if (/caption|hashtag|mention/.test(m)) return 'Caption rejected';
  if (/permission|not authorized|scope/.test(m) || e.code === 10 || e.code === 200) return 'Permission missing';
  return 'Rejected by Instagram';
}

function apply(data, results) {
  for (const [id, fields] of Object.entries(results.posts || {})) {
    const p = data.posts.find((x) => x.id === id);
    if (p) Object.assign(p, fields);
  }
  if (results.system) Object.assign(data.system ||= {}, results.system);
}

async function main() {
  if (process.argv[2] === '--apply') {
    const data = readData();
    apply(data, JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
    writeData(data);
    return;
  }

  const data = readData();
  data.system ||= {};
  const results = { posts: {}, system: {} };
  const before = JSON.stringify(data.system);

  if (!TOKEN) {
    results.system.lastError = 'No Instagram key yet — use ACCOUNT to add one';
  } else {
    let igId = null;
    try { // the key decides the account, so switching keys switches accounts
      const acct = await whichAccount(data.system.account);
      igId = acct.id;
      results.system.account = acct.username || data.system.account || '';
      results.system.lastError = '';
    } catch (e) {
      results.system.lastError = e.message || 'Instagram key not accepted — use ACCOUNT to add a new one';
      igId = null;
    }

    if (igId) {
      const due = duePosts(data).slice(0, MAX_PER_RUN);
      console.log(`${due.length} post(s) due.`);
      for (const p of due) {
        try {
          console.log(`Publishing ${p.id}…`);
          const r = await publish(p, igId);
          results.posts[p.id] = { status: 'live', publishNow: false, publishedAt: new Date().toISOString(), permalink: r.permalink, igMediaId: r.igId, error: null };
          console.log(`  ✓ ${r.permalink}`);
        } catch (e) {
          if (e instanceof NotReady) { console.log(`  … ${e.message} — will retry next run`); continue; }
          if (e.code === 190) { results.system.lastError = 'Instagram key expired — use ACCOUNT to add a new one'; break; }
          results.posts[p.id] = { status: 'failed', publishNow: false, error: shortReason(e), errorDetail: e.message, failedAt: new Date().toISOString() };
          console.log(`  ✗ ${e.message}`);
        }
      }
    }
  }

  apply(data, results);
  fs.writeFileSync(RESULTS, JSON.stringify(results));
  // Only rewrite posts.json when something actually changed (keeps the repo history quiet).
  if (Object.keys(results.posts).length || JSON.stringify(data.system) !== before) writeData(data);
}

main().catch((e) => { console.error(e); process.exit(1); });
