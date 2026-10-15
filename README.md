# 소셜 키워드 트래커

인스타그램, 유튜브, 틱톡, X에서
1. 키워드가 들어간 게시물 수를 날짜별로 추적하고
2. 협업 게시물의 조회수·좋아요·댓글·공유와 인게이지먼트율을 측정합니다.

## 현재 상태
- `web/index.html`: 화면 첫 버전. 숫자는 샘플 데이터입니다.
- 실제 수집은 `DataSource` 객체(`keywordDaily`, `postMetrics`)를 서버 API 호출로 바꾸면 연결됩니다.

## 다음 단계
1. 유튜브 수집기 (YouTube Data API v3, API 키 1개)
2. 인스타그램 (Graph API, 비즈니스 계정 + Meta 앱)
3. X (API v2 counts, 유료 플랜)
4. 틱톡 (협업 게시물은 크리에이터 로그인 동의 + Display API)
