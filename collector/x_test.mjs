// X 수집기 후보 테스트: Apify 스토어에서 X 검색 수집기를 찾고, 결과당 과금 수집기들로 지난주 게시물이 실제로 나오는지 본다.
import { runActor } from './apify.mjs';
const API = 'https://api.apify.com/v2';
const r = await fetch(`${API}/store?search=twitter%20tweet%20scraper&limit=25`).then(r => r.json());
for (const a of r.data.items) {
  const p = a.currentPricingInfo || {};
  console.log('STORE', `${a.username}~${a.name}`, p.pricingModel, p.pricePerUnitUsd ?? '', JSON.stringify(p.pricingPerEvent?.actorChargeEvents ? Object.fromEntries(Object.entries(p.pricingPerEvent.actorChargeEvents).map(([k, v]) => [k, v.eventPriceUsd])) : ''), a.stats?.totalUsers30Days ?? '');
}
const since = '2026-12-14', until = '2026-12-21';
const q = `コスメ since:${since} until:${until}`;
const cands = [
  ['kaitoeasyapi~twitter-x-data-tweet-scraper-pay-per-result-cheapest', { searchTerms: [q], maxItems: 20, queryType: 'Latest' }],
  ['apidojo~twitter-scraper-lite', { searchTerms: [q], maxItems: 20, sort: 'Latest' }],
  ['scraper_one~x-posts-search', { query: q, resultsCount: 20, searchType: 'latest' }],
  ['web.harvester~twitter-scraper', { searchQueries: [q], maxTweets: 20, sort: 'Latest' }],
];
for (const [actor, input] of cands) {
  try {
    const items = await runActor(actor, input, { maxWaitMin: 4 });
    const dates = items.map(t => t.createdAt || t.created_at || t.date || t.timestamp || '').map(String);
    const real = items.filter(t => !t.noResults && !t.demo && (t.text || t.full_text || t.fullText));
    console.log('TEST', actor, 'items', items.length, 'withText', real.length, 'dates', dates.slice(0, 3).join(' | '), 'keys', Object.keys(items[0] || {}).slice(0, 25).join(','));
    console.log('SAMPLE', actor, JSON.stringify(items[0] || {}).slice(0, 600));
  } catch (e) { console.log('TEST', actor, 'ERR', e.message.slice(0, 200)); }
}
