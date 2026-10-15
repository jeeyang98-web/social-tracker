# 소셜 키워드 트래커

인스타그램, 유튜브, 틱톡, X에서
1. 키워드가 들어간 게시물 수를 날짜별로 추적하고
2. 협업 게시물의 조회수·좋아요·댓글·공유와 인게이지먼트율을 측정합니다.

## 구조
- `docs/index.html`: 화면. `docs/data/<플랫폼>.json` 이 있으면 그 플랫폼은 실제 숫자, 없으면 샘플 숫자를 보여줍니다. 모든 차트는 어제까지 표시합니다.
- `collector/youtube.mjs`: 유튜브 수집기 (의존성 없음, Node 20+).
- `config/keywords.json`: 추적할 키워드 목록.
- `config/collab_posts.json`: 협업 게시물 링크 목록.
- `.github/workflows/collect.yml`: 매일 00:30(KST)에 수집기를 돌리고 결과를 `docs/data/` 에 커밋합니다.

## 유튜브 수집 켜기
1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 프로젝트를 만들고 "YouTube Data API v3"를 사용 설정합니다.
2. 사용자 인증 정보 > API 키 만들기로 키를 받습니다.
3. 이 저장소의 Settings > Secrets and variables > Actions 에 `YOUTUBE_API_KEY` 로 등록합니다.
4. Actions 탭 > "데이터 수집" > Run workflow 로 바로 한 번 돌려볼 수 있습니다.

### 유튜브 숫자의 의미와 한도
- 키워드 수: 어제(KST) 올라온, 검색어에 걸리는 영상 수입니다 (지역·언어 제한 없음). 검색 1페이지(50개)에 할당량 100이 들어 키워드당 최대 4페이지(200개)까지만 셉니다. 200개를 넘으면 `capped: true` 로 기록됩니다.
- 하루 기본 할당량 10,000 기준으로 키워드는 약 20개까지가 안전합니다.
- 협업 영상: 조회수·좋아요·댓글 수를 매일 한 번 기록합니다. 유튜브 API는 공유 수를 주지 않습니다.

## 화면 보기
Settings > Pages 에서 Source를 `main` 브랜치의 `/docs` 폴더로 지정하면 웹 주소로 열 수 있습니다. 비공개 저장소의 Pages는 GitHub 유료 플랜이 필요합니다. 로컬에서는 `python3 -m http.server -d docs` 후 http://localhost:8000 을 엽니다.

## 다음 단계
1. 인스타그램 (Graph API, 비즈니스 계정 + Meta 앱)
2. X (API v2 counts, 유료 플랜)
3. 틱톡 (협업 게시물은 크리에이터 로그인 동의 + Display API)
