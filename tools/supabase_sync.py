"""웹 배포판(Supabase)과 수집기를 잇는다. GitHub Actions에서 SUPABASE_URL, SUPABASE_SERVICE_KEY로 돈다.
  pull <폴더>          seeding·collab 문서를 <폴더>/<컬렉션>/<id>.json 으로 내려받는다 (seeding_sync.py config/metrics 입력)
  push <batch.json>    seeding_sync.py metrics 결과를 seeding_metrics 에 올린다
  import <폴더>        <폴더>/<컬렉션>/<id>.json 을 그대로 올린다 (처음 한 번 옮길 때)"""
import glob, json, os, re, sys, urllib.request

URL = re.sub(r'/(rest|auth)/v1.*$', '', os.environ.get('SUPABASE_URL', '').strip().rstrip('/'))   # Project URL만 쓴다
KEY = os.environ.get('SUPABASE_SERVICE_KEY', '')

def req(method, path, body=None, extra=None):
    h = {'apikey': KEY, 'Content-Type': 'application/json'}
    if not KEY.startswith('sb_'):   # 예전 JWT 키(service_role)만 Authorization에 넣는다. 새 secret 키는 apikey만.
        h['Authorization'] = 'Bearer ' + KEY
    h.update(extra or {})
    r = urllib.request.Request(URL + '/rest/v1/' + path, method=method, headers=h,
                               data=None if body is None else json.dumps(body, ensure_ascii=False).encode())
    with urllib.request.urlopen(r, timeout=60) as res:
        t = res.read()
        return json.loads(t) if t else None

def upsert(rows):
    for i in range(0, len(rows), 50):
        req('POST', 'docs?on_conflict=col,id', rows[i:i + 50], {'Prefer': 'resolution=merge-duplicates,return=minimal'})

def pull(folder):
    n = 0
    for col in ('seeding', 'collab'):
        os.makedirs(os.path.join(folder, col), exist_ok=True)
        start = 0
        while True:
            got = req('GET', f'docs?col=eq.{col}&select=id,data', extra={'Range': f'{start}-{start + 999}'})
            for r in got:
                json.dump(r['data'], open(os.path.join(folder, col, r['id'] + '.json'), 'w', encoding='utf-8'), ensure_ascii=False)
            n += len(got)
            if len(got) < 1000:
                break
            start += 1000
    print(f'Supabase 문서 {n}개 → {folder}')

def push(batch):
    w = json.load(open(batch, encoding='utf-8'))
    upsert([{'col': x['collection'], 'id': x['doc_id'], 'data': x['data']} for x in w])
    print(f'문서 {len(w)}개 올림 ({", ".join(sorted({x["collection"] for x in w})) or "-"})')

def imp(folder):
    rows = []
    for f in glob.glob(os.path.join(folder, '*', '*.json')):
        col, i = os.path.basename(os.path.dirname(f)), os.path.basename(f)[:-5]
        d = json.load(open(f, encoding='utf-8'))
        rows.append({'col': col, 'id': i, 'data': d})
    upsert(rows)
    print(f'{len(rows)}개 문서를 옮김')

if __name__ == '__main__':
    if not URL or not KEY:
        print('SUPABASE_URL/SUPABASE_SERVICE_KEY 없음: 건너뜀')
        sys.exit(0)
    {'pull': pull, 'push': push, 'import': imp}[sys.argv[1]](sys.argv[2])
