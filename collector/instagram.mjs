// 인스타그램 수집기: 하루 한 번 실행되어 docs/data/instagram.json 에 결과를 쌓는다.
// 1) config/keywords.json 의 키워드를 해시태그로 보고, 어제(KST) 올라온 게시물 수를 센다.
// 2) config/collab_posts.json 의 인스타 게시물마다 좋아요·댓글 수와 계정 팔로워 수를 기록한다.
// 필요: 환경변수 IG_ACCESS_TOKEN (인스타 비즈니스 계정이 연결된 페이스북 페이지의 액세스 토큰)
// 인스타 API는 남의 게시물 조회수를 주지 않으므로 인게이지먼트율은 팔로워 수 기준으로 계산한다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const VERSION = process.env.IG_GRAPH_VERSION || 'v23.0';
const API = `https://graph.facebook.com/${VERSION}`;
const TOKEN = process.env.IG_ACCESS_TOKEN;
const OUT = 'docs/data/instagram.json';
const MAX_TAG_PAGES = 10;      // 해시태그당 최근 게시물 50개 × 10페이지
const MAX_MEDIA_PAGES = 4;     // 계정당 게시물 50개 × 4페이지까지 거슬러 올라가며 협업 게시물을 찾는다
// Business Discovery 는 시간당 약 200회 호출 한도가 있어, 게시일보다 이전으로 넘어가면 바로 멈춘다.

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };

async function call(path, params = {}) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', TOKEN);
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(`${path.split('?')[0]} ${res.status}: ${body?.error?.message || 'unknown error'}`);
  return body;
}

function yesterdayKst() {
  const nowKst = new Date(Date.now() + 9 * 3600e3);
  const todayKst = Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate());
  return { date: new Date(todayKst - 86400e3).toISOString().slice(0, 10), start: todayKst - 86400e3 - 9 * 3600e3, end: todayKst - 9 * 3600e3 };
}

// 게시물 링크의 고유 코드 (instagram.com/p/CODE, /reel/CODE, /reels/CODE)
export function shortcode(url) {
  const m = String(url).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/);
  return m ? m[1] : null;
}

// 해시태그 검색은 최근 24시간 게시물만 주므로, 매일 00:30에 돌면 어제 00:30 이후분을 센다.
async function countHashtag(igId, tag, day, data) {
  const q = tag.replace(/^#/, '').replace(/\s+/g, '');
  data.hashtagIds ??= {};
  if (!data.hashtagIds[q]) {
    const r = await call('/ig_hashtag_search', { user_id: igId, q });
    if (!r.data?.length) throw new Error(`해시태그 #${q} 를 찾을 수 없음`);
    data.hashtagIds[q] = r.data[0].id;
  }
  let count = 0, pages = 0, next = `${API}/${data.hashtagIds[q]}/recent_media`;
  let params = { user_id: igId, fields: 'id,timestamp', limit: 50 };
  while (next && pages < MAX_TAG_PAGES) {
    const r = await call(next, params);
    for (const m of r.data || []) {
      const t = Date.parse(m.timestamp);
      if (t >= day.start && t < day.end) count++;
    }
    next = r.paging?.next; params = {}; pages++;
  }
  return { count, capped: Boolean(next) };
}

// 협업 계정의 최근 게시물을 거슬러 올라가며 목록에 있는 게시물을 찾는다 (Business Discovery)
async function findAccountMedia(igId, username, codes, oldest) {
  const found = {}; let after = null, followers = null;
  for (let page = 0; page < MAX_MEDIA_PAGES && Object.keys(found).length < codes.size; page++) {
    const media = `media.limit(50)${after ? `.after(${after})` : ''}{permalink,timestamp,like_count,comments_count,media_product_type,media_type,media_url,caption}`;
    const r = await call(`/${igId}`, { fields: `business_discovery.username(${username}){followers_count,${media}}` });
    const bd = r.business_discovery;
    followers = bd.followers_count ?? followers;
    for (const m of bd.media?.data || []) {
      const code = shortcode(m.permalink);
      if (codes.has(code)) found[code] = m;
    }
    const last = bd.media?.data?.at(-1);
    if (oldest && last && Date.parse(last.timestamp) < oldest) break;
    after = bd.media?.paging?.cursors?.after;
    if (!after || !bd.media?.paging?.next) break;
  }
  return { found, followers };
}

async function main() {
  if (!TOKEN) { console.log('IG_ACCESS_TOKEN 이 없어 인스타 수집을 건너뜁니다.'); return; }
  const me = await call('/me', { fields: 'instagram_business_account' });
  const igId = me.instagram_business_account?.id;
  if (!igId) throw new Error('토큰에 연결된 인스타 비즈니스 계정이 없습니다. 페이지 액세스 토큰인지 확인하세요.');

  const keywords = await readJson('config/keywords.json', []);
  const posts = (await readJson('config/collab_posts.json', [])).filter(p => (p.platform || '') === 'instagram' || /instagram\.com/.test(p.url));
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  const day = yesterdayKst();
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

  for (const kw of keywords) {
    try {
      const r = await countHashtag(igId, kw, day, data);
      (data.keywords[kw] ??= {})[day.date] = r;
      console.log(`#${kw} ${day.date}: ${r.count}${r.capped ? '+ (상한)' : ''}`);
    } catch (e) { console.error(`#${kw} 실패: ${e.message}`); }
  }

  const byAccount = {}, oldestBy = {};
  for (const p of posts) {
    const code = shortcode(p.url);
    if (!code || !p.account) continue;
    (byAccount[p.account] ??= new Set()).add(code);
    // 게시일보다 3일 더 이전까지만 찾는다. 게시일을 모르는 게시물이 있으면 날짜로 멈추지 않는다.
    const t = p.date ? Date.parse(p.date) - 3 * 86400e3 : null;
    if (t === null || oldestBy[p.account] === null) oldestBy[p.account] = null;
    else oldestBy[p.account] = Math.min(oldestBy[p.account] ?? Infinity, t);
  }
  for (const [username, codes] of Object.entries(byAccount)) {
    try {
      const { found, followers } = await findAccountMedia(igId, username, codes, oldestBy[username]);
      for (const [code, m] of Object.entries(found)) {
        const entry = (data.posts[code] ??= { account: username, publishedAt: m.timestamp, type: m.media_product_type, history: [] });
        entry.history = entry.history.filter(h => h.date !== today);
        entry.history.push({ date: today, likes: m.like_count ?? null, comments: m.comments_count ?? 0, followers });
        if (m.media_type !== 'VIDEO' && m.media_url) entry.img = m.media_url; else entry.img ??= '';
        if (m.caption) entry.text = Array.from(String(m.caption).replace(/\s+/g, ' ').trim()).slice(0, 200).join('');
      }
      const missing = [...codes].filter(c => !found[c]);
      console.log(`@${username}: ${Object.keys(found).length}/${codes.size}개 찾음${missing.length ? ` (못 찾음: ${missing.join(', ')})` : ''}`);
    } catch (e) { console.error(`@${username} 실패: ${e.message}`); }
  }

  data.updatedAt = new Date().toISOString();
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
