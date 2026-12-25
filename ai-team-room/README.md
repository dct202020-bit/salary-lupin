# 🤖 AI 팀 회의실 — 개인용 멀티 AI 팀 토론 웹 시안 (v0.1)

ChatGPT(기획) · Claude(설계) · Gemini(검수) · 토리(PM/정리)가 한 방에서 토론하고
**최종 합의 요약 · 남은 쟁점 · 바로 실행할 액션 아이템**까지 정리해 주는 브라우저 시안입니다.

- 라이브: https://dct202020-bit.github.io/salary-lupin/ai-team-room/
- 서버 없음(정적 HTML/CSS/JS) · API 키는 **이 브라우저(localStorage)에만** 저장
- API 키가 없어도 **데모 모의 회의**로 전체 흐름을 바로 체험할 수 있습니다.

## 체험 순서
1. 주제 입력 (또는 추천 예시 칩 클릭) → 진행 방식 3종 중 선택
   - **순차 릴레이 토론**: 기획 → 설계 → 검수 → 최종 정리
   - **동시 브레인스토밍 + 비교**: 각자 독립 아이디어 → PM 비교·정리
   - **반박·보완 2라운드 토론**: 1라운드 의견 → 2라운드 반박·보완 → PM 정리
2. **▶ 데모 모의 회의 시작** — 실제 AI 호출·과금 없이 미리 준비된 모의 응답으로 진행
   - 모든 말풍선·최종 결론 카드에 `데모/모의 응답` 배지가 붙습니다.
3. **⚡ 실제 API 회의 시작** — 🔐 API 설정에서 OpenAI / Anthropic / Google Gemini API 키를 저장하면 활성화
4. 회의가 끝나면 최종 결론 카드의 체크리스트 + `📋 마크다운 복사` / `⬇ .md 저장` / `🗑 대화 초기화`

## 팀원 (역할·모델·프롬프트 커스터마이징)
| 팀원 | 기본 역할 | 모델 |
|---|---|---|
| **토리** (총괄 PM) | 요약·할 일 정리 | 자동(저장된 키 우선) 또는 직접 선택 |
| **ChatGPT** | 기획·아이디어·사용자 관점 | `gpt-6-luna` · `gpt-6.1-terra` · `gpt-6.2-sol` |
| **Claude** | 구조 설계·글쓰기·코드 | `claude-haiku-5-5` · `claude-sonnet-5-6` · `claude-opus-5-6` |
| **Gemini** | 리서치·리스크·팩트 검수 | `gemini-3.8-flash` · `gemini-4-hydrogen` · `gemini-3.5-flash-lite` |

각 카드에서 역할명·모델·시스템 프롬프트 수정, ON/OFF 가능.

## 예상 비용 계산기 (🧮)
- 2026-12 기준 정리 단가(100만 토큰당 USD, 입력/출력):
  - Gemini 무료 티어 **0원** · Hydrogen **$1.50 / $7.50**
  - GPT-6 Luna **$0.10 / $0.50** · GPT-6.2 Sol **$2 / $10**
  - Claude Haiku 5.5 **$0.10 / $0.50** · Sonnet 5.6 **$2 / $10**
  - 표시에 `추정`이 붙은 모델은 유사 등급 기준 추정치입니다.
- 1회 회의 · 하루 N회 · 한 달(30일) 예상 원가를 환율(기본 1,340원/$)로 실시간 계산.
- 토큰 가정: 발언 1회 출력 450(PM 600)토큰, 입력은 기본 400(PM 650) + 앞선 발언당 320토큰(최대 6,000).
- Gemini 무료 티어를 켜면 **"입력 내용이 모델 개선에 사용될 수 있음"** 경고 배지가 표시됩니다.

## 보안·CORS 주의 (정직한 안내)
- **API 키는 이 브라우저의 localStorage에만 저장**되며, 서버·코드·GitHub로 전송/커밋하지 않습니다.
  공용 PC에서는 저장하지 마세요. 본인 기기 전용입니다.
- 실제 회의를 누를 때만 사용자의 브라우저에서 각 제공자 API로 직접 요청합니다.
  - OpenAI: `POST https://api.openai.com/v1/chat/completions`
  - Anthropic: `POST https://api.anthropic.com/v1/messages` (`anthropic-dangerous-direct-browser-access: true` 헤더로 브라우저 CORS 허용)
  - Gemini: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- **CORS (실제 테스트 결과, 2026-12-25 · Chrome/Windows 브라우저에서 더미 키로 확인)**
  - Anthropic: 브라우저 직접 호출 성공(더미 키 → 401 키 오류 응답 수신) — `anthropic-dangerous-direct-browser-access: true` 헤더로 CORS 허용.
  - Gemini: 브라우저 직접 호출 성공(더미 키 → 400 "API key not valid" 응답 수신).
  - **OpenAI: 브라우저 직접 호출이 CORS/네트워크로 차단됨** — 프록시 URL이 필요합니다.
- 차단·CORS 오류가 날 때는 API 설정의 **프록시 URL(선택)** 을 입력하세요.
  - 프록시 주소에 `{url}`이 있으면 그 자리에 원본 URL을 넣고, 없으면 `?url=`로 붙여 보냅니다.
  - 프록시는 `Authorization` · `x-api-key` · `x-goog-api-key` 헤더를 그대로 전달해야 합니다.
- 실패 시 친절한 에러 말풍선(401 키 오류 · 429 한도 초과 · 400/404 모델 미지원 또는 키 오류 · CORS/네트워크)이 뜨고, 모의 응답으로 대체해 속이지 않습니다.
- Gemini 무료 티어는 입력 내용이 모델 개선에 사용될 수 있으므로 **대사관 업무·개인정보·민감 자료는 입력하지 마세요**.
- 모델명·단가는 2026년 12월 기준 정리이며, 실제 계정에서 제공되지 않는 모델명이면 400/404 안내가 표시됩니다. 다른 모델을 선택해 보세요.
