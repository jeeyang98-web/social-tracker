"""마케팅 시트(xlsx로 내보낸 파일)의 바이럴 탭에서 업로드 완료된 게시물 링크를 뽑아
config/collab_posts.json 에 합친다. 사용법: python3 tools/import_sheet.py 시트.xlsx"""
import json, re, sys
from datetime import datetime
from urllib.parse import urlsplit, parse_qs
import openpyxl

SHEETS = ['7월 바이럴', '9월 바이럴', '4Q 바이럴']
OUT = 'config/collab_posts.json'


def clean_url(url):
    url = url.strip().split()[0]
    u = urlsplit(url)
    host = u.netloc.lower().replace('www.', '')
    if 'youtube.com' in host and parse_qs(u.query).get('v'):
        return f"https://www.youtube.com/watch?v={parse_qs(u.query)['v'][0]}"
    path = re.sub(r'[^\x21-\x7e]+.*$', '', u.path)  # 링크 뒤에 붙은 메모 제거
    return f"https://{u.netloc}{path}"


def platform(url):
    h = urlsplit(url).netloc.lower()
    for key, names in {'instagram': ['instagram.com'], 'youtube': ['youtube.com', 'youtu.be'],
                       'tiktok': ['tiktok.com'], 'x': ['x.com', 'twitter.com']}.items():
        if any(h.endswith(n) for n in names):
            return key
    return None


def account(profile_url):
    """프로필 링크에서 계정명(@없이)을 뽑는다. 인스타 협업 게시물 매칭에 쓴다."""
    m = re.search(r'(?:instagram\.com|x\.com|tiktok\.com)/@?([A-Za-z0-9._]+)', str(profile_url or ''))
    return m.group(1) if m and m.group(1) not in ('p', 'reel', 'reels') else ''


def rows(ws):
    header = None
    for row in ws.iter_rows(values_only=True):
        cells = ['' if v is None else v for v in row]
        if 'No.' in cells:
            header = [str(c).strip() for c in cells]
            continue
        if header:
            yield dict(zip(header, cells))


def main(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    found = []
    for name in SHEETS:
        for r in rows(wb[name]):
            link = str(r.get('업로드 링크') or '').strip()
            if not link.startswith('http'):
                continue
            url = clean_url(link)
            pf = platform(url)
            if not pf:
                continue
            date = r.get('업로드일')
            found.append({
                'url': url, 'platform': pf,
                'creator': str(r.get('인플루언서명') or '').strip(),
                'campaign': ' · '.join(str(x).strip() for x in [r.get('선정'), r.get('소재')] if x),
                'date': date.strftime('%Y-%m-%d') if isinstance(date, datetime) else '',
                'source': name,
                'account': account(r.get('URL') or r.get('인스타그램 URL')),
            })
    try:
        current = json.load(open(OUT, encoding='utf-8'))
    except FileNotFoundError:
        current = []
    by_url = {p['url']: p for p in current}
    for p in found:  # 이미 있는 항목에는 빠진 계정명만 채운다
        if p['url'] in by_url and p['account'] and not by_url[p['url']].get('account'):
            by_url[p['url']]['account'] = p['account']
    seen = set(by_url)
    added = [p for p in found if not (p['url'] in seen or seen.add(p['url']))]
    json.dump(current + added, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'{len(added)}개 추가, 전체 {len(current) + len(added)}개')


if __name__ == '__main__':
    main(sys.argv[1])
