# 보안 정책

## 지원 버전

운영 중인 `main` 브랜치의 최신 커밋만 보안 수정을 받습니다.

## 취약점 신고

공개 이슈에는 올리지 말고, 저장소의 **Security → Report a vulnerability**로 비공개 제보해 주세요. 재현 방법과 영향 범위를 함께 적어 주시면 확인 후 답변드립니다.

## 비밀값 취급

- Instagram·Supabase·Cloudflare 인증 정보는 로컬 `.env`와 GitHub Repository Secrets에만 둡니다. `.env`는 Git에서 제외됩니다.
- 로그와 실행 기록에 남는 오류는 `src/utils/safe-error.ts`가 키와 토큰을 가린 뒤 출력합니다.
- `npm run secrets:sync`는 토큰을 명령행 인자가 아닌 표준 입력으로 `gh`에 전달합니다.
