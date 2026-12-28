// 뷰티 콘텐츠 수집기 (경쟁사 콘텐츠 레이더의 콘텐츠 랭킹·브랜드 점유 현황용)
// config/beauty.json 의 해시태그에서 지난주(월~일, KST) 인스타 게시물을 모으고,
// 캡션에서 브랜드·유통사·세부 카테고리·광고 여부를 찾아 docs/data/beauty_content.json 에 주 단위로 쌓는다.
// 매주 월요일에 한 번 돈다. 그 주가 이미 있으면 건너뛰고, BEAUTY_FORCE=1 이면 다시 모은다.
// 필요: 환경변수 APIFY_TOKEN
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runActor } from './apify.mjs';

const OUT = 'docs/data/beauty_content.json';
const ACTOR = 'apify~instagram-scraper';
const KEEP_WEEKS = 12;

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };

// 세부 카테고리: [대분류, 세부, 키워드들] (앞에서부터 먼저 맞는 것)
const SUBRULES = [
  ['메이크업', '립', ['リップ', 'ティント', 'グロス', '口紅', 'ルージュ', '립', '틴트', 'lip', 'tint']],
  ['메이크업', '페이스', ['チーク', 'ブラッシュ', 'ハイライト', 'シェーディング', '블러쉬', '블러셔', '치크', '하이라이터', 'cheek', 'blush']],
  ['메이크업', '아이', ['アイシャドウ', 'アイシャドー', 'アイライナー', 'マスカラ', 'まつ毛', 'アイブロウ', '섀도우', '마스카라', '아이라이너', 'eyeshadow', 'mascara']],
  ['메이크업', '베이스', ['ファンデ', 'クッション', '下地', 'コンシーラー', 'パウダー', 'ベース', '쿠션', '파운데이션', '컨실러', '프라이머', 'foundation', 'cushion']],
  ['선케어', '선크림', ['日焼け止め', 'uvケア', '선크림', '선스틱', 'sunscreen']],
  ['클렌징', '클렌징오일', ['クレンジング', '洗顔', '클렌징', 'cleansing']],
  ['스킨', '토너', ['化粧水', 'トナー', '토너']],
  ['스킨', '앰플', ['美容液', 'セラム', 'アンプル', '앰플', '세럼', 'serum']],
  ['스킨', '팩', ['パック', 'シートマスク', '팩', '마스크팩']],
  ['스킨', '크림', ['クリーム', '乳液', '크림']],
  ['헤어', '헤어오일', ['ヘアオイル', 'シャンプー', 'ヘアケア', 'トリートメント', '샴푸', '헤어']],
  ['네일/손발', '네일', ['ネイル', '네일']],
  ['바디', '바디로션', ['ボディ', '바디']],
  ['향수/프래그런스', '향수', ['香水', 'フレグランス', '향수', 'perfume']],
  ['뷰티툴', '브러쉬', ['ブラシ', 'パフ', '브러쉬', '퍼프']],
  ['뷰티디바이스', '디바이스', ['美顔器', '디바이스']],
  ['메이크업', '기타 메이크업', ['メイク', 'コスメ', 'makeup', 'cosme', '메이크업', '화장품', '코스메']],
  ['스킨', '기타 스킨케어', ['スキンケア', '美容', '肌', 'skincare', 'beauty', '스킨케어', '피부', '뷰티']],
];
const AD = /#(pr|ad|広告|提供|協賛|プロモーション|タイアップ|광고|협찬|유료광고|sponsored)\b|#pr[^a-z]|提供[:：]|【pr】|\[pr\]|paid partnership/i;

export function lastWeekKst(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600e3);
  const today = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  const dow = (kst.getUTCDay() + 6) % 7;            // 월=0
  const thisMon = today - dow * 86400e3;
  const start = thisMon - 7 * 86400e3;               // 지난주 월요일 (KST 0시, UTC 기준 표기)
  return { start: new Date(start).toISOString().slice(0, 10), end: new Date(start + 6 * 86400e3).toISOString().slice(0, 10),
    from: start - 9 * 3600e3, to: start + 7 * 86400e3 - 9 * 3600e3, daysBack: dow + 8 };
}

const norm = s => String(s || '').toLowerCase().normalize('NFKC');

export function classify(caption, hashtags, cfg) {
  const text = norm(caption) + ' ' + (hashtags || []).map(h => '#' + norm(h)).join(' ');
  const brands = cfg.brands.filter(b => b.aliases.some(a => {
    const al = norm(a);
    // 짧은 영문 별칭은 단어 경계로만 찾는다 (예: "excel" 이 "excellent" 에 걸리지 않게)
    return /^[a-z0-9&\/ ]+$/.test(al) ? new RegExp(`(^|[^a-z0-9])${al.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')}([^a-z0-9]|$)`).test(text) : text.includes(al);
  })).map(b => b.name);
  const rets = Object.entries(cfg.retailers).filter(([, al]) => al.some(a => text.includes(norm(a)))).map(([n]) => n);
  const rule = SUBRULES.find(([, , kws]) => kws.some(k => text.includes(norm(k))));
  return { brands, rets, cat: rule ? rule[0] : '기타', sub: rule ? rule[1] : '기타', ad: AD.test(caption || '') };
}

async function main() {
  if (!process.env.APIFY_TOKEN) { console.log('APIFY_TOKEN 이 없어 뷰티 콘텐츠 수집을 건너뜁니다.'); return; }
  const cfg = await readJson('config/beauty.json', null);
  if (!cfg) throw new Error('config/beauty.json 을 읽을 수 없음');
  const data = await readJson(OUT, { weeks: [], followers: {} });
  const wk = lastWeekKst();
  const force = process.env.BEAUTY_FORCE === '1';
  if (data.weeks.some(w => w.start === wk.start) && !force) { console.log(`${wk.start} 주는 이미 수집됨`); return; }

  const seen = new Map();
  const brandTags = new Set(cfg.brandHashtags || []);
  for (const tag of [...cfg.hashtags, ...brandTags]) {
    try {
      const items = await runActor(ACTOR, {
        directUrls: [`https://www.instagram.com/explore/tags/${tag}/`], resultsType: 'posts',
        resultsLimit: cfg.perTag || 30, onlyPostsNewerThan: `${wk.daysBack} days`, addParentData: false,
      });
      let n = 0;
      for (const m of items) {
        const t = Date.parse(m.timestamp || '');
        if (!m.shortCode || m.error || !(t >= wk.from && t < wk.to)) continue;
        if (!seen.has(m.shortCode)) { seen.set(m.shortCode, { m, tags: new Set() }); n++; }
        seen.get(m.shortCode).tags.add(tag);
      }
      const ds = items.map(m => (m.timestamp || '').slice(0, 10)).filter(Boolean).sort();
      console.log(`#${tag}: ${items.length}개 받음 (게시일 ${ds[0] || '-'} ~ ${ds.at(-1) || '-'}), 지난주 게시물 ${n}개 추가`);
    } catch (e) { console.error(`#${tag} 실패: ${e.message}`); }
  }

  // 해시태그 전용 도구로 태그별 인기 게시물을 받아, 올린 계정을 크리에이터 풀 후보로 쓴다 (게시물 자체는 대부분 오래된 글이라 쓰지 않는다)
  const found = new Set();
  // 비용을 줄이려고 discoverEvery 주(기본 1)마다 한 번만 찾는다
  const every = cfg.discoverEvery || 1, wkNo = Math.floor(Date.parse(wk.start) / (7 * 864e5));
  if (wkNo % every === 0 || force) try {
    const top = await runActor('apify~instagram-hashtag-scraper', { hashtags: [...cfg.hashtags, ...brandTags], resultsType: 'posts', resultsLimit: cfg.discoverPerTag || 30 }, { maxWaitMin: 20 });
    for (const m of top) if (m.ownerUsername && !m.error) found.add(m.ownerUsername);
    console.log(`인기 게시물 ${top.length}개에서 계정 ${found.size}개 찾음`);
  } catch (e) { console.error(`인기 게시물 계정 찾기 실패: ${e.message}`); }

  // 인스타는 로그인 없이 해시태그 게시물을 몇 개만 보여줘서, 크리에이터 풀(협업 계정 + 설정의 계정 + 해시태그에서 찾은 계정)의
  // 지난주 게시물을 계정 피드에서 직접 모은다. 지난주 것만 받으므로 비용은 실제 게시물 수만큼만 든다.
  const collab = (await readJson('config/collab_posts.json', [])).filter(p => p.platform === 'instagram' && p.account).map(p => p.account);
  data.pool = [...new Set([...(data.pool || []), ...[...seen.values()].map(x => x.m.ownerUsername).filter(Boolean), ...found])].slice(-(cfg.poolMax || 150));
  // 계정 아이디 칸에 이름(예: 'かよこ やざき')이 들어간 줄이 있으면 Apify가 요청 전체를 거절하므로, 아이디 모양인 것만 쓴다
  // 협업·경쟁사·직접 넣은 계정을 먼저 넣고, 남는 자리(poolTotal까지)를 찾은 계정 중 최근 것으로 채운다
  const fixed = [...new Set([...collab, ...(cfg.brandAccounts || []), ...(cfg.accounts || [])])].filter(a => /^[A-Za-z0-9._]{1,30}$/.test(a));
  const extra = data.pool.filter(a => /^[A-Za-z0-9._]{1,30}$/.test(a) && !fixed.includes(a)).reverse().slice(0, Math.max(0, (cfg.poolTotal || 1e9) - fixed.length));
  const pool = [...fixed, ...extra];
  if (pool.length) {
    try {
      const got = await runActor(ACTOR, {
        directUrls: pool.map(a => `https://www.instagram.com/${a}/`), resultsType: 'posts',
        resultsLimit: cfg.perAccount || 8, onlyPostsNewerThan: `${wk.daysBack} days`, addParentData: false,
      }, { maxWaitMin: 45 });
      const bad = got.filter(m => m.error).map(m => (m.inputUrl || m.url || '').replace(/^.*instagram\.com\//, '').replace(/\/$/, ''));
      if (bad.length) console.log(`못 찾은 계정 ${bad.length}개: ${bad.slice(0, 40).join(', ')}`);
      let n = 0;
      for (const m of got) {
        const t = Date.parse(m.timestamp || '');
        if (!m.shortCode || m.error || !(t >= wk.from && t < wk.to)) continue;
        if (!seen.has(m.shortCode)) { seen.set(m.shortCode, { m, tags: new Set() }); n++; }
      }
      console.log(`크리에이터 풀 ${pool.length}개 계정: ${got.length}개 받음, 지난주 게시물 ${n}개 추가`);
    } catch (e) { console.error(`크리에이터 풀 실패: ${e.message}`); }
  }
  const collabSet = new Set(collab.map(a => a.toLowerCase()));

  const items = [...seen.values()].map(({ m, tags }) => {
    const reels = m.type === 'Video' || m.productType === 'clips';
    const views = reels ? (m.videoPlayCount ?? m.videoViewCount ?? null) : null;
    const likes = m.likesCount >= 0 ? m.likesCount : 0, comments = m.commentsCount ?? 0;
    return {
      id: m.shortCode, url: m.url || `https://www.instagram.com/p/${m.shortCode}/`, date: m.timestamp,
      img: m.displayUrl || m.images?.[0] || null,
      platform: 'instagram', ctype: (m.type === 'Video' || m.productType === 'clips') ? 'ig_reels' : 'ig_feed',
      owner: m.ownerUsername || '', ownerName: m.ownerFullName || '', withUs: collabSet.has(String(m.ownerUsername || '').toLowerCase()), reels, views, likes, comments,
      caption: Array.from(String(m.caption || '').replace(/\s+/g, ' ').trim()).slice(0, 300).join(''),
      tags: [...tags], brandTagOnly: tags.size > 0 && [...tags].every(t => brandTags.has(t)) || undefined, ...classify(m.caption, m.hashtags, cfg),
      score: reels ? (views || 0) : (likes + comments * 3) * 9,
    };
  }).sort((a, b) => b.score - a.score);

  // 상위 게시물 계정의 팔로워 수 (모르는 계정만)
  const owners = [...new Set(items.slice(0, cfg.ownersTop || 50).map(x => x.owner).filter(o => o && data.followers[o] == null))];
  if (owners.length) {
    try {
      const det = await runActor(ACTOR, { directUrls: owners.map(o => `https://www.instagram.com/${o}/`), resultsType: 'details', resultsLimit: 1 });
      for (const d of det) if (d.username && d.followersCount != null) data.followers[d.username] = d.followersCount;
      console.log(`팔로워: ${det.length}/${owners.length}개 계정`);
    } catch (e) { console.error(`팔로워 실패: ${e.message}`); }
  }

  // 같은 주를 다시 모으면 이전에 모은 게시물도 남긴다
  const prev = data.weeks.find(w => w.start === wk.start);
  if (prev) for (const x of prev.items) if (!items.some(y => y.id === x.id)) items.push(x);
  items.sort((a, b) => b.score - a.score);
  data.weeks = [{ start: wk.start, end: wk.end, collectedAt: new Date().toISOString(), hashtags: cfg.hashtags, items },
    ...data.weeks.filter(w => w.start !== wk.start)].sort((a, b) => b.start.localeCompare(a.start)).slice(0, KEEP_WEEKS);
  const withBrand = items.filter(x => x.brands.length).length;
  console.log(`${wk.start}~${wk.end}: 콘텐츠 ${items.length}개, 브랜드 언급 ${withBrand}개, 광고 ${items.filter(x => x.ad).length}개`);
  data.updatedAt = new Date().toISOString();
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
