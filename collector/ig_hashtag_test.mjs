// 인스타 해시태그 전용 수집 도구(apify/instagram-hashtag-scraper)가 지금 도구보다 게시물을 많이 주는지 시험한다.
// 결과는 로그로만 남기고 데이터는 바꾸지 않는다.
import { runActor } from './apify.mjs';
const tags = (process.env.TEST_TAGS || 'コスメ,ギャルメイク,クリオ').split(',').map(s => s.trim()).filter(Boolean);
const limit = Number(process.env.TEST_LIMIT || 30);
const since = Date.now() - 8 * 86400e3;
for (const tag of tags) {
  try {
    const items = await runActor('apify~instagram-hashtag-scraper', { hashtags: [tag], resultsType: 'posts', resultsLimit: limit, ...JSON.parse(process.env.TEST_EXTRA || '{}') });
    const ok = items.filter(m => m.shortCode && !m.error), recent = ok.filter(m => Date.parse(m.timestamp || '') >= since);
    const ds = ok.map(m => (m.timestamp || '').slice(0, 10)).filter(Boolean).sort();
    console.log(`#${tag}: ${items.length}개 받음, 정상 ${ok.length}개, 최근 8일 ${recent.length}개 (게시일 ${ds[0] || '-'} ~ ${ds.at(-1) || '-'})`);
    if (!ok.length && items[0]) console.log('  첫 결과:', JSON.stringify(items[0]).slice(0, 300));
  } catch (e) { console.log(`#${tag} 실패: ${e.message}`); }
}
