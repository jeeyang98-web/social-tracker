// 유튜브·틱톡·X 뷰티 콘텐츠 수집기 (경쟁사 콘텐츠 레이더용)
// 지난주(월~일, KST)에 올라온 뷰티 콘텐츠를 플랫폼마다 모아 docs/data/beauty_content.json 의 같은 주에 더한다.
// 콘텐츠 유형(ctype): ig_feed, ig_reels (beauty.mjs), yt_long, yt_shorts, tiktok, x
// 필요: YOUTUBE_API_KEY(유튜브), APIFY_TOKEN(틱톡·X). 매주 월요일에 beauty.mjs 다음에 돈다.
import { readFile, writeFile } from 'node:fs/promises';
import { runActor } from './apify.mjs';
import { classify, lastWeekKst } from './beauty.mjs';

const OUT = 'docs/data/beauty_content.json';
const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };
const cut = (s, n = 300) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, n).join('');
const num = v => (v == null || Number.isNaN(Number(v)) ? null : Number(v));

function item(base, cfg, text, tags) {
  const views = base.views, likes = base.likes || 0, comments = base.comments || 0;
  return { ...base, caption: cut(text), tags, ...classify(text, base.hashtags || [], cfg), hashtags: undefined,
    score: views != null ? views : (likes + comments * 3) * 9 };
}

// ---------- 유튜브 (공식 API, 무료 할당량) ----------
async function youtube(cfg, wk) {
  const KEY = process.env.YOUTUBE_API_KEY;
  if (!KEY) { console.log('YOUTUBE_API_KEY 가 없어 유튜브를 건너뜁니다.'); return { items: [], followers: {}, pics: {} }; }
  const call = async (path, params) => {
    const u = new URL('https://www.googleapis.com/youtube/v3' + path);
    for (const [k, v] of Object.entries({ ...params, key: KEY })) u.searchParams.set(k, v);
    const r = await fetch(u); const b = await r.json();
    if (!r.ok) throw new Error(`${path} ${r.status}: ${b?.error?.message}`); return b;
  };
  const ids = new Map();
  for (const q of cfg.youtubeQueries || cfg.hashtags) {
    try {
      const r = await call('/search', { part: 'id', type: 'video', q, maxResults: 25, order: 'viewCount', regionCode: 'JP', relevanceLanguage: 'ja',
        publishedAfter: new Date(wk.from).toISOString(), publishedBefore: new Date(wk.to).toISOString() });
      for (const it of r.items || []) if (!ids.has(it.id.videoId)) ids.set(it.id.videoId, q);
    } catch (e) { console.error(`유튜브 "${q}" 실패: ${e.message}`); }
  }
  // 지정한 채널의 지난주 영상도 넣는다
  for (const h of cfg.youtubeChannels || []) {
    try {
      const c = await call('/channels', { part: 'id', forHandle: '@' + h });
      const cid = c.items?.[0]?.id; if (!cid) { console.log(`유튜브 채널 @${h} 못 찾음`); continue; }
      const r = await call('/search', { part: 'id', type: 'video', channelId: cid, maxResults: 25, order: 'date',
        publishedAfter: new Date(wk.from).toISOString(), publishedBefore: new Date(wk.to).toISOString() });
      for (const it of r.items || []) if (!ids.has(it.id.videoId)) ids.set(it.id.videoId, '@' + h);
    } catch (e) { console.error(`유튜브 채널 @${h} 실패: ${e.message}`); }
  }
  const vids = [];
  const idList = [...ids.keys()];
  for (let i = 0; i < idList.length; i += 50) {
    const r = await call('/videos', { part: 'snippet,statistics,contentDetails', id: idList.slice(i, i + 50).join(',') });
    vids.push(...(r.items || []));
  }
  const chIds = [...new Set(vids.map(v => v.snippet.channelId))];
  const ch = {};
  for (let i = 0; i < chIds.length; i += 50) {
    const r = await call('/channels', { part: 'snippet,statistics', id: chIds.slice(i, i + 50).join(',') });
    for (const c of r.items || []) ch[c.id] = c;
  }
  const dur = s => { const m = String(s).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };
  const followers = {}, pics = {};
  const items = vids.map(v => {
    const c = ch[v.snippet.channelId], handle = (c?.snippet?.customUrl || v.snippet.channelId).replace(/^@/, '');
    if (c) { followers[handle] = num(c.statistics?.subscriberCount); pics[handle] = c.snippet?.thumbnails?.default?.url; }
    const sec = dur(v.contentDetails.duration), shorts = sec > 0 && sec <= 180;
    return item({ id: 'yt_' + v.id, platform: 'youtube', ctype: shorts ? 'yt_shorts' : 'yt_long', reels: true,
      url: shorts ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`, date: v.snippet.publishedAt,
      owner: handle, ownerName: v.snippet.channelTitle, withUs: false,
      img: v.snippet.thumbnails?.high?.url || v.snippet.thumbnails?.medium?.url || null,
      views: num(v.statistics.viewCount) ?? 0, likes: num(v.statistics.likeCount) ?? 0, comments: num(v.statistics.commentCount) ?? 0,
      hashtags: v.snippet.tags || [] }, cfg, v.snippet.title + ' ' + (v.snippet.description || '').slice(0, 400), ['youtube:' + ids.get(v.id)]);
  });
  console.log(`유튜브: 영상 ${items.length}개 (쇼츠 ${items.filter(x => x.ctype === 'yt_shorts').length}개)`);
  return { items, followers, pics };
}

// ---------- 틱톡 (Apify) ----------
async function tiktok(cfg, wk) {
  const followers = {}, pics = {};
  try {
    const NO_DL = { shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false };
    const got = await runActor('clockworks~tiktok-scraper', { hashtags: cfg.tiktokHashtags || cfg.hashtags, resultsPerPage: cfg.tiktokPerTag || 30, ...NO_DL });
    // 지켜보는 틱톡 계정의 지난주 영상
    const accs = (cfg.tiktokAccounts || []).filter(a => /^[A-Za-z0-9._]{1,30}$/.test(a));
    const wkNo = Math.floor(Date.parse(wk.start) / (7 * 864e5)), every = cfg.tiktokAccountsEvery || 1;
    if (accs.length && (wkNo % every === 0 || process.env.BEAUTY_FORCE === '1')) {
      try {
        const pg = await runActor('clockworks~tiktok-scraper', { profiles: accs, profileScrapeSections: ['videos'], profileSorting: 'latest',
          resultsPerPage: cfg.tiktokPerAccount || 10, oldestPostDateUnified: new Date(wk.from).toISOString().slice(0, 10), ...NO_DL }, { maxWaitMin: 30 });
        console.log(`틱톡 계정 ${accs.length}개: ${pg.length}개 받음`);
        got.push(...pg);
      } catch (e) { console.error(`틱톡 계정 실패: ${e.message}`); }
    }
    const seen = new Set();
    const items = got.filter(t => { const d = Date.parse(t.createTimeISO || ''); if (!t.id || seen.has(t.id) || !(d >= wk.from && d < wk.to)) return false; seen.add(t.id); return true; }).map(t => {
      const h = t.authorMeta?.name || '';
      if (h) { followers[h] = num(t.authorMeta?.fans); pics[h] = t.authorMeta?.avatar; }
      return item({ id: 'tt_' + t.id, platform: 'tiktok', ctype: 'tiktok', reels: true, url: t.webVideoUrl, date: t.createTimeISO,
        owner: h, ownerName: t.authorMeta?.nickName || h, withUs: false, img: t.videoMeta?.coverUrl || t.covers?.[0] || null,
        views: num(t.playCount) ?? 0, likes: num(t.diggCount) ?? 0, comments: num(t.commentCount) ?? 0, shares: num(t.shareCount),
        hashtags: (t.hashtags || []).map(x => x.name) }, cfg, t.text, ['tiktok']);
    });
    console.log(`틱톡: ${got.length}개 받음, 지난주 영상 ${items.length}개`);
    return { items, followers, pics };
  } catch (e) { console.error(`틱톡 실패: ${e.message}`); return { items: [], followers, pics }; }
}

// ---------- X (Apify) ----------
async function x(cfg, wk) {
  const followers = {}, pics = {};
  const day = t => new Date(t).toISOString().slice(0, 10);
  // 수집 도구가 검색 한 번에 한 페이지(20개 안팎)만 주므로, xDaily 이면 검색어를 하루 단위로 나눠 여러 번 검색한다
  const qs = cfg.xQueries || ['コスメ min_faves:100', 'メイク min_faves:100', '韓国コスメ min_faves:50'];
  const spans = cfg.xDaily ? Array.from({ length: Math.ceil((wk.to - wk.from) / (864e5 * (cfg.xDaySpan || 1))) }, (_, i) => [wk.from + i * 864e5 * (cfg.xDaySpan || 1), Math.min(wk.to, wk.from + (i + 1) * 864e5 * (cfg.xDaySpan || 1))]) : [[wk.from, wk.to]];
  const terms = spans.flatMap(([f, t]) => qs.map(q => `${q} since:${day(f + 9 * 3600e3)} until:${day(t + 9 * 3600e3)} -filter:retweets`));
  try {
    // tweet-scraper는 무료 플랜에서 예시만 줘서 결과당 과금인 twitter-scraper-lite를 쓴다. 검색어마다 따로 돌린다
    const got = [];
    if (process.env.X_RECOVER === '1') {
      // 크레딧이 없을 때: 이미 돌린 수집기 실행 결과(데이터셋)를 다시 읽기만 한다. 읽기는 과금되지 않는다.
      const actor = cfg.xActor || 'apidojo~twitter-scraper-lite';
      const h = { Authorization: `Bearer ${process.env.APIFY_TOKEN}` };
      const runs = (await fetch(`https://api.apify.com/v2/acts/${actor}/runs?desc=1&limit=20&status=SUCCEEDED`, { headers: h }).then(r => r.json())).data.items;
      for (const r of runs) got.push(...await fetch(`https://api.apify.com/v2/datasets/${r.defaultDatasetId}/items?clean=1`, { headers: h }).then(r => r.json()));
      console.log(`X 기존 실행 ${runs.length}개에서 ${got.length}개 다시 읽음`);
      terms.length = 0;
    }
    // 검색어마다 따로 돌리고, 6개씩 동시에 돌려 시간을 줄인다
    for (let i = 0; i < terms.length; i += 6) {
      await Promise.all(terms.slice(i, i + 6).map(async term => {
        try { got.push(...(await runActor(cfg.xActor || 'apidojo~twitter-scraper-lite', { searchTerms: [term], sort: cfg.xSort || 'Top', maxItems: cfg.xPerQuery || Math.ceil((cfg.xMax || 150) / terms.length) }))); }
        catch (e) { console.error(`X "${term}" 실패: ${e.message}`); }
      }));
    }
    const seen = new Set();
    const items = got.filter(t => t.id && !t.noResults && !seen.has(t.id) && seen.add(t.id)).filter(t => { const d = Date.parse(t.createdAt || ''); return d >= wk.from && d < wk.to; }).map(t => {
      const h = t.author?.userName || '';
      if (h) { followers[h] = num(t.author?.followers); pics[h] = t.author?.profilePicture; }
      const media = t.extendedEntities?.media?.[0] || t.entities?.media?.[0] || t.media?.[0];
      return item({ id: 'x_' + t.id, platform: 'x', ctype: 'x', reels: false, url: t.url || `https://x.com/${h}/status/${t.id}`, date: new Date(t.createdAt).toISOString(),
        owner: h, ownerName: t.author?.name || h, withUs: false, img: media?.media_url_https || (typeof media === 'string' ? media : null),
        views: num(t.viewCount), likes: num(t.likeCount) ?? 0, comments: num(t.replyCount) ?? 0, shares: (num(t.retweetCount) ?? 0) + (num(t.quoteCount) ?? 0),
        hashtags: (t.entities?.hashtags || []).map(x => x.text) }, cfg, t.fullText || t.text, ['x']);
    });
    // 반응이 큰 것만 남긴다
    items.sort((a, b) => (b.likes + b.shares) - (a.likes + a.shares));
    const top = items.slice(0, cfg.xKeep || 40);
    console.log(`X: ${got.length}개 받음, 지난주 게시물 ${items.length}개 중 반응 상위 ${top.length}개`);
    return { items: top, followers, pics };
  } catch (e) { console.error(`X 실패: ${e.message}`); return { items: [], followers, pics }; }
}

async function main() {
  const cfg = await readJson('config/beauty.json', null);
  const data = await readJson(OUT, { weeks: [], followers: {} });
  const wk = lastWeekKst();
  let week = data.weeks.find(w => w.start === wk.start);
  if (!week) { week = { start: wk.start, end: wk.end, items: [] }; data.weeks.unshift(week); }
  const force = process.env.BEAUTY_FORCE === '1';
  if (week.multiAt && !force) { console.log(`${wk.start} 주의 유튜브·틱톡·X 는 이미 수집됨`); return; }
  // 인스타 게시물에 유형 표시
  week.items.forEach(x => { if (!x.ctype) { x.platform = 'instagram'; x.ctype = x.reels ? 'ig_reels' : 'ig_feed'; } });
  const only = (process.env.MULTI_PLATFORMS || 'youtube,tiktok,x').split(',').map(s => s.trim()).filter(Boolean);
  const none = { items: [] };
  const parts = [only.includes('youtube') ? await youtube(cfg, wk) : none, process.env.APIFY_TOKEN && only.includes('tiktok') ? await tiktok(cfg, wk) : none, process.env.APIFY_TOKEN && only.includes('x') ? await x(cfg, wk) : none];
  data.followers ??= {}; data.pics ??= {};
  for (const p of parts) {
    for (const it of p.items) { const i = week.items.findIndex(y => y.id === it.id); if (i >= 0) week.items[i] = it; else week.items.push(it); }
    Object.assign(data.followers, Object.fromEntries(Object.entries(p.followers || {}).filter(([, v]) => v != null)));
    Object.assign(data.pics, p.pics || {});
  }
  week.items.sort((a, b) => b.score - a.score);
  week.multiAt = new Date().toISOString();
  const by = {}; week.items.forEach(x => by[x.ctype] = (by[x.ctype] || 0) + 1);
  console.log(`${wk.start}~${wk.end} 유형별:`, JSON.stringify(by));
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
}

main().catch(e => { console.error(e.message); process.exit(1); });
