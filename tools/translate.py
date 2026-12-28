"""수집한 캡션 중 한국어가 아닌 것을 미리 한국어로 번역해 docs/data/translations.json 에 쌓는다.

GitHub Secrets 에 ANTHROPIC_API_KEY 가 있을 때만 돈다. 이미 번역한 캡션은 다시 번역하지 않는다.
사이트(웹판·Claude 페이지)는 이 파일을 페이지에 넣어 두고, 번역 버튼을 누르면 바로 보여준다.
"""
import json, os, re, sys

import anthropic

OUT = 'docs/data/translations.json'
MODEL = os.environ.get('TRANSLATE_MODEL') or 'claude-haiku-5-5'  # 비용을 줄이려고 기본은 Haiku
BATCH, MAX_PER_RUN = 40, int(os.environ.get('TRANSLATE_MAX') or 800)


def lang_of(t):
    t = re.sub(r'[#@][^\s#@]+', ' ', t or '')
    ko = len(re.findall(r'[\uac00-\ud7a3]', t)); ja = len(re.findall(r'[\u3040-\u30ff]', t))
    han = len(re.findall(r'[\u4e00-\u9fff]', t)); en = len(re.findall(r'[A-Za-z]{2,}', t))
    if ko and ko >= ja:
        return 'ko'
    if ja or han:
        return 'ja'
    return 'en' if en else 'etc'


def load(p, d):
    try:
        return json.load(open(p, encoding='utf-8'))
    except Exception:
        return d


def captions():
    seen = {}
    for w in load('docs/data/beauty_content.json', {}).get('weeks', []):
        for x in w.get('items', []):
            c = (x.get('caption') or '').strip()
            if x.get('id') and c and lang_of(c) not in ('ko', 'etc'):
                seen[str(x['id'])] = c
    return seen


def parse(text):
    text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text.strip())
    i, j = text.find('{'), text.rfind('}')
    return json.loads(text[i:j + 1]) if i >= 0 and j > i else {}


def main():
    if not os.environ.get('ANTHROPIC_API_KEY'):
        print('ANTHROPIC_API_KEY 없음: 번역 건너뜀'); return
    tr = load(OUT, {})
    need = [(k, v) for k, v in captions().items() if k not in tr][:MAX_PER_RUN]
    print(f'번역할 캡션 {len(need)}개 (저장된 번역 {len(tr)}개)')
    if not need:
        return
    client = anthropic.Anthropic()
    done = 0
    for i in range(0, len(need), BATCH):
        batch = dict(need[i:i + BATCH])
        try:
            # Haiku 에는 서버 측 대체 모델(fallbacks)이 없어서 다른 모델일 때만 붙인다
            extra = {} if 'haiku' in MODEL else {'betas': ['server-side-fallback-2026-07-01'], 'fallbacks': 'default'}
            r = client.beta.messages.create(
                model=MODEL, max_tokens=16000, **extra,
                output_config={'effort': 'low'},
                system='너는 일본·영어권 SNS 뷰티 게시물 캡션을 한국어로 옮기는 번역가야. 자연스러운 한국어로 번역하고, 해시태그는 #을 붙인 채 한국어로 옮기고, 브랜드명·제품명·계정명은 원문 그대로 둬. 이모지는 그대로 둬. 입력과 같은 id를 키로, 번역문을 값으로 하는 JSON 객체 하나만 답해.',
                messages=[{'role': 'user', 'content': json.dumps(batch, ensure_ascii=False)}],
            )
        except anthropic.APIStatusError as e:
            print(f'번역 요청 실패 ({e.status_code}): {e.message}'); break
        except anthropic.APIConnectionError as e:
            print(f'번역 연결 실패: {e}'); break
        if r.stop_reason not in ('end_turn', 'stop_sequence'):
            print(f'이 묶음은 번역을 못 받았어요 (stop_reason={r.stop_reason})'); continue
        try:
            out = parse(''.join(b.text for b in r.content if b.type == 'text'))
        except ValueError:
            print('번역 결과를 읽지 못함, 다음 묶음으로'); continue
        for k in batch:
            if isinstance(out.get(k), str) and out[k].strip():
                tr[k] = out[k].strip(); done += 1
        json.dump(tr, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print(f'새로 번역 {done}개, 전체 {len(tr)}개')


if __name__ == '__main__':
    sys.exit(main())
