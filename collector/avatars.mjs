// 프로필 사진 수집기: 협업 계정과 뷰티 콘텐츠 계정 중 사진이 아직 없는 인스타 계정의 프로필 사진 주소를 받아
// docs/data/avatar_urls.json 에 적는다. 실제 이미지는 tools/thumbs.py 가 바로 내려받아 docs/data/avatars/ 에 저장한다.
// 인스타 이미지 주소는 며칠 뒤 만료되므로 주소만 오래 보관하지 않는다. 필요: APIFY_TOKEN
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { runActor } from './apify.mjs';

const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };
const MAX = 120;   // 한 번에 최대 계정 수

async function main() {
  if (!process.env.APIFY_TOKEN) { console.log('APIFY_TOKEN 이 없어 프로필 사진 수집을 건너뜁니다.'); return; }
  const collab = (await readJson('config/collab_posts.json', [])).filter(p => p.platform === 'instagram' && p.account).map(p => p.account);
  const beauty = await readJson('docs/data/beauty_content.json', { weeks: [] });
  const owners = beauty.weeks.flatMap(w => w.items.filter(x => x.cat !== '기타' && (x.platform || 'instagram') === 'instagram').map(x => x.owner)).filter(Boolean);
  // 유튜브·틱톡·X 계정 사진은 수집 때 받은 주소를 그대로 쓴다
  const other = Object.fromEntries(Object.entries(beauty.pics || {}).filter(([u, v]) => v && !existsSync(`docs/data/avatars/${u}.jpg`)));
  const want = [...new Set([...collab, ...owners])].filter(u => !existsSync(`docs/data/avatars/${u}.jpg`)).slice(0, MAX);
  if (!want.length) { console.log('새로 받을 인스타 프로필 사진이 없어요.'); await writeFile('docs/data/avatar_urls.json', JSON.stringify(other, null, 1) + '\n'); return; }
  const det = await runActor('apify~instagram-scraper', { directUrls: want.map(u => `https://www.instagram.com/${u}/`), resultsType: 'details', resultsLimit: 1 });
  const urls = { ...other };
  for (const d of det) if (d.username && (d.profilePicUrlHD || d.profilePicUrl)) urls[d.username] = d.profilePicUrlHD || d.profilePicUrl;
  // 팔로워 수도 같이 받으므로 뷰티 콘텐츠 쪽 팔로워 표를 채운다
  beauty.followers ??= {};
  for (const d of det) if (d.username && d.followersCount != null) beauty.followers[d.username] = d.followersCount;
  if (beauty.weeks.length) await writeFile('docs/data/beauty_content.json', JSON.stringify(beauty, null, 1) + '\n');
  await writeFile('docs/data/avatar_urls.json', JSON.stringify(urls, null, 1) + '\n');
  console.log(`프로필 사진 주소 ${Object.keys(urls).length}/${want.length}개`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
