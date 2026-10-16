// X 수집기: 하루 한 번 실행되어 docs/data/x.json 에 결과를 쌓는다.
// 1) config/keywords.json 의 키워드마다 어제(KST) 올라온 게시물 수를 X의 집계(counts) 기능으로 센다.
// 2) config/collab_posts.json 의 X 게시물마다 노출수·좋아요·답글·리포스트·인용 수를 기록한다.
// 필요: 환경변수 X_BEARER_TOKEN (X 개발자 콘솔의 Bearer Token, 사용량만큼 과금되는 크레딧 필요)
// 비용 참고(2026-09 기준): 게시물 조회 1건 $0.005, 집계 요청 1회 $0.005.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const API = 'https://api.x.com/2';
const TOKEN = process.env.X_BEARER_TOKEN;
const OUT = 'docs/data/x.json';

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };

async function call(path, params) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${body?.detail || body?.title || body?.errors?.[0]?.message || 'unknown error'}`);
  return body;
}

function yesterdayKst() {
  const nowKst = new Date(Date.now() + 9 * 3600e3);
  const todayKst = Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate());
  return { date: new Date(todayKst - 86400e3).toISOString().slice(0, 10), start: new Date(todayKst - 86400e3 - 9 * 3600e3), end: new Date(todayKst - 9 * 3600e3) };
}

export function postId(url) {
  const m = String(url).match(/(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/);
  return m ? m[1] : null;
}

async function main() {
  if (!TOKEN) { console.log('X_BEARER_TOKEN 이 없어 X 수집을 건너뜁니다.'); return; }
  const keywords = await readJson('config/keywords.json', []);
  const posts = await readJson('config/collab_posts.json', []);
  const data = await readJson(OUT, { keywords: {}, posts: {} });
  const day = yesterdayKst();
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

  for (const kw of keywords) {
    try {
      // 리포스트는 빼고 원글·답글·인용만 센다
      const r = await call('/tweets/counts/recent', {
        query: `"${kw}" -is:retweet`, granularity: 'day',
        start_time: day.start.toISOString(), end_time: day.end.toISOString()
      });
      const count = (r.data || []).reduce((a, b) => a + b.tweet_count, 0);
      (data.keywords[kw] ??= {})[day.date] = { count, capped: false };
      console.log(`"${kw}" ${day.date}: ${count}`);
    } catch (e) { console.error(`"${kw}" 실패: ${e.message}`); }
  }

  const ids = [...new Set(posts.map(p => postId(p.url)).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const r = await call('/tweets', { ids: ids.slice(i, i + 100).join(','), 'tweet.fields': 'public_metrics,created_at,author_id' });
      for (const t of r.data || []) {
        const m = t.public_metrics;
        const entry = (data.posts[t.id] ??= { publishedAt: t.created_at, history: [] });
        entry.history = entry.history.filter(h => h.date !== today);
        entry.history.push({ date: today, views: m.impression_count ?? 0, likes: m.like_count, comments: m.reply_count, shares: m.retweet_count + m.quote_count });
      }
      for (const err of r.errors || []) console.error(`게시물 ${err.value || err.resource_id}: ${err.detail || err.title}`);
      console.log(`X 협업 게시물 ${r.data?.length || 0}/${ids.slice(i, i + 100).length}개 기록`);
    } catch (e) { console.error(`X 게시물 조회 실패: ${e.message}`); }
  }

  data.updatedAt = new Date().toISOString();
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
