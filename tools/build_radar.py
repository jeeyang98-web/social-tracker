"""경쟁사 콘텐츠 레이더 페이지에 수집 데이터를 넣어 docs/radar.html 을 만든다.
사용법: python3 tools/build_radar.py  (저장소 루트에서)"""
import json, re

def load(p, fb):
    try:
        return json.load(open(p, encoding='utf-8'))
    except Exception:
        return fb

def ig_code(url):
    m = re.search(r'instagram\.com/(?:[\w.]+/)?(?:p|reels?|tv)/([\w-]+)', url)
    return m.group(1) if m else None

def yt_id(url):
    m = re.search(r'(?:v=|youtu\.be/|shorts/|live/|embed/)([\w-]{6,})', url)
    return m.group(1) if m else None

collab = load('config/collab_posts.json', [])
yt, ig, tt = load('docs/data/youtube.json', {}), load('docs/data/instagram.json', {}), load('docs/data/tiktok.json', {})
out = []
for p in collab:
    q = {k: p.get(k, '') for k in ('url', 'platform', 'account', 'campaign', 'date')}
    rec = None
    if p['platform'] == 'youtube':
        rec = yt.get('posts', {}).get(yt_id(p['url']) or '')
        if rec: q['channel'] = rec.get('channel')
    elif p['platform'] == 'instagram':
        rec = ig.get('posts', {}).get(ig_code(p['url']) or '')
    elif p['platform'] == 'tiktok':
        rec = tt.get('posts', {}).get(p['url'])
    if rec and rec.get('history'):
        h = rec['history'][-1]
        for k in ('views', 'likes', 'comments', 'shares', 'followers'):
            if h.get(k) is not None: q[k] = h[k]
        q['asOf'] = h['date']
    out.append(q)

beauty = load('docs/data/beauty_content.json', {'weeks': []})
cfg = load('config/beauty.json', {})
bd = None
if beauty.get('weeks'):
    brands = [b['name'] for b in sorted(cfg.get('brands', []), key=lambda b: not b.get('us'))]
    import base64, os
    def with_thumb(x):
        y = {k: v for k, v in x.items() if k != 'img'}
        f = f"docs/data/thumbs/{x['id']}.jpg"
        if x.get('cat') != '기타' and os.path.exists(f):
            y['thumb'] = 'data:image/jpeg;base64,' + base64.b64encode(open(f, 'rb').read()).decode()
        return y
    bd = {'weeks': [{'start': w['start'], 'end': w['end'], 'items': [with_thumb(x) for x in w['items']]} for w in beauty['weeks']],
          'followers': {**{k: v for k, v in ig.get('followers', {}).items()}, **beauty.get('followers', {})},
          'brands': brands, 'retailers': list(cfg.get('retailers', {}).keys()), 'hashtags': cfg.get('hashtags', []),
          'pool': len(set([p['account'] for p in collab if p['platform'] == 'instagram' and p.get('account')] + beauty.get('pool', []) + cfg.get('accounts', [])))}

import base64 as _b64, glob as _glob, os as _os
avatars = {_os.path.basename(f)[:-4]: 'data:image/jpeg;base64,' + _b64.b64encode(open(f, 'rb').read()).decode() for f in _glob.glob('docs/data/avatars/*.jpg')}

def js(o):
    return json.dumps(o, ensure_ascii=False).replace('</', '<\\/')

s = open('tools/radar_template.html', encoding='utf-8').read()
s = re.sub(r'(<script type="application/json" id="collab-data">).*?(</script>)', lambda m: m.group(1) + js(out) + m.group(2), s, count=1, flags=re.S)
s = re.sub(r'<script type="application/json" id="beauty-data">.*?</script>\n?', '', s, flags=re.S)
if bd:
    s = s.replace('<script type="application/json" id="collab-data">', f'<script type="application/json" id="beauty-data">{js(bd)}</script>\n<script type="application/json" id="collab-data">', 1)
s = re.sub(r'<script type="application/json" id="avatar-data">.*?</script>\n?', '', s, flags=re.S)
s = re.sub(r'<script type="application/json" id="tr-data">.*?</script>\n?', '', s, flags=re.S)
_tr = load('docs/data/translations.json', {})
if _tr:
    s = s.replace('<script type="application/json" id="collab-data">', f'<script type="application/json" id="tr-data">{js(_tr)}</script>\n<script type="application/json" id="collab-data">', 1)
import base64, os
if os.path.exists('config/seeding_template.xlsx'):
    s = s.replace('<script type="application/json" id="collab-data">', '<script type="text/plain" id="seed-tpl">' + base64.b64encode(open('config/seeding_template.xlsx','rb').read()).decode() + '</script>\n<script type="application/json" id="collab-data">', 1)
s = s.replace('<script type="application/json" id="collab-data">', f'<script type="application/json" id="avatar-data">{js(avatars)}</script>\n<script type="application/json" id="collab-data">', 1)

# ---------- 협업 관리 탭: 시딩 관리 탭을 그대로 복제해 다른 데이터(collab)와 문구로 만든다 ----------
def make_collab(s):
    h0 = s.index('  <div class="tabpanel" id="tab-seeding" hidden>')
    h1 = s.index('</dialog>\n  </div>\n', h0) + len('</dialog>\n  </div>\n')
    j0 = s.index('<script>\n// ---------- 시딩 관리')
    j1 = s.index('</script>', j0) + len('</script>')
    html, code = s[h0:h1], s[j0:j1]
    css = '\n'.join(l for l in s[:s.index('</style>')].split('\n') if '#sd-' in l)
    def ids(t):
        t = re.sub(r"""(['"#(`])sd-""", r'\1cb-', t)
        t = t.replace('data-sd', 'data-cb')
        t = re.sub(r'\b(d|dataset)\.sd([a-z])', r'\1.cb\2', t)
        return t.replace('tab-seeding', 'tab-collab')
    words = [('h-seed', 'h-collab'), ('h-sdcmp', 'h-cbcmp'),
             ("db.doc('seeding/", "db.doc('collab/"), ("collection('seeding')", "collection('collab')"), ('seeding_meta/', 'collab_meta/'),
             ('<h2 id="h-collab">시딩 관리</h2>', '<h2 id="h-collab">협업 관리</h2>'),
             ('연락 중인 인플루언서와 진행 현황, 업로드된 소재의 성과를 한 곳에서 봐요.', '비용을 주고 진행하는 유료 협업의 계약·진행 현황과 업로드된 콘텐츠의 성과를 한 곳에서 봐요.'),
             ("const ST = ['연락 전','연락 중','협의 완료','제품 발송','업로드 완료','보류·거절'];", "const ST = ['섭외 전','협의 중','계약 완료','제작 중','업로드 완료','보류·취소'];"),
             ('시딩 목록', '협업 목록'), ('시딩목록', '협업목록'), ('시딩 검색', '협업 검색'), ('시딩 입력', '협업 입력'), ('// ---------- 시딩 관리', '// ---------- 협업 관리 (시딩 관리 복제)'), ('시딩_일괄등록_양식', '협업_일괄등록_양식'), ('립칠러 1월 시딩', '1월 유료 협업')]
    html, code, css = ids(html), ids(code), ids(css)
    for x, y in words:
        html, code = html.replace(x, y), code.replace(x, y)
    s = s[:h1] + html + s[h1:]
    j1 += len(html)
    s = s[:j1] + '\n' + code + s[j1:]
    return s.replace('</style>', css + '\n</style>', 1)
s = make_collab(s)
s = re.sub('[\ud800-\udfff\ufffd]', '', s)
open('docs/radar.html', 'w', encoding='utf-8').write(s)
n = sum(1 for q in out if 'asOf' in q)
print(f'docs/radar.html: 협업 게시물 {len(out)}개 중 지표 {n}개, 뷰티 콘텐츠 주 {len(bd["weeks"]) if bd else 0}개')

# 웹 배포판(GitHub Pages): Claude 대신 Supabase 로그인·저장을 쓰는 같은 페이지
import os
_u, _k = re.sub(r'/(rest|auth)/v1.*$', '', os.environ.get('SUPABASE_URL', '').strip().rstrip('/')), os.environ.get('SUPABASE_ANON_KEY', '').strip()
if _u and _k:
    shim = open('tools/web_shim.html', encoding='utf-8').read().replace('__SUPABASE_URL__', _u).replace('__SUPABASE_ANON_KEY__', _k)
    page = ('<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="robots" content="noindex, nofollow">\n<title>경쟁사 콘텐츠 레이더</title>\n' + shim + '\n</head>\n<body>\n' + s + '\n</body>\n</html>\n')
    os.makedirs('docs/app', exist_ok=True); open('docs/app/index.html', 'w', encoding='utf-8').write(page)
    print('docs/app/index.html: 웹 배포판 생성')
