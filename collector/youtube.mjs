// 유튜브 수집기: 하루 한 번 실행되어 docs/data/youtube.json 에 결과를 쌓는다.
// 1) config/keywords.json 의 키워드마다 "어제(KST) 올라온 영상 수"를 센다.
// 2) config/collab_posts.json 의 유튜브 영상마다 조회수·좋아요·댓글 수를 기록한다.
// 필요: 환경변수 YOUTUBE_API_KEY (YouTube Data API v3)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const API = 'https://www.googleapis.com/youtube/v3';
const KEY = process.env.YOUTUBE_API_KEY;
const OUT = 'docs/data/youtube.json';
// 키워드당 최대 페이지 수. 검색 1페이지(50개)에 할당량 100이 든다.
// 하루 기본 할당량 10,000 기준으로 키워드 20개 × 4페이지 = 8,000.
const MAX_PAGES = Number(process.env.YT_MAX_PAGES || 4);

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };

async function call(path, params) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) url.searchParams.set(k, v);
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${body?.error?.message || 'unknown error'}`);
  return body;
}

// KST 기준 어제 00:00 ~ 오늘 00:00
function yesterdayKst() {
  const nowKst = new Date(Date.now() + 9 * 3600e3);
  const todayKst = Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate());
  const start = new Date(todayKst - 86400e3 - 9 * 3600e3);
  const end = new Date(todayKst - 9 * 3600e3);
  return { date: new Date(todayKst - 86400e3).toISOString().slice(0, 10), start, end };
}

async function countKeyword(q, { start, end }) {
  let count = 0, pageToken, pages = 0;
  do {
    const r = await call('/search', {
      part: 'id', type: 'video', q, maxResults: 50, order: 'date',
      publishedAfter: start.toISOString(), publishedBefore: end.toISOString(),
      regionCode: 'KR', relevanceLanguage: 'ko', ...(pageToken ? { pageToken } : {})
    });
    count += r.items.length; pageToken = r.nextPageToken; pages++;
  } while (pageToken && pages < MAX_PAGES);
  return { count, capped: Boolean(pageToken) };
}

export function videoId(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1) || null;
    if (u.searchParams.get('v')) return u.searchParams.get('v');
    const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/);
    return m ? m[2] : null;
  } catch { return null; }
}

async function main() {
  if (!KEY) throw new Error('YOUTUBE_API_KEY 가 없습니다. 저장소 Settings > Secrets 에 등록하세요.');
  const keywords = await readJson('config/keywords.json', []);
  const posts = await readJson('config/collab_posts.json', []);
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  const day = yesterdayKst();
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

  for (const kw of keywords) {
    try {
      const r = await countKeyword(kw, day);
      (data.keywords[kw] ??= {})[day.date] = r;
      console.log(`키워드 "${kw}" ${day.date}: ${r.count}${r.capped ? '+ (상한)' : ''}`);
    } catch (e) { console.error(`키워드 "${kw}" 실패: ${e.message}`); }
  }

  const ids = [...new Set(posts.map(p => videoId(p.url)).filter(id => id && id !== 'VIDEO_ID_HERE'))];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await call('/videos', { part: 'statistics,snippet', id: ids.slice(i, i + 50).join(',') });
    for (const v of r.items) {
      const s = v.statistics;
      const entry = (data.posts[v.id] ??= { title: v.snippet.title, channel: v.snippet.channelTitle, publishedAt: v.snippet.publishedAt, history: [] });
      entry.history = entry.history.filter(h => h.date !== today);
      entry.history.push({ date: today, views: +s.viewCount || 0, likes: +s.likeCount || 0, comments: +s.commentCount || 0 });
    }
  }

  data.updatedAt = new Date().toISOString();
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
