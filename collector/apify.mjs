// Apify 수집기: 인스타그램·틱톡·X를 Apify 토큰 하나로 수집한다.
// 결과는 다른 수집기와 같은 모양으로 docs/data/{instagram,tiktok,x}.json 에 쌓인다.
// 필요: 환경변수 APIFY_TOKEN. 공식 토큰(IG_ACCESS_TOKEN, X_BEARER_TOKEN)이 있으면 그 플랫폼은 건너뛴다.
//
// 비용을 아끼려고 협업 게시물은 게시 30일 이내면 매일, 그보다 오래됐거나 게시일을 모르면 주 1회(월요일)만 다시 잰다.
// 처음 보는 게시물은 날짜와 상관없이 바로 잰다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const TOKEN = process.env.APIFY_TOKEN;
const API = 'https://api.apify.com/v2';
const ACTORS = {
  instagram: 'apify~instagram-scraper',
  tiktok: 'clockworks~tiktok-scraper',
  x: 'apidojo~tweet-scraper',
};
const DAILY_WINDOW_DAYS = 30;
const X_SEARCH_MAX = 200;
const IG_TAG_MAX = 100;   // 인스타 해시태그당 하루 최대 수집 개수   // X 키워드당 하루 최대 수집 개수 (넘으면 capped)

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };
const saveJson = async (p, d) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, JSON.stringify(d, null, 1) + '\n'); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const nowKst = new Date(Date.now() + 9 * 3600e3);
const today = nowKst.toISOString().slice(0, 10);
const yesterday = new Date(Date.parse(today) - 86400e3).toISOString().slice(0, 10);
const isMonday = nowKst.getUTCDay() === 1;

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) throw new Error(`Apify ${res.status}: ${body?.error?.message || String(text).slice(0, 200)}`);
  return body;
}

// 액터를 실행하고 끝날 때까지 기다린 뒤 결과 목록을 돌려준다.
export async function runActor(actor, input, { maxWaitMin = 15 } = {}) {
  let run = (await api(`/acts/${actor}/runs?waitForFinish=60`, { method: 'POST', body: JSON.stringify(input) })).data;
  const deadline = Date.now() + maxWaitMin * 60e3;
  while (['READY', 'RUNNING'].includes(run.status)) {
    if (Date.now() > deadline) throw new Error(`${actor} 실행이 ${maxWaitMin}분 안에 끝나지 않음 (run ${run.id})`);
    run = (await api(`/actor-runs/${run.id}?waitForFinish=60`)).data;
  }
  if (run.status !== 'SUCCEEDED') throw new Error(`${actor} 실행 실패: ${run.status} (run ${run.id})`);
  const items = await api(`/datasets/${run.defaultDatasetId}/items?clean=true&format=json`);
  const usd = run.usageTotalUsd ?? run.stats?.costUsd;
  if (process.env.APIFY_DEBUG && items[0]) console.log('샘플 결과:', JSON.stringify(items[0]).slice(0, 700));
  console.log(`${actor}: ${items.length}개 결과${usd != null ? `, 비용 $${Number(usd).toFixed(3)}` : ''}`);
  return items;
}

// 오늘 다시 잴 게시물인지
function due(post, rec, retryNoImg = false) {
  if (!rec?.history?.length) return true;
  if (rec.img === undefined || (retryNoImg && !rec.img && !rec.imgByUrl)) return true;   // 미리보기 이미지를 아직 안 받은 게시물은 한 번 더 잰다
  if (rec.history.at(-1).date === today) return false;
  const t = Date.parse(post.date || rec.publishedAt || '');
  if (Number.isFinite(t) && Date.now() - t < DAILY_WINDOW_DAYS * 86400e3) return true;
  return isMonday;
}

function pushHistory(entry, point) {
  entry.history = (entry.history || []).filter(h => h.date !== today);
  entry.history.push({ date: today, ...point });
}

const num = v => (v == null || Number.isNaN(Number(v)) ? null : Number(v));

// ---------- 인스타그램 ----------
export const igShortcode = url => (String(url).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/) || [])[1] || null;

async function instagram(keywords, collab) {
  const OUT = 'docs/data/instagram.json';
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  data.keywords ??= {}; data.posts ??= {}; data.hashtagTotals ??= {};
  data.source = 'apify';

  // 키워드: 해시태그의 최근 게시물을 받아 어제(KST) 올라온 개수를 센다. 최근 2일치만 받아 비용을 줄인다.
  const tags = keywords.map(k => k.replace(/^#/, '').replace(/\s+/g, '')).filter(Boolean);
  const dayStart = Date.parse(yesterday + 'T00:00:00+09:00'), dayEnd = dayStart + 86400e3;
  for (const [i, tag] of tags.entries()) {
    const kw = keywords[i];
    if (data.keywords[kw]?.[yesterday]) continue;
    try {
      const items = await runActor(ACTORS.instagram, {
        directUrls: [`https://www.instagram.com/explore/tags/${tag}/`],
        resultsType: 'posts', resultsLimit: IG_TAG_MAX, onlyPostsNewerThan: '2 days', addParentData: false,
      });
      const posts = items.filter(x => x.timestamp && !x.error);
      const count = posts.filter(x => { const t = Date.parse(x.timestamp); return t >= dayStart && t < dayEnd; }).length;
      (data.keywords[kw] ??= {})[yesterday] = { count, capped: posts.length >= IG_TAG_MAX };
      console.log(`#${tag} ${yesterday}: ${count}${posts.length >= IG_TAG_MAX ? '+ (상한)' : ''} (받은 게시물 ${posts.length}개)`);
    } catch (e) { console.error(`#${tag} 실패: ${e.message}`); }
  }
  delete data.hashtagTotals;

  const targets = collab.filter(p => igShortcode(p.url) && due(p, data.posts[igShortcode(p.url)]));
  console.log(`인스타 협업 게시물 ${targets.length}/${collab.length}개 측정`);
  if (targets.length) {
    try {
      const items = await runActor(ACTORS.instagram, {
        directUrls: targets.map(p => p.url), resultsType: 'posts', resultsLimit: 1, addParentData: false,
      });
      const byCode = Object.fromEntries(items.filter(x => x.shortCode).map(x => [x.shortCode, x]));
      let ok = 0;
      for (const p of targets) {
        const code = igShortcode(p.url), m = byCode[code];
        if (!m) continue;
        const entry = (data.posts[code] ??= { history: [] });
        entry.account = m.ownerUsername || p.account;
        entry.publishedAt = m.timestamp || entry.publishedAt;
        entry.type = m.productType || m.type || entry.type;
        entry.img = m.displayUrl || m.images?.[0] || entry.img || '';
        entry.text = Array.from(String(m.caption || '').replace(/\s+/g, ' ').trim()).slice(0, 200).join('') || entry.text || '';
        pushHistory(entry, {
          views: num(m.videoPlayCount ?? m.videoViewCount),
          likes: num(m.likesCount) != null && m.likesCount >= 0 ? m.likesCount : null,   // 좋아요 숨김이면 -1
          comments: num(m.commentsCount) ?? 0,
          followers: entry.history.at(-1)?.followers ?? null,
        });
        ok++;
      }
      const missing = targets.filter(p => !byCode[igShortcode(p.url)]).map(p => igShortcode(p.url));
      console.log(`인스타: ${ok}개 기록${missing.length ? `, 못 찾음 ${missing.length}개 (${missing.join(', ')})` : ''}`);
    } catch (e) { console.error(`인스타 게시물 실패: ${e.message}`); }
  }
  // 사진 게시물은 조회수가 없어 팔로워 기준 인게이지먼트율을 쓴다. 팔로워 수는 주 1회(또는 처음 볼 때)만 잰다.
  data.followers ??= {};
  const accounts = [...new Set(Object.values(data.posts).map(e => e.account).filter(Boolean))]
    .filter(a => isMonday || data.followers[a] == null);
  if (accounts.length) {
    try {
      const items = await runActor(ACTORS.instagram, {
        directUrls: accounts.map(a => `https://www.instagram.com/${a}/`), resultsType: 'details', resultsLimit: 1,
      });
      for (const it of items) if (it.username && num(it.followersCount) != null) data.followers[it.username] = it.followersCount;
      console.log(`인스타 팔로워: ${items.length}/${accounts.length}개 계정`);
    } catch (e) { console.error(`인스타 팔로워 실패: ${e.message}`); }
  }
  for (const e of Object.values(data.posts)) {
    const last = e.history?.at(-1);
    if (last?.date === today && data.followers[e.account] != null) last.followers = data.followers[e.account];
  }

  data.updatedAt = new Date().toISOString();
  await saveJson(OUT, data);
}

// ---------- 틱톡 ----------
async function tiktok(collab) {
  const OUT = 'docs/data/tiktok.json';
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  data.posts ??= {}; data.source = 'apify';
  // 틱톡 게시물은 설정 파일의 링크 그대로를 키로 쓴다 (vt.tiktok.com 단축 링크도 그대로 찾을 수 있게)
  const targets = collab.filter(p => due(p, data.posts[p.url]));
  console.log(`틱톡 협업 게시물 ${targets.length}/${collab.length}개 측정`);
  if (targets.length) {
    try {
      // 단축 링크는 실제 주소로 풀어서 넘긴다
      const resolved = await Promise.all(targets.map(async p => {
        if (/\/video\/\d+/.test(p.url)) return p.url;
        try { const r = await fetch(p.url, { redirect: 'follow' }); return r.url || p.url; } catch { return p.url; }
      }));
      const items = await runActor(ACTORS.tiktok, {
        postURLs: resolved, resultsPerPage: 1,
        shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false,
      });
      targets.forEach((p, i) => {
        const vid = (resolved[i].match(/\/video\/(\d+)/) || [])[1];
        const m = items.find(x => vid && String(x.id) === vid)
          || items.find(x => (x.authorMeta?.name || '').toLowerCase() === String(p.account || '').toLowerCase());
        if (!m) { console.error(`틱톡 못 찾음: ${p.url}`); return; }
        const entry = (data.posts[p.url] ??= { history: [] });
        entry.id = String(m.id); entry.account = m.authorMeta?.name || p.account; entry.publishedAt = m.createTimeISO || entry.publishedAt;
        entry.img = m.videoMeta?.coverUrl || m.covers?.[0] || entry.img || '';
        entry.text = Array.from(String(m.text || '').replace(/\s+/g, ' ').trim()).slice(0, 200).join('') || entry.text || '';
        pushHistory(entry, {
          views: num(m.playCount), likes: num(m.diggCount), comments: num(m.commentCount) ?? 0,
          shares: num(m.shareCount) ?? 0, saves: num(m.collectCount), followers: num(m.authorMeta?.fans),
        });
        console.log(`틱톡 @${entry.account}: 조회 ${m.playCount}, 좋아요 ${m.diggCount}, 공유 ${m.shareCount}`);
      });
    } catch (e) { console.error(`틱톡 실패: ${e.message}`); }
  }
  data.updatedAt = new Date().toISOString();
  await saveJson(OUT, data);
}

// ---------- X ----------
const tweetId = url => (String(url).match(/status(?:es)?\/(\d+)/) || [])[1] || null;
// 게시물 대표 이미지: 수집기 버전에 따라 media 위치와 모양이 달라서 여러 곳을 본다
function tweetImg(t) {
  const lists = [t.extendedEntities?.media, t.entities?.media, t.media, t.photos, t.quote?.extendedEntities?.media];
  for (const l of lists) for (const m of l || []) {
    const u = typeof m === 'string' ? m : (m.media_url_https || m.thumbnail || m.url);
    if (u && /^https:\/\/(pbs|video)\.twimg\.com\//.test(u)) return u;
  }
  return null;
}

async function x(keywords, collab) {
  const OUT = 'docs/data/x.json';
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  data.keywords ??= {}; data.posts ??= {}; data.source = 'apify';

  for (const kw of keywords) {
    if (data.keywords[kw]?.[yesterday]) continue;
    try {
      const items = await runActor(ACTORS.x, {
        searchTerms: [`${kw} since:${yesterday} until:${today} -filter:retweets`],
        sort: 'Latest', maxItems: X_SEARCH_MAX,
      });
      const tweets = items.filter(t => t.id && t.type !== 'mock_tweet' && !t.noResults);
      (data.keywords[kw] ??= {})[yesterday] = { count: tweets.length, capped: tweets.length >= X_SEARCH_MAX };
      console.log(`X "${kw}" ${yesterday}: ${tweets.length}${tweets.length >= X_SEARCH_MAX ? '+ (상한)' : ''}`);
    } catch (e) { console.error(`X "${kw}" 실패: ${e.message}`); }
  }

  const targets = collab.filter(p => tweetId(p.url) && due(p, data.posts[tweetId(p.url)], true));
  console.log(`X 협업 게시물 ${targets.length}/${collab.length}개 측정`);
  if (targets.length) {
    try {
      // 게시물 주소 조회는 이 수집기에서 결과가 오지 않아, 작성자와 작성일(게시물 번호에 들어 있음)로 검색해 찾는다.
      const day = d => new Date(d).toISOString().slice(0, 10);
      const terms = targets.map(p => {
        const ms = Number(BigInt(tweetId(p.url)) >> 22n) + 1288834974657;
        const user = (p.url.match(/x\.com\/([\w]+)\/status/) || p.url.match(/twitter\.com\/([\w]+)\/status/) || [])[1] || p.account;
        return `from:${user} since:${day(ms - 86400e3)} until:${day(ms + 2 * 86400e3)}`;
      });
      const items = await runActor(ACTORS.x, { searchTerms: terms, sort: 'Latest', maxItems: targets.length * 20 });
      // 작성자 검색에서 빠진 게시물은 대화 번호(conversation_id = 원글 번호)로 한 번 더 찾는다.
      // 결과 상한을 다른 사람의 게시물이 먼저 채우거나 검색이 들쭉날쭉해서 빠지는 경우가 있다.
      const miss = targets.filter(p => !items.some(t => String(t.id) === tweetId(p.url)));
      if (miss.length) {
        try {
          const more = await runActor(ACTORS.x, { searchTerms: miss.map(p => `conversation_id:${tweetId(p.url)}`), sort: 'Latest', maxItems: miss.length * 5 });
          const got = more.filter(t => miss.some(p => tweetId(p.url) === String(t.id)));
          console.log(`X 다시 찾기: ${miss.length}개 중 ${got.length}개`);
          items.push(...got);
        } catch (e) { console.error(`X 다시 찾기 실패: ${e.message}`); }
      }
      // 이미지를 못 읽은 게시물의 media 모양을 기록해 둔다 (수집기 응답 형식 확인용)
      for (const t of items.filter(t => targets.some(p => tweetId(p.url) === String(t.id)) && !tweetImg(t)).slice(0, 2))
        console.log('X 이미지 없음 샘플:', JSON.stringify({ id: t.id, keys: Object.keys(t), e: t.extendedEntities, m: t.media, en: t.entities }).slice(0, 900));
      for (const p of targets) {
        const id = tweetId(p.url), m = items.find(t => String(t.id) === id);
        if (!m) { console.error(`X 못 찾음: ${p.url}`); continue; }
        const entry = (data.posts[id] ??= { history: [] });
        entry.publishedAt = m.createdAt || entry.publishedAt; entry.account = m.author?.userName || p.account;
        entry.img = tweetImg(m) || entry.img || ''; entry.imgByUrl = true;
        entry.text = Array.from(String(m.fullText || m.text || '').replace(/\s+/g, ' ').trim()).slice(0, 200).join('') || entry.text || '';
        pushHistory(entry, {
          views: num(m.viewCount), likes: num(m.likeCount) ?? 0, comments: num(m.replyCount) ?? 0,
          shares: (num(m.retweetCount) ?? 0) + (num(m.quoteCount) ?? 0), saves: num(m.bookmarkCount),
        });
      }
    } catch (e) { console.error(`X 게시물 실패: ${e.message}`); }
  }
  data.updatedAt = new Date().toISOString();
  await saveJson(OUT, data);
}

export async function main() {
  if (!TOKEN) { console.log('APIFY_TOKEN 이 없어 Apify 수집을 건너뜁니다.'); return; }
  const keywords = await readJson('config/keywords.json', []);
  const all = await readJson('config/collab_posts.json', []);
  const of = pf => all.filter(p => p.platform === pf);
  const only = (process.env.APIFY_PLATFORMS || 'instagram,tiktok,x').split(',').map(s => s.trim());

  if (only.includes('instagram')) {
    if (process.env.IG_ACCESS_TOKEN) console.log('IG_ACCESS_TOKEN 이 있어 인스타는 공식 API 수집기를 씁니다.');
    else await instagram(keywords, of('instagram'));
  }
  if (only.includes('tiktok')) await tiktok(of('tiktok'));
  if (only.includes('x')) {
    if (process.env.X_BEARER_TOKEN) console.log('X_BEARER_TOKEN 이 있어 X는 공식 API 수집기를 씁니다.');
    else await x(keywords, of('x'));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
