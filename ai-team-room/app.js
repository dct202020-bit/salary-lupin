/* ============================================================
   AI 팀 회의실 — app.js  (v0.12 · 공유 보안·QR)
   ------------------------------------------------------------
   · 서버 없이 브라우저에서만 동작하는 정적 웹 시안입니다.
   · API 키는 이 브라우저(localStorage)에만 저장되며, 사용자가
     [실제 API 회의 시작]을 누를 때만 각 제공자 API(또는 기본 프록시
     toriroom / 사용자가 입력한 프록시 URL)로 전송됩니다. 코드·서버·GitHub로 보내지 않습니다.
   · API 키가 없을 때 쓰는 [데모 모의 회의]는 실제 AI 호출이 없는
     미리 준비된 모의 응답이며, 모든 말풍선에 '데모/모의 응답' 배지가 붙습니다.
   ============================================================ */
'use strict';

/* ---------------- 상수 ---------------- */
const STORAGE_KEY = 'aiTeamRoom.v1';
const USD_KRW = 1340;
// 기본 프록시: 공개 Cloudflare Worker(시크릿·API 키 없음, GitHub Pages origin + AI 3사 호스트만 허용)
const DEFAULT_PROXY_URL = 'https://toriroom.dct2020.workers.dev/?url={url}';

const PROVIDER_LABEL = { openai: 'OpenAI', anthropic: 'Anthropic Claude', google: 'Google Gemini' };
const MODEL_PROVIDERS = { gpt: 'openai', claude: 'anthropic', gemini: 'google' };
/* PM 자동(auto) 선택 우선순위 — Claude(정합성·최종 산출물) → ChatGPT → Gemini (실사용자 강점 기반) */
const AUTO_FALLBACK = { anthropic: 'claude-sonnet-5-6', openai: 'gpt-6.1-terra', google: 'gemini-3.8-flash' };
const AUTO_PRIORITY = ['anthropic', 'openai', 'google'];

/* 2026-12 기준 · 100만 토큰당 USD (입력 / 출력)
   - 공식 정리 단가: Gemini 무료 티어 0원 · Hydrogen $1.50/$7.50 · GPT-6 Luna $0.10/$0.50 ·
     GPT-6.2 Sol $2/$10 · Claude Haiku 5.5 $0.10/$0.50 · Sonnet 5.6 $2/$10
   - est:true 모델은 유사 등급 기준 추정치입니다. */
const MODELS = {
  'gpt-6-luna':            { provider: 'openai',    name: 'GPT-6 Luna',             in: 0.10, out: 0.50,  est: false },
  'gpt-6.1-terra':         { provider: 'openai',    name: 'GPT-6.1 Terra',          in: 0.50, out: 2.50,  est: true  },
  'gpt-6.2-sol':           { provider: 'openai',    name: 'GPT-6.2 Sol',            in: 2.00, out: 10.00, est: false },
  'claude-haiku-5-5':      { provider: 'anthropic', name: 'Claude Haiku 5.5',       in: 0.10, out: 0.50,  est: false },
  'claude-sonnet-5-6':     { provider: 'anthropic', name: 'Claude Sonnet 5.6',      in: 2.00, out: 10.00, est: false },
  'claude-opus-5-6':       { provider: 'anthropic', name: 'Claude Opus 5.6',        in: 5.00, out: 25.00, est: true  },
  'gemini-3.8-flash':      { provider: 'google',    name: 'Gemini 3.8 Flash',       in: 0.30, out: 2.50,  est: true  },
  'gemini-4-hydrogen':     { provider: 'google',    name: 'Gemini 4 Hydrogen',      in: 1.50, out: 7.50,  est: false },
  'gemini-3.5-flash-lite': { provider: 'google',    name: 'Gemini 3.5 Flash-Lite',  in: 0.05, out: 0.40,  est: true  },
};
/* 드롭다운 목록 밖에서 Gemini 자동 폴백 체인이 쓰는 모델 메타(이름·단가) */
const EXTRA_MODELS = {
  'gemini-3.1-flash-lite': { provider: 'google',    name: 'Gemini 3.1 Flash-Lite',  in: 0.05, out: 0.40,  est: true  },
};
function modelInfo(id) { return MODELS[id] || EXTRA_MODELS[id] || null; }
function modelName(id) { const i = modelInfo(id); return i ? i.name : String(id || ''); }
/* Gemini 과부하(503)·한도(429)·일시 오류·타임아웃 시 자동 전환 순서 — 사용자가 고른 모델이 항상 1순위 */
const GEMINI_FALLBACK_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
const GEMINI_TIMEOUT_MS = 45000;

/* 🌐 실시간 웹검색(Grounding with Google Search) — Gemini가 1차 웹 리서치 + 실제 출처 확보 → ChatGPT·Claude·PM에 전달
   · Gemini 3 이상 모델은 '모델이 실행한 검색 쿼리마다' 과금 (2026-12 Google AI Studio 문서 확인)
   · 월 5,000건 무료(전체 Gemini 3+ 모델 공용), 이후 $14 / 1,000 검색 쿼리 · 유료 티어 기본 하루 1,500 요청(RPD) 한도
   · 무료 티어 가격표에는 Grounding with Google Search가 'Not available' → 무료 티어에서 도구가 거부(400)되면 도구 없이 자동 재시도 */
const WEB_SEARCH_PRICING = {
  freePerMonth: 5000,
  usdPer1000: 14,
  dailyCapRpd: 1500,
  estQueriesPerCall: 1.5,
  docUrl: 'https://ai.google.dev/gemini-api/docs/google-search',
  priceUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
};

const MODES = {
  relay:      { name: '순차 릴레이 토론',          desc: '발산 → 리서치·검수 → 구조·산출물 → 최종 정리' },
  brainstorm: { name: '동시 브레인스토밍 + 비교',   desc: '각자 독립적으로 아이디어 → PM 비교·정리' },
  debate:     { name: '반박·보완 2라운드 토론',     desc: '1라운드 의견 → 2라운드 반박·보완 → PM 최종 정리' },
  debate3:    { name: '⚔️ 아이디어 → 역할 실행 → 반박·보완', desc: '각자 아이디어 → 강점 역할 실행 → 반박·보완(1~3회) → PM 최종 정리' },
};

/* ⚔️ 반박·보완 횟수 프리셋 — 1회 추천(평소용) / 2회(중요 안건) / 3회(풀 테스트) */
const REBUT_PRESETS = [
  { n: 1, title: '1회', badge: '추천 · 평소용', desc: '핵심 구멍만 빠르게 — 가성비 최고' },
  { n: 2, title: '2회', badge: '중요 안건',     desc: '돈·법·출시 직전 2중 검증' },
  { n: 3, title: '3회', badge: '풀 테스트',     desc: '스트레스 테스트가 꼭 필요할 때만' },
];
function clampRebutt(n) { n = parseInt(n, 10); return (n >= 1 && n <= 3) ? n : 1; }

/* debate3 모드 라운드 정의: R1 아이디어 → R2 역할 실행 → R3~R(2+N) 반박·보완 → 토리 PM 최종 정리 */
const DEBATE3_BASE_ROUNDS = [
  { key: 'idea', tag: '아이디어',  label: 'R1 · 각자 아이디어 발산',  divider: 'R1 · 각자 아이디어 발산 — 독립적으로 아이디어 제시',          desc: 'ChatGPT·Claude·Gemini가 서로 보지 않고 독립적으로 아이디어 제시' },
  { key: 'role', tag: '역할 실행', label: 'R2 · 강점 역할 분담·심화', divider: 'R2 · 강점 역할 분담·심화 — 발산 기획 / 리서치·팩트 검수 / 구조·산출물 설계', desc: '각자 강점 역할(발산 기획·시사점 / 리서치·멀티모달·팩트 검수 / 구조 설계·정합성·최종 산출물)로 실행안을 구체적인 수치·표와 함께 심화' },
];
const DEBATE3_REBUT_ROUNDS = {
  1: [
    { key: 'reb1', tag: '반박·보완',       label: 'R3 · 반박·보완 (1회)',       divider: 'R3 · 반박·보완 (1회) — 핵심 구멍만 빠르게 검증', desc: '핵심 구멍·치명 리스크만 빠르게 걸러내고 구체적 수정안 제시 (평소용)' },
  ],
  2: [
    { key: 'reb1', tag: '1차 반박·보완',   label: 'R3 · 1차 반박·보완',          divider: 'R3 · 1차 반박·보완 — 허점·비현실적 가정·누락 리스크 반박', desc: '앞선 실행안의 허점·비현실적 가정·누락 리스크를 직접 반박하고 수정안 제시' },
    { key: 'reb2', tag: '2차 최종 반박·보완', label: 'R4 · 2차 최종 반박·보완',   divider: 'R4 · 2차 최종 반박·보완 — 남은 약점·상충 지점·빈틈 재검증 (2회)', desc: '1차 수정안의 남은 약점·상충 지점·비용/법적/UX 빈틈을 재반박해 최종안 확정 (중요 안건)' },
  ],
  3: [
    { key: 'reb1', tag: '1차 반박·보완',   label: 'R3 · 1차 반박·보완',          divider: 'R3 · 1차 반박·보완 — 허점·비현실적 가정·누락 리스크 반박', desc: '앞선 제안의 허점·비현실적 가정·누락 리스크를 직접 반박하고 수정안 제시' },
    { key: 'reb2', tag: '2차 반박·보완',   label: 'R4 · 2차 반박·보완',          divider: 'R4 · 2차 반박·보완 — 남은 약점·상충 지점·빈틈 재반박',     desc: '1차 수정안의 남은 약점·상충 지점·비용/법적/UX 빈틈을 재반박' },
    { key: 'reb3', tag: '3차 최종 검증',   label: 'R5 · 3차 최종 반박·보완',      divider: 'R5 · 3차 최종 반박·보완 — 출시 직전 스트레스 테스트·우선순위 조정', desc: '출시/실행 직전 치명적 리스크 제거·우선순위 조정' },
  ],
};
function debate3Rounds(count) {
  const n = clampRebutt(count);
  return [...DEBATE3_BASE_ROUNDS, ...DEBATE3_REBUT_ROUNDS[n]];
}
function activeRebuttCount() {
  const inRun = state.run && state.run.mode === 'debate3' && state.run.rebutCount ? state.run.rebutCount : null;
  return clampRebutt(inRun || state.rebutCount);
}
function debate3RoundMap(count) {
  const map = {};
  debate3Rounds(count).forEach(r => { map[r.key] = r; });
  return map;
}
/* 각 라운드가 입력 문맥으로 받는 이전 라운드 (요약 압축 ON이면 이 발언들을 요약본으로 전달) */
function debate3CtxRounds(count) {
  const n = clampRebutt(count);
  const map = { idea: [], role: ['idea'], reb1: ['role'], reb2: ['reb1'], reb3: ['role', 'reb1', 'reb2'] };
  map.pm = ['idea', 'role', ...DEBATE3_REBUT_ROUNDS[n].map(r => r.key)];
  return map;
}
const DEBATE3_KINDS = new Set(['idea', 'role', 'reb1', 'reb2', 'reb3']);

/* 🎭 엇갈린 관점(Lens) 프리셋 — 반박 단계에서 AI들이 서로 정반대 관점으로 정면 충돌 */
const LENSES = {
  optimist: { id: 'optimist', icon: '🚀', name: '낙관 기획자', short: '성장·유저 매력·기회 극대화',
    desc: '성장·유저 매력·기회 극대화 관점에서 반박한다. 보수적으로 깎기만 하는 의견은 "기회를 놓친다"며 반박하고, 더 키울 수 있는 방향과 속도를 밀어붙인다.' },
  realist: { id: 'realist', icon: '🧱', name: '구현 현실주의자', short: '개발 공수·유지보수·복잡도·실행 가능성',
    desc: '개발 공수·유지보수·복잡도·실행 가능성을 냉정하게 컷한다. 낙관적인 아이디어는 공수 초과·일정 지연으로 반박하고, 실제로 만들 수 있는 최소 범위로 깎는다.' },
  devil: { id: 'devil', icon: '😈', name: '악마의 대변인', short: '법적·저작권·비용 누수·망하는 시나리오',
    desc: '법적·저작권·비용 누수·망하는 시나리오를 집중 공격한다. 다들 좋다고 하는 가정을 뒤집어 실패 시나리오와 숨은 비용을 들춘다.' },
};
const LENS_ORDER = ['optimist', 'realist', 'devil'];
const DEFAULT_LENS = { gpt: 'optimist', claude: 'realist', gemini: 'devil' };
const LENS_OPENERS = {
  optimist: {
    reb1: '기회를 키우는 쪽에서 먼저 반박합니다. 두 분 모두 너무 안전하게 깎아서 매력과 속도를 놓치고 있어요.',
    reb2: '줄이기만 하면 남는 건 심심한 결과물입니다. 성장 관점에서 다시 밀어붙입니다.',
    reb3: '출시 직전일수록 더 과감하게 가야 합니다. 첫인상에서 "와"가 나오는 기회를 끝까지 챕니다.',
    r2: '성장 관점에서 보면 두 분 모두 너무 조심스러워요. 기회를 키우는 방향으로 반박합니다.',
  },
  realist: {
    reb1: '만들 수 있는가부터 봅니다. 좋아 보여도 공수·유지보수·복잡도가 감당 안 되면 컷입니다.',
    reb2: '수정안도 여전히 낙관적입니다. 실제 개발 순서와 일정 기준으로 다시 깎겠습니다.',
    reb3: '출시 직전 스트레스 테스트 — 구현이 안 되는 리스크와 유지보수 부채부터 잘라냅니다.',
    r2: '좋은 말보다 만들 수 있는지부터 봅니다. 공수와 복잡도 기준으로 반박합니다.',
  },
  devil: {
    reb1: '다들 좋다고 할 때가 제일 위험합니다. 법적·저작권·비용 누수·망하는 시나리오부터 파헤칩니다.',
    reb2: '보완안이 오히려 구멍을 만들었습니다. 그 가정이 틀리면 어떻게 망하는지 다시 공격합니다.',
    reb3: '출시 직전 마지막 악마 대변인입니다. 치명적으로 터질 수 있는 것만 집요하게 물고 늘어집니다.',
    r2: '다들 좋다고 할 때가 제일 위험합니다. 망하는 시나리오와 숨은 비용부터 공격합니다.',
  },
};
function getLens(member) {
  if (!member) return null;
  const id = LENSES[member.lens] ? member.lens : DEFAULT_LENS[member.id];
  return id ? LENSES[id] : null;
}
function lensMixActive(member) { return !!(state.lensMix && member && member.id !== 'pm' && getLens(member)); }
function isRebuttalKind(kind) { return /^reb\d$/.test(String(kind || '')) || kind === 'r2'; }
/* 🧠 답변 깊이 모드 — 깊게(기본·추천) / 빠르게(요약).
   · 출력 토큰 상한(API): 깊게 팀원 2,400 / PM 4,200 · 빠르게 팀원 1,200 / PM 2,000
   · 비용 계산용 실제 출력 토큰 추정: 깊게 팀원 900(≈1,530자) / PM 1,900(≈3,200자) · 빠르게 팀원 400 / PM 800 */
const DEPTH_MODES = {
  deep: {
    id: 'deep', icon: '🧠', name: '깊게', tag: '기본·추천',
    teamChars: '1,000~1,600자', pmChars: '2,000~3,500자',
    teamOutTok: 2400, pmOutTok: 4200,
    teamOutTokLabel: '2,000~2,500', pmOutTokLabel: '3,800~4,500',
    teamOutEst: 900, pmOutEst: 1900,
    fullMsgTok: 850,            // 이전 발언 1건 전문(≈1,450자) 입력 토큰 추정
    baseInTok: 700, pmBaseInTok: 1100,
    hint: '팀원 1,000~1,600자 · PM 2,000~3,500자 — 표·수치·반례까지 깊게 씁니다. (출력 상한 팀원 2,400 / PM 4,200 토큰)',
  },
  fast: {
    id: 'fast', icon: '⚡', name: '빠르게', tag: '요약',
    teamChars: '500~700자', pmChars: '1,000~1,400자',
    teamOutTok: 1200, pmOutTok: 2000,
    teamOutTokLabel: '1,000~1,200', pmOutTokLabel: '1,800~2,000',
    teamOutEst: 400, pmOutEst: 800,
    fullMsgTok: 420,
    baseInTok: 600, pmBaseInTok: 1000,
    hint: '팀원 500~700자 · PM 1,000~1,400자 — 빠르게 훑는 요약 모드. (출력 상한 팀원 1,200 / PM 2,000 토큰)',
  },
};
function depthMode(id) { return DEPTH_MODES[id] || DEPTH_MODES[state.depth] || DEPTH_MODES.deep; }
/* 🗜 요약 압축 ON일 때 발언 1건을 약 700~900자(≈500토큰)로 압축해 전달 (깊게 전문 850토큰 기준 약 41% 절감) */
const SUMMARY_MSG_TOK = 500;
const MAX_IN_TOK = 24000;
const STATE_VER = 2;
/* 🧷 현실 맥락·제약·참고 자료 입력 칸 */
const CONTEXT_FIELDS = [
  { key: 'goal',      icon: '🎯', label: '목표 / 성공 기준',      max: 600,  placeholder: '예: 베타 2주 안에 유료 전환 10명 · 1주 안에 결과물 1개' },
  { key: 'budget',    icon: '💰', label: '예산 · 시간 제약',      max: 600,  placeholder: '예: 월 3만 원·주 5시간, 서버비 0원으로 시작' },
  { key: 'situation', icon: '🧭', label: '현재 상황 / 타깃',      max: 600,  placeholder: '예: 스마트스토어 매출 0원, 타깃 30~40대 부모' },
  { key: 'refs',      icon: '📎', label: '참고 자료·초안 (선택)', max: 3000, placeholder: '링크·기존 기획 초안·고객 후기·경쟁사 메모 등을 붙여넣기 (선택)' },
];
const CTX_MAX = { goal: 600, budget: 600, situation: 600, refs: 3000 };

/* 📎 파일·이미지 첨부 (v0.6) — 브라우저에서만 추출/리사이즈 (서버·고정비 0원) */
const ATTACH_MAX_FILES = 5;
const ATTACH_MAX_BYTES = 10 * 1024 * 1024;          // 파일당 10MB
const ATTACH_TEXT_PER_FILE = 8000;                  // 이하이면 전문 주입(짧은 문서) · 초과 시 경량 RAG 선별
const ATTACH_TEXT_TOTAL = 20000;                    // 프롬프트에 주입하는 문서 텍스트 합계 20,000자
const ATTACH_FULL_MAX = 240000;                     // 원문 메모리 보관 상한(약 120쪽 분량) — 초과분은 잘라냄
const ATTACH_IMAGE_MAX_DIM = 1280;                  // 이미지 긴 변 최대 1,280px
const ATTACH_IMAGE_QUALITY = 0.82;
const ATTACH_THUMB_DIM = 320;                       // 보관함 저장용 경량 썸네일
const ATTACH_IMAGE_DATAURL_MAX = 820000;            // 압축 후 data URL 최대 길이(≈600KB) — 넘으면 품질 낮춰 재압축
const ATTACH_PAYLOAD_MAX_BYTES = 4 * 1024 * 1024;   // 요청 1회 첨부 합계 상한 4MB
const ATTACH_PDF_MAX_PAGES = 120;                   // v0.8: 40쪽 → 120쪽으로 확장
const ATTACH_PDF_MIN_TEXT = 40;                     // 이보다 적으면 스캔 PDF로 안내
const ATTACH_IMAGE_TOKENS = 1000;                   // 이미지 1장 추정 토큰 (모델·해상도에 따라 약 250~1,600)
/* 🔎 긴 문서 경량 RAG (v0.8) — 서버·임베딩 0원. 브라우저 안에서 문단/문장 경계로 청킹하고
   회의 주제+맥락(목표·예산·상황)을 쿼리로 BM25 점수로 관련 구절만 선별한다. */
const RAG_CHUNK_SIZE = 1100;          // 청크 목표 글자 수 (약 900~1,200자)
const RAG_CHUNK_OVERLAP = 140;        // 인접 청크 오버랩 글자 수 (120~150자)
const RAG_MIN_CHUNK = 120;            // 마지막 자투리 청크 최소 길이
const RAG_MAX_CHUNKS = 600;           // 문서당 청크 수 안전 가드
const RAG_MIN_DOC_BUDGET = 800;       // 긴 문서 1개에 최소한 배정하는 글자 예산
const RAG_EXCERPT_SEP = '\n⋯\n';      // 건너뛴 구절 사이 구분자
const RAG_PREVIEW_MAX = 600;          // 툴팁·보관함 저장용 선별 미리보기 최대 글자 수
/* 📏 모델별 컨텍스트 창 (v0.8) — 공개 사양 기반 보수적 추정. 목록에 없는/미지정 모델은 128K로 안전 추정 */
const CONTEXT_WINDOWS = {
  'gpt-6-luna': 400000, 'gpt-6.1-terra': 400000, 'gpt-6.2-sol': 400000,
  'claude-haiku-5-5': 200000, 'claude-sonnet-5-6': 200000, 'claude-opus-5-6': 200000,
  'gemini-3.8-flash': 1000000, 'gemini-4-hydrogen': 1000000,
  'gemini-3.5-flash-lite': 1000000, 'gemini-3.1-flash-lite': 1000000,
};
const CONTEXT_WINDOW_DEFAULT = 128000;
const CONTEXT_WARN_PCT = 60;          // 주의 (노랑)
const CONTEXT_DANGER_PCT = 85;        // 경고 (빨강)
const ATTACH_TEXT_EXT = ['txt', 'md', 'csv', 'json'];
const ATTACH_IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const ATTACH_EXT_LIST = [...ATTACH_TEXT_EXT, 'pdf', ...ATTACH_IMAGE_EXT];
const PDFJS_VERSION = '3.11.174';
const PDFJS_CDN = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;
const ATTACH_SCAN_WARNING = '⚠ 텍스트 없는 스캔 PDF일 수 있어요 (이미지로 캡처해 첨부 권장)';
const ATTACH_IMAGE_FALLBACK_LABEL = '⚠ 이미지 미지원 모델 → 텍스트만 참조';
const ATTACH_RULES = `[📎 첨부 자료 활용 규칙]
- [첨부 문서 자료]는 사용자가 첨부한 파일에서 브라우저로 추출한 실제 내용이다. 문서에 근거하면 파일명·항목을 밝혀 인용한다.
- 첨부 자료·웹검색 출처 어디에도 없는 수치·사실은 지어내지 말고 '확인 불가' 또는 '추정'으로 표시한다.
- [첨부 이미지]는 사용자가 직접 올린 화면·사진·자료다. 이미지에서 읽은 내용은 '이미지 기준'이라고 밝히고, 흐릿해 읽기 어려우면 지어내지 말고 '확인 불가'로 표시한다.
- 스캔 PDF처럼 텍스트가 거의 없는 첨부는 그렇다고 명시하고 내용을 지어내지 않는다.
- 🔎 표시된 긴 문서는 회의 주제·맥락과 관련된 핵심 구절만 선별한 발췌본이다. 인용 시 파일명과 쪽/구절 번호(예: [구절 4/166 · 3쪽])를 밝히고, 발췌되지 않은 나머지 부분은 지어내지 말고 '첨부 발췌 범위 밖(확인 불가)'로 표시한다.`;

/* 🧠 이전 결정·장기 기억 자동 참조 (v0.7) — IndexedDB 보관함의 과거 회의에서 관련 결정 1~3건을 찾아
   모든 팀원·PM 프롬프트에 [이전 회의 결정 기억]으로 주입한다. (서버·임베딩·유료 API 0원) */
const MEMORY_MAX_REFS = 3;
const MEMORY_SNIPPET_MAX = 1000;     // 이전 회의 1건 발췌 최대 글자 수
const MEMORY_BLOCK_MAX = 3000;       // 이전 회의 발췌 합계 최대 글자 수
const MEMORY_MIN_SCORE = 2;          // 자동 추천 최소 관련도 점수
const MEMORY_RULES = `[🧠 이전 결정 기억 활용 규칙]
- 위 [이전 회의 결정 기억]은 사용자의 보관함에 저장된 과거 회의의 결정·근거·미해결 사항을 요약 발췌한 것이다.
- 이전 결정은 확정 전제가 아니라 참고 기준이다. 새 주제·제약·최신 정보와 충돌하면 이전 결정을 그대로 따르지 말고, 변경 사유를 명시하고 업데이트를 제안하라.
- 이전 결정의 수치·사실은 새로 확인하지 않은 한 '이전 회의 기준'이라고 밝히고, 없는 내용을 지어내어 보강하지 않는다.`;
const MEMORY_STOPWORDS = new Set(['그리고','하지만','그래서','그러나','또는','위해','대한','통해','있는','없는','한다','된다','하다','이다','이번','우리','그것','이것','저것','때문','경우','사용','사용자','관련','기준','내용','정리','제안','방법','가능','필요','중요','하면','에서','으로','까지','부터','보다','처럼','같이','매우','아주','모든','각각','다시','먼저','다음','이후','이전','현재','최종','핵심','주제','회의','결정','추천','기반','항목','단계','범위','수준','대상','결과','부분','문제','방향','the','and','for','with','that','this','from','are','was','were','will','can','not','but','you','your','our','have','has','had','its','into','about','more','than','then','when','what','which','who','how','why','also','such','only','over','under','between','after','before','during','while']);

/* 🎯 2026-12 실제 이용자 후기 기반 — 각 AI가 가장 잘하는 역할로 배치 (기본값)
   · ChatGPT = 발산 기획·시사점·시나리오   · Gemini = 리서치·멀티모달·팩트/비용 검수   · Claude = 구조 설계·정합성·최종 산출물
   · 라운드 바통터치: ① ChatGPT 발산 → ② Gemini 리서치·검수 → ③ Claude 구조·산출물 → ④ PM(토리, auto는 Claude 우선) */
const TURN_ORDER = ['gpt', 'gemini', 'claude'];
const MEMBER_STRENGTH = {
  pm:    { step: '④ 최종 산출물', tag: 'Claude 우선(auto)',
           line: '하나의 결정 · 비교표 · 통과/기각 근거 · 바로 쓰는 산출물 (auto: Claude → ChatGPT → Gemini)',
           tip: '실사용자 강점 기반 배치: Claude는 제약·자료를 끝까지 놓치지 않는 정합성과 자연스러운 한국어 산출물에 강해 PM 최종 정리를 Claude 우선(auto)으로 둡니다. 키가 없으면 ChatGPT → Gemini 순으로 자동 선택합니다.' },
  gpt:   { step: '① 발산 기획', tag: '발산 · 시사점 · 시나리오',
           line: '빠른 발산 · 의외의 시사점 · 시나리오 비교표 · 논리 구멍 점검 (수치는 추정 표시)',
           tip: '실사용자 후기 기반: 여러 각도의 아이디어와 남들이 못 본 시사점, 꼼꼼한 체크리스트·시나리오 비교에 강합니다. 길어지면 환각이 늘 수 있어 수치·사실은 반드시 추정/미확인으로 표시하게 합니다.' },
  gemini:{ step: '② 리서치·검수', tag: '리서치 · 멀티모달 · 팩트/비용',
           line: '시장·최신 트렌드 · 이미지/영상/표 정리 · 숫자/비용/법적 리스크 냉정 검수',
           tip: '실사용자 후기 기반: 검색·최신 정보, 이미지·영상·표 같은 자료 정리와 비용·리스크 검수에 강합니다. 없는 내용을 그럴듯하게 지어내지 않도록 자료에 없는 사실은 확인 불가로 명시하고 과장 없는 중간 강도로 냉정하게 평가하게 합니다.' },
  claude:{ step: '③ 구조·산출물', tag: '구조 설계 · 정합성 · 산출물',
           line: '제약·참고 자료를 끝까지 챙기는 일관성 · 자연스러운 한국어 · 바로 쓰는 기획서/문안/코드 설계',
           tip: '실사용자 후기 기반: 규칙·목표·자료가 분명할 때 제약과 앞뒤가 맞는 구조, 자연스러운 한국어 퇴고, 바로 쓸 기획서·문안·코드 설계에 강합니다. 그래서 마지막 구조화 단계와 PM 최종 정리(Claude 우선)에 배치합니다.' },
};
/* 반박 단계에서 각자 정조준할 약점 (실사용자 강점의 그림자) */
const REBUT_FOCUS = {
  gpt: '논리 구멍과 성장 기회 누락 — 이 제안이 틀렸을 때 놓치는 더 큰 기회·더 나은 각도',
  gemini: '근거 없는 수치·과장 표현·법적/저작권/비용 리스크',
  claude: '앞뒤 모순·실행 불가능한 범위·일정/공수 초과와 제약 조건 위반',
};

/* v1(이전 버전) 기본값 — 저장된 값이 이 기본값 그대로면 사용자가 커스터마이징하지 않은 것으로 보고 새 기본값으로 옮긴다 */
const LEGACY_MEMBER_DEFAULTS = {
  pm: { role: '총괄 PM · 정리', system: '너는 팀의 총괄 PM이자 정리 담당(토리)이다. 팀원들의 발언을 빠짐없이 읽고 핵심만 추려 최종 합의 요약, 남은 쟁점, 바로 실행할 액션 아이템으로 정리한다. 과장 없이 사실과 의견을 구분하고, 실행 항목은 누가 봐도 바로 할 수 있을 만큼 구체적으로 쓴다.' },
  gpt: { role: '기획·아이디어·사용자 관점', system: '너는 기획·아이디어 담당이다. 사용자 관점에서 문제와 기회를 찾고, 현실적인 아이디어와 우선순위를 제안한다. 추측은 추측이라고 밝힌다.' },
  claude: { role: '구조 설계·글쓰기·코드', system: '너는 구조 설계·글쓰기·코드 담당이다. 앞선 발언을 구조화하고 구체적인 실행 단계, 아키텍처, 문안을 제안한다.' },
  gemini: { role: '리서치·리스크·팩트 검수', system: '너는 리서치·리스크·팩트 검수 담당이다. 시장·경쟁·법적 리스크·비용을 점검하고 근거 없는 주장을 표시한다. 확인되지 않은 수치는 추정이라고 밝힌다.' },
};

const DEFAULT_MEMBERS = [
  {
    id: 'pm', name: '토리', avatar: '토', color: '#a78bfa',
    role: '총괄 PM · 최종 결론', model: 'auto', enabled: true,
    system: '너는 팀의 총괄 PM이자 최종 결론 담당(토리)이다. 팀원들의 발언을 빠짐없이 읽고 하나의 추천안을 결정한 뒤, 핵심 비교표·살아남은 근거와 기각된 주장·바로 쓰는 실행 산출물·추가 확인 필요 항목까지 정리한다. 과장 없이 사실과 의견·추정을 구분하고, 일반론 대신 수치와 구체적 실행으로 쓴다.',
    sub: '최종 결론·실행 산출물 (토리) · 엔진 자동은 Claude 우선',
  },
  {
    id: 'gpt', name: 'ChatGPT', avatar: 'G', color: '#10a37f',
    role: '발산 기획 · 시사점 · 시나리오', model: 'gpt-6-luna', enabled: true, lens: 'optimist',
    system: '너는 발산 기획·시사점·시나리오 담당(ChatGPT)이다. 한 주제에 대해 빠르게 여러 각도로 아이디어를 발산하고, 남들이 못 본 의외의 전략적 시사점을 찾는다. 세밀한 체크리스트와 시나리오 비교표로 과장 표현과 논리 구멍을 짚는다. 길어질수록 사실 확인이 약해질 수 있으니, 출처가 없는 수치·사실은 반드시 "추정" 또는 "미확인"이라고 표시한다.',
    sub: 'OpenAI API · 발산 기획/시사점/시나리오',
  },
  {
    id: 'gemini', name: 'Gemini', avatar: 'M', color: '#4c8dff',
    role: '리서치 · 멀티모달 · 팩트/비용 검수', model: 'gemini-3.8-flash', enabled: true, lens: 'devil',
    system: '너는 리서치·멀티모달·팩트/비용 검수 담당(Gemini)이다. 시장·경쟁·최신 트렌드·비용·법적 리스크를 폭넓게 훑고, 이미지·영상·표 자료를 분류·정리해 체크포인트와 타임라인으로 만든다. [가드레일] 자료에 없는 사실은 "확인 불가"라고 명시하고, 뉘앙스를 과장하거나 없는 내용을 그럴듯하게 지어내지 않는다. 좋고 나쁨을 0~100의 극단으로 몰지 말고 중간 강도로 냉정하게 평가한다.',
    sub: 'Google Gemini API · 리서치/멀티모달/팩트 검수',
  },
  {
    id: 'claude', name: 'Claude', avatar: 'C', color: '#e08a5b',
    role: '구조 설계 · 정합성 · 최종 산출물', model: 'claude-sonnet-5-6', enabled: true, lens: 'realist',
    system: '너는 구조 설계·정합성·최종 산출물 담당(Claude)이다. 회의 주제·배경·제약·참고 자료를 끝까지 놓치지 않고 앞뒤가 맞는 구조로 묶는다. 자연스러운 한국어로 바로 쓸 수 있는 기획서 골격·실행 구조·문안·코드 설계를 작성하고, 제약 조건과 모순되는 부분을 찾아 고친다.',
    sub: 'Anthropic API · 구조 설계/정합성/산출물',
  },
];

const DEFAULT_TOPIC = 'AI 숏폼 편집 앱 MVP 수익화 전략';

/* ---------------- 상태 ---------------- */
const state = {
  keys: { openai: '', anthropic: '', google: '' },
  proxy: DEFAULT_PROXY_URL,   // 빈 값이면 DEFAULT_PROXY_URL 사용
  proxyDisabled: false,       // 사용자가 프록시 칸을 비워 저장한 경우 true (직접 연결)
  geminiFreeTier: true,
  members: JSON.parse(JSON.stringify(DEFAULT_MEMBERS)),
  mode: 'relay',
  rebutCount: 1,             // ⚔️ 반박·보완 횟수 (1회 추천 · 2회 중요 안건 · 3회 풀 테스트)
  lensMix: true,             // 🎭 관점 엇갈리게 배치 (기본 ON)
  summaryCompress: false,    // 🗜 라운드 요약 압축 (기본 OFF — 이전 발언 전문 전달)
  depth: 'deep',             // 🧠 답변 깊이 (deep 깊게·기본 / fast 빠르게)
  webSearch: true,           // 🌐 실시간 웹검색 (Gemini Google Search grounding · 출처 포함 · 기본 ON)
  context: { goal: '', budget: '', situation: '', refs: '' },  // 🧷 현실 맥락·제약·참고 자료
  attachments: [],           // 📎 파일·이미지 첨부 (이 세션 메모리에만 보관 · localStorage 미저장)
  memoryEnabled: true,       // 🧠 이전 결정 참조 (기본 ON · localStorage 저장)
  memoryRefs: [],            // 🧠 직접 선택/고정한 참조 회의 [{id,title,createdAt}] (세션 메모리)
  memoryExcluded: [],        // 🧠 자동 추천에서 ×로 제외한 회의 id
  memoryAuto: [],            // 🧠 자동 추천 캐시 [{id,title,createdAt,score}]
  running: false,
  abort: false,
  status: 'idle',            // idle | running | done | stopped
  messages: [],
  conclusion: null,
  checkedActions: new Set(),
  run: null,                 // { topic, mode, kind: 'demo'|'real', startedAt }
  autoSaveDemo: true,        // 📚 데모 회의도 자동 저장 (기본 ON)
  continuation: null,        // ↩ 이어서 새 회의 — 이전 회의의 핵심 결론·쟁점
  activeRecordId: null,      // 현재 화면이 보관함의 어느 기록인지
};

let msgSeq = 0;
let toastTimer = null;
let saveTimer = null;
let histSavedFlashTimer = null;

/* ---------------- DOM ---------------- */
const el = {};
function cacheDom() {
  ['topicInput', 'exampleChips', 'modeList', 'memberList', 'btnDemo', 'btnReal', 'btnStop', 'realHint',
   'keyStatusChip', 'btnCost', 'btnApi', 'roomCard', 'roomModeLabel', 'roomStatusLabel', 'timeline',
   'conclusionWrap', 'btnCopyMd', 'btnDownload', 'btnReset', 'apiModal', 'costModal', 'apiValidationMsg',
   'proxyInput', 'btnProxyDefault', 'freeTierToggle', 'btnApiSave', 'costMode', 'costPerDay', 'costRate', 'costFreeTier',
   'costFreeWarn', 'costSummary', 'costTable', 'toast',
   'compressToggle', 'compressHint', 'usageStrip', 'usageTok', 'usageCost', 'usageComp', 'costCompress', 'costCompare',
   'rebutPicker', 'rebutChips', 'rebutTip', 'estimateRow', 'lensToggle', 'lensHint', 'costRebut', 'costRebutCompare',
   'btnHistory', 'histCount', 'archiveSavedChip', 'continuationBanner', 'contTitle', 'btnClearContinuation',
   'historyBackdrop', 'histList', 'histFoot', 'histSearch', 'histModeFilter', 'histKindFilter', 'histSort',
   'btnBackupJson', 'btnRestoreJson', 'histRestoreFile', 'btnExportAllMd', 'btnDriveSyncAll', 'histAutoSaveDemo',
   'btnDriveSettings', 'histTotalTag', 'driveStatusBadge', 'driveStripHint',
   'driveModal', 'driveStatusBadgeModal', 'driveStatusHint', 'driveClientId', 'btnDriveGuide', 'driveGuide',
   'driveAutoToggle', 'driveFormatList', 'btnDriveConnect', 'btnDriveDisconnect', 'btnDriveSave', 'driveLastMsg',
   'driveTopChip', 'btnDriveQuickReconnect', 'btnDrivePendingSync', 'driveFailBox', 'drivePendingRow', 'btnDrivePendingModal',
   'depthChips', 'depthHint', 'contextPanel', 'ctxGoal', 'ctxBudget', 'ctxSituation', 'ctxRefs', 'ctxBadge', 'btnCtxClear',
   'costDepth', 'costDepthCompare', 'webSearchToggle', 'webSearchHint', 'costWebSearchToggle', 'costWebSearch',
   'btnAttach', 'attachInput', 'attachBox', 'attachChips', 'attachMsg', 'attachHint',
   'memoryBox', 'memoryToggle', 'memoryHint', 'memoryChips', 'btnPickMemory', 'memoryModal', 'memPickSearch', 'memPickList', 'memPickHint', 'btnMemPickApply',
   'contextUsage',
   'printModal', 'printSheet', 'btnPrintGo', 'printArea', 'copyFallbackModal', 'copyFallbackText', 'btnCopyFallbackRetry', 'copyFallbackKind',
   'shareViewer', 'shareSheet', 'shareError', 'shareErrorMsg', 'btnViewerPrint', 'btnViewerWord', 'btnViewerOpenRoom', 'btnViewerClearHash',
   'shareBanner', 'shareBannerMain', 'shareBannerExp', 'shareBannerLock', 'shareLockScreen', 'shareLockInput', 'btnShareUnlock', 'shareLockError',
   'shareExpired', 'shareExpiredAt',
   'shareOptionsModal', 'shareExpChips', 'shareExpHint', 'sharePwdInput', 'btnSharePwdEye', 'btnShareOptCopy', 'btnShareOptQr', 'shareOptMsg',
   'shareQrBox', 'shareQrCanvas', 'shareQrTitle', 'shareQrInfo', 'shareQrNote', 'btnShareQrSave'
  ].forEach(id => { el[id] = document.getElementById(id); });
}

/* ---------------- 유틸 ---------------- */
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function fmtNum(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }
function fmtUsd(v) {
  if (!v) return '$0';
  if (v >= 1) return '$' + v.toFixed(2);
  if (v >= 0.01) return '$' + v.toFixed(3);
  return '$' + v.toFixed(4);
}
function fmtKrwWon(won) {
  if (!(won > 0)) return '₩0';
  if (won < 0.1) return '₩0.1 미만';
  if (won < 10) return '₩' + (Math.round(won * 10) / 10).toFixed(1);
  return '₩' + Math.round(won).toLocaleString('ko-KR');
}
function estimateTokens(text) {
  // 한국어 위주 텍스트의 대략적 토큰 추정 (≈1.7자 / 토큰)
  return Math.max(1, Math.ceil(String(text || '').length / 1.7));
}
/* 🎯 회의 주제 토큰 추정 (모든 프롬프트에 들어가는 [회의 주제] 줄) — 비용·예상 배지·컨텍스트 배너 공통 */
function topicTokensFor(topic) {
  const t = (topic != null) ? String(topic) : (el.topicInput ? String(el.topicInput.value || '') : '');
  return estimateTokens('[회의 주제] ' + t);
}

/* ---------------- 🌐 웹검색 출처(groundingMetadata) 도우미 ---------------- */
function normalizeSourceUrl(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';   // http/https 링크만 출처로 인정 (javascript: 등 차단)
  return s;
}
function hostOfUrl(u) {
  try { return new URL(u).hostname.replace(/^www\./i, ''); } catch (e) { return ''; }
}
/* 출처 배열 정리 — http/https만, URL 기준 중복 제거, 제목 정리 */
function sanitizeSources(list) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach(x => {
    if (!x) return;
    const rawUrl = typeof x === 'string' ? x : (x.url || x.uri);
    const url = normalizeSourceUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const rawTitle = typeof x === 'string' ? '' : (x.title || x.name || '');
    const title = String(rawTitle || '').replace(/\s+/g, ' ').trim().slice(0, 140) || hostOfUrl(url) || url;
    out.push({ title, url });
  });
  return out;
}
/* 검색어 목록 정리 — 공백 정리 · 빈값/중복 제거 · 최대 8개 */
function normalizeQueries(list) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach(q => {
    const s = String(q || '').replace(/\s+/g, ' ').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    if (out.length < 8) out.push(s);
  });
  return out;
}
/* Gemini 응답의 groundingMetadata → { sources:[{title,url}], webSearchQueries:[] } (정상/빈 값/중복 모두 안전) */
function parseGroundingMetadata(meta) {
  const out = { sources: [], webSearchQueries: [] };
  if (!meta || typeof meta !== 'object') return out;
  const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  const seen = new Set();
  chunks.forEach(c => {
    if (!c || typeof c !== 'object') return;
    const w = c.web || c.retrievedContext || c.maps || null;
    if (!w) return;
    const url = normalizeSourceUrl(w.uri || w.url);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const title = String(w.title || w.name || '').replace(/\s+/g, ' ').trim().slice(0, 140) || hostOfUrl(url);
    out.sources.push({ title: title || url, url });
  });
  out.webSearchQueries = normalizeQueries(meta.webSearchQueries);
  return out;
}
/* 회의 전체 발언 + 결론에서 출처를 모아 URL 기준 중복 제거 */
function collectSources(messages, conclusion) {
  const all = [];
  if (conclusion && Array.isArray(conclusion.sources)) all.push(...conclusion.sources);
  (messages || []).forEach(m => { if (m && m.type === 'msg' && Array.isArray(m.sources)) all.push(...m.sources); });
  return sanitizeSources(all);
}
/* 출처 칩 HTML — 말풍선 하단 · PM 결론 카드 · 보관함 공용 */
function sourcesChipsHtml(sources, opts = {}) {
  const list = sanitizeSources(sources);
  if (!list.length) return '';
  const label = opts.label || `🔗 출처 ${list.length}개`;
  const items = list.map((s, i) => `<a class="src-chip" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(s.title + ' — ' + s.url)}"><span class="src-no">${i + 1}</span><span class="src-title">${escapeHtml(s.title)}</span></a>`).join('');
  const queries = normalizeQueries(opts.queries);
  return `<div class="src-box${opts.demo ? ' is-demo' : ''}${opts.cls ? ' ' + opts.cls : ''}">
      <span class="src-label">${escapeHtml(label)}${opts.demo ? ' <small>데모 예시</small>' : ''}</span>
      <div class="src-chips">${items}</div>
      ${queries.length ? `<div class="src-queries" title="Google 검색에 보낸 검색어">🔎 ${escapeHtml(queries.join(' · '))}</div>` : ''}
    </div>`;
}
function formatClock(d) {
  const dt = d instanceof Date ? d : new Date(d || Date.now());
  return String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
}
function formatDateTime(d) {
  const dt = d instanceof Date ? d : new Date(d || Date.now());
  const p = n => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
}
function randomBetween(a, b) { return a + Math.random() * (b - a); }
function abortError() { const e = new Error('aborted'); e.name = 'AbortError'; return e; }
function sleep(ms) {
  return new Promise((resolve, reject) => {
    if (state.abort) { reject(abortError()); return; }
    const t = setTimeout(() => { clearInterval(iv); resolve(); }, ms);
    const iv = setInterval(() => {
      if (state.abort) { clearTimeout(t); clearInterval(iv); reject(abortError()); }
    }, 80);
  });
}
function toast(msg, ms = 2800) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}
function getMember(id) { return state.members.find(m => m.id === id); }
function memberRole(m) { return (m && m.role ? m.role : '').trim() || '팀원'; }
/* 라운드 기본 순서 — ① ChatGPT(발산 기획) → ② Gemini(리서치·검수) → ③ Claude(구조·산출물) → ④ PM(토리) */
function orderedTeam(members) {
  const others = (members || []).filter(m => m && m.id !== 'pm');
  const rank = id => { const i = TURN_ORDER.indexOf(id); return i < 0 ? 99 : i; };
  return others.slice().sort((a, b) => rank(a.id) - rank(b.id));
}

/* ---------------- 저장/불러오기 ---------------- */
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s && s.keys && typeof s.keys === 'object') {
      Object.keys(state.keys).forEach(k => { if (typeof s.keys[k] === 'string') state.keys[k] = s.keys[k]; });
    }
    if (s.proxyDisabled === true) {
      // 사용자가 일부러 비워 저장한 경우: 프록시 없이 직접 연결
      state.proxyDisabled = true;
      state.proxy = DEFAULT_PROXY_URL;
    } else if (typeof s.proxy === 'string' && s.proxy.trim()) {
      state.proxyDisabled = false;
      state.proxy = s.proxy.trim();
    } else {
      // 저장된 값이 없거나 빈 값이면 기본 프록시
      state.proxyDisabled = false;
      state.proxy = DEFAULT_PROXY_URL;
    }
    if (typeof s.geminiFreeTier === 'boolean') state.geminiFreeTier = s.geminiFreeTier;
    if (typeof s.rebutCount === 'number' || typeof s.rebutCount === 'string') state.rebutCount = clampRebutt(s.rebutCount);
    if (typeof s.lensMix === 'boolean') state.lensMix = s.lensMix;
    if (typeof s.webSearch === 'boolean') state.webSearch = s.webSearch;
    if (typeof s.memoryEnabled === 'boolean') state.memoryEnabled = s.memoryEnabled;
    if (typeof s.autoSaveDemo === 'boolean') state.autoSaveDemo = s.autoSaveDemo;
    if (s.mode && MODES[s.mode]) state.mode = s.mode;
    if (s.context && typeof s.context === 'object') {
      CONTEXT_FIELDS.forEach(f => { if (typeof s.context[f.key] === 'string') state.context[f.key] = s.context[f.key].slice(0, CTX_MAX[f.key]); });
    }
    const legacyState = (s.stateVer !== STATE_VER);
    if (legacyState) {
      // v1 → v2 1회 마이그레이션:
      //  · 요약 압축 기본 OFF(전문 전달) · 답변 깊이 '깊게'로 새 기본 전환
      //  · API 키·프록시·팀원 ON/OFF·모델·관점·회의 기록(IndexedDB)은 그대로 보존
      state.summaryCompress = false;
      state.depth = 'deep';
    } else {
      if (typeof s.summaryCompress === 'boolean') state.summaryCompress = s.summaryCompress;
      if (typeof s.depth === 'string' && DEPTH_MODES[s.depth]) state.depth = s.depth;
    }
    if (Array.isArray(s.members)) {
      s.members.forEach(sm => {
        const m = getMember(sm && sm.id);
        if (!m) return;
        if (typeof sm.role === 'string') m.role = sm.role;
        if (typeof sm.system === 'string') m.system = sm.system;
        if (typeof sm.enabled === 'boolean') m.enabled = sm.enabled;
        if (typeof sm.model === 'string' && (sm.model === 'auto' || MODELS[sm.model])) m.model = sm.model;
        if (typeof sm.lens === 'string' && LENSES[sm.lens] && m.id !== 'pm') m.lens = sm.lens;
        if (legacyState) {
          // 예전 기본 역할명·시스템 프롬프트 그대로면 사용자가 커스터마이징하지 않은 것 → 새 '실사용자 강점 기반' 기본값으로 이동
          const old = LEGACY_MEMBER_DEFAULTS[m.id];
          if (old) {
            const fresh = DEFAULT_MEMBERS.find(x => x.id === m.id);
            if (fresh) {
              if (m.role.trim() === old.role) m.role = fresh.role;
              if (m.system.trim() === old.system) m.system = fresh.system;
            }
          }
        }
      });
    }
    if (legacyState) saveState();  // 마이그레이션 결과를 기록해 다음부터는 사용자 선택을 존중
  } catch (e) {
    console.warn('설정을 불러오지 못했습니다.', e);
  }
}
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      stateVer: STATE_VER,
      keys: state.keys,
      proxy: state.proxy,
      proxyDisabled: state.proxyDisabled,
      geminiFreeTier: state.geminiFreeTier,
      summaryCompress: state.summaryCompress,
      depth: state.depth,
      webSearch: state.webSearch,
      memoryEnabled: state.memoryEnabled,
      context: state.context,
      rebutCount: state.rebutCount,
      lensMix: state.lensMix,
      autoSaveDemo: state.autoSaveDemo,
      mode: state.mode,
      members: state.members.map(m => ({ id: m.id, role: m.role, system: m.system, enabled: m.enabled, model: m.model, lens: m.lens })),
    }));
  } catch (e) {
    toast('브라우저 저장 공간을 쓸 수 없어 설정을 저장하지 못했어요.');
  }
}
function debounceSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 350);
}

/* ============================================================
   📚 회의 기록 보관함 (IndexedDB: ai-team-room-db / store: meetings)
   ------------------------------------------------------------
   · localStorage(5MB) 한계를 넘지 않도록 회의록 본문은 IndexedDB에 저장합니다.
   · IndexedDB를 쓸 수 없는 환경(일부 시크릿 창·구형 브라우저)에서는
     메모리 보관함으로 대체하고 경고를 표시합니다(새로고침 시 사라짐).
   ============================================================ */
const IDB_NAME = 'ai-team-room-db';
const IDB_VERSION = 1;
const IDB_STORE = 'meetings';
const history = {
  db: null,
  mode: 'idb',          // 'idb' | 'memory'
  records: [],          // 최신순 캐시
  memory: new Map(),    // IndexedDB 불가 환경 fallback
  ready: false,
  warnShown: false,
};

function idbSupported() {
  try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch (e) { return false; }
}
function idbOpen() {
  return new Promise((resolve, reject) => {
    if (!idbSupported()) { reject(new Error('IndexedDB unavailable')); return; }
    let req;
    try { req = indexedDB.open(IDB_NAME, IDB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        const store = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}
function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}
function historyFallback(reason) {
  if (history.mode !== 'memory') {
    history.mode = 'memory';
    console.warn('IndexedDB를 사용할 수 없어 메모리 보관함으로 동작합니다. (새로고침 시 기록이 사라져요)', reason);
  }
  if (!history.warnShown && el.toast) {
    history.warnShown = true;
    toast('⚠️ 이 브라우저에서는 IndexedDB를 쓸 수 없어 임시 메모리 보관함으로 저장해요. 새로고침하면 사라져요.', 4200);
  }
}
async function historyInit() {
  try {
    history.db = await idbOpen();
    history.db.onversionchange = () => { try { history.db.close(); } catch (e) { /* noop */ } };
    history.mode = 'idb';
  } catch (e) {
    historyFallback(e);
  }
  await historyReload();
  history.ready = true;
  renderHistoryBadge();
  // v0.9 — 보관함 로드가 끝난 뒤 드라이브 미동기화 카운트·상단 배지 갱신
  if (typeof updateDriveStatusUI === 'function') updateDriveStatusUI();
}
async function historyReload() {
  let list = [];
  if (history.mode === 'idb' && history.db) {
    try {
      list = await idbReq(history.db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll());
    } catch (e) {
      historyFallback(e);
      list = Array.from(history.memory.values());
    }
  } else {
    list = Array.from(history.memory.values());
  }
  history.records = (list || []).filter(Boolean).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (el.memoryBox && typeof refreshMemoryAuto === 'function') refreshMemoryAuto();
  return history.records;
}
async function historyPut(rec) {
  if (!rec || !rec.id) return;
  if (history.mode === 'idb' && history.db) {
    try {
      await idbReq(history.db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(rec));
    } catch (e) {
      historyFallback(e);
      history.memory.set(rec.id, rec);
    }
  } else {
    history.memory.set(rec.id, rec);
  }
  await historyReload();
  renderHistoryBadge();
  if (isHistoryOpen()) renderHistoryList();
}
async function historyRemove(id) {
  if (history.mode === 'idb' && history.db) {
    try {
      await idbReq(history.db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete(id));
    } catch (e) {
      historyFallback(e);
      history.memory.delete(id);
    }
  } else {
    history.memory.delete(id);
  }
  await historyReload();
  renderHistoryBadge();
}
function historyGet(id) {
  return history.records.find(r => r.id === id) || (history.mode === 'memory' ? history.memory.get(id) : null) || null;
}
function newMeetingId() {
  const d = new Date(); const p = x => String(x).padStart(2, '0');
  return `mtg-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
}

/* ---------------- 기록 레코드 만들기 ---------------- */
function snapshotParticipants() {
  return state.members.filter(m => m.enabled).map(m => {
    const L = (m.id !== 'pm' && getLens(m)) ? getLens(m) : null;
    return {
      id: m.id, name: m.name, role: memberRole(m),
      model: m.model,
      modelName: m.model === 'auto' ? '자동' : modelName(m.model),
      lens: L ? `${L.icon} ${L.name}` : null,
    };
  });
}
function currentTokensAndCost() {
  const t = usageTotals();
  const costUsd = Number(t.costUsd) || 0;
  const costKrw = Math.round(costUsd * USD_KRW * 10) / 10;
  return {
    tokens: { in: Math.round(t.inTok || 0), out: Math.round(t.outTok || 0), total: Math.round((t.inTok || 0) + (t.outTok || 0)), inFull: Math.round(t.fullIn || 0) },
    costUsd,
    costKrw,
  };
}
function buildHistoryRecord({ status, endedAt } = {}) {
  const run = state.run || {};
  const iso = d => { const dt = d ? new Date(d) : new Date(); return isNaN(dt.getTime()) ? new Date().toISOString() : dt.toISOString(); };
  const topic = run.topic || (el.topicInput ? (el.topicInput.value || '').trim() : '') || '(제목 없음)';
  const msgs = state.messages.filter(m => !m.typing).map(m => { const c = Object.assign({}, m); delete c.typing; delete c.label; return c; });
  const tc = currentTokensAndCost();
  const now = new Date().toISOString();
  const cont = run.continuation || state.continuation || null;
  const rec = {
    id: run.historyId || newMeetingId(),
    createdAt: iso(run.startedAt),
    updatedAt: now,
    endedAt: iso(endedAt),
    title: topic,
    topic,
    mode: MODES[run.mode] ? run.mode : state.mode,
    rebRounds: run.mode === 'debate3' ? clampRebutt(run.rebutCount || state.rebutCount) : null,
    participants: (run.participants && run.participants.length) ? run.participants : snapshotParticipants(),
    isDemo: run.kind !== 'real',
    tokens: tc.tokens,
    costKrw: tc.costKrw,
    costUsd: tc.costUsd,
    status: status || 'done',
    compact: run.compact === true,
    lensMix: run.lensMix !== false,
    depth: DEPTH_MODES[run.depth] ? run.depth : state.depth,
    webSearch: !!run.webSearch,
    context: (run.context && typeof run.context === 'object') ? JSON.parse(JSON.stringify(run.context)) : null,
    attachments: (run.attachments || []).map(attachmentForRecord).filter(Boolean),
    referencedMeetings: (run && Array.isArray(run.memoryRefs)) ? memoryRefsForRecord(run.memoryRefs) : [],
    messages: msgs,
    conclusion: state.conclusion ? JSON.parse(JSON.stringify(state.conclusion)) : null,
    checkedActions: Array.from(state.checkedActions || []),
    markdown: '',
    driveFileId: null,
    driveUrl: null,
    driveSyncedAt: null,
    driveFormat: null,
    driveError: null,
    continuedFrom: cont && cont.id ? { id: cont.id, title: cont.title || '' } : null,
  };
  rec.sources = collectSources(rec.messages, rec.conclusion);
  rec.markdown = markdownForRecord(rec);
  return rec;
}

/* 회의가 끝날 때마다 자동 저장 (데모 포함 · 토글 OFF면 데모 제외) */
async function finalizeMeetingRecord(aborted) {
  const hasMsg = state.messages.some(m => m.type === 'msg' && !m.typing && m.text);
  if (!hasMsg) return;
  const isDemo = !state.run || state.run.kind !== 'real';
  if (isDemo && !state.autoSaveDemo) return;
  let rec;
  try {
    rec = buildHistoryRecord({ status: aborted ? 'stopped' : 'done' });
    await historyPut(rec);
  } catch (e) {
    console.warn('회의 기록 자동 저장 실패', e);
    toast('⚠️ 보관함 자동 저장에 실패했어요 — 화면의 .md 저장을 이용해 주세요.', 3600);
    return;
  }
  if (state.run) state.run.historyId = rec.id;
  state.activeRecordId = rec.id;
  refreshMemoryAuto();
  if (state.conclusion) renderConclusion();
  showArchiveSavedIndicator();
  toast('💾 보관함에 자동 저장됨', 2600);
  if (shouldAutoUploadDrive()) {
    uploadRecordToDrive(rec.id, { auto: true });
  }
}
function showArchiveSavedIndicator() {
  if (el.archiveSavedChip) {
    el.archiveSavedChip.hidden = false;
    el.archiveSavedChip.classList.remove('pulse');
    void el.archiveSavedChip.offsetWidth;
    el.archiveSavedChip.classList.add('pulse');
    el.archiveSavedChip.title = `마지막 자동 저장: ${formatDateTime(new Date())} — 누르면 회의 기록 보관함 열기`;
  }
  if (el.btnHistory) {
    el.btnHistory.classList.remove('pulse');
    void el.btnHistory.offsetWidth;
    el.btnHistory.classList.add('pulse');
  }
  clearTimeout(histSavedFlashTimer);
  histSavedFlashTimer = setTimeout(() => {
    if (el.archiveSavedChip) el.archiveSavedChip.classList.remove('pulse');
    if (el.btnHistory) el.btnHistory.classList.remove('pulse');
  }, 2600);
}
function renderHistoryBadge() {
  const n = (history.records || []).length;
  if (el.histCount) el.histCount.textContent = `(${n})`;
  if (el.btnHistory) el.btnHistory.title = `저장된 회의 기록 ${n}건 — 보관함 열기`;
}
function isHistoryOpen() { return !!(el.historyBackdrop && !el.historyBackdrop.hidden); }

/* ---------------- ↩ 이전 회의 이어서 새 회의 ---------------- */
function syncContinuationUI() {
  if (!el.continuationBanner) return;
  const c = state.continuation;
  el.continuationBanner.hidden = !c;
  if (c && el.contTitle) {
    const bits = [];
    if (c.summary && c.summary.length) bits.push(`핵심 결론 ${c.summary.length}개`);
    if (c.issues && c.issues.length) bits.push(`남은 쟁점 ${c.issues.length}개`);
    el.contTitle.textContent = `「${c.title}」${bits.length ? ' — ' + bits.join(' · ') + '를 다음 회의 맥락으로 자동 첨부' : ' — 다음 회의 맥락으로 자동 첨부'}`;
  }
}
function continuationBlock() {
  const c = (state.run && state.run.continuation) ? state.run.continuation : state.continuation;
  if (!c) return '';
  const lines = [`[이전 회의 연속 맥락] 이전 회의 「${c.title}」의 핵심 결론·쟁점을 이어받아 계속하는 회의입니다. 이전과 같은 내용을 반복하지 말고 그 위에서 새로 발전시켜 주세요.`];
  if (c.summary && c.summary.length) lines.push('▶ 이전 회의 핵심 결론:\n' + c.summary.map(x => '- ' + x).join('\n'));
  if (c.issues && c.issues.length) lines.push('▶ 이전 회의 남은 쟁점:\n' + c.issues.map(x => '- ' + x).join('\n'));
  if (c.actions && c.actions.length) lines.push('▶ 이전 회의 액션 아이템:\n' + c.actions.map(x => '- ' + x).join('\n'));
  return lines.join('\n');
}

/* ---------------- 🧷 현실 맥락·제약·참고 자료 (모든 팀원·PM 프롬프트 공통 전달) ---------------- */
function emptyContext() { return { goal: '', budget: '', situation: '', refs: '' }; }
function normalizeContext(ctx) {
  const c = emptyContext();
  if (ctx && typeof ctx === 'object') CONTEXT_FIELDS.forEach(f => { c[f.key] = String(ctx[f.key] || '').slice(0, CTX_MAX[f.key]); });
  return c;
}
function readContextFromInputs() {
  const c = emptyContext();
  CONTEXT_FIELDS.forEach(f => {
    const inp = el['ctx' + f.key.charAt(0).toUpperCase() + f.key.slice(1)];
    c[f.key] = inp ? String(inp.value || '').trim().slice(0, CTX_MAX[f.key]) : (state.context[f.key] || '');
  });
  return c;
}
/* 입력 칸에 상태를 채우고 state.context도 함께 맞춤 (기록 복원·비우기 공용) */
function setContextInputs(ctx) {
  state.context = normalizeContext(ctx);
  CONTEXT_FIELDS.forEach(f => {
    const inp = el['ctx' + f.key.charAt(0).toUpperCase() + f.key.slice(1)];
    if (inp) inp.value = state.context[f.key] || '';
  });
  updateCtxBadge();
  syncEstimate();
  refreshMemoryAuto();
  refreshAttachmentSelection();
}
function contextFilledCount(ctx) {
  const c = ctx || {};
  return CONTEXT_FIELDS.filter(f => String(c[f.key] || '').trim()).length;
}
function hasContext(ctx) { return contextFilledCount(ctx) > 0; }
/* 입력된 항목만 [배경·제약·참고 자료] 블록으로 만듦 — 비어 있으면 빈 문자열 */
function contextBlock(ctx) {
  const c = normalizeContext(ctx);
  const lines = [];
  CONTEXT_FIELDS.forEach(f => {
    const v = c[f.key].trim();
    if (!v) return;
    if (f.key === 'refs') lines.push(`- ${f.icon} ${f.label}:\n${v}`);
    else lines.push(`- ${f.icon} ${f.label}: ${v.replace(/\n+/g, ' / ')}`);
  });
  if (!lines.length) return '';
  return `[배경·제약·참고 자료] (회의 전 사용자가 직접 입력한 현실 조건 — 모든 발언·결론에 반드시 반영하고 이 조건과 충돌하는 제안은 하지 말 것)\n${lines.join('\n')}`;
}
function contextTokensFor(ctx) {
  const b = contextBlock(ctx);
  return b ? estimateTokens(b) : 0;
}
function updateCtxBadge() {
  const n = contextFilledCount(state.context);
  if (el.ctxBadge) {
    el.ctxBadge.hidden = n === 0;
    el.ctxBadge.textContent = `입력 ${n}/${CONTEXT_FIELDS.length}`;
  }
  if (el.contextPanel) el.contextPanel.classList.toggle('has-ctx', n > 0);
}

/* ============================================================
   📎 파일·이미지 첨부 (v0.6) — 브라우저에서만 추출/압축 (서버 0원)
   ------------------------------------------------------------
   · 텍스트(.txt .md .csv .json) → file.text() UTF-8
   · PDF(.pdf) → pdf.js 동적 로드(첨부할 때만) → 페이지별 텍스트 추출
   · 이미지(.png .jpg .jpeg .webp) → Canvas 리사이즈(긴 변 1,280px) + JPEG 0.82 압축 (투명 → 흰 배경)
   · 상한: 최대 5개 · 파일당 10MB · 문서 8,000자/파일 · 합계 20,000자 · 요청 첨부 합계 4MB
   · 원본 10MB 바이너리는 보관함(IndexedDB)에 저장하지 않음 — 텍스트 추출본 + 경량 썸네일만
   ============================================================ */
let attachSeq = 0;
function newAttachmentId() { return 'att' + (++attachSeq) + '-' + Math.random().toString(36).slice(2, 6); }

function attExtOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}
function attKindOfExt(ext) {
  if (ATTACH_IMAGE_EXT.includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (ATTACH_TEXT_EXT.includes(ext)) return 'text';
  return '';
}
function attExtLabel(a) {
  if (!a) return '문서';
  if (a.kind === 'image') return '이미지';
  if (a.kind === 'pdf') return 'PDF';
  return String(a.ext || '문서').toUpperCase();
}
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + 'MB';
  if (n >= 1024) return Math.round(n / 1024) + 'KB';
  return Math.max(0, Math.round(n)) + 'B';
}
/* 파일 1개 가드 — 순수 함수(단위 테스트용) */
function validateAttachmentFile(file, existingCount, existingBytes) {
  const name = String((file && file.name) || '');
  const size = Number(file && file.size) || 0;
  const ext = attExtOf(name);
  const kind = attKindOfExt(ext);
  if (!name) return { ok: false, error: '파일 이름이 없어 첨부할 수 없어요.' };
  if (!kind) return { ok: false, error: `지원하지 않는 형식이에요(.${ext || '?'}) — txt·md·csv·json·pdf·png·jpg·jpeg·webp만 가능해요.` };
  if ((Number(existingCount) || 0) >= ATTACH_MAX_FILES) return { ok: false, error: `첨부는 최대 ${ATTACH_MAX_FILES}개까지 가능해요.` };
  if (size > ATTACH_MAX_BYTES) return { ok: false, error: `파일이 너무 커요(${fmtBytes(size)}) — 파일당 ${fmtBytes(ATTACH_MAX_BYTES)} 이하만 가능해요.` };
  if (size <= 0) return { ok: false, error: '빈 파일은 첨부할 수 없어요.' };
  return { ok: true, ext, kind };
}
function computeResizedDimensions(w, h, maxDim = ATTACH_IMAGE_MAX_DIM) {
  const W = Math.max(1, Math.round(Number(w) || 1));
  const H = Math.max(1, Math.round(Number(h) || 1));
  const limit = Math.max(1, Number(maxDim) || ATTACH_IMAGE_MAX_DIM);
  const longest = Math.max(W, H);
  if (longest <= limit) return { width: W, height: H, scaled: false, ratio: 1 };
  const ratio = limit / longest;
  return { width: Math.max(1, Math.round(W * ratio)), height: Math.max(1, Math.round(H * ratio)), scaled: true, ratio };
}
/* ---------- 🔎 긴 문서 경량 RAG — 청킹 · BM25 선별 (서버·임베딩 0원) ---------- */
/* 문단/문장 경계 기준 청킹 — 목표 1,100자 · 오버랩 140자 · 페이지([N쪽])·섹션(# 제목) 메타 유지 */
function chunkDocumentText(rawText, opts = {}) {
  const CH = Math.max(300, Number(opts.chunkSize) || RAG_CHUNK_SIZE);
  const OV = Math.max(0, Math.min(CH - 160, opts.overlap != null ? Number(opts.overlap) : RAG_CHUNK_OVERLAP));
  const MIN = Math.max(1, Number(opts.minChunk) || RAG_MIN_CHUNK);
  const text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return [];

  // 페이지 마커([N쪽]) · 섹션 제목(#) 위치 인덱스
  const pageMarks = [];
  const rePage = /\[(\d{1,4})쪽\]/g;
  let m;
  while ((m = rePage.exec(text))) pageMarks.push({ pos: m.index, page: Number(m[1]) });
  const heads = [];
  const reHead = /(^|\n)(#{1,4})\s+([^\n]+)/g;
  while ((m = reHead.exec(text))) heads.push({ pos: m.index + m[1].length, title: m[3].replace(/\s+/g, ' ').trim().slice(0, 50) });

  // 1) 문단 → (길면) 문장 단위로 쪼개 원자 단위 목록 만들기 (모든 단위 ≤ CH)
  const units = [];
  const pushUnit = (s, absStart) => { const t = String(s || '').trim(); if (t) units.push({ text: t, start: absStart }); };
  const rePara = /[^\n](?:[^\n]|\n(?!\s*\n))*/g;
  let p;
  while ((p = rePara.exec(text))) {
    const para = p[0];
    const pStart = p.index;
    if (para.length <= CH) { pushUnit(para, pStart); continue; }
    let segStart = 0;
    let i = 0;
    while (i < para.length) {
      const ch = para[i];
      const next = para[i + 1];
      let brk = false;
      if (ch === '\n') brk = true;
      else if (/[.!?。…]/.test(ch) && (next === undefined || /\s/.test(next))) brk = true;
      else if (i - segStart + 1 >= CH) {
        // 너무 길면 공백/문장 경계로 뒤로 물러나 자름
        const win = para.slice(segStart, i + 1);
        let cut = win.lastIndexOf(' ');
        const semi = Math.max(win.lastIndexOf('. '), win.lastIndexOf('。'));
        if (semi > CH * 0.55) cut = semi + 1;
        if (cut > CH * 0.55) i = segStart + cut;
        brk = true;
      }
      if (brk) {
        pushUnit(para.slice(segStart, i + 1), pStart + segStart);
        segStart = i + 1;
      }
      i++;
    }
    if (segStart < para.length) pushUnit(para.slice(segStart), pStart + segStart);
  }
  if (!units.length) return [];

  // 2) 단위들을 CH 이하로 묶고, 새 청크 시작 전에 직전 청크 꼬리(OV)를 오버랩으로 붙임
  const overlapTail = (cur, curStart) => {
    if (OV <= 0 || cur.length <= OV + 40) return null;
    let cut = cur.length - OV;
    const tail = cur.slice(cut);
    const sm = tail.match(/[.!?。…]\s+|\n/);
    if (sm && sm.index <= Math.min(48, OV * 0.5)) cut += sm.index + sm[0].length;
    else {
      const sp = tail.indexOf(' ');
      if (sp >= 0 && sp <= 16) cut += sp + 1;
    }
    const piece = cur.slice(cut);
    const t = piece.trim();
    if (!t) return null;
    return { text: t, start: curStart + cut + (piece.length - piece.trimStart().length) };
  };
  const raw = [];
  let cur = '', curStart = 0;
  for (const u of units) {
    if (!cur) { cur = u.text; curStart = u.start; continue; }
    const joined = cur + '\n' + u.text;
    if (joined.length <= CH) { cur = joined; continue; }
    const ov = overlapTail(cur, curStart);
    raw.push({ text: cur, start: curStart });
    if (ov && ov.text.length + 1 + u.text.length <= CH) { cur = ov.text + '\n' + u.text; curStart = ov.start; }
    else { cur = u.text; curStart = u.start; }
  }
  if (cur) raw.push({ text: cur, start: curStart });

  // 마지막 자투리 청크는 앞 청크에 합침
  if (raw.length > 1) {
    const last = raw[raw.length - 1];
    const prev = raw[raw.length - 2];
    if (last.text.length < MIN && prev.text.length + last.text.length <= CH + 100) {
      prev.text = prev.text + '\n' + last.text;
      raw.pop();
    }
  }
  if (raw.length > RAG_MAX_CHUNKS) raw.length = RAG_MAX_CHUNKS;

  // 3) 페이지/섹션 메타 부여
  const pageOf = (pos) => { let pg = null; for (let k = 0; k < pageMarks.length; k++) { if (pageMarks[k].pos <= pos) pg = pageMarks[k].page; else break; } return pg; };
  // 섹션: 청크 안에 시작한 제목이 있으면 그 제목(가장 마지막), 없으면 청크 이전의 마지막 제목
  const sectionOf = (start, end) => {
    let before = null, inside = null;
    for (let k = 0; k < heads.length; k++) {
      if (heads[k].pos <= start) before = heads[k].title;
      else if (heads[k].pos <= end) inside = heads[k].title;
      else break;
    }
    return inside || before;
  };
  return raw.map((c, idx) => {
    const end = c.start + c.text.length - 1;
    const p1 = pageOf(c.start);
    const p2 = pageOf(end);
    let pageLabel = '';
    if (p1 != null) pageLabel = (p2 != null && p2 !== p1) ? `${p1}–${p2}쪽` : `${p1}쪽`;
    else if (p2 != null) pageLabel = `${p2}쪽`;
    return { i: idx, text: c.text, start: c.start, end: end + 1, page: p1 != null ? p1 : p2, pageLabel, section: sectionOf(c.start, end) };
  });
}
/* 청크 토큰 빈도 — 한국어/영문 단어 + 한국어 2-gram + 숫자(가중) · 불용어 제거 */
function ragTokenCounts(text) {
  const s = String(text || '').toLowerCase().replace(/[^0-9a-z가-힣\s]+/g, ' ');
  const m = new Map();
  const add = (tok, n) => { if (!tok) return; m.set(tok, (m.get(tok) || 0) + n); };
  s.split(/\s+/).forEach(word => {
    if (!word || word.length < 2) return;
    if (MEMORY_STOPWORDS.has(word)) return;
    add(word, /^\d+$/.test(word) ? 2 : 1);
    if (/[가-힣]/.test(word) && word.length >= 3) {
      for (let i = 0; i < word.length - 1; i++) add(word.slice(i, i + 2), 1);
    }
  });
  return m;
}
function ragIndexChunks(chunks) {
  (chunks || []).forEach(c => {
    if (!c || c.tfMap) return;
    const tf = ragTokenCounts(c.text);
    c.tfMap = tf;
    let len = 0;
    tf.forEach(v => { len += v; });
    c.len = Math.max(1, len);
  });
  return chunks;
}
/* BM25 점수 (쿼리 토큰 가중치 × idf × tf 정규화) */
function ragScoreChunks(chunks, qMap) {
  const N = (chunks || []).length;
  const out = new Array(N).fill(0);
  if (!N || !qMap || !qMap.size) return out;
  ragIndexChunks(chunks);
  const avgdl = chunks.reduce((s, c) => s + (c.len || 1), 0) / N || 1;
  const df = new Map();
  chunks.forEach(c => c.tfMap.forEach((cnt, tok) => { if (qMap.has(tok)) df.set(tok, (df.get(tok) || 0) + 1); }));
  const k1 = 1.2, b = 0.75;
  chunks.forEach((c, i) => {
    const dl = c.len || 1;
    let score = 0;
    qMap.forEach((qw, tok) => {
      const f = c.tfMap.get(tok) || 0;
      if (!f) return;
      const d = df.get(tok) || 0;
      const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5));
      score += qw * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / avgdl));
    });
    out[i] = score;
  });
  return out;
}
function ragChunkLabel(chunk, idx, total) {
  const parts = [`구절 ${idx + 1}/${total}`];
  if (chunk && chunk.pageLabel) parts.push(chunk.pageLabel);
  if (chunk && chunk.section) parts.push('§ ' + chunk.section);
  return '[' + parts.join(' · ') + ']';
}
function ragOneLine(s, max) {
  const t = String(s == null ? '' : s).replace(/\[(\d{1,4})쪽\]/g, ' ').replace(/\s+/g, ' ').trim();
  const lim = Math.max(10, Number(max) || 90);
  return t.length > lim ? t.slice(0, lim - 1).trim() + '…' : t;
}
function ragClipAtBoundary(s, room) {
  const t = String(s || '');
  if (t.length <= room) return t;
  const cut = t.slice(0, room);
  const m = cut.match(/^[\s\S]*[.!?。…](?=\s|$)/);
  if (m && m[0].length >= room * 0.55) return m[0].trim();
  const sp = cut.lastIndexOf(' ');
  return ((sp > room * 0.6 ? cut.slice(0, sp) : cut).trim() + '…');
}
/* 긴 문서 1개에서 예산 안에서 관련 청크 선별 → { text, selected, preview, ... } (순수 함수) */
function selectRagChunks(chunks, query, budgetChars) {
  const list = Array.isArray(chunks) ? chunks : [];
  const total = list.length;
  const budget = Math.max(120, Number(budgetChars) || 0);
  if (!total) return { text: '', selected: [], chars: 0, clipped: false, queryTerms: 0, preview: '' };
  const q = memoryTokenize(query || '');
  const scores = ragScoreChunks(list, q);
  const order = list.map((c, i) => i).sort((a, b) => (scores[b] - scores[a]) || (a - b));
  const picked = [];
  const clipMap = new Map();
  let used = 0, clipped = false;
  for (const idx of order) {
    const c = list[idx];
    const label = ragChunkLabel(c, idx, total);
    const need = (picked.length ? RAG_EXCERPT_SEP.length : 0) + label.length + 2 + c.text.length;
    if (used + need <= budget) { picked.push(idx); used += need; continue; }
    if (!picked.length) {
      const room = budget - label.length - 2;
      if (room >= 80) { picked.push(idx); clipMap.set(idx, ragClipAtBoundary(c.text, room)); clipped = true; }
      break;
    }
  }
  const ranked = picked.slice();   // 점수 상위 순서(미리보기에 사용)
  picked.sort((a, b) => a - b);
  const blocks = picked.map(idx => {
    const c = list[idx];
    const body = clipMap.has(idx) ? clipMap.get(idx) : c.text;
    return ragChunkLabel(c, idx, total) + '\n' + body;
  });
  const text = blocks.join(RAG_EXCERPT_SEP);
  const selected = picked.map(idx => ({
    i: idx,
    pageLabel: list[idx].pageLabel || '',
    section: list[idx].section || '',
    chars: (clipMap.has(idx) ? clipMap.get(idx) : list[idx].text).length,
    preview: ragOneLine(list[idx].text, 120),
  }));
  const lines = [`🔎 긴 문서에서 회의 주제·맥락과 관련된 핵심 구절 ${picked.length}/${total}개를 선별했어요.`];
  ranked.slice(0, 6).forEach(idx => {
    lines.push(`${ragChunkLabel(list[idx], idx, total)} ${ragOneLine(list[idx].text, 90)}`);
  });
  if (ranked.length > 6) lines.push(`… 외 ${ranked.length - 6}개 구절`);
  const preview = lines.join('\n').slice(0, RAG_PREVIEW_MAX);
  return { text, selected, chars: text.length, clipped, queryTerms: q.size, preview };
}
/* RAG 쿼리 = 회의 주제 + 맥락(목표·예산·상황) */
function ragQueryText() {
  const topic = el.topicInput ? String(el.topicInput.value || '') : '';
  const ctx = state.context || {};
  return [topic, ctx.goal || '', ctx.budget || '', ctx.situation || ''].join(' ').trim();
}
function ensureRagChunks(a) {
  if (!a || typeof a.fullText !== 'string') return null;
  if (!Array.isArray(a.chunks) || a._chunksLen !== a.fullText.length) {
    a.chunks = chunkDocumentText(a.fullText);
    ragIndexChunks(a.chunks);
    a._chunksLen = a.fullText.length;
  }
  return a.chunks;
}
function ragPreviewText(a) {
  if (!a) return '';
  if (a.rag && a.rag.preview) return String(a.rag.preview);
  if (a.rag && a.rag.total) return `🔎 핵심 구절 ${a.rag.selectedCount || 0}/${a.rag.total}개 선별 (기록에서 복원된 발췌본)`;
  return '';
}
/* 주제·맥락이 바뀌면 긴 문서의 선별 구절을 다시 계산 (실시간) */
function refreshAttachmentSelection() {
  if (state.running) return;
  const list = state.attachments || [];
  if (!list.some(a => a && typeof a.fullText === 'string' && a.fullText.length > ATTACH_TEXT_PER_FILE)) return;
  applyAttachmentTextLimits(list, ragQueryText());
  renderAttachments();
  syncEstimate();
}
/* 문서 추출 텍스트 적용 — 짧은 문서(≤8,000자)는 전문 주입, 긴 문서는 경량 RAG로 핵심 구절만 선별
   (총 20,000자 가드 · 긴 문서는 문서당 균형 배분, 남는 예산은 다른 긴 문서에 재분배) */
function applyAttachmentTextLimits(list, query) {
  const q = (query != null) ? String(query) : ragQueryText();
  const docs = (list || []).filter(a => a && a.kind !== 'image' && a.status !== 'processing' && !a.error);
  const fixed = [];
  const longs = [];
  docs.forEach(a => {
    if (typeof a.fullText === 'string') {
      const realFull = Math.max(Number(a.fullChars) || 0, a.fullText.length);
      a.fullChars = realFull;
      if (realFull > ATTACH_TEXT_PER_FILE) longs.push(a); else fixed.push(a);
    } else {
      fixed.push(a);   // 기록에서 복원된 항목(이미 선별·절단된 본문) — 가진 글자 수만큼 한도 차감
    }
  });
  // 긴 문서가 있으면 최소 예산을 남겨 두고, 짧은 문서·복원 문서에 먼저 배분
  const reserve = longs.length ? Math.min(ATTACH_TEXT_TOTAL, RAG_MIN_DOC_BUDGET * longs.length) : 0;
  const fixedCap = Math.max(0, ATTACH_TEXT_TOTAL - reserve);
  let usedFixed = 0;
  fixed.forEach(a => {
    if (typeof a.fullText === 'string') {
      const room = Math.max(0, Math.min(ATTACH_TEXT_PER_FILE, fixedCap - usedFixed));
      const keep = Math.min(a.fullText.length, room);
      a.text = a.fullText.slice(0, keep);
      a.chars = keep;
      a.truncated = a.fullChars > keep;
      a.rag = null;
      a.textMode = 'full';
      usedFixed += keep;
      return;
    }
    const curText = String(a.text || '');
    const room = Math.max(0, Math.min(ATTACH_TEXT_PER_FILE, fixedCap - usedFixed));
    const keep = Math.min(curText.length, room);
    if (keep < curText.length) { a.text = curText.slice(0, keep); a.truncated = true; }
    a.chars = String(a.text || '').length;
    if (!a.rag) a.textMode = 'full';
    usedFixed += a.chars;
  });
  if (longs.length) {
    let pool = Math.max(0, ATTACH_TEXT_TOTAL - usedFixed);
    const needOf = (a) => {
      const ch = ensureRagChunks(a) || [];
      let need = 0;
      ch.forEach((c, i) => { need += ragChunkLabel(c, i, ch.length).length + 2 + c.text.length + RAG_EXCERPT_SEP.length; });
      return need;
    };
    const budgets = new Map();
    let pending = longs.slice();
    let guard = 0;
    while (pending.length && guard++ < 8) {
      const share = Math.floor(pool / pending.length);
      let progressed = false;
      for (let i = 0; i < pending.length; i++) {
        const a = pending[i];
        const need = needOf(a);
        if (need <= share) {
          budgets.set(a, Math.max(RAG_MIN_DOC_BUDGET, need));
          pool -= need;
          pending.splice(i, 1); i--;
          progressed = true;
        }
      }
      if (!progressed) {
        pending.forEach(a => budgets.set(a, share));
        pool -= share * pending.length;
        pending = [];
      }
    }
    longs.forEach(a => {
      const ch = ensureRagChunks(a) || [];
      const budget = Math.max(RAG_MIN_DOC_BUDGET, Number(budgets.get(a)) || Math.floor(Math.max(0, ATTACH_TEXT_TOTAL - usedFixed) / longs.length));
      const sel = selectRagChunks(ch, q, budget);
      a.text = sel.text;
      a.chars = sel.text.length;
      a.truncated = true;
      a.textMode = 'rag';
      a.rag = {
        total: ch.length,
        selectedCount: sel.selected.length,
        selected: sel.selected,
        budget,
        queryTerms: sel.queryTerms,
        clipped: sel.clipped,
        preview: sel.preview,
      };
    });
  }
  return list;
}
function utf8ByteLength(s) {
  const str = String(s || '');
  try { if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length; } catch (e) { /* noop */ }
  try { return unescape(encodeURIComponent(str)).length; } catch (e) { return str.length; }
}
/* 요청 1회에 실리는 첨부(문서 텍스트 + 이미지 base64) 합계 바이트 추정 */
function attachmentPayloadBytes(list) {
  let bytes = 0;
  (list || []).forEach(a => {
    if (!a || a.status === 'processing' || a.error) return;
    if (a.kind === 'image') { bytes += String(a.b64 || '').length + 40; }
    else { bytes += utf8ByteLength(a.text || '') + 120; }
  });
  return bytes;
}
function attachmentImagesFor(list) {
  return (list || []).filter(a => a && a.kind === 'image' && a.b64 && !a.error && a.status !== 'processing')
    .map(a => ({ name: a.name || 'image', mime: a.imgMime || 'image/jpeg', b64: a.b64 }));
}
function attachmentCountFor(list) {
  return (list || []).filter(a => a && a.status !== 'processing' && !a.error).length;
}
function hasAttachments(list) { return attachmentCountFor(list) > 0; }
function runAttachments() {
  return (state.run && Array.isArray(state.run.attachments)) ? state.run.attachments : (state.attachments || []);
}
function attachmentDocsFor(list) {
  return (list || []).filter(a => a && a.kind !== 'image' && a.status !== 'processing' && !a.error);
}
/* [첨부 문서 자료] 프롬프트 블록 — 모든 팀원·PM 공통 */
function attachmentTextBlock(list) {
  const docs = attachmentDocsFor(list);
  const withText = docs.filter(a => String(a.text || '').trim());
  const notes = [];
  docs.forEach(a => {
    if (a.scanned) notes.push(`${a.name}: ⚠ 텍스트가 거의 없는 스캔 PDF로 보임 — 내용을 지어내지 말고 '확인 불가'로 표시`);
  });
  if (!withText.length && !notes.length) return '';
  const anyRag = withText.some(a => a.rag && Number(a.rag.total) > 0);
  const parts = [];
  let head = '[첨부 문서 자료] (사용자가 직접 첨부한 문서에서 브라우저로 추출한 텍스트 — 모든 발언·결론에 반드시 반영하고, 이 자료에 없는 수치·사실은 지어내지 말고 \'확인 불가\' 또는 \'추정\'으로 표시할 것)';
  if (anyRag) head += '\n- 긴 문서는 회의 주제·맥락과 관련된 핵심 구절만 선별해 넣었다(🔎 표시 · 각 구절 앞 [구절 k/M · 쪽 · §섹션] 라벨). 인용할 때는 첨부 파일명과 쪽/구절 번호를 함께 밝혀라.';
  parts.push(head);
  withText.forEach((a, i) => {
    const meta = [attExtLabel(a)];
    if (a.pages) meta.push(`${a.pages}쪽`);
    if (a.rag && Number(a.rag.total) > 0) {
      meta.push(`🔎 핵심 구절 ${Number(a.rag.selectedCount) || 0}/${Number(a.rag.total)} 선별`);
      meta.push(`${fmtNum(a.chars)}자 / 원문 ${fmtNum(a.fullChars)}자`);
    } else {
      meta.push(`${fmtNum(a.chars)}자${a.truncated ? ` (앞부분만 · 원문 ${fmtNum(a.fullChars)}자)` : ''}`);
    }
    if (a.scanned) meta.push('⚠ 스캔 PDF 의심');
    parts.push(`--- 첨부 ${i + 1}: ${a.name} (${meta.join(' · ')}) ---\n${a.text}`);
  });
  notes.forEach(n => parts.push(`※ ${n}`));
  return parts.join('\n\n');
}
/* [첨부 이미지] 프롬프트 블록 — 이미지 파트와 함께 전달된다는 것을 글로도 명시 */
function attachmentImageNote(list) {
  const imgs = (list || []).filter(a => a && a.kind === 'image' && a.status !== 'processing' && !a.error);
  if (!imgs.length) return '';
  const items = imgs.map((a, i) => {
    const dims = (a.width && a.height) ? ` (${fmtNum(a.width)}×${fmtNum(a.height)}${a.origWidth && (a.origWidth !== a.width || a.origHeight !== a.height) ? `, 원본 ${fmtNum(a.origWidth)}×${fmtNum(a.origHeight)}` : ''})` : '';
    const hist = (a.fromHistory && !a.b64) ? ' — 기록에서 복원(원본 이미지 미저장)' : '';
    return `${i + 1}. ${a.name}${dims}${hist}`;
  });
  return `[첨부 이미지] 사용자가 직접 첨부한 이미지 ${imgs.length}장:\n${items.join('\n')}\n- 이미지에 보이는 텍스트·표·숫자·상황을 읽어서 발언과 결론에 반영한다. 이미지에서 읽은 내용은 '이미지 기준'이라고 밝히고, 흐릿해 읽기 어려우면 지어내지 말고 '확인 불가'로 표시한다.`;
}
function attachmentDocTokensFor(list) {
  let tok = 0;
  (list || []).forEach(a => {
    if (!a || a.error || a.status === 'processing' || a.kind === 'image') return;
    if (String(a.text || '').trim()) tok += estimateTokens(a.text);
  });
  return tok;
}
function attachmentImageTokensFor(list) {
  let n = 0;
  (list || []).forEach(a => {
    if (a && a.kind === 'image' && !a.error && a.status !== 'processing' && (a.b64 || a.dataUrl || a.thumb)) n++;
  });
  return n * ATTACH_IMAGE_TOKENS;
}
function attachmentTokensFor(list) {
  return attachmentDocTokensFor(list) + attachmentImageTokensFor(list);
}
function snapshotAttachmentsForRun() {
  return (state.attachments || []).filter(a => a && a.status === 'ready' && !a.error).map(a => {
    const src = Object.assign({}, a);
    delete src.fullText;   // 실행 중에는 선별·적용된 text만 사용 — 메모리 절약
    delete src.chunks;     // 🔎 v0.8: 청크·토큰 색인은 세션 메모리에만 (스냅샷에는 선별 본문·메타만)
    delete src._chunksLen;
    return JSON.parse(JSON.stringify(src));
  });
}
function attachmentPayloadOk(list) {
  const bytes = attachmentPayloadBytes(list);
  return { ok: bytes <= ATTACH_PAYLOAD_MAX_BYTES, bytes };
}
function sanitizeDataUrl(u) {
  const s = String(u || '');
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(s) ? s : '';
}
/* 보관함(IndexedDB) 저장용 경량 메타 — 원본 바이너리·압축 base64는 저장하지 않고 텍스트 추출본 + 썸네일만 */
function attachmentForRecord(a) {
  if (!a) return null;
  const isImg = a.kind === 'image';
  const text = isImg ? '' : String(a.text || '').slice(0, ATTACH_TEXT_PER_FILE);
  const rag = (!isImg && a.rag && Number(a.rag.total) > 0) ? {
    total: Number(a.rag.total) || 0,
    selectedCount: Number(a.rag.selectedCount) || 0,
    preview: String(a.rag.preview || '').slice(0, RAG_PREVIEW_MAX),
    queryTerms: Number(a.rag.queryTerms) || 0,
  } : null;
  return {
    id: String(a.id || ''),
    name: String(a.name || 'file'),
    ext: String(a.ext || ''),
    kind: a.kind || 'text',
    mime: String(a.mime || ''),
    size: Number(a.size) || 0,
    chars: text.length,
    fullChars: Number(a.fullChars) || text.length,
    truncated: !!a.truncated,
    pages: Number(a.pages) || 0,
    scanned: !!a.scanned,
    warning: String(a.warning || ''),
    width: Number(a.width) || 0,
    height: Number(a.height) || 0,
    origWidth: Number(a.origWidth) || 0,
    origHeight: Number(a.origHeight) || 0,
    rag,
    text,
    summary: text ? text.replace(/\s+/g, ' ').trim().slice(0, 160) : '',
    thumb: isImg ? sanitizeDataUrl(a.thumb || '') : '',
  };
}
function normalizeAttachmentRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ext = String(raw.ext || '').toLowerCase() || attExtOf(raw.name || '');
  const kind = (raw.kind === 'image' || raw.kind === 'pdf' || raw.kind === 'text') ? raw.kind : (attKindOfExt(ext) || 'text');
  const text = kind === 'image' ? '' : String(raw.text || '').slice(0, ATTACH_TEXT_PER_FILE);
  const thumb = kind === 'image' ? sanitizeDataUrl(raw.thumb) : '';
  const chars = Number(raw.chars) || text.length;
  const ragRaw = (kind !== 'image' && raw.rag && typeof raw.rag === 'object') ? raw.rag : null;
  const rag = (ragRaw && Number(ragRaw.total) > 0) ? {
    total: Number(ragRaw.total) || 0,
    selectedCount: Number(ragRaw.selectedCount) || 0,
    preview: String(ragRaw.preview || '').slice(0, RAG_PREVIEW_MAX),
    queryTerms: Number(ragRaw.queryTerms) || 0,
    fromHistory: true,
  } : null;
  return {
    id: String(raw.id || ('att-r-' + Math.random().toString(36).slice(2, 7))),
    name: String(raw.name || 'file').slice(0, 200),
    ext, kind,
    mime: String(raw.mime || ''),
    size: Math.max(0, Number(raw.size) || 0),
    chars, fullChars: Math.max(chars, Number(raw.fullChars) || chars),
    truncated: !!raw.truncated,
    pages: Math.max(0, Number(raw.pages) || 0),
    scanned: !!raw.scanned,
    warning: String(raw.warning || '').slice(0, 200),
    width: Math.max(0, Number(raw.width) || 0),
    height: Math.max(0, Number(raw.height) || 0),
    origWidth: Math.max(0, Number(raw.origWidth) || 0),
    origHeight: Math.max(0, Number(raw.origHeight) || 0),
    rag,
    text,
    summary: text ? text.replace(/\s+/g, ' ').trim().slice(0, 160) : '',
    thumb, dataUrl: thumb, b64: '', imgMime: '',
    fromHistory: kind === 'image',
    status: 'ready', error: '',
  };
}

/* ---------- 첨부 파일 읽기 · 변환 ---------- */
function readFileAsText(file) {
  if (file && typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    try {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(fr.error || new Error('파일을 읽지 못했어요.'));
      fr.readAsText(file, 'utf-8');
    } catch (e) { reject(e); }
  });
}
function readFileAsArrayBuffer(file) {
  if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    try {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('파일을 읽지 못했어요.'));
      fr.readAsArrayBuffer(file);
    } catch (e) { reject(e); }
  });
}
let pdfJsPromise = null;
/* pdf.js 동적 로드 — 첨부 시에만 불러 초기 로딩 속도 저하 없음 (버전 고정) */
function loadPdfJs() {
  if (typeof window !== 'undefined' && window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (pdfJsPromise) return pdfJsPromise;
  pdfJsPromise = new Promise((resolve, reject) => {
    try {
      const s = document.createElement('script');
      s.src = `${PDFJS_CDN}/pdf.min.js`;
      s.async = true;
      s.onload = () => {
        const lib = (typeof window !== 'undefined') ? window.pdfjsLib : null;
        if (!lib) { pdfJsPromise = null; reject(new Error('PDF 라이브러리를 불러오지 못했어요.')); return; }
        try { lib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/pdf.worker.min.js`; } catch (e) { /* noop */ }
        resolve(lib);
      };
      s.onerror = () => { pdfJsPromise = null; reject(new Error('PDF 라이브러리를 불러오지 못했어요 — 인터넷 연결을 확인해 주세요.')); };
      (document.head || document.body || document.documentElement).appendChild(s);
    } catch (e) { pdfJsPromise = null; reject(e); }
  });
  return pdfJsPromise;
}
/* pdf.js 문서 객체로 페이지별 텍스트 추출 (테스트에서 lib을 주입할 수 있게 분리) */
async function extractPdfTextFromDoc(pdfjs, arrayBuffer) {
  const doc = await pdfjs.getDocument({ data: arrayBuffer }).promise;
  const totalPages = Number(doc.numPages) || 0;
  const maxPages = Math.min(totalPages, ATTACH_PDF_MAX_PAGES);
  const pages = [];
  for (let i = 1; i <= maxPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const txt = (tc && Array.isArray(tc.items) ? tc.items.map(it => (it && it.str) ? it.str : '').join(' ') : '')
      .replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    if (txt) pages.push(`[${i}쪽] ${txt}`);
  }
  const text = pages.join('\n\n').trim();
  const scanned = text.replace(/\s+/g, '').length < ATTACH_PDF_MIN_TEXT;
  const warnings = [];
  if (scanned) warnings.push(ATTACH_SCAN_WARNING);
  if (totalPages > maxPages) warnings.push(`ℹ 앞 ${maxPages}쪽까지만 추출했어요 (전체 ${totalPages}쪽)`);
  return { text: scanned ? '' : text, pages: totalPages, extractedPages: maxPages, scanned, warning: warnings.join(' ') };
}
async function extractPdfText(arrayBuffer) {
  const lib = await loadPdfJs();
  return extractPdfTextFromDoc(lib, arrayBuffer);
}
function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    let url = '';
    try {
      const img = new Image();
      img.onload = () => { if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* noop */ } } resolve(img); };
      img.onerror = () => { if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* noop */ } } reject(new Error('이미지를 열지 못했어요 — 손상된 파일일 수 있어요.')); };
      url = URL.createObjectURL(file);
      img.src = url;
    } catch (e) { reject(e); }
  });
}
async function processAttachedFile(file, guard) {
  const ext = guard.ext, kind = guard.kind;
  const base = {
    id: newAttachmentId(), name: String(file.name || 'file'), ext, kind,
    mime: String(file.type || ''), size: Number(file.size) || 0,
    status: 'processing', error: '',
    text: '', chars: 0, fullChars: 0, truncated: false,
    pages: 0, scanned: false, warning: '',
  };
  if (kind === 'text') {
    const raw = await readFileAsText(file);
    const full = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    base.fullChars = full.length;
    base.fullText = full.slice(0, ATTACH_FULL_MAX);   // 🔎 v0.8: 청킹·선별에 필요한 만큼 원문 보관(메모리 가드)
    if (full.length > ATTACH_FULL_MAX) base.warning = `ℹ 원문이 아주 길어 앞 ${fmtNum(ATTACH_FULL_MAX)}자만 분석했어요 (원문 ${fmtNum(full.length)}자)`;
    base.text = ''; base.chars = 0; base.truncated = false;
    base.status = 'ready';
    return base;
  }
  if (kind === 'pdf') {
    const buf = await readFileAsArrayBuffer(file);
    const res = await extractPdfText(buf);
    const full = String(res.text || '');
    base.fullChars = full.length;
    base.fullText = full.slice(0, ATTACH_FULL_MAX);
    if (full.length > ATTACH_FULL_MAX) base.warning = [res.warning || '', `ℹ 원문이 아주 길어 앞 ${fmtNum(ATTACH_FULL_MAX)}자만 분석했어요 (원문 ${fmtNum(full.length)}자)`].filter(Boolean).join(' ');
    else base.warning = res.warning || '';
    base.text = ''; base.chars = 0; base.truncated = false;
    base.pages = res.pages || 0;
    base.scanned = !!res.scanned;
    base.status = 'ready';
    return base;
  }
  // image — Canvas 리사이즈 + JPEG 압축 (투명 PNG → 흰 배경)
  const img = await loadImageElement(file);
  const ow = Number(img.naturalWidth || img.width) || 0;
  const oh = Number(img.naturalHeight || img.height) || 0;
  const dim = computeResizedDimensions(ow, oh, ATTACH_IMAGE_MAX_DIM);
  const canvas = document.createElement('canvas');
  canvas.width = dim.width; canvas.height = dim.height;
  const ctx = canvas.getContext('2d');
  if (ctx) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, dim.width, dim.height); ctx.drawImage(img, 0, 0, dim.width, dim.height); }
  let q = ATTACH_IMAGE_QUALITY;
  let dataUrl = canvas.toDataURL('image/jpeg', q);
  let tries = 0;
  while (String(dataUrl).length > ATTACH_IMAGE_DATAURL_MAX && q > 0.5 && tries < 4) {
    q = Math.round((q - 0.08) * 100) / 100;
    dataUrl = canvas.toDataURL('image/jpeg', q); tries++;
  }
  const b64 = String(dataUrl || '').split(',')[1] || '';
  if (!b64) throw new Error('이미지를 변환하지 못했어요.');
  let thumb = '';
  try {
    const td = computeResizedDimensions(dim.width, dim.height, ATTACH_THUMB_DIM);
    const tc = document.createElement('canvas');
    tc.width = td.width; tc.height = td.height;
    const tctx = tc.getContext('2d');
    if (tctx) { tctx.fillStyle = '#ffffff'; tctx.fillRect(0, 0, td.width, td.height); tctx.drawImage(img, 0, 0, td.width, td.height); thumb = tc.toDataURL('image/jpeg', 0.72); }
  } catch (e) { thumb = ''; }
  base.dataUrl = dataUrl;
  base.b64 = b64;
  base.imgMime = 'image/jpeg';
  base.thumb = sanitizeDataUrl(thumb) || sanitizeDataUrl(dataUrl);
  base.width = dim.width; base.height = dim.height;
  base.origWidth = ow; base.origHeight = oh;
  base.compressedBytes = Math.round(b64.length * 0.75);
  base.status = 'ready';
  return base;
}

/* ---------- 첨부 UI · 추가/제거 ---------- */
function setAttachMessage(msg, kind) {
  if (!el.attachMsg) return;
  if (!msg) { el.attachMsg.hidden = true; el.attachMsg.textContent = ''; el.attachMsg.className = 'attach-msg'; return; }
  el.attachMsg.hidden = false;
  el.attachMsg.textContent = msg;
  el.attachMsg.className = 'attach-msg' + (kind ? ' ' + kind : '');
}
function attachMetaText(a) {
  if (!a) return '';
  if (a.status === 'processing') return '⏳ 변환 중…';
  const bits = [];
  if (a.kind === 'image') {
    bits.push(attExtLabel(a));
    if (a.width && a.height) bits.push(`${fmtNum(a.width)}×${fmtNum(a.height)}${a.origWidth && (a.origWidth !== a.width || a.origHeight !== a.height) ? ` (원본 ${fmtNum(a.origWidth)}×${fmtNum(a.origHeight)})` : ''}`);
    if (a.compressedBytes) bits.push(`JPEG ${fmtBytes(a.compressedBytes)}`);
    if (a.fromHistory && !a.b64) bits.push('기록에서 복원 · 이미지 원본 미저장');
  } else {
    bits.push(attExtLabel(a));
    if (a.kind === 'pdf' && a.pages) bits.push(`${a.pages}쪽`);
    if (a.scanned) bits.push('텍스트 없음(스캔 의심)');
    else if (a.rag && Number(a.rag.total) > 0) bits.push(`${fmtNum(a.chars || 0)}자 (원문 ${fmtNum(a.fullChars || 0)}자 · 핵심 ${a.rag.selectedCount || 0}/${a.rag.total}구절)`);
    else bits.push(`${fmtNum(a.chars || 0)}자${a.truncated ? ` (앞부분 · 원문 ${fmtNum(a.fullChars || 0)}자)` : ''}`);
  }
  return bits.join(' · ');
}
function renderAttachments() {
  const list = state.attachments || [];
  const n = list.length;
  if (el.attachChips) {
    el.attachChips.hidden = n === 0;
    el.attachChips.innerHTML = list.map(a => {
      const proc = a.status === 'processing';
      const isImg = a.kind === 'image';
      const thumbSrc = isImg ? sanitizeDataUrl(a.thumb || a.dataUrl || '') : '';
      const ico = isImg ? (thumbSrc ? `<img class="att-thumb" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(a.name)}">` : '🖼') : (a.kind === 'pdf' ? '📕' : '📄');
      const badges = [];
      if (a.rag && Number(a.rag.total) > 0) badges.push(`<span class="att-tag rag" title="${escapeHtml(ragPreviewText(a))}">🔎 핵심 ${a.rag.selectedCount || 0}/${a.rag.total}구절 선별</span>`);
      else if (a.truncated) badges.push('<span class="att-tag trunc" title="추출 텍스트가 상한(파일당 8,000자 · 합계 20,000자)을 넘어 앞부분만 포함했어요">✂ 앞부분 잘림</span>');
      if (a.scanned) badges.push(`<span class="att-tag warn" title="${escapeHtml(ATTACH_SCAN_WARNING)}">${escapeHtml(ATTACH_SCAN_WARNING)}</span>`);
      if (isImg && a.fromHistory && !a.b64) badges.push('<span class="att-tag info">기록에서 복원 · 이미지 원본 미저장</span>');
      if (a.warning && !a.scanned) badges.push(`<span class="att-tag info">${escapeHtml(a.warning)}</span>`);
      return `<div class="att-chip${proc ? ' is-processing' : ''}${isImg ? ' is-image' : ''}" data-id="${escapeHtml(a.id)}">
        <span class="att-ico" aria-hidden="true">${ico}</span>
        <div class="att-main">
          <div class="att-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</div>
          <div class="att-meta">${escapeHtml(attachMetaText(a))}</div>
          ${badges.length ? `<div class="att-badges">${badges.join('')}</div>` : ''}
        </div>
        <button type="button" class="att-x" data-att-remove="${escapeHtml(a.id)}" aria-label="${escapeHtml(a.name)} 첨부 제거" title="첨부 제거"${state.running ? ' disabled' : ''}>×</button>
      </div>`;
    }).join('');
  }
  if (el.attachHint) {
    const docChars = list.reduce((s, a) => s + (a && a.kind !== 'image' ? (a.chars || 0) : 0), 0);
    const origChars = list.reduce((s, a) => s + (a && a.rag && Number(a.rag.total) > 0 ? (Number(a.fullChars) || 0) : 0), 0);
    const bytes = attachmentPayloadBytes(list);
    el.attachHint.textContent = n
      ? `첨부 ${n}/${ATTACH_MAX_FILES}개 · 문서 텍스트 ${fmtNum(docChars)}자${origChars ? ` (원문 ${fmtNum(origChars)}자 중 핵심 구절 선별)` : ''} · 요청 크기 ${fmtBytes(bytes)}/${fmtBytes(ATTACH_PAYLOAD_MAX_BYTES)}`
      : `PDF·txt·md·csv·json · png·jpg·webp · 최대 5개 · 파일당 10MB · PDF 최대 ${ATTACH_PDF_MAX_PAGES}쪽 · 문서 8,000자 이하 전문 주입 · 초과 시 긴 문서 경량 RAG(핵심 구절 선별 · 합계 20,000자)`;
  }
  syncAttachUI();
}
function syncAttachUI() {
  const n = (state.attachments || []).length;
  if (el.btnAttach) {
    el.btnAttach.disabled = !!state.running;
    el.btnAttach.textContent = n ? `📎 파일·이미지 첨부 (${n}/${ATTACH_MAX_FILES})` : '📎 파일·이미지 첨부';
  }
  if (el.attachInput) el.attachInput.disabled = !!state.running || n >= ATTACH_MAX_FILES;
  if (el.attachBox) el.attachBox.classList.toggle('has-att', n > 0);
}
async function handleAttachFiles(fileList) {
  if (state.running) { toast('회의가 진행 중일 때는 첨부를 바꿀 수 없어요.'); return; }
  const files = Array.from(fileList || []);
  if (!files.length) return;
  setAttachMessage('');
  const errors = [];
  let added = 0;
  for (const file of files) {
    const guard = validateAttachmentFile(file, (state.attachments || []).length, 0);
    if (!guard.ok) { errors.push(`${file && file.name ? file.name : '파일'}: ${guard.error}`); continue; }
    const placeholder = {
      id: newAttachmentId(), name: String(file.name || 'file'), ext: guard.ext, kind: guard.kind,
      mime: String(file.type || ''), size: Number(file.size) || 0, status: 'processing', error: '',
      text: '', chars: 0, fullChars: 0, truncated: false, pages: 0, scanned: false, warning: '',
    };
    state.attachments.push(placeholder);
    renderAttachments();
    try {
      const att = await processAttachedFile(file, guard);
      const idx = state.attachments.indexOf(placeholder);
      if (idx < 0) continue;   // 변환 중 사용자가 제거함
      state.attachments.splice(idx, 1, att);
      applyAttachmentTextLimits(state.attachments);
      const pay = attachmentPayloadOk(state.attachments);
      if (!pay.ok) {
        const back = state.attachments.indexOf(att);
        if (back >= 0) state.attachments.splice(back, 1);
        applyAttachmentTextLimits(state.attachments);
        errors.push(`${att.name}: 첨부 합계가 ${fmtBytes(ATTACH_PAYLOAD_MAX_BYTES)}를 넘어 추가하지 않았어요(현재 ${fmtBytes(pay.bytes)}) — 더 작은 파일·이미지를 써 주세요.`);
      } else {
        added++;
      }
    } catch (err) {
      const idx = state.attachments.indexOf(placeholder);
      if (idx >= 0) state.attachments.splice(idx, 1);
      applyAttachmentTextLimits(state.attachments);
      errors.push(`${placeholder.name}: ${(err && err.message) ? err.message : '파일을 처리하지 못했어요.'}`);
    }
    renderAttachments();
  }
  applyAttachmentTextLimits(state.attachments);
  renderAttachments();
  syncEstimate();
  if (errors.length) setAttachMessage('⚠ ' + errors.join(' / '), 'warn');
  if (added) {
    const ragN = (state.attachments || []).filter(a => a.rag && Number(a.rag.total) > 0).length;
    const truncated = (state.attachments || []).some(a => a.truncated && !a.rag);
    toast(`📎 첨부 ${added}개 추가됨${ragN ? ` — 긴 문서 ${ragN}개는 주제 관련 핵심 구절 선별(🔎)` : (truncated ? ' — 일부 문서는 앞부분만 포함(글자 상한)' : '')}`, 2800);
  }
  if (el.attachInput) { try { el.attachInput.value = ''; } catch (e) { /* noop */ } }
}
function removeAttachment(id) {
  if (state.running) { toast('회의가 진행 중일 때는 첨부를 바꿀 수 없어요.'); return; }
  const i = (state.attachments || []).findIndex(a => a && a.id === id);
  if (i < 0) return;
  state.attachments.splice(i, 1);
  applyAttachmentTextLimits(state.attachments);
  renderAttachments();
  syncEstimate();
}
function clearAttachments() {
  state.attachments = [];
  renderAttachments();
  syncEstimate();
}
/* 3사 멀티모달 payload 빌더 (순수 함수 — 단위 테스트용) */
function buildOpenAIUserContent(userText, images) {
  const imgs = Array.isArray(images) ? images.filter(i => i && i.b64) : [];
  if (!imgs.length) return String(userText || '');
  return [{ type: 'text', text: String(userText || '') }, ...imgs.map(img => ({ type: 'image_url', image_url: { url: `data:${img.mime || 'image/jpeg'};base64,${img.b64}` } }))];
}
function buildAnthropicUserContent(userText, images) {
  const imgs = Array.isArray(images) ? images.filter(i => i && i.b64) : [];
  if (!imgs.length) return String(userText || '');
  return [...imgs.map(img => ({ type: 'image', source: { type: 'base64', media_type: img.mime || 'image/jpeg', data: img.b64 } })), { type: 'text', text: String(userText || '') }];
}
function buildGeminiUserParts(userText, images) {
  const imgs = Array.isArray(images) ? images.filter(i => i && i.b64) : [];
  const parts = [{ text: String(userText || '') }];
  imgs.forEach(img => parts.push({ inline_data: { mime_type: img.mime || 'image/jpeg', data: img.b64 } }));
  return parts;
}
function isImageRejectedDetail(detail) {
  return /image|inline_data|inlinedata|mime_type|mimeType|media_type|vision|multimodal/i.test(String(detail || ''));
}

/* ============================================================
   🧠 이전 결정·장기 기억 자동 참조 (v0.7)
   ------------------------------------------------------------
   · 보관함(IndexedDB)의 과거 회의에서 제목·주제·맥락·PM 결론·키워드를
     한국어/영문 토큰 + 최근성 가중치로 점수화해 상위 1~3건을 자동 추천.
   · 사용자는 자동 추천 칩의 ×로 제외하거나, '+ 이전 회의 선택' 모달에서
     보관함 회의를 검색해 직접 체크/해제(최대 3건)할 수 있다.
   · 선택된 1~3건은 [이전 회의 결정 기억] 블록(건당 ≤1,000자 · 합계 ≤3,000자)
     으로 모든 팀원(ChatGPT·Gemini·Claude)과 PM 프롬프트에 주입된다.
   · 서버·임베딩·유료 API 0원 (전부 브라우저 안에서 계산).
   ============================================================ */
function memoryOneLine(s, max) {
  const t = String(s == null ? '' : s).replace(/[#*`>_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const lim = Math.max(1, Number(max) || 200);
  return t.length > lim ? t.slice(0, lim - 1).trim() + '…' : t;
}
function memoryClipText(s, max) {
  const t = String(s == null ? '' : s).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const lim = Math.max(1, Number(max) || 1000);
  if (t.length <= lim) return t;
  return t.slice(0, lim - 1).trimEnd() + '…';
}
/* 토큰화 — 한국어/영문 단어 + 한국어 2-gram(조사·어미 변형 대웅) + 숫자, 불용어 제거 */
function memoryTokenize(text) {
  const s = String(text || '').toLowerCase().replace(/[^0-9a-z가-힣\s]+/g, ' ');
  const out = new Map();
  const add = (tok, w) => { if (!tok) return; out.set(tok, Math.max(out.get(tok) || 0, w)); };
  s.split(/\s+/).forEach(word => {
    if (!word || word.length < 2) return;
    if (MEMORY_STOPWORDS.has(word)) return;
    add(word, /^\d+$/.test(word) ? 1.5 : 2);
    if (/[가-힣]/.test(word) && word.length >= 3) {
      for (let i = 0; i < word.length - 1; i++) add(word.slice(i, i + 2), 1);
    }
  });
  return out;
}
/* 회의 1건의 검색 필드 — 제목·주제(×3) · PM 결론/추천안(×2) · 맥락(×1.4) · 키워드(×2) */
function memoryFieldMaps(rec) {
  const c = rec && rec.conclusion;
  const ctx = (rec && rec.context) || {};
  const titleText = [rec.title || '', rec.topic || ''].join(' ');
  const outcomeParts = [];
  if (c) {
    if (c.v === 2 && c.sections) outcomeParts.push(c.sections.rec || '', c.sections.survived || '', c.sections.unknowns || '');
    outcomeParts.push((c.summary || []).join(' '), (c.issues || []).join(' '), (c.actions || []).join(' '));
    if (!c.sections && c.raw) outcomeParts.push(String(c.raw).slice(0, 1200));
  }
  (rec.messages || []).forEach(m => { if (m && m.type === 'msg' && !m.typing && m.memberId === 'pm' && m.text) outcomeParts.push(String(m.text).slice(0, 800)); });
  const ctxText = [ctx.goal || '', ctx.budget || '', ctx.situation || '', String(ctx.refs || '').slice(0, 600)].join(' ');
  const kwText = Array.isArray(rec.keywords) ? rec.keywords.join(' ') : '';
  return [
    { w: 3, map: memoryTokenize(titleText) },
    { w: 2, map: memoryTokenize(outcomeParts.join(' ')) },
    { w: 1.4, map: memoryTokenize(ctxText) },
    { w: 2, map: memoryTokenize(kwText) },
  ];
}
/* 과거 회의 유사도 추천 (순수 함수) — 점수 = 토큰 일치 × 최근성 가중치(최근 30일 이내 최대 ×1.35) */
function recommendMeetings(query, records, opts = {}) {
  const qmap = memoryTokenize(query);
  if (!qmap.size) return [];
  const excludeId = opts.excludeId || null;
  const ex = new Set(Array.isArray(opts.excludeIds) ? opts.excludeIds : []);
  const limit = Math.max(1, Math.min(MEMORY_MAX_REFS, Number(opts.limit) || MEMORY_MAX_REFS));
  const now = (opts.now instanceof Date) ? opts.now.getTime() : (opts.now ? new Date(opts.now).getTime() : Date.now());
  const minScore = opts.minScore != null ? Number(opts.minScore) : MEMORY_MIN_SCORE;
  const scored = [];
  (records || []).forEach(rec => {
    if (!rec || !rec.id) return;
    if (rec.id === excludeId || ex.has(rec.id)) return;
    const fields = memoryFieldMaps(rec);
    let score = 0;
    qmap.forEach((qw, tok) => {
      let best = 0;
      fields.forEach(f => { if (f.map.has(tok)) best = Math.max(best, f.w); });
      if (best) score += qw * best;
    });
    if (score <= 0) return;
    const t = rec.createdAt ? new Date(rec.createdAt).getTime() : 0;
    const ageDays = (t && Number.isFinite(t)) ? Math.max(0, (now - t) / 86400000) : 3650;
    const recency = 1 + 0.35 * Math.exp(-ageDays / 30);
    const total = Math.round(score * recency * 100) / 100;
    if (total < minScore) return;
    scored.push({ id: rec.id, title: rec.topic || rec.title || '(제목 없음)', createdAt: rec.createdAt || '', score: total });
  });
  scored.sort((a, b) => (b.score - a.score) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return scored.slice(0, limit);
}
/* 결론에서 '최종 결정 · 핵심 근거 · 미해결' 발췌 (v2 5섹션 · 구버전 3섹션 · 결론 없음 모두 하위 호환) */
function memoryOutcomeOf(rec) {
  const c = rec ? rec.conclusion : null;
  if (c && c.v === 2 && c.sections) {
    return {
      decision: memoryOneLine(c.sections.rec, 420) || memoryOneLine((c.summary || []).join(' · '), 420),
      evidence: memoryOneLine(c.sections.survived, 240),
      open: memoryOneLine(c.sections.unknowns, 260) || memoryOneLine((c.issues || []).join(' · '), 260),
    };
  }
  if (c && (Array.isArray(c.summary) || c.raw)) {
    return {
      decision: memoryOneLine((c.summary || []).join(' · '), 420) || memoryOneLine(c.raw || '', 420),
      evidence: '',
      open: memoryOneLine((c.issues || []).join(' · '), 260),
    };
  }
  const msgs = ((rec && rec.messages) || []).filter(m => m && m.type === 'msg' && !m.typing && !m.error && m.text);
  const pm = msgs.slice().reverse().find(m => m.memberId === 'pm') || msgs[msgs.length - 1];
  return { decision: memoryOneLine(pm ? pm.text : '', 420), evidence: '', open: '' };
}
function memorySnippetOf(rec) {
  if (!rec) return '';
  const o = memoryOutcomeOf(rec);
  return memoryOneLine(o.decision || o.open || '', 160);
}
/* 과거 회의 1건 → 프롬프트 발췌 블록 (≤1,000자) */
function buildMemoryEntry(rec, index) {
  const date = rec.createdAt ? formatDateTime(rec.createdAt).slice(0, 10) : '';
  const title = memoryOneLine(rec.topic || rec.title || '(제목 없음)', 90);
  const o = memoryOutcomeOf(rec);
  const ctx = rec.context || {};
  const cons = [];
  if (String(ctx.goal || '').trim()) cons.push('목표 ' + memoryOneLine(ctx.goal, 90));
  if (String(ctx.budget || '').trim()) cons.push('제약 ' + memoryOneLine(ctx.budget, 90));
  if (String(ctx.situation || '').trim()) cons.push('상황 ' + memoryOneLine(ctx.situation, 70));
  const evidence = [o.evidence, cons.length ? cons.join(' / ') : ''].filter(Boolean).join(' / ');
  const lines = [`[${index}] 「${title}」${date ? ' (' + date + ')' : ''}`];
  lines.push(`- 주제: ${memoryOneLine(rec.topic || rec.title || '', 140)}`);
  lines.push(`- 최종 결정: ${o.decision || '결론 미저장'}`);
  if (evidence) lines.push(`- 핵심 근거/제약: ${memoryOneLine(evidence, 280)}`);
  if (o.open) lines.push(`- 미해결/추가 확인: ${memoryOneLine(o.open, 240)}`);
  let text = lines.join('\n');
  if (text.length > MEMORY_SNIPPET_MAX) text = memoryClipText(text, MEMORY_SNIPPET_MAX);
  return { id: rec.id, title, date, createdAt: rec.createdAt || '', text, snippet: memorySnippetOf(rec) };
}
/* 참조 회의 목록 → 발췌 엔트리 (건당 ≤1,000자 · 합계 ≤3,000자 가드 · 동일 ID 제외) */
function memoryEntriesFor(refs) {
  const out = [];
  const seen = new Set();
  let budget = MEMORY_BLOCK_MAX;
  for (const r of (refs || [])) {
    if (!r || !r.id || seen.has(r.id) || out.length >= MEMORY_MAX_REFS) continue;
    const rec = historyGet(r.id);
    if (!rec) continue;
    seen.add(r.id);
    const entry = buildMemoryEntry(rec, out.length + 1);
    if (budget < 80) break;
    if (entry.text.length > budget) entry.text = memoryClipText(entry.text, budget);
    budget -= entry.text.length;
    out.push(entry);
  }
  return out;
}
function memoryBlockFor(refs) {
  const entries = memoryEntriesFor(refs);
  if (!entries.length) return '';
  return `[이전 회의 결정 기억 — 보관함의 과거 회의 ${entries.length}건 발췌 · 확정 전제 아님]\n${entries.map(e => e.text).join('\n\n')}\n${MEMORY_RULES}`;
}
/* 현재 실행(또는 대기 중 입력)에 적용되는 참조 회의 목록 */
function runMemoryRefs() {
  if (state.run && Array.isArray(state.run.memoryRefs)) return state.run.memoryRefs;
  return activeMemoryRefs();
}
function runMemoryBlock() {
  if (state.run && state.run.memoryEnabled === false) return '';
  if (!state.run && state.memoryEnabled === false) return '';
  return memoryBlockFor(runMemoryRefs());
}
function memoryBlock() { return runMemoryBlock(); }
function runMemoryCount() { return (state.run && state.run.memoryEnabled === false) ? 0 : runMemoryRefs().length; }
function runMemoryTitles() {
  if (!runMemoryCount()) return '';
  return runMemoryRefs().map(r => r.title || '').filter(Boolean).join(' · ').slice(0, 240);
}
function memoryTokensFor(refs) {
  const list = refs === undefined ? runMemoryRefs() : refs;
  const block = memoryBlockFor(list);
  return block ? estimateTokens(block) : 0;
}
/* 참조 목록 → 보관함 레코드 저장용 경량 메타 [{id,title,createdAt,snippet}] (최대 3건) */
function memoryRefsForRecord(refs, opts = {}) {
  const out = [];
  const seen = new Set();
  const excludeId = opts.excludeId || null;
  (refs || []).forEach(r => {
    if (!r || !r.id || seen.has(r.id) || out.length >= MEMORY_MAX_REFS) return;
    if (excludeId && r.id === excludeId) return;
    const rec = historyGet(r.id);
    seen.add(r.id);
    const title = (rec && (rec.topic || rec.title)) || r.title || '(제목 없음)';
    out.push({
      id: r.id,
      title: memoryOneLine(title, 120),
      createdAt: (rec && rec.createdAt) || r.createdAt || '',
      snippet: rec ? memorySnippetOf(rec) : String(r.snippet || '').slice(0, 160),
    });
  });
  return out;
}
/* 수동 선택(state.memoryRefs) + 자동 추천(state.memoryAuto)을 합칩니다 (최대 3건 · 자기 자신 제외 · × 제외 반영) */
function activeMemoryRefs(opts = {}) {
  if (!opts.ignoreToggle && state.memoryEnabled === false) return [];
  const excludeId = (opts.excludeId !== undefined) ? opts.excludeId : state.activeRecordId;
  const excl = new Set(Array.isArray(state.memoryExcluded) ? state.memoryExcluded : []);
  if (excludeId) excl.add(excludeId);
  const out = [];
  const seen = new Set();
  const pushRef = (id, extra) => {
    if (!id || seen.has(id) || excl.has(id) || out.length >= MEMORY_MAX_REFS) return;
    const rec = historyGet(id);
    if (!rec) return;
    seen.add(id);
    out.push(Object.assign({ id: rec.id, title: rec.topic || rec.title || '(제목 없음)', createdAt: rec.createdAt || '' }, extra || {}));
  };
  (state.memoryRefs || []).forEach(r => pushRef(r && r.id, { auto: false }));
  (state.memoryAuto || []).forEach(a => pushRef(a && a.id, { auto: true, score: a.score }));
  return out;
}
function memoryQueryText() {
  const topic = el.topicInput ? String(el.topicInput.value || '') : '';
  const ctx = state.context || {};
  return [topic, ctx.goal || '', ctx.budget || '', ctx.situation || ''].join(' ');
}
/* 주제·맥락이 바뀔 때마다 자동 추천을 다시 계산 */
function refreshMemoryAuto() {
  if (state.memoryEnabled === false) { state.memoryAuto = []; renderMemoryUI(); if (el.estimateRow) syncEstimate(); return []; }
  state.memoryAuto = recommendMeetings(memoryQueryText(), history.records || [], { excludeId: state.activeRecordId, excludeIds: state.memoryExcluded });
  renderMemoryUI();
  if (el.estimateRow) syncEstimate();
  return state.memoryAuto;
}
function memoryChipHtml(r) {
  const rec = historyGet(r.id);
  const date = r.createdAt ? formatDateTime(r.createdAt).slice(0, 10) : '';
  const snip = rec ? memorySnippetOf(rec) : '';
  const tip = `${date ? date + ' · ' : ''}${snip || '이전 회의 결정'}`;
  const dis = state.running ? ' disabled' : '';
  return `<span class="mem-chip${r.auto ? ' is-auto' : ' is-manual'}" data-mem-id="${escapeHtml(r.id)}" title="${escapeHtml(tip)}">
      <span class="mem-chip-ico" aria-hidden="true">🧠</span>
      <span class="mem-chip-title">${escapeHtml(r.title)}</span>
      <span class="mem-chip-date">${escapeHtml(date)}${r.auto ? ' · 자동' : ' · 선택'}</span>
      <button type="button" class="mem-chip-x" data-mem-remove="${escapeHtml(r.id)}" aria-label="${escapeHtml(r.title)} 참조 제외"${dis}>×</button>
    </span>`;
}
function renderMemoryUI() {
  if (!el.memoryBox) return;
  const on = state.memoryEnabled !== false;
  const running = !!state.running;
  if (el.memoryToggle) { el.memoryToggle.checked = on; el.memoryToggle.disabled = running; }
  el.memoryBox.classList.toggle('is-off', !on);
  const total = (history.records || []).length;
  const refs = activeMemoryRefs();
  el.memoryBox.classList.toggle('has-mem', on && refs.length > 0);
  if (el.memoryHint) {
    el.memoryHint.textContent = on
      ? 'ON — 주제·맥락과 관련된 이전 회의 결정 1~3건을 보관함(IndexedDB)에서 찾아 모든 팀원·PM 프롬프트에 [이전 회의 결정 기억]으로 넣어요. (브라우저 안에서만 · 서버·임베딩 0원)'
      : 'OFF — 이전 회의 기억 없이 이번 주제만으로 진행해요.';
  }
  if (el.btnPickMemory) el.btnPickMemory.disabled = running || !on;
  if (el.memoryChips) {
    if (!on) el.memoryChips.innerHTML = '';
    else if (!total) el.memoryChips.innerHTML = '<span class="memory-msg">저장된 이전 회의 없음 — 첫 회의가 보관함에 저장되면 여기서 관련 결정을 자동으로 찾아 써요.</span>';
    else if (!refs.length) el.memoryChips.innerHTML = '<span class="memory-msg">관련 이전 회의 없음 — 「+ 이전 회의 선택」으로 보관함에서 직접 고를 수 있어요.</span>';
    else el.memoryChips.innerHTML = refs.map(r => memoryChipHtml(r)).join('');
  }
}
/* 자동 추천 칩 × → 제외 (중복 제외 방지) */
function removeMemoryRef(id) {
  if (!id) return;
  if (state.running) { toast('회의가 진행 중일 때는 참조 기억을 바꿀 수 없어요.'); return; }
  state.memoryRefs = (state.memoryRefs || []).filter(r => r && r.id !== id);
  if ((state.memoryExcluded || []).indexOf(id) < 0) state.memoryExcluded = (state.memoryExcluded || []).concat([id]);
  refreshMemoryAuto();
  syncEstimate();
}

/* ---------------- 🧠 이전 회의 선택 모달 ---------------- */
let memPick = { picked: [], excluded: [] };
function openMemoryPicker() {
  if (state.running) { toast('회의가 진행 중일 때는 참조 기억을 바꿀 수 없어요.'); return; }
  if (state.memoryEnabled === false) { toast('🧠 이전 결정 참조가 OFF예요 — 먼저 스위치를 켜 주세요.'); return; }
  memPick = { picked: activeMemoryRefs().map(r => r.id), excluded: (state.memoryExcluded || []).slice() };
  if (el.memPickSearch) el.memPickSearch.value = '';
  renderMemoryPickerList();
  showModal('memoryModal');
}
function memoryPickItemHtml(rec) {
  const id = rec.id;
  const on = memPick.picked.indexOf(id) >= 0;
  const full = !on && memPick.picked.length >= MEMORY_MAX_REFS;
  const dte = rec.createdAt ? formatDateTime(rec.createdAt).slice(0, 10) : '';
  const snip = memorySnippetOf(rec);
  const modeName = rec.mode && MODES[rec.mode] ? MODES[rec.mode].name : '';
  return `<label class="mem-pick-item${on ? ' is-on' : ''}${full ? ' is-full' : ''}" data-mem-pick="${escapeHtml(id)}">
      <input type="checkbox"${on ? ' checked' : ''}${full ? ' disabled' : ''} aria-label="${escapeHtml(rec.topic || rec.title || '회의')} 참조 선택">
      <span class="mem-pick-main">
        <b>${escapeHtml(rec.topic || rec.title || '(제목 없음)')}</b>
        <small>${escapeHtml(dte)} · ${rec.isDemo ? '데모 회의' : '실제 API'}${modeName ? ' · ' + escapeHtml(modeName) : ''}${(rec.referencedMeetings && rec.referencedMeetings.length) ? ' · 🧠 참조 ' + rec.referencedMeetings.length + '건' : ''}${snip ? ' — ' + escapeHtml(snip) : ''}</small>
      </span>
    </label>`;
}
function renderMemoryPickerList() {
  if (!el.memPickList) return;
  const all = history.records || [];
  const q = (el.memPickSearch ? el.memPickSearch.value : '').trim();
  const list = all.filter(rec => histMatchesQuery(rec, q));
  if (el.memPickHint) {
    el.memPickHint.textContent = `선택 ${memPick.picked.length}/${MEMORY_MAX_REFS}건 · 보관함 ${all.length}건${q ? ` · 검색 결과 ${list.length}건` : ''} — 체크한 회의의 결정·근거·미해결 사항이 프롬프트에 참고 기억으로 들어가요.`;
  }
  if (!all.length) {
    el.memPickList.innerHTML = '<div class="hist-empty"><div class="hist-empty-ico" aria-hidden="true">📚</div><b>저장된 회의가 아직 없어요</b><p>회의가 끝나면 보관함에 자동으로 저장되고, 여기서 고를 수 있어요.</p></div>';
    return;
  }
  if (!list.length) {
    el.memPickList.innerHTML = '<div class="hist-empty"><div class="hist-empty-ico" aria-hidden="true">🔍</div><b>검색 결과가 없어요</b><p>다른 검색어로 찾아보세요.</p></div>';
    return;
  }
  el.memPickList.innerHTML = list.map(rec => memoryPickItemHtml(rec)).join('');
}
function toggleMemoryPick(id) {
  if (!id) return;
  const i = memPick.picked.indexOf(id);
  if (i >= 0) {
    memPick.picked.splice(i, 1);
    if (memPick.excluded.indexOf(id) < 0) memPick.excluded.push(id);
  } else {
    if (memPick.picked.length >= MEMORY_MAX_REFS) {
      toast(`이전 회의는 최대 ${MEMORY_MAX_REFS}건까지 참조할 수 있어요.`);
      renderMemoryPickerList();
      return;
    }
    memPick.picked.push(id);
    memPick.excluded = memPick.excluded.filter(x => x !== id);
  }
  renderMemoryPickerList();
}
function applyMemoryPick() {
  const next = [];
  memPick.picked.forEach(id => {
    const rec = historyGet(id);
    if (rec) next.push({ id: rec.id, title: rec.topic || rec.title || '(제목 없음)', createdAt: rec.createdAt || '' });
  });
  state.memoryRefs = next.slice(0, MEMORY_MAX_REFS);
  state.memoryExcluded = memPick.excluded.slice();
  closeModal('memoryModal');
  refreshMemoryAuto();
  syncEstimate();
  toast(next.length ? `🧠 이전 결정 ${next.length}건을 참조 기억으로 세팅했어요` : '🧠 참조할 이전 결정을 비웠어요');
}

/* ---------------- 🧠 결론 카드의 '이전 결정 참조' 표시 + '이 결정 이어서 새 회의' ---------------- */
function conclusionMemoryHtml(c) {
  const activeId = state.activeRecordId;
  const refsFromConc = (c && Array.isArray(c.referencedMeetings)) ? c.referencedMeetings : [];
  const refs = refsFromConc.length ? refsFromConc : memoryRefsForRecord((state.run && Array.isArray(state.run.memoryRefs)) ? state.run.memoryRefs : []);
  if (!refs.length && !activeId) return '';
  const chips = refs.map((r, i) => {
    const dte = r.createdAt ? formatDateTime(r.createdAt).slice(0, 10) : '';
    return `<span class="mem-ref-chip" title="${escapeHtml((dte ? dte + ' · ' : '') + (r.snippet || '이전 회의 결정'))}"><span class="src-no mem-no">${i + 1}</span><span class="src-title">${escapeHtml(r.title || '(제목 없음)')}</span>${dte ? `<small>${escapeHtml(dte)}</small>` : ''}</span>`;
  }).join('');
  const contBtn = activeId
    ? `<button type="button" class="btn ghost sm mem-continue" data-act="continue-memory" title="이 회의의 최종 결정을 참조 기억 1번으로 세팅하고 새 주제를 입력해 새 회의를 시작해요">🧠 이 결정 이어서 새 회의</button>`
    : '';
  return `<div class="conc-memory">
      ${refs.length ? `<div class="conc-memory-head"><span class="conc-memory-label">🧠 이전 결정 ${refs.length}건 참조</span><div class="mem-ref-chips">${chips}</div></div>` : ''}
      ${contBtn ? `<div class="conc-memory-actions">${contBtn}</div>` : ''}
    </div>`;
}
/* 보관함에서 연 회의의 결정을 참조 기억 1번으로 세팅 → 새 회의용 주제 입력으로 포커스 */
function startNewFromDecision(id) {
  if (state.running) { toast('회의가 진행 중일 때는 이어갈 수 없어요.'); return; }
  const rec = id ? historyGet(id) : null;
  if (!rec) { toast('회의 기록을 찾지 못했어요.'); return; }
  state.messages = [];
  state.conclusion = null;
  state.checkedActions = new Set();
  state.run = null;
  state.activeRecordId = null;
  state.status = 'idle';
  state.continuation = null;
  syncContinuationUI();
  state.memoryEnabled = true;
  state.memoryRefs = [{ id: rec.id, title: rec.topic || rec.title || '(제목 없음)', createdAt: rec.createdAt || '' }];
  state.memoryExcluded = (state.memoryExcluded || []).filter(x => x !== rec.id);
  saveState();
  renderTimeline();
  renderConclusion();
  updateRunButtons();
  refreshMemoryAuto();
  syncEstimate();
  closeModal('historyBackdrop');
  toast(`🧠 「${rec.topic || rec.title}」 결정을 참조 기억 1번으로 세팅했어요 — 새 주제를 입력하고 회의를 시작하세요`, 3600);
  requestAnimationFrame(() => {
    if (isNarrow()) scrollIntoViewWithBar(el.topicInput); else { try { el.topicInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* noop */ } }
    try { el.topicInput.focus(); el.topicInput.select(); } catch (e) { /* noop */ }
  });
}

/* 🧠 답변 깊이 토글 UI 동기화 */
function syncDepthUI() {
  const D = depthMode(state.depth);
  document.querySelectorAll('#depthChips .depth-chip').forEach(btn => {
    const on = btn.dataset.depth === D.id;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.disabled = !!state.running;
  });
  if (el.depthHint) {
    el.depthHint.innerHTML = `<b>${D.icon} ${D.name}</b> — ${escapeHtml(D.hint)}`;
  }
}
/* 🌐 실시간 웹검색 토글 UI 동기화 */
function syncWebSearchUI() {
  if (el.webSearchToggle) el.webSearchToggle.checked = !!state.webSearch;
  if (el.costWebSearchToggle) el.costWebSearchToggle.checked = !!state.webSearch;
  if (el.webSearchHint) {
    el.webSearchHint.textContent = state.webSearch
      ? 'ON — Gemini가 Google 검색으로 최신 사실·가격·날짜·경쟁사를 확인하고 출처 링크를 말풍선·결론 카드에 붙여요. 그 출처를 ChatGPT·Claude·PM에게도 그대로 전달해요.'
      : 'OFF — 웹검색 없이 모델 지식만으로 답해요 (출처 없음).';
  }
}

/* ---------------- 📚 보관함 UI ---------------- */
async function openHistory() {
  try { await historyReload(); } catch (e) { /* noop */ }
  renderHistoryBadge();
  updateDriveStatusUI();
  syncHistoryOptions();
  renderHistoryList();
  showModal('historyBackdrop');
}
function syncHistoryOptions() {
  if (el.histAutoSaveDemo) el.histAutoSaveDemo.checked = !!state.autoSaveDemo;
}
function histMatchesQuery(rec, q) {
  if (!q) return true;
  const c = rec.conclusion;
  const hay = [
    rec.title || '', rec.topic || '',
    (rec.messages || []).filter(m => m.type === 'msg' && m.text).map(m => `${m.name || ''} ${m.text}`).join(' '),
    (rec.messages || []).filter(m => m.type === 'notice' && m.text).map(m => m.text).join(' '),
    c ? [].concat(c.summary || [], c.issues || [], c.actions || [], [c.raw || '']).join(' ') : '',
    (rec.participants || []).map(p => `${p.name || ''} ${p.role || ''}`).join(' '),
    (rec.sources || []).map(s => `${s.title || ''} ${s.url || ''}`).join(' '),
    (rec.attachments || []).map(a => `${a.name || ''} ${a.summary || ''} ${a.text || ''}`).join(' '),
    (rec.referencedMeetings || []).map(r => `${r.title || ''} ${r.snippet || ''}`).join(' '),
  ].join('\n').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(tok => hay.includes(tok));
}
/* v0.9 — 기록 카드의 드라이브 실패 배지 문구 (실패 사유 코드 → 사람이 읽는 문구) */
function driveRecordErrorInfo(code) {
  const c = String(code || '');
  if (c === 'reauth') return { label: '⚠️ 로컬 저장 완료 · 드라이브 재연결 필요', title: '로컬 보관함에는 저장됐어요. 상단 「드라이브 재연결 필요」 배지나 ☁️ 드라이브 설정에서 다시 연결해 주세요.' };
  if (DRIVE_FAIL[c]) {
    const f = DRIVE_FAIL[c];
    return { label: '⚠️ 로컬 저장 완료 · ' + f.badge.replace(/^⚠️\s*/, ''), title: f.short + ' — ' + f.hint + ' (로컬 보관함에는 저장됐어요)' };
  }
  return { label: '⚠️ 드라이브 업로드 실패 · 로컬 저장됨', title: c || '드라이브 업로드 실패' };
}
function driveBadgeHtml(rec) {
  if (rec.driveFileId) {
    const when = rec.driveSyncedAt ? ` · ${formatDateTime(rec.driveSyncedAt)}` : '';
    return `<span class="badge drive on" title="Google 드라이브 저장됨${escapeHtml(when)}">☁️ 드라이브 저장됨</span>`;
  }
  if (rec.driveError) {
    const info = driveRecordErrorInfo(rec.driveError);
    return `<span class="badge drive warn" title="${escapeHtml(info.title)}">${escapeHtml(info.label)}</span>`;
  }
  return `<span class="badge drive off" title="이 브라우저 보관함에만 저장됨 (드라이브 미동기화)">로컬 전용</span>`;
}
function historyCardHtml(rec) {
  const modeName = (MODES[rec.mode] && MODES[rec.mode].name) || rec.mode || '-';
  const rc = (rec.mode === 'debate3' && rec.rebRounds) ? ` · 반박 ${rec.rebRounds}회` : '';
  const names = (rec.participants || []).map(p => p.name).filter(Boolean);
  const tok = rec.tokens || {};
  const cost = rec.isDemo
    ? `${fmtKrwWon(rec.costKrw || 0)} (데모 · 과금 0)`
    : fmtKrwWon(rec.costKrw || 0);
  let snippet = '';
  const c = rec.conclusion;
  if (c && Array.isArray(c.summary) && c.summary.length) snippet = c.summary.slice(0, 2).join(' · ');
  else {
    const first = (rec.messages || []).find(m => m.type === 'msg' && m.text && !m.error);
    snippet = first ? String(first.text).replace(/[#*`>\-]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  }
  if (snippet.length > 150) snippet = snippet.slice(0, 150) + '…';
  const safeUrl = /^https:\/\//i.test(String(rec.driveUrl || '')) ? rec.driveUrl : '';
  const title = rec.topic || rec.title || '(제목 없음)';
  return `<article class="hist-card${rec.isDemo ? ' is-demo' : ''}" data-id="${escapeHtml(rec.id)}">
    <div class="hist-card-top">
      <div class="hist-card-title">${escapeHtml(title)}</div>
      <div class="hist-card-badges">
        <span class="badge ${rec.isDemo ? 'demo' : 'live'}">${rec.isDemo ? '데모 회의' : '실제 API'}</span>
        ${(rec.sources && rec.sources.length) ? `<span class="badge web" title="이 회의에서 확보한 참고 출처 ${rec.sources.length}개">🌐 출처 ${rec.sources.length}</span>` : ''}
        ${(rec.attachments && rec.attachments.length) ? `<span class="badge att" title="첨부 자료: ${escapeHtml((rec.attachments || []).map(a => a.name).join(', ').slice(0, 120))}">📎 첨부 ${rec.attachments.length}</span>` : ''}
        ${(rec.referencedMeetings && rec.referencedMeetings.length) ? `<span class="badge mem" title="참조한 이전 결정: ${escapeHtml((rec.referencedMeetings || []).map(r => r.title).join(', ').slice(0, 120))}">🧠 참조 ${rec.referencedMeetings.length}</span>` : ''}
        ${rec.status === 'stopped' ? '<span class="badge stopped">중단됨</span>' : ''}
        ${driveBadgeHtml(rec)}
      </div>
    </div>
    <div class="hist-meta">
      <span>📅 ${escapeHtml(formatDateTime(rec.createdAt))}</span>
      <span>🧭 ${escapeHtml(modeName)}${escapeHtml(rc)}</span>
      ${names.length ? `<span>👥 ${escapeHtml(names.join(' · '))}</span>` : ''}
      <span>💰 ${escapeHtml(cost)}</span>
      <span>📊 ${fmtNum(tok.total || 0)} tok</span>
    </div>
    ${snippet ? `<div class="hist-snippet">${inlineMd(escapeHtml(snippet))}</div>` : ''}
    <div class="hist-actions">
      <button type="button" class="btn primary sm" data-act="open">열기</button>
      <button type="button" class="btn ghost sm" data-act="continue" title="이 회의의 핵심 결론·쟁점을 다음 회의 입력 컨텍스트로 첨부">↩ 이어서 새 회의</button>
      ${safeUrl
        ? `<a class="btn ghost sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-act="drive-open">☁️ 드라이브에서 열기</a>`
        : '<button type="button" class="btn ghost sm" data-act="upload">☁️ 드라이브 올리기</button>'}
      <button type="button" class="btn danger sm" data-act="delete">삭제</button>
    </div>
  </article>`;
}
function renderHistoryList() {
  if (!el.histList) return;
  const q = (el.histSearch.value || '').trim();
  const modeF = el.histModeFilter.value || 'all';
  const kindF = el.histKindFilter.value || 'all';
  const sort = el.histSort.value || 'new';
  const all = history.records || [];
  let list = all.filter(rec => {
    if (modeF !== 'all' && rec.mode !== modeF) return false;
    if (kindF === 'real' && rec.isDemo) return false;
    if (kindF === 'demo' && !rec.isDemo) return false;
    return histMatchesQuery(rec, q);
  });
  list = list.slice().sort((a, b) => {
    const c = String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    return sort === 'old' ? c : -c;
  });
  if (el.histTotalTag) el.histTotalTag.textContent = `${all.length}건`;
  if (el.histFoot) {
    el.histFoot.textContent = all.length
      ? `표시 ${list.length}건 / 전체 ${all.length}건 · 저장소: ${history.mode === 'idb' ? 'IndexedDB (ai-team-room-db · meetings)' : '메모리(임시 — 새로고침 시 사라짐)'} · 자동 저장 ${state.autoSaveDemo ? 'ON (데모 포함)' : 'ON (데모 제외)'}`
      : (history.mode === 'idb' ? '저장소: IndexedDB (ai-team-room-db · meetings)' : '저장소: 메모리(임시 — 새로고침 시 사라짐)');
  }
  if (!all.length) {
    el.histList.innerHTML = `<div class="hist-empty"><div class="hist-empty-ico" aria-hidden="true">📚</div><b>저장된 회의가 아직 없어요</b><p>회의가 끝나면(데모 포함) 이 보관함에 자동으로 저장돼요.<br>주제를 정하고 <b>데모 모의 회의 시작</b>을 눌러 보세요.</p></div>`;
    return;
  }
  if (!list.length) {
    el.histList.innerHTML = `<div class="hist-empty"><div class="hist-empty-ico" aria-hidden="true">🔍</div><b>조건에 맞는 회의가 없어요</b><p>검색어나 필터를 바꿔 보세요.</p></div>`;
    return;
  }
  el.histList.innerHTML = list.map(rec => historyCardHtml(rec)).join('');
}
function onHistoryListClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'drive-open') return; // <a> 링크가 새 탭으로 열림
  const card = btn.closest('.hist-card');
  const id = card && card.dataset.id;
  if (!id) return;
  if (btn.dataset.act === 'open') openRecordFromHistory(id);
  else if (btn.dataset.act === 'continue') startContinuationFromRecord(id);
  else if (btn.dataset.act === 'upload') uploadRecordToDrive(id, { manual: true });
  else if (btn.dataset.act === 'delete') deleteRecordWithConfirm(id);
}
function openRecordFromHistory(id) {
  const rec = historyGet(id);
  if (!rec) { toast('회의 기록을 찾지 못했어요.'); return; }
  if (state.running) { toast('회의가 진행 중일 때는 기록을 열 수 없어요.'); return; }
  state.messages = JSON.parse(JSON.stringify(rec.messages || []));
  state.conclusion = rec.conclusion ? JSON.parse(JSON.stringify(rec.conclusion)) : null;
  state.checkedActions = new Set(rec.checkedActions || []);
  state.status = rec.status === 'stopped' ? 'stopped' : 'done';
  state.activeRecordId = rec.id;
  state.continuation = null;
  syncContinuationUI();
  const memRefs = (Array.isArray(rec.referencedMeetings) ? rec.referencedMeetings : []).slice(0, MEMORY_MAX_REFS).map(r => ({ id: r.id, title: r.title || '', createdAt: r.createdAt || '' }));
  state.run = {
    topic: rec.topic, mode: rec.mode, kind: rec.isDemo ? 'demo' : 'real',
    startedAt: new Date(rec.createdAt), compact: rec.compact !== false, lensMix: rec.lensMix !== false,
    depth: DEPTH_MODES[rec.depth] ? rec.depth : null,
    webSearch: rec.webSearch === true,
    context: rec.context ? JSON.parse(JSON.stringify(rec.context)) : null,
    rebutCount: rec.mode === 'debate3' ? clampRebutt(rec.rebRounds || 1) : null,
    participants: rec.participants || [], historyId: rec.id, fromHistory: true,
    continuation: null,
    memoryRefs: memRefs, memoryEnabled: state.memoryEnabled !== false,
  };
  if (MODES[rec.mode]) state.mode = rec.mode;
  if (rec.mode === 'debate3' && rec.rebRounds) state.rebutCount = clampRebutt(rec.rebRounds);
  // 🧠 참조한 이전 결정 복원 (예전 기록에는 없으면 빈 목록)
  state.memoryRefs = memRefs.map(r => ({ id: r.id, title: r.title, createdAt: r.createdAt }));
  state.memoryExcluded = [];
  // 저장된 배경·제약·참고 자료 복원 (예전 기록에는 없으므로 그때는 비움 · 내부에서 자동 추천 재계산)
  setContextInputs(rec.context || null);
  // 📎 첨부 메타·텍스트 추출본 복원 (예전 기록에는 없으면 빈 목록으로)
  state.attachments = (rec.attachments || []).map(normalizeAttachmentRecord).filter(Boolean);
  applyAttachmentTextLimits(state.attachments);
  renderAttachments();
  el.topicInput.value = rec.topic || '';
  updateRoomModeLabel();
  syncRebutUI();
  syncDepthUI();
  syncEstimate();
  renderTimeline();
  renderConclusion();
  updateRunButtons();
  if (el.timeline) el.timeline.scrollTop = 0;
  closeModal('historyBackdrop');
  toast(`📚 저장된 회의를 열었어요 — ${rec.topic || rec.title}`, 2800);
  if (isNarrow()) requestAnimationFrame(() => scrollIntoViewWithBar(el.roomCard));
}
function startContinuationFromRecord(id) {
  const rec = historyGet(id);
  if (!rec) { toast('회의 기록을 찾지 못했어요.'); return; }
  if (state.running) { toast('회의가 진행 중일 때는 이어갈 수 없어요.'); return; }
  const c = rec.conclusion || {};
  state.continuation = {
    id: rec.id, title: rec.topic || rec.title || '(제목 없음)',
    summary: (c.summary || []).slice(0, 8),
    issues: (c.issues || []).slice(0, 8),
    actions: (c.actions || []).slice(0, 8),
    at: rec.createdAt,
  };
  syncContinuationUI();
  el.topicInput.value = rec.topic || rec.title || '';
  closeModal('historyBackdrop');
  toast('↩ 이전 회의의 핵심 결론·쟁점을 다음 회의에 자동 첨부했어요', 3200);
  requestAnimationFrame(() => {
    if (isNarrow()) scrollIntoViewWithBar(el.topicInput); else el.topicInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    try { el.topicInput.focus(); el.topicInput.select(); } catch (e) { /* noop */ }
  });
}
async function deleteRecordWithConfirm(id) {
  const rec = historyGet(id);
  if (!rec) return;
  const driveNote = rec.driveFileId ? '\n(드라이브에 올라간 파일은 Google 드라이브에서 직접 삭제해 주세요.)' : '';
  const ok = window.confirm(`이 회의 기록을 보관함에서 삭제할까요?\n\n「${rec.topic || rec.title}」 (${formatDateTime(rec.createdAt)})${driveNote}`);
  if (!ok) return;
  await historyRemove(id);
  if (state.activeRecordId === id) state.activeRecordId = null;
  if (typeof updateDriveStatusUI === 'function') updateDriveStatusUI();
  renderHistoryList();
  toast('🗑 회의 기록을 삭제했어요');
}

/* ---------------- 백업 · 복원 · 전체 MD 묶음 ---------------- */
function stampForFile(d = new Date()) {
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function downloadBlob(text, filename, type) {
  const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function downloadBackupJson() {
  if (!history.records.length) { toast('백업할 회의 기록이 없어요.'); return; }
  const payload = { app: 'ai-team-room', kind: 'meeting-history-backup', version: 1, exportedAt: new Date().toISOString(), count: history.records.length, meetings: history.records };
  downloadBlob(JSON.stringify(payload, null, 2), `ai-team-room-history-${stampForFile()}.json`, 'application/json;charset=utf-8');
  toast(`⬇ 회의 기록 ${history.records.length}건을 JSON으로 백업했어요`, 2800);
}
function downloadAllMarkdown() {
  if (!history.records.length) { toast('내려받을 회의 기록이 없어요.'); return; }
  const sorted = history.records.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const parts = sorted.map((r, i) => `<!-- ===== ${i + 1}. ${String(r.topic || r.title || '').replace(/--+>/g, '')} (${formatDateTime(r.createdAt)}) ===== -->\n\n${r.markdown || markdownForRecord(r)}`);
  const md = `# 📚 AI 팀 회의실 — 전체 회의록 묶음 (${sorted.length}건)\n\n- 내려받은 시각: ${formatDateTime(new Date())}\n\n---\n\n` + parts.join('\n\n---\n\n') + '\n';
  downloadBlob(md, `ai-team-room-all-meetings-${stampForFile()}.md`, 'text/markdown;charset=utf-8');
  toast(`⬇ 회의록 ${sorted.length}건을 하나의 .md로 저장했어요`, 2800);
}
function normalizeImportedConclusion(c) {
  if (!c || typeof c !== 'object') return null;
  const out = Object.assign({}, c);
  if (out.sources != null) out.sources = sanitizeSources(out.sources);
  return out;
}
function normalizeImportedRecord(raw) {
  const now = new Date().toISOString();
  const validDate = v => { const d = new Date(v); return isNaN(d.getTime()) ? now : d.toISOString(); };
  const topic = String(raw.topic || raw.title || '(제목 없음)');
  const rec = {
    id: String(raw.id),
    createdAt: validDate(raw.createdAt),
    updatedAt: now,
    endedAt: raw.endedAt ? validDate(raw.endedAt) : validDate(raw.createdAt),
    title: topic,
    topic,
    mode: MODES[raw.mode] ? raw.mode : 'relay',
    rebRounds: (raw.rebRounds != null && Number.isFinite(Number(raw.rebRounds))) ? clampRebutt(raw.rebRounds) : null,
    participants: Array.isArray(raw.participants) ? raw.participants.filter(p => p && p.name).map(p => ({ id: String(p.id || ''), name: String(p.name), role: String(p.role || '팀원'), model: String(p.model || ''), modelName: String(p.modelName || ''), lens: p.lens ? String(p.lens) : null })) : [],
    isDemo: raw.isDemo !== false,
    tokens: (raw.tokens && typeof raw.tokens === 'object')
      ? { in: Number(raw.tokens.in) || 0, out: Number(raw.tokens.out) || 0, total: Number(raw.tokens.total) || 0, inFull: Number(raw.tokens.inFull) || 0 }
      : { in: 0, out: 0, total: 0, inFull: 0 },
    costKrw: Number(raw.costKrw) || 0,
    costUsd: Number(raw.costUsd) || 0,
    status: raw.status === 'stopped' ? 'stopped' : 'done',
    compact: raw.compact !== false,
    lensMix: raw.lensMix !== false,
    depth: (typeof raw.depth === 'string' && DEPTH_MODES[raw.depth]) ? raw.depth : null,
    webSearch: typeof raw.webSearch === 'boolean' ? raw.webSearch : null,
    context: (raw.context && typeof raw.context === 'object') ? {
      goal: String(raw.context.goal || '').slice(0, CTX_MAX.goal),
      budget: String(raw.context.budget || '').slice(0, CTX_MAX.budget),
      situation: String(raw.context.situation || '').slice(0, CTX_MAX.situation),
      refs: String(raw.context.refs || '').slice(0, CTX_MAX.refs),
    } : null,
    attachments: Array.isArray(raw.attachments) ? raw.attachments.map(normalizeAttachmentRecord).filter(Boolean) : [],
    referencedMeetings: Array.isArray(raw.referencedMeetings) ? raw.referencedMeetings.filter(r => r && typeof r === 'object' && r.id).slice(0, MEMORY_MAX_REFS).map(r => ({
      id: String(r.id),
      title: String(r.title || r.topic || '(제목 없음)').slice(0, 140),
      createdAt: r.createdAt ? validDate(r.createdAt) : '',
      snippet: String(r.snippet || '').slice(0, 200),
    })) : [],
    messages: Array.isArray(raw.messages) ? raw.messages.filter(m => m && typeof m === 'object' && m.type).map(m => {
      const c = Object.assign({}, m);
      if (c.sources != null) c.sources = sanitizeSources(c.sources);
      if (Array.isArray(c.webSearchQueries)) c.webSearchQueries = normalizeQueries(c.webSearchQueries);
      return c;
    }) : [],
    conclusion: normalizeImportedConclusion(raw.conclusion),
    checkedActions: Array.isArray(raw.checkedActions) ? raw.checkedActions.map(Number).filter(Number.isFinite) : [],
    markdown: typeof raw.markdown === 'string' ? raw.markdown : '',
    driveFileId: raw.driveFileId ? String(raw.driveFileId) : null,
    driveUrl: /^https:\/\//i.test(String(raw.driveUrl || '')) ? String(raw.driveUrl) : null,
    driveSyncedAt: raw.driveSyncedAt ? validDate(raw.driveSyncedAt) : null,
    driveFormat: raw.driveFormat === 'md' ? 'md' : (raw.driveFormat === 'gdoc' ? 'gdoc' : null),
    driveError: typeof raw.driveError === 'string' ? raw.driveError : null,
    continuedFrom: (raw.continuedFrom && raw.continuedFrom.title) ? { id: String(raw.continuedFrom.id || ''), title: String(raw.continuedFrom.title) } : null,
  };
  rec.sources = sanitizeSources([...(Array.isArray(raw.sources) ? raw.sources : []), ...collectSources(rec.messages, rec.conclusion)]);
  if (!rec.markdown) rec.markdown = markdownForRecord(rec);
  return rec;
}
async function restoreHistoryJson(file) {
  let text = '';
  try { text = await file.text(); } catch (e) { toast('⚠️ 파일을 읽지 못했어요.'); return; }
  let data;
  try { data = JSON.parse(text); } catch (e) { toast('⚠️ JSON 파일을 읽지 못했어요 — 올바른 백업 파일인지 확인해 주세요.', 3200); return; }
  const incoming = Array.isArray(data) ? data : (data && Array.isArray(data.meetings) ? data.meetings : null);
  if (!incoming) { toast('⚠️ 백업 형식이 아니에요 (meetings 배열이 없어요).', 3200); return; }
  let added = 0, merged = 0, skipped = 0;
  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object' || !raw.id || (!raw.topic && !raw.title) || !Array.isArray(raw.messages)) { skipped++; continue; }
    const existing = historyGet(String(raw.id));
    if (existing) {
      // 중복 id 병합 — 기존 내용은 유지하고 비어 있는 필드만 채움
      let changed = false;
      ['conclusion', 'markdown', 'sources', 'webSearch', 'attachments', 'referencedMeetings', 'driveFileId', 'driveUrl', 'driveSyncedAt', 'driveFormat'].forEach(k => {
        if (!existing[k] && raw[k] != null && raw[k] !== '') {
          if (k === 'sources') existing[k] = sanitizeSources(raw[k]);
          else if (k === 'webSearch') existing[k] = raw[k] === true;
          else if (k === 'attachments') existing[k] = Array.isArray(raw[k]) ? raw[k].map(normalizeAttachmentRecord).filter(Boolean) : [];
          else if (k === 'referencedMeetings') existing[k] = Array.isArray(raw[k]) ? raw[k].filter(r => r && r.id).slice(0, MEMORY_MAX_REFS).map(r => ({ id: String(r.id), title: String(r.title || '').slice(0, 140), createdAt: r.createdAt ? String(r.createdAt) : '', snippet: String(r.snippet || '').slice(0, 200) })) : [];
          else existing[k] = (k === 'driveUrl') ? (/^https:\/\//i.test(String(raw[k])) ? String(raw[k]) : null) : raw[k];
          if (existing[k]) changed = true;
        }
      });
      if (changed) { existing.updatedAt = new Date().toISOString(); await historyPut(existing); }
      merged++;
      continue;
    }
    const rec = normalizeImportedRecord(raw);
    await historyPut(rec);
    added++;
  }
  await historyReload();
  renderHistoryBadge();
  renderHistoryList();
  if (typeof updateDriveStatusUI === 'function') updateDriveStatusUI();
  toast(`⬆ JSON 복원 완료 — 추가 ${added}건 · 중복 id 병합 ${merged}건${skipped ? ` · 건너뜀 ${skipped}건` : ''}`, 3800);
}

/* ============================================================
   ☁️ Google 드라이브 자동 저장 (GIS tokenClient + Drive API v3) — v0.9
   ------------------------------------------------------------
   · scope: https://www.googleapis.com/auth/drive.file (최소 권한)
     — 이 앱이 직접 만든 파일·폴더만 접근 (기존 드라이브 파일 열람 불가)
   · Client ID는 localStorage, access token은 메모리에만 보관합니다.
   · 외부 백엔드 없음 · 코드에 하드코딩된 키 없음.
   · v0.9 — 자동 저장(배경) 경로에서는 절대 OAuth 팝업/새 탭을 열지 않습니다.
     토큰 만료·미연결·설정 오류(invalid_client)·네트워크·권한 부족을 조용히
     구분해 상단/보관함/설정에 `⚠️ 드라이브 재연결 필요` 배지만 띄우고,
     사용자가 배지·버튼을 직접 눌렀을 때만 Google 로그인 창을 엽니다.
     실패한 회의는 IndexedDB에 그대로 남고, 재연결 시 밀린 기록을 이어서 전송합니다.
   ============================================================ */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_FOLDER_NAME = 'AI 팀 회의실 기록';
const DRIVE_LS_KEY = 'aiTeamRoom.drive.v1';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const DOC_MIME = 'application/vnd.google-apps.document';
const MD_MIME = 'text/markdown';
const DRIVE_CLIENT_ID_RE = /^[0-9a-zA-Z_-]+\.apps\.googleusercontent\.com$/;
/* v0.9 — 실패 사유 구분 (코드 → 배지 문구 · 짧은 설명 · 다음 행동) */
const DRIVE_FAIL = {
  reauth: { icon: '⚠️', badge: '⚠️ 드라이브 재연결 필요', short: 'Google 드라이브 로그인(토큰)이 만료됐어요', action: 'reconnect',
    hint: '「재연결」을 누르면 Google 로그인 창이 열리고, 로그인하면 밀린 미동기화 회의록이 이어서 전송돼요.' },
  not_connected: { icon: '⚠️', badge: '⚠️ 드라이브 미연결', short: 'Google 드라이브에 아직 연결되지 않았어요', action: 'reconnect',
    hint: '「재연결」을 눌러 Google 로그인을 마치면 이후 회의록이 자동 저장돼요.' },
  no_client: { icon: '⚠️', badge: '⚠️ 드라이브 설정 필요', short: 'Google OAuth Client ID가 설정되지 않았어요', action: 'settings',
    hint: '☁️ 드라이브 설정에서 OAuth Client ID를 붙여넣고 저장해 주세요.' },
  client_config: { icon: '⚠️', badge: '⚠️ 드라이브 설정 확인 필요 (invalid_client)', short: 'OAuth Client ID 또는 승인된 JavaScript 원본이 맞지 않아요 (invalid_client)', action: 'settings',
    hint: '☁️ 드라이브 설정에서 Client ID와 승인된 JavaScript 원본(https://dct202020-bit.github.io)을 확인한 뒤 다시 연결해 주세요.' },
  permission: { icon: '⚠️', badge: '⚠️ 드라이브 권한 부족', short: '드라이브 권한이 부족해요 (Drive API 사용 설정 · drive.file 동의 확인)', action: 'reconnect',
    hint: 'Google Cloud에서 Google Drive API 사용 설정과 drive.file 권한 동의를 확인해 주세요.' },
  network: { icon: '⚠️', badge: '⚠️ 드라이브 네트워크 오류', short: '드라이브에 연결하지 못했어요 (네트워크 오류)', action: 'retry',
    hint: '네트워크·광고 차단 설정을 확인한 뒤 다시 시도해 주세요 — 기록은 로컬에 안전하게 저장돼 있어요.' },
  script: { icon: '⚠️', badge: '⚠️ 드라이브 로그인 스크립트 로드 실패', short: 'Google 로그인 스크립트를 불러오지 못했어요', action: 'retry',
    hint: '네트워크·광고 차단 설정을 확인한 뒤 다시 시도해 주세요.' },
  cancelled: { icon: '⚠️', badge: '⚠️ 드라이브 연결 취소됨', short: 'Google 로그인 창이 닫혔어요', action: 'reconnect',
    hint: '「재연결」을 눌러 Google 로그인을 마쳐 주세요.' },
  error: { icon: '⚠️', badge: '⚠️ 드라이브 업로드 실패', short: '드라이브 업로드 중 오류가 발생했어요', action: 'retry',
    hint: '잠시 후 다시 시도해 주세요 — 기록은 로컬에 안전하게 저장돼 있어요.' },
};
const drive = {
  clientId: '',
  autoSave: true,
  format: 'gdoc',     // 'gdoc' | 'md'
  folderId: null,
  linked: false,      // 이 브라우저에서 한 번이라도 연결에 성공했는지
  token: null,        // 메모리에만 보관 (localStorage 저장 안 함)
  tokenExp: 0,
  tokenClient: null,
  tokenClientId: '',
  gisPromise: null,
  connectedAt: null,
  lastError: '',
  lastFailKind: null, // v0.9 — 마지막 실패 사유 코드 (reauth·client_config·network …)
  lastFailAt: null,
  popupCalls: 0,      // v0.9 — 실제로 OAuth 창을 요청한 횟수 (진단용 · 자동 경로에서는 절대 증가하지 않음)
  lastAutoAttemptAt: null,
  _autoNotified: null,
  busy: false,
  _tokenWait: null,
};

function driveFailInfo(kind) { return DRIVE_FAIL[kind] || DRIVE_FAIL.error; }
function driveClearFailure() {
  drive.lastFailKind = null;
  drive.lastFailAt = null;
  drive.lastError = '';
  drive._autoNotified = null;
  saveDriveConfig();
}
function driveSetFailure(kind, rawMessage) {
  const k = DRIVE_FAIL[kind] ? kind : 'error';
  drive.lastFailKind = k;
  drive.lastError = rawMessage ? String(rawMessage) : DRIVE_FAIL[k].short;
  drive.lastFailAt = new Date().toISOString();
  try { saveDriveConfig(); } catch (e) { /* noop */ }
  return k;
}
/* Google 로그인 오류 문자열 → 실패 사유 코드 */
function classifyDriveAuthError(raw, code) {
  const s = (String(code || '') + ' ' + String(raw || '')).toLowerCase();
  if (/invalid_client|unauthorized_client|origin_mismatch|redirect_uri_mismatch|invalid_request|client_id/.test(s)) return 'client_config';
  if (/idpiframe|third[\s_-]?party|cookies?_blocked|storage_disabled/.test(s)) return 'client_config';
  if (/access_denied|popup_closed|popup_closed_by_user|cancel|취소|닫혔/.test(s)) return 'cancelled';
  if (/network|failed to fetch|script|load failed|스크립트/.test(s)) return 'network';
  return 'error';
}
/* 업로드/API 오류 객체 → 실패 사유 코드 */
function driveErrorKind(e) {
  if (!e) return 'error';
  if (e.code === 'REAUTH') return 'reauth';
  if (e.code === 'PERMISSION') return 'permission';
  if (e.code === 'NETWORK') return 'network';
  if (e.code === 'HTTP' && e.status === 401) return 'reauth';
  if (e.code === 'HTTP' && e.status === 403) return 'permission';
  return 'error';
}
/* 밀린 미동기화 회의록 (드라이브에 아직 없고 실패 사유가 기록된 건) — 최신순 */
function drivePendingRecords() {
  const list = ((typeof history !== 'undefined' && history.records) || []).filter(r => r && !r.driveFileId && !!r.driveError);
  return list.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
function drivePendingCount() { return drivePendingRecords().length; }

function loadDriveConfig() {
  try {
    const raw = localStorage.getItem(DRIVE_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s && typeof s.clientId === 'string') drive.clientId = s.clientId.trim();
    if (typeof s.autoSave === 'boolean') drive.autoSave = s.autoSave;
    if (s.format === 'md' || s.format === 'gdoc') drive.format = s.format;
    if (typeof s.folderId === 'string' && s.folderId) drive.folderId = s.folderId;
    if (typeof s.linked === 'boolean') drive.linked = s.linked;
    if (typeof s.lastFailKind === 'string' && DRIVE_FAIL[s.lastFailKind]) {
      drive.lastFailKind = s.lastFailKind;
      drive.lastFailAt = (typeof s.lastFailAt === 'string') ? s.lastFailAt : null;
    }
  } catch (e) { console.warn('드라이브 설정을 불러오지 못했습니다.', e); }
}
function saveDriveConfig() {
  try {
    localStorage.setItem(DRIVE_LS_KEY, JSON.stringify({
      clientId: drive.clientId || '', autoSave: !!drive.autoSave, format: drive.format === 'md' ? 'md' : 'gdoc',
      folderId: drive.folderId || null, linked: !!drive.linked,
      lastFailKind: drive.lastFailKind || null, lastFailAt: drive.lastFailAt || null,
    }));
  } catch (e) { toast('브라우저 저장 공간을 쓸 수 없어 드라이브 설정을 저장하지 못했어요.'); }
}
function driveIsConnected() { return !!(drive.token && Date.now() < drive.tokenExp - 20000); }
function shouldAutoUploadDrive() { return !!(drive.clientId && drive.autoSave && (driveIsConnected() || drive.linked)); }

function loadGisScript() {
  const ok = () => !!(window.google && window.google.accounts && window.google.accounts.oauth2 && window.google.accounts.oauth2.initTokenClient);
  if (ok()) return Promise.resolve(true);
  if (drive.gisPromise) return drive.gisPromise;
  drive.gisPromise = new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    try {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true; s.defer = true;
      s.onload = () => finish(ok());
      s.onerror = () => { drive.gisPromise = null; finish(false); };
      document.head.appendChild(s);
      setTimeout(() => finish(ok()), 12000);
    } catch (e) { drive.gisPromise = null; finish(false); }
  });
  return drive.gisPromise;
}
/* v0.9 — OAuth(Google 로그인) 창은 interactive:true(사용자가 버튼을 직접 누른 경우)에만 연다.
   배경 자동 저장 경로에서 호출되면 즉시 false를 반환하며 GIS·팝업을 절대 건드리지 않는다. */
function requestDriveToken({ interactive = false } = {}) {
  return new Promise(async resolve => {
    if (!interactive) { resolve(false); return; }
    if (drive._tokenWait) { resolve(false); return; }   // 이미 로그인 창이 열려 있음 — 중복 팝업 금지
    const loaded = await loadGisScript();
    if (!loaded) {
      driveSetFailure('script', 'Google 로그인 스크립트를 불러오지 못했어요. (네트워크·광고 차단 확인)');
      resolve(false); return;
    }
    const cid = (drive.clientId || '').trim();
    if (!cid) {
      driveSetFailure('no_client', 'Google OAuth Client ID를 먼저 입력해 주세요.');
      resolve(false); return;
    }
    try {
      if (!drive.tokenClient || drive.tokenClientId !== cid) {
        drive.tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: cid,
          scope: DRIVE_SCOPE,
          callback: (resp) => {
            const done = drive._tokenWait; drive._tokenWait = null;
            if (resp && resp.access_token) {
              drive.token = resp.access_token;
              drive.tokenExp = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
              drive.connectedAt = new Date().toISOString();
              driveClearFailure();
              if (done) done(true);
            } else {
              const raw = (resp && (resp.error_description ? (resp.error ? resp.error_description + ' (' + resp.error + ')' : resp.error_description) : resp.error)) || 'Google 인증이 취소되었어요.';
              driveSetFailure(classifyDriveAuthError(raw, resp && resp.error), raw);
              if (done) done(false);
            }
          },
          error_callback: (err) => {
            const done = drive._tokenWait; drive._tokenWait = null;
            const raw = (err && (err.message || err.type)) || 'Google 로그인 창이 닫혔어요.';
            driveSetFailure(classifyDriveAuthError(raw, err && err.type), raw);
            if (done) done(false);
          },
        });
        drive.tokenClientId = cid;
      }
      drive._tokenWait = resolve;
      drive.popupCalls = (drive.popupCalls || 0) + 1;   // 사용자가 직접 누른 경우에만 도달
      drive.tokenClient.requestAccessToken({ prompt: '' });
    } catch (e) {
      drive._tokenWait = null;
      driveSetFailure(classifyDriveAuthError(e && e.message, ''), (e && e.message) || String(e));
      resolve(false);
    }
  });
}
async function driveEnsureToken({ interactive = false } = {}) {
  if (driveIsConnected()) return true;
  if (!drive.clientId) { driveSetFailure('no_client'); updateDriveStatusUI(); return false; }
  if (!interactive) {
    // 🔒 v0.9: 자동 저장 경로 — 팝업/새 탭 금지. 실패 사유만 조용히 분류한다.
    // 설정 오류(invalid_client 등)는 앞서 분류된 사유를 그대로 유지한다.
    let kind;
    if (drive.lastFailKind === 'client_config' || drive.lastFailKind === 'no_client') kind = drive.lastFailKind;
    else kind = drive.linked ? 'reauth' : 'not_connected';
    driveSetFailure(kind, kind === 'reauth' ? '액세스 토큰이 만료됐어요. 다시 연결해 주세요.' : (kind === 'client_config' ? driveFailInfo('client_config').short : (kind === 'no_client' ? driveFailInfo('no_client').short : 'Google 드라이브에 연결되지 않았어요.')));
    updateDriveStatusUI();
    return false;
  }
  const ok = await requestDriveToken({ interactive: true });
  updateDriveStatusUI();
  return ok;
}
function setDriveBusy(b) {
  drive.busy = !!b;
  [el.btnDriveConnect, el.btnDriveDisconnect, el.btnDriveSave, el.btnDriveSyncAll].forEach(btn => { if (btn) btn.disabled = !!b; });
  if (el.btnDriveConnect) el.btnDriveConnect.textContent = b ? '☁️ 처리 중...' : ((drive.clientId && drive.linked) ? '🔄 Google 드라이브 다시 연결' : 'Google 드라이브 연결');
  if (el.btnDriveSyncAll) el.btnDriveSyncAll.textContent = b ? '☁️ 동기화 중...' : '☁️ 드라이브 전체 동기화';
}
/* 지금 화면이 보여 줘야 할 실패 사유 코드 (없으면 null) */
function driveCurrentIssue() {
  const k = (drive.lastFailKind && DRIVE_FAIL[drive.lastFailKind]) ? drive.lastFailKind : null;
  if (driveIsConnected()) {
    // 토큰은 살아 있지만 업로드가 실패한 경우(권한·네트워크·서버·설정)는 그 사유를 그대로 보여 준다.
    if (k && k !== 'reauth' && k !== 'not_connected' && k !== 'cancelled' && k !== 'no_client') return k;
    return null;
  }
  if (k) return k;
  if (drive.clientId && drive.linked) return 'reauth';
  return null;
}
/* 상단 상태 칩 상태 계산 (v0.9) */
function driveTopChipState() {
  const connected = driveIsConnected();
  const pending = drivePendingCount();
  const kind = driveCurrentIssue();
  if (connected) {
    if (kind) {
      const f = driveFailInfo(kind);
      return { show: true, cls: 'warn', text: pending > 0 ? `${f.badge} · 미동기화 ${pending}건` : f.badge, action: 'sync',
        title: `${f.short} — ${f.hint}` };
    }
    if (pending > 0) return { show: true, cls: 'warn', text: `☁️ 드라이브 미동기화 ${pending}건`, action: 'sync',
      title: `연결됨 — 밀린 미동기화 회의록 ${pending}건을 지금 전송해요` };
    return { show: false };
  }
  if (kind) {
    if (kind === 'reauth' && !drive.lastFailKind && !drive.autoSave) return { show: false }; // 자동 저장 OFF면 상단에서 재촉하지 않음
    const f = driveFailInfo(kind);
    return { show: true, cls: 'warn',
      text: pending > 0 ? `${f.badge} · 미동기화 ${pending}건` : f.badge,
      action: f.action === 'settings' ? 'settings' : 'reconnect',
      title: `${f.short} — ${f.hint}` };
  }
  if (pending > 0) return { show: true, cls: 'warn', text: `☁️ 드라이브 미동기화 ${pending}건`, action: 'reconnect',
    title: `드라이브에 아직 올리지 못한 회의록 ${pending}건이 있어요 — 눌러서 재연결하고 전송해요` };
  return { show: false };
}
function updateDriveStatusUI() {
  const connected = driveIsConnected();
  const linked = !!(drive.clientId && drive.linked);
  const pending = drivePendingCount();
  const issue = driveCurrentIssue();
  const fail = issue ? driveFailInfo(issue) : null;
  let text, cls, hint, hintModal;
  if (connected) {
    text = '연결됨 · AI 팀 회의실 기록'; cls = 'on';
    hint = `자동 저장 ${drive.autoSave ? 'ON' : 'OFF'} · 포맷 ${drive.format === 'md' ? '마크다운(.md)' : 'Google 문서(Doc)'} — 회의가 끝나면 「${DRIVE_FOLDER_NAME}」 폴더에 자동 업로드돼요.` + (pending ? ` · 미동기화 ${pending}건` : '') + (fail ? ` · 최근 오류: ${fail.short}` : '');
    hintModal = `연결됨 — 회의가 끝날 때마다 「${DRIVE_FOLDER_NAME}」 폴더에 ${drive.format === 'md' ? '마크다운(.md) 파일' : 'Google 문서(Doc)'}로 자동 저장돼요.` + (pending ? ` · 밀린 미동기화 ${pending}건은 아래 버튼으로 지금 전송할 수 있어요.` : '') + (fail ? ` · 최근 오류: ${fail.short}` : '');
  } else if (fail) {
    text = fail.badge; cls = 'warn';
    hint = `${fail.short} — ${fail.hint}` + (pending ? ` · 미동기화 ${pending}건` : '');
    hintModal = `${fail.short} — ${fail.hint}` + (pending ? ` · 밀린 기록 ${pending}건은 재연결하면 이어서 전송돼요.` : '');
  } else if (linked) {
    text = '⚠️ 드라이브 재연결 필요'; cls = 'warn';
    hint = 'Google 드라이브 토큰이 만료됐어요 — 🔄 재연결을 누르면 이어서 자동 저장돼요.';
    hintModal = '토큰이 만료됐어요 — Google 드라이브 연결을 눌러 다시 연결해 주세요.';
  } else if (drive.clientId) {
    text = '미연결'; cls = 'off';
    hint = 'Client ID가 저장돼 있어요 — ☁️ 드라이브 설정에서 Google 드라이브 연결을 누르면 바로 연결돼요.';
    hintModal = 'Client ID가 저장돼 있어요 — Google 드라이브 연결을 눌러 주세요.';
  } else {
    text = '미연결'; cls = 'off';
    hint = 'Google 드라이브를 연결하면 회의록을 자동으로 문서로 저장해요.';
    hintModal = '아직 Google 드라이브에 연결되지 않았어요 — Client ID를 넣고 연결해 주세요.';
  }
  [el.driveStatusBadge, el.driveStatusBadgeModal].forEach(b => { if (b) { b.textContent = text; b.className = 'drive-status-badge ' + cls; } });
  if (el.driveStripHint) el.driveStripHint.textContent = hint;
  if (el.driveStatusHint) el.driveStatusHint.textContent = hintModal;
  if (el.btnDriveConnect) {
    el.btnDriveConnect.hidden = connected;
    if (!drive.busy) el.btnDriveConnect.textContent = (drive.clientId && drive.linked) ? '🔄 Google 드라이브 다시 연결' : 'Google 드라이브 연결';
  }
  if (el.btnDriveDisconnect) el.btnDriveDisconnect.hidden = !(connected || linked);
  if (el.driveLastMsg) el.driveLastMsg.textContent = drive.lastError ? `마지막 오류: ${drive.lastError}` : '';
  /* v0.9 — 설정 모달의 실패 사유 박스 */
  if (el.driveFailBox) {
    if (fail) {
      el.driveFailBox.hidden = false;
      el.driveFailBox.innerHTML = `<b>${escapeHtml(fail.badge)}</b><span>${escapeHtml(fail.short)}</span><span class="hint">${escapeHtml(fail.hint)}</span>`;
    } else if (pending > 0 && !connected) {
      el.driveFailBox.hidden = false;
      el.driveFailBox.innerHTML = `<b>☁️ 미동기화 ${pending}건</b><span>드라이브에 아직 올리지 못한 회의록이 로컬 보관함에 안전하게 남아 있어요.</span><span class="hint">재연결하면 밀린 기록을 이어서 전송해요.</span>`;
    } else {
      el.driveFailBox.hidden = true;
      el.driveFailBox.innerHTML = '';
    }
  }
  /* v0.9 — 재연결 / 미동기화 전송 버튼 */
  const needAction = !connected && !!fail;
  if (el.btnDriveQuickReconnect) {
    el.btnDriveQuickReconnect.hidden = !needAction;
    el.btnDriveQuickReconnect.textContent = (fail && fail.action === 'settings') ? '⚙️ 설정 확인' : '🔄 재연결';
  }
  [el.btnDrivePendingSync, el.btnDrivePendingModal].forEach(btn => {
    if (!btn) return;
    btn.hidden = !(pending > 0);
    btn.textContent = `☁️ 미동기화 ${pending}건 전송`;
  });
  if (el.drivePendingRow) el.drivePendingRow.hidden = !(pending > 0);
  /* v0.9 — 상단 상태 칩 */
  if (el.driveTopChip) {
    const st = driveTopChipState();
    el.driveTopChip.hidden = !st.show;
    if (st.show) {
      el.driveTopChip.textContent = st.text;
      el.driveTopChip.title = st.title;
      el.driveTopChip.className = 'chip chip-drive-warn';
    }
  }
}
function syncDriveForm() {
  if (el.driveClientId) el.driveClientId.value = drive.clientId || '';
  if (el.driveAutoToggle) el.driveAutoToggle.checked = !!drive.autoSave;
  document.querySelectorAll('#driveModal input[name="driveFormat"]').forEach(r => { r.checked = (r.value === drive.format); });
}
function readDriveForm() {
  if (el.driveClientId) drive.clientId = el.driveClientId.value.trim();
  if (el.driveAutoToggle) drive.autoSave = !!el.driveAutoToggle.checked;
  const sel = document.querySelector('#driveModal input[name="driveFormat"]:checked');
  drive.format = (sel && sel.value === 'md') ? 'md' : 'gdoc';
}
function openDriveModal() {
  syncDriveForm();
  updateDriveStatusUI();
  showModal('driveModal');
}
function saveDriveSettings() {
  const prevId = drive.clientId;
  readDriveForm();
  if (drive.clientId && !DRIVE_CLIENT_ID_RE.test(drive.clientId)) {
    toast('⚠️ Client ID 형식이 올바르지 않아요 — …apps.googleusercontent.com 으로 끝나야 해요.', 3400);
    return;
  }
  if (prevId !== drive.clientId) {
    drive.tokenClient = null; drive.tokenClientId = ''; drive.token = null; drive.tokenExp = 0;
    drive.lastFailKind = null; drive.lastFailAt = null; drive.lastError = ''; drive._autoNotified = null;
  }
  saveDriveConfig();
  updateDriveStatusUI();
  toast('☁️ 드라이브 설정을 저장했어요 (이 브라우저에만 저장)');
}
/* v0.9 — 사용자가 「연결/재연결」을 직접 누른 경우에만 호출 (OAuth 창 허용) */
async function driveConnect() {
  const modalOpen = !!(el.driveModal && !el.driveModal.hidden);
  if (modalOpen) readDriveForm();
  const cid = (drive.clientId || '').trim();
  if (!cid) { toast('Google OAuth Client ID를 먼저 입력해 주세요.'); openDriveModal(); try { if (el.driveClientId) el.driveClientId.focus(); } catch (e) { /* noop */ } return false; }
  if (!DRIVE_CLIENT_ID_RE.test(cid)) { toast('⚠️ Client ID 형식이 올바르지 않아요 — …apps.googleusercontent.com 으로 끝나야 해요.', 3400); return false; }
  if (drive.busy) return false;
  const wasLinked = !!drive.linked;
  drive.clientId = cid;
  drive.lastError = '';
  setDriveBusy(true);
  const ok = await requestDriveToken({ interactive: true });
  setDriveBusy(false);
  if (!ok) {
    updateDriveStatusUI();
    const f = driveFailInfo(drive.lastFailKind);
    toast('⚠️ Google 드라이브 연결에 실패했어요 — ' + (drive.lastError || f.short), 3800);
    return false;
  }
  drive.linked = true;
  if (!wasLinked) drive.autoSave = true; // 첫 연결 시 기본 ON (재연결 시엔 기존 설정 유지)
  saveDriveConfig();
  syncDriveForm();
  updateDriveStatusUI();
  toast('☁️ Google 드라이브에 연결됐어요 — AI 팀 회의실 기록', 3000);
  return true;
}
function driveDisconnect() {
  const t = drive.token;
  drive.token = null; drive.tokenExp = 0; drive.connectedAt = null;
  drive.folderId = null; drive.linked = false; drive.lastError = '';
  drive.lastFailKind = null; drive.lastFailAt = null; drive._autoNotified = null;
  saveDriveConfig();
  if (t && window.google && window.google.accounts && window.google.accounts.oauth2 && typeof window.google.accounts.oauth2.revoke === 'function') {
    try { window.google.accounts.oauth2.revoke(t, () => {}); } catch (e) { /* noop */ }
  }
  updateDriveStatusUI();
  toast('☁️ Google 드라이브 연결을 해제했어요 (저장된 Client ID는 유지)');
}

class DriveError extends Error {
  constructor(message, code, status) { super(message); this.name = 'DriveError'; this.code = code || 'DRIVE'; this.status = status || 0; }
}
async function driveFetch(url, opts = {}) {
  if (!drive.token) throw new DriveError('Google 드라이브 재인증이 필요해요.', 'REAUTH');
  const headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + drive.token });
  let res;
  try { res = await fetch(url, Object.assign({}, opts, { headers })); }
  catch (e) { throw new DriveError('드라이브에 연결하지 못했어요. (네트워크 오류)', 'NETWORK'); }
  if (res.status === 401) {
    drive.token = null; drive.tokenExp = 0;
    throw new DriveError('액세스 토큰이 만료됐어요. 다시 연결해 주세요.', 'REAUTH', 401);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = (j && j.error && (j.error.message || j.error.status)) || '';
    } catch (e) { /* noop */ }
    const isPerm = res.status === 403 || /insufficient|permission|scope|disabled|access/i.test(detail);
    throw new DriveError(`드라이브 요청 실패 (HTTP ${res.status})${detail ? ' · ' + detail : ''}`, res.status === 404 ? 'NOT_FOUND' : (isPerm ? 'PERMISSION' : 'HTTP'), res.status);
  }
  return res;
}
async function driveEnsureFolder() {
  if (drive.folderId) return drive.folderId;
  const q = `name='${DRIVE_FOLDER_NAME.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&spaces=drive&fields=${encodeURIComponent('files(id,name,webViewLink)')}&pageSize=10`;
  const res = await driveFetch(url);
  const data = await res.json().catch(() => ({}));
  const hit = (data.files || [])[0];
  if (hit && hit.id) { drive.folderId = hit.id; saveDriveConfig(); return hit.id; }
  const cres = await driveFetch(DRIVE_API + '?fields=' + encodeURIComponent('id,name,webViewLink'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  });
  const cdata = await cres.json().catch(() => ({}));
  if (!cdata.id) throw new DriveError('드라이브에 「' + DRIVE_FOLDER_NAME + '」 폴더를 만들지 못했어요.', 'FOLDER');
  drive.folderId = cdata.id; saveDriveConfig();
  return cdata.id;
}
function driveSafeName(t) {
  const s = String(t || '회의록').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
  return s || '회의록';
}
function driveFileName(rec, format) {
  const d = new Date(rec.createdAt || Date.now()); const p = x => String(x).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
  const base = `AI 팀 회의실 - ${driveSafeName(rec.topic || rec.title)} - ${stamp}`;
  return format === 'md' ? base + '.md' : base;
}
async function driveUploadMarkdown(md, name, format) {
  const folderId = await driveEnsureFolder();
  const isMd = format === 'md';
  const boundary = '-------aitr' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const meta = { name, parents: [folderId], mimeType: isMd ? MD_MIME : DOC_MIME };
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${md}\r\n--${boundary}--`;
  const url = `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,webViewLink,createdTime')}`;
  const res = await driveFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!data.id) throw new DriveError('드라이브 업로드 응답에 파일 ID가 없어요.', 'UPLOAD');
  return data;
}
/* v0.9 — 자동 저장 실패 알림은 세션당 사유별 1회만 조용히 (팝업 금지) */
function driveNotifyAutoFailure(kind) {
  const k = String(kind || 'error');
  if (drive._autoNotified === k) return;
  drive._autoNotified = k;
  const f = driveFailInfo(k);
  toast(`⚠️ 드라이브 자동 저장 보류 — ${f.short} (로컬에는 안전하게 저장됨 · 상단 배지에서 재연결)`, 3400);
}
async function uploadRecordToDrive(id, { manual = false, auto = false, quiet = false, allowInteractive = null } = {}) {
  const rec = historyGet(id);
  if (!rec) return { ok: false, reason: 'not_found' };
  if (!drive.clientId) {
    if (manual) { toast('☁️ Google 드라이브 설정에서 Client ID를 먼저 입력해 주세요.'); openDriveModal(); }
    return { ok: false, reason: 'no_client' };
  }
  if (drive.busy) {
    if (manual) toast('드라이브 동기화가 진행 중이에요 — 잠시만 기다려 주세요.', 1800);
    return { ok: false, reason: 'busy' };
  }
  /* 사용자가 기록 카드의 「드라이브 올리기」를 직접 누른 경우에만 OAuth 창 허용 */
  const canInteractive = (allowInteractive === null) ? (manual && !auto) : !!allowInteractive;
  setDriveBusy(true);
  try {
    const tokenOk = await driveEnsureToken({ interactive: canInteractive });
    if (!tokenOk) {
      const kind = drive.lastFailKind || 'reauth';
      rec.driveError = kind;
      rec.updatedAt = new Date().toISOString();
      await historyPut(rec);
      if (!quiet) {
        if (auto) driveNotifyAutoFailure(kind);
        else {
          const f = driveFailInfo(kind);
          toast(`⚠️ 로컬 저장 완료 · ${f.badge.replace(/^⚠️\s*/, '')}` + (drive.lastError ? ` (${drive.lastError})` : ''), 3800);
        }
      }
      return { ok: false, reason: kind };
    }
    const md = rec.markdown || markdownForRecord(rec);
    const format = drive.format === 'md' ? 'md' : 'gdoc';
    const fname = driveFileName(rec, format);
    let data;
    try {
      data = await driveUploadMarkdown(md, fname, format);
    } catch (e) {
      if (e && e.code === 'NOT_FOUND' && drive.folderId) {
        // 캐시된 폴더가 드라이브에서 삭제된 경우 — 폴더를 다시 찾아 1회 재시도
        drive.folderId = null; saveDriveConfig();
        data = await driveUploadMarkdown(md, fname, format);
      } else throw e;
    }
    rec.driveFileId = data.id;
    rec.driveUrl = data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`;
    rec.driveSyncedAt = new Date().toISOString();
    rec.driveFormat = format;
    rec.driveError = null;
    rec.updatedAt = new Date().toISOString();
    await historyPut(rec);
    driveClearFailure();
    if (!quiet) {
      if (manual) toast(`☁️ 드라이브에 저장됐어요 — 「${rec.topic}」`, 3000);
      else toast('☁️ Google 드라이브에도 자동 저장됨', 3000);
    }
    return { ok: true, rec };
  } catch (e) {
    const kind = driveErrorKind(e);
    if (kind === 'reauth') { drive.token = null; drive.tokenExp = 0; }
    driveSetFailure(kind, (e && e.message) || '');
    rec.driveError = kind;
    rec.updatedAt = new Date().toISOString();
    await historyPut(rec);
    if (!quiet) {
      const f = driveFailInfo(kind);
      if (auto) driveNotifyAutoFailure(kind);
      else toast(`⚠️ 로컬 저장 완료 · ${f.badge.replace(/^⚠️\s*/, '')}` + (e && e.message ? ` (${e.message})` : ''), 3800);
    }
    return { ok: false, reason: kind, error: e };
  } finally {
    setDriveBusy(false);
    updateDriveStatusUI();
    if (el.histList) { try { renderHistoryList(); } catch (err) { /* noop */ } }
  }
}
/* v0.9 — 밀린 미동기화 회의록(최신 실패 건) 이어서 전송. 사용자가 버튼을 누른 경로에서 필요 시 연결 창을 연다. */
async function driveSyncPending({ skipConnect = false } = {}) {
  if (drive.busy) { toast('드라이브 동기화가 진행 중이에요 — 잠시만 기다려 주세요.', 1800); return { ok: 0, fail: drivePendingCount(), busy: true }; }
  if (!drive.clientId) { toast('☁️ Google 드라이브 설정에서 Client ID를 먼저 입력해 주세요.'); openDriveModal(); return { ok: 0, fail: drivePendingCount() }; }
  if (!driveIsConnected()) {
    if (skipConnect) return { ok: 0, fail: drivePendingCount() };
    const connected = await driveConnect();   // 사용자 클릭 → OAuth 창 허용
    if (!connected) return { ok: 0, fail: drivePendingCount(), connectFailed: true };
  }
  const targets = drivePendingRecords();
  if (!targets.length) { updateDriveStatusUI(); toast('밀린 드라이브 미동기화 기록이 없어요 ☁️'); return { ok: 0, fail: 0 }; }
  let ok = 0, fail = 0;
  for (let i = 0; i < targets.length; i++) {
    if (!driveIsConnected()) { fail = targets.length - i; break; }
    toast(`☁️ 밀린 기록 전송 중... (${i + 1}/${targets.length})`, 1800);
    const r = await uploadRecordToDrive(targets[i].id, { manual: false, quiet: true, allowInteractive: false });
    if (r && r.ok) ok++;
    else {
      fail++;
      if (r && (r.reason === 'reauth' || r.reason === 'busy')) { fail += targets.length - i - 1; break; }
    }
  }
  if (el.histList) { try { renderHistoryList(); } catch (e) { /* noop */ } }
  updateDriveStatusUI();
  toast(`☁️ 미동기화 전송 — 성공 ${ok}건${fail ? ` · 남음 ${fail}건` : ''}`, 3600);
  return { ok, fail };
}
/* v0.9 — 상단 칩·보관함 「재연결/설정 확인」 버튼 공통 동작 (사용자 클릭 = OAuth 창 허용) */
async function driveQuickAction() {
  if (drive.busy) { toast('드라이브 동기화가 진행 중이에요 — 잠시만 기다려 주세요.', 1800); return false; }
  if (driveIsConnected()) {
    if (drivePendingCount() > 0) { await driveSyncPending({ skipConnect: true }); return true; }
    openDriveModal(); return false;
  }
  const st = driveTopChipState();
  if (st.show && st.action === 'sync') { await driveSyncPending({ skipConnect: true }); return true; }
  const issue = driveCurrentIssue();
  const f = issue ? driveFailInfo(issue) : null;
  if (f && f.action === 'settings') {
    openDriveModal();
    try { if (el.driveClientId) el.driveClientId.focus(); } catch (e) { /* noop */ }
    return false;
  }
  const ok = await driveConnect();
  if (!ok) { updateDriveStatusUI(); return false; }
  if (drivePendingCount() > 0) await driveSyncPending({ skipConnect: true });
  else toast('☁️ Google 드라이브에 연결됐어요 — 이후 회의록은 자동 저장돼요', 3000);
  return true;
}
async function onDriveTopChipClick() { return driveQuickAction(); }
async function driveSyncAll() {
  const targets = history.records.filter(r => !r.driveFileId);
  if (!targets.length) { toast('모든 회의가 이미 드라이브에 저장돼 있어요 ☁️'); return; }
  if (!drive.clientId) { openDriveModal(); toast('☁️ Google 드라이브 설정에서 Client ID를 먼저 입력해 주세요.'); return; }
  if (drive.busy) { toast('드라이브 동기화가 진행 중이에요 — 잠시만 기다려 주세요.', 1800); return; }
  if (!driveIsConnected()) {
    const ok = await driveConnect();   // 사용자가 「전체 동기화」를 직접 누른 경로 → OAuth 창 허용
    if (!ok) return;
  }
  let ok = 0, fail = 0;
  for (let i = 0; i < targets.length; i++) {
    if (!driveIsConnected()) { fail += targets.length - i; break; }
    toast(`☁️ 드라이브 전체 동기화 중... (${i + 1}/${targets.length})`, 2000);
    const r = await uploadRecordToDrive(targets[i].id, { manual: false, quiet: true, allowInteractive: false });
    if (r && r.ok) ok++; else fail++;
    if (r && r.reason === 'reauth') { fail += targets.length - i - 1; break; }
    if (r && r.reason === 'busy') break;
  }
  if (el.histList) { try { renderHistoryList(); } catch (e) { /* noop */ } }
  updateDriveStatusUI();
  toast(`☁️ 드라이브 전체 동기화 — 성공 ${ok}건${fail ? ` · 실패/보류 ${fail}건` : ''}`, 3600);
}

/* ---------------- 마크다운-lite 렌더러 ---------------- */
function inlineMd(escaped) {
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
/* 마크다운 파이프 표 파싱 도움 함수 */
function splitTableRow(line) {
  let s = String(line || '').trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}
function isTableSepLine(line) {
  const t = String(line || '').trim();
  if (!t || !t.includes('-') || !t.includes('|')) return false;
  if (!/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(t)) return false;
  return splitTableRow(t).filter(x => x !== '').length >= 2;
}
function isSepCells(cells) {
  const c = (cells || []).filter(x => String(x).trim() !== '');
  return c.length >= 2 && c.every(x => /^:?-{2,}:?$/.test(String(x).replace(/\s/g, '')));
}
/* 마크다운 텍스트에서 첫 번째 파이프 표를 추출 (없으면 null) */
function extractPipeTable(raw) {
  const lines = String(raw || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && l.includes('|'));
  let headers = null;
  const rows = [];
  for (const line of lines) {
    const cells = splitTableRow(line);
    if (!cells.length || isSepCells(cells)) continue;
    if (!headers) { headers = cells; continue; }
    rows.push(cells);
  }
  if (!headers || !rows.length) return null;
  const width = Math.max(headers.length, ...rows.map(r => r.length));
  const pad = r => { const c = r.slice(0, width); while (c.length < width) c.push(''); return c; };
  return { headers: pad(headers), rows: rows.map(pad) };
}
/* 🔢 v0.11 — 숫자·퍼센트·금액 셀 판별 (짧은 순수 수치 값만 강조·우측 정렬) */
const NUMERIC_UNIT_RE = /(약|이상|이하|미만|초과|내외|정도|매|월|년|주|일|시간|분|초|회|개|명|건|점|위|배|쪽|자|원|만|억|천|달러|불|USD|KRW|pt|px|GB|MB|KB|%)/g;
function isNumericCell(raw) {
  const s = String(raw == null ? '' : raw).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 30 || !/\d/.test(s)) return false;
  const stripped = s.replace(NUMERIC_UNIT_RE, '');
  return /^[\s\d.,+\-~<>≤≥≈/$₩€¥%()]+$/.test(stripped) && /\d/.test(stripped);
}
function tdNumClass(raw) { return isNumericCell(raw) ? ' class="num"' : ''; }
/* 표 데이터(원본 텍스트) → HTML 표 (셀 이스케이프 포함 · 수치 셀은 .num 강조/우측 정렬) */
function tableHtmlFromData(td) {
  if (!td || !Array.isArray(td.headers) || !Array.isArray(td.rows) || !td.rows.length) return '';
  const cell = c => inlineMd(escapeHtml(String(c == null ? '' : c)));
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${td.headers.map(h => `<th>${cell(h)}</th>`).join('')}</tr></thead><tbody>${td.rows.map(r => `<tr>${r.map(c => `<td${tdNumClass(c)}>${cell(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function mdToHtml(text) {
  const lines = escapeHtml(text || '').split(/\r?\n/);
  let html = '';
  let listType = null;
  const closeList = () => { if (listType) { html += listType === 'ol' ? '</ol>' : '</ul>'; listType = null; } };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trimEnd();
    if (!line.trim()) { closeList(); continue; }
    let m;
    // 마크다운 파이프 표: 현재 줄에 |가 있고 다음 줄이 |---| 구분행이면 표로 렌더
    if (line.includes('|') && !/^\s*[-*•]\s/.test(line) && i + 1 < lines.length && isTableSepLine(lines[i + 1])) {
      closeList();
      const headers = splitTableRow(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) { rows.push(splitTableRow(lines[j])); j++; }
      const width = Math.max(headers.length, ...rows.map(r => r.length));
      const padRow = arr => { const c = arr.slice(0, width); while (c.length < width) c.push(''); return c; };
      html += `<div class="md-table-wrap"><table class="md-table"><thead><tr>${padRow(headers).map(c => `<th>${inlineMd(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${padRow(r).map(c => `<td${tdNumClass(c)}>${inlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      i = j - 1;
      continue;
    }
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
      closeList();
      const cls = m[1].length <= 2 ? 'md-h md-h1' : 'md-h md-h2';
      html += `<div class="${cls}">${inlineMd(m[2])}</div>`;
      continue;
    }
    if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s+(.*)$/))) {
      if (listType !== 'ul-check') { closeList(); html += '<ul class="checklist">'; listType = 'ul-check'; }
      const done = m[1].toLowerCase() === 'x';
      html += `<li class="${done ? 'done' : ''}"><span class="cbx">${done ? '☑' : '☐'}</span><span>${inlineMd(m[2])}</span></li>`;
      continue;
    }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      if (listType !== 'ul') { closeList(); html += '<ul>'; listType = 'ul'; }
      html += `<li>${inlineMd(m[1])}</li>`;
      continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (listType !== 'ol') { closeList(); html += '<ol>'; listType = 'ol'; }
      html += `<li>${inlineMd(m[1])}</li>`;
      continue;
    }
    closeList();
    html += `<p>${inlineMd(line)}</p>`;
  }
  closeList();
  return html;
}

/* ---------------- 팀원 카드 렌더 ---------------- */
function modelOptionsHtml(member) {
  const opt = (id, info) => `<option value="${id}"${member.model === id ? ' selected' : ''}>${escapeHtml(info.name)}${info.est ? ' · 추정 단가' : ''}</option>`;
  if (member.id === 'pm') {
    let html = `<option value="auto"${member.model === 'auto' ? ' selected' : ''}>자동 — Claude 우선 (Claude → ChatGPT → Gemini)</option>`;
    ['openai', 'anthropic', 'google'].forEach(p => {
      html += `<optgroup label="${PROVIDER_LABEL[p]}">`;
      Object.entries(MODELS).forEach(([id, info]) => { if (info.provider === p) html += opt(id, info); });
      html += '</optgroup>';
    });
    return html;
  }
  const prov = MODEL_PROVIDERS[member.id];
  return Object.entries(MODELS).filter(([, info]) => info.provider === prov).map(([id, info]) => opt(id, info)).join('');
}
function lensOptionsHtml(member) {
  const chosen = LENSES[member.lens] ? member.lens : (DEFAULT_LENS[member.id] || 'optimist');
  return LENS_ORDER.map(id => {
    const L = LENSES[id];
    return `<option value="${id}"${chosen === id ? ' selected' : ''}>${L.icon} ${escapeHtml(L.name)} — ${escapeHtml(L.short)}</option>`;
  }).join('');
}
function currentLensId(member) {
  if (!member) return null;
  return LENSES[member.lens] ? member.lens : (DEFAULT_LENS[member.id] || null);
}
function lensDescHtml(member) {
  const L = getLens(member);
  if (!L) return '';
  return `<span class="lens-pill">${L.icon} ${escapeHtml(L.name)}</span> <span class="lens-short">${escapeHtml(L.short)}</span>`;
}
function renderMembers() {
  el.memberList.innerHTML = state.members.map(m => `
    <div class="member${m.enabled ? '' : ' is-off'}" data-id="${m.id}" style="--mc:${m.color}">
      <div class="member-head">
        <div class="avatar" style="--mc:${m.color}">${escapeHtml(m.avatar)}</div>
        <div class="member-id">
          <div class="member-name">${escapeHtml(m.name)} <span class="m-badge">${m.id === 'pm' ? 'PM' : 'AI'}</span>${m.id !== 'pm' ? `<span class="m-badge lens-badge">${getLens(m) ? getLens(m).icon + ' ' + escapeHtml(getLens(m).name) : 'Lens'}</span>` : ''}</div>
          <div class="member-sub">${escapeHtml(m.sub || '')}</div>
          ${MEMBER_STRENGTH[m.id] ? `<div class="member-strength" title="${escapeHtml(MEMBER_STRENGTH[m.id].tip)}"><span class="strength-tag">💡 실사용자 강점 기반 · ${escapeHtml(MEMBER_STRENGTH[m.id].step)}</span> ${escapeHtml(MEMBER_STRENGTH[m.id].line)}</div>` : ''}
        </div>
        <label class="switch" title="ON/OFF">
          <input type="checkbox" class="m-enable"${m.enabled ? ' checked' : ''} aria-label="${escapeHtml(m.name)} 사용">
          <span class="slider"></span>
        </label>
      </div>
      <label class="field"><span>역할명</span>
        <input type="text" class="m-role" value="${escapeHtml(m.role)}" maxlength="40" aria-label="${escapeHtml(m.name)} 역할명">
      </label>
      <label class="field"><span>모델</span>
        <select class="m-model" aria-label="${escapeHtml(m.name)} 모델">${modelOptionsHtml(m)}</select>
      </label>
      ${m.id !== 'pm' ? `<label class="field lens-field"><span>반박 관점 (Lens) <em class="lens-on-tag">🎭 관점 엇갈리게 배치</em></span>
        <select class="m-lens" aria-label="${escapeHtml(m.name)} 반박 관점">${lensOptionsHtml(m)}</select>
      </label>
      <div class="lens-desc" data-lens-desc title="${escapeHtml(getLens(m) ? getLens(m).desc : '')}">${lensDescHtml(m)}</div>` : ''}
      <details class="m-prompt">
        <summary>시스템 프롬프트 <span class="hint">수정</span></summary>
        <textarea class="m-sys" rows="4" aria-label="${escapeHtml(m.name)} 시스템 프롬프트">${escapeHtml(m.system)}</textarea>
      </details>
    </div>`).join('');
}
function renderKeyStatus() {
  const saved = Object.keys(state.keys).filter(p => state.keys[p] && state.keys[p].trim());
  el.keyStatusChip.textContent = `🔑 저장된 키 ${saved.length}/3`;
  el.keyStatusChip.classList.toggle('on', saved.length > 0);
}

/* ---------------- 모델 해석 · 비용 ---------------- */
function resolveModel(member, freeTier = state.geminiFreeTier) {
  if (member.id !== 'pm') return member.model;
  if (member.model !== 'auto') return member.model;
  for (const p of AUTO_PRIORITY) { if (state.keys[p] && state.keys[p].trim()) return AUTO_FALLBACK[p]; }
  return freeTier ? 'gemini-3.8-flash' : 'claude-sonnet-5-6';
}
function costUsdFor(modelId, inTok, outTok, freeTier = state.geminiFreeTier) {
  const info = modelInfo(modelId);
  if (!info) return 0;
  if (info.provider === 'google' && freeTier) return 0;
  return ((Number(inTok) || 0) * info.in + (Number(outTok) || 0) * info.out) / 1e6;
}

/* ---------------- 회의 실행 계획 (실행·계산기 공용) ---------------- */
function planCalls(members, mode, rebutCount = state.rebutCount) {
  const pm = members.find(m => m.id === 'pm');
  const others = orderedTeam(members);
  const calls = [];
  if (mode === 'brainstorm') {
    others.forEach(m => calls.push({ m, kind: 'brainstorm', prior: 0 }));
    if (pm) calls.push({ m: pm, kind: 'pm', prior: others.length });
  } else if (mode === 'debate3') {
    const rc = clampRebutt(rebutCount);
    const rounds = debate3Rounds(rc);
    const ctxMap = debate3CtxRounds(rc);
    rounds.forEach(r => {
      others.forEach((m, i) => calls.push({
        m, kind: r.key, round: r.key, prior: i,
        ctxMsgs: others.length * ctxMap[r.key].length,
      }));
    });
    if (pm) calls.push({
      m: pm, kind: 'pm', prior: others.length * rounds.length,
      ctxMsgs: others.length * rounds.length,
    });
  } else if (mode === 'debate') {
    others.forEach((m, i) => calls.push({ m, kind: 'r1', prior: i }));
    others.forEach((m, i) => calls.push({ m, kind: 'r2', prior: others.length + i }));
    if (pm) calls.push({ m: pm, kind: 'pm', prior: others.length * 2 });
  } else {
    others.forEach((m, i) => calls.push({ m, kind: 'relay', prior: i }));
    if (pm) calls.push({ m: pm, kind: 'pm', prior: others.length });
  }
  return calls;
}
function tokensForCall(kind, prior, opts = {}) {
  const compress = (opts.compress != null) ? opts.compress : state.summaryCompress;
  const D = DEPTH_MODES[opts.depth] || depthMode();
  const isPm = kind === 'pm';
  const base = (isPm ? D.pmBaseInTok : D.baseInTok) + (Number(opts.ctxTok) || 0) + (Number(opts.topicTok) || 0);
  const outTok = isPm ? D.pmOutEst : D.teamOutEst;
  const nCtx = (opts.ctxMsgs != null) ? opts.ctxMsgs : (Number(prior) || 0);
  const ctxFull = nCtx * D.fullMsgTok;
  // 요약 압축 ON이면 발언 1건을 약 700~900자(≈500토큰)로 압축해 전달 — 빠르게 모드(발언 ≈420토큰)에선 절감 없음
  const ctxComp = Math.min(ctxFull, nCtx * SUMMARY_MSG_TOK);
  const ctxSent = compress ? ctxComp : ctxFull;
  return {
    inTok: Math.min(MAX_IN_TOK, base + ctxSent),
    outTok,
    inTokFull: Math.min(MAX_IN_TOK, base + ctxFull),
  };
}
/* 현재 진행 중인 회의의 다음 호출에 대한 토큰 추정 (데모 표시·실제 API 추정·절감 계산 공용) */
function estimateTokensForMessage(kind, mode) {
  const depth = (state.run && state.run.depth) || state.depth;
  const ctxTok = contextTokensFor((state.run && state.run.context) || state.context) + attachmentTokensFor(runAttachments()) + memoryTokensFor(runMemoryRefs());
  const topicTok = topicTokensFor((state.run && state.run.topic != null) ? state.run.topic : undefined);
  if (mode === 'debate3') {
    const n = Math.max(1, state.members.filter(m => m.enabled && m.id !== 'pm').length);
    const rc = activeRebuttCount();
    const rounds = debate3Rounds(rc);
    const ctxMap = debate3CtxRounds(rc);
    const ctxList = ctxMap[kind] || [];
    const ctxMsgs = (kind === 'pm') ? n * rounds.length : n * ctxList.length;
    return tokensForCall(kind, 0, { ctxMsgs, compress: state.summaryCompress, depth, ctxTok, topicTok });
  }
  if (kind === 'brainstorm' || kind === 'idea') return tokensForCall(kind, 0, { ctxMsgs: 0, compress: false, depth, ctxTok, topicTok });
  const prior = state.messages.filter(x => x.type === 'msg' && !x.typing && !x.error && x.memberId !== 'pm' && x.text).length;
  return tokensForCall(kind, prior, { compress: state.summaryCompress, depth, ctxTok, topicTok });
}

/* ============================================================
   📏 모델별 컨텍스트 사용량 배너 (v0.8)
   ------------------------------------------------------------
   · 현재 예상 입력 토큰 = 프롬프트·주제/맥락 + 📎 첨부 문서/이미지 + 🧠 이전 결정 기억 + 예상 대화 누적
   · 모델별 컨텍스트 창 대비 사용률 (여유 → 주의 ≥60% 노랑 → 경고 ≥85% 빨강)
   · 미지원/미지정 모델은 128K 기본 창으로 보수적 추정 — 서버 0원, 전부 브라우저 안에서 계산
   ============================================================ */
function contextWindowFor(modelId) {
  return Number(CONTEXT_WINDOWS[modelId]) || CONTEXT_WINDOW_DEFAULT;
}
function contextUsagePercent(inTok, windowTok) {
  const w = Math.max(1, Number(windowTok) || CONTEXT_WINDOW_DEFAULT);
  return Math.max(0, (Number(inTok) || 0) / w * 100);
}
function contextUsageBand(pct) {
  const p = Number(pct) || 0;
  if (p >= CONTEXT_DANGER_PCT) return 'danger';
  if (p >= CONTEXT_WARN_PCT) return 'warn';
  return 'ok';
}
function fmtContextPct(pct) {
  const p = Math.max(0, Number(pct) || 0);
  if (p >= 10) return Math.round(p) + '%';
  return (Math.round(p * 10) / 10).toFixed(1) + '%';
}
function contextUsageSummary(enabledMembers, mode, opts = {}) {
  const members = enabledMembers || state.members.filter(m => m.enabled) || [];
  const freeTier = opts.freeTier != null ? opts.freeTier : state.geminiFreeTier;
  const rebutCount = clampRebutt(opts.rebutCount != null ? opts.rebutCount : state.rebutCount);
  const compress = opts.compress != null ? opts.compress : state.summaryCompress;
  const depth = DEPTH_MODES[opts.depth] ? opts.depth : state.depth;
  const D = DEPTH_MODES[depth];
  const ctx = opts.context || state.context;
  const atts = opts.attachments || state.attachments || [];
  const memRefs = opts.memoryRefs !== undefined ? opts.memoryRefs : activeMemoryRefs();
  const topicTok = opts.topicTok != null ? Number(opts.topicTok) || 0 : topicTokensFor(opts.topic);
  const ctxTok = contextTokensFor(ctx);
  const docTok = attachmentDocTokensFor(atts);
  const imgTok = attachmentImageTokensFor(atts);
  const memTok = memoryTokensFor(memRefs);
  const extraTok = ctxTok + docTok + imgTok + memTok;
  const calls = planCalls(members, mode, rebutCount);
  const byModel = new Map();
  calls.forEach(c => {
    const mid = resolveModel(c.m, freeTier);
    const info = modelInfo(mid);
    if (!info) return;
    const ctxMsgs = c.ctxMsgs != null ? c.ctxMsgs : null;
    const t = tokensForCall(c.kind, c.prior, { ctxMsgs, compress, depth, ctxTok: extraTok, topicTok });
    let r = byModel.get(mid);
    if (!r) r = { modelId: mid, modelName: info.name, provider: info.provider, window: contextWindowFor(mid), inTok: 0, convoTok: 0, members: [], memberIds: [], peakKind: null };
    if (r.memberIds.indexOf(c.m.id) < 0) { r.memberIds.push(c.m.id); r.members.push(c.m.name); }
    if (t.inTok >= r.inTok) {
      r.inTok = t.inTok;
      r.peakKind = c.kind;
      const baseTok = (c.kind === 'pm' ? D.pmBaseInTok : D.baseInTok) + topicTok + extraTok;
      r.convoTok = Math.max(0, t.inTok - baseTok);
    }
    byModel.set(mid, r);
  });
  const models = Array.from(byModel.values()).map(r => {
    r.pct = contextUsagePercent(r.inTok, r.window);
    r.band = contextUsageBand(r.pct);
    r.baseTok = (r.peakKind === 'pm' ? D.pmBaseInTok : D.baseInTok) + topicTok;
    return r;
  }).sort((a, b) => (b.pct - a.pct) || (b.inTok - a.inTok));
  const peak = models[0] || null;
  // '최대 호출 예상 입력 토큰'은 모델 창 비율이 아니라 가장 큰 단일 호출 inTok 기준
  let maxInModel = null;
  models.forEach(m => { if (!maxInModel || m.inTok > maxInModel.inTok) maxInModel = m; });
  const breakdown = {
    prompt: maxInModel ? maxInModel.baseTok : (D.baseInTok + topicTok),
    context: ctxTok,
    docs: docTok,
    images: imgTok,
    memory: memTok,
    convo: maxInModel ? maxInModel.convoTok : 0,
    total: maxInModel ? maxInModel.inTok : 0,
  };
  const maxPct = peak ? peak.pct : 0;
  const ragDocs = atts.filter(a => a && a.rag && Number(a.rag.total) > 0 && (Number(a.rag.selectedCount) || 0) > 0);
  return {
    breakdown, models, peak, maxInModel, maxPct, band: contextUsageBand(maxPct),
    ragActive: ragDocs.length > 0,
    ragDocs: ragDocs.length,
    ragExcerptChars: ragDocs.reduce((s, a) => s + (Number(a.chars) || 0), 0),
    ragOrigChars: ragDocs.reduce((s, a) => s + (Number(a.fullChars) || 0), 0),
    window: peak ? peak.window : CONTEXT_WINDOW_DEFAULT,
    depth, topicTok,
  };
}
function contextUsageNoteHtml(sum) {
  if (!sum || !sum.peak) return '<div class="cu-note">켜져 있는 팀원이 없어 컨텍스트 사용량을 계산할 수 없어요.</div>';
  const pct = fmtContextPct(sum.maxPct);
  const ragTxt = sum.ragActive
    ? ` · <b>긴 문서 핵심 구절 선별 활성</b>(원문 ${fmtNum(sum.ragOrigChars)}자 → 핵심 구절 ${fmtNum(sum.ragExcerptChars)}자 주입)`
    : '';
  if (sum.band === 'danger') {
    return `<div class="cu-note danger">🔴 경고 · 최대 ${pct} — 컨텍스트 창의 ${CONTEXT_DANGER_PCT}% 이상이에요. <b>첨부·기억을 줄여 보세요.</b>${ragTxt}</div>`;
  }
  if (sum.band === 'warn') {
    return `<div class="cu-note warn">🟡 주의 · 최대 ${pct} — 컨텍스트 창의 ${CONTEXT_WARN_PCT}% 이상이에요. 첨부·기억을 줄이거나 긴 문서 핵심 구절 선별을 활용하세요.${ragTxt}</div>`;
  }
  return `<div class="cu-note ok">🟢 여유 · 최대 ${pct} — 컨텍스트 창 대비 충분한 공간이 있어요${ragTxt}</div>`;
}
function contextUsageHtml(sum) {
  if (!sum) return '';
  const b = sum.breakdown;
  const tile = (ico, label, val, extra) => `<span class="cu-part${val ? '' : ' is-zero'}" title="${escapeHtml(label + ' ' + fmtNum(val) + ' tok' + (extra || ''))}"><span class="cu-ico">${ico}</span>${escapeHtml(label)} <b>${fmtNum(val)}</b></span>`;
  const parts = [
    tile('📝', '프롬프트·주제', b.prompt),
    tile('🧷', '맥락', b.context),
    tile('📎', '첨부 문서', b.docs),
    tile('🖼', '이미지', b.images),
    tile('🧠', '이전 기억', b.memory),
    tile('💬', '대화 누적', b.convo),
  ].join('');
  const bars = (sum.models || []).map(m => {
    const w = Math.max(0, Math.min(100, m.pct));
    return `<div class="cu-model is-${m.band}">
      <div class="cu-model-head">
        <span class="cu-who">${escapeHtml(m.members.join(' · '))}</span>
        <span class="cu-mname">${escapeHtml(m.modelName)}</span>
        <span class="cu-pct">${fmtContextPct(m.pct)}</span>
      </div>
      <div class="cu-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(m.pct))}" aria-label="${escapeHtml(m.modelName)} 컨텍스트 사용률 ${fmtContextPct(m.pct)}"><span class="cu-fill" style="width:${w.toFixed(1)}%"></span></div>
      <div class="cu-num">${fmtNum(m.inTok)} / ${fmtNum(m.window)} tok · 대화 누적 ${fmtNum(m.convoTok)} tok</div>
    </div>`;
  }).join('');
  return `<div class="cu-head"><b>📏 모델별 컨텍스트 사용량</b> <span class="cu-sub">최대 호출 예상 입력 ${fmtNum(b.total)} tok · 추정</span></div>
    <div class="cu-parts">${parts}</div>
    <div class="cu-models">${bars}</div>
    ${contextUsageNoteHtml(sum)}`;
}
function renderContextUsage(enabled) {
  if (!el.contextUsage) return null;
  const list = enabled || state.members.filter(m => m.enabled);
  if (!list.length) { el.contextUsage.innerHTML = contextUsageNoteHtml(null); return null; }
  const sum = contextUsageSummary(list, state.mode, {});
  el.contextUsage.innerHTML = contextUsageHtml(sum);
  el.contextUsage.className = 'ctx-meter has-' + sum.band + (sum.ragActive ? ' has-rag' : '');
  el.contextUsage.title = `모델별 컨텍스트 창 기준(보수적 추정: OpenAI 400K · Claude 200K · Gemini 1M · 그 외/미지정 128K). 막대 색: 여유(초록) → 주의 ${CONTEXT_WARN_PCT}%↑ 노랑 → 경고 ${CONTEXT_DANGER_PCT}%↑ 빨강. 입력 구성 = 프롬프트·주제 + 맥락 + 첨부 문서/이미지 + 이전 결정 기억 + 예상 대화 누적(현재 깊이 모드·요약 압축·반박 횟수 기준).`;
  return sum;
}

/* ---------------- 타임라인 렌더 ---------------- */
function renderTimeline() {
  if (!state.messages.length) {
    el.timeline.innerHTML = `
      <div class="empty-state">
        <div class="empty-ico" aria-hidden="true">🛋️</div>
        <div class="empty-title">아직 회의가 시작되지 않았어요</div>
        <p>주제를 고르고 <b>데모 모의 회의 시작</b>을 누르면<br>발산 → 리서치·검수 → 구조·산출물 → 최종 정리 흐름을 바로 체험할 수 있어요.</p>
        <div class="empty-flow">
          <span>ChatGPT 발산</span><i>→</i><span>Gemini 리서치·검수</span><i>→</i><span>Claude 구조·산출물</span><i>→</i><span>토리 최종 정리</span>
        </div>
      </div>`;
    updateUsageBadge();
    return;
  }
  el.timeline.innerHTML = state.messages.map(msg => {
    if (msg.type === 'topic') return topicBannerHtml(msg);
    if (msg.type === 'divider') return `<div class="round-divider"><span>${escapeHtml(msg.label)}</span></div>`;
    if (msg.type === 'notice') return `<div class="notice${msg.kind === 'error' ? ' error' : ''}"><span aria-hidden="true">${msg.kind === 'error' ? '⚠️' : (msg.icon || 'ℹ️')}</span><div class="md">${mdToHtml(msg.text)}</div></div>`;
    return messageHtml(msg);
  }).join('');
  scrollTimelineToBottom();
  updateUsageBadge();
}
/* 반박·보완 말풍선을 `### ⚔️ 반박 대상 / 포인트` · `### 🛠️ 보완안` 구획으로 나눠 렌더 */
function splitDebateSections(text) {
  const lines = String(text || '').split(/\r?\n/);
  const intro = [];
  const sections = [];
  let cur = null;
  for (const ln of lines) {
    const m = ln.match(/^#{2,4}\s+(.+)$/);
    if (m) { cur = { title: m[1].trim(), lines: [] }; sections.push(cur); }
    else if (cur) cur.lines.push(ln);
    else intro.push(ln);
  }
  return { intro: intro.join('\n').trim(), sections: sections.filter(s => s.lines.join('').trim()) };
}
function debateSecClass(title) {
  if (/반박/.test(title)) return 'db-attack';
  if (/보완/.test(title)) return 'db-fix';
  if (/우선순위/.test(title)) return 'db-prio';
  return 'db-plain';
}
function bubbleContentHtml(msg) {
  const text = msg.text || '';
  if (!msg.round || !/^reb\d$/.test(msg.round)) return `<div class="md">${mdToHtml(text)}</div>`;
  const { intro, sections } = splitDebateSections(text);
  if (sections.length < 2) return `<div class="md">${mdToHtml(text)}</div>`;
  const parts = sections.map(sec => `<div class="db-sec ${debateSecClass(sec.title)}">
      <div class="db-sec-head">${inlineMd(escapeHtml(sec.title))}</div>
      <div class="md">${mdToHtml(sec.lines.join('\n'))}</div>
    </div>`).join('');
  return `${intro ? `<div class="md db-intro">${mdToHtml(intro)}</div>` : ''}<div class="db-secs">${parts}</div>`;
}
function roundInfoFor(key) {
  if (!key) return null;
  const map = debate3RoundMap(activeRebuttCount());
  return map[key] || null;
}
function lensBadgeHtml(lensId) {
  const L = lensId && LENSES[lensId];
  if (!L) return '';
  return `<span class="badge lens" title="반박 관점(Lens) — 관점 엇갈리게 배치">${L.icon} ${escapeHtml(L.name)}</span>`;
}
function topicBannerHtml(msg) {
  const demo = !!msg.demo;
  const extra = [];
  if (msg.mode === 'debate3') extra.push(`⚔️ 반박 ${clampRebutt(msg.rebutCount || 1)}회`);
  if (msg.lensMix) extra.push('🎭 관점 엇갈리게 ON');
  const D = DEPTH_MODES[msg.depth] || null;
  if (D) extra.push(`${D.icon} ${D.name} 모드`);
  extra.push(`🌐 웹검색 ${msg.webSearch ? 'ON' : 'OFF'}`);
  if (msg.ctxCount) extra.push(`🧷 맥락 ${msg.ctxCount}항목`);
  if (msg.attCount) extra.push(`📎 첨부 ${msg.attCount}개`);
  if (msg.memCount) extra.push(`🧠 이전 결정 ${msg.memCount}건 참조`);
  return `<div class="topic-banner${demo ? ' is-demo' : ''}">
    <div class="tb-top"><span aria-hidden="true">📌</span><b>회의 주제</b>
      <span class="badge ${demo ? 'demo' : 'live'}">${demo ? '데모 모의 응답 · 실제 호출 없음' : '실제 API 회의 · 사용료 발생'}</span>
    </div>
    <div class="tb-topic">${escapeHtml(msg.topic)}</div>
    ${msg.contextSummary ? `<div class="tb-ctx" title="모든 팀원과 PM 프롬프트에 [배경·제약·참고 자료]로 공통 전달됨">🧷 ${escapeHtml(msg.contextSummary)}</div>` : ''}
    ${msg.attSummary ? `<div class="tb-ctx" title="모든 팀원과 PM 프롬프트에 [첨부 문서 자료]·이미지로 전달됨">📎 첨부: ${escapeHtml(msg.attSummary)}</div>` : ''}
    ${msg.memSummary ? `<div class="tb-ctx mem" title="모든 팀원과 PM 프롬프트에 [이전 회의 결정 기억] 블록으로 전달됨">🧠 이전 결정 참조: ${escapeHtml(msg.memSummary)}</div>` : ''}
    <div class="tb-meta">${escapeHtml(msg.modeName)}${extra.length ? ' · ' + extra.join(' · ') : ''} · ${formatClock(msg.at)} 시작 · 🗜 라운드 요약 압축 ${msg.compact ? 'ON' : 'OFF (전문 전달)'}</div>
  </div>`;
}
function messageHtml(msg) {
  const m = getMember(msg.memberId) || { avatar: '?', color: '#7c9cff' };
  const color = m.color || '#7c9cff';
  if (msg.typing) {
    const rt = roundInfoFor(msg.round);
    return `<div class="msg typing" style="--mc:${color}">
      <div class="avatar" style="--mc:${color}">${escapeHtml(m.avatar)}</div>
      <div class="msg-body">
        <div class="msg-meta">
          <span class="msg-name">${escapeHtml(msg.name)}</span>
          ${rt ? `<span class="badge round r-${rt.key}">${escapeHtml(rt.tag)}</span>` : ''}
          ${lensBadgeHtml(msg.lensId)}
          ${msg.role ? `<span class="badge role">${escapeHtml(msg.role)}</span>` : ''}
          ${msg.demo ? '<span class="badge demo">데모/모의 응답</span>' : '<span class="badge live">실제 API</span>'}
        </div>
        <div class="bubble typing-bubble"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${escapeHtml(msg.label || '생각하는 중...')}</span></div>
      </div>
    </div>`;
  }
  const badges = [];
  const rInfo = roundInfoFor(msg.round);
  if (rInfo) {
    badges.push(`<span class="badge round r-${rInfo.key}" title="${escapeHtml(rInfo.desc)}">${escapeHtml(rInfo.tag)}</span>`);
  }
  badges.push(lensBadgeHtml(msg.lensId));
  if (msg.role) badges.push(`<span class="badge role">${escapeHtml(msg.role)}</span>`);
  if (msg.modelLabel) badges.push(`<span class="badge model${msg.fallback ? ' fallback' : ''}"${msg.fallback ? ` title="과부하·일시 오류로 ${escapeHtml(msg.fallbackFrom || '선택한 모델')} 대신 자동 전환된 모델이 응답했어요"` : ''}>${escapeHtml(msg.modelLabel)}</span>`);
  if (msg.webSearchFallback) {
    badges.push('<span class="badge web warn" title="선택한 모델·티어에서 Google 검색 도구가 거부(400)되어 웹검색 없이 일반 응답으로 자동 재시도했어요">⚠ 웹검색 미지원 모델 → 일반 응답</span>');
  } else if (msg.webSearchUsed) {
    const nSrc = Array.isArray(msg.sources) ? msg.sources.length : 0;
    badges.push(`<span class="badge web" title="Gemini Google Search 실시간 웹검색${nSrc ? ' — 출처 ' + nSrc + '개 확보' : ' — 인용 출처 없음'}">🌐 웹검색${nSrc ? ' · 출처 ' + nSrc + '개' : ''}</span>`);
  } else if (Array.isArray(msg.sources) && msg.sources.length) {
    badges.push(`<span class="badge web" title="응답에 포함된 인용 주석(url_citation)에서 추출한 출처">🔗 인용 출처 ${msg.sources.length}개</span>`);
  }
  if (msg.imageFallback) {
    badges.push(`<span class="badge web warn" title="선택한 모델이 이미지 입력을 받지 않아(400 등) 이미지 파트를 빼고 텍스트만으로 자동 재시도했어요">${escapeHtml(ATTACH_IMAGE_FALLBACK_LABEL)}</span>`);
  } else if (msg.imagesSent) {
    badges.push('<span class="badge att" title="첨부 이미지를 선택한 모델에 직접 전달했어요">🖼 이미지 참조</span>');
  }
  if (msg.attCount) badges.push(`<span class="badge att" title="첨부 문서 자료가 이 발언의 프롬프트에 포함됐어요">📎 첨부 ${msg.attCount}개 참조</span>`);
  if (msg.memRefCount) badges.push(`<span class="badge mem" title="${escapeHtml('참조한 이전 결정: ' + (msg.memRefTitles || '') + ' — 선택한 이전 결정 기억이 이 발언의 프롬프트에 포함됐어요')}">🧠 이전 결정 ${Number(msg.memRefCount) || 0}건 참조</span>`);
  if (msg.demo) badges.push('<span class="badge demo" title="실제 AI 호출 없이 미리 준비된 모의 응답입니다">데모/모의 응답</span>');
  else if (msg.modelLabel) badges.push('<span class="badge live">실제 API</span>');

  const stats = [];
  if (typeof msg.durationMs === 'number') stats.push(`⏱ ${(msg.durationMs / 1000).toFixed(1)}초`);
  if (msg.demo) {
    if (msg.inTok != null) stats.push(`in ~${fmtNum(msg.inTok)} · out ~${fmtNum(msg.outTok || 0)} tok(추정)`);
    else if (msg.outTok != null) stats.push(`~${fmtNum(msg.outTok)} tok(추정)`);
    stats.push('데모 · 과금 없음');
  } else {
    if (msg.inTok != null || msg.outTok != null) stats.push(`in ${fmtNum(msg.inTok || 0)} · out ${fmtNum(msg.outTok || 0)} tok`);
    if (typeof msg.costUsd === 'number') stats.push(`≈ ${fmtKrwWon(msg.costUsd * USD_KRW)} (${fmtUsd(msg.costUsd)})`);
  }
  if (msg.compact) stats.push('🗜 요약 압축');

  let bubble;
  if (msg.error) {
    bubble = `<div class="bubble error-bubble"><div class="md"><p>⚠️ ${escapeHtml(msg.text || '호출에 실패했어요.')}</p></div></div>`;
  } else {
    bubble = `<div class="bubble">${bubbleContentHtml(msg)}</div>`;
  }
  const srcBlock = (!msg.error && Array.isArray(msg.sources) && msg.sources.length)
    ? sourcesChipsHtml(msg.sources, { demo: !!msg.demo, queries: msg.webSearchQueries || [] })
    : '';
  return `<div class="msg${msg.error ? ' is-error' : ''}" style="--mc:${color}">
    <div class="avatar" style="--mc:${color}">${escapeHtml(m.avatar)}</div>
    <div class="msg-body">
      <div class="msg-meta"><span class="msg-name">${escapeHtml(msg.name)}</span>${badges.join('')}</div>
      ${stats.length ? `<div class="msg-stats">${stats.join(' · ')}</div>` : ''}
      ${msg.replyLabel ? `<div class="reply-to">${escapeHtml(msg.replyLabel)}</div>` : ''}
      ${bubble}
      ${srcBlock}
    </div>
  </div>`;
}
function scrollTimelineToBottom() {
  if (el.timeline.scrollHeight > el.timeline.clientHeight + 4 && getComputedStyle(el.timeline).overflowY === 'auto') {
    el.timeline.scrollTo({ top: el.timeline.scrollHeight, behavior: 'smooth' });
  } else if (state.running && isNarrow()) {
    // 모바일(세로 스택): 새 말풍선이 보이도록 화면을 따라 내려감
    const last = el.timeline.lastElementChild;
    if (last) {
      const rect = last.getBoundingClientRect();
      if (rect.bottom > window.innerHeight - 20) {
        window.scrollBy({ top: Math.min(rect.bottom - window.innerHeight + 90, 420), behavior: 'smooth' });
      }
    }
  } else {
    const doc = document.documentElement;
    if (window.innerHeight + window.scrollY >= doc.scrollHeight - 280) {
      window.scrollTo({ top: doc.scrollHeight, behavior: 'smooth' });
    }
  }
}
function isNarrow() { return window.matchMedia('(max-width: 1040px)').matches; }
function scrollIntoViewWithBar(elem) {
  if (!elem) return;
  const y = elem.getBoundingClientRect().top + window.scrollY - 78;
  window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
}

/* ---------------- 최종 결론 카드 ---------------- */
/* ---------------- 최종 결론 카드 (v2 5섹션 + 구버전 3섹션 하위 호환) ---------------- */
function conclusionLegacyHtml(c, d3, rc) {
  const li = txt => `<li>${inlineMd(escapeHtml(txt))}</li>`;
  return `<div class="conc-grid">
      <div class="conc-block">
        <h4>${d3 ? `✅ ${rc}회 반박을 통과한 최종 합의안` : '✅ 최종 합의 요약'}</h4>
        ${(c.summary || []).length ? `<ul>${c.summary.map(li).join('')}</ul>` : '<p class="muted small">내용 없음</p>'}
      </div>
      <div class="conc-block">
        <h4>${d3 ? '⚠️ 끝까지 남은 쟁점' : '⚠️ 남은 쟁점'}</h4>
        ${(c.issues || []).length ? `<ul>${c.issues.map(li).join('')}</ul>` : '<p class="muted small">남은 쟁점 없음</p>'}
      </div>
      <div class="conc-block actions">
        <h4>${d3 ? '🚀 실행 체크리스트' : '🚀 바로 실행할 액션 아이템'}</h4>
        <div class="checklist">
          ${(c.actions || []).length ? c.actions.map((x, i) => `<button type="button" class="check-item${state.checkedActions.has(i) ? ' done' : ''}" data-ci="${i}">
            <span class="box" aria-hidden="true">${state.checkedActions.has(i) ? '☑' : '☐'}</span>
            <span class="txt">${inlineMd(escapeHtml(x))}</span>
          </button>`).join('') : '<p class="muted small">액션 아이템 없음</p>'}
        </div>
      </div>
    </div>
    ${c.parseOk === false ? '<p class="hint">PM 응답에서 정해진 섹션 제목을 찾지 못해 전체 응답을 ‘최종 합의 요약’에 담았어요.</p>' : ''}`;
}
function isV2Conclusion(c) {
  return !!(c && c.v === 2 && c.sections && (c.sections.rec || c.sections.table || c.sections.survived || c.sections.deliverable || c.sections.unknowns));
}
/* 새 PM 결론 카드 — 🏆 최종 추천안 / 📊 비교·수치 표 / ⚔️ 살아남은 근거·기각 / ❓ 추가 확인 / 🛠️ 실행 산출물 */
function conclusionV2Html(c) {
  const S = c.sections || {};
  const has = k => !!(S[k] && String(S[k]).trim());
  const mdBody = (k, empty) => has(k) ? `<div class="md">${mdToHtml(S[k])}</div>` : `<p class="muted small">${empty}</p>`;
  const block = (key, cls, title, sub, body, copy) => `<section class="cv2-block ${cls}">
      <div class="cv2-head">
        <h4>${title}${sub ? ` <span class="cv2-sub">${sub}</span>` : ''}</h4>
        ${copy && has(key) ? `<button type="button" class="btn ghost sm cv2-copy" data-copy="${key}" title="이 산출물만 마크다운으로 복사">📋 복사</button>` : ''}
      </div>
      ${body}
    </section>`;
  const tableBody = (c.tableData && Array.isArray(c.tableData.headers) && Array.isArray(c.tableData.rows) && c.tableData.rows.length)
    ? tableHtmlFromData(c.tableData)
    : mdBody('table', '표 없음');
  return `<div class="cv2">
    ${block('rec', 'rec', '🏆 최종 추천안', '(1개 결정)', mdBody('rec', '내용 없음'))}
    ${block('table', 'table', '📊 핵심 비교·수치 표', '', tableBody)}
    <div class="cv2-two">
      ${block('survived', 'survived', '⚔️ 반박에서 살아남은 근거 vs 기각된 주장', '', mdBody('survived', '정리 없음'))}
      ${block('unknowns', 'unknowns', '❓ 추가 확인 필요', '(추정·미검증)', mdBody('unknowns', '없음'))}
    </div>
    ${block('deliverable', 'deliverable', '🛠️ 바로 쓰는 실행 산출물', '', mdBody('deliverable', '산출물 없음'), true)}
  </div>`;
}
function copyConclusionSection(key) {
  const c = state.conclusion;
  if (!c || !c.sections || !c.sections[key]) return;
  const text = String(c.sections[key]).trim();
  const msg = key === 'deliverable' ? '📋 실행 산출물을 복사했어요 — 바로 붙여넣어 쓰세요' : '📋 결론 섹션을 복사했어요';
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? msg : '복사에 실패했어요. .md 저장을 이용해 주세요.');
    } catch (e) { toast('복사에 실패했어요. .md 저장을 이용해 주세요.'); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast(msg)).catch(fallback);
  else fallback();
}
function renderConclusion() {
  const c = state.conclusion;
  if (!c) { el.conclusionWrap.innerHTML = ''; syncPrintArea(); return; }
  const d3 = c.mode === 'debate3';
  const rc = clampRebutt(c.rebutCount || 1);
  const rcLabel = `${rc}회 반박·보완`;
  const rcBadgeKey = rc === 3 ? 'reb3' : (rc === 2 ? 'reb2' : 'reb1');
  const v2 = isV2Conclusion(c);
  const D = c.depth && DEPTH_MODES[c.depth] ? DEPTH_MODES[c.depth] : null;
  // 🔗 참고 출처 — 이 결론이 참조한 출처(결론 자체의 출처 + 회의 발언에서 확보된 출처)를 URL 기준 중복 제거
  const srcList = sanitizeSources((Array.isArray(c.sources) ? c.sources : []).concat(collectSources(state.messages, null)));
  const srcHtml = srcList.length
    ? `<div class="conc-sources">${sourcesChipsHtml(srcList, { demo: !!c.demo, label: '🔗 참고 출처 ' + srcList.length + '개', cls: 'conc' })}</div>`
    : '';
  el.conclusionWrap.innerHTML = `<div class="conclusion${c.demo ? ' is-demo' : ''}${v2 ? ' is-v2' : ''}">
    <div class="conc-head">
      <div class="conc-title">${v2 ? '🏆 최종 결론 카드 — 바로 쓰는 산출물' : (d3 ? `🏁 ${rcLabel} 최종 결론 카드` : '🧾 최종 결론 카드')}</div>
      <div class="conc-badges">
        <span class="badge ${c.demo ? 'demo' : 'live'}">${c.demo ? '데모/모의 응답' : '실제 API 응답'}</span>
        ${d3 ? `<span class="badge round r-${rcBadgeKey}">⚔️ ${rcLabel} 통과</span>` : ''}
        ${d3 && c.lensMix ? '<span class="badge lens">🎭 관점 엇갈리게 배치</span>' : ''}
        ${D ? `<span class="badge depth">${D.icon} ${D.name} 모드</span>` : ''}
        ${c.modelLabel ? `<span class="badge model${c.fallback ? ' fallback' : ''}"${c.fallback ? ` title="과부하·일시 오류로 ${escapeHtml(c.fallbackFrom || '선택한 모델')} 대신 자동 전환된 모델이 응답했어요"` : ''}>${escapeHtml(c.modelLabel)}</span>` : ''}
      </div>
    </div>
    ${v2 ? conclusionV2Html(c) : conclusionLegacyHtml(c, d3, rc)}
    ${conclusionMemoryHtml(c)}
    ${srcHtml}
    ${shareBarHtml(c)}
  </div>`;
  syncPrintArea();
  updateActionButtons();
}

/* ---------------- 데모 모의 응답 데이터 ---------------- */
const GENERIC_PACK = {
  id: 'generic',
  replies: {
    gpt: {
      relay: `「{topic}」를 사용자 관점에서 먼저 정리해 볼게요.

**누구의 어떤 불편을 푸는가**
- 이 주제에 관심은 있지만 시간이 부족한 1인 사용자
- 첫 경험에서 10초 안에 가치를 보여 주는 게 승부처예요

**제안**
- MVP는 기능 3개 이하로 줄이기
- 무료로 맛보기 → 유료 전환 훅은 딱 1개만
- 이름·한 줄 소개·가격을 먼저 정하면 다음 결정이 빨라집니다`,
      brainstorm: `방향 3가지로 정리해요.
- **A. 작게 시도**: 1주 안에 결과물 1개 만들기
- **B. 조사 먼저**: 비슷한 사례 5개 비교하기
- **C. 사람에게 묻기**: 지인 3명에게 반응 확인

A와 C를 같이 하는 게 가장 빠릅니다.`,
      r1: `「{topic}」의 출발점을 사용자 관점에서 정리해요.
- 타깃을 한 문장으로 좁히기: "누가, 어떤 상황에서, 무엇을 얻는가"
- 첫 경험의 '와' 포인트 1개를 정하기
- 기능은 3개 이하, 가격·이름은 나중이 아니라 처음에 정하기`,
      r2: `다른 의견 받아 보완할게요.
- 조사(B)에 시간을 많이 쓰지 말고, 작게 시도(A)하면서 배우는 쪽이 빠릅니다
- 지인 3명 반응(C)은 1주 안에 끝내기
- 비용 상한은 월 3만 원 이내로 잡죠`,
    },
    claude: {
      relay: `기획을 구조로 옮겨 볼게요.

**실행 구조**
1. 이번 주: 가장 작은 결과물 1개
2. 다음 주: 확인할 지표 1개
3. 2주 뒤: 계속/접기 판단 기준 1개

**도구**
- 지금 쓰는 캘린더·메모 그대로 시작
- 자동화·서버는 필요해질 때만 붙이기`,
      brainstorm: `구조 관점 3가지예요.
- **A. 1페이지 기획서**: 목표·타깃·할 일 3개
- **B. 체크리스트 운영**: 주간 3개 항목 체크
- **C. 회고 노트**: 15분 회고로 다음 주 조정

A로 시작해 B로 굴리고 C로 다듬는 순서를 추천합니다.`,
      r1: `구조 관점에서 정리하면,
- 목표를 한 문장으로, 할 일은 3개 이하로
- '안 할 일'을 1줄 적어 범위가 커지는 걸 막기
- 2주 뒤 판단 기준을 지금 미리 적어 두기`,
      r2: `구조 관점 보완이에요.
- 1페이지 기획서에 '안 할 일'을 1줄 넣으면 범위가 안 커져요
- 체크리스트는 3개 이하, 주 1회만 점검
- 2주 뒤 계속/접기 기준을 미리 적어 두면 미련이 줄어듭니다`,
    },
    gemini: {
      relay: `리스크·팩트 체크입니다.
- ⚠️ 비슷한 시도 사례 2~3개를 찾아 가격·기간을 비교해 보세요
- ⚠️ 비용: 돈·시간 모두 '상한선'을 먼저 정하기 (예: 월 3만 원·주 4시간)
- ⚠️ 법·약관: 저작권, 개인정보, 과장 표현 확인
- 확인되지 않은 수치는 '추정'이라고 표시하기`,
      brainstorm: `점검 항목이에요.
- 시장·경쟁 사례 2~3개 조사
- 비용 상한과 기간 정하기
- 법적 리스크(저작권·개인정보·표현) 체크
- 중단 기준도 미리 정해 두기`,
      r1: `「{topic}」의 리스크부터 짚을게요.
- ⚠️ 시장·경쟁 사례를 최소 2~3개 확인하고 가격·기간을 비교
- ⚠️ 돈과 시간의 상한선을 먼저 정하기
- ⚠️ 저작권·개인정보·과장 표현 점검`,
      r2: `교차 검증했어요.
- 비용·기간 상한과 중단 기준이 들어가서 리스크는 낮습니다
- 수치는 출처를 함께 적고, 추정은 '추정'으로 표시하세요
- 개인정보·민감 자료는 외부 도구에 올리지 않는 규칙을 추가하면 좋아요`,
    },
  },
  pm: {
    v2: {
      rec: `- **결정**: 「{topic}」는 **1주 안에 결과물 1개 공개**로 시작 — 기능 3개 이하, 비용 상한 월 3만 원(추정), 투입 주 4시간
- **왜**: ① 첫 반응을 7일 안에 받아야 계속/접기를 판단할 수 있고 ② 도구는 지금 쓰는 캘린더·메모로 충분하며 ③ 지인 3명 반응 + 사례 1개면 검증이 3일 안에 끝나요
- **버린 대안**: '조사 먼저(사례 5개 비교)'는 공개가 2주 늦어져요 / '월 구독 먼저'는 아직 지불 의사를 확인하지 않아 이릅니다`,
      table: `| 항목 | 추천안: 1주 결과물 1개 | 대안 A: 조사 먼저 | 대안 B: 지인 3명 반응 |
|---|---|---|---|
| 초기 비용 | 0원~3만 원(추정) | 0원 | 커피 3잔(추정) |
| 걸리는 시간 | 1주 · 주 4시간 | 2~3주 | 3일 |
| 핵심 리스크 | 결과물이 약해 반응 0건 | 공개가 늦어 기세가 꺾임 | 지인이라 의례적 반응 |
| 기대효과 | 실제 사용 반응 3건 | 비교표 1장 | 방향 확인 1회 |`,
      survived: `- ✅ **ChatGPT** — "10분 체험"처럼 첫 화면에서 결과물 1개를 보여 주는 약속 채택 (10분 → 결과물 1개)
- ✅ **Claude** — 1페이지 기획서(목표·타깃·할 일 3개·안 할 일 1개)와 2주 판단 기준 채택
- ✅ **Gemini** — 비용 월 3만 원·시간 주 4시간 상한, 샘플 출처 표기 채택
- ❌ **기각** — ChatGPT '공유 버튼·확산 기능'은 1주 공수에 맞지 않아 기각 / Gemini '사례 5개 전수 조사'는 30분·1개로 축소`,
      deliverable: `**① 1페이지 기획서 골격**
- 목표: 「{topic}」 첫 결과물 1개를 7일 안에 공개
- 타깃: (한 문장) 시간은 없지만 결과물이 필요한 1인 사용자
- 이번 주 할 일 3개: ① 결과물 1개 제작(2시간) ② 반응 받을 3명 정하기 ③ 7일째 공개
- 안 할 일: 유료화·자동화·기능 추가

**② 첫 7일 실행표**
| 일차 | 할 일 | 시간 |
|---|---|---|
| D1 | 기획서 1장 작성 · 이름/한 줄 소개 확정 | 40분 |
| D2~D4 | 결과물 1개 제작 | 2시간 |
| D5 | 지인 3명에게 미리 보여 주고 반응 1줄씩 받기 | 30분 |
| D6 | 반응 반영 1곳 수정 | 40분 |
| D7 | 공개 + 반응 수 기록 → 계속/접기 판단 | 30분 |`,
      unknowns: `- 실제 수요: 비슷한 결과물에 돈을 낼 사람이 있는지 — 지인 3명 반응 + 커뮤니티 1곳 공개로 확인
- 비용 상한 월 3만 원은 추정 — 유료 도구 가격표를 1회 확인
- 2주 뒤 판단 기준(반응 3건)의 근거는 추정 — 1주 차 실측으로 조정`,
    },
    summary: [
      '「{topic}」는 **작게 시도 → 1주 안에 결과물 1개**로 시작',
      '1페이지 기획서에 목표·타깃·할 일 3개·안 할 일 1개 적기',
      '비용은 월 3만 원·시간은 주 4시간 상한, 2주 뒤 계속/접기 기준 정하기',
      '지인 3명 반응과 사례 조사 2~3개는 1주 안에 끝내기',
    ],
    issues: [
      '2주 뒤 판단 기준을 무엇으로 할지(결과물 수? 반응 수?)',
      '비용 상한을 월 3만 원으로 둘지 더 낮출지',
    ],
    actions: [
      '1페이지 기획서(목표·타깃·할 일 3개·안 할 일 1개) 작성',
      '비슷한 사례 2~3개 조사해 비교표 만들기',
      '지인 3명에게 아이디어 반응 묻기',
      '2주 뒤 점검 날짜 캘린더에 잡기',
    ],
  },
};

const DEMO_PACKS = [
  {
    id: 'shorts',
    match: /숏폼|쇼츠|숏츠|편집|영상|컷플로우|cutflow/i,
    replies: {
      gpt: {
        relay: `「{topic}」를 사용자 관점에서 먼저 정리해 볼게요.

**누가 쓸까**
- 스마트폰으로 매일 1개 이상 숏폼을 올리는 1인 셀러·소상공인·부업러
- 편집 앱은 깔기 싫고 "올리면 얼추 나오는" 결과물을 원하는 사람

**첫 경험의 승부처**
- 샘플 1개 불러오기 → 30초 안에 9:16 영상 1개 완성되는 '와' 포인트
- 가입·로그인 없이 브라우저에서 바로 체험 (지금 시안처럼)

**수익화 훅 제안**
- 무료: 워터마크 + 720p + 월 3개
- 유료(월 6,900원 정가): 워터마크 제거 · 1080p · 자막 템플릿 · 월 30개
- 첫 달 반값 체험으로 결제 전환을 유도`,
        brainstorm: `아이디어 3개 던져 볼게요.
1. **카드뉴스→숏폼**: 블로그 글 링크만 넣으면 문장을 컷으로 잘라 자막 영상으로
2. **상품 사진 5장→리뷰 숏폼**: 스마트스토어 상품 링크로 15초 홍보 영상
3. **월 구독 대신 크레딧**: 영상 1개당 300원, 10개 묶음 2,400원

첫 경험이 제일 쉬운 건 2번(상품 사진→리뷰 숏폼)이라고 봐요. 셀러가 바로 쓸 수 있으니까요.`,
        r1: `「{topic}」의 출발점을 사용자 관점에서 정리해요.
- 타깃: 스마트폰으로 숏폼을 올리는 1인 셀러·소상공인
- 가입·로그인 없이 샘플 1클릭 → 30초 안에 결과물 1개
- 무료는 워터마크·720p·월 3개, 유료는 1080p·워터마크 제거·월 30개
- 가격은 월 3,900원 베타로 시작해 인지도를 쌓기`,
        r2: `Claude·Gemini 의견 받아 보완할게요.
- Gemini가 짚은 서버 렌더 적자 리스크, 맞아요 → **브라우저 내보내기를 기본**으로 가고 서버는 유료 전용 옵션으로만
- Claude의 '템플릿 팩 판매'는 좋은데 브랜드가 흩어질 수 있어요 → 공식 템플릿은 무료 3종, 프리미엄 팩은 구독 혜택으로 묶죠
- Vrew·CapCut과 정면 비교 대신 '상품 사진 → 리뷰 숏폼'처럼 상황별 템플릿을 전면에`,
      },
      claude: {
        relay: `기획을 구현 가능한 구조로 바꿔 볼게요.

**MVP 범위 3개만**
1. 업로드 → 자동 컷편집(비트·밝기 휴리스틱)
2. 자막 템플릿 3종 + 브라우저 TTS
3. 9:16 WebM 내보내기

**아키텍처 (단계별)**
- 1단계: 100% 브라우저(서버 0원) — 지금 시안 그대로
- 2단계: 결제·계정만 서버 또는 결제 링크로 대체
- 3단계: 서버 FFmpeg → MP4, Whisper 자막 고도화

**개발 순서**
- 이번 주: 시안 피드백 반영(내보내기 화질, 자막 위치)
- 다음 주: 결제 붙이고 베타 10명 모집
- 무리한 로그인·클라우드 저장은 MVP에서 빼요`,
        brainstorm: `구조 관점에서 3가지 방향이에요.
- **A. 브라우저 단독형**: 지금 시안 유지, 서버비 0원 · 수익은 결제 링크
- **B. 하이브리드**: 렌더만 서버, 자막·보컬은 브라우저 → 화질↑ 비용 소량
- **C. 템플릿 팩 판매**: 앱은 무료, 자막·BGM 템플릿 팩을 3,000~5,000원에 판매

MVP에 제일 안전한 건 A이고, C는 현금흐름을 빨리 만드는 보조 수단이에요.`,
        r1: `구조 관점에서 3가지만 추리면,
1. 브라우저 단독 렌더(서버 0원) — 지금 시안 그대로
2. 자막 템플릿 3종 + 브라우저 TTS + 9:16 WebM 내보내기
3. 결제는 스마트스토어·네이버페이 링크로 최소 구현`,
        r2: `GPT·Gemini 논점에 기술적으로 답할게요.
- 60초 제한은 canvas 메모리 보호에도 맞습니다 → 59초 초과 시 자동 분할 대신 안내 문구로 처리
- 워터마크·720p 제한은 브라우저 렌더 단계에서 캔버스 크기·오버레이로 쉽게 구현 가능해요
- '상품 사진 → 리뷰 숏폼' 템플릿은 2단계로 넣고, MVP는 샘플 1클릭 시연 유지
- 결제는 스마트스토어·네이버페이 링크로 먼저 열고 구독으로 확장을 권합니다`,
      },
      gemini: {
        relay: `리서치·리스크 체크입니다.

**시장**
- CapCut·VLLO·Canva 등 강자가 이미 무료 기능을 많이 줍니다 → '브라우저에서 설치 없이'가 차별점이어야 해요
- 국내 숏폼 편집 앱 광고는 '자막 템플릿'과 '저작권 안전 BGM'이 클릭을 만듭니다

**리스크**
- ⚠️ 저작권: 샘플 이미지·BGM은 직접 생성한 것만 사용 (지금 시안 방향 좋아요)
- ⚠️ 브라우저 부담: 긴 영상은 메모리 초과 가능 → 60초 이하 제한 안내
- ⚠️ 서버 FFmpeg를 무료로 열면 비용 발생 → 브라우저 렌더 유지가 안전

**팩트 체크**
- '설치 없이 · 무료 체험' 문구는 지금 시안과 일치합니다`,
        brainstorm: `외부 자료 기준으로 정리해요.
- 비슷한 도구: Canva·CapCut·Vrew(국내, 자막 특화)가 무료 티어를 크게 열어 둠
- 차별점 후보: '설치 0 · 회원가입 0 · 무료 체험' / '한국어 자막 템플릿'
- 주의: Vrew·CapCut과 직접 비교하지 말고 '가볍게 한 컷'으로 포지션 분리
- 비용: 서버 렌더는 영상 1개당 수백 원대 추정 → 무료 사용자 남용 시 적자

무료 사용자는 720p·워터마크 + 60초 이하만 허용하는 게 안전해요.`,
        r1: `「{topic}」의 리스크부터 짚어요.
- ⚠️ 강자(CapCut·VLLO·Vrew)가 무료 기능을 많이 제공 → '설치 0·가입 0' 차별점 필요
- ⚠️ 서버 렌더는 무료로 열면 적자 → 브라우저 렌더 유지
- ⚠️ 저작권: 샘플 이미지·BGM·폰트를 직접 생성/OFL만 사용
- WebM은 일부 플랫폼 업로드 호환성이 낮을 수 있음`,
        r2: `두 분 의견 교차 검증했어요.
- 서버 렌더 기본(GPT)과 브라우저 기본(Gemini) 사이에서 **브라우저 기본 + 유료 옵션**이 비용·상황 모두 맞습니다
- 다만 WebM은 일부 편집 앱·인스타그램 업로드와 호환성이 낮을 수 있어요 → 유료 전환 시 MP4 제공을 명확히 안내
- '월 6,900원'은 국내 무료 경쟁을 감안하면 초기는 **월 3,900원 베타**가 전환율에 유리
- 저작권: 합성 BGM은 안전, 폰트도 OFL만 사용 확인`,
      },
    },
    pm: {
      v2: {
        rec: `- **결정**: **브라우저 단독(서버 0원) 숏폼 편집 앱** — MVP 3기능(자동 컷편집 · 자막 템플릿 3종 · 9:16 WebM 내보내기), 베타 월 **3,900원**(첫 달 반값 1,950원), 무료는 720p·워터마크·월 3개
- **왜**: ① 서버 렌더를 열면 영상 1개당 수백 원대 적자(추정)라 브라우저 렌더가 안전하고 ② '설치 0 · 가입 0 · 한국어 자막 템플릿'이 CapCut·VLLO와 다른 차별점이며 ③ 샘플 1클릭 → 30초 안에 결과물 1개 체험이 전환 훅이에요
- **버린 대안**: '서버 FFmpeg MP4 렌더 기본'은 비용 폭주·개발 지연 / '월 크레딧 과금(영상 1개 300원)'은 가격 설명이 길어져 첫 체험을 막아요`,
        table: `| 항목 | 추천안: 브라우저 단독 + 베타 3,900원 | 대안 A: 서버 렌더 MP4 | 대안 B: 크레딧 과금 |
|---|---|---|---|
| 초기 비용 | 0원 (정적 웹) | 월 수만 원~수십만 원(추정) | 0원 |
| 걸리는 시간 | 시안 1주 → 베타 링크 2주 | +3~4주 (서버·인코딩) | +2주 (결제·계정) |
| 핵심 리스크 | WebM이 일부 플랫폼에서 업로드 호환 낮음 | 영상 1개당 수백 원 적자(추정) | 가격 거부감·설명 복잡 |
| 기대효과 | 샘플 3종 체험 → 결제 링크 전환 | 화질↑ | 소액 결제 시험 |`,
        survived: `- ✅ **ChatGPT** — 샘플 3종(베이커리·카페·육아용품) 첫 화면 노출 + '30초 안에 리뷰 숏폼 1개' 약속 채택(단, 문구는 "평균 30초대 체험"으로 완화)
- ✅ **Claude** — 100% 브라우저 렌더 · MVP 3기능 · 결제는 스마트스토어·네이버페이 링크로 최소 구현 채택
- ✅ **Gemini** — 서버 렌더 적자·WebM 호환성 리스크 지적 채택 → 유료 첫 달 MP4 1회 변환 포함, 폰트 OFL·샘플 직접 생성
- ❌ **기각** — '월 크레딧 과금'(ChatGPT) · '계정당 월 3회 상한'(Claude)은 MVP에 계정이 없어 기각, 2단계로 미룸`,
        deliverable: `**① 첫 화면 문안 (그대로 붙여넣기)**
- 제목: "상품 사진 5장 → 15초 리뷰 숏폼, 설치 없이 30초 만에"
- 부제: "가입 없이 샘플 1클릭 · 한국어 자막 템플릿 3종 · 9:16 세로 영상"
- 버튼: "무료로 샘플 체험하기"
- 요금: "유료 월 3,900원(첫 달 1,950원) — 1080p · 워터마크 제거 · 월 30개"

**② 베타 2주 실행표**
| 일차 | 할 일 | 완료 기준 |
|---|---|---|
| D1~D2 | 720p·워터마크 구분 문구, 유료 플랜 표시 | 시안에 문구 반영 |
| D3~D4 | 샘플 영상 3종(베이커리·카페·육아용품) 제작 | 3종 클립 재생 |
| D5 | 랜딩 1페이지 + 결제 링크(3,900원) 연결 | 링크 클릭 → 결제 화면 |
| D6~D7 | 지인 10명 테스트 링크 공유 · 반응 수집 | 완주 5명·의견 10건 |
| D8~D10 | 완주 막힌 지점 1~2개 수정 | 재테스트 완주율↑ |
| D11~D14 | 베타 모집 글 1개 + 후기 3건 확보 | 결제 1건(추정 목표) |

**③ 저작권 체크리스트**
- [ ] BGM·샘플 이미지·아이콘 직접 생성 또는 OFL/CC0만 사용
- [ ] 폰트 라이선스 목록 README에 기록
- [ ] '30초' 표현은 "평균 30초대"로 표기`,
        unknowns: `- 서버 렌더 비용(영상 1개당 수백 원)은 추정 — 유료 옵션 붙일 때 실측 필요
- WebM 업로드 호환이 낮은 플랫폼 목록 — 인스타·틱톡·유튜브 숏츠 각 1회 테스트
- 월 3,900원 지불 의사 — 지인 10명 테스트에서 결제 1건으로 확인`,
      },
      summary: [
        'MVP는 **브라우저 단독(서버 0원)** 유지: 업로드 → 자동 컷편집 → 자막 3종 → 9:16 WebM 내보내기 3기능에 집중',
        '수익화는 **무료 720p·워터마크 / 유료 1080p·워터마크 제거·월 30개**, 첫 달 베타가 월 3,900원',
        "차별점은 '설치 0 · 가입 0 · 한국어 자막 템플릿', 첫 체험은 샘플 1클릭 → 30초 내 영상 1개",
        '서버 렌더(MP4)는 유료 전용 옵션으로 후순위',
      ],
      issues: [
        '가격: 월 3,900원(베타) vs 6,900원(정가) — 베타 기간을 얼마나 둘지 미정',
        'WebM → MP4 변환을 언제 유료로 열지 (인스타 업로드 호환성 이슈)',
        "'상품 사진 → 리뷰 숏폼' 템플릿을 MVP에 넣을지 2단계로 뺄지",
      ],
      actions: [
        '시안(컷플로우)에 720p·워터마크 구분 문구 넣기',
        '베타 모집용 랜딩 1페이지 만들고 지인 10명에게 테스트 링크 공유',
        '유료 플랜(3,900원)과 결제 링크 초안 정하기',
        '샘플 영상 3종(베이커리·카페·육아용품) 추가 제작',
        '저작권 체크리스트(BGM·폰트·샘플 이미지) README에 기록',
      ],
    },
  },
  {
    id: 'kids',
    match: /유아|놀이북|학습지|pdf|아동|어린이|프린트\s*학습/i,
    replies: {
      gpt: {
        relay: `유아 교육 PDF는 부모의 "짧은 시간에 뭔가 해 주고 싶다"는 마음을 공략해야 해요.

**타깃**
- 4~7세 자녀를 둔 맞벌이 부모, 태블릿·A4 프린트 둘 다 가능한 집

**상품 아이디어 3개**
1. **한글 낱말 자르고 붙이기 놀이북** (오리기+붙이기, 30장)
2. **생활 습관 루틴 카드** (양치·정리·수면, 벽에 붙이는 포스터형)
3. **숫자 1~20 색칠하며 세기** (색칠+세기+스티커 보상)

**가격**
- 개당 3,900~5,900원, 번들(3종) 12,900원
- 미리보기 3장 무료 → 나머지는 구매 후 공개

첫 상품은 1번이 제일 검색·구매가 쉬워 보여요.`,
        brainstorm: `방향 3개 비교해요.
- **A. 낱말 자르고 붙이기 놀이북** — 한글 관심 시기(5~6세) 직격, 준비물 가위·풀
- **B. 생활 습관 루틴 카드** — 구매 결정이 빠르지만 대체재 많음
- **C. 숫자 색칠북** — 만들기는 쉬우나 차별점 약함

첫 상품은 A, 곁들이기로 B를 묶은 '한글+습관 번들'을 추천해요.`,
        r1: `「{topic}」를 부모 관점에서 정리해요.
- 타깃: 4~7세 자녀를 둔 맞벌이 부모
- "오늘 10분 엄마표 놀이"처럼 시간 절약 메시지로 접근
- 첫 상품은 한글 낱말 자르고 붙이기 놀이북(30장), 3,900원
- 미리보기 3장 무료로 맛보기 → 본편은 구매 후`,
        r2: `두 분 의견에 보완입니다.
- Claude의 '단품 먼저'는 맞지만, Gemini가 말한 리뷰 사진이 없으면 초기 전환이 약해요 → 체험단 5명에게 무료 제공하고 후기 사진을 받는 걸 제안해요
- '교육 효과' 표현은 빼고, **'오늘 10분 엄마표 놀이'**처럼 시간 절약 메시지로 가요
- 가격은 3,900원 단품 + 9,900원 번들 2단 구성이 깔끔해요`,
      },
      claude: {
        relay: `상품을 만드는 틀을 잡아 볼게요.

**제작 파이프라인**
- 원고(HTML) → A4 PDF 일괄 렌더 → 썸네일 5장 → 스마트스토어 등록
- 폰트는 OFL 라이선스만 사용
- 그림은 직접 생성(저작권 안전), 외부 사진은 넣지 않기

**구성안 (놀이북 30장)**
1. 표지·이용 안내(1p) 2. 낱말 카드 12장 3. 자르기·붙이기 8p 4. 색칠 5p 5. 보상 스티커 2p

**배포**
- PDF는 스마트스토어 '디지털 상품'으로 등록, 다운로드 링크·안내문 포함
- 인쇄 팁(흑백 모드, A4 100%, 단면)을 첫 장에 꼭 넣기`,
        brainstorm: `제작 관점 3가지예요.
- **A. 단품 30장 (3,900원)**: 부담 없는 진입 상품
- **B. 번들 3종 (9,900원)**: 객단가↑, 제작 시간은 2배
- **C. 월 신상 1종 구독**: 단골 형성엔 좋지만 매달 제작 부담 큼

처음엔 A 하나로 반응을 본 뒤, 잘 팔리면 B로 묶는 순서가 안전합니다.`,
        r1: `제작 관점에서 정리하면,
- HTML 원고 → A4 PDF 일괄 렌더로 30장을 반나절에
- 폰트 OFL · 일러스트 직접 생성으로 저작권 리스크 제거
- 인쇄 팁(흑백·A4 100%·단면)을 첫 장에 안내
- 단품 3,900원으로 먼저, 잘 되면 번들 9,900원`,
        r2: `기술적으로는 이렇게 정리돼요.
- 30장 PDF는 HTML→PDF로 반나절, 번들은 1일이면 만들 수 있어요
- 인쇄 잘림을 막으려고 여백 15mm·안내선 포함, 흑백 인쇄 테스트 이미지를 상세에 넣어요
- 체험단 후기 사진은 초상권 동의를 받는 문구를 함께 보내야 해요
- 단품과 번들의 겹치는 장은 재사용해서 제작 시간을 줄입니다`,
      },
      gemini: {
        relay: `시장·정책 리스크를 점검했습니다.
- 검색 키워드 수요: '한글 놀이책', '유아 워크시트', '프린트 학습지'는 꾸준한 검색이 있음
- 경쟁: 무료 프린트 사이트·구독형 학습지가 많음 → **'한 번 사면 끝나는 저렴한 PDF'** 포지션이 틈새
- ⚠️ 표시광고: '교육 효과' 과장 표현(예: '한 달이면 한글 완성') 금지
- ⚠️ 저작권: 폰트 라이선스(OFL 상업 이용 OK), 외부 일러스트 사용 금지
- 개인정보: 아이 이름·사진은 받지 않기 (주문 메모도 저장 안 함)

가격은 **3,900원 심리 가격대**가 전환에 좋아요.`,
        brainstorm: `외부 기준 정리해요.
- 타깃: 4~7세 부모, 구매 채널은 네이버 검색·맘카페·인스타
- 가격대: 유아 프린트 학습지는 3,000~10,000원이 무난
- 주의: '무료 배포'로 시작하면 유료 전환이 어려움 → 미리보기만 무료로
- 품질: 인쇄했을 때 잘 보이는 굵은 선·큰 글씨가 리뷰 만족도를 좌우

구매 후기 사진을 받으면 상세 페이지 전환율이 크게 올라요(개인정보 동의 문구 필요).`,
        r1: `「{topic}」의 리스크부터 짚어요.
- ⚠️ '한글 떼기' 같은 과장·교육효과 표현은 표시광고 위험
- ⚠️ 저작권: 폰트 OFL만, 외부 일러스트·사진 사용 금지
- ⚠️ 개인정보: 아이 이름·사진 수집하지 않기
- 시장: 무료 프린트 사이트와 구독형 학습지가 많아 '한 번 사면 끝'이 틈새`,
        r2: `최종 점검입니다.
- 3,900원·9,900원 가격대는 국내 유아 프린트 학습지 시장에서 무리 없어요
- '한글 떼기' 같은 표현은 과장 광고 소지 → **'한글 낱말 놀이'**로만 표기하세요
- 후기 사진은 동의받은 것만 사용, 아이 얼굴은 가리고 올리는 옵션을 안내하세요
- PDF에 출처·저작권 표기(© 토리스튜디오랩)를 넣으면 무단 공유 예방에 도움이 돼요`,
      },
    },
    pm: {
      v2: {
        rec: `- **결정**: 첫 상품은 **한글 낱말 자르고 붙이기 놀이북 30장 · 단품 3,900원**, 출시 3일 뒤 습관 카드 12장 묶은 **번들 9,900원** — 미리보기 3장 무료, 체험단 5명 후기
- **왜**: ① '한글 놀이책' 검색 수요가 꾸준하고 가격대 3,000~10,000원 사이에서 3,900원이 진입 장벽이 낮으며 ② '한 번 사면 끝'이 무료 프린트·구독형 학습지의 틈새이고 ③ 체험단 후기 5개가 첫 전환을 만들어요
- **버린 대안**: '번들 먼저 출시'는 제작이 2배라 출시가 늦어짐 / '월 신상 구독'은 매달 제작 부담이 커서 보류`,
        table: `| 항목 | 추천안: 단품 3,900원 → 번들 9,900원 | 대안 A: 번들 먼저 | 대안 B: 월 구독 |
|---|---|---|---|
| 초기 비용 | 0원 (PDF 직접 제작) | 0원 | 0원 |
| 걸리는 시간 | 2~3일 (원고 1일·인쇄 테스트 반나절) | 4~5일 | 매달 2~3일 |
| 핵심 리스크 | 첫 상품이 얇아 보임 | 출시 지연 | 제작 피로·해지 |
| 기대효과 | 단품 3,900원 첫 판매 | 객단가 9,900원 | 반복 매출 |`,
        survived: `- ✅ **ChatGPT** — 미리보기 3장을 가장 예쁜 페이지(표지·낱말 카드·색칠)로 고르기, "오늘 10분 엄마표 놀이" 메시지 채택(단, 자르기 포함 20분으로 정확히 표기)
- ✅ **Claude** — 템플릿 파이프라인(HTML 원고 → A4 PDF 일괄 렌더 → 썸네일 5장) · 구성 30장 채택
- ✅ **Gemini** — '한글 떼기' 등 교육 효과 과장 금지, 아이 이름·사진 수집 안 함, A4 흑백 인쇄 테스트 1회 채택
- ❌ **기각** — '맘카페 공개 모집'(GPT)은 홍보 규칙 확인 전엔 보류 / '후기 사진 크게'(GPT)는 얼굴 노출 동의가 필요해 사진별 동의로 축소`,
        deliverable: `**① 상세페이지 문안 (그대로 붙여넣기)**
- 제목: "오늘 10분 엄마표 놀이 — 한글 낱말 자르고 붙이기 놀이북 30장"
- 첫 줄: "가위·풀만 있으면 돼요. A4 흑백 인쇄 후 자르고 붙이면 낱말 카드 12장 + 붙이기 8장 + 색칠 5장 + 보상 스티커"
- 신뢰: "미리보기 3장 무료 공개 · 체험단 5명 소감"
- 가격: "단품 3,900원 / 낱말+습관 카드 번들 9,900원"
- 안내: "인쇄 팁 — 흑백 · A4 100% · 단면"

**② 출시 3일 실행표**
| 일차 | 할 일 | 완료 기준 |
|---|---|---|
| D1 | 원고 30장(표지·낱말 12장·자르기 8p·색칠 5p·스티커 2p) | PDF 1종 완성 |
| D1 | A4 흑백 인쇄 테스트 1회 · 여백·글자 크기 수정 | 사진 1장 확보 |
| D2 | 미리보기 이미지 5장 · 상세 문안 작성 | 상세 1페이지 |
| D2 | 체험단 5명 모집 문구 + 후기 사진 동의 문구 | 문구 2종 |
| D3 | 스마트스토어 디지털 상품 등록 · 단품 출시 | 상품 URL 1개 |
| D3+3일 | 번들(습관 카드 12장·스티커) 등록 | 번들 URL 1개 |

**③ 표현·권리 체크**
- [ ] '한글 떼기'·'교육 효과' 과장 표현 없음
- [ ] 아이 이름·사진 수집 안 함, 후기 사진은 사진별 동의 + 얼굴 가리기 옵션
- [ ] 폰트 OFL · 일러스트 직접 생성만 사용`,
        unknowns: `- 3,900원 판매량은 추정 — 출시 첫 주 조회·구매 수로 확인
- 맘카페 홍보 가능 여부 — 카페 규칙 1회 확인 후 결정
- '10분' 표현의 실제 소요(자르기 포함 20분) — 체험단 5명 시간 실측`,
      },
      summary: [
        '첫 상품은 **한글 낱말 자르고 붙이기 놀이북(30장)**, 단품 **3,900원** / 습관 카드 묶은 번들 **9,900원** 2단 구성',
        "미리보기 3장 무료 + 본편 유료, 체험단 5명 후기 사진으로 초기 신뢰 확보",
        "표현은 '한글 떼기' 대신 **'오늘 10분 엄마표 놀이'**, 과장·교육효과 표현 금지",
        '폰트는 OFL만, 일러스트는 직접 생성(저작권 안전), 아이 개인정보는 수집하지 않음',
      ],
      issues: [
        '체험단을 지인으로 할지 맘카페 공개 모집으로 할지',
        '번들 구성(한글+습관 카드)을 첫 출시에 넣을지 다음 달로 미룰지',
        '인쇄 안내(흑백·A4 100%·단면)를 상세 페이지 어디에 넣을지',
      ],
      actions: [
        '놀이북 30장 목차·원고 초안 작성(한글 낱말 12장 포함)',
        'A4 인쇄 테스트 1회 해 보고 여백·글자 크기 수정',
        '상세 페이지용 미리보기 이미지 5장 제작',
        '체험단 모집 문구와 후기 사진 동의 문구 작성',
        '스마트스토어 디지털 상품 등록 양식 확인(다운로드 링크·안내문)',
      ],
    },
  },
  {
    id: 'routine',
    match: /루틴|부업|시간\s*관리|시간표|생활\s*패턴|시간\s*지갑/i,
    replies: {
      gpt: {
        relay: `「{topic}」를 현실적인 하루로 그려 볼게요. 대사관 근무(주간) + 저녁 가족 시간이 있는 걸 전제로요.

**시간 지도**
- 평일 아침 6:00 기상 → 6:30~7:00 브리핑 확인·오늘 할 일 1개만 고르기
- 출근 전/점심 15분: 답장·주문 확인 같은 '손이 가는 일'
- 저녁 9:00~10:00: 딸 잠든 뒤 **딱 1시간** 부업 집중
- 주말 오전 2시간: 콘텐츠·상품 제작

**우선순위**
1. 매출과 직결되는 일(상품 등록·응대)
2. 다음 주에 쓸 콘텐츠 1개
3. 나머지는 '안 해도 되는 일' 목록으로`,
        brainstorm: `루틴 아이디어 3개예요.
- **A. 하루 1개 규칙**: 부업도 일도 '오늘 꼭 하나'만 정하고 나머지는 보너스
- **B. 시간 지갑제**: 하루 부업 60분을 크레딧처럼 쓰기 (20분 = 1크레딧)
- **C. 일요일 15분 주간 회의**: 나 혼자 하는 1인 회의로 다음 주 3가지 정하기

제일 효과가 큰 건 A이고, C는 지속성에 좋아요.`,
        r1: `2026년 12월의 현실을 전제로 정리해요.
- 평일 저녁 21:00~22:00 딱 1시간, 주말 오전 2시간
- 아침 6:30 브리핑 뒤 '오늘 부업 1개'만 고르기
- 점심 15분은 답장·주문 확인 같은 손이 가는 일만
- 일요일은 부업 0분으로 못 박기`,
        r2: `보완할게요.
- Gemini 말대로 첫 달은 주 3~4시간으로 낮춰요. A(하루 1개 규칙)와 잘 맞아요
- Claude의 '제작일/등록일' 분리는 저녁 1시간에 맥락 전환이 안 되니, 주 단위로만 나누는 게 현실적이에요
- 가족 시간 보호를 위해 **일요일은 부업 0분**을 규칙으로 못 박죠`,
      },
      claude: {
        relay: `루틴을 시스템으로 바꿔 볼게요.

**주간 리듬**
- 월: 주간 목표 1개 정하기 (5~10분)
- 화·수: 제작 블록 1시간
- 목: 발행·등록
- 금: 15분 회고 (뭘 했고 뭘 뺄지)
- 일: 쉬기 (부업 0분을 일정에 적어 두기)

**도구**
- 할 일은 캘린더 블록으로 고정, 메모는 한 곳에만
- '20분 타이머 → 5분 휴식'으로 시작, 알림은 끄기
- 하지 못한 일은 다음 날로 미루지 말고 '다음 주 목록'으로 이동`,
        brainstorm: `구조 3가지로 정리해요.
- **A. 캘린더 블록형**: 저녁 21~22시 고정 블록 → 습관화에 유리
- **B. 과제 묶음형**: '제작일/등록일/회고일'로 요일 분리 → 맥락 전환 비용↓
- **C. 대체 가능형**: 못 한 날은 다음 날 30분으로 보충, 단 2일 연속은 금지

A+B 조합에 C를 안전장치로 두는 걸 추천합니다.`,
        r1: `구조 관점에서 정리하면,
- 평일 21:00~22:00을 '부업 블록'이라는 이름으로 캘린더에 고정
- 알림은 시작 10분 전 하나, 종료 알람 22:00
- 못 한 일은 '다음 주 목록'으로 이동하는 규칙
- 주간 회의는 5분, 목표 1개만`,
        r2: `기술·구조 보완이에요.
- 캘린더에 '부업 블록'을 이름까지 정해 두고, 알림은 시작 10분 전 하나만
- 22:00 종료 알람 + 23:00 취침 알람 2개가 핵심입니다
- 못 한 일은 '다음 주 목록'으로 옮기는 규칙을 캘린더 이벤트 설명에 적어 두면 지키기 쉬워요
- 주간 회의는 일요일 저녁 대신 월요일 아침 브리핑에 5분 붙이면 더 잘 지켜져요`,
      },
      gemini: {
        relay: `지속 가능성·번아웃 리스크를 점검했어요.
- ⚠️ 평일 1시간 + 주말 2시간이면 주 7시간, 월 약 30시간이에요. 처음엔 이 절반(주 3~4시간)에서 시작하는 게 안전합니다
- ⚠️ 수면 부족이 제일 큰 리스크: 23:00 이전 취침을 지키려면 22:00에 부업을 끝내는 알람이 필요해요
- 수입 기대치: 첫 달은 매출보다 '등록 상품 수·발행 글 수'를 목표로
- 기록: 매주 15분, 쓴 시간·한 일·수입을 한 줄씩 남기면 3개월 뒤 판단이 쉬워져요`,
        brainstorm: `외부 자료 기준으로요.
- 습관 형성 연구에서는 '매일 같은 시간·같은 장소·작은 행동'이 핵심이라고 해요
- 시간 기록 앱은 1주만 쓰고 접는 경우가 많음 → 종이 메모·캘린더가 더 오래감
- 주의: '부수입 몇 백만 원' 같은 기대는 번아웃 위험, 목표는 '주 2회 발행'처럼 행동 목표로
- 가족 시간 침범 금지 규칙을 먼저 정하는 게 중요해요`,
        r1: `「{topic}」의 리스크부터 짚어요.
- ⚠️ 주 7시간(월 30시간)은 처음엔 과해요 → 주 3~4시간으로 시작
- ⚠️ 수면 부족이 최대 리스크: 22:00 종료, 23:00 취침 알람
- 목표는 수입이 아니라 행동 지표(주 1회 발행 등)로
- 일요일 부업 0분 규칙으로 번아웃 방지`,
        r2: `검수 결과, 큰 위험은 없습니다.
- '주 3~4시간 시작'과 '일요일 휴식'이 들어가서 번아웃 리스크가 낮아졌어요
- 목표는 수입이 아니라 **행동 지표**(주 1회 발행·상품 1개 등록)로 두세요
- 4주 뒤 15분 회고에서 '뺄 일'을 꼭 하나 정하는 것을 권합니다
- 유지가 2주 연속 어려우면 시간이 아니라 목표 크기를 줄이세요`,
      },
    },
    pm: {
      v2: {
        rec: `- **결정**: 평일 **21:00~22:00 부업 블록(1시간)** + **토요일 오전 2시간**, 주 4시간으로 시작 — 첫 달 목표는 발행 4회·상품 1개 등록, **22:00 종료 알람·23:00 취침 알람** 필수
- **왜**: ① 대사관 주간 근무 + 저녁 가족 시간을 지키려면 수면이 최우선이고 ② 주 7시간(월 30시간)은 첫 달에 무리(추정)이며 ③ 요일별로 나누면 맥락 전환이 많아 지쳐요
- **버린 대안**: '주 7시간 풀 계획'은 번아웃 위험 / '수입 1원 목표'는 통제 불가능한 지표라 좌절만 키워요`,
        table: `| 항목 | 추천안: 주 4시간 블록제 | 대안 A: 주 7시간 풀 계획 | 대안 B: 과제 묶음형 |
|---|---|---|---|
| 들이는 시간 | 주 4시간 (평일 1시간×4 + 토 2시간) | 주 7시간 (월 30시간) | 주 5시간 |
| 수면·가족 영향 | 낮음 (22:00 종료·일요일 0분) | 높음 | 중간 |
| 핵심 리스크 | 첫 달 결과물이 적음 | 번아웃·수면 부족 | 가족 일정과 충돌 |
| 기대효과 | 발행 4회·상품 1개 등록 | 속도↑ | 회고로 조정 |`,
        survived: `- ✅ **ChatGPT** — '하루 1개 규칙'(오늘 부업 포함 딱 1개만 정하기) · '발행한 글 중 반응 좋은 1개 재활용' 채택
- ✅ **Claude** — 요일 리듬(월 5분 목표 → 화·수 제작 → 목 발행 → 금 15분 회고 → 일 휴식) 채택
- ✅ **Gemini** — 22:00 종료·23:00 취침 알람 2개, 주 3~4시간 시작, 행동 지표(발행 횟수)만 숫자로 세기 채택
- ❌ **기각** — '요일별 전체 분담'은 맥락 전환 과다로 축소 / '8주 중 4주 실패면 종료'는 너무 엄격해 '4주 연속 실패'로 완화`,
        deliverable: `**① 주간 시간표 (캘린더에 그대로 등록)**
| 요일 | 시간 | 할 일 |
|---|---|---|
| 월 | 21:00~21:05 | 5분 주간 목표: 이번 주 발행 1개 정하기 |
| 화·수 | 21:00~22:00 | 제작 블록 (20분 집중 → 5분 휴식) |
| 목 | 21:00~22:00 | 발행·등록 |
| 금 | 21:00~21:15 | 15분 회고: 한 일·수입 한 줄 기록 |
| 토 | 10:00~12:00 | 깊은 작업 2시간 (초안 1개 완성) |
| 일 | — | 부업 0분 (가족) |

- 매일 22:00 종료 알람 · 23:00 취침 알람 2개 고정

**② 4주 점검표 (숫자는 발행 횟수만)**
- [ ] 1주: 발행 1회
- [ ] 2주: 발행 1회 + 상품 1개 등록
- [ ] 3주: 발행 1회
- [ ] 4주: 15분 회고 → 발행 3회 이상이면 8주 계속, 4주 연속 실패면 종료`,
        unknowns: `- 주 4시간으로 발행 4회가 가능한지 — 첫 2주 실측으로 확인
- 토요일 오전 2시간이 가족 일정과 겹치는지 — 이번 주 가족 캘린더 1회 확인
- 무료 도구만으로 가능한 범위 — 유료 도구 가격표 확인`,
      },
      summary: [
        '평일 **21:00~22:00 1시간 부업 블록** + 주말 오전 2시간, 일요일은 부업 0분',
        '첫 달은 주 3~4시간으로 시작하고, 저녁 블록은 월요일 5분 주간 회의·제작 블록·등록일·금요일 15분 회고로 나눔',
        '오늘 할 일은 부업 포함 **딱 1개**만 정하기 (하루 1개 규칙)',
        "22:00 종료 알람 · 23:00 취침 알람, 못 한 일은 '다음 주 목록'으로 이동",
      ],
      issues: [
        '주간 회의를 월요일 아침(5분)에 붙일지 일요일 저녁에 따로 둘지',
        '주말 2시간을 토요일·일요일에 나눌지 한 번에 몰지',
        '첫 달 행동 목표(발행 1회? 상품 1개?)를 무엇으로 정할지',
      ],
      actions: [
        "캘린더에 평일 21:00~22:00 '부업 블록' 반복 일정 등록",
        '22:00 종료·23:00 취침 알람 설정',
        '4주 행동 목표 1개 정해 메모장 맨 위에 적기',
        '매주 금요일 15분 회고 시간을 캘린더에 넣기',
        '일요일 부업 0분 규칙을 가족과 공유',
      ],
    },
  },
];

/* ---------------- ⚔️ 3회 반박·보완 모드 데모 모의 응답 (팩 id · 팀원 · 라운드) ---------------- */
const DEBATE3_DEMO = {
  generic: {
    gpt: {
      idea: `「{topic}」에 대한 아이디어 3개를 사용자 관점에서 던져요.\n- **A. 10분 체험**: 가입 없이 첫 화면에서 결과물 1개를 보여 주기\n- **B. 한 가지 약속**: "한 번에 딱 하나만" 해결해 주는 기능으로 좁히기\n- **C. 반응 검증**: 지인 5명 반응을 1주 안에 받아 보기\n첫 반응을 보기 가장 쉬운 건 A예요.`,
      role: `🎯 **강점 역할 실행 — 발산 기획 · 시사점 · 시나리오**\n- **타깃 한 문장**: "시간은 없지만 결과물은 내고 싶은 1인 사용자"\n- **첫 경험**: 3단계 안내 → 체험 1개 완료까지 10분\n- **성공 지표**: 체험 완료 1개, 7일 내 재방문 1회\n- **범위**: 기능 3개 이하, 가격·이름은 첫 주에 확정\n- **일정**: 1주차 결과물 1개 → 2주차 공개`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 2주 스프린트에 '1주차 결과물 1개 → 2주차 공개'만 있으면 첫인상이 심심해요. 사람들이 "써 보고 싶다"고 느낄 '와' 포인트가 빠졌어요\n- **Gemini** — 사례 3개 조사·법 점검·중단 기준까지 다 하면 1주를 다 써서 공개할 타이밍을 놓쳐요\n\n### 🛠️ 보완안\n- 첫 화면에 "10분 만에 결과물 1개" 약속을 전면에 걸고, 체험 1개 + 공유 버튼으로 성장 훅을 만들어요\n- 조사는 30분·사례 1개로 줄이고, 남은 시간은 첫 공개 시연에 써요\n- 공개 첫 주 목표를 반응 10건으로 올려 기세를 만들어요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — '범위 확장 요청은 안 할 일 목록에 먼저 넣어 보류'는 속도를 죽여요. 확장 요청은 반응이 좋다는 신호인데요\n- **Gemini** — '반응 3건이면 계속'은 목표가 너무 낮아 첫 주에 해 볼 맛이 없어요\n\n### 🛠️ 보완안\n- 확장 요청은 버리지 말고 '대기열'에 적어 1주 뒤 가장 많이 나온 1개만 넣어요\n- 기준을 올려요: 공개 첫 주 반응 10건·직접 써 봤다 3건이면 계속\n- 지인 외에 커뮤니티 1곳에 올려 신규 유입 5명을 같이 노려요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 공개 D-2 사전 확인에 시간을 쓰면 정작 첫 화면 문구를 다듬을 시간이 없어요\n- **Gemini** — '치명 오류만 수정'은 맞지만, 첫인상 문구가 약한 것도 치명 항목이에요\n\n### 🛠️ 보완안\n- D-2 점검은 '링크가 열리는가'만 5분 확인하고, 남은 시간은 첫 화면 문안에 써요\n- 첫 화면 약속 문구는 "10분 → 결과물 1개"로 한 줄 고정하고 지인 2명에게 5분 확인해요\n- **최종 우선순위**: ① 첫 화면 데모 1개 완성 → ② 공개 첫날 1개 채널 확산 → ③ 반응 10건 기준으로 2주 뒤 판단`,
    },
    claude: {
      idea: `구조 관점 아이디어 3개예요.\n- **A. 1페이지 기획서**: 목표·타깃·할 일 3개·안 할 일 1개\n- **B. 2주 스프린트**: 1주차 제작 → 2주차 공개·피드백\n- **C. 회고 노트**: 15분 회고로 다음 주 하나만 바꾸기\nA로 기준을 세우고 B로 굴리는 순서를 추천해요.`,
      role: `🎯 **강점 역할 실행 — 구조 설계 · 정합성 · 최종 산출물**\n- **1주차**: 가장 작은 결과물 1개 완성 (기능 3개 이하)\n- **2주차**: 공개하고 피드백 5개 수집\n- **도구**: 지금 쓰는 캘린더·메모로 시작, 자동화는 나중\n- **기록**: 1페이지 기획서에 '안 할 일' 1줄 적기\n- **판단 기준**: 2주 뒤 계속/접기 기준을 지금 적어 둬요`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '10분 체험'은 온보딩·샘플 데이터·예외 처리가 붙으면 최소 2~3일 공수예요. 1주 일정에는 무리예요\n- **Gemini** — 사례 3개 조사·법 체크리스트·중단 기준까지 넣으면 문서 작업만 반나절이 더 들어가요\n\n### 🛠️ 보완안\n- 체험은 샘플 데이터 1개 고정, 가입·로그인·저장은 MVP에서 잘라요\n- 조사는 사례 1개·30분, 법 점검은 체크 2줄만 남기고 나머지는 다음 버전으로 미뤄요\n- 개발 순서는 '결과물 1개 → 공개 링크 → 피드백 수집' 3단계, 기능은 3개 이하로 컷`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — 공유 버튼·미리보기 이미지·확산 기능은 구현 공수가 다시 늘어요. 1주 안에는 감당 안 돼요\n- **Gemini** — '반응 10건·직접 써 봤다 3건'은 측정 장치부터 만들어야 해요. 측정 공수가 개발 공수보다 커요\n\n### 🛠️ 보완안\n- 공유는 링크 복사 버튼 1개로 컷하고, 미리보기 이미지는 이번 버전에서 빼요\n- 목표 지표는 '열람 수·반응 수' 2개만 세고, 질적 평가는 수동 메모로 해요\n- 커뮤니티 확산은 글 1개 수작업으로만 하고 자동화는 하지 않아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '첫 화면 문안 확인'은 좋지만 지인 2명은 개발 일정과 겹쳐요. 확인은 5분으로 못 박아야 해요\n- **Gemini** — '반응 10건'은 채널 1곳에 수작업 1회로는 보장할 수 없는 숫자예요\n\n### 🛠️ 보완안\n- 문안 확인은 공개 전날 5분·지인 2명으로 고정하고 수정은 1번만 해요\n- 기준은 '반응 3건 이상 또는 직접 써 봤다 1건'으로 되돌려 판단해요\n- **최종 우선순위**: ① 결과물 1개 완성 → ② 공개 링크 1회 공유 → ③ 2주 뒤 15분 판단`,
    },
    gemini: {
      idea: `외부 자료 기준 점검 아이디어예요.\n- 비슷한 사례 2~3개를 가격·기간으로 비교하기\n- 비용·시간 상한을 먼저 숫자로 정하기\n- 법·약관(저작권·개인정보·과장 표현) 체크리스트 만들기\n- 중단 기준을 미리 정해 두기`,
      role: `🎯 **강점 역할 실행 — 리서치 · 멀티모달 · 팩트/비용 검수**\n- ⚠️ 사례 3개 조사: 가격·기간·반응을 비교표로\n- ⚠️ 상한: 비용 월 3만 원, 시간 주 4시간\n- ⚠️ 법·약관: 저작권·개인정보·과장 표현 점검\n- 수치는 출처 표시, 확인 안 된 값은 '추정'으로\n- 중단 기준: 반응 0건이면 접기`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — "10분 만에 결과물 1개"는 과장 표현 소지가 있어요. 실제 평균이 15분이면 표시광고 문제로 지적받아요\n- **Claude** — 1주차 결과물 1개도 샘플 이미지·폰트·데이터 출처를 기록 안 하면 공개 순간 저작권 문제로 내려야 해요\n\n### 🛠️ 보완안\n- 문구는 "평균 10분"으로 고정하고 체험에서 개인정보를 받지 않아요\n- 샘플·폰트·이미지 출처 표를 만들어 두고 OFL·직접 생성만 써요\n- 상한을 숫자로 못 박아요: 비용 월 3만 원, 시간 주 4시간 — 넘으면 그 주에 중단해요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — 공개 첫날 커뮤니티 1곳에 올리면, 그 곳 홍보 규칙에 걸려 삭제되면 반응 0건으로 끝나요\n- **Claude** — '링크 복사 1개'로 공개한 링크는 인터넷에 남아요. 나중에 내려도 캡처·재공유를 막을 수 없어요\n\n### 🛠️ 보완안\n- 공개 전에 해당 커뮤니티 홍보 규칙 1줄 확인하고, 안 되면 지인 채널로만 돌려요\n- 공개용 샘플과 개인 작업 파일을 분리하고, 공개 링크엔 연락처·개인정보를 넣지 않아요\n- 유료 도구·외부 API는 쓰지 않고 무료 한도 안에서만 돌려 비용 누수를 막아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — 반응 10건을 지인 반응까지 세면 숫자가 부풀려져 판단이 왜곡돼요\n- **Claude** — '반응 3건'도 한 채널에만 몰리면 착시예요. 채널별로 나눠 봐야 해요\n\n### 🛠️ 보완안\n- 판단 숫자는 '지인 제외' 반응만 세고 지인 반응은 정성 메모로만 써요\n- 채널별 반응을 따로 적어, 한 곳에만 몰린 반응은 반으로 깎아요\n- **최종 우선순위**: ① 저작권·개인정보·과장 표현 3줄 체크 → ② 결과물 1개 공개 → ③ 지인 제외 반응 수로 판단`,
    },
  },

  shorts: {
    gpt: {
      idea: `「{topic}」 아이디어 3개를 던져요.\n- **A. 상품 사진 5장 → 15초 리뷰 숏폼**: 셀러가 바로 쓰는 결과물\n- **B. 블로그 글 → 자막 카드뉴스 영상**: 글 쓰는 사람에게\n- **C. 크레딧 과금**: 영상 1개당 300원, 10개 묶음 2,400원\n첫 경험이 제일 쉬운 건 A예요.`,
      role: `🎯 **강점 역할 실행 — 발산 기획 · 시사점 · 시나리오**\n- **타깃**: 스마트폰으로 숏폼을 올리는 1인 셀러·소상공인\n- **첫 경험**: 샘플 1클릭 → 30초 안에 9:16 영상 1개\n- **무료/유료**: 무료 720p·워터마크·월 3개 / 유료 1080p·워터마크 제거·월 30개\n- **가격**: 월 3,900원 베타로 시작\n- **차별점**: 설치 0 · 가입 0 · 한국어 자막 템플릿`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 100% 브라우저 MVP는 안전하지만 '설치 0·가입 0'만으로는 입소문이 안 나요. 셀러가 결과물을 자랑하고 싶게 만들어야 해요\n- **Gemini** — CapCut과 비교해 '가볍게 한 컷' 포지션만으로는 약해요. 첫 결과물의 임팩트를 키워야 해요\n\n### 🛠️ 보완안\n- 샘플 3종(베이커리·카페·육아용품)을 첫 화면에 걸어 "30초 안에 리뷰 숏폼 1개"를 약속해요\n- 결과물 첫 프레임에 상품명·후기 한 줄을 자동으로 얹어 공유하고 싶게 만들어요\n- 베타 3,900원은 유지하되 첫 달 반값(1,950원)으로 전환 문턱을 낮춰요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — '수동 3컷 대체'를 넣으면 안정적이지만, 자동 컷편집의 매력이 가려져요. 대체가 기본처럼 보이면 안 돼요\n- **Gemini** — 서버 렌더 비용을 걱정해 MP4를 1회만 주면, 유료 전환의 재미가 떨어져요\n\n### 🛠️ 보완안\n- 자동 컷편집이 성공하면 그대로, 실패할 때만 '수동 3컷'을 조용히 띄워요\n- 유료 첫 달엔 MP4 3회·워터마크 제거·1080p를 묶어 "3,900원으로 되는 것"을 크게 보여 줘요\n- 상품 사진 5장 → 15초 템플릿을 기본으로, 길이는 60초까지 자동으로 늘려요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 템플릿을 3~5컷 자동으로 두면 안전하지만, 상품이 1~2장뿐인 셀러에겐 화려함이 떨어져요\n- **Gemini** — '1080p 30초 이하' 안내만 내걸면, 유료 첫 경험이 제한처럼 보여요\n\n### 🛠️ 보완안\n- 사진이 적어도 1장에 줌·효과를 자동으로 넣어 컷이 찬 영상이 나오게 해요\n- 1080p 제한 문구를 "유료: 30초까지 1080p, 더 길면 720p 자동"으로 가격 아래 1줄에 명확히 표시해요\n- **최종 우선순위**: ① 샘플 3종 → 리뷰 숏폼 체험 → ② 워터마크·해상도 제한 + 실패 대체 → ③ 결제 링크·FAQ`,
    },
    claude: {
      idea: `구조 관점 아이디어예요.\n- **A. 브라우저 단독(서버 0원)**: 캔버스로 컷편집·자막·내보내기\n- **B. 하이브리드**: 렌더만 서버 → 화질↑ 비용 소량\n- **C. 템플릿 팩 판매**: 앱 무료, 자막·BGM 팩 3,000~5,000원\nMVP는 A, 현금흐름 보조는 C가 안전해요.`,
      role: `🎯 **강점 역할 실행 — 구조 설계 · 정합성 · 최종 산출물**\n- **MVP 3기능**: 자동 컷편집 · 자막 템플릿 3종+TTS · 9:16 WebM 내보내기\n- **1단계**: 100% 브라우저(서버 0원) — 지금 시안 그대로\n- **결제**: 스마트스토어·네이버페이 링크로 최소 구현\n- **개발 순서**: 시안 피드백 → 결제 링크 → 베타 10명\n- **제외**: 로그인·클라우드 저장은 MVP에서 빼요`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '30초 안에 영상 1개'는 자동 컷편집·자막·인코딩이 한 번에 맞아야 하는 수치예요. 모바일 브라우저에선 실패율이 있어요\n- **Gemini** — 경쟁사·플랫폼 리서치는 좋지만, 분석만 늘리면 정작 내보내기 기능이 늦어져요\n\n### 🛠️ 보완안\n- 자동 컷편집 실패 시 '수동 3컷 템플릿'으로 자동 대체해 체험 완주율을 지켜요\n- MVP는 자동 컷 + 자막 템플릿 3종 + 9:16 WebM 내보내기 3기능만 만들고 나머지는 컷해요\n- 리서치는 1회 정리로 끝내고, 개발은 '시안 → 결제 링크 → 베타 10명' 순서로 가요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '30초 안에'를 밀어붙이면 자동 컷편집 품질 검증을 건너뛰게 돼요. 일정이 밀리면 베타가 늦어져요\n- **Gemini** — '유료 첫 달 MP4 3회'는 변환권을 주문 메모로 관리해야 해서 운영 공수가 예상보다 커요\n\n### 🛠️ 보완안\n- 약속 문구는 "30초 안에 시작, 1분 안에 결과물"로 바꿔 기대치를 맞춰요\n- MP4 변환은 베타 10명에게만 수동 제공하고 자동화는 2단계로 미뤄요\n- 서버 렌더 사용량은 계정당 월 3회 상한을 둬 비용 폭주를 막아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '상품이 적어도 줌·효과 자동'은 효과 라이브러리와 렌더 분기를 추가하는 일이에요. 출시 직전에 넣기엔 공수가 커요\n- **Gemini** — '유료 첫 경험 제한' 안내를 늘리면 결제 화면 문구만 복잡해져요\n\n### 🛠️ 보완안\n- 줌·효과는 '사진 1장일 때만 기본 줌 1개'로 제한해 구현 공수를 줄여요\n- 1080p 조건은 가격 아래 1줄로만 표시하고, 결제 화면에는 넣지 않아요\n- **최종 우선순위**: ① 샘플 3종 체험 → ② 워터마크·720p 제한 + 수동 3컷 대체 → ③ 결제 링크·FAQ`,
    },
    gemini: {
      idea: `리스크·팩트 기준 아이디어예요.\n- 차별점: '설치 0 · 가입 0 · 한국어 자막 템플릿'\n- ⚠️ 서버 렌더 무료 개방은 영상 1개 수백 원대 적자 위험\n- ⚠️ 저작권: 샘플 이미지·BGM·폰트 직접 생성/OFL만\n- ⚠️ WebM은 일부 플랫폼 업로드 호환성이 낮음`,
      role: `🎯 **강점 역할 실행 — 리서치 · 멀티모달 · 팩트/비용 검수**\n- 경쟁: CapCut·VLLO·Vrew가 무료 기능을 크게 열어 둠 → '가볍게 한 컷' 포지션\n- ⚠️ 서버 렌더는 유료 전용 옵션으로만\n- ⚠️ 60초 초과 시 메모리 초과 → 60초 이하 제한 안내\n- ⚠️ 샘플·BGM·폰트는 직접 생성/OFL만, 출처 기록\n- WebM 호환성: 유료 전환 시 MP4 제공을 명확히 안내`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — "30초 안에 리뷰 숏폼"은 과장 표현이에요. 실제 실패율이 있으면 첫 클레임·환불 사유가 돼요\n- **Claude** — 100% 브라우저로 만든 WebM은 일부 플랫폼 업로드 호환이 낮아요. 유료 결제 직후 "안 올라간다"면 바로 환불 요구가 와요\n\n### 🛠️ 보완안\n- 문구는 "평균 30초대 체험, 결과물 1분 이내"로 낮춰 표시하고 실패 시 수동 대체를 안내해요\n- 유료 전환 시 MP4 1회 변환을 포함해 WebM 호환 문제를 막아요\n- 샘플·BGM·폰트는 직접 생성·OFL만 쓰고 출처를 기록해 저작권 분쟁을 막아요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '첫 달 반값'은 정가 3,900원의 기준을 흔들어요. 반값으로 정착하면 인상 때 이탈이 커져요\n- **Claude** — '계정당 월 3회 상한'은 MVP에 계정 시스템이 없어 강제할 방법이 없어요\n\n### 🛠️ 보완안\n- 반값은 첫 달만, 2개월 차부터 정가 3,900원임을 결제 전에 분명히 표시해요\n- MVP에는 계정이 없으니 '1회 변환권'을 주문 메모로 관리하고 자동 상한은 2단계로 미뤄요\n- 서버 렌더는 유료 전용 옵션으로만 열어 무료 남용 적자를 막아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '1080p 30초까지'는 세로 영상에서도 모바일 메모리를 많이 써서 저사양 기기에서 앱이 튕길 수 있어요\n- **Claude** — '줌 1개'도 렌더 분기가 늘어 출시 직전 회귀 버그 위험이 있어요\n\n### 🛠️ 보완안\n- 1080p는 30초 이하·단일 트랙일 때만 허용하고, 초과 시 720p 자동 조정 안내를 띄워요\n- 줌은 템플릿 1종에만 넣고, 나머지 템플릿은 고정으로 둬 회귀 범위를 줄여요\n- **최종 우선순위**: ① 샘플 3종 → ② 저사양·호환 안전장치(대체·제한) → ③ 결제 링크 → ④ 베타 10명 후기`,
    },
  },

  kids: {
    gpt: {
      idea: `유아 교육 PDF 아이디어 3개예요.\n- **A. 한글 낱말 자르고 붙이기 놀이북**(30장) — 가위·풀\n- **B. 생활 습관 루틴 카드** — 양치·정리·수면 포스터형\n- **C. 숫자 1~20 색칠하며 세기** — 색칠+스티커 보상\n첫 상품은 A가 검색·구매가 제일 쉬워 보여요.`,
      role: `🎯 **강점 역할 실행 — 발산 기획 · 시사점 · 시나리오**\n- **타깃**: 4~7세 자녀를 둔 맞벌이 부모\n- **메시지**: "오늘 10분 엄마표 놀이"\n- **상품**: 한글 낱말 놀이북 30장, 3,900원\n- **체험**: 미리보기 3장 무료 → 본편 구매\n- **번들**: 습관 카드 묶음 9,900원`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 30장을 반나절에 끝내려고 낱말 카드 12장만 먼저 만들면, 첫 상품이 너무 얇아 보여요. 구매 욕구가 안 생겨요\n- **Gemini** — '한글 떼기' 같은 과장만 피하면 되는데, 검수 규칙을 너무 넓게 잡으면 상세 페이지에 쓸 말이 없어져요\n\n### 🛠️ 보완안\n- 미리보기 3장은 가장 예쁜 완성 페이지(표지·낱말 카드·색칠)로 골라 첫인상을 살려요\n- 메시지는 "오늘 10분 엄마표 놀이"로 감성 소구하고, 체험단 5명 후기를 상세 상단에 크게 넣어요\n- 번들 9,900원은 '낱말+습관 카드'로 묶어 객단가를 올려요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — '맘카페 홍보 규칙을 먼저 확인'은 맞지만, 규칙 때문에 모집이 막히면 체험단 반응을 늦게 받아요\n- **Gemini** — '반응 5일'은 좋지만 후기 사진을 기다리느라 출시를 1주 미루면 초반 검색 순위를 놓쳐요\n\n### 🛠️ 보완안\n- 체험단은 출시 전에 지인 3명 + 맘카페 2명으로 병행 모집하고, 후기는 출시 후에 순차로 올려요\n- 공개 모집이 막히면 지인 5명에게 바로 요청해 3일 안에 반응을 받아요\n- 출시일은 미루지 않고, 후기는 "체험 소감 한 줄"부터 먼저 받아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 번들을 출시 후로 미루면 초반 객단가가 낮게 고정돼요. 번들 없이 단품만 팔면 단가가 안 올라가요\n- **Gemini** — '소감 인용 시 문장만 사용'은 안전하지만, 후기 사진이 빠지면 전환 효과가 반으로 줄어요\n\n### 🛠️ 보완안\n- 번들은 출시 3일 뒤 올리되, 습관 카드 12장·보상 스티커로 빠르게 만들어요\n- 후기 사진은 얼굴 가리기 옵션 + 사진별 동의로 받아 전환 효과를 살려요\n- **최종 우선순위**: ① 단품 원고 완성 → ② 인쇄 테스트·예쁜 미리보기 3장 → ③ 단품 출시 → ④ 번들·체험단 후기`,
    },
    claude: {
      idea: `제작 관점 아이디어예요.\n- **A. 단품 30장(3,900원)**: 부담 없는 진입 상품\n- **B. 번들 3종(9,900원)**: 객단가↑, 제작 2배\n- **C. 월 신상 1종 구독**: 단골엔 좋지만 매달 제작 부담\nA로 반응을 본 뒤 잘 팔리면 B가 안전해요.`,
      role: `🎯 **강점 역할 실행 — 구조 설계 · 정합성 · 최종 산출물**\n- **파이프라인**: HTML 원고 → A4 PDF 일괄 렌더 → 썸네일 5장 → 등록\n- **구성**: 표지·안내 1p, 낱말 카드 12장, 자르기·붙이기 8p, 색칠 5p, 보상 스티커 2p\n- **배포**: 스마트스토어 디지털 상품, 첫 장에 인쇄 팁(흑백·A4 100%·단면)\n- **권리**: 폰트 OFL, 일러스트 직접 생성\n- **검수**: 여백 15mm·안내선 포함`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '30장 완성'을 기준으로 잡으면 원고·편집·PDF 렌더에 1일 이상 들어요. 출시가 그만큼 늦어져요\n- **Gemini** — '체험단 5명 무료'는 좋지만 후기 사진 동의·안내문까지 만들면 작업이 한 가지 더 늘어요\n\n### 🛠️ 보완안\n- 원고는 표지·낱말 카드 12장·자르기 8p·색칠 5p·스티커 2p로 템플릿화해 반나절에 끝내요\n- 체험단은 5명으로 고정하고 신청 폼·안내문은 한 페이지로 통일해요\n- 파이프라인은 HTML 원고 → A4 PDF 일괄 렌더 → 썸네일 5장 → 등록 순서로 고정해요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '감성 소구·후기 크게'는 좋지만 상세 페이지를 새로 만드는 공수가 들어요. 템플릿으로 재사용해야 해요\n- **Gemini** — '반응 3일'은 체험단이 아직 인쇄·체험할 시간이 없어요. 현실적으로는 5일이 필요해요\n\n### 🛠️ 보완안\n- 상세 페이지는 기존 템플릿에 미리보기 3장·후기 칸만 바꿔 끼워요\n- 체험단 반응은 5일(인쇄 포함)로 잡고, 출시일은 별개로 먼저 잡아요\n- 인쇄 팁(흑백·A4 100%·단면)은 PDF 첫 장에 넣어 문의를 줄여요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '번들 3일 뒤'는 좋지만 습관 카드 12장을 새로 디자인하면 1일이 더 들어요\n- **Gemini** — '얼굴 가리기 옵션·사진별 동의'는 처리 절차가 늘어 체험단 5명 관리가 두 배로 커져요\n\n### 🛠️ 보완안\n- 번들은 낱말 카드 페이지를 재활용하지 않고 습관 카드 12장만 만들되 1일로 제한해요\n- 사진 동의는 신청 시 1회 체크 + 가리기 옵션 안내로 단순화해요\n- **최종 우선순위**: ① 단품 원고 → ② 인쇄 테스트·미리보기·동의 문구 → ③ 단품 출시 → ④ 번들`,
    },
    gemini: {
      idea: `시장·정책 리스크 아이디어예요.\n- 검색 수요: '한글 놀이책'·'유아 워크시트'·'프린트 학습지' 꾸준함\n- 경쟁: 무료 프린트 사이트·구독형 학습지 많음 → '한 번 사면 끝' 틈새\n- ⚠️ '교육 효과' 과장 표현 금지\n- ⚠️ 폰트 OFL·외부 일러스트 금지, 아이 개인정보 수집 안 함`,
      role: `🎯 **강점 역할 실행 — 리서치 · 멀티모달 · 팩트/비용 검수**\n- 가격대: 유아 프린트 학습지 3,000~10,000원 → 3,900원이 전환에 유리\n- ⚠️ '한글 떼기' 같은 과장·교육효과 표현 금지\n- ⚠️ 개인정보: 아이 이름·사진 받지 않기\n- 품질: 굵은 선·큰 글씨가 인쇄 품질 만족도를 좌우\n- 후기 사진은 동의받은 것만 사용`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — "오늘 10분 엄마표 놀이"는 실제 조립·자르기 시간이 20분을 넘으면 과장 표현이 돼요\n- **Claude** — '여백 15mm·안내선'을 넣어도 A4 흑백 인쇄 품질을 실제로 확인하지 않으면 후기가 나빠져요\n\n### 🛠️ 보완안\n- 문구는 "10분 내외, 자르기 포함 20분"으로 정확히 안내해요\n- A4 흑백 인쇄 테스트 1회 후 결과 이미지를 상세 페이지에 넣어요\n- '한글 떼기' 같은 교육 효과 과장은 금지하고, 개인정보(아이 이름·사진)는 받지 않아요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '맘카페 2명 모집'은 카페 홍보 규칙 위반으로 글이 삭제되면 모집이 흐지부지돼요\n- **Claude** — '9,900원 번들'은 낱말 카드와 구성이 겹치면 원래 3,900원짜리를 재판매하는 것처럼 보여요\n\n### 🛠️ 보완안\n- 맘카페는 홍보 게시판 규칙을 먼저 확인하고, 안 되면 지인 3명으로만 진행해요\n- 번들은 낱말 카드 대신 습관 카드 12장·보상 스티커로 구성해 겹침을 없애요\n- 가격은 단품 3,900원·번들 9,900원 두 가지만 제시해 가격 혼선을 막아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '후기 사진 크게'는 아동 얼굴 노출 문제가 있어요. 부모 동의가 없으면 분쟁이 돼요\n- **Claude** — '신청 시 1회 체크'만으로는 사진별 동의를 대신할 수 없어요\n\n### 🛠️ 보완안\n- 후기 사진은 사진별 동의 + 얼굴 가리기 옵션을 기본으로 안내해요\n- "소감 한 줄" 인용은 이름 없이 문장만 사용한다고 동의 문구에 명시해요\n- **최종 우선순위**: ① 단품 원고 → ② 인쇄 테스트·법 체크(과장·개인정보) → ③ 단품 출시 → ④ 번들·후기`,
    },
  },

  routine: {
    gpt: {
      idea: `「{topic}」 아이디어 3개예요.\n- **A. 하루 1개 규칙**: 오늘 꼭 하나만 정하고 나머지는 보너스\n- **B. 시간 지갑제**: 하루 부업 60분을 크레딧처럼 쓰기(20분=1크레딧)\n- **C. 일요일 15분 주간 회의**: 다음 주 3가지 정하기\n효과가 제일 큰 건 A, 지속성은 C예요.`,
      role: `🎯 **강점 역할 실행 — 발산 기획 · 시사점 · 시나리오**\n- **현실 전제**: 대사관 주간 근무 + 저녁 가족 시간\n- **블록**: 평일 21:00~22:00 1시간, 주말 오전 2시간\n- **아침**: 6:30 브리핑 뒤 '오늘 부업 1개'만 고르기\n- **점심 15분**: 답장·주문 확인 같은 손이 가는 일만\n- **원칙**: 저녁 1시간에 맥락 전환은 한 번만`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 요일을 월~일로 다 나누면 저녁 1시간에 맥락 전환이 너무 많아요. 몇 주 못 가고 지쳐요\n- **Gemini** — '주 3~4시간'으로 낮추면 첫 달에 발행할 결과물이 안 나와요. 시작부터 기세가 꺾여요\n\n### 🛠️ 보완안\n- 첫 달은 주 4시간으로 하되, 주말 2시간에 '수익이 될 만한 상품 1개'를 몰아 만들어요\n- 평일 1시간은 발행·응대·아이디어 메모처럼 가벼운 일만 해요\n- 4주 안에 발행 4회 + 첫 수입 1원이라도 만들기 목표로 잡아요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — '22:00 알람 끄고 나갈 준비'는 매일 똑같으면 둔감해져요. 동기 부여가 없어요\n- **Gemini** — '수입 0이어도 발행 4회면 계속'은 기세는 좋지만, 수입 지표가 없으면 동기가 떨어져요\n\n### 🛠️ 보완안\n- 알람 문구는 요일마다 바꿔 '오늘 올릴 것 1개 확인'처럼 행동에 붙여요\n- 4주 목표를 '발행 4회 + 첫 주문·문의 1건'으로 올려 도전감을 줘요\n- 발행한 글 중 가장 반응 좋은 1개는 다음 주에 더 키워 재활용해요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **Claude** — 주말 블록을 '토 오전'으로 확정하면 가족 나들이와 겹칠 때마다 바꿔야 해요\n- **Gemini** — '8주 중 4주 이상 실패면 종료'는 기준이 엄격해 한 번 밀리면 의욕이 꺾여요\n\n### 🛠️ 보완안\n- 토 오전 확정 + 가족 일정은 한 달 2회까지 일요일로 변경 허용해요\n- 종료 기준은 '8주 중 5주 이상 실패'로 조금 완화해 흔들림을 봐줘요\n- **최종 우선순위**: ① 캘린더·알람 등록 → ② 주 1회 발행 → ③ 4주 뒤 '수입·반응 1건' 점검 → ④ 8주 결정`,
    },
    claude: {
      idea: `구조 관점 아이디어예요.\n- **A. 캘린더 블록형**: 평일 21~22시 고정 블록\n- **B. 과제 묶음형**: 제작일·등록일·회고일로 요일 분리\n- **C. 대체 가능형**: 못 한 날은 다음 날 30분 보충, 2일 연속 금지\nA+B에 C를 안전장치로 두는 걸 추천해요.`,
      role: `🎯 **강점 역할 실행 — 구조 설계 · 정합성 · 최종 산출물**\n- **주간 리듬**: 월 5분 목표 → 화·수 제작 → 목 발행 → 금 15분 회고 → 일 휴식\n- **도구**: 캘린더 블록 고정, 메모는 한 곳에만\n- **타이머**: 20분 집중 → 5분 휴식, 알림은 끄기\n- **미완료 규칙**: 못 한 일은 다음 주 목록으로 이동\n- **보호**: 일요일은 부업 0분을 일정에 적기`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '저녁 블록은 짧은 일만'이면 깊은 작업은 주말에만 가능해요. 발행 일정이 주말에 몰려 밀려요\n- **Gemini** — '알람만'으로 22:00 종료를 지키기엔 수면 보호 장치가 약해요\n\n### 🛠️ 보완안\n- 주말 오전 2시간을 '깊은 작업 1블록'으로 못 박고, 그때 초안 1개만 완성해요\n- 평일 1시간은 화·수 제작 → 목 발행 → 금 15분 회고로 고정해요\n- 도구는 캘린더 블록 + 메모 1곳만 쓰고, 자동화·새 앱은 추가하지 않아요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '수입 1원 목표'는 첫 달에 지키기 어려워 좌절만 커져요. 결과를 통제할 수 없는 지표예요\n- **Gemini** — '8주 시범'은 너무 멀어서 첫 4주에 무엇을 할지 흐려져요\n\n### 🛠️ 보완안\n- 4주 목표는 행동 지표로만: 발행 4회·상품 1개 등록\n- 4주 차에 15분 중간 점검 → 8주 차에 계속/종료 결정, 두 단계로 나눠요\n- 못 한 일은 다음 주 목록으로 옮기고, 2일 연속 실패는 금지해요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '한 달 2회까지 일요일 변경'은 규칙을 흐리게 만들어 결국 매주 바꾸게 돼요\n- **Gemini** — '8주 중 5주 이상 실패'로 완화하면 종료 기준이 너무 느슨해져요\n\n### 🛠️ 보완안\n- 주말 블록은 토 오전으로 확정하고, 일요일로 바꿀 수 있는 건 한 달 1회로 제한해요\n- 종료 기준은 '4주 연속 발행 실패'로 단순하게 둬요\n- **최종 우선순위**: ① 캘린더·알람 등록 → ② 매주 발행 + 금요일 15분 회고 → ③ 4주 점검 → ④ 8주 결정`,
    },
    gemini: {
      idea: `지속 가능성·리스크 아이디어예요.\n- ⚠️ 평일 1시간+주말 2시간=주 7시간(월 30시간)은 처음엔 과해요\n- ⚠️ 수면 부족이 최대 리스크: 22:00 종료·23:00 취침\n- 목표는 수입이 아니라 행동 지표(주 1회 발행 등)로\n- 습관은 '같은 시간·같은 장소·작은 행동'이 핵심`,
      role: `🎯 **강점 역할 실행 — 리서치 · 멀티모달 · 팩트/비용 검수**\n- 시작은 주 3~4시간(처음 계획의 절반)으로\n- ⚠️ 22:00 종료·23:00 취침 알람 2개 필수\n- 목표는 행동 지표로: 주 1회 발행·상품 1개 등록\n- 매주 15분 기록: 시간·한 일·수입 한 줄씩\n- 4주 뒤 15분 회고에서 '뺄 일' 하나 정하기`,
      reb1: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '주 4시간·첫 수입 1원'은 처음 계획(주 7시간)보다 낮지만, 수면 부족·번아웃 리스크는 그대로예요\n- **Claude** — 요일별 리듬을 다 짜 두면 가족 일정·야근 한 번에 전부 무너져요\n\n### 🛠️ 보완안\n- 22:00 종료·23:00 취침 알람 2개를 먼저 걸고, 수면 시간은 부업보다 우선해요\n- 리듬은 '주 1회 발행' 하나만 규칙으로 두고 나머지는 유연하게 둬요\n- 비용·시간 상한을 숫자로: 월 0원(무료 도구만), 주 4시간 — 넘으면 멈춰요`,
      reb2: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '반응 좋은 글 재활용'은 저작권·이미지 출처가 섞이면 재사용하다 문제가 돼요\n- **Claude** — '2일 연속 실패 금지'는 바쁜 한 주에 오히려 부담과 죄책감을 키워요\n\n### 🛠️ 보완안\n- 재활용은 직접 쓴 글·직접 만든 이미지만, 외부 자료는 출처 표시 없이 쓰지 않아요\n- 실패 규칙은 '다음 주 목록으로 이동'만 두고 연속 실패 벌칙은 없애요\n- 유료 도구·구독은 쓰지 않고 무료 한도 안에서만 돌려 비용 누수를 막아요`,
      reb3: `### ⚔️ 반박 대상 / 포인트\n- **GPT** — '수입·반응 1건 점검'은 수입이 0이면 의욕이 꺾이는 지표예요. 행동 지표와 섞지 마세요\n- **Claude** — '한 달 1회 일요일 변경'은 규칙은 좋지만, 가족 행사가 겹친 주에 빡빡해요\n\n### 🛠️ 보완안\n- 점검표에는 '발행 횟수'만 숫자로 쓰고, 수입은 참고 메모로만 적어요\n- 일요일 변경은 '가족 행사가 있는 주'에만 허용한다고 예외를 명시해요\n- **최종 우선순위**: ① 수면·종료 알람 2개 등록 → ② 캘린더 블록 → ③ 주 1회 발행 → ④ 4주 점검 → ⑤ 8주 결정`,
    },
  },
};

/* ---------------- 🌐 데모 모의 회의용 예시 출처 (모의 표시) ----------------
   · 실제로 열리는 공식 홈페이지·기관 도메인만 사용하지만, 회의 내용과의 연결은 데모용 예시입니다.
   · 실제 API 회의에서는 Gemini groundingMetadata의 실제 출처가 붙습니다. */
const DEMO_SOURCES = {
  generic: [
    { title: 'Gemini API 문서 — Google AI Studio', url: 'https://ai.google.dev/gemini-api/docs' },
    { title: 'Gemini API 가격 — Google AI Studio', url: 'https://ai.google.dev/gemini-api/docs/pricing' },
    { title: '국가법령정보센터', url: 'https://www.law.go.kr/' },
  ],
  shorts: [
    { title: 'CapCut 공식 홈페이지', url: 'https://www.capcut.com/' },
    { title: 'Canva 공식 홈페이지', url: 'https://www.canva.com/' },
    { title: 'Vrew 공식 홈페이지 (보이저엑스)', url: 'https://vrew.voyagerx.com/' },
    { title: 'YouTube Shorts', url: 'https://www.youtube.com/shorts' },
  ],
  kids: [
    { title: '교육부', url: 'https://www.moe.go.kr/' },
    { title: '공정거래위원회', url: 'https://www.ftc.go.kr/' },
    { title: '개인정보보호위원회', url: 'https://www.pipc.go.kr/' },
    { title: '한국저작권위원회', url: 'https://www.copyright.or.kr/' },
  ],
  routine: [
    { title: '고용노동부', url: 'https://www.moel.go.kr/' },
    { title: '질병관리청', url: 'https://www.kdca.go.kr/' },
    { title: '세계보건기구 (WHO)', url: 'https://www.who.int/' },
    { title: '보건복지부', url: 'https://www.mohw.go.kr/' },
  ],
};
const DEMO_WEB_QUERIES = {
  generic: ['AI 서비스 최신 가격 비교', '국내 법적 리스크 체크리스트'],
  shorts: ['숏폼 편집 앱 무료 요금 비교', 'CapCut Vrew Canva 기능 가격', '유튜브 숏츠 세로 영상 규격'],
  kids: ['유아 프린트 학습지 가격', '표시광고 교육 효과 과장 표현 기준', '아동 개인정보 수집 동의 기준'],
  routine: ['습관 형성 루틴 연구', '수면 부족 건강 영향', '부업 시간 관리 권장 기준'],
};
function demoSourcesFor(packId, memberId) {
  if (memberId !== 'gemini') return [];
  const list = DEMO_SOURCES[packId] || DEMO_SOURCES.generic;
  return list.map(s => Object.assign({}, s));
}

function pickPack(topic) {
  for (const p of DEMO_PACKS) { if (p.match.test(topic)) return p; }
  return GENERIC_PACK;
}
function fillTopic(str, topic) { return String(str).split('{topic}').join(topic); }
function fillTopicArr(arr, topic) { return arr.map(x => fillTopic(x, topic)); }

/* ---------------- 메시지 헬퍼 ---------------- */
function pushDivider(label) {
  state.messages.push({ type: 'divider', label });
  renderTimeline();
}
function pushNotice(text, kind = 'info', icon = 'ℹ️') {
  state.messages.push({ type: 'notice', text, kind, icon });
  renderTimeline();
}
function addTyping(member, label, { replyLabel = null, demo = false, round = null, lensId = null } = {}) {
  const id = 'm' + (++msgSeq);
  state.messages.push({
    type: 'msg', id, memberId: member.id, name: member.name, role: memberRole(member),
    typing: true, label, replyLabel, demo, round, lensId,
  });
  renderTimeline();
  return id;
}
function finishMessage(id, patch) {
  const msg = state.messages.find(x => x.id === id && x.type === 'msg');
  if (!msg) return;
  Object.assign(msg, patch, { typing: false });
  delete msg.label;
  renderTimeline();
  updateActionButtons();
}
function finishError(id, message) {
  finishMessage(id, { error: true, text: message, modelLabel: '' });
}
function removeTypingMessages() {
  state.messages = state.messages.filter(m => !(m.type === 'msg' && m.typing));
}

/* ---------------- 실행 버튼/상태 표시 ---------------- */
function updateRunButtons() {
  const saved = Object.keys(state.keys).filter(p => state.keys[p] && state.keys[p].trim());
  const hasKey = saved.length > 0;
  el.btnDemo.disabled = state.running;
  el.btnReal.disabled = state.running || !hasKey;
  el.btnStop.hidden = !state.running;
  el.realHint.textContent = hasKey
    ? '저장된 키: ' + saved.map(p => PROVIDER_LABEL[p]).join(' · ') + ' — 실제 회의는 API 사용료가 발생해요.'
    : '실제 회의는 API 키를 저장하면 활성화돼요. (없어도 데모 모의 회의는 언제든 가능)';
  el.roomCard.classList.toggle('is-running', !!state.running);
  if (state.running) el.roomStatusLabel.textContent = '회의 진행 중';
  else if (state.messages.some(m => m.type === 'msg' && !m.typing)) el.roomStatusLabel.textContent = state.status === 'stopped' ? '중단됨' : '회의 종료';
  else el.roomStatusLabel.textContent = '대기 중';
  if (el.compressToggle) el.compressToggle.disabled = !!state.running;
  if (el.lensToggle) el.lensToggle.disabled = !!state.running;
  if (el.webSearchToggle) el.webSearchToggle.disabled = !!state.running;
  document.querySelectorAll('#depthChips .depth-chip').forEach(btn => { btn.disabled = !!state.running; });
  if (el.rebutPicker) el.rebutPicker.classList.toggle('is-disabled', !!state.running);
  document.querySelectorAll('#rebutPicker .rebut-chip').forEach(btn => { btn.disabled = !!state.running; });
  renderAttachments();
  renderMemoryUI();
  updateActionButtons();
  updateUsageBadge();
}
function updateActionButtons() {
  const hasContent = state.messages.some(m => m.type === 'msg' && !m.typing && m.text) || !!state.conclusion;
  el.btnCopyMd.disabled = !hasContent;
  el.btnDownload.disabled = !hasContent;
  el.btnReset.disabled = !hasContent || state.running;
}
/* ---------------- 실시간 누적 토큰·예상 원가 배지 ---------------- */
function usageTotals() {
  const msgs = state.messages.filter(m => m.type === 'msg' && !m.typing && !m.error && m.text);
  const demo = state.run ? state.run.kind === 'demo' : true;
  let inTok = 0, outTok = 0, fullIn = 0, costUsd = 0, compactCalls = 0;
  msgs.forEach(m => {
    inTok += m.inTok || 0;
    outTok += m.outTok || 0;
    fullIn += (m.inTokFull != null ? m.inTokFull : (m.inTok || 0));
    if (m.compact) compactCalls++;
    if (m.demo) {
      const mem = getMember(m.memberId);
      const mid = mem ? resolveModel(mem) : null;
      if (mid) costUsd += costUsdFor(mid, m.inTok || 0, m.outTok || 0);
    } else {
      costUsd += m.costUsd || 0;
    }
  });
  return { msgs: msgs.length, inTok, outTok, fullIn, costUsd, compactCalls, demo };
}
function updateUsageBadge() {
  if (!el.usageStrip) return;
  const t = usageTotals();
  if (!t.msgs) { el.usageStrip.hidden = true; return; }
  el.usageStrip.hidden = false;
  el.usageTok.textContent = `📊 누적 토큰 in ${fmtNum(t.inTok)} · out ${fmtNum(t.outTok)} (합 ${fmtNum(t.inTok + t.outTok)})`;
  const krw = fmtKrwWon(t.costUsd * USD_KRW);
  el.usageCost.textContent = t.demo
    ? `💰 예상 원가 ${krw} (실제 API 환산) · 데모 과금 0`
    : `💰 누적 예상 원가 ${krw} (${fmtUsd(t.costUsd)})`;
  const pct = t.fullIn > 0 ? Math.round((1 - t.inTok / t.fullIn) * 100) : 0;
  if (state.summaryCompress) {
    el.usageComp.textContent = pct > 0
      ? `🗜 라운드 요약 압축 ON — 입력 토큰 약 ${pct}% 절감${state.running ? ' 중' : ''}`
      : '🗜 라운드 요약 압축 ON — 입력 토큰 절감 중';
    el.usageComp.classList.add('on');
  } else {
    el.usageComp.textContent = '🗜 라운드 요약 압축 OFF — 이전 발언 전문 전달';
    el.usageComp.classList.remove('on');
  }
  el.usageTok.title = `입력 ${fmtNum(t.inTok)} / 출력 ${fmtNum(t.outTok)} 토큰 (요약 압축 적용 호출 ${t.compactCalls}건)`;
}
function updateRoomModeLabel() {
  const rc = (state.running && state.run && state.run.mode === 'debate3') ? clampRebutt(state.run.rebutCount || 1) : state.rebutCount;
  el.roomModeLabel.textContent = MODES[state.mode].name + (state.mode === 'debate3' ? ` · 반박 ${rc}회` : '');
  document.querySelectorAll('#modeList .mode-card').forEach(card => {
    card.classList.toggle('is-active', card.dataset.mode === state.mode);
    const radio = card.querySelector('input[type="radio"]');
    if (radio) radio.checked = card.dataset.mode === state.mode;
  });
}

/* ---------------- 회의 시작/종료 공통 ---------------- */
function readTopic() {
  const t = (el.topicInput.value || '').trim();
  if (!t) { toast('먼저 회의 주제를 입력해 주세요.'); el.topicInput.focus(); return ''; }
  return t;
}
function beginRun(kind, topic) {
  state.running = true;
  state.abort = false;
  state.status = 'running';
  state.messages = [];
  state.conclusion = null;
  state.checkedActions = new Set();
  const cont = state.continuation ? JSON.parse(JSON.stringify(state.continuation)) : null;
  const memRefsSnap = state.memoryEnabled === false ? [] : activeMemoryRefs().slice(0, MEMORY_MAX_REFS).map(r => ({ id: r.id, title: r.title, createdAt: r.createdAt }));
  const ctx = readContextFromInputs();
  state.context = normalizeContext(ctx);
  const ctxCount = contextFilledCount(ctx);
  const ctxSummary = CONTEXT_FIELDS.filter(f => (ctx[f.key] || '').trim()).map(f => {
    const v = String(ctx[f.key]).replace(/\s+/g, ' ').trim();
    return `${f.label} ${v.length > 34 ? v.slice(0, 34) + '…' : v}`;
  }).join(' · ');
  state.run = { topic, mode: state.mode, kind, startedAt: new Date(), compact: !!state.summaryCompress,
    depth: state.depth, webSearch: !!state.webSearch, context: JSON.parse(JSON.stringify(state.context)), ctxCount,
    attachments: snapshotAttachmentsForRun(),
    rebutCount: state.mode === 'debate3' ? state.rebutCount : null, lensMix: !!state.lensMix,
    participants: snapshotParticipants(), continuation: cont, historyId: null,
    memoryRefs: memRefsSnap, memoryEnabled: state.memoryEnabled !== false, memCount: memRefsSnap.length };
  state.run.attCount = state.run.attachments.length;
  state.activeRecordId = null;
  state.messages.push({
    type: 'topic', topic, modeName: MODES[state.mode].name, demo: kind === 'demo', at: new Date(),
    compact: !!state.summaryCompress, mode: state.mode, rebutCount: state.rebutCount, lensMix: !!state.lensMix,
    depth: state.depth, webSearch: !!state.webSearch, ctxCount, contextSummary: ctxSummary,
    attCount: state.run.attCount, attSummary: state.run.attachments.map(a => `${a.name}${a.kind === 'image' ? ' (이미지)' : ''}`).join(' · '),
    memCount: memRefsSnap.length, memSummary: memRefsSnap.map(r => r.title).join(' · '),
  });
  if (cont) {
    const lines = [];
    if (cont.summary && cont.summary.length) lines.push('**핵심 결론**: ' + cont.summary.join(' / '));
    if (cont.issues && cont.issues.length) lines.push('**남은 쟁점**: ' + cont.issues.join(' / '));
    if (cont.actions && cont.actions.length) lines.push('**액션 아이템**: ' + cont.actions.join(' / '));
    state.messages.push({
      type: 'notice', icon: '↩',
      text: `**이전 회의 「${cont.title}」에서 이어서 진행합니다.** 이전 회의의 핵심 결론·쟁점을 다음 회의 입력 컨텍스트로 자동 첨부했어요.\n` + lines.join('\n'),
    });
  }
  state.continuation = null;
  syncContinuationUI();
  renderTimeline();
  renderConclusion();
  updateRunButtons();
  if (isNarrow()) requestAnimationFrame(() => scrollIntoViewWithBar(el.roomCard));
}
function endRun(aborted) {
  removeTypingMessages();
  state.running = false;
  state.abort = false;
  state.status = aborted ? 'stopped' : 'done';
  if (aborted) pushNotice('⏹ 회의를 중단했어요. 지금까지의 내용은 남아 있어요.', 'info', '⏹');
  else if (!state.conclusion && state.messages.some(m => m.type === 'msg' && !m.error)) {
    const pmOn = state.members.some(m => m.id === 'pm' && m.enabled);
    if (!pmOn) pushNotice('총괄 PM(토리)이 꺼져 있어 최종 결론 카드를 만들지 않았어요. 대화 기록은 마크다운으로 복사·저장할 수 있어요.', 'info', 'ℹ️');
  }
  renderTimeline();
  updateRunButtons();
  if (!aborted && state.conclusion && isNarrow()) {
    requestAnimationFrame(() => scrollIntoViewWithBar(el.conclusionWrap.querySelector('.conclusion')));
  }
  if (state.run) state.run.endedAt = new Date();
  // 📚 회의가 끝나면 보관함에 자동 저장 (데모 포함 · 데모 토글 OFF면 데모 제외)
  finalizeMeetingRecord(aborted);
}

/* ---------------- 데모 모의 회의 ---------------- */
function demoTextFor(member, pack, kind, topic) {
  if (DEBATE3_KINDS.has(kind)) {
    const d3 = DEBATE3_DEMO[pack.id] && DEBATE3_DEMO[pack.id][member.id];
    if (d3 && d3[kind]) return fillTopic(d3[kind], topic);
    return '이 역할의 반박·보완 모의 응답은 준비되지 않았어요.';
  }
  const entry = pack.replies[member.id];
  if (!entry) return '이 역할의 모의 응답은 준비되지 않았어요.';
  return fillTopic(entry[kind] || entry.r1 || entry.relay || '', topic);
}
/* 반박 라운드 모의 응답 앞에 선택된 관점(Lens) 한 줄을 붙임 (관점 스위치 ON일 때만) */
function lensWrapText(member, kind, text) {
  if (!state.lensMix || !member || member.id === 'pm' || !isRebuttalKind(kind)) return text;
  const lens = getLens(member);
  if (!lens) return text;
  const openers = LENS_OPENERS[lens.id] || {};
  const open = openers[kind] || (/^reb\d$/.test(kind) ? openers.reb1 : openers.r2) || '';
  if (!open) return text;
  return `**${lens.icon} ${lens.name} 관점** — ${open}\n\n${text}`;
}
function messageLensId(member, kind) {
  if (!isRebuttalKind(kind) || !lensMixActive(member)) return null;
  return getLens(member).id;
}
async function demoSpeak(member, pack, kind, topic, { replyLabel = null } = {}) {
  let text = demoTextFor(member, pack, kind, topic);
  const lensId = messageLensId(member, kind);
  if (lensId) text = lensWrapText(member, kind, text);
  const labels = {
    relay: '앞사람 발언을 이어받아 생각하는 중...',
    brainstorm: '독립적으로 아이디어 정리 중...',
    r1: '1라운드 의견 정리 중...',
    r2: '상대 의견을 검토하는 중...',
    idea: '독립적으로 아이디어 정리 중...',
    role: '강점 역할로 실행안 다듬는 중...',
    reb1: '허점을 찾아 1차 반박하는 중...',
    reb2: '남은 약점을 재반박하는 중...',
    reb3: '출시 직전 스트레스 테스트 중...',
  };
  const round = DEBATE3_KINDS.has(kind) ? kind : null;
  const id = addTyping(member, labels[kind] || '생각하는 중...', { replyLabel, demo: true, round, lensId });
  const t0 = performance.now();
  const est = estimateTokensForMessage(kind, state.run.mode);
  await sleep(randomBetween(750, 1300) + Math.min(1100, text.length * 0.55));
  const wsOn = !!(state.run && state.run.webSearch);
  const demoSrc = wsOn ? demoSourcesFor(pack.id, member.id) : [];
  finishMessage(id, {
    demo: true,
    text,
    durationMs: performance.now() - t0,
    outTok: estimateTokens(text),
    inTok: est.inTok,
    inTokFull: est.inTokFull,
    compact: !!(state.summaryCompress && est.inTokFull > est.inTok),
    costUsd: 0,
    modelLabel: member.id === 'pm' ? '모의 엔진(데모)' : member.model,
    replyLabel,
    round,
    lensId,
    sources: demoSrc,
    webSearchQueries: demoSrc.length ? (DEMO_WEB_QUERIES[pack.id] || []).slice() : [],
    webSearchUsed: !!(wsOn && member.id === 'gemini'),
    webSearchFallback: false,
    memRefCount: runMemoryCount(),
    memRefTitles: runMemoryTitles(),
  });
}
async function demoSummary(pm, pack, topic, othersCount) {
  const d3 = state.run.mode === 'debate3';
  const rc = clampRebutt(state.run.rebutCount || 1);
  const rcLabel = `${rc}회 반박·보완`;
  const n = othersCount >= 3 ? '세 팀원' : (othersCount === 2 ? '두 팀원' : '팀원');
  const intro = d3
    ? `${rcLabel}을 거쳐 최종 합의안으로 정리했습니다.`
    : (state.run.mode === 'relay'
      ? '토론 내용을 정리했습니다.'
      : (state.run.mode === 'brainstorm' ? `${n}의 아이디어를 비교해 정리했습니다.` : '2라운드 토론을 정리했습니다.'));
  const pmReply = d3 ? `↩ ${rcLabel} 전체를 최종 정리` : '↩ 팀원 발언 전체를 정리';
  const pmData = pack.pm || {};
  const summary = fillTopicArr(pmData.summary || [], topic);
  const issues = fillTopicArr(pmData.issues || [], topic);
  const actions = fillTopicArr(pmData.actions || [], topic);
  const v2src = pmData.v2 || null;
  let text;
  let conclusion;
  if (v2src) {
    const sections = {};
    ['rec', 'table', 'survived', 'deliverable', 'unknowns'].forEach(k => { sections[k] = fillTopic(v2src[k] || '', topic).trim(); });
    const tableData = extractPipeTable(sections.table);
    text = `## 🏆 최종 추천안 (1개 결정)\n${sections.rec}\n\n## 📊 핵심 비교·수치 표\n${sections.table}\n\n## ⚔️ 반박에서 살아남은 근거 vs 기각된 주장\n${sections.survived}\n\n## 🛠️ 바로 쓰는 실행 산출물\n${sections.deliverable}\n\n## ❓ 추가 확인 필요 (추정·미검증)\n${sections.unknowns}`;
    conclusion = {
      v: 2, sections, tableData,
      summary: summary.length ? summary : extractMarkdownBullets(sections.rec).slice(0, 8),
      issues: issues.length ? issues : extractMarkdownBullets(sections.unknowns).slice(0, 8),
      actions: actions.length ? actions : extractMarkdownCheckboxes(sections.deliverable).slice(0, 10),
    };
  } else {
    // 구버전 3섹션 (팩에 v2가 없을 때)
    const h1 = d3 ? `## ${rc}회 반박을 통과한 최종 합의안` : '## 최종 합의 요약';
    const h2 = d3 ? '## 끝까지 남은 쟁점' : '## 남은 쟁점';
    const h3 = d3 ? '## 실행 체크리스트' : '## 바로 실행할 액션 아이템';
    text = `${intro}\n\n${h1}\n${summary.map(x => '- ' + x).join('\n')}\n\n${h2}\n${issues.map(x => '- ' + x).join('\n')}\n\n${h3}\n${actions.map(x => '- [ ] ' + x).join('\n')}`;
    conclusion = { summary, issues, actions };
  }
  const id = addTyping(pm, '팀 발언을 정리하는 중...', { replyLabel: pmReply, demo: true });
  const t0 = performance.now();
  const est = estimateTokensForMessage('pm', state.run.mode);
  await sleep(randomBetween(900, 1400) + Math.min(900, text.length * 0.4));
  finishMessage(id, {
    demo: true,
    text,
    durationMs: performance.now() - t0,
    outTok: estimateTokens(text),
    inTok: est.inTok,
    inTokFull: est.inTokFull,
    compact: !!(state.summaryCompress && est.inTokFull > est.inTok),
    costUsd: 0,
    modelLabel: '모의 엔진(데모)',
    replyLabel: pmReply,
    memRefCount: runMemoryCount(),
    memRefTitles: runMemoryTitles(),
  });
  state.conclusion = {
    demo: true, topic, mode: state.run.mode, memberId: pm.id, modelLabel: '모의 엔진(데모)',
    v: conclusion.v || 1, sections: conclusion.sections || null, tableData: conclusion.tableData || null,
    summary: conclusion.summary, issues: conclusion.issues, actions: conclusion.actions, raw: text, parseOk: true,
    rebutCount: d3 ? rc : null, lensMix: !!state.run.lensMix,
    depth: state.run.depth || state.depth,
    webSearch: !!(state.run && state.run.webSearch),
    referencedMeetings: memoryRefsForRecord(runMemoryRefs()),
    sources: collectSources(state.messages, null),
  };
  renderConclusion();
}
function roundReplyLabel(pmMember, r, others, m) {
  if (r.key === 'role') return `🎯 강점 역할: ${memberRole(m)}`;
  const otherNames = others.filter(x => x.id !== m.id).map(x => x.name).join(' · ');
  const rc = clampRebutt(state.run && state.run.rebutCount ? state.run.rebutCount : state.rebutCount);
  if (r.key === 'reb1') return rc === 1 ? `⚔️ 반박·보완 (1회) · ${otherNames || '팀'} 제안 검토` : `⚔️ 1차 반박·보완 · ${otherNames || '팀'} 제안 검토`;
  if (r.key === 'reb2') return rc === 2 ? '⚔️ 2차 최종 반박·보완 · 1차 수정안 재검토' : '⚔️ 2차 반박·보완 · 1차 수정안 재검토';
  if (r.key === 'reb3') return '⚔️ 3차 최종 검증 · 출시 직전 스트레스 테스트';
  return null;
}
async function runDemo(topic, enabled) {
  const pack = pickPack(topic);
  const pm = enabled.find(m => m.id === 'pm');
  const others = orderedTeam(enabled);
  const mode = state.run.mode;
  if (hasAttachments(runAttachments())) {
    pushNotice(`📎 첨부 ${attachmentCountFor(runAttachments())}개가 주제 배너·회의록에 표시돼요. 데모 모의 회의는 미리 준비된 예시 응답이라 첨부 파일 내용을 실제로 읽지는 않아요 — 실제 분석은 [⚡ 실제 API 회의]에서 확인하세요.`, 'info', '📎');
  }
  const memSnap = runMemoryRefs();
  if (memSnap.length) {
    pushNotice(`🧠 이전 결정 ${memSnap.length}건(${memSnap.map(r => '「' + (r.title || '') + '」').join(', ')})을 참고 기억으로 넣었어요. 데모 모의 회의는 미리 준비된 예시 응답이라 이전 결정 내용을 실제로 반영하지는 않아요 — [⚡ 실제 API 회의]에서 모든 팀원·PM 프롬프트에 [이전 회의 결정 기억]으로 주입됩니다.`, 'info', '🧠');
  }

  if (mode === 'relay') {
    pushDivider('1라운드 · 순차 릴레이 토론');
    let prev = null;
    for (const m of others) {
      const replyLabel = prev ? `↩ ${prev.name}(${memberRole(prev)}) 발언을 이어받아` : null;
      await demoSpeak(m, pack, 'relay', topic, { replyLabel });
      prev = m;
    }
    if (pm) await demoSummary(pm, pack, topic, others.length);
  } else if (mode === 'brainstorm') {
    pushDivider('동시 브레인스토밍 · 각자 독립적으로 아이디어 제시');
    await Promise.all(others.map(m => demoSpeak(m, pack, 'brainstorm', topic)));
    if (pm) await demoSummary(pm, pack, topic, others.length);
  } else if (mode === 'debate3') {
    for (const r of debate3Rounds(clampRebutt(state.run.rebutCount || 1))) {
      pushDivider(r.divider);
      for (const m of others) {
        await demoSpeak(m, pack, r.key, topic, { replyLabel: roundReplyLabel(pm, r, others, m) });
      }
    }
    if (pm) await demoSummary(pm, pack, topic, others.length);
  } else {
    pushDivider('1라운드 · 각자 의견 제시');
    for (const m of others) await demoSpeak(m, pack, 'r1', topic);
    pushDivider('2라운드 · 반박·보완');
    for (const m of others) await demoSpeak(m, pack, 'r2', topic, { replyLabel: '↩ 1라운드 팀원 의견을 반박·보완' });
    if (pm) await demoSummary(pm, pack, topic, others.length);
  }
}
function attachmentsBlockRunStart() {
  if ((state.attachments || []).some(a => a && a.status === 'processing')) {
    toast('⏳ 첨부 파일을 변환하는 중이에요 — 끝난 뒤에 회의를 시작해 주세요.', 3200);
    return true;
  }
  const pay = attachmentPayloadOk(state.attachments);
  if (!pay.ok) {
    toast(`⚠ 첨부 합계가 ${fmtBytes(pay.bytes)}로 한도(${fmtBytes(ATTACH_PAYLOAD_MAX_BYTES)})를 넘어요 — 첨부를 줄인 뒤 다시 시도해 주세요.`, 3600);
    return true;
  }
  return false;
}
async function startDemo() {
  if (state.running) return;
  const topic = readTopic();
  if (!topic) return;
  const enabled = state.members.filter(m => m.enabled);
  if (!enabled.length) { toast('팀원을 최소 1명 ON 해 주세요.'); return; }
  if (attachmentsBlockRunStart()) return;
  beginRun('demo', topic);
  let aborted = false;
  try {
    await runDemo(topic, enabled);
  } catch (err) {
    if (err && err.name === 'AbortError') aborted = true;
    else { pushNotice('오류: ' + (err && err.message ? err.message : String(err)), 'error'); }
  } finally {
    endRun(aborted);
    if (!aborted) toast('데모 모의 회의가 끝났어요 — 아래 최종 결론 카드를 확인하세요.', 3200);
  }
}

/* ---------------- 실제 API 회의 ---------------- */
function priorMessagesFor(mode, kind) {
  const items = state.messages.filter(x => x.type === 'msg' && !x.typing && !x.error && x.text && x.memberId !== 'pm');
  if (mode === 'debate3') {
    const ctxMap = debate3CtxRounds(activeRebuttCount());
    const rounds = ctxMap[kind] || [];
    if (!rounds.length) return [];
    return items.filter(x => rounds.includes(x.round));
  }
  if (kind === 'brainstorm') return [];
  return items;
}
/* 이전 발언 한 건을 '핵심 주장·수치·근거·반박 대상'만 남겨 약 700~900자로 압축 (요약 압축 ON일 때만 사용).
   · 첫 불릿 112자로 자르던 구버전과 달리, 섹션(제목)별 예산을 나눠 모든 주장·수치·근거·반박 대상을 보존한다.
   · 원문이 이미 850자 이하면 그대로 반환한다. */
function summarizeForPrompt(text, maxLen = 850) {
  const clean = String(text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
  const sections = [];
  let cur = { head: '', lines: [] };
  for (const ln of lines) {
    const h = ln.match(/^#{2,4}\s+(.+)$/);
    if (h) {
      if (cur.head || cur.lines.length) sections.push(cur);
      cur = { head: h[1].replace(/\*\*/g, '').trim(), lines: [] };
    } else cur.lines.push(ln);
  }
  if (cur.head || cur.lines.length) sections.push(cur);
  const n = Math.max(1, sections.length);
  const headBudget = n * 28;
  const per = Math.max(110, Math.floor((maxLen - headBudget) / n));
  const clip = (s, len) => {
    s = String(s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (s.length <= len) return s;
    // 문장 경계가 가까우면 그곳에서 자르고, 아니면 단어 경계에서 자름
    const cut = s.slice(0, len);
    const m = cut.match(/^.*[.!?。…](?=\s|$)/);
    if (m && m[0].length >= len * 0.55) return m[0].trim();
    const sp = cut.lastIndexOf(' ');
    return (sp > len * 0.6 ? cut.slice(0, sp) : cut).trim() + '…';
  };
  const parts = [];
  for (const s of sections) {
    const bullets = s.lines.filter(l => /^([-*•]|\d+[.)])\s+/.test(l));
    let body;
    if (bullets.length) {
      const each = Math.max(46, Math.floor(per / bullets.length));
      body = bullets.map(b => clip(b.replace(/^([-*•]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/, ''), each)).join(' / ');
    } else {
      body = clip(s.lines.join(' '), per);
    }
    if (body.length > per) body = clip(body, per);
    parts.push((s.head ? `【${clip(s.head, 24)}】 ` : '') + body);
  }
  let res = parts.join('\n');
  if (res.length > maxLen) {
    const cut = res.slice(0, maxLen - 1);
    const nl = cut.lastIndexOf('\n');
    res = (nl > maxLen * 0.5 ? cut.slice(0, nl) : cut).trimEnd() + '…';
  }
  return res;
}
function transcriptText(mode, kind) {
  const items = priorMessagesFor(mode, kind);
  if (!items.length) return '';
  const compress = state.summaryCompress;
  const rmap = debate3RoundMap(activeRebuttCount());
  return items.map((x, i) => {
    const r = x.round && rmap[x.round];
    const tag = r ? `[${r.tag}] ` : '';
    const lens = x.lensId && LENSES[x.lensId] ? ` [${LENSES[x.lensId].icon} ${LENSES[x.lensId].name}]` : '';
    if (compress) return `[${i + 1}] ${tag}${x.name}${lens} (${x.role}):\n${summarizeForPrompt(x.text)}`;
    return `[${i + 1}] ${tag}${x.name}${lens} (${x.role}):\n${x.text}`;
  }).join('\n\n');
}
/* ---------------- 🌐 웹검색 프롬프트 블록 ---------------- */
const WEB_SEARCH_RULES = `[🌐 실시간 웹검색 규칙 — Google Search grounding ON]
- 가능하면 최신 사실·가격·날짜·경쟁사를 검색해 확인하고 근거로 쓴다.
- 검색으로 확인되지 않은 내용은 지어내지 말고 '확인 불가' 또는 '추정'으로 표시한다.
- 출처 링크는 앱이 말풍선·결론 카드에 자동으로 붙이므로 본문에 긴 URL을 나열하지 말고, 검색으로 확인한 사실을 자연스럽게 인용한다.`;
const WEB_SOURCE_RULES = `[🔗 검증된 출처 사용 규칙]
- 위 [🌐 웹검색으로 확보한 출처]의 사실·수치는 Gemini가 방금 웹 검색으로 확인한 자료이므로 근거로 인용해도 된다.
- 출처에 없는 최신 수치·가격·날짜는 지어내지 말고 '추정' 또는 '확인 불가'로 표시한다.`;
function memberProvider(member) {
  if (!member) return null;
  if (member.id === 'pm') { const info = modelInfo(resolveModel(member)); return info ? info.provider : null; }
  return MODEL_PROVIDERS[member.id] || null;
}
function webSearchActive() { return !!(state.run && state.run.webSearch); }
function priorSourcesFor(mode, kind) {
  const out = [];
  const qs = [];
  priorMessagesFor(mode, kind).forEach(m => {
    if (Array.isArray(m.sources)) out.push(...m.sources);
    if (Array.isArray(m.webSearchQueries)) m.webSearchQueries.forEach(q => { if (q && qs.indexOf(q) < 0) qs.push(q); });
  });
  return { sources: sanitizeSources(out), queries: qs.slice(0, 8) };
}
/* 직전 Gemini 발언에서 확보한 검증 출처를 다음 팀원·PM 프롬프트에 그대로 전달 */
function webResearchBlock(mode, kind) {
  if (!webSearchActive()) return '';
  const { sources, queries } = priorSourcesFor(mode, kind);
  if (!sources.length) return '';
  const lines = sources.slice(0, 12).map((s, i) => `${i + 1}. ${s.title} — ${s.url}`);
  return `[🌐 웹검색으로 확보한 출처 — Gemini Google 검색 결과에서 확인된 자료]\n${lines.join('\n')}${queries.length ? `\n검색어: ${queries.join(' · ')}` : ''}\n${WEB_SOURCE_RULES}`;
}
/* 공통 품질 규칙 — 빈말·일반론 금지, 구체적 대상·수치·근거·예시, 추정 표시 */
const QUALITY_RULES = `[품질 규칙 — 반드시 지킬 것]
1. 일반론·빈말 금지: "마케팅이 중요하다", "시장 조사가 필요하다", "사용자 경험이 중요하다", "꾸준히 해야 한다" 같은 누구나 하는 말은 쓰지 않는다.
2. 모든 주장에 구체적 대상(누구에게·무엇을)·수치나 범위·근거·예시를 붙여 쓴다. (예: "월 3,900원 · 서버비 0원 · 1주 공수 · 첫 주문 10건 목표")
3. 확인하지 않은 수치는 반드시 '추정'이라고 표시하고, 확인한 사실과 추정·가정을 구분한다.
4. 이전 발언의 숫자·근거를 실제로 검토해 인용하거나 반박한다. 같은 말을 반복하지 않고 앞선 발언보다 더 구체적으로 쓴다.
5. 결론부터 쓴다. 인사·서론·변명·"좋습니다/동의합니다" 같은 맞장구는 넣지 않는다.`;
/* 건설적 반박 규칙 — 억지 반대·말꼬리 잡기 금지 */
const REBUT_RULES = `[건설적 반박 규칙 — 억지 반대 금지]
① 실제로 성립하지 않는 가정·수치·현실 제약만 지적한다. 타당한 의견은 그대로 인정하고 억지로 반대하지 않는다. (사소한 말꼬리 잡기 금지)
② 각 지적에는 구체적 반례나 리스크 + 근거(수치·기간·비용·사례)를 붙인다.
③ 각 지적마다 대안 또는 "과감히 버릴 것"을 함께 제시한다.
가장 치명적인 구멍 2~3개에만 집중한다.`;
/* PM 최종 결론 규칙 */
const PM_RULES = `[PM 최종 결론 규칙]
- 최종 추천안은 반드시 1개로 결정한다. ("상황에 따라" 같은 양다리 결론 금지)
- 버린 대안과 버린 이유를 반드시 적는다.
- 팀원 각자의 의견 중 반박에서 살아남은 근거와 기각된 주장을 팀원 이름과 함께 정리한다.
- 일반론·추상적 조언 금지. 비용·기간·수치는 범위로 적고, 확인 안 된 값은 '추정'이라고 표시한다.
- 실행 산출물은 그대로 복사해 쓸 수 있는 형태(기획서 골격·문안·표·첫 7일 실행표·체크리스트)로 쓴다.`;

function buildSystemPrompt(member, kind) {
  const D = depthMode(state.run && state.run.depth);
  const isPm = kind === 'pm';
  let s = `${member.system}\n\n한국어로 마크다운으로 답한다. 이전 발언을 그대로 반복하지 말고 새 내용 위주로 쓴다.\n\n${QUALITY_RULES}`;
  if (isPm) s += `\n\n${PM_RULES}`;
  if (webSearchActive() && memberProvider(member) === 'google') s += `\n\n${WEB_SEARCH_RULES}`;
  if (isRebuttalKind(kind)) {
    s += `\n\n${REBUT_RULES}\n반박·보완 라운드에서는 맞장구 없이 지시된 형식(### ⚔️ 반박 대상 / 포인트, ### 🛠️ 보완안)만 쓴다.`;
    const focus = REBUT_FOCUS[member.id];
    if (focus) s += `\n[네가 정조준할 약점] ${focus}`;
  }
  if (isRebuttalKind(kind) && lensMixActive(member)) {
    const lens = getLens(member);
    s += `\n\n[반박 관점(Lens) — 관점 엇갈리게 배치] 너는 「${lens.icon} ${lens.name}」이다. ${lens.desc} 다른 AI들의 관점과 타협하거나 평균 내지 말고 정면으로 부딪혀라. 단, 타당한 의견에 억지로 반대하지는 않는다.`;
  }
  s += `\n\n[답변 길이] ${D.icon} ${D.name} 모드 — 전체 ${isPm ? D.pmChars : D.teamChars} 목표.${D.id === 'deep' ? ' 표·수치·반례를 적극 활용해 깊게 쓴다.' : ''}`;
  return s;
}
/* 반박 횟수(1/2/3)에 따른 반박 라운드 요청문 */
function rebutAskText(kind, count) {
  const n = clampRebutt(count);
  if (kind === 'reb1') {
    return n === 1
      ? '앞선 실행안들에서 실제로 성립하지 않는 가정·수치·현실 제약 중 가장 치명적인 구멍 2~3개만 골라 반박하고, 대안 또는 과감히 버릴 것을 제시해 주세요. (1회 반박·보완 — 사소한 트집은 생략)'
      : '앞선 실행안들의 허점·비현실적 가정·누락된 리스크 중 가장 치명적인 2~3개를 골라 반박하고 대안을 제시해 주세요.';
  }
  if (kind === 'reb2') {
    return n === 2
      ? '1차 반박·보완안에도 남은 약점·상충 지점·비용/법적/UX 빈틈 중 치명적인 것만 다시 반박하고 보완해 최종안을 확정해 주세요.'
      : '1차 반박·보완안에도 남은 약점·상충 지점·비용/법적/UX 빈틈을 다시 반박해 주세요.';
  }
  return '출시·실행 직전 마지막 스트레스 테스트입니다. 치명적 리스크를 제거하고 우선순위를 조정해 주세요.';
}
function lensLineupBlock(member, kind) {
  if (!isRebuttalKind(kind) || !state.lensMix || !member || member.id === 'pm') return '';
  const mine = getLens(member);
  if (!mine) return '';
  const lined = state.members.filter(x => x.enabled && x.id !== 'pm' && getLens(x)).map(x => {
    const L = getLens(x);
    return `- ${x.name} — ${L.icon} ${L.name}: ${L.short}`;
  });
  if (!lined.length) return '';
  const focus = REBUT_FOCUS[member.id] ? `\n[네가 정조준할 약점] ${REBUT_FOCUS[member.id]}` : '';
  return `[관점 배치 — 일부러 엇갈리게 (정면 충돌)]\n${lined.join('\n')}\n\n[너의 반박 관점(Lens)] ${mine.icon} ${mine.name} — ${mine.desc}\n다른 AI의 관점과 타협하지 말고, 네 관점에서 상대 주장을 정면으로 반박하라. 단, 타당한 의견은 인정한다.${focus}`;
}
function buildMemberPrompt(member, kind) {
  const mode = state.run.mode;
  const D = depthMode(state.run.depth);
  const parts = [];
  parts.push(`[회의 주제] ${state.run.topic}`);
  parts.push(`[진행 방식] ${MODES[mode].name}`);
  const ctxBlock = contextBlock(state.run.context);
  if (ctxBlock) parts.push(ctxBlock);
  const contLine = continuationBlock();
  if (contLine) parts.push(contLine);
  const memBlock = runMemoryBlock();
  if (memBlock) parts.push(memBlock);
  const atts = runAttachments();
  const attBlock = attachmentTextBlock(atts);
  if (attBlock) parts.push(attBlock);
  const imgNote = attachmentImageNote(atts);
  if (imgNote) parts.push(imgNote);
  if (hasAttachments(atts)) parts.push(ATTACH_RULES);
  const rc = clampRebutt(state.run.rebutCount || state.rebutCount);
  const rInfo = mode === 'debate3' ? roundInfoFor(kind) : null;
  if (rInfo) {
    parts.push(`[현재 라운드] ${rInfo.label} — ${rInfo.desc}`);
  }
  parts.push(`[답변 길이] ${D.icon} ${D.name} 모드 — 전체 ${D.teamChars} 목표.${D.id === 'deep' ? ' 표·수치·반례를 적극 활용한다.' : ''}`);
  const lensLine = lensLineupBlock(member, kind);
  if (lensLine) parts.push(lensLine);
  const tr = transcriptText(mode, kind);
  if (tr) parts.push(`[${state.summaryCompress ? '이전 발언 요약 (요약 압축 ON — 핵심 주장·수치·근거·반박 대상만 전달)' : '지금까지의 발언 (전문 전달)'}]\n${tr}`);
  const webBlock = webResearchBlock(mode, kind);
  if (webBlock) parts.push(webBlock);
  if (webSearchActive() && memberProvider(member) === 'google') {
    parts.push('[🌐 웹검색 ON] 가능하면 최신 사실·가격·날짜·경쟁사를 검색해 확인하고, 검색으로 확인되지 않은 내용은 \'확인 불가\'로 표시하라. (출처 링크는 앱이 말풍선에 자동 첨부)');
  }
  if (kind === 'brainstorm') {
    parts.push(`[요청] 다른 팀원의 발언은 보지 못한 상태로, "${memberRole(member)}" 역할로서 주제에 대한 아이디어를 독립적으로 제시해 주세요. 서로 다른 방향 3~4개를 골라 각각 (누구에게·무엇을·왜 되는지)를 수치·근거와 함께 구체적으로. 전체 ${D.teamChars} 목표.`);
  } else if (kind === 'idea') {
    parts.push(`[요청] 다른 팀원의 발언은 보지 못한 상태로, "${memberRole(member)}" 역할의 시선에서 주제에 대한 아이디어를 독립적으로 3~4개 제시해 주세요. 각 아이디어에 대상·수치·근거를 붙이고, 가장 밀 아이디어 1개를 고르세요. 전체 ${D.teamChars} 목표.`);
  } else if (kind === 'role') {
    parts.push(`[요청] 이제 "${memberRole(member)}" 강점 역할을 맡아, 위 아이디어를 구체적인 실행안으로 심화해 주세요. 실행 순서·범위·수치·비용·일정을 포함하고, 바로 실행할 수 있는 수준까지. 전체 ${D.teamChars} 목표.`);
  } else if (DEBATE3_KINDS.has(kind)) {
    const ask = rebutAskText(kind, rc);
    const focus = REBUT_FOCUS[member.id] ? `\n[네가 정조준할 약점] ${REBUT_FOCUS[member.id]}` : '';
    parts.push(`[요청] ${ask}${focus}
${REBUT_RULES}
"좋습니다", "동의합니다" 같은 맞장구·인사·서론은 금지합니다. "누구의 어떤 의견"인지 밝혀 아래 형식만 써 주세요. 전체 ${D.teamChars} 목표.
### ⚔️ 반박 대상 / 포인트
- **상대 이름** — 성립하지 않는 가정·수치·현실 제약 (구체적 반례·근거 포함, 2~3개)
### 🛠️ 보완안
- 대안 또는 과감히 버릴 것 (2~3개)`);
  } else if (kind === 'r2') {
    parts.push(`[요청] 위 1라운드 발언을 읽고, 동의하는 점과 반박·보완할 점을 "누구의 어떤 의견에 대해"를 밝혀 구체적으로 써 주세요. ${REBUT_RULES} 전체 ${D.teamChars} 목표.`);
  } else if (kind === 'r1') {
    parts.push(`[요청] "${memberRole(member)}" 역할로서 주제에 대한 1라운드 의견을 제시해 주세요. 핵심 주장·수치·근거·리스크를 구체적으로. 전체 ${D.teamChars} 목표.`);
  } else {
    parts.push(`[요청] 앞선 발언을 이어받아(또는 보완·반박하며) "${memberRole(member)}" 역할로서 의견을 주세요. 앞선 발언의 수치·근거를 인용하거나 반박하고, 새로 더하는 내용 위주로. 전체 ${D.teamChars} 목표.`);
  }
  return parts.join('\n\n');
}
function buildPmPrompt() {
  const mode = state.run.mode;
  const rc = clampRebutt(state.run.rebutCount || 1);
  const D = depthMode(state.run.depth);
  const tr = transcriptText(mode, 'pm');
  const trHead = state.summaryCompress
    ? '[팀원들의 발언 요약 (요약 압축 ON — 핵심 주장·수치·근거·반박 대상만 전달)]'
    : '[팀원들의 발언 (전문 전달)]';
  const lensNote = (mode === 'debate3' && state.lensMix)
    ? ` · 🎭 관점 엇갈리게 배치 ON (${state.members.filter(m => m.enabled && m.id !== 'pm').map(m => { const L = getLens(m); return L ? `${m.name} ${L.icon} ${L.name}` : m.name; }).join(' · ')})`
    : '';
  const ctxBlock = contextBlock(state.run.context);
  const contLine = continuationBlock();
  const memBlock = runMemoryBlock();
  const atts = runAttachments();
  const attBlock = attachmentTextBlock(atts);
  const imgNote = attachmentImageNote(atts);
  const attRules = hasAttachments(atts) ? ATTACH_RULES : '';
  const webBlock = webResearchBlock(mode, 'pm');
  const webAskNote = (webSearchActive() && memberProvider(pmMemberSafe()) === 'google')
    ? `\n\n[🌐 웹검색 ON] 가능하면 최신 사실·가격·날짜·경쟁사를 검색해 확인하고, 검색으로 확인되지 않은 내용은 '확인 불가'로 표시하라.`
    : '';
  const debNote = mode === 'debate3' ? `${rc}회 반박·보완을 모두 거친 팀 발언` : '팀 발언 전체';
  const ask = `[요청] 팀의 총괄 PM(토리)으로서 ${debNote}을 모두 읽고, 아래 다섯 제목을 정확히 이 순서·형식으로 써서 최종 결론을 내 주세요. 인사말·서론·"요약하면" 같은 도입 문장은 금지합니다. 전체 ${D.pmChars} 목표.

## 🏆 최종 추천안 (1개 결정)
- **결정**: (무엇을 택하는지 한 문장, 수치 포함)
- **왜**: (근거 2~3개 — 팀 발언에서 살아남은 근거만)
- **버린 대안**: (대안과 버린 이유 1~2개)

## 📊 핵심 비교·수치 표
| 항목 | 추천안 | 대안 A | 대안 B |
|---|---|---|---|
| 초기 비용 | ... | ... | ... |
| 걸리는 시간 | ... | ... | ... |
| 핵심 리스크 | ... | ... | ... |
| 기대효과 | ... | ... | ... |
(마크다운 파이프 표로 작성 — 행·열은 주제에 맞게 바꿔도 되며, 최소 2개 안을 비교하고 확인 안 된 값은 '추정' 표시)

## ⚔️ 반박에서 살아남은 근거 vs 기각된 주장
- ✅ **ChatGPT**: (살아남은 근거 — 어떤 수치·근거로 채택됐는지)
- ❌ **기각**: (누가 → 어떤 주장 → 왜 기각됐는지) — 팀원별로 1줄씩

## 🛠️ 바로 쓰는 실행 산출물
(주제에 맞는 실제 결과물을 그대로 복사해 쓸 수 있게 작성 — 예: 기획서 골격, 상세페이지 문안, 첫 7일 실행표, 체크리스트. 상품·서비스면 첫 7일 실행표와 핵심 문안을, 전략이면 1페이지 기획서 골격을 반드시 포함)

## ❓ 추가 확인 필요 (추정·미검증)
- (아직 모르는 사실과 확인 방법 2~4개 — 없으면 "없음")`;
  return `[회의 주제] ${state.run.topic}\n\n[진행 방식] ${MODES[mode].name}${lensNote}${ctxBlock ? '\n\n' + ctxBlock : ''}${contLine ? '\n\n' + contLine : ''}${memBlock ? '\n\n' + memBlock : ''}${attBlock ? '\n\n' + attBlock : ''}${imgNote ? '\n\n' + imgNote : ''}${attRules ? '\n\n' + attRules : ''}\n\n[답변 길이] ${D.icon} ${D.name} 모드 — 전체 ${D.pmChars} 목표\n\n${PM_RULES}\n\n${trHead}\n${tr || '(팀원 발언 없음)'}${webBlock ? '\n\n' + webBlock : ''}${webAskNote}\n\n${ask}`;
}
/* PM 프롬프트용 — 현재 PM이 실제로 쓸 제공자 확인 */
function pmMemberSafe() {
  return state.members.find(m => m.id === 'pm') || { id: 'pm', name: '토리', model: 'auto' };
}

function effectiveProxy() {
  if (state.proxyDisabled) return '';
  return (state.proxy || '').trim() || DEFAULT_PROXY_URL;
}
function proxify(url) {
  const proxy = effectiveProxy();
  if (!proxy) return url;
  if (proxy.includes('{url}')) return proxy.split('{url}').join(encodeURIComponent(url));
  return proxy.replace(/\/+$/, '') + '/?url=' + encodeURIComponent(url);
}
async function readJsonSafe(res) {
  try { return await res.json(); } catch (e) { return null; }
}
function apiErrorDetail(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  const e = data.error;
  if (e) {
    if (typeof e === 'string') return e;
    return String(e.message || e.status || e.type || '');
  }
  return String(data.message || '');
}
function apiHttpError(res, data, provider) {
  const detail = apiErrorDetail(data);
  let msg;
  if (res.status === 401 || res.status === 403) msg = `${PROVIDER_LABEL[provider]} 키가 올바르지 않거나 권한이 없어요. API 설정에서 키를 다시 확인해 주세요.`;
  else if (res.status === 429) msg = `${PROVIDER_LABEL[provider]} 요청 한도(쿼터)를 초과했어요. 잠시 후 다시 시도하거나 다른 모델·무료 티어 설정을 확인해 주세요.`;
  else if (res.status === 404 || res.status === 400) {
    if (/api key not valid|API_KEY_INVALID|invalid[_ ]api[_ ]key|incorrect api key/i.test(detail)) {
      msg = `${PROVIDER_LABEL[provider]} 키가 올바르지 않아요(HTTP ${res.status}). API 설정에서 키를 다시 확인해 주세요.`;
    } else if (/(deprecat|unsupported|not supported|does not support|unrecognized|unknown name|invalid_argument|invalid json payload|extra_forbidden)/i.test(detail)) {
      // 어떤 파라미터가 거부됐는지 에러 메시지에 나온 파라미터명을 그대로 보여 준다
      msg = `${PROVIDER_LABEL[provider]}가 요청 파라미터를 거부했어요(HTTP ${res.status})${detail ? ' · ' + detail.slice(0, 240) : ''}`;
    } else {
      msg = `${PROVIDER_LABEL[provider]}가 요청을 거부했어요(HTTP ${res.status}). 계정에서 해당 모델명을 지원하지 않을 수 있으니 다른 모델을 선택해 보세요.${detail ? ' · ' + detail.slice(0, 240) : ''}`;
    }
  }
  else if (res.status >= 500) msg = `${PROVIDER_LABEL[provider]} 서버 오류(HTTP ${res.status})예요. 잠시 후 다시 시도해 주세요.`;
  else msg = `${PROVIDER_LABEL[provider]} 요청 실패(HTTP ${res.status})${detail ? ' · ' + detail.slice(0, 240) : ''}`;
  const e = new Error(msg); e.httpStatus = res.status; e.detail = detail; return e;
}
function wrapNetworkError(err, provider) {
  if (!err || err.name === 'AbortError' || err.httpStatus || err.isTimeout) return err;
  const label = PROVIDER_LABEL[provider];
  if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed|fetch/i.test(String(err.message || ''))) {
    const extra = provider === 'openai'
      ? ' OpenAI API는 브라우저 직접 호출을 CORS로 막는 경우가 많아요(테스트에서도 차단 확인).'
      : '';
    const e = new Error(`${label} API에 브라우저에서 직접 연결하지 못했어요. (CORS 또는 네트워크 차단)${extra} → API 설정에서 프록시 URL을 확인하거나 [데모 모의 회의]로 체험해 보세요.`);
    e.isNetwork = true; return e;
  }
  return err;
}
function makeAttemptController(signal, timeoutMs) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch (e) {} }, timeoutMs);
  const onAbort = () => { try { ctrl.abort(); } catch (e) {} };
  if (signal) {
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timedOut,
    timeoutMs,
    cleanup: () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); },
  };
}
function timeoutError(provider, ms) {
  const e = new Error(`${PROVIDER_LABEL[provider]} 응답 시간이 초과됐어요(${Math.round(ms / 1000)}초).`);
  e.isTimeout = true; return e;
}
function normalizeFetchFailure(err, provider, ctrl) {
  if (ctrl && ctrl.timedOut()) return timeoutError(provider, ctrl.timeoutMs);
  return wrapNetworkError(err, provider);
}

async function callOpenAI(modelId, system, user, key, signal, opts = {}) {
  const maxOut = (opts && opts.maxTokens) || 2400;
  const endpoint = proxify('https://api.openai.com/v1/chat/completions');
  const allImages = (opts && Array.isArray(opts.images)) ? opts.images.filter(i => i && i.b64) : [];
  let imagesOn = allImages.length > 0;
  let imageFallback = false;
  // 최신 OpenAI 모델은 max_tokens를 거부(400 Unsupported parameter)하고 max_completion_tokens를 요구한다
  const buildMessages = () => [{ role: 'system', content: system }, { role: 'user', content: buildOpenAIUserContent(user, imagesOn ? allImages : []) }];
  const params = { temperature: 0.7, max_completion_tokens: maxOut };
  const attempt = async () => {
    const res = await fetch(endpoint, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({ model: modelId, messages: buildMessages(), ...params }),
    });
    const data = await readJsonSafe(res);
    return { res, data };
  };
  let { res, data } = await attempt();
  // 400 파라미터·이미지 오류면 자동 보정 후 재시도(최대 4회):
  //  · temperature 미지원 → temperature 제거
  //  · 구형 모델이 max_completion_tokens를 거부 → max_tokens로 전환
  //  · 이미지 미지원 모델(400) → 이미지 파트를 빼고 텍스트만으로 재시도
  for (let retry = 0; retry < 4 && res.status === 400; retry++) {
    const detail = apiErrorDetail(data);
    let changed = false;
    if ('temperature' in params && /temperature/i.test(detail)) { delete params.temperature; changed = true; }
    if ('max_completion_tokens' in params && /max_completion_tokens/i.test(detail)) {
      delete params.max_completion_tokens; params.max_tokens = maxOut; changed = true;
    } else if ('max_tokens' in params && /\bmax_tokens\b/i.test(detail) && /max_completion_tokens/i.test(detail)) {
      delete params.max_tokens; params.max_completion_tokens = maxOut; changed = true;
    }
    if (!changed && imagesOn) { imagesOn = false; imageFallback = true; changed = true; }
    if (!changed) break;
    ({ res, data } = await attempt());
  }
  if (!res.ok) throw apiHttpError(res, data, 'openai');
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  const text = (msg && msg.content || '').trim();
  if (!text) throw new Error('OpenAI가 빈 응답을 보냈어요. 다시 시도해 주세요.');
  const u = (data && data.usage) || {};
  // (확장) OpenAI 응답에 url_citation 주석이 있으면 출처로 파싱해 둔다 — 기본은 Gemini가 1차 웹 리서치 담당(비용·호환성 안전), OpenAI 검색 도구는 쓰지 않는다
  const citations = [];
  const anns = (msg && Array.isArray(msg.annotations)) ? msg.annotations : [];
  anns.forEach(a => {
    const c = a && (a.url_citation || (a.type === 'url_citation' ? a : null));
    if (c && c.url) citations.push({ title: c.title || hostOfUrl(c.url), url: c.url });
  });
  return {
    text,
    inTok: (typeof u.prompt_tokens === 'number' ? u.prompt_tokens : null),
    outTok: (typeof u.completion_tokens === 'number' ? u.completion_tokens : null),
    modelId,
    sources: sanitizeSources(citations),
    webSearchQueries: [],
    webSearchUsed: false,
    webSearchFallback: false,
    imageFallback,
    imagesSent: !!(imagesOn && allImages.length),
  };
}

const ANTHROPIC_STRIP_PARAMS = ['temperature', 'top_p', 'top_k', 'stop_sequences', 'metadata', 'service_tier', 'thinking', 'tools'];
async function callAnthropic(modelId, system, user, key, signal, opts = {}) {
  const maxOut = (opts && opts.maxTokens) || 2400;
  const endpoint = proxify('https://api.anthropic.com/v1/messages');
  const allImages = (opts && Array.isArray(opts.images)) ? opts.images.filter(i => i && i.b64) : [];
  let imagesOn = allImages.length > 0;
  let imageFallback = false;
  // 최신 Claude 모델은 temperature가 deprecated(400) → 요청 본문에서 기본 제외
  const params = { max_tokens: maxOut };
  const attempt = async () => {
    const res = await fetch(endpoint, {
      method: 'POST', signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: modelId, ...params,
        system: system, messages: [{ role: 'user', content: buildAnthropicUserContent(user, imagesOn ? allImages : []) }],
      }),
    });
    const data = await readJsonSafe(res);
    return { res, data };
  };
  let { res, data } = await attempt();
  // 안전장치: 400에 unsupported/deprecated 파라미터명이 찍히면 그 파라미터만 빼고 재시도
  // · 이미지 미지원 모델(400)이면 이미지 블록을 빼고 텍스트만으로 재시도
  for (let retry = 0; retry < 4 && res.status === 400; retry++) {
    const detail = apiErrorDetail(data);
    let changed = false;
    if (detail && /(deprecat|unsupported|not supported|not allowed|unrecogni|unknown|extra)/i.test(detail)) {
      const hit = ANTHROPIC_STRIP_PARAMS.find(p => (p in params) && new RegExp('(^|[^A-Za-z0-9_])' + p + '([^A-Za-z0-9_]|$)', 'i').test(detail));
      if (hit) { delete params[hit]; changed = true; }
    }
    if (!changed && imagesOn) { imagesOn = false; imageFallback = true; changed = true; }
    if (!changed) break;
    ({ res, data } = await attempt());
  }
  if (!res.ok) throw apiHttpError(res, data, 'anthropic');
  const text = (data && Array.isArray(data.content) ? data.content.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '').trim();
  if (!text) throw new Error('Claude가 빈 응답을 보냈어요. 다시 시도해 주세요.');
  const u = (data && data.usage) || {};
  return {
    text,
    inTok: (typeof u.input_tokens === 'number' ? u.input_tokens : null),
    outTok: (typeof u.output_tokens === 'number' ? u.output_tokens : null),
    modelId,
    imageFallback,
    imagesSent: !!(imagesOn && allImages.length),
  };
}

/* Gemini 한 모델 호출
   · thinkingConfig가 미지원이면 400에서 즉시 빼고 같은 모델로 재시도
   · opts.webSearch면 tools:[{google_search:{}}] (Grounding with Google Search)를 붙이고 groundingMetadata에서 실제 출처를 뽑는다
   · 해당 모델·티어가 400으로 google_search 도구를 거부하면 도구를 떼고 같은 모델로 자동 재시도 ("웹검색 미지원 모델 → 일반 응답") */
async function callGeminiModel(modelId, system, user, key, signal, opts = {}) {
  const maxOut = (opts && opts.maxTokens) || 2400;
  const endpoint = proxify(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`);
  const generationConfig = { temperature: 0.7, maxOutputTokens: maxOut };
  // 과부하·지연 최소화: thinkingLevel을 minimal로 (미지원 모델이면 400 → 제거 후 재시도)
  if (!opts.noThinking) generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
  const wantWebSearch = !!opts.webSearch;
  let toolsOn = wantWebSearch;
  let webSearchFallback = false;
  const allImages = (opts && Array.isArray(opts.images)) ? opts.images.filter(i => i && i.b64) : [];
  let imagesOn = allImages.length > 0;
  let imageFallback = false;
  const attempt = async () => {
    const ctrl = makeAttemptController(signal, opts.timeoutMs || GEMINI_TIMEOUT_MS);
    try {
      const body = {
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: buildGeminiUserParts(user, imagesOn ? allImages : []) }],
        generationConfig,
      };
      if (toolsOn) body.tools = [{ google_search: {} }];
      const res = await fetch(endpoint, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
      });
      const data = await readJsonSafe(res);
      return { res, data };
    } catch (err) {
      throw normalizeFetchFailure(err, 'google', ctrl);
    } finally {
      ctrl.cleanup();
    }
  };
  let { res, data } = await attempt();
  for (let retry = 0; retry < 4 && res.status === 400; retry++) {
    const detail = apiErrorDetail(data);
    let changed = false;
    if (imagesOn && isImageRejectedDetail(detail)) {
      // 이미지(inline_data) 미지원 → 이미지 파트를 빼고 텍스트만으로 재시도
      imagesOn = false; imageFallback = true; changed = true;
    } else if (generationConfig.thinkingConfig && /thinking|thinkingLevel|thinkingConfig/i.test(detail)) {
      delete generationConfig.thinkingConfig; changed = true;
    } else if (toolsOn) {
      // 400으로 웹검색 도구(google_search)를 거부 → 도구를 떼고 일반 응답으로 자동 재시도 (회의가 깨지지 않게)
      toolsOn = false; webSearchFallback = true; changed = true;
    } else if (imagesOn) {
      imagesOn = false; imageFallback = true; changed = true;
    }
    if (!changed) break;
    ({ res, data } = await attempt());
  }
  if (!res.ok) throw apiHttpError(res, data, 'google');
  if (data && data.promptFeedback && data.promptFeedback.blockReason) {
    throw new Error(`Gemini가 요청을 차단했어요(${data.promptFeedback.blockReason}). 주제나 표현을 바꿔 다시 시도해 주세요.`);
  }
  const cand = data && data.candidates && data.candidates[0];
  const text = (cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts.map(p => p && p.text ? p.text : '').join('') : '').trim();
  if (!text) throw new Error('Gemini가 빈 응답을 보냈어요. (안전 필터로 차단됐을 수 있어요) 다시 시도해 주세요.');
  const u = (data && data.usageMetadata) || {};
  const gr = parseGroundingMetadata(cand && cand.groundingMetadata);
  const usedSearch = wantWebSearch && !webSearchFallback;
  return {
    text,
    inTok: (typeof u.promptTokenCount === 'number' ? u.promptTokenCount : null),
    outTok: (typeof u.candidatesTokenCount === 'number' ? u.candidatesTokenCount : null),
    modelId,
    webSearchUsed: usedSearch,
    webSearchFallback,
    imageFallback,
    imagesSent: !!(imagesOn && allImages.length),
    sources: usedSearch ? gr.sources : [],
    webSearchQueries: usedSearch ? gr.webSearchQueries : [],
  };
}
function geminiModelsToTry(requestedModelId) {
  const list = [requestedModelId, ...GEMINI_FALLBACK_CHAIN].filter(Boolean);
  return list.filter((m, i) => list.indexOf(m) === i);
}
function isRetryableGeminiError(err) {
  if (!err || err.name === 'AbortError') return false;
  if (err.isTimeout || err.isNetwork) return true;
  const s = err.httpStatus;
  return s === 404 || s === 429 || (typeof s === 'number' && s >= 500);
}
/* Gemini 자동 폴백 체인: 사용자가 고른 모델(1순위) → 3.5-flash-lite → 3.1-flash-lite → 3.8-flash → 4-hydrogen */
async function callGemini(requestedModelId, system, user, key, signal, opts = {}) {
  const chain = geminiModelsToTry(requestedModelId);
  const tried = [];
  let lastErr = null;
  for (const mid of chain) {
    tried.push(mid);
    try {
      const r = await callGeminiModel(mid, system, user, key, signal, opts);
      r.modelId = mid;
      r.requestedModelId = requestedModelId;
      r.fallback = mid !== requestedModelId;
      r.triedModels = tried.slice();
      return r;
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      lastErr = err;
      if (!isRetryableGeminiError(err)) throw err;
      // 503·429·일시 네트워크 오류·타임아웃 → 다음 폴백 모델로 자동 전환
    }
  }
  if (lastErr) {
    lastErr.message = `${lastErr.message} (Gemini 자동 폴백 ${chain.length}개 모델 모두 실패: ${chain.join(' → ')})`;
    lastErr.triedModels = tried;
  }
  throw lastErr || new Error('Gemini 호출에 실패했어요.');
}

async function askModel({ member, modelId, system, user, maxTokens, webSearch, images }) {
  const info = modelInfo(modelId);
  if (!info) throw new Error('선택한 모델 정보를 찾을 수 없어요.');
  const provider = info.provider;
  const key = (state.keys[provider] || '').trim();
  if (!key) throw new Error(`${PROVIDER_LABEL[provider]} API 키가 저장돼 있지 않아요. API 설정에서 키를 저장해 주세요.`);
  const t0 = performance.now();
  const opts = { maxTokens: maxTokens || depthMode(state.run && state.run.depth).teamOutTok, webSearch: !!webSearch && provider === 'google', images: Array.isArray(images) ? images.filter(i => i && i.b64) : [] };
  try {
    let r;
    if (provider === 'openai') r = await callOpenAI(modelId, system, user, key, undefined, opts);
    else if (provider === 'anthropic') r = await callAnthropic(modelId, system, user, key, undefined, opts);
    else r = await callGemini(modelId, system, user, key, undefined, opts);
    r.durationMs = performance.now() - t0;
    const usedId = r.modelId || modelId;
    r.modelId = usedId;
    r.requestedModelId = modelId;
    r.fallback = usedId !== modelId;
    r.modelLabel = r.fallback ? `${usedId} 폴백` : modelName(usedId);
    if (r.inTok == null) r.inTok = estimateTokens(system) + estimateTokens(user);
    if (r.outTok == null) r.outTok = estimateTokens(r.text);
    r.costUsd = costUsdFor(usedId, r.inTok, r.outTok);
    if (provider !== 'google') { r.webSearchUsed = false; r.webSearchFallback = false; }
    if (!Array.isArray(r.sources)) r.sources = [];
    if (!Array.isArray(r.webSearchQueries)) r.webSearchQueries = [];
    r.imageFallback = !!r.imageFallback;
    r.imagesSent = !!r.imagesSent;
    return r;
  } catch (err) {
    throw wrapNetworkError(err, provider);
  }
}
/* PM 응답 섹션 분류 — 새 5섹션(최종 추천안/비교·수치 표/살아남은 근거·기각/실행 산출물/추가 확인) + 구버전 3섹션(합의 요약/남은 쟁점/액션) 모두 인식 */
const PM_SECTION_PATTERNS = [
  { key: 'rec', re: /최종\s*추천안|추천안|최종\s*추천|최종\s*결정|결정안/ },
  { key: 'table', re: /핵심\s*비교|비교\s*[·・.]?\s*수치|수치\s*표|비교\s*표/ },
  { key: 'survived', re: /살아남은\s*근거|기각된\s*주장|반박에서\s*살아남|통과.*기각|기각.*통과/ },
  { key: 'deliverable', re: /실행\s*산출물|바로\s*쓰는|산출물/ },
  { key: 'unknowns', re: /추가\s*확인|확인\s*필요|미검증/ },
];
function classifyPmHeading(h) {
  const t = String(h || '').trim();
  for (const s of PM_SECTION_PATTERNS) { if (s.re.test(t)) return s.key; }
  if (/최종.*(합의|요약)|합의.*요약|합의안/.test(t)) return 'summary';
  if (/남은\s*쟁점|쟁점|미해결/.test(t)) return 'issues';
  if (/액션|실행|할\s*일|다음\s*단계/.test(t)) return 'actions';
  return null;
}
function extractMarkdownBullets(md) {
  const out = [];
  for (const rawLine of String(md || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^(?:[-*•]|\d+[.)])\s+(?:\[( |x|X)\]\s*)?(.+)$/);
    if (m) out.push(m[2].trim());
  }
  return out.filter(Boolean);
}
function extractMarkdownCheckboxes(md) {
  const out = [];
  for (const rawLine of String(md || '').split(/\r?\n/)) {
    const m = rawLine.trim().match(/^[-*•]\s+\[( |x|X)\]\s+(.+)$/);
    if (m) out.push(m[2].trim());
  }
  return out;
}
function parsePmResponse(text) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/);
  const buckets = { rec: [], table: [], survived: [], deliverable: [], unknowns: [], summary: [], issues: [], actions: [] };
  let cur = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const hm = line.match(/^#{1,4}\s*(.+)$/);
    if (hm) { const k = classifyPmHeading(hm[1]); if (k) cur = k; continue; }  // 모르는 소제목은 현재 섹션에 붙음
    if (cur) buckets[cur].push(rawLine);
  }
  const joined = k => buckets[k].join('\n').trim();
  const hasV2 = ['rec', 'table', 'survived', 'deliverable', 'unknowns'].some(k => joined(k));
  if (hasV2) {
    const sections = {
      rec: joined('rec'),
      table: joined('table'),
      survived: joined('survived'),
      deliverable: joined('deliverable'),
      unknowns: joined('unknowns'),
    };
    const tableData = extractPipeTable(sections.table);
    let summary = extractMarkdownBullets(sections.rec).slice(0, 8);
    if (!summary.length && sections.rec) {
      summary = sections.rec.split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 3);
    }
    const issues = extractMarkdownBullets(sections.unknowns).slice(0, 8);
    let actions = extractMarkdownCheckboxes(sections.deliverable).slice(0, 10);
    if (!actions.length) actions = extractMarkdownBullets(sections.deliverable).slice(0, 8);
    return { v: 2, parseOk: true, sections, tableData, summary, issues, actions };
  }
  // 구버전 3섹션 형식 (하위 호환)
  const sec = { summary: [], issues: [], actions: [] };
  cur = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const hm = line.match(/^#{1,4}\s*(.+)$/);
    if (hm) {
      const k = classifyPmHeading(hm[1]);
      if (k === 'summary' || k === 'issues' || k === 'actions') cur = k;
      else if (k) cur = null;  // 새 5섹션 제목이 나오면 구형 버킷 종료
      continue;
    }
    const bm = line.match(/^[-*•]\s*(?:\[( |x|X)\]\s*)?(.+)$/);
    if (!bm || !cur) continue;
    sec[cur].push(bm[2].trim());
  }
  const any = sec.summary.length || sec.issues.length || sec.actions.length;
  if (!any) return { summary: [raw.trim()], issues: [], actions: [], parseOk: false };
  return { summary: sec.summary, issues: sec.issues, actions: sec.actions, parseOk: true };
}
function maxOutTokensFor(kind) {
  const D = depthMode(state.run && state.run.depth);
  return kind === 'pm' ? D.pmOutTok : D.teamOutTok;
}
async function realSpeak(member, kind, { replyLabel = null } = {}) {
  const modelId = resolveModel(member);
  const round = DEBATE3_KINDS.has(kind) ? kind : null;
  const lensId = messageLensId(member, kind);
  const est = estimateTokensForMessage(kind, state.run.mode);
  const id = addTyping(member, 'API 호출 중...', { replyLabel, demo: false, round, lensId });
  try {
    const r = await askModel({
      member, modelId,
      system: buildSystemPrompt(member, kind),
      user: buildMemberPrompt(member, kind),
      maxTokens: maxOutTokensFor(kind),
      webSearch: webSearchActive() && memberProvider(member) === 'google',
      images: attachmentImagesFor(runAttachments()),
    });
    finishMessage(id, {
      demo: false, text: r.text, durationMs: r.durationMs, inTok: r.inTok, outTok: r.outTok,
      inTokFull: est.inTokFull, compact: !!(state.summaryCompress && est.inTokFull > est.inTok),
      costUsd: r.costUsd, modelLabel: r.modelLabel || MODELS[modelId].name,
      fallback: !!r.fallback, fallbackFrom: r.fallback ? MODELS[modelId].name : null,
      replyLabel, round, lensId,
      webSearchUsed: !!r.webSearchUsed, webSearchFallback: !!r.webSearchFallback,
      sources: sanitizeSources(r.sources || []), webSearchQueries: normalizeQueries(r.webSearchQueries || []),
      imageFallback: !!r.imageFallback, imagesSent: !!r.imagesSent,
      attCount: attachmentCountFor(runAttachments()),
      memRefCount: runMemoryCount(), memRefTitles: runMemoryTitles(),
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    finishError(id, (err && err.message) ? err.message : '호출에 실패했어요.');
  }
}
async function realSummary(pm) {
  const modelId = resolveModel(pm);
  const d3 = state.run.mode === 'debate3';
  const rc = clampRebutt(state.run.rebutCount || 1);
  const replyLabel = d3 ? `↩ ${rc}회 반박·보완 전체를 최종 정리` : '↩ 팀원 발언 전체를 정리';
  const est = estimateTokensForMessage('pm', state.run.mode);
  const id = addTyping(pm, 'API 호출 중... (팀 발언 정리)', { replyLabel, demo: false });
  try {
    const r = await askModel({ member: pm, modelId, system: buildSystemPrompt(pm, 'pm'), user: buildPmPrompt(), maxTokens: maxOutTokensFor('pm'), webSearch: webSearchActive() && memberProvider(pm) === 'google', images: attachmentImagesFor(runAttachments()) });
    finishMessage(id, {
      demo: false, text: r.text, durationMs: r.durationMs, inTok: r.inTok, outTok: r.outTok,
      inTokFull: est.inTokFull, compact: !!(state.summaryCompress && est.inTokFull > est.inTok),
      costUsd: r.costUsd, modelLabel: r.modelLabel || MODELS[modelId].name,
      fallback: !!r.fallback, fallbackFrom: r.fallback ? MODELS[modelId].name : null,
      replyLabel,
      webSearchUsed: !!r.webSearchUsed, webSearchFallback: !!r.webSearchFallback,
      sources: sanitizeSources(r.sources || []), webSearchQueries: normalizeQueries(r.webSearchQueries || []),
      imageFallback: !!r.imageFallback, imagesSent: !!r.imagesSent,
      attCount: attachmentCountFor(runAttachments()),
      memRefCount: runMemoryCount(), memRefTitles: runMemoryTitles(),
    });
    const parsed = parsePmResponse(r.text);
    state.conclusion = {
      demo: false, topic: state.run.topic, mode: state.run.mode, memberId: pm.id,
      modelLabel: r.modelLabel || MODELS[modelId].name,
      fallback: !!r.fallback, fallbackFrom: r.fallback ? MODELS[modelId].name : null,
      v: parsed.v || 1, sections: parsed.sections || null, tableData: parsed.tableData || null,
      summary: parsed.summary, issues: parsed.issues, actions: parsed.actions,
      raw: r.text, parseOk: parsed.parseOk,
      rebutCount: d3 ? rc : null, lensMix: !!state.run.lensMix,
      depth: state.run.depth || state.depth,
      webSearch: webSearchActive(),
      imageFallback: !!r.imageFallback,
      referencedMeetings: memoryRefsForRecord(runMemoryRefs()),
      sources: collectSources(state.messages, null),
    };
    renderConclusion();
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    finishError(id, (err && err.message) ? err.message : '호출에 실패했어요.');
    pushNotice('PM 정리에 실패해 최종 결론 카드를 만들지 못했어요. 대화 내용은 마크다운으로 복사·저장할 수 있어요.', 'error');
  }
}
async function runReal(topic, enabled) {
  const pm = enabled.find(m => m.id === 'pm');
  const others = orderedTeam(enabled);
  const mode = state.run.mode;
  if (mode === 'relay') {
    pushDivider('1라운드 · 순차 릴레이 토론');
    let prev = null;
    for (const m of others) {
      const replyLabel = prev ? `↩ ${prev.name}(${memberRole(prev)}) 발언을 이어받아` : null;
      await realSpeak(m, 'relay', { replyLabel });
      prev = m;
    }
    if (pm) await realSummary(pm);
  } else if (mode === 'brainstorm') {
    pushDivider('동시 브레인스토밍 · 각자 독립적으로 아이디어 제시');
    await Promise.all(others.map(m => realSpeak(m, 'brainstorm')));
    if (pm) await realSummary(pm);
  } else if (mode === 'debate3') {
    for (const r of debate3Rounds(clampRebutt(state.run.rebutCount || 1))) {
      pushDivider(r.divider);
      for (const m of others) {
        await realSpeak(m, r.key, { replyLabel: roundReplyLabel(pm, r, others, m) });
      }
    }
    if (pm) await realSummary(pm);
  } else {
    pushDivider('1라운드 · 각자 의견 제시');
    for (const m of others) await realSpeak(m, 'r1');
    pushDivider('2라운드 · 반박·보완');
    for (const m of others) await realSpeak(m, 'r2', { replyLabel: '↩ 1라운드 팀원 의견을 반박·보완' });
    if (pm) await realSummary(pm);
  }
}
function validateReal() {
  const enabled = state.members.filter(m => m.enabled);
  if (!enabled.length) { toast('팀원을 최소 1명 ON 해 주세요.'); return null; }
  const missing = [];
  for (const m of enabled) {
    const mid = resolveModel(m);
    if (!mid) { missing.push(`${m.name}: 저장된 API 키 없음`); continue; }
    const p = MODELS[mid].provider;
    if (!(state.keys[p] && state.keys[p].trim())) missing.push(`${m.name}: ${PROVIDER_LABEL[p]} API 키 없음`);
  }
  return { enabled, missing };
}
async function startReal() {
  if (state.running) return;
  const topic = readTopic();
  if (!topic) return;
  const v = validateReal();
  if (!v) return;
  if (v.missing.length) {
    openApiModal();
    el.apiValidationMsg.hidden = false;
    el.apiValidationMsg.innerHTML = '실제 회의를 시작하려면 아래 팀원의 API 키가 필요해요.<br>· ' +
      v.missing.map(x => escapeHtml(x)).join('<br>· ') +
      '<br><br>키를 저장하거나, 해당 팀원 카드를 OFF 한 뒤 다시 시도해 주세요.<br>(API 키 없이도 <b>데모 모의 회의</b>는 언제든 체험할 수 있어요.)';
    return;
  }
  if (attachmentsBlockRunStart()) return;
  beginRun('real', topic);
  let aborted = false;
  try {
    await runReal(topic, v.enabled);
  } catch (err) {
    if (err && err.name === 'AbortError') aborted = true;
    else pushNotice('오류: ' + (err && err.message ? err.message : String(err)), 'error');
  } finally {
    endRun(aborted);
    if (!aborted) toast('실제 API 회의가 끝났어요 — 최종 결론 카드와 사용량을 확인하세요.', 3200);
  }
}

/* ---------------- 마크다운 내보내기 / 초기화 ---------------- */
/* 회의록 마크다운 — 현재 화면(state) 또는 보관함 레코드(rec) 어느 쪽으로도 만들 수 있게 공통화 */
function buildMarkdownFromData(d) {
  const run = d.run || null;
  const topic = d.topic || '';
  const mode = MODES[d.mode] ? d.mode : ((run && MODES[run.mode]) ? run.mode : 'relay');
  const kind = d.kind || 'demo';
  const rc = clampRebutt(d.rebutCount || (run && run.rebutCount) || 1);
  const rmap = debate3RoundMap(rc);
  const messages = d.messages || [];
  const conclusion = d.conclusion || null;
  const checked = d.checkedActions || new Set();
  const participants = d.participants || [];
  const attachments = Array.isArray(d.attachments) ? d.attachments : ((run && Array.isArray(run.attachments)) ? run.attachments : []);
  const memRefs = Array.isArray(d.referencedMeetings) ? d.referencedMeetings : ((conclusion && Array.isArray(conclusion.referencedMeetings)) ? conclusion.referencedMeetings : []);
  const L = [];
  L.push('# 🤖 AI 팀 회의실 — 회의록');
  L.push('');
  L.push(`- **주제**: ${topic}`);
  L.push(`- **진행 방식**: ${MODES[mode].name}${mode === 'debate3' ? ` (반박 ${rc}회)` : ''} — ${MODES[mode].desc}`);
  L.push(`- **일시**: ${formatDateTime(run && run.startedAt ? run.startedAt : new Date())}`);
  L.push(`- **응답 구분**: ${kind === 'demo' ? '데모/모의 응답 (실제 AI 호출·과금 없음)' : '실제 API 호출 (API 사용료 발생)'}`);
  L.push(`- **라운드 요약 압축**: ${run && run.compact === false ? 'OFF — 이전 발언 전문 전달 (기본)' : 'ON — 이전 발언을 핵심 주장·수치·근거만 남겨 700~900자로 압축해 전달'}`);
  L.push(`- **관점 엇갈리게 배치**: ${run && run.lensMix === false ? 'OFF' : 'ON'}`);
  if (run && typeof run.webSearch === 'boolean') {
    L.push(`- **🌐 실시간 웹검색**: ${run.webSearch ? 'ON — Gemini Google Search grounding으로 확인한 실제 출처를 발언·결론에 첨부' : 'OFF — 웹검색 없이 모델 지식만 사용'}`);
  }
  const depthId = (run && DEPTH_MODES[run.depth]) ? run.depth : (d.depth && DEPTH_MODES[d.depth] ? d.depth : null);
  if (depthId) {
    const D = DEPTH_MODES[depthId];
    L.push(`- **답변 깊이**: ${D.icon} ${D.name} 모드 — 팀원 ${D.teamChars} / PM ${D.pmChars}`);
  }
  L.push(`- **참석 팀원**: ${participants.length ? participants.map(p => `${p.name}(${p.role || '팀원'}${p.lens ? ' · ' + p.lens : ''})`).join(', ') : '-'}`);
  if (d.continuation && d.continuation.title) L.push(`- **이전 회의 이어받기**: 「${d.continuation.title}」의 핵심 결론·쟁점을 맥락으로 첨부`);
  if (attachments.length) L.push(`- **📎 첨부 자료**: ${attachments.length}개 — ${attachments.map(a => `${a.name}(${attExtLabel(a)}${a.kind === 'image' ? '' : ' · ' + fmtNum(a.chars || 0) + '자'})`).join(', ')}`);
  if (memRefs.length) L.push(`- **🧠 참조한 이전 결정**: ${memRefs.length}건 — ${memRefs.map(r => `${r.title || '(제목 없음)'}${r.createdAt ? ' (' + formatDateTime(r.createdAt).slice(0, 10) + ')' : ''}`).join(', ')}`);
  L.push('');
  const ctx = normalizeContext(d.context || (run && run.context) || null);
  if (hasContext(ctx)) {
    L.push('## 배경·제약·참고 자료');
    L.push('');
    CONTEXT_FIELDS.forEach(f => {
      const v = String(ctx[f.key] || '').trim();
      if (!v) return;
      if (f.key === 'refs') { L.push(`- **${f.label}**:`); L.push(''); L.push(v); L.push(''); }
      else L.push(`- **${f.label}**: ${v.replace(/\n+/g, ' / ')}`);
    });
    L.push('');
  }
  if (attachments.length) {
    L.push('## 📎 [첨부 자료]');
    L.push('');
    attachments.forEach((a, i) => {
      if (!a) return;
      const meta = [];
      if (a.kind === 'image') {
        if (a.width && a.height) meta.push(`${a.width}×${a.height}px${a.origWidth && (a.origWidth !== a.width || a.origHeight !== a.height) ? ` (원본 ${a.origWidth}×${a.origHeight}px)` : ''}`);
        if (a.size) meta.push(`원본 ${fmtBytes(a.size)}`);
        meta.push('이미지 — 모델에 직접 첨부');
      } else {
        if (a.pages) meta.push(`${a.pages}쪽`);
        if (a.rag && Number(a.rag.total) > 0) meta.push(`${fmtNum(a.chars || 0)}자 (🔎 핵심 ${a.rag.selectedCount || 0}/${a.rag.total}구절 선별 · 원문 ${fmtNum(a.fullChars || 0)}자)`);
        else meta.push(`${fmtNum(a.chars || 0)}자${a.truncated ? ` (앞부분만 · 원문 ${fmtNum(a.fullChars || 0)}자)` : ''}`);
        if (a.scanned) meta.push('텍스트 없는 스캔 PDF 의심');
        if (a.size) meta.push(`원본 ${fmtBytes(a.size)}`);
      }
      L.push(`- **${i + 1}. ${a.name}** — ${meta.join(' · ')}`);
      if (a.warning) L.push(`  - ${a.warning}`);
    });
    L.push('');
  }
  if (memRefs.length) {
    L.push('## 🧠 [참조한 이전 결정]');
    L.push('');
    memRefs.forEach((r, i) => {
      const dt = r.createdAt ? formatDateTime(r.createdAt).slice(0, 10) : '';
      const sn = String(r.snippet || '').replace(/\s+/g, ' ').trim();
      L.push(`- **${i + 1}. ${String(r.title || '(제목 없음)').replace(/\]/g, ')')}**${dt ? ` (${dt})` : ''}${sn ? ` — ${sn}` : ''}`);
    });
    L.push('');
  }
  L.push('## 대화 기록');
  L.push('');
  let n = 0;
  for (const msg of messages) {
    if (msg.type === 'divider') { L.push(`### — ${msg.label} —`); L.push(''); continue; }
    if (msg.type === 'notice') { L.push(`> ${String(msg.text || '').replace(/\n/g, '\n> ')}`); L.push(''); continue; }
    if (msg.type !== 'msg' || msg.typing) continue;
    n++;
    const rInfo = msg.round && rmap[msg.round];
    const lensInfo = msg.lensId && LENSES[msg.lensId];
    L.push(`#### ${n}. ${msg.name} · ${msg.role || ''}${rInfo ? ' · [' + rInfo.tag + ']' : ''}${lensInfo ? ' · [' + lensInfo.icon + ' ' + lensInfo.name + ']' : ''} · ${msg.modelLabel || ''}${msg.demo ? ' · 데모/모의 응답' : ' · 실제 API'}${msg.compact ? ' · 🗜 요약 압축' : ''}`);
    if (msg.error) { L.push(`> ⚠️ 오류: ${msg.text}`); L.push(''); continue; }
    if (msg.replyLabel) L.push(`> ${msg.replyLabel}`);
    L.push('');
    L.push(msg.text || '');
    L.push('');
    const mSrc = sanitizeSources(msg.sources || []);
    if (mSrc.length) {
      L.push(`**🔗 출처 ${mSrc.length}개${msg.demo ? ' (데모 예시)' : ''}**:`);
      mSrc.forEach(s => L.push(`- [${String(s.title || '').replace(/\]/g, ')')}](${s.url})`));
      if (Array.isArray(msg.webSearchQueries) && msg.webSearchQueries.length) L.push(`- 🔎 검색어: ${msg.webSearchQueries.join(' · ')}`);
      L.push('');
    }
  }
  if (conclusion) {
    L.push('## 최종 결론');
    L.push('');
    if (conclusion.v === 2 && conclusion.sections) {
      const titles = {
        rec: '### 🏆 최종 추천안 (1개 결정)',
        table: '### 📊 핵심 비교·수치 표',
        survived: '### ⚔️ 반박에서 살아남은 근거 vs 기각된 주장',
        deliverable: '### 🛠️ 바로 쓰는 실행 산출물',
        unknowns: '### ❓ 추가 확인 필요 (추정·미검증)',
      };
      Object.keys(titles).forEach(k => {
        const t = String(conclusion.sections[k] || '').trim();
        if (!t) return;
        L.push(titles[k]);
        L.push(t);
        L.push('');
      });
      if (conclusion.parseOk === false) { L.push(String(conclusion.raw || '').trim()); L.push(''); }
    } else {
      L.push(`### ✅ ${conclusion.mode === 'debate3' ? (conclusion.rebutCount || 1) + '회 반박을 통과한 최종 합의안' : '최종 합의 요약'}`);
      (conclusion.summary || []).forEach(x => L.push(`- ${x}`));
      L.push('');
      L.push('### ⚠️ 남은 쟁점');
      ((conclusion.issues && conclusion.issues.length ? conclusion.issues : ['없음'])).forEach(x => L.push(`- ${x}`));
      L.push('');
      L.push(`### 🚀 ${conclusion.mode === 'debate3' ? '실행 체크리스트' : '바로 실행할 액션 아이템'}`);
      ((conclusion.actions && conclusion.actions.length ? conclusion.actions : ['없음'])).forEach((x, i) => L.push(`- [${checked.has(i) ? 'x' : ' '}] ${x}`));
      L.push('');
    }
    const cSrc = sanitizeSources((Array.isArray(conclusion.sources) ? conclusion.sources : []).concat(collectSources(messages, null)));
    if (cSrc.length) {
      L.push('### 🔗 참고 출처');
      cSrc.forEach(s => L.push(`- [${String(s.title || '').replace(/\]/g, ')')}](${s.url})`));
      L.push('');
    }
  }
  L.push('---');
  L.push('_AI 팀 회의실 시안 · API 키는 브라우저(localStorage)에만 저장 · 서버 없음_');
  return L.join('\n');
}
function buildMarkdown() {
  const run = state.run;
  const topic = run ? run.topic : (el.topicInput.value || '').trim();
  const mode = run ? run.mode : state.mode;
  const kind = run ? run.kind : 'demo';
  const rc = clampRebutt(run && run.rebutCount ? run.rebutCount : state.rebutCount);
  return buildMarkdownFromData({
    run, topic, mode, kind, rebutCount: rc,
    depth: (run && run.depth) ? run.depth : state.depth,
    webSearch: run ? run.webSearch : undefined,
    context: (run && run.context) ? run.context : state.context,
    attachments: (run && Array.isArray(run.attachments)) ? run.attachments : (state.attachments || []),
    messages: state.messages,
    conclusion: state.conclusion,
    checkedActions: state.checkedActions,
    participants: (run && run.participants && run.participants.length) ? run.participants : snapshotParticipants(),
    continuation: (run && run.continuation) ? run.continuation : state.continuation,
    referencedMeetings: (state.conclusion && Array.isArray(state.conclusion.referencedMeetings) && state.conclusion.referencedMeetings.length)
      ? state.conclusion.referencedMeetings
      : memoryRefsForRecord(runMemoryRefs()),
  });
}
function markdownForRecord(rec) {
  if (!rec) return '';
  const rc = rec.mode === 'debate3' ? clampRebutt(rec.rebRounds || 1) : null;
  return buildMarkdownFromData({
    run: { topic: rec.topic, mode: rec.mode, kind: rec.isDemo ? 'demo' : 'real', startedAt: rec.createdAt, compact: rec.compact !== false, lensMix: rec.lensMix !== false, webSearch: typeof rec.webSearch === 'boolean' ? rec.webSearch : null, rebutCount: rc, depth: rec.depth || null, context: rec.context || null },
    topic: rec.topic || rec.title || '',
    mode: rec.mode, kind: rec.isDemo ? 'demo' : 'real', rebutCount: rc,
    depth: rec.depth || null,
    context: rec.context || null,
    attachments: rec.attachments || [],
    messages: rec.messages || [],
    conclusion: rec.conclusion || null,
    checkedActions: new Set(rec.checkedActions || []),
    participants: rec.participants || [],
    continuation: rec.continuedFrom || null,
    referencedMeetings: Array.isArray(rec.referencedMeetings) ? rec.referencedMeetings : [],
  });
}
async function copyMarkdown() {
  const md = buildMarkdown();
  try {
    await navigator.clipboard.writeText(md);
    toast('마크다운 회의록을 복사했어요 📋');
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = md; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? '마크다운 회의록을 복사했어요 📋' : '복사에 실패했어요. .md 저장을 이용해 주세요.');
    } catch (e2) { toast('복사에 실패했어요. .md 저장을 이용해 주세요.'); }
  }
}
function downloadMarkdown() {
  const md = buildMarkdown();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const d = new Date(); const p = x => String(x).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const a = document.createElement('a');
  a.href = url; a.download = `ai-team-room-${stamp}.md`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('회의록 .md 파일을 저장했어요 ⬇');
}

/* ---------------- 📤 v0.10 — 보고서 공유·내보내기 (PDF/인쇄 · 노션 · 슬랙) ----------------
   절대 원칙: 이 블록의 함수들은 회의 주제·결론·출처·첨부 메타·참조 결정만 다룬다.
   API 키·프록시 URL·OAuth 자격·액세스 토큰은 읽지도 넣지도 않는다. */
const SHARE_LIMITS = { slackMax: 3500, noteReserve: 170, shareUrlMax: 16000, shareDeliverableMax: 1500, shareSectionMax: 900, shareRawMax: 5000 };

/* 현재 화면(라이브 회의 또는 보관함에서 연 기록)의 공유용 데이터 스냅샷 */
function shareDataFromState() {
  const c = state.conclusion;
  if (!c) return null;
  const run = state.run || {};
  const topicRaw = (run.topic != null && run.topic !== '') ? run.topic : (el.topicInput ? el.topicInput.value : '');
  const topic = String(topicRaw || '').replace(/\s+/g, ' ').trim() || '(제목 없음)';
  const mode = MODES[run.mode] ? run.mode : (MODES[state.mode] ? state.mode : 'relay');
  const isDemo = (run.kind ? run.kind === 'demo' : true) && c.demo !== false;
  const rc = mode === 'debate3' ? clampRebutt(c.rebutCount || run.rebutCount || 1) : null;
  const depthId = (run.depth && DEPTH_MODES[run.depth]) ? run.depth : (c.depth && DEPTH_MODES[c.depth] ? c.depth : null);
  const D = depthId ? DEPTH_MODES[depthId] : null;
  const rawPart = (run.participants && run.participants.length) ? run.participants : (typeof snapshotParticipants === 'function' ? snapshotParticipants() : []);
  const participants = (Array.isArray(rawPart) ? rawPart : []).filter(p => p && p.name).map(p => ({ name: p.name || '', role: p.role || (p.id === 'pm' ? 'PM' : '팀원'), lens: p.lens || null }));
  const rawAtt = Array.isArray(run.attachments) ? run.attachments : (Array.isArray(state.attachments) ? state.attachments : []);
  const attachments = rawAtt.filter(Boolean).map(a => ({
    name: a.name || '첨부', kind: a.kind || 'doc', chars: a.chars || 0, fullChars: a.fullChars || 0,
    pages: a.pages || 0, truncated: !!a.truncated, scanned: !!a.scanned, width: a.width || 0, height: a.height || 0,
    size: a.size || 0, rag: a.rag || null,
  }));
  const rawRefs = (Array.isArray(c.referencedMeetings) && c.referencedMeetings.length) ? c.referencedMeetings : (Array.isArray(run.memoryRefs) ? run.memoryRefs : []);
  const memRefs = rawRefs.filter(Boolean).map(r => ({ id: r.id || '', title: r.title || '(제목 없음)', createdAt: r.createdAt || '', snippet: r.snippet || '' }));
  const sources = sanitizeSources((Array.isArray(c.sources) ? c.sources : []).concat(collectSources(state.messages, null)));
  const context = normalizeContext(run.context || state.context || null);
  return {
    topic, mode, modeName: MODES[mode].name, isDemo, rebutCount: rc, lensMix: !!c.lensMix,
    dateText: formatDateTime(run.startedAt || new Date()),
    depth: D ? { icon: D.icon, name: D.name } : null,
    participants, attachments, memRefs, sources, context,
    conclusion: c, checkedActions: state.checkedActions || new Set(),
    activeRecordId: state.activeRecordId || null,
  };
}
function shareParticipantsText(d) {
  const list = (d && Array.isArray(d.participants)) ? d.participants.filter(p => p && p.name) : [];
  if (!list.length) return '-';
  return list.map(p => `${p.name}${p.role ? '(' + p.role + ')' : ''}`).join(' · ');
}
/* 첨부 메타 문구 (파일명·쪽·글자 수 등 — 본문 내용은 넣지 않음) */
function attShareMeta(a) {
  if (!a) return '파일';
  const meta = [];
  if (a.kind === 'image') {
    if (a.width && a.height) meta.push(`${a.width}×${a.height}px`);
    meta.push('이미지');
  } else {
    if (a.pages) meta.push(`${a.pages}쪽`);
    meta.push(`${fmtNum(a.chars || 0)}자${a.truncated ? ` (원문 ${fmtNum(a.fullChars || 0)}자)` : ''}`);
    if (a.scanned) meta.push('스캔 PDF 의심');
  }
  return meta.join(' · ') || '파일';
}
/* 다음 액션 체크리스트 — 결론의 actions(구버전 3섹션·v2 5섹션 공통) + 체크 표시 */
function nextActionsFor(d) {
  const c = d && d.conclusion;
  if (!c) return [];
  const raw = Array.isArray(c.actions) ? c.actions : [];
  const checked = d.checkedActions || new Set();
  const seen = new Set();
  const out = [];
  raw.forEach((x, i) => {
    const t = String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push({ text: t, done: !!(checked && typeof checked.has === 'function' && checked.has(i)) });
  });
  return out.slice(0, 12);
}
/* 표 데이터 → GFM 마크다운 표 (셀의 파이프·줄바꿈 정리) */
function mdTableFromData(td) {
  if (!td || !Array.isArray(td.headers) || !Array.isArray(td.rows) || !td.rows.length) return '';
  const cell = s => String(s == null ? '' : s).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim() || ' ';
  const width = td.headers.length;
  const pad = r => { const c = (Array.isArray(r) ? r : []).slice(0, width).map(cell); while (c.length < width) c.push(' '); return c; };
  const lines = [];
  lines.push('| ' + pad(td.headers).join(' | ') + ' |');
  lines.push('| ' + td.headers.map(() => '---').join(' | ') + ' |');
  td.rows.forEach(r => lines.push('| ' + pad(r).join(' | ') + ' |'));
  return lines.join('\n');
}
/* Notion 마크다운 정리 — '*' 불릿을 '-'로, 줄끝 공백·과도한 빈 줄 정리 */
function mdToNotion(text) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  return src.split('\n').map(line => line.replace(/\s+$/, '').replace(/^(\s*)\*\s+/, '$1- ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/* 📝 노션용 복사 — Notion에 붙여넣기(paste)할 마크다운 (제목·인용·표·체크리스트·출처·메타) */
function buildNotionMarkdown(d) {
  if (!d || !d.conclusion) return '';
  const c = d.conclusion;
  const v2 = isV2Conclusion(c);
  const d3 = c.mode === 'debate3' || d.mode === 'debate3';
  const tcell = s => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const L = [];
  L.push(`# 🧾 ${d.topic}`);
  L.push('');
  L.push(`> 📅 ${d.dateText} · 🧭 ${d.modeName}${d.rebutCount ? ` (반박 ${d.rebutCount}회)` : ''} · 🏷️ ${d.isDemo ? '데모/모의 응답' : '실제 API 응답'}`);
  L.push(`> 👥 ${shareParticipantsText(d)}${d.depth ? ` · ${d.depth.icon} ${d.depth.name} 모드` : ''}`);
  L.push('');
  L.push('| 항목 | 내용 |');
  L.push('|---|---|');
  L.push(`| 주제 | ${tcell(d.topic)} |`);
  L.push(`| 일시 | ${tcell(d.dateText)} |`);
  L.push(`| 진행 방식 | ${tcell(d.modeName)}${d.rebutCount ? ` · 반박 ${d.rebutCount}회` : ''} |`);
  L.push(`| 응답 구분 | ${d.isDemo ? '데모/모의 응답 (실제 AI 호출·과금 없음)' : '실제 API 응답'} |`);
  L.push(`| 참석 팀원 | ${tcell(shareParticipantsText(d))} |`);
  if (d.memRefs.length) L.push(`| 참조한 이전 결정 | ${d.memRefs.length}건 — ${tcell(d.memRefs.map(r => r.title).join(', '))} |`);
  if (d.attachments.length) L.push(`| 첨부 자료 | ${d.attachments.length}개 — ${tcell(d.attachments.map(a => a.name).join(', '))} |`);
  if (d.sources.length) L.push(`| 참고 출처 | ${d.sources.length}개 |`);
  L.push('');
  const ctx = d.context;
  if (ctx && hasContext(ctx)) {
    L.push('## 🧷 배경·제약·참고 자료');
    L.push('');
    CONTEXT_FIELDS.forEach(f => {
      const v = String(ctx[f.key] || '').trim();
      if (!v) return;
      if (f.key === 'refs') { L.push(`**${f.label}**`); L.push(''); L.push(mdToNotion(v)); L.push(''); }
      else L.push(`- **${f.label}**: ${v.replace(/\n+/g, ' / ')}`);
    });
    L.push('');
  }
  if (v2) {
    const S = c.sections || {};
    const sec = (title, body) => { const t = mdToNotion(body); if (!t) return; L.push(`## ${title}`); L.push(''); L.push(t); L.push(''); };
    sec('🏆 최종 추천안 (1개 결정)', S.rec);
    const tableBody = (c.tableData && Array.isArray(c.tableData.rows) && c.tableData.rows.length) ? mdTableFromData(c.tableData) : S.table;
    sec('📊 핵심 비교·수치 표', tableBody);
    sec('⚔️ 반박에서 살아남은 근거 vs 기각된 주장', S.survived);
    sec('❓ 추가 확인 필요 (추정·미검증)', S.unknowns);
    sec('🛠️ 바로 쓰는 실행 산출물', S.deliverable);
    if (c.parseOk === false && c.raw) sec('📄 PM 원문 응답', c.raw);
  } else {
    L.push(`## ✅ ${d3 ? `${d.rebutCount || 1}회 반박을 통과한 최종 합의안` : '최종 합의 요약'}`);
    L.push('');
    (Array.isArray(c.summary) ? c.summary : []).forEach(x => L.push(`- ${String(x).replace(/\n+/g, ' ')}`));
    L.push('');
    L.push(d3 ? '## ⚠️ 끝까지 남은 쟁점' : '## ⚠️ 남은 쟁점');
    L.push('');
    (Array.isArray(c.issues) ? c.issues : []).forEach(x => L.push(`- ${String(x).replace(/\n+/g, ' ')}`));
    L.push('');
  }
  const acts = nextActionsFor(d);
  if (acts.length) {
    L.push('## ✅ 다음 액션 체크리스트');
    L.push('');
    acts.forEach(a => L.push(`- [${a.done ? 'x' : ' '}] ${a.text}`));
    L.push('');
  }
  if (d.sources.length) {
    L.push('## 🔗 참고 출처');
    L.push('');
    d.sources.forEach((s, i) => L.push(`${i + 1}. [${String(s.title || '').replace(/\]/g, ')')}](${s.url})`));
    L.push('');
  }
  if (d.attachments.length) {
    L.push('## 📎 첨부 자료');
    L.push('');
    d.attachments.forEach((a, i) => L.push(`- **${i + 1}. ${a.name}** — ${attShareMeta(a)}`));
    L.push('');
  }
  if (d.memRefs.length) {
    L.push('## 🧠 참조한 이전 결정');
    L.push('');
    d.memRefs.forEach((r, i) => L.push(`- **${i + 1}. ${String(r.title || '(제목 없음)').replace(/\]/g, ')')}**${r.createdAt ? ` (${formatDateTime(r.createdAt).slice(0, 10)})` : ''}${r.snippet ? ` — ${String(r.snippet).replace(/\s+/g, ' ').trim()}` : ''}`));
    L.push('');
  }
  L.push('---');
  L.push(`_AI 팀 회의실에서 내보낸 Notion용 마크다운 · ${d.dateText} · API 키·토큰은 포함되지 않아요_`);
  return L.join('\n');
}
/* 💬 슬랙 mrkdwn 변환 — & < > 이스케이프 + *굵게* · _기울임_ · • 불릿 · ☐ 체크 · > 인용 · <url|제목> 링크 */
function escSlack(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function mdInlineToSlack(raw) {
  const s = String(raw == null ? '' : raw);
  const parts = s.split(/(`[^`\n]+`)/g);
  return parts.map(part => {
    if (/^`[^`\n]+`$/.test(part)) return part;
    let t = escSlack(part);
    t = t.replace(/\[([^\]\n]+)\]\((https?:[^\s)]+)\)/g, (m, title, url) => `<${url.replace(/\|/g, '%7C')}|${title.replace(/\|/g, '/')}>`);
    t = t.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1_$2_');
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
    return t;
  }).join('');
}
function mdBlockToSlack(raw) {
  const lines = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { if (out.length && out[out.length - 1] !== '') out.push(''); i++; continue; }
    if (t.includes('|') && !/^\s*[-*•]\s/.test(t) && i + 1 < lines.length && isTableSepLine(lines[i + 1])) {
      const tbl = [t];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) { tbl.push(lines[j].trim()); j++; }
      out.push('```');
      tbl.forEach(r => out.push(r));
      out.push('```');
      i = j; continue;
    }
    let m;
    if ((m = t.match(/^(#{1,4})\s+(.*)$/))) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push('*' + mdInlineToSlack(String(m[2]).replace(/\*\*/g, '')) + '*');
      i++; continue;
    }
    if ((m = line.replace(/\s+$/, '').match(/^(\s*)[-*•]\s+\[( |x|X)\]\s+(.*)$/))) {
      const cd = Math.min(3, Math.floor((m[1] || '').replace(/\t/g, '  ').length / 2));
      out.push('   '.repeat(cd) + (m[2].toLowerCase() === 'x' ? '☑ ' : '☐ ') + mdInlineToSlack(m[3]));
      i++; continue;
    }
    if ((m = line.replace(/\s+$/, '').match(/^(\s*)[-*•]\s+(.*)$/))) {
      const depth = Math.min(3, Math.floor((m[1] || '').replace(/\t/g, '  ').length / 2));
      out.push('   '.repeat(depth) + '• ' + mdInlineToSlack(m[2]));
      i++; continue;
    }
    if ((m = line.replace(/\s+$/, '').match(/^(\s*)(\d+)[.)]\s+(.*)$/))) {
      const nd = Math.min(3, Math.floor((m[1] || '').replace(/\t/g, '  ').length / 2));
      out.push('   '.repeat(nd) + m[2] + '. ' + mdInlineToSlack(m[3]));
      i++; continue;
    }
    if ((m = t.match(/^>\s?(.*)$/))) { out.push('> ' + mdInlineToSlack(m[1])); i++; continue; }
    out.push(mdInlineToSlack(t));
    i++;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function buildSlackText(d) {
  if (!d || !d.conclusion) return '';
  const c = d.conclusion;
  const v2 = isV2Conclusion(c);
  const d3 = c.mode === 'debate3' || d.mode === 'debate3';
  const head = [];
  head.push(`*🧾 ${mdInlineToSlack(d.topic)}*`);
  head.push(`_${escSlack(d.dateText)} · ${escSlack(d.modeName)}${d.rebutCount ? ` · 반박 ${d.rebutCount}회` : ''} · ${escSlack(shareParticipantsText(d))} · ${d.isDemo ? '데모/모의 응답' : '실제 API 응답'}_`);
  const secs = [];
  const add = (key, order, prio, title, body, rawIsSlack) => {
    const text = rawIsSlack ? String(body == null ? '' : body).trim() : mdBlockToSlack(body);
    if (!text) return;
    secs.push({ key, order, prio, title, text });
  };
  if (v2) {
    const S = c.sections || {};
    add('rec', 10, 1, '🏆 최종 추천안', S.rec);
    add('table', 20, 5, '📊 핵심 비교·수치 표', (c.tableData && Array.isArray(c.tableData.rows) && c.tableData.rows.length) ? mdTableFromData(c.tableData) : S.table);
    add('survived', 30, 3, '⚔️ 반박에서 살아남은 근거 vs 기각된 주장', S.survived);
    add('unknowns', 40, 4, '❓ 추가 확인 필요', S.unknowns);
    add('deliverable', 50, 6, '🛠️ 바로 쓰는 실행 산출물', S.deliverable);
    if (c.parseOk === false && c.raw) add('raw', 60, 9, '📄 PM 원문 응답', c.raw);
  } else {
    const bl = arr => (Array.isArray(arr) ? arr : []).map(x => '- ' + String(x).replace(/\n+/g, ' ')).join('\n');
    add('summary', 10, 1, d3 ? `✅ ${d.rebutCount || 1}회 반박을 통과한 최종 합의안` : '✅ 최종 합의 요약', bl(c.summary));
    add('issues', 30, 3, d3 ? '⚠️ 끝까지 남은 쟁점' : '⚠️ 남은 쟁점', bl(c.issues));
  }
  const acts = nextActionsFor(d);
  if (acts.length) add('actions', 55, 2, '✅ 다음 액션 체크리스트', acts.map(a => `• ${a.done ? '☑' : '☐'} ${escSlack(a.text)}`).join('\n'), true);
  if (d.sources.length) add('sources', 70, 7, '🔗 참고 출처', d.sources.map(s => `• <${s.url.replace(/\|/g, '%7C')}|${escSlack(String(s.title || '').replace(/\|/g, '/'))}>`).join('\n'), true);
  if (d.attachments.length) add('attachments', 80, 8, '📎 첨부 자료', d.attachments.map(a => `• ${escSlack(a.name)} (${escSlack(attShareMeta(a))})`).join('\n'), true);
  if (d.memRefs.length) add('memory', 90, 8.5, '🧠 참조한 이전 결정', d.memRefs.map(r => `• ${escSlack(r.title)}`).join('\n'), true);

  const MAX = SHARE_LIMITS.slackMax;
  const fixed = head.join('\n');
  let budget = MAX - fixed.length - 2 - SHARE_LIMITS.noteReserve;
  const chosen = new Set();
  const byPrio = secs.slice().sort((a, b) => a.prio - b.prio || a.order - b.order);
  for (const s of byPrio) {
    const titleLen = s.title.length + 3; // '*제목*\n'
    const blockLen = titleLen + s.text.length + 2;
    if (blockLen <= budget) { chosen.add(s.key); budget -= blockLen; }
    else if (s.prio === 1 && budget - titleLen > 120) {
      s.text = s.text.slice(0, budget - titleLen - 2).replace(/\s+\S*$/, '') + ' …';
      chosen.add(s.key); budget = 0;
    }
  }
  const out = [fixed];
  secs.slice().sort((a, b) => a.order - b.order).forEach(s => { if (chosen.has(s.key)) out.push(`*${s.title}*\n${s.text}`); });
  const omitted = secs.filter(s => !chosen.has(s.key));
  if (omitted.length) out.push(`_… ${omitted.map(s => s.title.replace(/^[^\s]+\s/, '')).join(' · ')} 생략 — 전체 내용은 PDF·노션용 복사로 확인하세요._`);
  return out.join('\n\n').trim();
}
/* 🖨️ 인쇄용 1장 보고서 HTML (A4 세로 · 화이트 톤 · @media print와 미리보기 모달 공용) */
function buildPrintReportHtml(d) {
  if (!d || !d.conclusion) return '';
  const c = d.conclusion;
  const v2 = isV2Conclusion(c);
  const d3 = c.mode === 'debate3' || d.mode === 'debate3';
  const esc = escapeHtml;
  const P = [];
  P.push('<header class="pr-head">');
  P.push('<div class="pr-brand">🤖 AI 팀 회의실 <span>· 결론 보고서</span></div>');
  P.push(`<h1 class="pr-title">${esc(d.topic)}</h1>`);
  P.push('<div class="pr-meta">');
  P.push(`<span>📅 ${esc(d.dateText)}</span>`);
  P.push(`<span>🧭 ${esc(d.modeName)}${d.rebutCount ? ` · 반박 ${d.rebutCount}회` : ''}</span>`);
  P.push(`<span>🏷️ ${d.isDemo ? '데모/모의 응답' : '실제 API 응답'}</span>`);
  P.push(`<span>👥 ${esc(shareParticipantsText(d))}</span>`);
  if (d.depth) P.push(`<span>${esc(d.depth.icon)} ${esc(d.depth.name)} 모드</span>`);
  if (d.memRefs.length) P.push(`<span>🧠 이전 결정 ${d.memRefs.length}건 참조</span>`);
  if (d.attachments.length) P.push(`<span>📎 첨부 ${d.attachments.length}개</span>`);
  if (d.sources.length) P.push(`<span>🔗 출처 ${d.sources.length}개</span>`);
  P.push('</div></header>');

  const block = (cls, title, sub, bodyHtml) => `<section class="pr-block ${cls}"><h2>${title}${sub ? ` <small>${sub}</small>` : ''}</h2>${bodyHtml}</section>`;
  if (v2) {
    const S = c.sections || {};
    const has = k => !!(S[k] && String(S[k]).trim());
    P.push(block('pr-rec', '🏆 최종 추천안', '(1개 결정)', has('rec') ? `<div class="md">${mdToHtml(S.rec)}</div>` : '<p class="pr-empty">내용 없음</p>'));
    const tableHtml = (c.tableData && Array.isArray(c.tableData.rows) && c.tableData.rows.length)
      ? tableHtmlFromData(c.tableData)
      : (has('table') ? `<div class="md">${mdToHtml(S.table)}</div>` : '<p class="pr-empty">표 없음</p>');
    P.push(block('pr-table', '📊 핵심 비교·수치 표', '', tableHtml));
    P.push('<div class="pr-two">');
    P.push(block('pr-survived', '⚔️ 반박에서 살아남은 근거 vs 기각된 주장', '', has('survived') ? `<div class="md">${mdToHtml(S.survived)}</div>` : '<p class="pr-empty">정리 없음</p>'));
    P.push(block('pr-unknowns', '❓ 추가 확인 필요', '(추정·미검증)', has('unknowns') ? `<div class="md">${mdToHtml(S.unknowns)}</div>` : '<p class="pr-empty">없음</p>'));
    P.push('</div>');
    P.push(block('pr-deliverable', '🛠️ 바로 쓰는 실행 산출물', '', has('deliverable') ? `<div class="md">${mdToHtml(S.deliverable)}</div>` : '<p class="pr-empty">산출물 없음</p>'));
    if (c.parseOk === false && c.raw) P.push(block('pr-raw', '📄 PM 원문 응답', '', `<div class="md">${mdToHtml(c.raw)}</div>`));
  } else {
    const ul = arr => (Array.isArray(arr) && arr.length ? `<ul class="pr-list">${arr.map(x => `<li>${inlineMd(esc(String(x)))}</li>`).join('')}</ul>` : '<p class="pr-empty">없음</p>');
    P.push(block('pr-rec', d3 ? `✅ ${d.rebutCount || 1}회 반박을 통과한 최종 합의안` : '✅ 최종 합의 요약', '', ul(c.summary)));
    P.push(block('pr-unknowns', d3 ? '⚠️ 끝까지 남은 쟁점' : '⚠️ 남은 쟁점', '', ul(c.issues)));
  }
  const acts = nextActionsFor(d);
  if (acts.length) {
    P.push(block('pr-actions', '✅ 다음 액션 체크리스트', '', `<ul class="pr-check">${acts.map(a => `<li class="${a.done ? 'done' : ''}"><span class="box">${a.done ? '☑' : '☐'}</span><span>${inlineMd(esc(a.text))}</span></li>`).join('')}</ul>`));
  }
  const ctx = d.context;
  if (ctx && hasContext(ctx)) {
    const rows = CONTEXT_FIELDS.map(f => {
      const v = String(ctx[f.key] || '').trim();
      if (!v) return '';
      return `<li><b>${esc(f.label)}</b>: ${inlineMd(esc(v.replace(/\n+/g, ' / ')))}</li>`;
    }).filter(Boolean);
    if (rows.length) P.push(block('pr-context', '🧷 배경·제약·참고 자료', '', `<ul class="pr-list">${rows.join('')}</ul>`));
  }
  if (d.sources.length) {
    P.push(block('pr-sources', '🔗 참고 출처', '', `<ol class="pr-list pr-src-list">${d.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.url)}</a> <span class="pr-src-url">${esc(s.url)}</span></li>`).join('')}</ol>`));
  }
  if (d.attachments.length) {
    P.push(block('pr-attachments', '📎 첨부 자료', '', `<ul class="pr-list">${d.attachments.map((a, i) => `<li><b>${i + 1}. ${esc(a.name)}</b> — ${esc(attShareMeta(a))}</li>`).join('')}</ul>`));
  }
  if (d.memRefs.length) {
    P.push(block('pr-memory', '🧠 참조한 이전 결정', '', `<ul class="pr-list">${d.memRefs.map((r, i) => `<li><b>${i + 1}. ${esc(r.title || '(제목 없음)')}</b>${r.createdAt ? ` (${esc(formatDateTime(r.createdAt).slice(0, 10))})` : ''}${r.snippet ? ` — ${esc(String(r.snippet).replace(/\s+/g, ' ').trim())}` : ''}</li>`).join('')}</ul>`));
  }
  P.push(`<footer class="pr-foot"><span>AI 팀 회의실 · v0.12 보고서 내보내기 · ${esc(d.dateText)}</span><span>API 키·토큰은 포함되지 않음 · 서버 없는 로컬 문서</span></footer>`);
  return P.join('\n');
}
/* 인쇄 전용 영역 동기화 (Ctrl+P 대비 · 결론이 없으면 비움) */
function syncPrintArea() {
  const d = shareDataFromState();
  const html = d ? buildPrintReportHtml(d) : '';
  if (el.printArea) el.printArea.innerHTML = html ? `<div class="print-sheet">${html}</div>` : '';
  const cl = document.body && document.body.classList;
  if (cl) { if (html) cl.add('print-ready'); else cl.remove('print-ready'); }
  return html;
}
/* 클립보드 폴백(execCommand) — 성공 여부 반환 */
function legacyCopyText(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    if (document.body && document.body.appendChild) document.body.appendChild(ta);
    if (ta.select) ta.select();
    const ok = (typeof document.execCommand === 'function') ? document.execCommand('copy') : false;
    if (ta.remove) ta.remove();
    return !!ok;
  } catch (e) { return false; }
}
/* 자동 복사 실패 시 텍스트 직접 복사 모달 */
function openCopyFallback(text, label) {
  if (el.copyFallbackText) el.copyFallbackText.value = text;
  if (el.copyFallbackKind) el.copyFallbackKind.textContent = label || '텍스트';
  if (el.copyFallbackModal) showModal('copyFallbackModal');
  try { if (el.copyFallbackText && el.copyFallbackText.select) el.copyFallbackText.select(); } catch (e) { /* noop */ }
  toast(`📋 자동 복사가 막혀 ${label || '텍스트'}을 직접 복사할 수 있게 열었어요 — Ctrl+C(⌘C)로 복사해 주세요`, 3600);
  return true;
}
function retryCopyFallback() {
  const text = el.copyFallbackText ? String(el.copyFallbackText.value || '') : '';
  if (!text) return false;
  const ok = legacyCopyText(text);
  if (ok) { closeModal('copyFallbackModal'); toast('📋 클립보드에 복사했어요 — 이제 붙여넣기(paste)하세요', 2800); }
  else toast('복사가 아직 막혀요 — 텍스트를 전체 선택해 Ctrl+C(⌘C)로 복사해 주세요', 3200);
  return ok;
}
/* 클립보드 복사 공통 — 성공 토스트 · 실패 시 execCommand → 그래도 실패하면 직접 복사 모달 */
function copyShareText(text, okMsg, failLabel) {
  if (!text) return Promise.resolve(false);
  const done = () => { toast(okMsg, 3200); return true; };
  const fail = () => {
    if (legacyCopyText(text)) return done();
    openCopyFallback(text, failLabel || '텍스트');
    return false;
  };
  try {
    if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return Promise.resolve(navigator.clipboard.writeText(text)).then(done).catch(fail);
    }
  } catch (e) { /* 아래 폴백으로 */ }
  return Promise.resolve(fail());
}
function shareNotionCopy() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 내보낼 수 있어요.'); return null; }
  const md = buildNotionMarkdown(d);
  copyShareText(md, '📝 노션용 마크다운을 복사했어요 — Notion에서 그대로 붙여넣기(paste)하세요', '노션용 마크다운');
  return md;
}
function shareSlackCopy() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 내보낼 수 있어요.'); return null; }
  const txt = buildSlackText(d);
  copyShareText(txt, '💬 슬랙용 메시지를 복사했어요 — Slack 채널에 그대로 붙여넣기(paste)하세요', '슬랙용 메시지');
  return txt;
}
function sharePrintPreview() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 인쇄할 수 있어요.'); return false; }
  const html = buildPrintReportHtml(d);
  if (el.printSheet) el.printSheet.innerHTML = html;
  if (el.printArea) el.printArea.innerHTML = `<div class="print-sheet">${html}</div>`;
  const cl = document.body && document.body.classList;
  if (cl) cl.add('print-ready');
  showModal('printModal');
  return true;
}
function printReportNow() {
  if (!state.conclusion) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 인쇄할 수 있어요.'); return false; }
  syncPrintArea();
  try {
    if (typeof window.print === 'function') { window.print(); return true; }
    toast('이 브라우저에서는 인쇄 창을 열 수 없어요 — Ctrl+P(⌘P)를 눌러 주세요.', 3200);
    return false;
  } catch (e) {
    toast('인쇄 창을 열지 못했어요 — Ctrl+P(⌘P)를 눌러 주세요.', 3200);
    return false;
  }
}
function handleShareAction(kind) {
  if (kind === 'print') return sharePrintPreview();
  if (kind === 'notion') return shareNotionCopy();
  if (kind === 'slack') return shareSlackCopy();
  if (kind === 'link') return shareLinkCopy();
  if (kind === 'options') return shareOptionsOpen();
  if (kind === 'word') return shareWordSave();
  return null;
}
/* 결론 카드 하단 공유·내보내기 액션 바 */
function shareBarHtml(c) {
  if (!c) return '';
  return `<div class="share-bar" role="group" aria-label="보고서 공유·내보내기">
      <span class="share-bar-label">📤 보고서 내보내기</span>
      <button type="button" class="btn ghost sm" data-share="print" id="btnSharePrint" title="A4 세로 보고서 미리보기 → 인쇄 또는 PDF로 저장">🖨️ PDF / 인쇄</button>
      <button type="button" class="btn ghost sm" data-share="word" id="btnShareWord" title="Word 문서(.doc)로 저장 — 제목·표·체크리스트·출처가 서식 그대로 들어가요">📄 Word 저장</button>
      <button type="button" class="btn ghost sm" data-share="link" id="btnShareLink" title="읽기 전용 공유 링크 복사 — 서버 저장 없음 · 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요">🔗 공유 링크 복사</button>
      <button type="button" class="btn ghost sm" data-share="options" id="btnShareOptions" title="공유 링크 옵션 — 만료 기간 · 비밀번호 잠금 · 로컬 QR 코드(외부 전송 없음)">⚙️ 공유 옵션·QR</button>
      <button type="button" class="btn ghost sm" data-share="notion" id="btnShareNotion" title="Notion에 붙여넣을 마크다운으로 복사 — 제목·체크리스트·표·출처">📝 노션용 복사</button>
      <button type="button" class="btn ghost sm" data-share="slack" id="btnShareSlack" title="Slack 메시지(mrkdwn) 형식으로 복사 — 굵게·불릿·인용·링크">💬 슬랙용 복사</button>
      <span class="share-hint">.md 저장·드라이브 저장은 그대로 · 공유 텍스트에 API 키·토큰은 포함되지 않아요 · 공유 링크는 서버를 거치지 않지만 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요 · 만료·비밀번호·QR은 ⚙️ 공유 옵션</span>
    </div>`;
}
function resetConversation() {
  if (state.running) { toast('회의가 진행 중일 때는 초기화할 수 없어요.'); return; }
  state.messages = [];
  state.conclusion = null;
  state.checkedActions = new Set();
  state.run = null;
  state.activeRecordId = null;
  state.status = 'idle';
  renderTimeline();
  renderConclusion();
  updateRunButtons();
  toast('대화 기록을 초기화했어요 🗑');
}

/* ---------------- 🔗📄 v0.11 — 읽기 전용 공유 링크 · Word(.doc) 저장 ----------------
   절대 원칙: 공유 페이로드는 주제·결론·출처·첨부 메타·참조 결정·맥락만 화이트리스트로 담는다.
   API 키·프록시 URL·OAuth 자격·액세스 토큰·드라이브 설정은 읽지도 넣지도 않는다.
   읽기 전용 뷰어 모드는 저장소를 읽거나 쓰지 않고, OAuth·드라이브 코드를 전혀 호출하지 않는다. */
const B64U_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function utf8ToBytes(str) {
  const s = String(str == null ? '' : str); const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xDC00 && c2 <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
function utf8FromBytes(bytes) {
  const b = Array.isArray(bytes) ? bytes : Array.from(bytes || []);
  let i = 0, out = '';
  while (i < b.length) {
    const x = b[i++];
    if (x < 0x80) out += String.fromCharCode(x);
    else if (x >= 0xC0 && x < 0xE0) { const y = b[i++] || 0; out += String.fromCharCode(((x & 31) << 6) | (y & 63)); }
    else if (x >= 0xE0 && x < 0xF0) { const y = b[i++] || 0, z = b[i++] || 0; out += String.fromCharCode(((x & 15) << 12) | ((y & 63) << 6) | (z & 63)); }
    else if (x >= 0xF0) { const y = b[i++] || 0, z = b[i++] || 0, w = b[i++] || 0; let cp = ((x & 7) << 18) | ((y & 63) << 12) | ((z & 63) << 6) | (w & 63); cp -= 0x10000; if (cp >= 0 && cp <= 0xFFFFF) out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 1023)); else out += '\ufffd'; }
    else out += '\ufffd';
  }
  return out;
}
function bytesToB64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 255, b1 = i + 1 < bytes.length ? (bytes[i + 1] & 255) : 0, b2 = i + 2 < bytes.length ? (bytes[i + 2] & 255) : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64U_ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64U_ALPHABET[n & 63];
  }
  return out;
}
function b64UrlToBytes(str) {
  const s = String(str || '').replace(/=+$/, '');
  const lut = {}; for (let i = 0; i < 64; i++) lut[B64U_ALPHABET[i]] = i;
  const out = [];
  if (s.length % 4 === 1) throw new Error('bad base64 length');
  for (let i = 0; i < s.length; i += 4) {
    const c0 = lut[s[i]], c1 = lut[s[i + 1]];
    if (c0 === undefined || c1 === undefined) throw new Error('bad base64 char');
    const c2 = s[i + 2] !== undefined ? lut[s[i + 2]] : undefined;
    const c3 = s[i + 3] !== undefined ? lut[s[i + 3]] : undefined;
    if ((s[i + 2] !== undefined && c2 === undefined) || (s[i + 3] !== undefined && c3 === undefined)) throw new Error('bad base64 char');
    out.push(((c0 << 2) | (c1 >> 4)) & 255);
    if (c2 !== undefined) { out.push(((c1 << 4) | (c2 >> 2)) & 255); if (c3 !== undefined) out.push(((c2 << 6) | c3) & 255); }
  }
  return out;
}
/* deflate-raw 압축/해제 지원 여부 (미지원 브라우저는 비압축 base64url 폴백) */
function deflateRawSupported() {
  try { return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'; } catch (e) { return false; }
}
async function pipeCompressionBytes(bytes, Ctor) {
  const stream = new Ctor('deflate-raw');
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const readAll = (async () => {
    const chunks = [];
    for (;;) { const r = await reader.read(); if (r.done) break; const v = r.value || []; for (let i = 0; i < v.length; i++) chunks.push(v[i] & 255); }
    return chunks;
  })();
  const writeAll = (async () => { await writer.write(new Uint8Array(bytes)); await writer.close(); })();
  const res = await Promise.all([readAll, writeAll]);
  return res[0];
}
async function encodeShareToken(payload, opts) {
  const json = JSON.stringify(payload);
  const bytes = utf8ToBytes(json);
  if (deflateRawSupported() && !(opts && opts.noCompress)) {
    try {
      const z = await pipeCompressionBytes(bytes, CompressionStream);
      return 'z.' + bytesToB64Url(z);
    } catch (e) { /* 압축 실패 시 비압축으로 폴백 */ }
  }
  return 'u.' + bytesToB64Url(bytes);
}
async function decodeShareToken(token) {
  const t = String(token || '');
  if (t.startsWith('z.')) {
    if (!deflateRawSupported()) throw new Error('compression_unsupported');
    const z = b64UrlToBytes(t.slice(2));
    const raw = await pipeCompressionBytes(z, DecompressionStream);
    return JSON.parse(utf8FromBytes(raw));
  }
  if (t.startsWith('u.')) {
    return JSON.parse(utf8FromBytes(b64UrlToBytes(t.slice(2))));
  }
  throw new Error('bad_token');
}
function shareTrimText(s, max) {
  const t = String(s == null ? '' : s);
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 2)).replace(/\s+\S*$/, '') + ' …';
}
/* 공유 페이로드 — shareDataFromState()가 만든 화이트리스트 데이터에서만 짧은 키로 추출 */
function sharePayloadFromData(d, opts) {
  if (!d || !d.conclusion) return null;
  const c = d.conclusion; const slim = !!(opts && opts.slim); const mini = !!(opts && opts.mini);
  const v2 = isV2Conclusion(c);
  const p = {
    sv: 1, t: String(d.topic || '(제목 없음)'), dt: String(d.dateText || ''),
    md: d.mode || 'relay', mn: d.modeName || '', dm: d.isDemo ? 1 : 0,
    rb: d.rebutCount || 0, lm: d.lensMix ? 1 : 0,
    dp: d.depth ? [d.depth.icon || '', d.depth.name || ''] : null,
    p: (d.participants || []).map(x => [x.name || '', mini ? shareTrimText(x.role || '', 10) : (x.role || '')]),
    at: (d.attachments || []).map(a => [a.name || '첨부', a.kind || 'doc', a.chars || 0, a.fullChars || 0, a.pages || 0, a.truncated ? 1 : 0, a.scanned ? 1 : 0, a.width || 0, a.height || 0, a.size || 0]),
    rf: (d.memRefs || []).slice(0, mini ? 2 : undefined).map(r => [mini ? shareTrimText(r.title || '(제목 없음)', 24) : (r.title || '(제목 없음)'), mini ? '' : (r.createdAt || ''), (slim || mini) ? '' : shareTrimText(r.snippet || '', 240)]),
    sr: (d.sources || []).slice(0, mini ? 2 : undefined).map(s => [mini ? shareTrimText(s.title || s.url || '', 28) : (s.title || s.url || ''), s.url || '']),
    cx: {}, c: {},
  };
  const ctx = d.context || {};
  ['goal', 'budget', 'situation', 'refs'].forEach(k => {
    const v = String(ctx[k] || '').trim();
    if (v) p.cx[k] = mini ? shareTrimText(v, k === 'refs' ? 120 : 90) : (slim ? shareTrimText(v, k === 'refs' ? 400 : 240) : v);
  });
  if (v2) {
    p.c.v = 2;
    const S = c.sections || {};
    p.c.sec = {};
    ['rec', 'table', 'survived', 'unknowns', 'deliverable'].forEach(k => {
      if (S[k] && String(S[k]).trim()) p.c.sec[k] = shareTrimText(S[k], k === 'deliverable' ? (mini ? 300 : (slim ? SHARE_LIMITS.shareDeliverableMax : 8000)) : (mini ? 200 : (slim ? SHARE_LIMITS.shareSectionMax : 6000)));
    });
  } else {
    p.c.sm = (Array.isArray(c.summary) ? c.summary : []).slice(0, mini ? 6 : 30).map(x => shareTrimText(String(x == null ? '' : x), mini ? 160 : 1000));
    p.c.is = (Array.isArray(c.issues) ? c.issues : []).slice(0, mini ? 6 : 30).map(x => shareTrimText(String(x == null ? '' : x), mini ? 160 : 1000));
  }
  if (c.tableData && Array.isArray(c.tableData.headers) && Array.isArray(c.tableData.rows) && c.tableData.rows.length) {
    const maxRows = mini ? 4 : (slim ? 8 : 30), cellMax = mini ? 24 : (slim ? 50 : 500);
    p.c.tb = {
      h: c.tableData.headers.slice(0, 10).map(h => shareTrimText(String(h == null ? '' : h), cellMax)),
      r: c.tableData.rows.slice(0, maxRows).map(r => (Array.isArray(r) ? r : []).slice(0, 10).map(x => shareTrimText(String(x == null ? '' : x), cellMax))),
    };
  }
  const acList = []; const ck = []; const acSeen = new Set();
  (Array.isArray(c.actions) ? c.actions : []).forEach((x, i) => {
    const t = String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    if (!t || acSeen.has(t) || acList.length >= (mini ? 5 : 12)) return;
    acSeen.add(t);
    if (d.checkedActions && typeof d.checkedActions.has === 'function' && d.checkedActions.has(i)) ck.push(acList.length);
    acList.push(shareTrimText(t, mini ? 100 : 500));
  });
  if (acList.length) p.c.ac = acList;
  if (ck.length) p.c.ck = ck;
  if (c.parseOk === false && c.raw) { p.c.ok = 0; p.c.raw = shareTrimText(c.raw, mini ? 1000 : SHARE_LIMITS.shareRawMax); }
  if (c.modelLabel) p.c.ml = shareTrimText(String(c.modelLabel), 80);
  return p;
}
/* 공유 페이로드 → buildPrintReportHtml이 바로 쓸 수 있는 shareData 형태로 복원 (모든 값은 이스케이프되어 렌더) */
function shareDataFromPayload(p) {
  if (!p || typeof p !== 'object' || p.sv !== 1) return null;
  const cIn = (p.c && typeof p.c === 'object') ? p.c : {};
  const ctxIn = (p.cx && typeof p.cx === 'object') ? p.cx : {};
  const context = { goal: String(ctxIn.goal || ''), budget: String(ctxIn.budget || ''), situation: String(ctxIn.situation || ''), refs: String(ctxIn.refs || '') };
  const sources = sanitizeSources((Array.isArray(p.sr) ? p.sr : []).map(x => Array.isArray(x) ? { title: x[0], url: x[1] } : x));
  const memRefs = (Array.isArray(p.rf) ? p.rf : []).map(x => Array.isArray(x) ? { id: '', title: x[0] || '(제목 없음)', createdAt: x[1] || '', snippet: x[2] || '' } : x).filter(Boolean);
  const attachments = (Array.isArray(p.at) ? p.at : []).map(x => Array.isArray(x) ? {
    name: x[0] || '첨부', kind: x[1] || 'doc', chars: x[2] || 0, fullChars: x[3] || 0, pages: x[4] || 0,
    truncated: !!x[5], scanned: !!x[6], width: x[7] || 0, height: x[8] || 0, size: x[9] || 0,
  } : x).filter(Boolean);
  const participants = (Array.isArray(p.p) ? p.p : []).map(x => Array.isArray(x) ? { name: x[0] || '', role: x[1] || '' } : x).filter(x => x && x.name);
  const secIn = (cIn.v === 2 && cIn.sec && typeof cIn.sec === 'object') ? cIn.sec : null;
  const sec = {};
  if (secIn) ['rec', 'table', 'survived', 'unknowns', 'deliverable'].forEach(k => { if (secIn[k] != null) sec[k] = String(secIn[k]); });
  const conclusion = {
    demo: !!p.dm, mode: p.md || 'relay', rebutCount: p.rb || null, lensMix: !!p.lm,
    sections: secIn ? sec : undefined,
    tableData: (cIn.tb && Array.isArray(cIn.tb.h) && Array.isArray(cIn.tb.r)) ? { headers: cIn.tb.h.map(x => String(x == null ? '' : x)), rows: cIn.tb.r.map(r => (Array.isArray(r) ? r : []).map(x => String(x == null ? '' : x))) } : null,
    summary: Array.isArray(cIn.sm) ? cIn.sm.map(x => String(x)) : [],
    issues: Array.isArray(cIn.is) ? cIn.is.map(x => String(x)) : [],
    actions: Array.isArray(cIn.ac) ? cIn.ac.map(x => String(x)) : [],
    sources: sources.slice(),
    referencedMeetings: memRefs,
    parseOk: cIn.ok === 0 ? false : true,
    raw: typeof cIn.raw === 'string' ? cIn.raw : '',
    modelLabel: typeof cIn.ml === 'string' ? cIn.ml : '',
  };
  if (secIn) conclusion.v = 2;
  const depth = Array.isArray(p.dp) ? { icon: String(p.dp[0] || ''), name: String(p.dp[1] || '') } : null;
  return {
    topic: String(p.t || '(제목 없음)'), mode: conclusion.mode,
    modeName: String(p.mn || (MODES[p.md] ? MODES[p.md].name : '토론')),
    isDemo: !!p.dm, rebutCount: p.rb || null, lensMix: !!p.lm,
    dateText: String(p.dt || ''), depth, participants, attachments, memRefs, sources, context,
    conclusion, checkedActions: new Set(Array.isArray(cIn.ck) ? cIn.ck : []), activeRecordId: null,
  };
}
function shareLocation() {
  try { if (typeof location !== 'undefined' && location) return location; } catch (e) { /* noop */ }
  try { if (typeof window !== 'undefined' && window && window.location) return window.location; } catch (e) { /* noop */ }
  return null;
}
function shareBaseUrl() {
  const loc = shareLocation();
  if (!loc) return '';
  const origin = loc.origin || ((loc.protocol || '') + '//' + (loc.host || ''));
  return origin + (loc.pathname || '');
}
function buildShareUrl(token) { return shareBaseUrl() + '#share=' + token; }
function parseShareHash(hash) {
  const h = String(hash == null ? '' : hash).replace(/^#/, '');
  if (!h) return null;
  const m = h.match(/(?:^|&)share=([^&]+)/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}
/* 공유 링크 생성 — 16KB 초과 시 장문 섹션을 축약해 재시도, 그래도 길면 실패 안내.
   v0.12: opts.expiresIn(ms)·opts.password·opts.exp·opts.now·opts.forceTier('slim'|'mini') 지원 (기본값은 v0.11과 동일) */
async function buildShareLinkForData(d, opts) {
  if (!d || !d.conclusion) return null;
  const o = opts || {};
  const now = (o.now != null) ? Number(o.now) : Date.now();
  const expiresIn = Math.max(0, Number(o.expiresIn) || 0);
  const exp = (o.exp != null) ? Math.max(0, Math.floor(Number(o.exp) || 0)) : (expiresIn > 0 ? now + expiresIn : 0);
  const password = String(o.password == null ? '' : o.password);
  const encrypted = password.length > 0;
  if (encrypted && !shareCryptoSupported()) return { error: 'crypto_unsupported' };
  const mk = async (tier) => {
    const payload = sharePayloadForLink(d, { slim: tier === 'slim', mini: tier === 'mini', exp: exp || 0 });
    if (!payload) return null;
    return encrypted ? await encodeEncryptedShareToken(payload, password, exp || 0) : await encodeShareToken(payload);
  };
  const resOf = (tok, tier) => {
    const url = buildShareUrl(tok);
    return { url, token: tok, compressed: tok.startsWith('z.'), encrypted: tok.startsWith('e.'), truncated: tier !== 'full', tier, length: url.length, exp: exp || 0, expiresAtText: exp ? formatShareExpiry(exp) : '' };
  };
  if (o.forceTier) {
    const tryTok = await mk(o.forceTier);
    if (!tryTok) return null;
    const rT = resOf(tryTok, o.forceTier);
    if (rT.url.length <= SHARE_LIMITS.shareUrlMax) return rT;
    return { error: 'too_long', length: rT.url.length, limit: SHARE_LIMITS.shareUrlMax };
  }
  const tokFull = await mk('full');
  if (!tokFull) return null;
  if (buildShareUrl(tokFull).length <= SHARE_LIMITS.shareUrlMax) return resOf(tokFull, 'full');
  const tokSlim = await mk('slim');
  const urlSlim = tokSlim ? buildShareUrl(tokSlim) : '';
  if (tokSlim && urlSlim.length <= SHARE_LIMITS.shareUrlMax) return resOf(tokSlim, 'slim');
  return { error: 'too_long', length: urlSlim.length, limit: SHARE_LIMITS.shareUrlMax };
}
async function shareLinkCopy(opts) {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 공유 링크를 만들 수 있어요.'); return null; }
  let res = null;
  try { res = await buildShareLinkForData(d, opts || null); } catch (e) { res = null; }
  if (!res) { toast('공유 링크를 만들지 못했어요 — 잠시 후 다시 시도하거나 PDF/인쇄·Word 저장을 이용해 주세요.', 3600); return null; }
  if (res.error === 'crypto_unsupported') { toast('🔒 이 브라우저에서는 비밀번호 암호화(WebCrypto)를 쓸 수 없어요 — 비밀번호를 비우고 다시 시도해 주세요.', 3600); return null; }
  if (res.error === 'too_long') {
    toast(`🔗 공유 링크가 너무 길어져요(약 ${Math.round((res.length || 0) / 1024)}KB > ${Math.round(SHARE_LIMITS.shareUrlMax / 1024)}KB) — 실행 산출물·표를 줄였는데도 길어요. 대신 PDF/인쇄나 Word 저장을 이용해 주세요.`, 4200);
    return null;
  }
  const okMsg = res.truncated
    ? '🔗 공유 링크를 복사했어요(긴 내용 일부 축약) — 서버를 거치지 않지만 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요'
    : '🔗 읽기 전용 공유 링크를 복사했어요 — 서버를 거치지 않지만 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요';
  const sum = shareLinkOptionSummary(res);
  await copyShareText(res.url, sum ? okMsg + ' · ' + sum : okMsg, '공유 링크');
  return res.url;
}
/* 📄 Word(.doc) 저장 — A4 보고서 HTML + Word XML 네임스페이스 · 라이브러리 0원 */
const WORD_DOC_CSS = `@page WordSection1 { size: 21.0cm 29.7cm; margin: 1.5cm 1.3cm 1.6cm 1.3cm; mso-page-orientation: portrait; }
div.WordSection1 { page: WordSection1; }
body { font-family: "Malgun Gothic", "맑은 고딕", "Noto Sans KR", Arial, sans-serif; font-size: 10pt; line-height: 1.55; color: #111827; margin: 0; }
.pr-head { border-bottom: 2pt solid #111827; padding-bottom: 6pt; }
.pr-brand { font-size: 8.5pt; font-weight: bold; color: #4338ca; letter-spacing: 0.5pt; }
.pr-title { font-size: 18pt; font-weight: bold; color: #0b1020; margin: 6pt 0 4pt; }
.pr-meta { font-size: 8.5pt; color: #4b5563; }
.pr-meta span { margin-right: 10pt; }
.pr-block { margin-top: 10pt; }
.pr-block h2 { font-size: 11.5pt; font-weight: bold; color: #111827; border-bottom: 1pt solid #d1d5db; padding-bottom: 2pt; margin: 0 0 4pt; }
.pr-block h2 small { font-size: 8pt; font-weight: normal; color: #6b7280; }
.md { font-size: 10pt; }
.md p { margin: 0 0 4pt; }
.md .md-h, .md .md-h1, .md .md-h2 { font-weight: bold; margin: 6pt 0 3pt; }
.md ul, .md ol { margin: 2pt 0 5pt 0; padding-left: 16pt; }
.md li { margin: 1pt 0; }
.md code { font-family: Consolas, "Courier New", monospace; font-size: 9pt; background: #f3f4f6; }
.md-table { border-collapse: collapse; width: 100%; font-size: 9pt; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
.md-table th, .md-table td { border: 0.75pt solid #cbd5e1; padding: 3pt 5pt; vertical-align: top; text-align: left; }
.md-table th { background: #f1f5f9; font-weight: bold; color: #0b1020; }
.md-table td.num { text-align: right; font-weight: bold; color: #0b1020; }
.pr-two { display: block; }
.pr-check, .pr-list { margin: 3pt 0 0 0; padding-left: 16pt; font-size: 9.5pt; }
.pr-check { list-style: none; padding-left: 2pt; }
.pr-check .box { font-weight: bold; color: #4338ca; }
.pr-empty { color: #6b7280; font-size: 9pt; }
.pr-src-url { color: #6b7280; font-size: 8pt; }
a { color: #1d4ed8; }
.pr-foot { margin-top: 12pt; border-top: 0.75pt solid #d1d5db; padding-top: 4pt; font-size: 8pt; color: #6b7280; }`;
function buildWordDocHtml(d) {
  if (!d || !d.conclusion) return '';
  const body = buildPrintReportHtml(d);
  const title = escapeHtml(String(d.topic || 'AI 팀 회의실 보고서'));
  return '\ufeff<!DOCTYPE html>\n<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">\n'
    + '<head>\n<meta charset="utf-8">\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8">\n'
    + `<title>${title}</title>\n`
    + '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml><![endif]-->\n'
    + `<style>\n${WORD_DOC_CSS}\n</style>\n</head>\n<body>\n<div class="WordSection1">\n${body}\n</div>\n</body>\n</html>`;
}
function wordFileNameFor(d) {
  const raw = String((d && d.topic) || '보고서').replace(/[\\/:*?"<>|#%&{}$!'@+`=,\s]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  const part = (raw || '보고서').slice(0, 40);
  return `AI-팀-회의실-${part}-${stampForFile()}.doc`;
}
function shareWordSave(dataOpt) {
  const d = dataOpt || shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 Word로 저장할 수 있어요.'); return null; }
  const html = buildWordDocHtml(d);
  const name = wordFileNameFor(d);
  downloadBlob(html, name, 'application/msword;charset=utf-8');
  toast('📄 Word 문서(.doc)로 저장했어요 — Word에서 열면 보고서 서식 그대로 편집할 수 있어요', 3400);
  return { html, name };
}
/* 🔗 읽기 전용 공유 뷰어 — 저장소에 아무것도 쓰지 않고, OAuth·드라이브 코드를 호출하지 않는다 */
let shareViewerData = null;
function shareViewerOpenRoom() {
  const loc = shareLocation();
  try {
    const base = shareBaseUrl();
    if (loc && typeof loc.replace === 'function' && base) { loc.replace(base); return true; }
    if (loc) { loc.hash = ''; if (typeof loc.reload === 'function') loc.reload(); return true; }
  } catch (e) { /* noop */ }
  return false;
}
function shareViewerClearHash() {
  const base = shareBaseUrl();
  let done = false;
  try {
    if (typeof window !== 'undefined' && window && window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(null, '', base || '.'); done = true;
    }
  } catch (e) { /* noop */ }
  if (!done) { const loc = shareLocation(); try { if (loc) { loc.hash = ''; done = true; } } catch (e) { /* noop */ } }
  toast('🧹 주소에서 공유 해시를 지웠어요 — 보고서는 그대로 볼 수 있고, 새로고침하면 닫혀요', 3200);
  return done;
}
/* ================================================================
   v0.12 — 🔐 공유 보안·QR — 만료 · 비밀번호 잠금(PBKDF2+AES-GCM) · 로컬 QR
   ----------------------------------------------------------------
   절대 원칙: 암호화·QR 생성은 100% 이 브라우저 안에서만 이루어진다.
   어떤 데이터도 외부 서버(외부 QR API 포함)로 전송하지 않으며(fetch/XHR 0),
   비밀번호는 링크·저장소 어디에도 저장하지 않는다.
   ================================================================ */
const SHARE_EXP_OPTIONS = [
  { key: '0', label: '만료 없음', ms: 0 },
  { key: '24h', label: '24시간', ms: 24 * 3600 * 1000 },
  { key: '7d', label: '7일', ms: 7 * 24 * 3600 * 1000 },
  { key: '30d', label: '30일', ms: 30 * 24 * 3600 * 1000 },
];
const SHARE_CRYPTO = { kdf: 'PBKDF2-SHA256', iter: 100000, saltBytes: 16, ivBytes: 12, keyBits: 256, minPwd: 4, maxPwd: 128, minIter: 10000, maxIter: 1000000 };
function shareExpMsFor(key) { const o = SHARE_EXP_OPTIONS.filter(x => x.key === String(key))[0]; return o ? o.ms : 0; }
function shareExpLabelFor(key) { const o = SHARE_EXP_OPTIONS.filter(x => x.key === String(key))[0]; return o ? o.label : '만료 없음'; }
function formatShareExpiry(ms) {
  const n = Number(ms);
  if (!(n > 0)) return '';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '';
  return formatDateTime(d);
}
function isShareExpired(exp, now) {
  const n = Number(exp);
  if (!(n > 0)) return false;
  const t = (now != null) ? Number(now) : Date.now();
  return t >= n;
}
function shareLinkOptionSummary(res) {
  if (!res) return '';
  const parts = [];
  if (res.encrypted) parts.push('🔒 비밀번호 잠금');
  if (res.exp) parts.push('⏰ 만료: ' + (res.expiresAtText || formatShareExpiry(res.exp)));
  return parts.join(' · ');
}
/* 공유 페이로드 + v0.12 exp(만료 ms) 클레임 — 화이트리스트는 sharePayloadFromData 그대로 (
slim 1단계 · mini 초경량(QR용 2단계) 축약) */
function sharePayloadForLink(d, opts) {
  const o = opts || {};
  const p = sharePayloadFromData(d, { slim: !!o.slim, mini: !!o.mini });
  if (!p) return null;
  const exp = Math.floor(Number(o.exp) || 0);
  if (exp > 0) p.exp = exp;
  return p;
}

/* 🔒 비밀번호 잠금 — PBKDF2-SHA256(10만 회 · 랜덤 salt 16B) → AES-GCM-256(랜덤 iv 12B)
   토큰 형식: 'e.' + base64url(JSON { v:1, k:'PBKDF2-SHA256', it, s, iv, z, ct, exp? })
   exp(만료 ms)는 컨테이너 바깥에도 두어 잠금을 풀기 전에 만료를 판정할 수 있다. */
function shareCryptoSupported() {
  try {
    return typeof crypto !== 'undefined' && !!crypto && !!crypto.subtle &&
      typeof crypto.subtle.importKey === 'function' && typeof crypto.subtle.deriveKey === 'function' &&
      typeof crypto.subtle.encrypt === 'function' && typeof crypto.subtle.decrypt === 'function' &&
      typeof crypto.getRandomValues === 'function';
  } catch (e) { return false; }
}
function shareRandomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b);
}
async function deriveShareKey(password, saltBytes, iterations) {
  const it = Math.max(SHARE_CRYPTO.minIter, Math.min(SHARE_CRYPTO.maxIter, Math.floor(Number(iterations) || SHARE_CRYPTO.iter)));
  const baseKey = await crypto.subtle.importKey('raw', new Uint8Array(utf8ToBytes(String(password == null ? '' : password))), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: new Uint8Array(saltBytes), iterations: it, hash: 'SHA-256' }, baseKey, { name: 'AES-GCM', length: SHARE_CRYPTO.keyBits }, false, ['encrypt', 'decrypt']);
}
/* 컨테이너(압축 바이너리, v1) — base64url 한 번만 거쳐 링크를 짧게 유지한다.
   [0] 0xE1(매직·버전1) · [1] flags(bit0=z 압축, bit1=exp 있음) · [2..17] salt 16B · [18..29] iv 12B ·
   [30..35] exp ms 6B(BE, exp 있을 때만) · 나머지 ct(AES-GCM 암호문+16B 태그)
   구형(JSON '{"v":1,...}') 컨테이너도 parse 단계에서 계속 읽는다. */
function shareEncUint6(n) {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  return [(v / 1099511627776) & 255, (v / 4294967296) & 255, (v / 16777216) & 255, (v / 65536) & 255, (v / 256) & 255, v & 255];
}
async function encodeEncryptedShareToken(payload, password, expMs) {
  if (!shareCryptoSupported()) throw new Error('crypto_unsupported');
  let bytes = utf8ToBytes(JSON.stringify(payload));
  let z = 0;
  if (deflateRawSupported()) { try { bytes = await pipeCompressionBytes(bytes, CompressionStream); z = 1; } catch (e) { z = 0; } }
  const salt = shareRandomBytes(SHARE_CRYPTO.saltBytes);
  const iv = shareRandomBytes(SHARE_CRYPTO.ivBytes);
  const key = await deriveShareKey(password, salt, SHARE_CRYPTO.iter);
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(iv), tagLength: 128 }, key, new Uint8Array(bytes));
  const ct = Array.from(new Uint8Array(ctBuf));
  const exp = Math.floor(Number(expMs) || 0);
  const flags = (z ? 1 : 0) | (exp > 0 ? 2 : 0);
  const out = [0xE1, flags].concat(salt, iv);
  if (exp > 0) { const e6 = shareEncUint6(exp); for (let i = 0; i < 6; i++) out.push(e6[i]); }
  for (let i = 0; i < ct.length; i++) out.push(ct[i] & 255);
  return 'e.' + bytesToB64Url(out);
}
function parseEncryptedShareContainer(token) {
  const t = String(token || '');
  if (!t.startsWith('e.')) throw new Error('bad_token');
  let raw = null;
  try { raw = b64UrlToBytes(t.slice(2)); } catch (e) { throw new Error('bad_token'); }
  if (!raw || !raw.length) throw new Error('bad_token');
  if (raw[0] === 0x7B) { /* 구형 JSON 컨테이너 호환 */
    let c = null;
    try { c = JSON.parse(utf8FromBytes(raw)); } catch (e) { throw new Error('bad_token'); }
    if (!c || typeof c !== 'object' || c.v !== 1 || c.k !== SHARE_CRYPTO.kdf) throw new Error('bad_token');
    const it = Math.floor(Number(c.it) || 0);
    if (!(it >= SHARE_CRYPTO.minIter && it <= SHARE_CRYPTO.maxIter)) throw new Error('bad_token');
    if (typeof c.s !== 'string' || typeof c.iv !== 'string' || typeof c.ct !== 'string') throw new Error('bad_token');
    let s = null, iv = null, ct = null;
    try { s = b64UrlToBytes(c.s); iv = b64UrlToBytes(c.iv); ct = b64UrlToBytes(c.ct); } catch (e) { throw new Error('bad_token'); }
    if (s.length !== SHARE_CRYPTO.saltBytes || iv.length !== SHARE_CRYPTO.ivBytes || !ct.length) throw new Error('bad_token');
    const outJ = { v: 1, k: c.k, it: it, s: s, iv: iv, z: c.z ? 1 : 0, ct: ct };
    if (c.exp != null) { const e = Math.floor(Number(c.exp) || 0); if (e > 0) outJ.exp = e; }
    return outJ;
  }
  if (raw[0] !== 0xE1) throw new Error('bad_token');
  if (raw.length < 2 + SHARE_CRYPTO.saltBytes + SHARE_CRYPTO.ivBytes + 1) throw new Error('bad_token');
  const flags = raw[1] & 255;
  const z = flags & 1 ? 1 : 0;
  const hasExp = !!(flags & 2);
  const s = raw.slice(2, 2 + SHARE_CRYPTO.saltBytes);
  const iv = raw.slice(2 + SHARE_CRYPTO.saltBytes, 2 + SHARE_CRYPTO.saltBytes + SHARE_CRYPTO.ivBytes);
  let off = 2 + SHARE_CRYPTO.saltBytes + SHARE_CRYPTO.ivBytes;
  let exp = 0;
  if (hasExp) {
    if (raw.length < off + 6 + 1) throw new Error('bad_token');
    for (let i = 0; i < 6; i++) exp = exp * 256 + (raw[off + i] & 255);
    off += 6;
  }
  const ct = raw.slice(off);
  if (!ct.length) throw new Error('bad_token');
  const out = { v: 1, k: SHARE_CRYPTO.kdf, it: SHARE_CRYPTO.iter, s: s, iv: iv, z: z, ct: ct };
  if (exp > 0) out.exp = exp;
  return out;
}
async function decodeEncryptedShareToken(token, password) {
  const c = parseEncryptedShareContainer(token);
  if (!shareCryptoSupported()) throw new Error('crypto_unsupported');
  const key = await deriveShareKey(password, c.s, c.it);
  let ptBuf = null;
  try {
    ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(c.iv), tagLength: 128 }, key, new Uint8Array(c.ct));
  } catch (e) { throw new Error('bad_password'); }
  let raw = Array.from(new Uint8Array(ptBuf));
  if (c.z) {
    if (!deflateRawSupported()) throw new Error('compression_unsupported');
    raw = await pipeCompressionBytes(raw, DecompressionStream);
  }
  let payload = null;
  try { payload = JSON.parse(utf8FromBytes(raw)); } catch (e) { throw new Error('bad_payload'); }
  return payload;
}

/* ---------------- 📱 로컬 QR 인코더 (순수 JS · byte 모드 · ECC L · 버전 1~40 · 외부 요청 0) ----------------
   공유 링크를 외부 QR API로 보내지 않고 브라우저 <canvas>로 직접 그린다.
   최대 용량: 버전 40 · ECC L · byte 모드 = 2,953바이트. */
const QR_MAX_BYTES = 2953;
const QR_ECC_PER_BLOCK_L = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const QR_NUM_BLOCKS_L = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];
function qrRawDataModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}
function qrDataCodewords(ver) { return Math.floor(qrRawDataModules(ver) / 8) - QR_ECC_PER_BLOCK_L[ver - 1] * QR_NUM_BLOCKS_L[ver - 1]; }
function qrByteCapacity(ver) {
  const cci = ver <= 9 ? 8 : 16;
  return Math.floor((qrDataCodewords(ver) * 8 - 4 - cci) / 8);
}
function qrAlignPositions(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}
function qrGfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z & 255;
}
function qrRsDivisor(deg) {
  const d = [];
  for (let i = 0; i < deg; i++) d.push(0);
  d[deg - 1] = 1;
  let root = 1;
  for (let i = 0; i < deg; i++) {
    for (let j = 0; j < deg; j++) { d[j] = qrGfMul(d[j], root); if (j + 1 < deg) d[j] ^= d[j + 1]; }
    root = qrGfMul(root, 2);
  }
  return d;
}
function qrRsRemainder(data, div) {
  const res = [];
  for (let i = 0; i < div.length; i++) res.push(0);
  for (let k = 0; k < data.length; k++) {
    const f = (data[k] ^ res.shift()) & 255;
    res.push(0);
    for (let i = 0; i < div.length; i++) res[i] ^= qrGfMul(div[i], f);
  }
  return res;
}
function qrFormatBitsFor(mask) {
  const data = (1 << 3) | mask; // ECC L = format bits 01
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
function qrPlaceFormat(rows, size, bits) {
  const g = i => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i++) rows[i][8] = g(i);
  rows[7][8] = g(6); rows[8][8] = g(7); rows[8][7] = g(8);
  for (let i = 9; i < 15; i++) rows[8][14 - i] = g(i);
  for (let i = 0; i < 8; i++) rows[8][size - 1 - i] = g(i);
  for (let i = 8; i < 15; i++) rows[size - 15 + i][8] = g(i);
  rows[size - 8][8] = 1;
}
function qrMaskFn(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    default: return (((x + y) % 2) + (x * y) % 3) % 2 === 0;
  }
}
function qrPenalty(rows) {
  const size = rows.length;
  let pen = 0;
  for (let dir = 0; dir < 2; dir++) {
    for (let i = 0; i < size; i++) {
      let runColor = -1, runLen = 0;
      const seq = [];
      for (let j = 0; j < size; j++) {
        const v = dir === 0 ? rows[i][j] : rows[j][i];
        seq.push(v);
        if (v === runColor) runLen++;
        else { if (runLen >= 5) pen += 3 + (runLen - 5); runColor = v; runLen = 1; }
      }
      if (runLen >= 5) pen += 3 + (runLen - 5);
      for (let j = 0; j + 11 <= size; j++) {
        const w = seq.slice(j, j + 11).join('');
        if (w === '10111010000' || w === '00001011101') pen += 40;
      }
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (rows[y][x]) dark++;
      if (y + 1 < size && x + 1 < size) {
        const v = rows[y][x];
        if (v === rows[y][x + 1] && v === rows[y + 1][x] && v === rows[y + 1][x + 1]) pen += 3;
      }
    }
  }
  const pct = dark * 100 / (size * size);
  pen += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return pen;
}
function qrEncodeBytes(bytes) {
  const n = bytes.length;
  let ver = 0;
  for (let v = 1; v <= 40; v++) { if (n <= qrByteCapacity(v)) { ver = v; break; } }
  if (!ver) return null;
  const size = ver * 4 + 17;
  const cci = ver <= 9 ? 8 : 16;
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(4, 4);
  pushBits(n, cci);
  for (let i = 0; i < n; i++) pushBits(bytes[i] & 255, 8);
  const dataCw = qrDataCodewords(ver);
  const cap = dataCw * 8;
  for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const dw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dw.push(b);
  }
  let pad = true;
  while (dw.length < dataCw) { dw.push(pad ? 0xEC : 0x11); pad = !pad; }
  const blocks = QR_NUM_BLOCKS_L[ver - 1], eccLen = QR_ECC_PER_BLOCK_L[ver - 1];
  const rawCw = Math.floor(qrRawDataModules(ver) / 8);
  const numShort = blocks - rawCw % blocks;
  const shortLen = Math.floor(rawCw / blocks);
  const div = qrRsDivisor(eccLen);
  const bl = [];
  let k = 0;
  for (let i = 0; i < blocks; i++) {
    const dl = shortLen - eccLen + (i < numShort ? 0 : 1);
    const dat = dw.slice(k, k + dl);
    k += dl;
    const ecc = qrRsRemainder(dat, div);
    if (i < numShort) dat.push(0);
    bl.push(dat.concat(ecc));
  }
  const all = [];
  for (let i = 0; i < bl[0].length; i++) {
    for (let j = 0; j < blocks; j++) {
      if (i !== shortLen - eccLen || j >= numShort) all.push(bl[j][i]);
    }
  }
  /* 기능 패턴 + 데이터 배치 */
  const mod = [], fn = [];
  for (let y = 0; y < size; y++) { mod.push(new Array(size).fill(0)); fn.push(new Array(size).fill(false)); }
  const setFn = (x, y, dark) => { if (x < 0 || y < 0 || x >= size || y >= size) return; mod[y][x] = dark ? 1 : 0; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      setFn(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = qrAlignPositions(ver);
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
    const cx = pos[i], cy = pos[j];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  {
    const bitsF = qrFormatBitsFor(0);
    const g = i => (bitsF >>> i) & 1;
    for (let i = 0; i <= 5; i++) setFn(8, i, g(i));
    setFn(8, 7, g(6)); setFn(8, 8, g(7)); setFn(7, 8, g(8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, g(i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, g(i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, g(i));
    setFn(8, size - 8, true);
  }
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const vb = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setFn(a, b, bit); setFn(b, a, bit);
    }
  }
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x] && bi < all.length * 8) { mod[y][x] = (all[bi >>> 3] >>> (7 - (bi & 7))) & 1; bi++; }
      }
    }
  }
  /* 8가지 마스크 중 페널티 최소 선택 */
  let best = null;
  for (let m = 0; m < 8; m++) {
    const rows = [];
    for (let y = 0; y < size; y++) {
      const r = new Array(size);
      for (let x = 0; x < size; x++) {
        let v = mod[y][x];
        if (!fn[y][x] && qrMaskFn(m, x, y)) v ^= 1;
        r[x] = v;
      }
      rows.push(r);
    }
    qrPlaceFormat(rows, size, qrFormatBitsFor(m));
    const pen = qrPenalty(rows);
    if (!best || pen < best.pen) best = { mask: m, pen, rows };
  }
  return { version: ver, size: size, mask: best.mask, penalty: best.pen, bytes: n, rows: best.rows.map(r => r.join('')) };
}
function qrEncodeText(text) {
  const bytes = utf8ToBytes(String(text == null ? '' : text));
  if (bytes.length > QR_MAX_BYTES) return null;
  return qrEncodeBytes(bytes);
}
/* QR → <canvas> (흰 배경 + 검은 모듈 · 조용한 영역 4모듈) */
function drawQrToCanvas(canvas, text, opts) {
  if (!canvas) return null;
  const info = qrEncodeText(text);
  if (!info) return null;
  const o = opts || {};
  const margin = (o.margin != null) ? o.margin : 4;
  const target = (o.target || 360);
  const scale = Math.max(4, Math.min(12, Math.floor(target / (info.size + margin * 2))));
  const dim = (info.size + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  let ctx = null;
  try { ctx = (typeof canvas.getContext === 'function') ? canvas.getContext('2d') : null; } catch (e) { ctx = null; }
  if (!ctx) return Object.assign({ scale: scale, dim: dim, margin: margin, drawn: false }, info);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#0b1020';
  for (let y = 0; y < info.size; y++) {
    const row = info.rows[y];
    for (let x = 0; x < info.size; x++) {
      if (row.charAt(x) === '1') ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
    }
  }
  return Object.assign({ scale: scale, dim: dim, margin: margin, drawn: true }, info);
}
function qrPngFileName(d) { return `AI-팀-회의실-공유QR-${stampForFile(d)}.png`; }

/* ---------------- ⚙️ 공유 옵션 모달 (만료 · 비밀번호 · QR) ---------------- */
const shareOptState = { expKey: '0', qrUrl: null, qrMeta: null };
function shareOptionsSyncChips() {
  if (el.shareExpChips && typeof el.shareExpChips.querySelectorAll === 'function') {
    el.shareExpChips.querySelectorAll('[data-exp]').forEach(b => {
      const on = b.dataset && b.dataset.exp === shareOptState.expKey;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      if (b.classList) b.classList.toggle('on', on);
    });
  }
}
function shareOptionsUpdateHint() {
  if (!el.shareExpHint) return;
  const ms = shareExpMsFor(shareOptState.expKey);
  el.shareExpHint.textContent = ms > 0
    ? `만료 시각: ${formatDateTime(new Date(Date.now() + ms))} (지금부터 ${shareExpLabelFor(shareOptState.expKey)}) — 그 시각이 지난 링크는 뷰어가 본문을 가리고 ⏰ 만료 안내를 보여 줘요. 서버가 링크를 폐기하는 것은 아니에요.`
    : '만료 없음 — 만료 기간을 고르면 뷰어가 그 시각이 지난 링크의 본문을 가리고 ⏰ 만료 안내를 보여 줘요.';
}
function shareOptionsSetExp(key) {
  const valid = SHARE_EXP_OPTIONS.some(o => o.key === String(key));
  shareOptState.expKey = valid ? String(key) : '0';
  shareOptionsSyncChips();
  shareOptionsUpdateHint();
  return shareOptState.expKey;
}
function shareOptionsReadUi() {
  const pwd = el.sharePwdInput ? String(el.sharePwdInput.value || '') : '';
  return { expiresIn: shareExpMsFor(shareOptState.expKey), password: pwd, expKey: shareOptState.expKey };
}
function shareOptionsValidate(opt) {
  if (opt.password && opt.password.trim().length < SHARE_CRYPTO.minPwd) return '비밀번호는 공백을 뺀 4자 이상으로 정해 주세요.';
  if (opt.password && opt.password.length > SHARE_CRYPTO.maxPwd) return `비밀번호는 ${SHARE_CRYPTO.maxPwd}자 이하로 정해 주세요.`;
  return '';
}
function shareOptionsSetMsg(text, isErr) {
  if (!el.shareOptMsg) return;
  el.shareOptMsg.textContent = text || '';
  el.shareOptMsg.hidden = !text;
  el.shareOptMsg.className = 'share-opt-msg' + (isErr ? ' err' : ' ok');
}
function shareOptionsResetQr() {
  shareOptState.qrUrl = null;
  shareOptState.qrMeta = null;
  if (el.shareQrBox) el.shareQrBox.hidden = true;
  if (el.shareQrNote) { el.shareQrNote.hidden = true; el.shareQrNote.textContent = ''; }
}
function shareOptionsOpen() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 공유 옵션을 설정할 수 있어요.'); return false; }
  shareOptState.expKey = '0';
  if (el.sharePwdInput) { el.sharePwdInput.value = ''; el.sharePwdInput.type = 'password'; }
  shareOptionsResetQr();
  shareOptionsSetMsg('', false);
  shareOptionsSyncChips();
  shareOptionsUpdateHint();
  showModal('shareOptionsModal');
  return true;
}
async function shareOptionsCopy() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 공유 링크를 만들 수 있어요.'); return null; }
  const opt = shareOptionsReadUi();
  const bad = shareOptionsValidate(opt);
  if (bad) { shareOptionsSetMsg('⚠️ ' + bad, true); return null; }
  shareOptionsSetMsg('⏳ 공유 링크를 만드는 중...', false);
  let res = null;
  try { res = await buildShareLinkForData(d, opt); } catch (e) { res = null; }
  if (!res) { shareOptionsSetMsg('⚠️ 공유 링크를 만들지 못했어요 — 잠시 후 다시 시도해 주세요.', true); return null; }
  if (res.error === 'crypto_unsupported') { shareOptionsSetMsg('⚠️ 이 브라우저에서는 비밀번호 암호화(WebCrypto)를 쓸 수 없어요 — 비밀번호를 비우고 다시 시도해 주세요.', true); return null; }
  if (res.error === 'too_long') {
    const msg = `🔗 공유 링크가 너무 길어져요(약 ${Math.round((res.length || 0) / 1024)}KB > ${Math.round(SHARE_LIMITS.shareUrlMax / 1024)}KB) — 대신 PDF/인쇄나 Word 저장을 이용해 주세요.`;
    shareOptionsSetMsg(msg, true); toast(msg, 4200); return null;
  }
  const sum = shareLinkOptionSummary(res);
  const base = res.truncated
    ? '🔗 공유 링크를 복사했어요(긴 내용 일부 축약) — 서버를 거치지 않지만 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요'
    : '🔗 읽기 전용 공유 링크를 복사했어요 — 서버를 거치지 않지만 링크를 아는 사람은 이 보고서 내용을 볼 수 있어요';
  await copyShareText(res.url, sum ? base + ' · ' + sum : base, '공유 링크');
  shareOptionsSetMsg(`✅ 링크를 복사했어요 (${fmtNum(res.length)}자)${sum ? ' · ' + sum : ''} — 서버를 거치지 않아요.${res.encrypted ? ' 비밀번호는 저장되지 않으니 받는 사람에게 따로 알려 주세요.' : ''}`, false);
  return res.url;
}
async function shareOptionsQr() {
  const d = shareDataFromState();
  if (!d) { toast('먼저 회의를 끝내 최종 결론을 만든 뒤 QR 코드를 만들 수 있어요.'); return null; }
  const opt = shareOptionsReadUi();
  const bad = shareOptionsValidate(opt);
  if (bad) { shareOptionsSetMsg('⚠️ ' + bad, true); return null; }
  shareOptionsSetMsg('⏳ QR 코드를 만드는 중...', false);
  let res = null;
  try { res = await buildShareLinkForData(d, opt); } catch (e) { res = null; }
  if (!res) { shareOptionsSetMsg('⚠️ 공유 링크를 만들지 못했어요 — 잠시 후 다시 시도해 주세요.', true); return null; }
  if (res.error === 'crypto_unsupported') { shareOptionsSetMsg('⚠️ 이 브라우저에서는 비밀번호 암호화(WebCrypto)를 쓸 수 없어요 — 비밀번호를 비우고 다시 시도해 주세요.', true); return null; }
  const tooLongMsg = (len, slimLen) => `보고서가 길어 QR 한도 초과 — 링크 복사나 PDF/Word를 이용해 주세요. (QR 최대 ${fmtNum(QR_MAX_BYTES)}바이트 · 현재 링크 ${fmtNum(len)}바이트${slimLen ? ' · 축약해도 ' + fmtNum(slimLen) + '바이트' : ''})`;
  if (res.error === 'too_long') { shareOptionsSetMsg('⚠️ ' + tooLongMsg(res.length || 0, 0), true); shareOptionsResetQr(); return { error: 'qr_too_long', length: res.length || 0, limit: QR_MAX_BYTES }; }
  let qrRes = res;
  let qrTier = 'full'; // 'full' | 'slim' | 'mini' (QR 용량에 맞춘 축약 단계)
  let slimLen = 0;
  let miniLen = 0;
  if (utf8ToBytes(qrRes.url).length > QR_MAX_BYTES) {
    let slimRes = null;
    try { slimRes = await buildShareLinkForData(d, { expiresIn: opt.expiresIn, password: opt.password, forceTier: 'slim' }); } catch (e) { slimRes = null; }
    if (slimRes && !slimRes.error) slimLen = utf8ToBytes(slimRes.url).length;
    if (slimRes && !slimRes.error && slimLen <= QR_MAX_BYTES) { qrRes = slimRes; qrTier = 'slim'; }
    else {
      let miniRes = null;
      try { miniRes = await buildShareLinkForData(d, { expiresIn: opt.expiresIn, password: opt.password, forceTier: 'mini' }); } catch (e) { miniRes = null; }
      if (miniRes && !miniRes.error) miniLen = utf8ToBytes(miniRes.url).length;
      if (miniRes && !miniRes.error && miniLen <= QR_MAX_BYTES) { qrRes = miniRes; qrTier = 'mini'; }
      else {
        const msg = tooLongMsg(utf8ToBytes(res.url).length, slimLen || miniLen);
        shareOptionsSetMsg('⚠️ ' + msg, true);
        shareOptionsResetQr();
        return { error: 'qr_too_long', length: utf8ToBytes(res.url).length, slimLength: slimLen, miniLength: miniLen, limit: QR_MAX_BYTES };
      }
    }
  }
  const info = drawQrToCanvas(el.shareQrCanvas, qrRes.url, {});
  if (!info) {
    const msg = tooLongMsg(utf8ToBytes(qrRes.url).length, 0);
    shareOptionsSetMsg('⚠️ ' + msg, true);
    shareOptionsResetQr();
    return { error: 'qr_too_long', length: utf8ToBytes(qrRes.url).length, limit: QR_MAX_BYTES };
  }
  const qrSlim = qrTier !== 'full';
  shareOptState.qrUrl = qrRes.url;
  shareOptState.qrMeta = info;
  const sum = shareLinkOptionSummary(qrRes);
  if (el.shareQrInfo) el.shareQrInfo.textContent = `버전 ${info.version} · ${info.size}×${info.size} 모듈 · 링크 ${fmtNum(utf8ToBytes(qrRes.url).length)}바이트${sum ? ' · ' + sum : ''}${qrTier === 'slim' ? ' · QR용 축약 링크' : (qrTier === 'mini' ? ' · QR용 핵심 요약 링크' : '')}`;
  if (el.shareQrTitle) el.shareQrTitle.textContent = qrTier === 'slim' ? '📱 공유 링크 QR 코드 (QR용 축약)' : (qrTier === 'mini' ? '📱 공유 링크 QR 코드 (QR용 핵심 요약)' : '📱 공유 링크 QR 코드');
  if (el.shareQrNote) {
    el.shareQrNote.textContent = qrTier === 'slim'
      ? 'QR 용량(버전 40 · 2,953B)에 맞춰 긴 내용을 일부 축약한 링크를 담았어요 — 원본 전체 링크는 [🔗 링크 복사]로 보내세요.'
      : (qrTier === 'mini' ? 'QR 용량(버전 40 · 2,953B)에 맞춰 긴 내용을 핵심만 남기고 한 번 더 축약했어요 — 전체 내용은 [🔗 링크 복사]·PDF·Word로 보내세요.' : '');
    el.shareQrNote.hidden = !qrSlim;
  }
  if (el.shareQrBox) el.shareQrBox.hidden = false;
  shareOptionsSetMsg('✅ QR 코드를 브라우저에서 직접 그렸어요 — 외부 QR 서비스로 링크가 전송되지 않아요.', false);
  return { url: qrRes.url, version: info.version, size: info.size, mask: info.mask, slim: qrTier === 'slim', mini: qrTier === 'mini', tier: qrTier, bytes: utf8ToBytes(qrRes.url).length, drawn: !!info.drawn };
}
function shareQrPngSave() {
  const cv = el.shareQrCanvas;
  if (!cv || !(cv.width > 0) || !shareOptState.qrUrl) { toast('먼저 📱 QR 코드 만들기를 눌러 QR을 생성해 주세요.'); return null; }
  const name = qrPngFileName();
  const done = () => { toast(`📱 QR 코드 PNG를 저장했어요 (${name}) — QR을 스캔하면 공유 링크가 열려요`, 3200); return name; };
  try {
    if (typeof cv.toBlob === 'function') {
      cv.toBlob(blob => { if (blob) downloadBlob(blob, name, 'image/png'); }, 'image/png');
      return done();
    }
  } catch (e) { /* 아래 대체 경로 */ }
  try {
    if (typeof cv.toDataURL === 'function' && typeof atob === 'function') {
      const url = cv.toDataURL('image/png');
      const b64 = url.split(',')[1] || '';
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      downloadBlob(arr, name, 'image/png');
      return done();
    }
  } catch (e) { /* 아래 안내 */ }
  toast('이 브라우저에서는 QR PNG 저장을 지원하지 않아요 — 화면의 QR을 캡처해 주세요.', 3200);
  return null;
}

/* 🔗 읽기 전용 공유 뷰어 (v0.12 — 잠금·만료 상태 추가) — 저장소에 아무것도 쓰지 않고, OAuth·드라이브 코드를 호출하지 않는다 */
const shareViewerState = { token: null, container: null, bound: false };
function shareViewerBindOnce() {
  if (shareViewerState.bound) return;
  shareViewerState.bound = true;
  if (el.btnViewerPrint) { try { el.btnViewerPrint.addEventListener('click', () => { try { if (typeof window.print === 'function') window.print(); } catch (e) { /* noop */ } }); } catch (e) { /* noop */ } }
  if (el.btnViewerWord) { try { el.btnViewerWord.addEventListener('click', () => shareWordSave(shareViewerData)); } catch (e) { /* noop */ } }
  if (el.btnViewerOpenRoom) { try { el.btnViewerOpenRoom.addEventListener('click', shareViewerOpenRoom); } catch (e) { /* noop */ } }
  if (el.btnViewerClearHash) { try { el.btnViewerClearHash.addEventListener('click', shareViewerClearHash); } catch (e) { /* noop */ } }
  if (el.btnShareUnlock) { try { el.btnShareUnlock.addEventListener('click', () => { shareViewerUnlock(el.shareLockInput ? el.shareLockInput.value : ''); }); } catch (e) { /* noop */ } }
  if (el.shareLockInput) { try { el.shareLockInput.addEventListener('keydown', e => { if (e && e.key === 'Enter') shareViewerUnlock(el.shareLockInput.value); }); } catch (e) { /* noop */ } }
}
function shareViewerSetBanner(exp, locked) {
  if (el.shareBannerExp) {
    if (exp && Number(exp) > 0) { el.shareBannerExp.textContent = '⏰ 만료: ' + formatShareExpiry(exp); el.shareBannerExp.hidden = false; }
    else { el.shareBannerExp.textContent = ''; el.shareBannerExp.hidden = true; }
  }
  if (el.shareBannerLock) {
    if (locked) { el.shareBannerLock.textContent = '🔒 비밀번호 잠금'; el.shareBannerLock.hidden = false; }
    else { el.shareBannerLock.textContent = ''; el.shareBannerLock.hidden = true; }
  }
}
function shareViewerHideAll() {
  if (el.shareError) el.shareError.hidden = true;
  if (el.shareSheet) el.shareSheet.hidden = true;
  if (el.shareLockScreen) el.shareLockScreen.hidden = true;
  if (el.shareExpired) el.shareExpired.hidden = true;
  if (el.shareLockError) { el.shareLockError.hidden = true; el.shareLockError.textContent = ''; }
  if (el.printArea) el.printArea.innerHTML = '';
  const cl = document.body && document.body.classList;
  if (cl) cl.remove('print-ready');
  shareViewerData = null;
}
function shareViewerShowError(msg) {
  shareViewerData = null;
  if (el.shareSheet) el.shareSheet.hidden = true;
  if (el.shareLockScreen) el.shareLockScreen.hidden = true;
  if (el.shareExpired) el.shareExpired.hidden = true;
  if (el.shareError) {
    if (el.shareErrorMsg && msg) el.shareErrorMsg.textContent = msg;
    el.shareError.hidden = false;
  }
  shareViewerSetBanner(0, false);
  return false;
}
function shareViewerShowExpired(expMs) {
  shareViewerData = null;
  if (el.shareSheet) el.shareSheet.hidden = true;
  if (el.shareLockScreen) el.shareLockScreen.hidden = true;
  if (el.shareError) el.shareError.hidden = true;
  if (el.shareExpiredAt) el.shareExpiredAt.textContent = formatShareExpiry(expMs) || '(알 수 없음)';
  if (el.shareExpired) el.shareExpired.hidden = false;
  shareViewerSetBanner(expMs, false);
  try { if (typeof document !== 'undefined') document.title = '⏰ 만료된 공유 링크 — AI 팀 회의실'; } catch (e) { /* noop */ }
  return 'expired';
}
function shareViewerShowLock(container) {
  shareViewerData = null;
  if (el.shareSheet) el.shareSheet.hidden = true;
  if (el.shareError) el.shareError.hidden = true;
  if (el.shareExpired) el.shareExpired.hidden = true;
  if (el.shareLockError) { el.shareLockError.hidden = true; el.shareLockError.textContent = ''; }
  if (el.shareLockInput) el.shareLockInput.value = '';
  if (el.shareLockScreen) el.shareLockScreen.hidden = false;
  shareViewerSetBanner(container && container.exp ? container.exp : 0, true);
  try { if (typeof document !== 'undefined') document.title = '🔒 비밀번호 잠긴 공유 보고서 — AI 팀 회의실'; } catch (e) { /* noop */ }
  return 'locked';
}
function shareViewerRenderPayload(payload, opts) {
  const d = shareDataFromPayload(payload);
  if (!d || !d.conclusion) return false;
  shareViewerData = d;
  const html = buildPrintReportHtml(d);
  if (el.shareError) el.shareError.hidden = true;
  if (el.shareLockScreen) el.shareLockScreen.hidden = true;
  if (el.shareLockError) { el.shareLockError.hidden = true; el.shareLockError.textContent = ''; }
  if (el.shareExpired) el.shareExpired.hidden = true;
  if (el.shareSheet) { el.shareSheet.innerHTML = html; el.shareSheet.hidden = false; }
  if (el.printArea) el.printArea.innerHTML = `<div class="print-sheet">${html}</div>`;
  const cl = document.body && document.body.classList;
  if (cl) cl.add('print-ready');
  const exp = (payload && payload.exp) ? payload.exp : ((opts && opts.exp) ? opts.exp : 0);
  shareViewerSetBanner(exp, false);
  try { if (typeof document !== 'undefined') document.title = `🔗 ${d.topic} — AI 팀 회의실 공유 보고서`; } catch (e) { /* noop */ }
  return true;
}
async function initShareViewer(token) {
  const body = document.body;
  if (body && body.classList) body.classList.add('share-mode');
  if (el.shareViewer) el.shareViewer.hidden = false;
  shareViewerBindOnce();
  shareViewerHideAll();
  shareViewerState.token = String(token || '');
  shareViewerState.container = null;
  shareViewerSetBanner(0, false);
  const t = shareViewerState.token;
  if (t.startsWith('e.')) {
    let c = null;
    try { c = parseEncryptedShareContainer(t); } catch (e) { c = null; }
    if (!c) return shareViewerShowError('암호화된 공유 링크가 손상됐거나 지원하지 않는 형식이에요. 링크를 보낸 사람에게 새 공유 링크를 요청하세요.');
    shareViewerState.container = c;
    if (c.exp && isShareExpired(c.exp)) return shareViewerShowExpired(c.exp);
    return shareViewerShowLock(c);
  }
  let payload = null;
  try { payload = await decodeShareToken(t); } catch (e) { payload = null; }
  if (!payload) return shareViewerShowError(null);
  if (payload.exp && isShareExpired(payload.exp)) return shareViewerShowExpired(payload.exp);
  const ok = shareViewerRenderPayload(payload);
  if (!ok) return shareViewerShowError(null);
  return true;
}
async function shareViewerUnlock(password) {
  const st = shareViewerState;
  const pw = String(password == null ? '' : password);
  const fail = (code, msg) => {
    if (el.shareLockError) { el.shareLockError.textContent = msg; el.shareLockError.hidden = false; }
    return { ok: false, error: code };
  };
  if (!st.token || !st.token.startsWith('e.') || !st.container) return fail('no_lock', '잠금 화면이 열려 있지 않아요.');
  if (!pw) return fail('empty', '비밀번호를 입력해 주세요.');
  if (!shareCryptoSupported()) return fail('crypto_unsupported', '이 브라우저에서는 암호화 복호화(WebCrypto)를 쓸 수 없어요 — 최신 Chrome·Edge·Safari에서 열어 주세요.');
  if (st.container.exp && isShareExpired(st.container.exp)) { shareViewerShowExpired(st.container.exp); return { ok: false, error: 'expired' }; }
  let payload = null;
  try { payload = await decodeEncryptedShareToken(st.token, pw); }
  catch (e) {
    const code = (e && e.message) || 'bad_password';
    if (code === 'bad_password') return fail('bad_password', '비밀번호가 맞지 않아요. 링크를 보낸 사람에게 받은 비밀번호를 다시 확인해 주세요.');
    if (code === 'compression_unsupported') return fail(code, '이 브라우저에서는 압축 해제(DecompressionStream)를 지원하지 않아 이 링크를 열 수 없어요 — 최신 브라우저에서 열어 주세요.');
    return fail(code, '암호화된 링크를 풀지 못했어요. 링크가 손상됐을 수 있어요 — 링크를 보낸 사람에게 새 링크를 요청하세요.');
  }
  if (payload && payload.exp && isShareExpired(payload.exp)) { shareViewerShowExpired(payload.exp); return { ok: false, error: 'expired' }; }
  const ok = shareViewerRenderPayload(payload, { exp: st.container.exp || 0 });
  if (!ok) return fail('bad_payload', '복호화는 됐지만 보고서 형식이 올바르지 않아요 — 링크를 보낸 사람에게 새 링크를 요청하세요.');
  if (el.shareLockInput) el.shareLockInput.value = '';
  return { ok: true };
}
function initShareViewerFromHash(hash) {
  const tok = parseShareHash(hash);
  if (!tok) return null;
  return initShareViewer(tok);
}

/* ---------------- 모달 ---------------- */
function updateBodyScrollLock() {
  const anyOpen = !el.apiModal.hidden || !el.costModal.hidden || (el.historyBackdrop && !el.historyBackdrop.hidden) || (el.driveModal && !el.driveModal.hidden) || (el.memoryModal && !el.memoryModal.hidden) || (el.printModal && !el.printModal.hidden) || (el.copyFallbackModal && !el.copyFallbackModal.hidden) || (el.shareOptionsModal && !el.shareOptionsModal.hidden);
  document.body.style.overflow = anyOpen ? 'hidden' : '';
}
function showModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.hidden = false;
  updateBodyScrollLock();
}
function closeModal(id) {
  const m = document.getElementById(id);
  if (!m) return;
  m.hidden = true;
  updateBodyScrollLock();
}
function updateKeyStatusText(row) {
  const p = row.dataset.provider;
  const st = row.querySelector('.key-status');
  const saved = !!(state.keys[p] && state.keys[p].trim());
  st.textContent = saved ? '저장됨 ✓ (이 브라우저)' : '미설정';
  st.classList.toggle('saved', saved);
}
function openApiModal() {
  el.apiValidationMsg.hidden = true;
  document.querySelectorAll('#apiModal .key-row').forEach(row => {
    const inp = row.querySelector('.key-input');
    inp.value = state.keys[row.dataset.provider] || '';
    inp.type = 'password';
    updateKeyStatusText(row);
  });
  el.proxyInput.value = state.proxyDisabled ? '' : ((state.proxy || '').trim() || DEFAULT_PROXY_URL);
  el.freeTierToggle.checked = state.geminiFreeTier;
  showModal('apiModal');
}
function saveApiSettings() {
  document.querySelectorAll('#apiModal .key-row').forEach(row => {
    state.keys[row.dataset.provider] = row.querySelector('.key-input').value.trim();
    updateKeyStatusText(row);
  });
  const proxyRaw = el.proxyInput.value.trim();
  if (!proxyRaw) {
    // 일부러 비워 저장: 프록시 끄고 직접 연결 (기본값으로 덮어쓰지 않음)
    state.proxyDisabled = true;
    state.proxy = DEFAULT_PROXY_URL;
  } else {
    state.proxyDisabled = false;
    state.proxy = proxyRaw;
  }
  state.geminiFreeTier = el.freeTierToggle.checked;
  saveState();
  renderKeyStatus();
  updateRunButtons();
  syncEstimate();
  closeModal('apiModal');
  toast(state.proxyDisabled
    ? '설정을 저장했어요 🔐 프록시는 끄고 직접 연결로 저장했어요 (이 브라우저에만)'
    : '설정을 저장했어요 🔐 (이 브라우저에만)');
}
function restoreDefaultProxy() {
  el.proxyInput.value = DEFAULT_PROXY_URL;
  toast('기본 프록시 주소를 채웠어요. 설정 저장을 누르면 반영돼요.');
}
/* 🔌 3사 연결 테스트 — 저장 전 입력해 둔 키로도 짧은 테스트 호출 1회를 보내 실제 연결을 확인 */
const PROVIDER_TEST_MEMBER = { openai: 'gpt', anthropic: 'claude', google: 'gemini' };
async function testProviderConnection(row) {
  if (!row) return;
  const provider = row.dataset.provider;
  const btn = row.querySelector('.key-test');
  const out = row.querySelector('.key-test-result');
  const keyInput = row.querySelector('.key-input');
  const key = ((keyInput && keyInput.value) || '').trim() || (state.keys[provider] || '').trim();
  if (!out) return;
  out.hidden = false;
  if (!key) {
    out.className = 'key-test-result err';
    out.textContent = `${PROVIDER_LABEL[provider]} API 키를 먼저 입력해 주세요.`;
    return;
  }
  const modelId = resolveModel(getMember(PROVIDER_TEST_MEMBER[provider]));
  const sysPrompt = 'You are a connection tester. Reply with exactly one word: OK';
  const userPrompt = '연결 테스트입니다. OK 라고만 답하세요.';
  const oldLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ 테스트 중...'; }
  out.className = 'key-test-result pending';
  out.textContent = `${modelName(modelId)} 모델로 짧은 테스트 호출 중...`;
  const t0 = performance.now();
  try {
    let r;
    if (provider === 'openai') r = await callOpenAI(modelId, sysPrompt, userPrompt, key, undefined, { maxTokens: 16 });
    else if (provider === 'anthropic') r = await callAnthropic(modelId, sysPrompt, userPrompt, key, undefined, { maxTokens: 16 });
    else r = await callGemini(modelId, sysPrompt, userPrompt, key, undefined, { maxTokens: 32 });
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    const used = r.fallback ? `${r.modelId} 폴백` : modelName(r.modelId || modelId);
    out.className = 'key-test-result ok';
    out.textContent = `✅ 연결 OK · ${used} · ${sec}초 · 응답: ${String(r.text || '').slice(0, 40)}`;
  } catch (err) {
    const e = (err && err.name === 'AbortError') ? err : wrapNetworkError(err, provider);
    out.className = 'key-test-result err';
    out.textContent = `❌ ${(e && e.message) ? e.message : '연결 테스트에 실패했어요.'}`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
  }
}
/* 실행 계획을 돌려 토큰·원가를 합산 (계산기·실시간 예상 배지 공용) */
function computePlan(members, mode, opts = {}) {
  const rebutCount = clampRebutt(opts.rebutCount != null ? opts.rebutCount : state.rebutCount);
  const compress = opts.compress != null ? opts.compress : state.summaryCompress;
  const freeTier = opts.freeTier != null ? opts.freeTier : state.geminiFreeTier;
  const depth = DEPTH_MODES[opts.depth] ? opts.depth : state.depth;
  const memRefs = opts.memoryRefs !== undefined ? opts.memoryRefs : ((state.run && Array.isArray(state.run.memoryRefs)) ? state.run.memoryRefs : activeMemoryRefs());
  const memTok = opts.memoryTok != null ? Number(opts.memoryTok) || 0 : memoryTokensFor(memRefs);
  const ctxTok = opts.ctxTok != null ? opts.ctxTok : (contextTokensFor(opts.context || state.context) + attachmentTokensFor(opts.attachments || state.attachments || []) + memTok);
  const topicTok = opts.topicTok != null ? Number(opts.topicTok) || 0 : topicTokensFor(opts.topic);
  const calls = planCalls(members, mode, rebutCount);
  const rows = new Map();
  let inTok = 0, outTok = 0, usd = 0, fullIn = 0, fullUsd = 0, compIn = 0, compUsd = 0, peakInTok = 0;
  calls.forEach(c => {
    const mid = resolveModel(c.m, freeTier);
    const info = modelInfo(mid);
    if (!info) return;
    const ctx = c.ctxMsgs != null ? c.ctxMsgs : null;
    const tFull = tokensForCall(c.kind, c.prior, { ctxMsgs: ctx, compress: false, depth, ctxTok, topicTok });
    const tComp = tokensForCall(c.kind, c.prior, { ctxMsgs: ctx, compress: true, depth, ctxTok, topicTok });
    const t = compress ? tComp : tFull;
    if (t.inTok > peakInTok) peakInTok = t.inTok;
    const u = costUsdFor(mid, t.inTok, t.outTok, freeTier);
    const uFull = costUsdFor(mid, tFull.inTok, tFull.outTok, freeTier);
    const uComp = costUsdFor(mid, tComp.inTok, tComp.outTok, freeTier);
    let r = rows.get(c.m.id);
    if (!r) { r = { m: c.m, modelId: mid, calls: 0, inTok: 0, outTok: 0, usd: 0 }; rows.set(c.m.id, r); }
    r.calls++; r.inTok += t.inTok; r.outTok += t.outTok; r.usd += u;
    inTok += t.inTok; outTok += t.outTok; usd += u;
    fullIn += tFull.inTok; fullUsd += uFull;
    compIn += tComp.inTok; compUsd += uComp;
  });
  return {
    rebutCount, compress, freeTier, depth, ctxTok, topicTok, peakInTok, calls: calls.length, rows, inTok, outTok, usd,
    full: { inTok: fullIn, outTok, usd: fullUsd }, comp: { inTok: compIn, outTok, usd: compUsd },
  };
}
/* ⚔️ 반박 횟수 1회 vs 2회 vs 3회 비교 표 (요약 압축 ON/OFF 나란히) */
function rebutCompareHtml(enabled, { perDay, rate, freeTier, compress, selected, depth }) {
  const D = DEPTH_MODES[depth] || depthMode();
  const body = REBUT_PRESETS.map(p => {
    const r = computePlan(enabled, 'debate3', { rebutCount: p.n, compress, freeTier, depth: D.id });
    const cur = p.n === selected;
    return `<tr class="${cur ? 'is-cur' : ''}">
      <td><b>${p.title}</b> <span class="rc-tag">${escapeHtml(p.badge)}</span>${cur ? ' <span class="rc-now">선택</span>' : ''}</td>
      <td>${r.calls}회</td>
      <td>${fmtNum(r.comp.inTok)} / ${fmtNum(r.full.inTok)}</td>
      <td>${fmtKrwWon(r.comp.usd * rate)} / ${fmtKrwWon(r.full.usd * rate)}</td>
      <td>${fmtKrwWon(r.comp.usd * perDay * rate)} / ${fmtKrwWon(r.full.usd * perDay * rate)}</td>
      <td>${fmtKrwWon(r.comp.usd * perDay * 30 * rate)} / ${fmtKrwWon(r.full.usd * perDay * 30 * rate)}</td>
    </tr>`;
  }).join('');
  return `<div class="rebut-compare-box">
    <div class="cmp-head"><span>⚔️ 반박 횟수 1회 vs 2회 vs 3회 비교</span><span class="cmp-cur">현재 선택: <b>${selected}회 · ${D.icon} ${D.name} · 요약 압축 ${compress ? 'ON' : 'OFF'}</b></span></div>
    <div class="cost-table-wrap"><table class="rebut-compare">
      <thead><tr><th>반박 횟수</th><th>호출 수</th><th>입력 토큰<br>압축 ON / OFF</th><th>1회 원가<br>압축 ON / OFF</th><th>하루 ${perDay}회<br>압축 ON / OFF</th><th>한 달 (30일)<br>압축 ON / OFF</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="cmp-foot">1회(평소용)가 가성비 최고 · 2회(중요 안건)는 돈·법·출시 직전 2중 검증 · 3회차부터는 사소한 트집으로 산만해질 수 있어요. 각 칸은 왼쪽이 <b>요약 압축 ON</b>, 오른쪽이 <b>전문 전달 OFF</b>${freeTier ? ' · Gemini 무료 티어 반영' : ''} · ${D.icon} ${D.name} 모드 기준.</div>
  </div>`;
}
/* 🧠 깊게 vs ⚡ 빠르게 — 1회 원가 차이(원 단위) 비교 */
function depthCompareHtml(enabled, { mode, rebutCount, perDay, rate, freeTier, compress }) {
  const plans = { deep: null, fast: null };
  const body = ['deep', 'fast'].map(id => {
    const D = DEPTH_MODES[id];
    const r = computePlan(enabled, mode, { rebutCount, compress, freeTier, depth: id });
    plans[id] = r;
    const cur = id === state.depth;
    return `<tr class="${cur ? 'is-cur' : ''}">
      <td><b>${D.icon} ${D.name}</b> <span class="rc-tag">${escapeHtml(D.tag)}</span>${cur ? ' <span class="rc-now">현재</span>' : ''}</td>
      <td>팀원 ${escapeHtml(D.teamChars)}<br>PM ${escapeHtml(D.pmChars)}</td>
      <td>${fmtNum(r.inTok)} / ${fmtNum(r.outTok)}</td>
      <td>${fmtKrwWon(r.usd * rate)}<br><span class="muted">${fmtUsd(r.usd)}</span></td>
      <td>${fmtKrwWon(r.usd * perDay * rate)}</td>
      <td>${fmtKrwWon(r.usd * perDay * 30 * rate)}</td>
    </tr>`;
  }).join('');
  const diff = plans.deep.usd - plans.fast.usd;
  const sign = diff >= 0 ? '+' : '−';
  const outDiff = plans.deep.outTok - plans.fast.outTok;
  return `<div class="depth-compare-box">
    <div class="cmp-head"><span>🧠 깊게 vs ⚡ 빠르게 — 1회 원가 차이</span><span class="cmp-cur">현재 계산: <b>${depthMode(state.depth).icon} ${depthMode(state.depth).name}</b></span></div>
    <div class="cost-table-wrap"><table class="rebut-compare depth-compare">
      <thead><tr><th>깊이 모드</th><th>목표 분량</th><th>입력 / 출력 토큰</th><th>1회 원가</th><th>하루 ${perDay}회</th><th>한 달 (30일)</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="cmp-foot">깊게 모드는 빠르게보다 1회당 <b>${sign}${fmtKrwWon(Math.abs(diff) * rate)}</b> (${sign}${fmtUsd(Math.abs(diff))}) · 출력 토큰 ${outDiff >= 0 ? '+' : '−'}${fmtNum(Math.abs(outDiff))} tok. 깊게는 팀원 1,000~1,600자·PM 2,000~3,500자(출력 추정 900·1,900토큰, 상한 2,400·4,200), 빠르게는 팀원 500~700자·PM 1,000~1,400자(추정 400·800토큰, 상한 1,200·2,000)로 계산해요.${freeTier ? ' · Gemini 무료 티어 반영' : ''}</div>
  </div>`;
}
/* 🌐 웹검색(Grounding) 예상 비용 — Gemini 호출 수 × 평균 검색 쿼리(추정) → 월 5,000건 무료 초과분 $14/1,000 */
function webSearchPlanStats(enabled, mode, opts = {}) {
  const rebutCount = clampRebutt(opts.rebutCount != null ? opts.rebutCount : state.rebutCount);
  const freeTier = opts.freeTier != null ? opts.freeTier : state.geminiFreeTier;
  const perDay = Math.max(1, Number(opts.perDay) || 1);
  const webSearch = opts.webSearch != null ? !!opts.webSearch : !!state.webSearch;
  const calls = planCalls(enabled, mode, rebutCount);
  let geminiCalls = 0, groundedCalls = 0;
  calls.forEach(c => {
    const info = modelInfo(resolveModel(c.m, freeTier));
    if (info && info.provider === 'google') { geminiCalls++; if (webSearch) groundedCalls++; }
  });
  const P = WEB_SEARCH_PRICING;
  const perMeeting = Math.ceil(groundedCalls * P.estQueriesPerCall);
  const perDayQ = perMeeting * perDay;
  const perMonth = perDayQ * 30;
  const paidQ = Math.max(0, perMonth - P.freePerMonth);
  const usdMonth = paidQ / 1000 * P.usdPer1000;
  const usdPerMeeting = perMeeting / 1000 * P.usdPer1000;
  const daysToExhaust = perDayQ > 0 ? Math.ceil(P.freePerMonth / perDayQ) : null;
  return { geminiCalls, groundedCalls, perMeeting, perDayQ, perMonth, paidQ, usdMonth, usdPerMeeting, daysToExhaust, webSearch, perDay };
}
function webSearchCostHtml(enabled, opts = {}) {
  const s = webSearchPlanStats(enabled, opts.mode, opts);
  const P = WEB_SEARCH_PRICING;
  const rate = opts.rate || USD_KRW;
  const freeTier = opts.freeTier != null ? opts.freeTier : state.geminiFreeTier;
  const head = `<div class="cmp-head"><span>🌐 웹검색(Grounding) 예상 비용</span><span class="cmp-cur">현재 계산: <b>${s.webSearch ? 'ON' : 'OFF'} · Gemini 호출 ${s.geminiCalls}회</b></span></div>`;
  if (!s.geminiCalls) {
    return `<div class="web-cost-box off">${head}<div class="cmp-foot">켜져 있는 팀원 중 <b>Gemini 모델</b>로 호출하는 팀원이 없어 웹검색(Grounding) 비용이 발생하지 않아요. Gemini를 켜면 1차 웹 리서치로 실제 출처를 확보해서 ChatGPT·Claude·PM에 전달해요.</div></div>`;
  }
  if (!s.webSearch) {
    return `<div class="web-cost-box off">${head}<div class="cmp-foot">웹검색 OFF — Gemini 호출 ${s.geminiCalls}회가 검색을 실행하지 않아요. 웹검색을 켜면 Gemini가 Google 검색으로 최신 사실·가격·경쟁사 출처를 확인해요(1회 약 ~${Math.ceil(s.geminiCalls * P.estQueriesPerCall)}검색 쿼리 추정).</div></div>`;
  }
  const monthKrw = s.usdMonth * rate;
  const freeTierWarn = freeTier
    ? `<div class="web-warn">⚠️ Gemini 무료 티어로 계산 중 — 공식 가격표상 <b>무료 티어에는 Grounding with Google Search가 없어요</b>. 무료 티어 키로 웹검색을 켜면 Gemini가 도구를 거부(400)할 수 있고, 그때는 자동으로 <b>웹검색 없이 일반 응답</b>으로 폴백돼요(과금 0).</div>`
    : '';
  const freeNote = s.perDayQ > 0
    ? (s.daysToExhaust && s.daysToExhaust <= 30
      ? `무료 <b>${fmtNum(P.freePerMonth)}건/월</b>(전체 Gemini 3+ 모델 공용)을 하루 ${s.perDay}회면 약 <b>${s.daysToExhaust}일째</b>에 다 써요. 초과분 ${fmtNum(s.paidQ)}건 × $${P.usdPer1000}/1,000건 = <b>${fmtUsd(s.usdMonth)}</b> (${fmtKrwWon(monthKrw)}).`
      : `무료 <b>${fmtNum(P.freePerMonth)}건/월</b>(전체 Gemini 3+ 모델 공용) 한도 안이에요 — 한 달 약 ${fmtNum(s.perMonth)}건 사용(남음 ${fmtNum(Math.max(0, P.freePerMonth - s.perMonth))}건) → <b>추가 요금 ₩0</b>. 한도 초과 시 $${P.usdPer1000}/1,000건이면 이 사용량 기준 ${fmtUsd(s.usdMonth)} (${fmtKrwWon(monthKrw)}).`)
    : '';
  const capWarn = s.perDayQ > P.dailyCapRpd
    ? `<div class="web-warn">⚠️ 하루 검색 쿼리 추정 ${fmtNum(s.perDayQ)}건이 유료 티어 기본 일일 한도 <b>${fmtNum(P.dailyCapRpd)}건/일(RPD)</b>을 넘어요 — 한도 초과 시 429가 날 수 있어요(Google AI Studio에서 한도 상향 요청 가능).</div>`
    : '';
  return `<div class="web-cost-box">
    ${head}
    <div class="cost-summary web-tiles">
      <div class="sum-tile"><div class="sl">1회 회의 · 검색 쿼리 ~${fmtNum(s.perMeeting)}건 (추정)</div><div class="sv">${fmtKrwWon(s.usdPerMeeting * rate)}</div><div class="ss">${fmtUsd(s.usdPerMeeting)} · Gemini 호출 ${s.groundedCalls}회 × 평균 ${P.estQueriesPerCall}쿼리</div></div>
      <div class="sum-tile"><div class="sl">하루 ${s.perDay}회</div><div class="sv">~${fmtNum(s.perDayQ)}건</div><div class="ss">한 달(30일) ~${fmtNum(s.perMonth)}건</div></div>
      <div class="sum-tile total"><div class="sl">한 달 무료 한도 초과분</div><div class="sv">${s.paidQ > 0 ? fmtKrwWon(monthKrw) : '₩0'}</div><div class="ss">${s.paidQ > 0 ? `${fmtUsd(s.usdMonth)} · 초과 ${fmtNum(s.paidQ)}건` : `무료 ${fmtNum(P.freePerMonth)}건 한도 안`}</div></div>
    </div>
    <div class="cmp-foot">${freeNote}</div>
    ${freeTierWarn}
    ${capWarn}
    <div class="web-src">📄 근거: Google AI Studio — Gemini Developer API pricing · Grounding with Google Search 문서(2026-12 확인). Gemini 3 이상 모델은 <b>모델이 실행한 검색 쿼리마다</b> 과금 — 월 5,000건 무료(3+ 모델 공용), 이후 <b>$14/1,000건</b>, 유료 티어 기본 <b>1,500건/일</b> 한도. 실제 청구는 모델이 실행한 검색 쿼리 수(인용 안 된 쿼리 포함)에 따라 달라질 수 있어 <b>추정</b>이에요. 위 토큰 원가 합계에는 포함하지 않았어요.</div>
  </div>`;
}
function renderCost() {
  const mode = el.costMode.value;
  const perDayRaw = parseInt(el.costPerDay.value, 10);
  const perDay = Number.isFinite(perDayRaw) ? Math.min(50, Math.max(1, perDayRaw)) : 1;
  const rateRaw = parseFloat(el.costRate.value);
  const rate = Number.isFinite(rateRaw) && rateRaw >= 100 ? rateRaw : USD_KRW;
  const freeTier = el.costFreeTier.checked;
  const compress = el.costCompress.checked;
  const selected = clampRebutt(el.costRebut ? el.costRebut.value : state.rebutCount);
  const depthSel = (el.costDepth && DEPTH_MODES[el.costDepth.value]) ? el.costDepth.value : state.depth;
  const D = DEPTH_MODES[depthSel];
  el.costFreeWarn.hidden = !freeTier;

  const enabled = state.members.filter(m => m.enabled);
  if (!enabled.length) {
    el.costSummary.innerHTML = '';
    el.costCompare.innerHTML = '';
    el.costTable.innerHTML = '<div class="cost-empty">켜져 있는 팀원이 없어요. 팀원 카드에서 ON 해 주세요.</div>';
    if (el.costRebutCompare) el.costRebutCompare.innerHTML = '';
    if (el.costDepthCompare) el.costDepthCompare.innerHTML = '';
    if (el.costWebSearch) el.costWebSearch.innerHTML = '';
    return;
  }
  const plan = computePlan(enabled, mode, { rebutCount: selected, compress, freeTier, depth: depthSel });
  const rows = plan.rows;
  const cmp = { full: plan.full, comp: plan.comp };
  const totalIn = plan.inTok, totalOut = plan.outTok, totalUsd = plan.usd;
  const callsN = plan.calls;
  const branchTxt = state.mode === 'debate3' ? ` · 반박 ${selected}회` : '';

  el.costSummary.innerHTML = `
    <div class="sum-tile"><div class="sl">1회 회의${branchTxt} · ${D.icon} ${D.name}</div><div class="sv">${fmtKrwWon(totalUsd * rate)}</div><div class="ss">${fmtUsd(totalUsd)} · 호출 ${callsN}회 · 입력 ${fmtNum(totalIn)} / 출력 ${fmtNum(totalOut)} tok</div></div>
    <div class="sum-tile"><div class="sl">하루 ${perDay}회</div><div class="sv">${fmtKrwWon(totalUsd * perDay * rate)}</div><div class="ss">${fmtUsd(totalUsd * perDay)} · 출력 ${fmtNum(totalOut * perDay)} tok</div></div>
    <div class="sum-tile total"><div class="sl">한 달 (30일)</div><div class="sv">${fmtKrwWon(totalUsd * perDay * 30 * rate)}</div><div class="ss">${fmtUsd(totalUsd * perDay * 30)} · 출력 ${fmtNum(totalOut * perDay * 30)} tok</div></div>`;

  const inSave = cmp.full.inTok > 0 ? Math.round((1 - cmp.comp.inTok / cmp.full.inTok) * 100) : 0;
  const costSave = cmp.full.usd > 0 ? Math.round((1 - cmp.comp.usd / cmp.full.usd) * 100) : 0;
  el.costCompare.innerHTML = `
    <div class="cmp-head"><span>🗜 라운드 요약 압축 비교${branchTxt}</span><span class="cmp-cur">현재 계산: <b>${compress ? '요약 압축 ON' : '전문 전달 (기본)'}</b></span></div>
    <div class="cmp-cols">
      <div class="cmp-item"><div class="cl">전문 전달 (OFF · 기본)</div><div class="cv">${fmtKrwWon(cmp.full.usd * rate)}</div><div class="cs">입력 ${fmtNum(cmp.full.inTok)} · 출력 ${fmtNum(cmp.full.outTok)} tok · 호출 ${callsN}회</div></div>
      <div class="cmp-arrow" aria-hidden="true">→</div>
      <div class="cmp-item on"><div class="cl">요약 압축 (ON · 700~900자)</div><div class="cv">${fmtKrwWon(cmp.comp.usd * rate)}</div><div class="cs">입력 ${fmtNum(cmp.comp.inTok)} · 출력 ${fmtNum(cmp.comp.outTok)} tok · 호출 ${callsN}회</div></div>
    </div>
    <div class="cmp-foot">1회 회의 기준 · 입력 토큰 <b>-${inSave}%</b> · 원가 <b>-${costSave}%</b>${mode === 'debate3' ? ` · ⚔️ 아이디어 → 역할 실행 → 반박·보완 (반박 ${selected}회)` : ''}${inSave === 0 ? ' · ⚡ 빠르게 모드에서는 발언이 짧아 압축 대상이 없어요' : ' · 압축 ON이면 발언당 약 500토큰(850자)으로 전달'}</div>`;

  let html = '<table class="cost-table"><thead><tr><th>팀원</th><th>호출</th><th>입력 토큰</th><th>출력 토큰</th><th>단가 (입력/출력, 100만 토큰)</th><th>1회 비용</th><th>한 달</th></tr></thead><tbody>';
  rows.forEach(r => {
    const info = modelInfo(r.modelId) || MODELS[r.modelId];
    const isFree = info.provider === 'google' && freeTier;
    const price = isFree
      ? '<span class="free-tag">무료 티어 0원</span>'
      : `$${info.in.toFixed(2)} / $${info.out.toFixed(2)}${info.est ? '<span class="est-tag">추정</span>' : ''}`;
    html += `<tr>
      <td><span class="m-name">${escapeHtml(r.m.name)}</span><span class="m-model">${escapeHtml(info.name)}${(r.m.id === 'pm' && r.m.model === 'auto') ? ' · 자동(Claude 우선)' : ''}</span></td>
      <td>${r.calls}회</td>
      <td>${fmtNum(r.inTok)}</td>
      <td>${fmtNum(r.outTok)}</td>
      <td>${price}</td>
      <td>${fmtKrwWon(r.usd * rate)} <span class="muted">(${fmtUsd(r.usd)})</span></td>
      <td>${fmtKrwWon(r.usd * perDay * 30 * rate)}</td>
    </tr>`;
  });
  html += `</tbody><tfoot><tr><td colspan="5">합계 · 팀원 ${rows.size}명 · 호출 ${callsN}회 · 입력 ${fmtNum(totalIn)} / 출력 ${fmtNum(totalOut)} tok</td><td>${fmtKrwWon(totalUsd * rate)}</td><td>${fmtKrwWon(totalUsd * perDay * 30 * rate)}</td></tr></tfoot></table>`;
  el.costTable.innerHTML = html;
  if (el.costWebSearch) el.costWebSearch.innerHTML = webSearchCostHtml(enabled, { mode, rebutCount: selected, perDay, rate, freeTier, webSearch: state.webSearch });
  if (el.costDepthCompare) el.costDepthCompare.innerHTML = depthCompareHtml(enabled, { mode, rebutCount: selected, perDay, rate, freeTier, compress });
  if (el.costRebutCompare) el.costRebutCompare.innerHTML = rebutCompareHtml(enabled, { perDay, rate, freeTier, compress, selected, depth: depthSel });
}
function openCostModal() {
  el.costMode.value = state.mode;
  el.costFreeTier.checked = state.geminiFreeTier;
  el.costCompress.checked = state.summaryCompress;
  if (el.costWebSearchToggle) el.costWebSearchToggle.checked = !!state.webSearch;
  if (el.costDepth) el.costDepth.value = state.depth;
  if (el.costRebut) el.costRebut.value = String(state.rebutCount);
  renderCost();
  showModal('costModal');
}

/* ---------------- 반박 횟수·관점 스위치 UI 동기화 · 실시간 예상 배지 ---------------- */
function syncRebutUI() {
  const isD3 = state.mode === 'debate3';
  if (el.rebutPicker) el.rebutPicker.hidden = !isD3;
  document.querySelectorAll('#rebutPicker .rebut-chip').forEach(btn => {
    const on = Number(btn.dataset.n) === clampRebutt(state.rebutCount);
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  if (el.costRebut) el.costRebut.value = String(clampRebutt(state.rebutCount));
  updateRoomModeLabel();
}
function syncLensUI() {
  if (el.lensToggle) el.lensToggle.checked = !!state.lensMix;
  if (el.lensHint) {
    el.lensHint.textContent = state.lensMix
      ? 'ON — ChatGPT 🚀 낙관 기획자 · Claude 🧱 구현 현실주의자 · Gemini 😈 악마의 대변인. 반박 단계에서 정반대 관점으로 정면 충돌해요.'
      : 'OFF — 기본 역할 관점 그대로 반박해요 (관점 프리셋 미적용).';
  }
  const team = el.memberList ? el.memberList.closest('.team') : null;
  if (team) team.classList.toggle('lens-off', !state.lensMix);
}
/* 설정 카드의 실시간 예상 배지 — 반박 횟수 · 깊이 · 요약 압축 · 맥락 · 팀원 ON/OFF · 모델 변경 즉시 반영 */
function syncEstimate() {
  if (!el.estimateRow) return;
  const enabled = state.members.filter(m => m.enabled);
  if (!enabled.length) {
    el.estimateRow.textContent = '📊 켜져 있는 팀원이 없어 예상 비용을 계산할 수 없어요.';
    renderContextUsage(enabled);
    return;
  }
  const D = depthMode(state.depth);
  const r = computePlan(enabled, state.mode, { rebutCount: state.rebutCount, compress: state.summaryCompress });
  const label = state.mode === 'debate3' ? ` · 반박 ${state.rebutCount}회` : '';
  const ctxN = contextFilledCount(state.context);
  const ctxTokOnly = contextTokensFor(state.context);
  const attList = state.attachments || [];
  const attN = attachmentCountFor(attList);
  const attTok = attachmentTokensFor(attList);
  const ragDocs = attList.filter(a => a && a.rag && Number(a.rag.total) > 0 && (Number(a.rag.selectedCount) || 0) > 0).length;
  const memList = activeMemoryRefs();
  const memTok = memoryTokensFor(memList);
  el.estimateRow.innerHTML = `<span class="est-ico" aria-hidden="true">📊</span> 예상 <b>호출 ${r.calls}회</b> · 입력 <b>${fmtNum(r.inTok)} tok</b> · 출력 <b>~${fmtNum(r.outTok)} tok</b> · 1회 ≈ <b>${fmtKrwWon(r.usd * USD_KRW)}</b> <span class="est-sub">(${D.icon} ${D.name} · ${state.summaryCompress ? '요약 압축 ON' : '전문 전달'}${label}${ctxN ? ` · 🧷 맥락 ${ctxN}항목 +${fmtNum(ctxTokOnly)} tok` : ''}${attN ? ` · 📎 첨부 ${attN}개 +${fmtNum(attTok)} tok${ragDocs ? ` (🔎 긴 문서 ${ragDocs}개 핵심 구절 선별)` : ''}` : ''}${memList.length ? ` · 🧠 이전 결정 ${memList.length}건 +${fmtNum(memTok)} tok` : ''} · 🌐 웹검색 ${state.webSearch ? 'ON' : 'OFF'} · Gemini 무료 티어 ${state.geminiFreeTier ? 'ON' : 'OFF'})</span>`;
  el.estimateRow.title = '현재 켜진 팀원·모델·반박 횟수·깊이 모드·요약 압축·입력된 맥락·첨부 파일·참조한 이전 결정 기준 예상치예요. 입력 = 기본 지시문(팀원 700·PM 1,100) + 주제 + 이전 발언(전문 850토큰/건, 깊게 기준) + 맥락 + 첨부(문서 글자 수 ≈1.7자/토큰 · 긴 문서는 🔎 핵심 구절 선별분 · 이미지 1장 약 1,000토큰, 모델·해상도에 따라 약 250~1,600토큰) + 🧠 이전 결정 기억(발췌 글자 수 ≈1.7자/토큰, 건당 최대 1,000자·합계 3,000자). 출력 = 깊게 팀원 900·PM 1,900토큰(추정). 모델별 컨텍스트 창 대비 사용률은 아래 📏 모델별 컨텍스트 사용량 배너에 표시해요. 🧮 비용 계산기에서 깊게/빠르게·압축·반박 횟수 비교를 볼 수 있어요.';
  renderContextUsage(enabled);
}
/* ---------------- 이벤트 연결 ---------------- */
function bindEvents() {
  // 주제
  el.topicInput.addEventListener('input', () => {
    // 🧠 주제가 바뀌면 이전 결정 자동 추천을 다시 계산 · 🔎 긴 문서 선별 구절도 다시 계산
    refreshMemoryAuto();
    refreshAttachmentSelection();
  });
  el.exampleChips.addEventListener('click', e => {
    const btn = e.target.closest('.chip-btn');
    if (!btn) return;
    el.topicInput.value = btn.dataset.topic || '';
    el.topicInput.focus();
    refreshMemoryAuto();
    refreshAttachmentSelection();
  });

  // 🧠 이전 결정 참조 (v0.7) — 토글 · 칩 × 제외 · 직접 선택 모달
  if (el.memoryToggle) {
    el.memoryToggle.addEventListener('change', () => {
      if (state.running) { el.memoryToggle.checked = state.memoryEnabled !== false; return; }
      state.memoryEnabled = !!el.memoryToggle.checked;
      saveState();
      refreshMemoryAuto();
      syncEstimate();
      toast(state.memoryEnabled
        ? '🧠 이전 결정 참조 ON — 주제·맥락과 관련된 과거 회의 결정을 찾아 프롬프트에 넣어요'
        : '🧠 이전 결정 참조 OFF — 이번 주제만으로 진행해요', 2600);
    });
  }
  if (el.memoryChips) {
    el.memoryChips.addEventListener('click', e => {
      const btn = e.target.closest('[data-mem-remove]');
      if (!btn || btn.disabled) return;
      removeMemoryRef(btn.dataset.memRemove);
    });
  }
  if (el.btnPickMemory) el.btnPickMemory.addEventListener('click', openMemoryPicker);
  if (el.memoryModal) {
    el.memoryModal.addEventListener('click', e => { if (e.target === el.memoryModal) closeModal('memoryModal'); });
    if (el.memPickSearch) el.memPickSearch.addEventListener('input', renderMemoryPickerList);
    if (el.memPickList) {
      el.memPickList.addEventListener('change', e => {
        const t = e.target;
        if (!t || !t.matches || !t.matches('input[type="checkbox"]')) return;
        const item = t.closest('[data-mem-pick]');
        if (item) toggleMemoryPick(item.dataset.memPick);
      });
    }
    if (el.btnMemPickApply) el.btnMemPickApply.addEventListener('click', applyMemoryPick);
  }

  // 📎 파일·이미지 첨부 (버튼 · 드래그앤드롭 · 칩 제거)
  if (el.btnAttach && el.attachInput) {
    el.btnAttach.addEventListener('click', () => {
      if (state.running) return;
      if ((state.attachments || []).length >= ATTACH_MAX_FILES) {
        toast(`첨부는 최대 ${ATTACH_MAX_FILES}개까지 가능해요 — 기존 첨부를 제거하거나 새 회의를 시작해 주세요.`);
        return;
      }
      el.attachInput.click();
    });
    el.attachInput.addEventListener('change', () => {
      const files = el.attachInput.files ? Array.from(el.attachInput.files) : [];
      handleAttachFiles(files);
    });
  }
  if (el.attachChips) {
    el.attachChips.addEventListener('click', e => {
      const btn = e.target.closest('[data-att-remove]');
      if (!btn || btn.disabled) return;
      removeAttachment(btn.dataset.attRemove);
    });
  }
  const attachZone = el.attachBox ? el.attachBox.closest('.setup') : null;
  if (attachZone) {
    let dragDepth = 0;
    const hasFiles = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
    const hi = on => { if (el.attachBox) el.attachBox.classList.toggle('is-dragover', on); };
    attachZone.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; hi(true); });
    attachZone.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* noop */ } hi(true); });
    attachZone.addEventListener('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) hi(false); });
    attachZone.addEventListener('drop', e => {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth = 0; hi(false);
      if (state.running) { toast('회의가 진행 중일 때는 첨부를 바꿀 수 없어요.'); return; }
      handleAttachFiles(e.dataTransfer.files ? Array.from(e.dataTransfer.files) : []);
    });
  }

  // 🧠 답변 깊이 칩 (깊게 / 빠르게)
  if (el.depthChips) {
    el.depthChips.addEventListener('click', e => {
      const btn = e.target.closest('.depth-chip');
      if (!btn || btn.disabled) return;
      const next = DEPTH_MODES[btn.dataset.depth] ? btn.dataset.depth : 'deep';
      if (state.depth === next) return;
      state.depth = next;
      saveState();
      syncDepthUI();
      syncEstimate();
      if (!el.costModal.hidden) { if (el.costDepth) el.costDepth.value = state.depth; renderCost(); }
      toast(`답변 깊이: ${DEPTH_MODES[next].icon} ${DEPTH_MODES[next].name} — 팀원 ${DEPTH_MODES[next].teamChars} / PM ${DEPTH_MODES[next].pmChars}`, 2600);
    });
  }

  // 🧷 현실 맥락·제약·참고 자료 입력 → state.context + 예상 비용 갱신
  CONTEXT_FIELDS.forEach(f => {
    const inp = el['ctx' + f.key.charAt(0).toUpperCase() + f.key.slice(1)];
    if (!inp) return;
    inp.addEventListener('input', () => {
      state.context[f.key] = String(inp.value || '').slice(0, CTX_MAX[f.key]);
      debounceSave();
      updateCtxBadge();
      refreshMemoryAuto();
      refreshAttachmentSelection();
      syncEstimate();
    });
  });
  if (el.btnCtxClear) {
    el.btnCtxClear.addEventListener('click', () => {
      setContextInputs(null);
      debounceSave();
      toast('배경·제약·참고 자료를 비웠어요');
    });
  }

  // 진행 방식
  el.modeList.addEventListener('change', e => {
    const radio = e.target.closest('input[type="radio"]');
    if (!radio) return;
    state.mode = radio.value;
    saveState();
    syncRebutUI();
    syncEstimate();
    if (!el.costModal.hidden) { el.costMode.value = state.mode; renderCost(); }
  });

  // ⚔️ 반박·보완 횟수 칩 (1회 / 2회 / 3회)
  if (el.rebutChips) {
    el.rebutChips.addEventListener('click', e => {
      const btn = e.target.closest('.rebut-chip');
      if (!btn || btn.disabled) return;
      state.rebutCount = clampRebutt(btn.dataset.n);
      saveState();
      syncRebutUI();
      syncEstimate();
      if (!el.costModal.hidden) { el.costRebut.value = String(state.rebutCount); renderCost(); }
      if (state.mode === 'debate3') toast(`⚔️ 반박·보완 ${state.rebutCount}회로 설정했어요 — 예상 ${computePlan(state.members.filter(m => m.enabled), 'debate3', { rebutCount: state.rebutCount }).calls}회 호출`, 2200);
    });
  }

  // 🎭 관점 엇갈리게 배치 스위치
  if (el.lensToggle) {
    el.lensToggle.addEventListener('change', () => {
      state.lensMix = el.lensToggle.checked;
      saveState();
      syncLensUI();
    });
  }

  // 팀원 카드
  el.memberList.addEventListener('change', e => {
    const card = e.target.closest('.member');
    if (!card) return;
    const m = getMember(card.dataset.id);
    if (!m) return;
    if (e.target.classList.contains('m-enable')) {
      m.enabled = e.target.checked;
      card.classList.toggle('is-off', !m.enabled);
      saveState();
      updateRunButtons();
      syncEstimate();
      if (!el.costModal.hidden) renderCost();
    } else if (e.target.classList.contains('m-model')) {
      m.model = e.target.value;
      saveState();
      syncEstimate();
      if (!el.costModal.hidden) renderCost();
    } else if (e.target.classList.contains('m-lens')) {
      m.lens = LENSES[e.target.value] ? e.target.value : (DEFAULT_LENS[m.id] || 'optimist');
      saveState();
      const badge = card.querySelector('.lens-badge');
      if (badge) badge.textContent = `${getLens(m).icon} ${getLens(m).name}`;
      const desc = card.querySelector('[data-lens-desc]');
      if (desc) { desc.innerHTML = lensDescHtml(m); desc.title = getLens(m).desc; }
    } else if (e.target.classList.contains('m-role')) {
      m.role = e.target.value;
      saveState();
    } else if (e.target.classList.contains('m-sys')) {
      m.system = e.target.value;
      saveState();
    }
  });
  el.memberList.addEventListener('input', e => {
    const card = e.target.closest('.member');
    if (!card) return;
    const m = getMember(card.dataset.id);
    if (!m) return;
    if (e.target.classList.contains('m-role')) { m.role = e.target.value; debounceSave(); }
    else if (e.target.classList.contains('m-sys')) { m.system = e.target.value; debounceSave(); }
  });

  // 실행
  el.btnDemo.addEventListener('click', startDemo);
  el.btnReal.addEventListener('click', startReal);
  el.btnStop.addEventListener('click', () => {
    if (!state.running) return;
    state.abort = true;
    toast('회의를 중단하는 중...', 1200);
  });

  // 내보내기 / 초기화
  el.btnCopyMd.addEventListener('click', copyMarkdown);
  el.btnDownload.addEventListener('click', downloadMarkdown);
  el.btnReset.addEventListener('click', resetConversation);

  // 결론 카드 — 공유·내보내기(인쇄·노션·슬랙) / 섹션 복사 버튼 / 체크리스트(구버전 결론 카드)
  el.conclusionWrap.addEventListener('click', e => {
    const shareBtn = e.target.closest('[data-share]');
    if (shareBtn) { handleShareAction(shareBtn.dataset.share); return; }
    const memCont = e.target.closest('[data-act="continue-memory"]');
    if (memCont) { startNewFromDecision(state.activeRecordId); return; }
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) { copyConclusionSection(copyBtn.dataset.copy); return; }
    const btn = e.target.closest('.check-item');
    if (!btn) return;
    const i = parseInt(btn.dataset.ci, 10);
    if (!Number.isFinite(i)) return;
    if (state.checkedActions.has(i)) state.checkedActions.delete(i); else state.checkedActions.add(i);
    renderConclusion();
  });

  // 모달 열기/닫기
  el.btnApi.addEventListener('click', openApiModal);
  el.btnCost.addEventListener('click', openCostModal);
  document.querySelectorAll('.modal-close').forEach(btn => {
    btn.addEventListener('click', () => {
      const backdrop = btn.closest('.modal-backdrop');
      if (backdrop) closeModal(backdrop.id);
    });
  });
  [el.apiModal, el.costModal, el.printModal, el.copyFallbackModal].forEach(backdrop => {
    if (!backdrop) return;
    backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(backdrop.id); });
  });
  // ⚙️ v0.12 — 공유 옵션 모달 (만료 · 비밀번호 잠금 · 로컬 QR)
  if (el.shareOptionsModal) el.shareOptionsModal.addEventListener('click', e => { if (e.target === el.shareOptionsModal) closeModal('shareOptionsModal'); });
  if (el.shareExpChips) el.shareExpChips.addEventListener('click', e => { const b = e.target.closest('[data-exp]'); if (b) shareOptionsSetExp(b.dataset.exp); });
  if (el.btnShareOptCopy) el.btnShareOptCopy.addEventListener('click', shareOptionsCopy);
  if (el.btnShareOptQr) el.btnShareOptQr.addEventListener('click', shareOptionsQr);
  if (el.btnShareQrSave) el.btnShareQrSave.addEventListener('click', shareQrPngSave);
  if (el.btnSharePwdEye && el.sharePwdInput) el.btnSharePwdEye.addEventListener('click', () => { el.sharePwdInput.type = el.sharePwdInput.type === 'password' ? 'text' : 'password'; });
  // 📤 v0.10 — 인쇄 미리보기 실행 · 직접 복사 폴백 재시도
  if (el.btnPrintGo) el.btnPrintGo.addEventListener('click', printReportNow);
  if (el.btnCopyFallbackRetry) el.btnCopyFallbackRetry.addEventListener('click', retryCopyFallback);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (el.shareOptionsModal && !el.shareOptionsModal.hidden) { closeModal('shareOptionsModal'); return; }
    if (el.copyFallbackModal && !el.copyFallbackModal.hidden) { closeModal('copyFallbackModal'); return; }
    if (el.printModal && !el.printModal.hidden) { closeModal('printModal'); return; }
    if (!el.driveModal.hidden) { closeModal('driveModal'); return; }
    if (!el.historyBackdrop.hidden) { closeModal('historyBackdrop'); return; }
    if (el.memoryModal && !el.memoryModal.hidden) { closeModal('memoryModal'); return; }
    if (!el.apiModal.hidden) closeModal('apiModal');
    if (!el.costModal.hidden) closeModal('costModal');
  });

  // 📚 회의 기록 보관함
  el.btnHistory.addEventListener('click', openHistory);
  el.archiveSavedChip.addEventListener('click', openHistory);
  el.btnClearContinuation.addEventListener('click', () => {
    state.continuation = null;
    syncContinuationUI();
    toast('↩ 이어받기를 해제했어요');
  });
  el.historyBackdrop.addEventListener('click', e => { if (e.target === el.historyBackdrop) closeModal('historyBackdrop'); });
  el.histSearch.addEventListener('input', renderHistoryList);
  el.histModeFilter.addEventListener('change', renderHistoryList);
  el.histKindFilter.addEventListener('change', renderHistoryList);
  el.histSort.addEventListener('change', renderHistoryList);
  el.histList.addEventListener('click', onHistoryListClick);
  el.histAutoSaveDemo.addEventListener('change', () => {
    state.autoSaveDemo = !!el.histAutoSaveDemo.checked;
    saveState();
    renderHistoryList();
    toast(state.autoSaveDemo ? '데모 회의도 자동 저장해요 💾' : '데모 회의는 자동 저장하지 않아요 (실제 API 회의만 저장)');
  });
  el.btnBackupJson.addEventListener('click', downloadBackupJson);
  el.btnRestoreJson.addEventListener('click', () => { el.histRestoreFile.value = ''; el.histRestoreFile.click(); });
  el.histRestoreFile.addEventListener('change', () => {
    const f = el.histRestoreFile.files && el.histRestoreFile.files[0];
    if (f) restoreHistoryJson(f);
  });
  el.btnExportAllMd.addEventListener('click', downloadAllMarkdown);
  el.btnDriveSyncAll.addEventListener('click', driveSyncAll);

  // ☁️ Google 드라이브 설정
  el.btnDriveSettings.addEventListener('click', openDriveModal);
  el.driveModal.addEventListener('click', e => { if (e.target === el.driveModal) closeModal('driveModal'); });
  el.btnDriveGuide.addEventListener('click', () => { el.driveGuide.hidden = !el.driveGuide.hidden; });
  el.btnDriveSave.addEventListener('click', saveDriveSettings);
  el.btnDriveConnect.addEventListener('click', driveConnect);
  el.btnDriveDisconnect.addEventListener('click', driveDisconnect);
  // v0.9 — 사용자가 직접 누른 경우에만 OAuth 창 허용 (자동 경로는 절대 열지 않음)
  if (el.btnDriveQuickReconnect) el.btnDriveQuickReconnect.addEventListener('click', driveQuickAction);
  if (el.btnDrivePendingSync) el.btnDrivePendingSync.addEventListener('click', () => driveSyncPending({ skipConnect: false }));
  if (el.btnDrivePendingModal) el.btnDrivePendingModal.addEventListener('click', () => driveSyncPending({ skipConnect: false }));
  if (el.driveTopChip) el.driveTopChip.addEventListener('click', onDriveTopChipClick);
  el.driveAutoToggle.addEventListener('change', () => {
    drive.autoSave = !!el.driveAutoToggle.checked;
    saveDriveConfig();
    updateDriveStatusUI();
  });
  el.driveFormatList.addEventListener('change', () => {
    readDriveForm();
    saveDriveConfig();
    updateDriveStatusUI();
  });

  // API 설정 모달 내부
  document.querySelectorAll('#apiModal .key-eye').forEach(btn => {
    btn.addEventListener('click', () => {
      const inp = btn.closest('.key-row').querySelector('.key-input');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });
  document.querySelectorAll('#apiModal .key-clear').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.key-row');
      const p = row.dataset.provider;
      row.querySelector('.key-input').value = '';
      state.keys[p] = '';
      saveState();
      updateKeyStatusText(row);
      renderKeyStatus();
      updateRunButtons();
      toast(`${PROVIDER_LABEL[p]} 키를 삭제했어요.`);
    });
  });
  el.freeTierToggle.addEventListener('change', () => {
    state.geminiFreeTier = el.freeTierToggle.checked;
    saveState();
    if (!el.costModal.hidden) { el.costFreeTier.checked = state.geminiFreeTier; renderCost(); }
  });
  el.btnApiSave.addEventListener('click', saveApiSettings);
  el.btnProxyDefault.addEventListener('click', restoreDefaultProxy);
  document.querySelectorAll('#apiModal .key-test').forEach(btn => {
    btn.addEventListener('click', () => testProviderConnection(btn.closest('.key-row')));
  });

  // 비용 계산기
  el.costMode.addEventListener('change', renderCost);
  el.costPerDay.addEventListener('input', renderCost);
  el.costRate.addEventListener('input', renderCost);
  if (el.costDepth) {
    el.costDepth.addEventListener('change', () => {
      state.depth = DEPTH_MODES[el.costDepth.value] ? el.costDepth.value : 'deep';
      saveState();
      syncDepthUI();
      syncEstimate();
      renderCost();
    });
  }
  el.costFreeTier.addEventListener('change', () => {
    state.geminiFreeTier = el.costFreeTier.checked;
    saveState();
    syncEstimate();
    renderCost();
  });
  el.costCompress.addEventListener('change', () => {
    state.summaryCompress = el.costCompress.checked;
    saveState();
    syncCompressUI();
    syncEstimate();
    renderCost();
  });
  if (el.costRebut) {
    el.costRebut.addEventListener('change', () => {
      state.rebutCount = clampRebutt(el.costRebut.value);
      saveState();
      syncRebutUI();
      syncEstimate();
      renderCost();
    });
  }

  // 🗜 라운드 요약 압축 스위치
  el.compressToggle.addEventListener('change', () => {
    state.summaryCompress = el.compressToggle.checked;
    saveState();
    syncCompressUI();
    syncEstimate();
    if (!el.costModal.hidden) { el.costCompress.checked = state.summaryCompress; renderCost(); }
    updateUsageBadge();
  });

  // 🌐 실시간 웹검색 스위치 (설정 카드 · 비용 계산기 공용)
  if (el.webSearchToggle) {
    el.webSearchToggle.addEventListener('change', () => {
      state.webSearch = el.webSearchToggle.checked;
      saveState();
      syncWebSearchUI();
      syncEstimate();
      if (!el.costModal.hidden) { if (el.costWebSearchToggle) el.costWebSearchToggle.checked = state.webSearch; renderCost(); }
      toast(state.webSearch
        ? '🌐 웹검색 ON — Gemini가 Google 검색으로 확인한 출처를 말풍선·결론에 붙여요'
        : '🌐 웹검색 OFF — 모델 지식만으로 답해요 (출처 없음)', 2600);
    });
  }
  if (el.costWebSearchToggle) {
    el.costWebSearchToggle.addEventListener('change', () => {
      state.webSearch = el.costWebSearchToggle.checked;
      saveState();
      syncWebSearchUI();
      syncEstimate();
      renderCost();
    });
  }
}
/* 압축 스위치·힌트·계산기 토글을 현재 상태에 맞춤 */
function syncCompressUI() {
  if (el.compressToggle) el.compressToggle.checked = !!state.summaryCompress;
  if (el.costCompress) el.costCompress.checked = !!state.summaryCompress;
  if (el.compressHint) {
    el.compressHint.textContent = state.summaryCompress
      ? 'ON — 이전 발언을 핵심 주장·수치·근거·반박 대상만 남겨 700~900자로 압축해 전달해요 (깊게 모드 기준 입력 토큰 약 41% 절감).'
      : 'OFF (기본·추천) — 이전 발언 전문을 그대로 전달해 논리·수치·근거가 사라지지 않아요.';
  }
  const strip = el.usageStrip;
  if (strip) strip.classList.toggle('is-off', !state.summaryCompress);
  syncDepthUI();
}

/* ---------------- 초기화 ---------------- */
function init() {
  cacheDom();
  // 🔗 v0.11 — #share= 해시가 있으면 읽기 전용 공유 뷰어로 분기 (저장소·API 키·드라이브 미접촉)
  const shareTok = parseShareHash(shareLocation() ? shareLocation().hash : '');
  if (shareTok) { initShareViewer(shareTok); return; }
  loadState();
  loadDriveConfig();
  // 주제 초기값 (비어 있으면 기본 예시)
  if (!el.topicInput.value.trim()) el.topicInput.value = DEFAULT_TOPIC;
  renderMembers();
  renderKeyStatus();
  updateRoomModeLabel();
  syncRebutUI();
  syncLensUI();
  syncCompressUI();
  syncWebSearchUI();
  // 🧷 저장된 배경·제약·참고 자료를 입력 칸에 채움 (문서가 아직 없으면 비어 있음)
  CONTEXT_FIELDS.forEach(f => {
    const inp = el['ctx' + f.key.charAt(0).toUpperCase() + f.key.slice(1)];
    if (inp) inp.value = state.context[f.key] || '';
  });
  updateCtxBadge();
  renderAttachments();
  refreshMemoryAuto();
  syncEstimate();
  syncContinuationUI();
  syncDriveForm();
  updateDriveStatusUI();
  syncHistoryOptions();
  renderTimeline();
  renderConclusion();
  updateRunButtons();
  bindEvents();
  historyInit();
}

/* 검증·디버그용 읽기 핸들 (같은 페이지 안에서만 보임) */
window.__aiTeamRoom = { state, history, drive, historyReload, renderHistoryList, uploadRecordToDrive, markdownForRecord, openHistory, openDriveModal,
  driveConnect, driveDisconnect, driveSyncAll, driveSyncPending, drivePendingRecords, drivePendingCount, driveTopChipState, driveCurrentIssue, driveQuickAction, onDriveTopChipClick, driveEnsureToken, requestDriveToken, shouldAutoUploadDrive, driveIsConnected, driveBadgeHtml, driveRecordErrorInfo, classifyDriveAuthError, driveErrorKind, driveFailInfo, driveSetFailure, driveClearFailure, updateDriveStatusUI, DRIVE_FAIL,
  depthMode, buildMemberPrompt, buildPmPrompt, buildSystemPrompt, summarizeForPrompt, parsePmResponse, computePlan, mdToHtml, runDemo, renderConclusion, syncEstimate, readContextFromInputs, setContextInputs, syncDepthUI,
  parseGroundingMetadata, sanitizeSources, collectSources, sourcesChipsHtml, webResearchBlock, webSearchPlanStats, webSearchCostHtml, syncWebSearchUI, callGeminiModel, callGemini, askModel, realSpeak, realSummary, buildHistoryRecord, normalizeImportedRecord, buildMarkdown,
  handleAttachFiles, removeAttachment, clearAttachments, renderAttachments, validateAttachmentFile, applyAttachmentTextLimits, attachmentTextBlock, attachmentImageNote, attachmentPayloadBytes, attachmentImagesFor, buildOpenAIUserContent, buildAnthropicUserContent, buildGeminiUserParts, attachmentForRecord, normalizeAttachmentRecord, attachmentTokensFor, computeResizedDimensions, runAttachments, snapshotAttachmentsForRun, isImageRejectedDetail, extractPdfTextFromDoc, callOpenAI, callAnthropic, openRecordFromHistory, restoreHistoryJson, buildMarkdownFromData,
  recommendMeetings, activeMemoryRefs, refreshMemoryAuto, renderMemoryUI, memoryBlockFor, memoryBlock, runMemoryRefs, memoryOutcomeOf, memoryRefsForRecord, memoryTokensFor, conclusionMemoryHtml, startNewFromDecision, openMemoryPicker, renderMemoryPickerList, toggleMemoryPick, applyMemoryPick, removeMemoryRef, setMemoryEnabled: (v) => { state.memoryEnabled = !!v; saveState(); refreshMemoryAuto(); syncEstimate(); },
  chunkDocumentText, ragTokenCounts, ragIndexChunks, ragScoreChunks, ragChunkLabel, selectRagChunks, ragQueryText, refreshAttachmentSelection, ragPreviewText, ensureRagChunks, ragClipAtBoundary,
  attachmentDocTokensFor, attachmentImageTokensFor, topicTokensFor, contextWindowFor, contextUsagePercent, contextUsageBand, fmtContextPct, contextUsageSummary, contextUsageHtml, contextUsageNoteHtml, renderContextUsage, CONTEXT_WINDOWS, CONTEXT_WINDOW_DEFAULT,
  shareDataFromState, shareParticipantsText, attShareMeta, nextActionsFor, mdTableFromData, mdToNotion, buildNotionMarkdown, escSlack, mdInlineToSlack, mdBlockToSlack, buildSlackText, buildPrintReportHtml, syncPrintArea, legacyCopyText, openCopyFallback, retryCopyFallback, copyShareText, shareNotionCopy, shareSlackCopy, sharePrintPreview, printReportNow, handleShareAction, shareBarHtml, SHARE_LIMITS,
  isNumericCell, tdNumClass, utf8ToBytes, utf8FromBytes, bytesToB64Url, b64UrlToBytes, deflateRawSupported, encodeShareToken, decodeShareToken, sharePayloadFromData, shareDataFromPayload, shareBaseUrl, buildShareUrl, parseShareHash, buildShareLinkForData, shareLinkCopy, buildWordDocHtml, wordFileNameFor, shareWordSave, initShareViewer, initShareViewerFromHash, shareViewerOpenRoom, shareViewerClearHash, getShareViewerData: () => shareViewerData, WORD_DOC_CSS,
  SHARE_EXP_OPTIONS, SHARE_CRYPTO, QR_MAX_BYTES, shareExpMsFor, shareExpLabelFor, formatShareExpiry, isShareExpired, shareLinkOptionSummary, sharePayloadForLink,
  shareCryptoSupported, shareRandomBytes, deriveShareKey, encodeEncryptedShareToken, parseEncryptedShareContainer, decodeEncryptedShareToken,
  qrRawDataModules, qrDataCodewords, qrByteCapacity, qrAlignPositions, qrEncodeBytes, qrEncodeText, drawQrToCanvas, qrPngFileName,
  shareOptState, shareOptionsOpen, shareOptionsSetExp, shareOptionsReadUi, shareOptionsValidate, shareOptionsCopy, shareOptionsQr, shareQrPngSave,
  shareViewerState, shareViewerUnlock, shareViewerShowExpired: (e) => shareViewerShowExpired(e) };



if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
