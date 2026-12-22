"""뷰티 콘텐츠 게시물의 대표 이미지를 작게 줄여 docs/data/thumbs/<id>.jpg 로 저장한다.
인스타 이미지 주소는 며칠 뒤 만료되므로 수집 직후에 돌린다. 이미 있는 썸네일은 건너뛴다."""
import io, json, os, urllib.request
from PIL import Image

D = 'docs/data/thumbs'
os.makedirs(D, exist_ok=True)
data = json.load(open('docs/data/beauty_content.json', encoding='utf-8'))
ok = fail = 0
for w in data.get('weeks', []):
    for x in w['items']:
        path = f"{D}/{x['id']}.jpg"
        if os.path.exists(path) or not x.get('img'):
            continue
        try:
            req = urllib.request.Request(x['img'], headers={'User-Agent': 'Mozilla/5.0'})
            im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=20).read())).convert('RGB')
            im.thumbnail((240, 300))
            im.save(path, 'JPEG', quality=68, optimize=True)
            ok += 1
        except Exception as e:
            fail += 1
print(f'썸네일 {ok}개 저장, {fail}개 실패')

# X 수집기가 사진 주소를 주지 않은 게시물은 X의 공개 임베드 정보에서 대표 이미지를 찾는다
def x_media(tid):
    try:
        req = urllib.request.Request(f'https://cdn.syndication.twimg.com/tweet-result?id={tid}&token=a', headers={'User-Agent': 'Mozilla/5.0'})
        j = json.loads(urllib.request.urlopen(req, timeout=20).read())
        for m in j.get('mediaDetails') or []:
            if m.get('media_url_https'):
                return m['media_url_https']
        for m in j.get('photos') or []:
            if m.get('url'):
                return m['url']
        if (j.get('video') or {}).get('poster'):
            return j['video']['poster']
    except Exception:
        pass
    return None

# 협업·시딩 게시물 미리보기 (docs/data/thumbs/c_<플랫폼>_<번호>.jpg, 키는 시딩 관리의 소재 키와 같다)
ok = fail = 0
for name, pre in (('instagram', 'ig'), ('x', 'x'), ('tiktok', 'tt')):
    try:
        posts = json.load(open(f'docs/data/{name}.json', encoding='utf-8')).get('posts', {})
    except Exception:
        continue
    for k, e in posts.items():
        i = str(e.get('id') or k) if pre == 'tt' else k
        if pre == 'tt' and not i.isdigit():
            continue
        path = f"{D}/c_{pre}_{i}.jpg"
        if os.path.exists(path):
            continue
        img = e.get('img')
        if not img and pre == 'x':
            img = x_media(i)
        if not img:
            continue
        try:
            req = urllib.request.Request(img, headers={'User-Agent': 'Mozilla/5.0'})
            im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=20).read())).convert('RGB')
            im.thumbnail((200, 250))
            im.save(path, 'JPEG', quality=62, optimize=True)
            ok += 1
        except Exception:
            fail += 1
print(f'협업 게시물 미리보기 {ok}개 저장, {fail}개 실패')

# 프로필 사진 (collector/avatars.mjs 가 받은 주소)
A = 'docs/data/avatars'
os.makedirs(A, exist_ok=True)
try:
    urls = json.load(open('docs/data/avatar_urls.json', encoding='utf-8'))
except Exception:
    urls = {}
# 유튜브·틱톡·X 프로필 사진은 뷰티 콘텐츠 수집 때 받은 주소를 쓴다 (X는 작은 _normal 대신 200px)
try:
    for h, u in (json.load(open('docs/data/beauty_content.json', encoding='utf-8')).get('pics') or {}).items():
        if u and h not in urls:
            urls[h] = u.replace('_normal.', '_200x200.')
except Exception:
    pass
ok = fail = 0
for user, url in urls.items():
    path = f"{A}/{user}.jpg"
    if os.path.exists(path):
        continue
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=20).read())).convert('RGB')
        im.thumbnail((96, 96))
        im.save(path, 'JPEG', quality=75, optimize=True)
        ok += 1
    except Exception:
        fail += 1
print(f'프로필 사진 {ok}개 저장, {fail}개 실패')
