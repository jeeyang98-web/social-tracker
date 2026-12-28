"""시딩 관리 탭과 수집기를 잇는다.
1) python3 tools/seeding_sync.py config <시딩 문서 폴더>
   레이더 페이지 데이터베이스(seeding)에서 내려받은 문서들의 소재 링크를 config/collab_posts.json 에 합친다.
   그러면 매일 수집기가 협업 게시물과 똑같이 성과를 잰다.
2) python3 tools/seeding_sync.py metrics <시딩 문서 폴더> <출력 파일>
   수집된 최신 성과를 소재키(yt:/ig:/tt:/x:)별로 모아 seeding_metrics 에 쓸 batch 파일을 만든다."""
import base64, os, json, re, sys, glob, os

def load(p, fb):
    try:
        return json.load(open(p, encoding='utf-8'))
    except Exception:
        return fb

def key(u):
    u = str(u or '').strip()
    for pat, pre in [(r'(?:youtube\.com/(?:shorts/|watch\?v=|live/)|youtu\.be/)([\w-]{6,})', 'yt'), (r'instagram\.com/(?:[\w.]+/)?(?:p|reels?|tv)/([\w-]+)', 'ig'),
                     (r'tiktok\.com/.*/(?:video|photo)/(\d+)', 'tt'), (r'(?:twitter|x)\.com/[^/]+/status/(\d+)', 'x')]:
        m = re.search(pat, u)
        if m:
            return f'{pre}:{m.group(1)}'
    return None

PF = {'yt': 'youtube', 'ig': 'instagram', 'tt': 'tiktok', 'x': 'x'}

def rows(folder):
    out = []
    for f in glob.glob(os.path.join(folder, '**', '*.json'), recursive=True):
        d = load(f, None)
        if isinstance(d, dict):
            d = d.get('data', d) if 'handle' not in d else d
            if isinstance(d, dict) and d.get('handle'):
                d['_src'] = 'collab' if f'{os.sep}collab{os.sep}' in f else 'seeding'   # 협업 관리 문서인지 시딩 관리 문서인지
                out.append(d)
    return out

def cmd_config(folder):
    cfg = load('config/collab_posts.json', [])
    have = {key(p.get('url')) for p in cfg}
    added = 0
    for r in rows(folder):
        for p in r.get('posts') or []:
            k = key(p.get('url'))
            if not k or k in have:
                continue
            cfg.append({'url': p['url'], 'creator': r['handle'], 'account': r['handle'], 'campaign': r.get('campaign') or ('협업' if r['_src'] == 'collab' else '시딩'), 'date': p.get('at'), 'platform': PF[k.split(':')[0]], 'source': r['_src']})
            have.add(k)
            added += 1
    json.dump(cfg, open('config/collab_posts.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'시딩 소재 {added}개를 협업 게시물 목록에 추가 (전체 {len(cfg)}개)')

def latest(entry):
    h = (entry or {}).get('history') or []
    return h[-1] if h else None

def cmd_metrics(folder, out):
    yt, ig, tt, x = (load(f'docs/data/{n}.json', {}).get('posts', {}) for n in ('youtube', 'instagram', 'tiktok', 'x'))
    ttby = {str(v.get('id') or (re.search(r'/(\d+)', k) or [None, None])[1]): v for k, v in tt.items()}
    writes = []
    for r in rows(folder):
        for p in r.get('posts') or []:
            k = key(p.get('url'))
            if not k:
                continue
            pre, i = k.split(':', 1)
            e = {'yt': yt.get(i), 'ig': ig.get(i), 'tt': ttby.get(i), 'x': x.get(i)}[pre]
            h = latest(e)
            if not h:
                continue
            m = {'views': h.get('views'), 'likes': h.get('likes'), 'comments': h.get('comments'), 'shares': h.get('shares'), 'at': h.get('date'), 'publishedAt': (e or {}).get('publishedAt')}
            m = {a: b for a, b in m.items() if b is not None}
            if (e or {}).get('text'):
                m['text'] = e['text']
            tf = f"docs/data/thumbs/c_{pre}_{i}.jpg"
            if os.path.exists(tf):
                m['thumb'] = 'data:image/jpeg;base64,' + base64.b64encode(open(tf, 'rb').read()).decode()
            # 날짜별 추이 그래프용 기록 (최근 120일)
            m['history'] = [{a: b for a, b in {'d': x.get('date'), 'v': x.get('views'), 'l': x.get('likes'), 'c': x.get('comments')}.items() if b is not None} for x in (e.get('history') or [])[-120:]]
            writes.append({'op': 'set', 'collection': 'seeding_metrics', 'doc_id': k, 'data': m})
    writes = list({w['doc_id']: w for w in writes}.values())  # 같은 소재가 여러 캠페인 줄에 있어도 한 번만
    json.dump(writes, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'성과 {len(writes)}개 → {out}')

def cmd_fixhandles(folder, out):
    """인스타 계정 칸에 아이디 대신 이름(예: 'かよこ やざき')이 들어간 줄을, 수집된 소재의 실제 작성자 아이디로 바꾼다.
    원래 적힌 이름은 이름 칸이 비어 있으면 거기로 옮긴다."""
    ig = load('docs/data/instagram.json', {}).get('posts', {})
    writes = []
    for f in glob.glob(os.path.join(folder, '*', '*.json')):
        col, did = os.path.basename(os.path.dirname(f)), os.path.basename(f)[:-5]
        if col not in ('seeding', 'collab'):
            continue
        d = load(f, None)
        if not isinstance(d, dict) or not d.get('handle') or (d.get('pf') or 'instagram') != 'instagram':
            continue
        if re.fullmatch(r'[A-Za-z0-9._]{1,30}', d['handle']):
            continue
        owners = {(ig.get(key(p.get('url')).split(':', 1)[1]) or {}).get('account') for p in d.get('posts') or [] if (key(p.get('url')) or '').startswith('ig:')} - {None, ''}
        if len(owners) != 1:
            print(f"아이디를 못 찾음: {d['handle']} ({col}/{did})"); continue
        new = owners.pop()
        print(f"{d['handle']} → {new}")
        if not d.get('name'):
            d['name'] = d['handle']
        d['handle'] = new
        writes.append({'collection': col, 'doc_id': did, 'data': d})
    json.dump(writes, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'계정 아이디 고침 {len(writes)}개 → {out}')

if __name__ == '__main__':
    if sys.argv[1] == 'config':
        cmd_config(sys.argv[2])
    elif sys.argv[1] == 'fixhandles':
        cmd_fixhandles(sys.argv[2], sys.argv[3])
    else:
        cmd_metrics(sys.argv[2], sys.argv[3])
