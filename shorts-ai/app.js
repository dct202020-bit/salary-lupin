/* 컷플로우 CutFlow — AI 숏폼 편집 웹 시안 (가칭) */
(function () {
  'use strict';

  // ============================================================
  //  Helpers
  // ============================================================
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const W = 1080, H = 1920;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const round = (v, d = 2) => Math.round(v * Math.pow(10, d)) / Math.pow(10, d);
  const lerp = (a, b, t) => a + (b - a) * t;
  const uid = () => Math.random().toString(36).slice(2, 9);
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeInOut = (t) => { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const stripStars = (s) => (s || '').replace(/\*/g, '');
  const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (sec) => {
    sec = Math.max(0, sec || 0);
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  };
  function seeded(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function hexToRgb(h) {
    h = String(h || '#000').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(c1, c2, t) {
    const a = hexToRgb(c1), b = hexToRgb(c2); t = clamp(t, 0, 1);
    return 'rgb(' + Math.round(lerp(a[0], b[0], t)) + ',' + Math.round(lerp(a[1], b[1], t)) + ',' + Math.round(lerp(a[2], b[2], t)) + ')';
  }
  function rgba(hex, a) { const c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  let toastTimer = null;
  function toast(msg, ms = 2600) {
    const el = $('#toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  if (window.CanvasRenderingContext2D && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
      r = Array.isArray(r) ? r[0] : Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2);
      this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
    };
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function circle(ctx, x, y, r, fill, stroke, lw) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }
  function fillRRect(ctx, x, y, w, h, r, fill, stroke, lw) {
    roundRect(ctx, x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  const FONT_SANS = '"Pretendard Variable", Pretendard, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const FONT_SERIF = '"Nanum Myeongjo", "Noto Serif KR", Batang, serif';

  // ============================================================
  //  Config
  // ============================================================
  const STYLES = {
    vlog: {
      id: 'vlog', emoji: '⚡', name: '빠른 브이로그', desc: '짧고 경쾌한 컷컷컷 리듬. 컷·슬라이드 전환과 줌 모션 위주.',
      bpm: 128, minCut: 1.0, maxCut: 2.2, beatPattern: [3, 4, 3, 5, 4, 3, 5, 4],
      transitions: ['slide', 'cut', 'zoom', 'cut', 'slide'],
      motions: ['zoomIn', 'panLeft', 'zoomOut', 'panRight'],
      subPreset: 'shorts', mood: 'pop', accent: '#FFD84D',
      samples: [
        '오늘의 *브이로그* 시작!', '첫 장면 *보세요*', '다음 *장면*으로', '잠깐 *멈춰* 볼까요',
        '여기 *포인트*예요', '이 장면 *담아요*', '다음으로 *이어져요*', '오늘은 *여기까지*'
      ]
    },
    daily: {
      id: 'daily', emoji: '🌇', name: '감성 일상', desc: '여유로운 2.2~3.6초 컷. 페이드 전환과 잔잔한 켄번즈.',
      bpm: 84, minCut: 2.2, maxCut: 3.6, beatPattern: [4, 3, 4, 5, 3, 5, 4, 4],
      transitions: ['fade', 'zoom', 'fade', 'fade', 'fade'],
      motions: ['zoomIn', 'panUp', 'zoomOut', 'panRight'],
      subPreset: 'serif', mood: 'calm', accent: '#FFB86B',
      samples: [
        '오늘의 *한 장면*', '조용한 *순간*', '빛이 *머문* 자리', '천천히 *지나가는* 오후',
        '마음이 *머무는* 곳', '오늘도 *수고했어요*', '조용히 *여기까지*', '오늘의 *기억*을 남기며'
      ]
    },
    info: {
      id: 'info', emoji: '📌', name: '정보/리뷰 쇼츠', desc: '핵심만 빠르게. 줌인·슬라이드와 큰 네온 박스 자막.',
      bpm: 112, minCut: 1.6, maxCut: 2.8, beatPattern: [4, 3, 4, 4, 5, 3, 4, 4],
      transitions: ['zoom', 'slide', 'cut', 'zoom', 'slide'],
      motions: ['zoomIn', 'panRight', 'zoomOut', 'panLeft'],
      subPreset: 'neon', mood: 'pop', accent: '#22D3EE',
      samples: [
        '오늘 *내용* 정리합니다', '첫 번째 *포인트*', '이 장면 *확인*하세요', '다음 *체크포인트*',
        '핵심은 *이 장면*', '다시 볼 *포인트*', '저장해 두면 *편해요*', '여기까지 *정리*였습니다'
      ]
    }
  };

  const SUBS = {
    shorts: { pv: 'p-shorts', name: '쇼츠 강조형', weight: 900, size: 88, maxW: 0.84, lh: 1.14, stroke: 0.24 },
    minimal: { pv: 'p-minimal', name: '미니멀 흰글씨', weight: 600, size: 66, maxW: 0.8, lh: 1.3 },
    neon: { pv: 'p-neon', name: '네온 박스', weight: 800, size: 74, maxW: 0.76, lh: 1.22 },
    serif: { pv: 'p-serif', name: '감성 명조', weight: 700, size: 74, maxW: 0.8, lh: 1.35, serif: true }
  };
  const PRESET_PREVIEW = {
    shorts: '쇼츠 <b>강조</b>', minimal: '미니멀 흰글씨', neon: '<span>네온 <b>박스</b></span>', serif: '감성 명조'
  };
  // v0.8 — 키네틱 자막 애니메이션 프리셋 (미리보기 캔버스 + WebM 녹화 동일 경로)
  const SUB_ANIM = {
    fade: { id: 'fade', label: '기본(fade)', short: '기본', icon: '✨', desc: '기존과 같은 부드러운 페이드 인/아웃' },
    pop: { id: 'pop', label: '팝(pop)', short: '팝', icon: '🎈', desc: '자막 등장 시 탄력 있게 확대(오버슈트) 후 안착' },
    slide: { id: 'slide', label: '슬라이드업(slide)', short: '슬라이드', icon: '⬆', desc: '아래에서 부드럽게 올라오며 페이드인' },
    type: { id: 'type', label: '타이핑(type)', short: '타이핑', icon: '⌨', desc: '글자가 순차적으로 타자처럼 나타남' },
    karaoke: { id: 'karaoke', label: '단어 강조(karaoke)', short: '단어강조', icon: '🎤', desc: '컷 진행률에 따라 현재 어절에 강조색 하이라이트 박스·색상 이동' },
    // v0.13.0 — 키네틱 자막 3종 추가(총 8종)
    bounce: { id: 'bounce', label: '바운스(bounce)', short: '바운스', icon: '🏀', desc: '등장하며 통통 튀어 오르고, 컷 중반 강조 구간에서 가볍게 한 번 더 튀는 탄성 점프' },
    glow: { id: 'glow', label: '글로우(glow)', short: '글로우', icon: '🌟', desc: '강조색 발광(shadowBlur·다중 스트로크)이 은은하게 맥동하는 글로우 효과' },
    word: { id: 'word', label: '워드 컷(word)', short: '워드컷', icon: '🔤', desc: '한 단어(어절)씩 화면에 큼직하게 단독 표시 — 컷 진행률에 맞춰 단어가 바뀌고 등장 순간 살짝 스케일 펀치' }
  };
  const SUB_ANIM_IDS = ['fade', 'pop', 'slide', 'type', 'karaoke', 'bounce', 'glow', 'word'];
  const SAFE_ZONE_IDS = ['off', 'shorts', 'reels', 'tiktok'];
  // v0.8 — 9:16 안전 영역 가이드 (1080×1920 기준)
  // 2026-12 공개된 플랫폼 세로 영상 안전 영역 수치(광고 기준, 보수적)를 따름:
  //  Shorts: 상단 15%(288) · 하단 35%(672) · 우측 192px / Reels: 상단 14%(269) · 하단 35%(672) · 좌우 6%
  //  TikTok: 상단 12.5%(240) · 하단 34.375%(660) · 좌우 120px · 우측 버튼 열(44%~66% 높이)
  const SAFE_ZONES = {
    off: { id: 'off', label: '끄기', short: '끄기', top: 0, bottom: 0, rightX: W, note: '', rects: [] },
    shorts: {
      id: 'shorts', label: 'YouTube Shorts', short: 'Shorts', top: 288, bottom: 672, rightX: 888,
      note: '상단 15% · 하단 35% · 우측 버튼 192px (광고 안전 영역 기준)',
      rects: [
        { id: 'top', short: '상단 헤더', label: '상단 상태·헤더 (0–288px)', x: 0, y: 0, w: W, h: 288 },
        { id: 'bottom', short: '하단 제목·오디오', label: '하단 제목·채널·오디오·내비 (1248–1920px)', x: 0, y: H - 672, w: W, h: 672 },
        { id: 'right', short: '우측 버튼', label: '우측 좋아요·댓글·공유 버튼 (x 888–1080)', x: 888, y: 700, w: 192, h: 548 }
      ]
    },
    reels: {
      id: 'reels', label: 'Instagram Reels', short: 'Reels', top: 269, bottom: 672, rightX: 820,
      note: '상단 14% · 하단 35% · 좌우 6% · 우측 버튼 열 (광고 안전 영역 기준)',
      rects: [
        { id: 'top', short: '상단 헤더', label: '상단 Reels 헤더·상태바 (0–269px)', x: 0, y: 0, w: W, h: 269 },
        { id: 'bottom', short: '하단 캡션·오디오', label: '하단 캡션·계정·오디오·내비 (1248–1920px)', x: 0, y: H - 672, w: W, h: 672 },
        { id: 'right', short: '우측 버튼', label: '우측 좋아요·댓글·공유 버튼 (x 820–1080)', x: 820, y: 800, w: 260, h: 448 }
      ]
    },
    tiktok: {
      id: 'tiktok', label: 'TikTok', short: 'TikTok', top: 240, bottom: 660, rightX: 780,
      note: '상단 12.5% · 하단 34.375% · 좌우 120px · 우측 버튼 열 (광고 안전 영역 기준)',
      rects: [
        { id: 'top', short: '상단 탭', label: '상단 Following·For You 탭·검색 (0–240px)', x: 0, y: 0, w: W, h: 240 },
        { id: 'bottom', short: '하단 캡션·오디오', label: '하단 캡션·계정·오디오·내비 (1260–1920px)', x: 0, y: H - 660, w: W, h: 660 },
        { id: 'right', short: '우측 버튼', label: '우측 프로필·좋아요·댓글·공유 (x 780–1080)', x: 780, y: 840, w: 300, h: 420 }
      ]
    }
  };
  const SAFE_CHIP_MSG = { top: '⚠ 상단 UI 겹침 주의', bottom: '⚠ 하단 UI 겹침 주의', right: '⚠ 우측 버튼 겹침 주의' };
  // v0.6 — 자연스러운 컷 전환 프리셋 (자동 자연 전환이 기본)
  const TRANS_LABEL = {
    auto: '✨ 자동 자연 전환 (기본)',
    dissolve: '크로스 디졸브 (프레임 블렌딩)',
    dip: '부드러운 페이드 (블랙)',
    softzoom: '소프트 줌 디졸브',
    slide: '슬라이드',
    cut: '하드컷 (전환 없음)'
  };
  const TRANS_TYPES = ['auto', 'dissolve', 'dip', 'softzoom', 'slide', 'cut'];
  const TRANS_SHORT = { auto: '자동 자연 전환', dissolve: '크로스 디졸브', dip: '블랙 페이드', dipwhite: '화이트 페이드', softzoom: '소프트 줌 디졸브', slide: '슬라이드', cut: '하드컷' };
  const TRANS_ICON = { auto: '✨', dissolve: '🌫', dip: '⬛', dipwhite: '⬜', softzoom: '🔍', slide: '➡', cut: '✂' };
  const TRANS_DUR_CHOICES = [0.25, 0.4, 0.6];
  const TRANS_LS = 'cutflow_transition_v1', TRANS_DUR_LS = 'cutflow_trans_dur_v1';
  const MOTION_LABEL = { none: '없음 (고정)', zoomIn: '줌인', zoomOut: '줌아웃', panLeft: '팬 왼쪽', panRight: '팬 오른쪽', panUp: '팬 위로', panDown: '팬 아래로', punch: '다이나믹 펀치(punch)' };

  // ============================================================
  //  v0.13.0 — 컷별 프레이밍(확대 배율·초점) + Ken Burns 모션 확장
  //  · cut.framing = { scale: 100~150%, focusX: 0~100%, focusY: 0~100% } (기본 100/50/50)
  //  · 기존 cut.motion(none/zoomIn/zoomOut/panLeft/panRight/panUp/panDown)과 하위 호환 + punch 추가
  //  · 모션 진행률과 합성한 뒤 가장자리 안전 범위(overscan)로 클램프해 검은 여백 0
  // ============================================================
  const MOTION_IDS = ['none', 'zoomIn', 'zoomOut', 'panRight', 'panLeft', 'panDown', 'panUp', 'punch'];
  const MOTION_ALIASES = {
    static: 'none', fixed: 'none', none: 'none',
    'zoom-in': 'zoomIn', zoomIn: 'zoomIn', 'zoom-out': 'zoomOut', zoomOut: 'zoomOut',
    'pan-right': 'panRight', panRight: 'panRight', 'pan-left': 'panLeft', panLeft: 'panLeft',
    'pan-down': 'panDown', panDown: 'panDown', 'pan-up': 'panUp', panUp: 'panUp', punch: 'punch'
  };
  const MOTION_PRESET_LABEL = {
    none: '고정 (static)', zoomIn: '줌 인 (zoom-in)', zoomOut: '줌 아웃 (zoom-out)',
    panRight: '좌→우 패닝 (pan-right)', panLeft: '우→좌 패닝 (pan-left)',
    panDown: '상→하 패닝 (pan-down)', panUp: '하→상 패닝 (pan-up)', punch: '다이나믹 펀치 (punch)'
  };
  const FRAMING_RANGE = { scale: [100, 150], focusX: [0, 100], focusY: [0, 100] };
  function defaultFraming() { return { scale: 100, focusX: 50, focusY: 50 }; }
  function normalizeMotionId(v) {
    if (v == null || v === '') return 'none';
    const k = String(v).trim();
    return MOTION_ALIASES[k] || 'none';
  }
  // 구버전 컷(cut.framing 없음)·잘못된 값은 기본값 100% · 초점 50%/50%로 폴백
  function normalizeFraming(raw) {
    const f = defaultFraming();
    if (!raw || typeof raw !== 'object') return f;
    const num = (v, dflt) => { const n = Number(v); return (v == null || v === '' || isNaN(n)) ? dflt : n; };
    f.scale = Math.round(clamp(num(raw.scale, 100), FRAMING_RANGE.scale[0], FRAMING_RANGE.scale[1]));
    f.focusX = Math.round(clamp(num(raw.focusX, 50), FRAMING_RANGE.focusX[0], FRAMING_RANGE.focusX[1]));
    f.focusY = Math.round(clamp(num(raw.focusY, 50), FRAMING_RANGE.focusY[0], FRAMING_RANGE.focusY[1]));
    return f;
  }
  function normalizeCutFraming(cut) {
    if (!cut || typeof cut !== 'object') return cut;
    if (cut.motion != null && cut.motion !== '') cut.motion = normalizeMotionId(cut.motion);
    cut.framing = normalizeFraming(cut.framing);
    return cut;
  }
  function framingIsDefault(f) { const n = normalizeFraming(f); return n.scale === 100 && n.focusX === 50 && n.focusY === 50; }
  function framingMotionForCut(cut) {
    const media = cut ? getMedia(cut.mediaId) : null;
    const isVid = !!(media && media.isVideo);
    return cut && cut.motion ? normalizeMotionId(cut.motion) : (isVid ? 'none' : 'zoomIn');
  }
  function framingSummary(cut) {
    if (!cut) return '선택 컷 없음';
    const f = normalizeFraming(cut.framing);
    const m = framingMotionForCut(cut);
    return '컷 #' + ((selectedCutIdx >= 0 && state.cuts[selectedCutIdx] === cut) ? selectedCutIdx + 1 : 1) + ' · ' + String(MOTION_PRESET_LABEL[m] || m).split(' (')[0] + ' · ' + f.scale + '% · 초점 ' + f.focusX + '%/' + f.focusY + '%';
  }

  // ============================================================
  //  v0.11.0 — 오디오 믹싱 (BGM 오토 더킹 · 컷별 원본 볼륨/페이드 · 합성 SFX 팩)
  //  외부 음원·유료 API 없이 Web Audio API로만 합성 (저작권 걱정 0 · 0원)
  // ============================================================
  const DUCK_STRENGTHS = { weak: { label: '약', db: -6 }, mid: { label: '중', db: -10 }, strong: { label: '강', db: -14 } };
  const DUCK_STRENGTH_IDS = ['weak', 'mid', 'strong'];
  const DUCK_ATTACK_SEC = 0.12, DUCK_RELEASE_SEC = 0.35;
  const CUT_VOL_MAX = 1.5;
  const CUT_FADE_CHOICES = [0, 0.2, 0.4];
  const SFX_IDS = ['none', 'whoosh', 'pop', 'ding', 'click', 'rim'];
  const SFX_LABELS = { none: '없음', whoosh: '휙 (Whoosh)', pop: '팝 (Pop)', ding: '팅 (Ding)', click: '클릭 (Click)', rim: '드럼 림 (Hit)' };

  // ============================================================
  //  State
  // ============================================================
  const state = {
    media: [], cuts: [], style: 'vlog', projectName: '',
    playing: false, time: 0, playWallStart: 0, playTimeStart: 0, lastCutKey: null,
    subPreset: 'shorts', subPos: 'bottom', subSize: 1, accent: '#FFD84D', subsOn: true,
    subAnim: 'fade', subAutoHl: false, safeZone: 'off',
    voiceURI: '', ttsRate: 1, ttsPitch: 1, ttsOn: true,
    mood: 'pop', bgmVol: 0.5,
    duckOn: true, duckStrength: 'mid',
    grade: defaultGrade(), gradeScope: 'all',
    editMode: 'story', storyboard: null, viewMode: 'cuts',
    transition: 'auto', transDur: 0.4,
    storyBeats: [], storyTpl: '',
    exporting: false
  };
  // v0.9 스튜디오 UI 상태 (레이아웃 전용 — 스냅샷·저장 대상 아님)
  const STUDIO_TABS = {
    media: { title: '미디어' }, story: { title: '스토리' }, cuts: { title: '컷 편집' }, subs: { title: '자막' }, audio: { title: '오디오' }
  };
  let studioTab = 'media';
  let selectedCutIdx = -1;
  let tlPps = 40;
  let lastSafePlatform = 'shorts';
  let resizeTlTmr = 0;
  const getMedia = (id) => state.media.find((m) => m.id === id);
  const cutStart = (i) => { let s = 0; for (let k = 0; k < i; k++) s += state.cuts[k].duration; return s; };
  const totalDuration = () => state.cuts.reduce((a, c) => a + c.duration, 0);
  function findCutIndexAt(time) {
    const cuts = state.cuts; if (!cuts.length) return -1;
    let acc = 0;
    for (let i = 0; i < cuts.length; i++) { if (time < acc + cuts[i].duration || i === cuts.length - 1) return i; acc += cuts[i].duration; }
    return cuts.length - 1;
  }

  // ---- v0.11.0 오디오 믹싱 헬퍼 ----
  function duckStrengthId(id) { return DUCK_STRENGTH_IDS.indexOf(id) >= 0 ? id : 'mid'; }
  function duckGainDb(strength) { return (DUCK_STRENGTHS[duckStrengthId(strength)] || DUCK_STRENGTHS.mid).db; }
  function duckFactor(strength) { return Math.pow(10, duckGainDb(strength) / 20); }
  // 구버전 컷(필드 없음)·잘못된 값은 기본값(볼륨 100% · 음소거 아님 · 페이드 없음 · 효과음 없음)으로 폴백
  function normalizeCutAudio(cut) {
    if (!cut || typeof cut !== 'object') return cut;
    const v = Number(cut.vol);
    cut.vol = (cut.vol == null || isNaN(v)) ? 1 : clamp(v, 0, CUT_VOL_MAX);
    cut.muted = cut.muted === true;
    const fi = Number(cut.fadeIn), fo = Number(cut.fadeOut);
    cut.fadeIn = CUT_FADE_CHOICES.indexOf(fi) >= 0 ? fi : 0;
    cut.fadeOut = CUT_FADE_CHOICES.indexOf(fo) >= 0 ? fo : 0;
    cut.sfx = SFX_IDS.indexOf(cut.sfx) >= 0 ? cut.sfx : 'none';
    return cut;
  }
  function cutVolValue(cut) {
    if (!cut) return 1;
    if (cut.muted === true) return 0;
    const v = Number(cut.vol);
    return (cut.vol == null || isNaN(v)) ? 1 : clamp(v, 0, CUT_VOL_MAX);
  }
  function cutAudioParams(cut) {
    const c = cut || {};
    const dur = Number(c.duration) || 0;
    let fi = CUT_FADE_CHOICES.indexOf(Number(c.fadeIn)) >= 0 ? Number(c.fadeIn) : 0;
    let fo = CUT_FADE_CHOICES.indexOf(Number(c.fadeOut)) >= 0 ? Number(c.fadeOut) : 0;
    if (dur > 0) { const half = dur / 2; fi = Math.min(fi, half); fo = Math.min(fo, half); }
    return { vol: cutVolValue(c), fadeIn: fi, fadeOut: fo, muted: c.muted === true, sfx: SFX_IDS.indexOf(c.sfx) >= 0 ? c.sfx : 'none' };
  }
  function cutHasOriginalAudio(cut) {
    const m = cut ? getMedia(cut.mediaId) : null;
    return !!(m && m.kind === 'video' && m.el && cutVolValue(cut) > 0);
  }
  function cutHasSubtitle(cut) {
    return !!(cut && state.subsOn !== false && stripStars(cut.text || '').trim());
  }
  function cutDuckTrigger(cut) { return !cut ? false : (cutHasOriginalAudio(cut) || cutHasSubtitle(cut)); }
  function isDuckActiveAt(t) {
    if (!state.duckOn || state.mood === 'off') return false;
    const idx = findCutIndexAt(t); if (idx < 0) return false;
    return cutDuckTrigger(state.cuts[idx]);
  }
  function projectHasAnyAudio() {
    return state.mood !== 'off' || state.media.some((m) => m.kind === 'video' && m.el) || state.cuts.some((c) => c && c.sfx && c.sfx !== 'none');
  }

  // ============================================================
  //  v0.12.0 — 색보정 · 필터 프리셋 · 비네트
  //  · 원클릭 프리셋 6종 + 세부 슬라이더(밝기·대비·채도·색온도·비네트)
  //  · 영상·사진 레이어에만 ctx.filter 적용(자막·브랜드·안전 영역에는 미적용)
  //  · 전역(state.grade) + 컷별 오버라이드(cut.grade, 있으면 우선)
  // ============================================================
  const GRADE_PRESETS = {
    none:   { label: '원본',   en: 'None',   brightness: 0,  contrast: 0,  saturation: 0,    warmth: 0,   vignette: 0 },
    vivid:  { label: '선명함', en: 'Vivid',  brightness: 4,  contrast: 14, saturation: 26,   warmth: 0,   vignette: 12 },
    warm:   { label: '따뜻함', en: 'Warm',   brightness: 4,  contrast: 6,  saturation: 12,   warmth: 24,  vignette: 14 },
    cool:   { label: '차분함', en: 'Cool',   brightness: 0,  contrast: 6,  saturation: -8,   warmth: -22, vignette: 14 },
    cinema: { label: '시네마', en: 'Cinema', brightness: -4, contrast: 18, saturation: -10,  warmth: 8,   vignette: 38 },
    mono:   { label: '흑백',   en: 'Mono',   brightness: 0,  contrast: 16, saturation: -100, warmth: 0,   vignette: 24 }
  };
  const GRADE_PRESET_IDS = ['none', 'vivid', 'warm', 'cool', 'cinema', 'mono'];
  const GRADE_RANGE = { brightness: [-50, 50], contrast: [-50, 50], saturation: [-100, 100], warmth: [-50, 50], vignette: [0, 100] };
  const GRADE_KEYS = ['brightness', 'contrast', 'saturation', 'warmth', 'vignette'];
  const GRADE_SCOPES = ['all', 'cut'];

  function defaultGrade() { return { preset: 'none', brightness: 0, contrast: 0, saturation: 0, warmth: 0, vignette: 0 }; }
  function gradeNum(v, dflt) { const n = Number(v); return (v == null || v === '' || isNaN(n)) ? (dflt || 0) : n; }
  function gradeTrim(n) { const r = Math.round(n * 1000) / 1000; return String(r === 0 ? 0 : r); }
  // 값 5종을 범위로 클램프하고 프리셋 id를 다시 판별('custom' 포함)
  function normalizeGrade(raw) {
    const g = defaultGrade();
    if (!raw || typeof raw !== 'object') return g;
    for (let i = 0; i < GRADE_KEYS.length; i++) {
      const k = GRADE_KEYS[i]; const rg = GRADE_RANGE[k];
      g[k] = Math.round(clamp(gradeNum(raw[k], 0), rg[0], rg[1]));
    }
    g.preset = gradeMatchesPreset(g);
    return g;
  }
  function gradeMatchesPreset(g) {
    if (!g) return 'none';
    for (let i = 0; i < GRADE_PRESET_IDS.length; i++) {
      const id = GRADE_PRESET_IDS[i]; const p = GRADE_PRESETS[id];
      if (p.brightness === g.brightness && p.contrast === g.contrast && p.saturation === g.saturation && p.warmth === g.warmth && p.vignette === g.vignette) return id;
    }
    return 'custom';
  }
  function gradeIsFlat(g) {
    if (!g) return true;
    for (let i = 0; i < GRADE_KEYS.length; i++) { if (Number(g[GRADE_KEYS[i]]) !== 0) return false; }
    return true;
  }
  function gradePresetLabel(g) {
    if (!g || g.preset === 'custom') return '사용자 지정';
    return (GRADE_PRESETS[g.preset] || GRADE_PRESETS.none).label;
  }
  // CSS ctx.filter 문자열 — 밝기·대비·채도는 배수, 색온도는 sepia+hue-rotate(따뜻함: 붉게 / 차분함: 푸르게)
  function gradeFilterString(g) {
    if (!g) return 'none';
    const b = clamp(gradeNum(g.brightness, 0), -50, 50) / 100;
    const c = clamp(gradeNum(g.contrast, 0), -50, 50) / 100;
    const s = clamp(gradeNum(g.saturation, 0), -100, 100) / 100;
    const w = clamp(gradeNum(g.warmth, 0), -50, 50);
    const parts = [];
    if (w !== 0) {
      const amt = Math.abs(w) / 100 * 0.6;                       // 0 ~ 0.30
      const deg = w > 0 ? -(w * 0.6) : (180 - Math.abs(w) * 0.5); // 따뜻함 0~-30° · 차분함 180~155°
      parts.push('sepia(' + gradeTrim(amt) + ')');
      parts.push('hue-rotate(' + gradeTrim(deg) + 'deg)');
    }
    if (b !== 0) parts.push('brightness(' + gradeTrim(1 + b) + ')');
    if (c !== 0) parts.push('contrast(' + gradeTrim(1 + c) + ')');
    if (s !== 0) parts.push('saturate(' + gradeTrim(Math.max(0, 1 + s)) + ')');
    return parts.length ? parts.join(' ') : 'none';
  }
  // 구버전 컷(필드 없음)은 오버라이드 없음(null)으로 폴백
  function normalizeCutGrade(cut) {
    if (!cut || typeof cut !== 'object') return cut;
    if (cut.grade && typeof cut.grade === 'object') cut.grade = normalizeGrade(cut.grade);
    else cut.grade = null;
    return cut;
  }
  // 컷 오버라이드가 있으면 우선, 없으면 전역 색보정
  function effectiveGrade(cut) {
    if (cut && cut.grade && typeof cut.grade === 'object') return normalizeGrade(cut.grade);
    return normalizeGrade(state.grade);
  }
  function gradeCutIndex() {
    const n = state.cuts.length; if (!n) return -1;
    return (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : 0;
  }
  // 편집 대상: '선택 컷만' 스코프 + 선택 컷이 있으면 그 컷(오버라이드 생성), 아니면 전역
  function activeGradeTarget() {
    if (state.gradeScope === 'cut') {
      const i = gradeCutIndex();
      if (i >= 0) return state.cuts[i];
    }
    return null;
  }
  function gradeTargetValues() {
    const cut = activeGradeTarget();
    if (cut) return cut.grade ? normalizeGrade(cut.grade) : normalizeGrade(state.grade);
    return normalizeGrade(state.grade);
  }
  // ctx.filter 지원 가드(미지원 환경에서는 필터 없이 기존처럼 렌더)
  let __ctxFilterSupport = false;
  function ctxFilterSupported(c) {
    if (__ctxFilterSupport === true) return true;
    try {
      const t = c || ctx;
      if (!t || !('filter' in t)) return false;
      t.save(); t.filter = 'brightness(0.9)';
      const ok = (t.filter === 'brightness(0.9)');
      t.restore();
      if (ok) __ctxFilterSupport = true;
      return ok;
    } catch (e) { return false; }
  }
  let gradeBufCanvas = null;
  function ensureGradeBuffer() {
    if (!gradeBufCanvas || gradeBufCanvas.width !== W || gradeBufCanvas.height !== H) {
      gradeBufCanvas = document.createElement('canvas');
      gradeBufCanvas.width = W; gradeBufCanvas.height = H;
    }
    return gradeBufCanvas;
  }
  function gradeSetValue(key, value) {
    if (!GRADE_RANGE[key]) return null;
    const rg = GRADE_RANGE[key];
    const v = Math.round(clamp(gradeNum(value, 0), rg[0], rg[1]));
    const cut = activeGradeTarget();
    let g; let cardChange = false;
    if (cut) {
      const had = !!cut.grade; const p0 = had ? gradePresetLabel(cut.grade) : '';
      g = cut.grade ? normalizeGrade(cut.grade) : normalizeGrade(state.grade);
      g[key] = v;
      cut.grade = normalizeGrade(g);
      g = cut.grade;
      cardChange = (!had || p0 !== gradePresetLabel(g));
    } else {
      g = normalizeGrade(state.grade);
      g[key] = v;
      state.grade = normalizeGrade(g);
      g = state.grade;
    }
    if (cardChange) refreshGradeCutCards();
    return g;
  }
  function refreshGradeCutCards() {
    try {
      renderCuts();
      const cur = selectedCutIdx;
      $$('#cutList .cut-card').forEach(function (c) { c.classList.toggle('sel', +c.dataset.idx === cur); });
    } catch (e) { }
  }
  function applyGradePreset(id, opts) {
    opts = opts || {};
    if (GRADE_PRESET_IDS.indexOf(id) < 0) return false;
    const p = GRADE_PRESETS[id];
    const g = normalizeGrade({ brightness: p.brightness, contrast: p.contrast, saturation: p.saturation, warmth: p.warmth, vignette: p.vignette });
    const cut = activeGradeTarget();
    if (cut) cut.grade = g; else state.grade = g;
    if (cut) refreshGradeCutCards();
    syncGradeUI(); render();
    if (!opts.silent) History.push('색보정 필터 「' + p.label + '」');
    if (!opts.silent) toast('🎨 색보정 「' + p.label + '」 — ' + (cut ? '컷 #' + (gradeCutIndex() + 1) + ' 개별 적용' : '전체 컷 적용'));
    return true;
  }
  function resetGrade(opts) {
    opts = opts || {};
    state.grade = defaultGrade();
    state.cuts.forEach(function (c) { if (c) c.grade = null; });
    refreshGradeCutCards(); syncGradeUI(); render();
    if (!opts.silent) { History.push('색보정 초기화'); toast('색보정을 초기화했어요 — 전체·컷 오버라이드 모두 원본'); }
    return true;
  }
  function clearCutGrade(opts) {
    opts = opts || {};
    const i = gradeCutIndex(); const cut = i >= 0 ? state.cuts[i] : null;
    if (!cut || !cut.grade) { if (!opts.silent) toast('선택 컷에 개별 색보정이 없어요'); return false; }
    cut.grade = null; refreshGradeCutCards(); syncGradeUI(); render();
    if (!opts.silent) { History.push('컷 색보정 해제'); toast('컷 #' + (i + 1) + ' 개별 색보정을 해제했어요 — 전체 색보정을 따릅니다'); }
    return true;
  }
  function setGradeScope(scope, opts) {
    opts = opts || {};
    if (GRADE_SCOPES.indexOf(scope) < 0) scope = 'all';
    state.gradeScope = scope; syncGradeUI(); render();
    if (!opts.silent) {
      History.push('색보정 적용 범위 변경');
      toast(scope === 'cut' ? '선택 컷만 — 이제 바꾸는 필터·슬라이더가 선택한 컷에만 적용돼요' : '전체 적용 — 오버라이드가 없는 모든 컷에 같은 색보정을 적용해요');
    }
    return true;
  }
  function gradeSignedPct(v) { const n = Math.round(Number(v) || 0); return (n > 0 ? '+' : '') + n + '%'; }
  function gradeStatusText() {
    const idx = gradeCutIndex(); const cut = idx >= 0 ? state.cuts[idx] : null;
    const gAll = normalizeGrade(state.grade);
    if (state.gradeScope === 'cut' && cut) {
      if (cut.grade) return '컷 #' + (idx + 1) + ' 개별 · ' + gradePresetLabel(cut.grade);
      return '컷 #' + (idx + 1) + ' → 전체 「' + gradePresetLabel(gAll) + '」 상속';
    }
    const ov = state.cuts.filter(function (c) { return c && c.grade; }).length;
    return '전체 적용 · ' + gradePresetLabel(gAll) + (ov ? ' · 개별 ' + ov + '컷' : '');
  }
  // 색보정 UI 동기화(프리셋 카드 · 슬라이더 · 스코프 · 상태 문구)
  function syncGradeUI() {
    const g = gradeTargetValues();
    const setS = function (id, valId, key) {
      const el = $(id); const out = $(valId);
      if (el) el.value = String(g[key]);
      if (out) out.textContent = gradeSignedPct(g[key]);
    };
    setS('#gradeBrightness', '#gradeBrightnessVal', 'brightness');
    setS('#gradeContrast', '#gradeContrastVal', 'contrast');
    setS('#gradeSaturation', '#gradeSaturationVal', 'saturation');
    setS('#gradeWarmth', '#gradeWarmthVal', 'warmth');
    setS('#gradeVignette', '#gradeVignetteVal', 'vignette');
    $$('#gradePresets .grade-preset').forEach(function (b) {
      const on = b.dataset.gradePreset === g.preset;
      b.classList.toggle('on', on);
      if (b.setAttribute) b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $$('#gradeScopeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.gradeScope === (state.gradeScope === 'cut' ? 'cut' : 'all')); });
    const now = $('#gradeNow'); if (now) now.textContent = gradeStatusText();
    const idx = gradeCutIndex(); const cut = idx >= 0 ? state.cuts[idx] : null;
    const hasOv = !!(cut && cut.grade);
    const cc = $('#gradeCutClearBtn'); if (cc) { cc.disabled = !hasOv; cc.textContent = hasOv ? '컷 #' + (idx + 1) + ' 오버라이드 해제' : '선택 컷 오버라이드 없음'; }
    const hasCut = gradeCutIndex() >= 0;
    ['#gradeBrightness', '#gradeContrast', '#gradeSaturation', '#gradeWarmth', '#gradeVignette'].forEach(function (id) { const el = $(id); if (el) el.disabled = (state.gradeScope === 'cut' && !hasCut); });
  }

  // v0.13.0 — 선택 컷 프레이밍 · 모션 UI(확대 배율 100~150% · 초점 X/Y 0~100% · 모션 프리셋)
  function framingCutIndex() {
    const n = state.cuts.length; if (!n) return -1;
    return (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : 0;
  }
  function activeFramingCut() { const i = framingCutIndex(); return i >= 0 ? state.cuts[i] : null; }
  function framingTargetValues() {
    const cut = activeFramingCut();
    return cut ? normalizeFraming(cut.framing) : defaultFraming();
  }
  function framingBadgeText(cut) {
    if (!cut) return '';
    const fr = normalizeFraming(cut.framing);
    const isPunch = normalizeMotionId(cut.motion) === 'punch';
    if (framingIsDefault(fr) && !isPunch) return '';
    return (fr.scale !== 100 ? fr.scale + '%' : '') + (isPunch ? (fr.scale !== 100 ? ' · ' : '') + '펀치' : '');
  }
  function refreshFramingCutCards() {
    try {
      renderCuts();
      const cur = selectedCutIdx;
      $$('#cutList .cut-card').forEach(function (c) { c.classList.toggle('sel', +c.dataset.idx === cur); });
    } catch (e) { }
  }
  function framingSet(key, value, opts) {
    opts = opts || {};
    if (!FRAMING_RANGE[key]) return null;
    const cut = activeFramingCut(); if (!cut) return null;
    const beforeBadge = framingBadgeText(cut);
    const f = normalizeFraming(cut.framing);
    f[key] = Math.round(clamp(Number(value) || 0, FRAMING_RANGE[key][0], FRAMING_RANGE[key][1]));
    cut.framing = normalizeFraming(f);
    if (framingBadgeText(cut) !== beforeBadge) refreshFramingCutCards();
    if (!opts.silent) { syncFramingUI(); render(); History.push('컷 프레이밍 조정', { coalesce: 'framing-' + key + ':' + cut.id, window: 1200 }); }
    return cut.framing;
  }
  function setCutMotion(motionId, opts) {
    opts = opts || {};
    const cut = activeFramingCut(); if (!cut) return false;
    const id = normalizeMotionId(motionId);
    cut.motion = id;
    if (!opts.silent) {
      syncFramingUI(); refreshFramingCutCards(); render();
      History.push('컷 모션 변경');
      toast('#' + (framingCutIndex() + 1) + ' 컷 모션: ' + (MOTION_PRESET_LABEL[id] || id));
    }
    return true;
  }
  function resetFraming(opts) {
    opts = opts || {};
    const cut = activeFramingCut(); if (!cut) return false;
    cut.framing = defaultFraming();
    if (!opts.silent) { syncFramingUI(); refreshFramingCutCards(); render(); History.push('컷 프레이밍 초기화'); toast('#' + (framingCutIndex() + 1) + ' 컷 프레이밍을 초기화했어요 — 확대 100% · 초점 50%/50%'); }
    return true;
  }
  function syncFramingUI() {
    const sel = $('#frameMotion');
    if (sel) {
      if (sel.dataset.filled !== '1') {
        sel.innerHTML = MOTION_IDS.map(function (id) { return '<option value="' + id + '">' + escHtml(MOTION_PRESET_LABEL[id]) + '</option>'; }).join('');
        sel.dataset.filled = '1';
      }
    }
    const idx = framingCutIndex(); const cut = idx >= 0 ? state.cuts[idx] : null;
    const f = normalizeFraming(cut ? cut.framing : null);
    const sc = $('#frameScale'), fx = $('#frameFocusX'), fy = $('#frameFocusY');
    if (sc) sc.value = String(f.scale);
    if (fx) fx.value = String(f.focusX);
    if (fy) fy.value = String(f.focusY);
    const scv = $('#frameScaleVal'); if (scv) scv.textContent = f.scale + '%';
    const fxv = $('#frameFocusXVal'); if (fxv) fxv.textContent = f.focusX + '%';
    const fyv = $('#frameFocusYVal'); if (fyv) fyv.textContent = f.focusY + '%';
    if (sel) sel.value = cut ? framingMotionForCut(cut) : 'none';
    const now = $('#framingNow'); if (now) now.textContent = cut ? framingSummary(cut) : '선택 컷 없음';
    [sel, sc, fx, fy, $('#frameResetBtn')].forEach(function (el) { if (el) el.disabled = !cut; });
    const hint = $('#frameHint');
    if (hint) hint.textContent = !cut ? '컷을 선택하면 프레이밍·모션을 조정할 수 있어요.' : (f.scale === 100 ? '100%에서는 초점이 중앙에 고정돼요. 105% 이상으로 키우면 초점 위치 쪽으로 화면이 이동합니다.' : '확대 ' + f.scale + '% · 초점 ' + f.focusX + '%/' + f.focusY + '% — 검은 여백이 생기지 않는 범위로 자동 조정됩니다.');
  }

  const canvas = $('#previewCanvas');
  const ctx = canvas.getContext('2d');

  // ============================================================
  //  Sample scenes (procedurally drawn on Canvas — no external images)
  // ============================================================
  function drawSunsetCore(c, w, h, t, p) {
    p = clamp(p, 0, 1);
    const sky = c.createLinearGradient(0, 0, 0, h * 0.92);
    sky.addColorStop(0, mix('#3f7ee0', '#231245', p));
    sky.addColorStop(0.5, mix('#96c8ff', '#ff7d6b', p));
    sky.addColorStop(0.82, mix('#ffe2b4', '#ffb36b', p));
    sky.addColorStop(1, mix('#ffd6a0', '#7a3b74', p));
    c.fillStyle = sky; c.fillRect(0, 0, w, h);

    if (p > 0.55) {
      const rnd = seeded(77); c.save(); c.globalAlpha = clamp((p - 0.55) * 1.5, 0, 1);
      for (let i = 0; i < 64; i++) circle(c, rnd() * w, rnd() * h * 0.44, 0.8 + rnd() * 2.4, 'rgba(255,255,255,.85)');
      c.restore();
    }
    const sunX = w * (0.62 + (p - 0.42) * 0.2);
    const sunY = h * (0.5 + (p - 0.42) * 0.62);
    const sunR = w * 0.085;
    const glow = c.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 5.2);
    glow.addColorStop(0, 'rgba(255,214,130,.8)'); glow.addColorStop(0.35, 'rgba(255,150,90,.34)'); glow.addColorStop(1, 'rgba(255,120,90,0)');
    c.fillStyle = glow; c.fillRect(0, 0, w, h * 0.85);
    circle(c, sunX, sunY, sunR, mix('#fff4c9', '#ff6a3d', clamp((p - 0.3) * 1.7, 0, 1)));

    const cr = seeded(11);
    for (let i = 0; i < 5; i++) {
      const cx = (cr() * 1.2 - 0.1) * w + Math.sin(t * 0.25 + i) * 18;
      const cy = h * (0.14 + cr() * 0.3);
      const cw = w * (0.16 + cr() * 0.2), chh = w * (0.03 + cr() * 0.028);
      c.fillStyle = p > 0.6 ? 'rgba(255,170,150,.24)' : 'rgba(255,255,255,.36)';
      c.beginPath(); c.ellipse(cx, cy, cw, chh, 0, 0, 7); c.fill();
      c.beginPath(); c.ellipse(cx + cw * 0.45, cy + chh * 0.3, cw * 0.6, chh * 0.78, 0, 0, 7); c.fill();
    }
    if (t > 0) {
      c.strokeStyle = 'rgba(30,20,44,.62)'; c.lineWidth = 4; c.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const bx = w * (0.2 + i * 0.075) + t * 26, by = h * (0.22 + (i % 2) * 0.04) + Math.sin(t * 2 + i) * 9;
        c.beginPath(); c.moveTo(bx - 15, by); c.quadraticCurveTo(bx - 5, by - 11, bx, by); c.quadraticCurveTo(bx + 5, by - 11, bx + 15, by); c.stroke();
      }
    }
    const m1 = c.createLinearGradient(0, h * 0.62, 0, h * 0.88);
    m1.addColorStop(0, mix('#8a6ab8', '#3a2a68', p)); m1.addColorStop(1, mix('#5a4690', '#241a48', p));
    c.fillStyle = m1; c.beginPath(); c.moveTo(0, h * 0.74);
    c.lineTo(w * 0.12, h * 0.66); c.lineTo(w * 0.26, h * 0.72); c.lineTo(w * 0.42, h * 0.63); c.lineTo(w * 0.58, h * 0.71);
    c.lineTo(w * 0.74, h * 0.64); c.lineTo(w * 0.88, h * 0.7); c.lineTo(w, h * 0.65); c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
    const m2 = c.createLinearGradient(0, h * 0.72, 0, h);
    m2.addColorStop(0, mix('#4a3a80', '#1f1840', p)); m2.addColorStop(1, mix('#2c2258', '#120e28', p));
    c.fillStyle = m2; c.beginPath(); c.moveTo(0, h * 0.82);
    c.quadraticCurveTo(w * 0.18, h * 0.74, w * 0.36, h * 0.8); c.quadraticCurveTo(w * 0.55, h * 0.73, w * 0.72, h * 0.81);
    c.quadraticCurveTo(w * 0.88, h * 0.76, w, h * 0.8); c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
    const lr = seeded(5);
    for (let i = 0; i < 28; i++) {
      const x = lerp(0.05, 0.95, lr()) * w, y = lerp(0.85, 0.985, lr()) * h;
      circle(c, x, y, 2 + lr() * 3.2, 'rgba(255,214,120,' + ((0.35 + lr() * 0.5) * (0.55 + p * 0.45)).toFixed(3) + ')');
    }
    c.fillStyle = mix('#1c1636', '#0a0818', p); c.beginPath(); c.moveTo(0, h * 0.92);
    c.quadraticCurveTo(w * 0.3, h * 0.88, w * 0.55, h * 0.93); c.quadraticCurveTo(w * 0.8, h * 0.9, w, h * 0.94);
    c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
    if (p > 0.5) { c.fillStyle = 'rgba(18,10,44,' + ((p - 0.5) * 0.5).toFixed(3) + ')'; c.fillRect(0, 0, w, h); }
  }
  function drawSunsetPhoto(c, w, h) { drawSunsetCore(c, w, h, 0, 0.42); }
  function drawSunsetVideo(c, w, h, t, dur) { drawSunsetCore(c, w, h, t, clamp(t / (dur || 6), 0, 1)); }

  function drawLatteScene(c, w, h) {
    const bg = c.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#f7e9d5'); bg.addColorStop(0.55, '#ecd3b2'); bg.addColorStop(1, '#c6996a');
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.save(); c.globalAlpha = 0.32; c.fillStyle = '#fff9ee';
    c.beginPath(); c.moveTo(0, 0); c.lineTo(w * 0.55, 0); c.lineTo(w * 0.98, h); c.lineTo(w * 0.28, h); c.closePath(); c.fill(); c.restore();
    c.strokeStyle = 'rgba(120,80,40,.12)'; c.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const y = h * (0.08 + i * 0.115);
      c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y - 18, w * 0.6, y + 22, w, y - 8); c.stroke();
    }
    // soft shadow under saucer
    const sh = c.createRadialGradient(w * 0.5, h * 0.6, w * 0.05, w * 0.5, h * 0.6, w * 0.42);
    sh.addColorStop(0, 'rgba(80,48,20,.38)'); sh.addColorStop(0.72, 'rgba(80,48,20,.16)'); sh.addColorStop(1, 'rgba(80,48,20,0)');
    c.fillStyle = sh; c.beginPath(); c.ellipse(w * 0.5, h * 0.6, w * 0.42, w * 0.36, 0, 0, 7); c.fill();
    circle(c, w * 0.5, h * 0.55, w * 0.345, '#f9f3e7', '#e4d3ba', 5);
    circle(c, w * 0.5, h * 0.55, w * 0.3, null, 'rgba(210,185,150,.55)', 3);
    // cup
    circle(c, w * 0.5, h * 0.55, w * 0.25, '#fffaf2', '#e6d8c2', 6);
    const cof = c.createRadialGradient(w * 0.46, h * 0.53, w * 0.02, w * 0.5, h * 0.55, w * 0.215);
    cof.addColorStop(0, '#d09a5d'); cof.addColorStop(0.6, '#9c6431'); cof.addColorStop(1, '#6b3d1a');
    circle(c, w * 0.5, h * 0.55, w * 0.21, cof, 'rgba(235,195,150,.5)', 8);
    // latte art heart
    c.save(); c.translate(w * 0.5, h * 0.55); c.rotate(-0.12);
    c.fillStyle = 'rgba(250,236,214,.95)';
    c.beginPath(); c.moveTo(0, w * 0.085);
    c.bezierCurveTo(-w * 0.09, w * 0.005, -w * 0.075, -w * 0.075, -w * 0.03, -w * 0.05);
    c.bezierCurveTo(-w * 0.012, -w * 0.038, 0, -w * 0.015, 0, -w * 0.005);
    c.bezierCurveTo(0, -w * 0.015, w * 0.012, -w * 0.038, w * 0.03, -w * 0.05);
    c.bezierCurveTo(w * 0.075, -w * 0.075, w * 0.09, w * 0.005, 0, w * 0.085);
    c.fill();
    c.strokeStyle = 'rgba(190,140,90,.5)'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, w * 0.07); c.quadraticCurveTo(w * 0.008, w * 0.12, 0, w * 0.16); c.stroke();
    c.restore();
    // steam
    c.save(); c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 9; c.lineCap = 'round';
    [-0.07, 0, 0.07].forEach((ox, i) => {
      const x = w * (0.5 + ox), y = h * 0.45;
      c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x - 28, y - 60, x + 30, y - 110, x - 8, y - 170 - i * 10); c.stroke();
    });
    c.restore();
    // spoon
    c.save(); c.translate(w * 0.83, h * 0.62); c.rotate(0.62);
    const metal = c.createLinearGradient(-30, 0, 30, 0); metal.addColorStop(0, '#d9dde3'); metal.addColorStop(0.5, '#f7f9fb'); metal.addColorStop(1, '#a9afb8');
    fillRRect(c, -14, -230, 28, 300, 14, metal);
    c.beginPath(); c.ellipse(0, 80, 46, 74, 0, 0, 7); c.fillStyle = metal; c.fill();
    c.beginPath(); c.ellipse(0, 80, 30, 54, 0, 0, 7); c.fillStyle = 'rgba(160,165,172,.55)'; c.fill();
    c.restore();
    // coffee beans
    const br = seeded(9);
    for (let i = 0; i < 6; i++) {
      const bx = w * (0.12 + br() * 0.76), by = h * (0.14 + br() * 0.76), ang = br() * 3;
      c.save(); c.translate(bx, by); c.rotate(ang);
      c.beginPath(); c.ellipse(0, 0, 26, 17, 0, 0, 7); c.fillStyle = '#4a2a14'; c.fill();
      c.strokeStyle = 'rgba(210,160,110,.55)'; c.lineWidth = 3; c.beginPath(); c.moveTo(-16, 0); c.quadraticCurveTo(0, 6, 16, 0); c.stroke();
      c.restore();
    }
  }

  function drawWineScene(c, w, h) {
    const bg = c.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#26101f'); bg.addColorStop(0.5, '#45162e'); bg.addColorStop(1, '#0d070c');
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.save(); c.globalCompositeOperation = 'screen';
    [[-0.1, 0.42, 0.95, 0.2], [0.02, 0.2, 1.0, 0.1]].forEach((b, i) => {
      const g = c.createLinearGradient(w * b[0], 0, w * b[2], h * 0.9);
      g.addColorStop(0, 'rgba(255,190,120,' + (i === 0 ? 0.26 : 0.16) + ')'); g.addColorStop(1, 'rgba(255,150,100,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(w * b[0], 0); c.lineTo(w * (b[0] + 0.34), 0); c.lineTo(w * (b[2] - 0.02), h * 0.92); c.lineTo(w * (b[2] - 0.4), h * 0.92); c.closePath(); c.fill();
    });
    c.restore();
    const bk = seeded(21);
    for (let i = 0; i < 16; i++) {
      const x = bk() * w, y = bk() * h * 0.72, r = w * (0.015 + bk() * 0.06);
      const col = ['#ffb36b', '#ff7d9c', '#ffe0a8', '#c98bff'][i % 4];
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(col, 0.26)); g.addColorStop(0.75, rgba(col, 0.12)); g.addColorStop(1, rgba(col, 0));
      circle(c, x, y, r, g);
    }
    const tb = c.createLinearGradient(0, h * 0.71, 0, h);
    tb.addColorStop(0, '#3c1f16'); tb.addColorStop(1, '#140b09');
    c.fillStyle = tb; c.fillRect(0, h * 0.72, w, h * 0.28);
    c.strokeStyle = 'rgba(255,200,150,.16)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, h * 0.72); c.lineTo(w, h * 0.72); c.stroke();
    // reflections
    const rf = c.createRadialGradient(w * 0.5, h * 0.77, 0, w * 0.5, h * 0.77, w * 0.42);
    rf.addColorStop(0, 'rgba(255,140,120,.18)'); rf.addColorStop(1, 'rgba(255,140,120,0)');
    c.fillStyle = rf; c.beginPath(); c.ellipse(w * 0.5, h * 0.78, w * 0.42, h * 0.05, 0, 0, 7); c.fill();
    // bottle
    const bx = w * 0.27;
    const bottleG = c.createLinearGradient(bx - w * 0.11, 0, bx + w * 0.11, 0);
    bottleG.addColorStop(0, '#14110c'); bottleG.addColorStop(0.35, '#3c2c1e'); bottleG.addColorStop(0.55, '#221811'); bottleG.addColorStop(1, '#0d0a07');
    fillRRect(c, bx - w * 0.035, h * 0.16, w * 0.07, h * 0.2, 14, bottleG);
    fillRRect(c, bx - w * 0.115, h * 0.33, w * 0.23, h * 0.45, 40, bottleG);
    fillRRect(c, bx - w * 0.045, h * 0.14, w * 0.09, h * 0.05, 10, '#2b1b10');
    c.fillStyle = 'rgba(255,220,180,.16)'; fillRRect(c, bx - w * 0.085, h * 0.35, w * 0.022, h * 0.4, 10, 'rgba(255,220,180,.16)');
    fillRRect(c, bx - w * 0.09, h * 0.46, w * 0.18, h * 0.19, 12, '#efe0c3', 'rgba(120,90,60,.5)', 3);
    c.fillStyle = '#5a3a26'; c.font = '700 ' + Math.round(w * 0.036) + 'px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('NAPA', bx, h * 0.53); c.fillText('DADDY', bx, h * 0.575);
    c.strokeStyle = 'rgba(110,70,40,.6)'; c.lineWidth = 3; c.beginPath(); c.moveTo(bx - w * 0.05, h * 0.505); c.lineTo(bx + w * 0.05, h * 0.505); c.stroke();
    circle(c, bx, h * 0.62, w * 0.02, '#8e2136');
    // wine glass
    const gx = w * 0.69, rimY = h * 0.35, bw = w * 0.16, bh = h * 0.25;
    const bowlPath = () => {
      c.beginPath(); c.moveTo(gx - bw, rimY);
      c.bezierCurveTo(gx - bw, rimY + bh * 0.62, gx - bw * 0.36, rimY + bh, gx, rimY + bh);
      c.bezierCurveTo(gx + bw * 0.36, rimY + bh, gx + bw, rimY + bh * 0.62, gx + bw, rimY);
      c.closePath();
    };
    bowlPath(); c.fillStyle = 'rgba(255,255,255,.07)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 4; c.stroke();
    const wineY = h * 0.455;
    c.save(); bowlPath(); c.clip();
    const wg = c.createLinearGradient(0, wineY, 0, rimY + bh);
    wg.addColorStop(0, '#b81b3e'); wg.addColorStop(1, '#4d0a1d');
    c.fillStyle = wg; c.fillRect(gx - bw, wineY, bw * 2, bh);
    c.beginPath(); c.ellipse(gx, wineY, bw * 0.93, h * 0.016, 0, 0, 7); c.fillStyle = 'rgba(240,86,116,.72)'; c.fill();
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(gx - bw * 0.72, rimY + bh * 0.14); c.quadraticCurveTo(gx - bw * 0.68, rimY + bh * 0.5, gx - bw * 0.28, rimY + bh * 0.82); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.42)'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(gx, rimY + bh); c.lineTo(gx, h * 0.735); c.stroke();
    c.beginPath(); c.ellipse(gx, h * 0.75, w * 0.105, h * 0.018, 0, 0, 7); c.fillStyle = 'rgba(255,255,255,.2)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 4; c.stroke();
    // grapes
    const gr = seeded(4);
    for (let i = 0; i < 11; i++) {
      const gx2 = w * (0.09 + gr() * 0.16), gy2 = h * (0.84 + gr() * 0.1);
      const gg = c.createRadialGradient(gx2 - 10, gy2 - 10, 2, gx2, gy2, 34);
      gg.addColorStop(0, '#7d3f8f'); gg.addColorStop(1, '#2c1038');
      circle(c, gx2, gy2, 30, gg);
    }
  }

  function drawWalkScene(c, w, h, t) {
    const sky = c.createLinearGradient(0, 0, 0, h * 0.6);
    sky.addColorStop(0, '#b9e2ff'); sky.addColorStop(0.6, '#e7f6ee'); sky.addColorStop(1, '#fdf5d8');
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    const sg = c.createRadialGradient(w * 0.82, h * 0.12, 0, w * 0.82, h * 0.12, w * 0.5);
    sg.addColorStop(0, 'rgba(255,248,200,.95)'); sg.addColorStop(0.25, 'rgba(255,240,180,.4)'); sg.addColorStop(1, 'rgba(255,240,180,0)');
    c.fillStyle = sg; c.fillRect(0, 0, w, h * 0.6);
    // hills
    c.fillStyle = '#a9d6a4'; c.beginPath(); c.moveTo(0, h * 0.52);
    c.quadraticCurveTo(w * 0.25, h * 0.42, w * 0.5, h * 0.5); c.quadraticCurveTo(w * 0.75, h * 0.44, w, h * 0.5); c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
    // grass
    const gr = c.createLinearGradient(0, h * 0.5, 0, h);
    gr.addColorStop(0, '#7fbd74'); gr.addColorStop(1, '#37714a');
    c.fillStyle = gr; c.fillRect(0, h * 0.52, w, h * 0.48);
    // path
    const pg = c.createLinearGradient(0, h * 0.56, 0, h);
    pg.addColorStop(0, '#f0e6cf'); pg.addColorStop(1, '#d9c8a5');
    c.fillStyle = pg; c.beginPath(); c.moveTo(w * 0.43, h * 0.56); c.lineTo(w * 0.57, h * 0.56); c.lineTo(w * 1.06, h); c.lineTo(-w * 0.06, h); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(140,115,80,.28)'; c.lineWidth = 4;
    for (let i = 0; i < 7; i++) { const yy = h * (0.6 + i * 0.06); const half = w * (0.075 + i * 0.06); c.beginPath(); c.moveTo(w * 0.5 - half, yy); c.quadraticCurveTo(w * 0.5, yy + 14, w * 0.5 + half, yy); c.stroke(); }
    // light rays
    c.save(); c.globalAlpha = 0.16; c.fillStyle = '#fff8d0';
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(w * (0.72 + i * 0.07), 0); c.lineTo(w * (0.84 + i * 0.07), 0); c.lineTo(w * (0.42 + i * 0.1), h); c.lineTo(w * (0.22 + i * 0.1), h); c.closePath(); c.fill(); }
    c.restore();
    // trees
    function tree(x, baseY, s, seed) {
      const r = seeded(seed);
      c.fillStyle = '#5b3a24'; fillRRect(c, x - s * 0.035, baseY - s * 0.55, s * 0.07, s * 0.6, s * 0.03, '#5b3a24');
      const cols = ['#3f7a55', '#58976a', '#79b87f', '#98cf8f'];
      for (let i = 0; i < 7; i++) {
        circle(c, x + (r() - 0.5) * s * 0.55, baseY - s * 0.72 - r() * s * 0.42, s * (0.19 + r() * 0.14), cols[i % 4]);
      }
    }
    tree(w * 0.08, h * 0.72, w * 0.52, 3); tree(w * 0.94, h * 0.68, w * 0.46, 8); tree(w * 0.24, h * 0.6, w * 0.24, 5); tree(w * 0.78, h * 0.58, w * 0.24, 6);
    // falling leaves
    const lr = seeded(13);
    for (let i = 0; i < 14; i++) {
      const lx = lr() * w + (t || 0) * 16, ly = lr() * h * 0.8, ang = lr() * 6, sz = w * (0.012 + lr() * 0.02);
      const col = ['#f2a03d', '#e2683c', '#f5c84b', '#c9433a'][i % 4];
      c.save(); c.translate(lx, ly); c.rotate(ang + (t || 0) * 0.4);
      c.beginPath(); c.ellipse(0, 0, sz, sz * 0.45, 0, 0, 7); c.fillStyle = col; c.fill(); c.restore();
    }
  }

  function drawNightScene(c, w, h) {
    const sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#070b22'); sky.addColorStop(0.45, '#16224f'); sky.addColorStop(0.75, '#26376e'); sky.addColorStop(1, '#0a1026');
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    const sr = seeded(31);
    for (let i = 0; i < 90; i++) circle(c, sr() * w, sr() * h * 0.55, 0.8 + sr() * 2.4, 'rgba(255,255,255,' + (0.35 + sr() * 0.55).toFixed(2) + ')');
    const mg = c.createRadialGradient(w * 0.76, h * 0.13, 0, w * 0.76, h * 0.13, w * 0.3);
    mg.addColorStop(0, 'rgba(255,244,200,.5)'); mg.addColorStop(1, 'rgba(255,244,200,0)');
    c.fillStyle = mg; c.fillRect(0, 0, w, h * 0.5);
    circle(c, w * 0.76, h * 0.13, w * 0.055, '#fff3c8');
    circle(c, w * 0.78, h * 0.122, w * 0.05, '#16224f');
    // back buildings
    function building(x, y, bw2, bh2, body, litProb, seed) {
      const r = seeded(seed);
      fillRRect(c, x, y, bw2, bh2, 10, body);
      const cols = Math.max(2, Math.floor(bw2 / (w * 0.036)));
      const rows = Math.max(2, Math.floor(bh2 / (h * 0.03)));
      const cw = bw2 / cols, chh = bh2 / rows;
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        if (r() > litProb) continue;
        const col = r() > 0.82 ? '#9fd8ff' : '#ffd074';
        c.fillStyle = rgba(col, 0.55 + r() * 0.4);
        c.fillRect(x + i * cw + cw * 0.25, y + j * chh + chh * 0.28, cw * 0.5, chh * 0.42);
      }
    }
    const baseBack = h * 0.7;
    building(w * 0.0, baseBack - h * 0.3, w * 0.2, h * 0.3, '#111a3c', 0.35, 41);
    building(w * 0.19, baseBack - h * 0.42, w * 0.18, h * 0.42, '#0f1838', 0.32, 42);
    building(w * 0.36, baseBack - h * 0.34, w * 0.2, h * 0.34, '#121c40', 0.36, 43);
    building(w * 0.55, baseBack - h * 0.46, w * 0.19, h * 0.46, '#0e1634', 0.3, 44);
    building(w * 0.73, baseBack - h * 0.36, w * 0.27, h * 0.36, '#111a3c', 0.34, 45);
    const baseFront = h * 0.78;
    building(w * -0.02, baseFront - h * 0.26, w * 0.26, h * 0.26, '#0a1026', 0.5, 51);
    building(w * 0.22, baseFront - h * 0.33, w * 0.24, h * 0.33, '#0b122a', 0.5, 52);
    building(w * 0.45, baseFront - h * 0.24, w * 0.22, h * 0.24, '#0a1026', 0.5, 53);
    building(w * 0.66, baseFront - h * 0.35, w * 0.22, h * 0.35, '#0b122a', 0.5, 54);
    building(w * 0.87, baseFront - h * 0.27, w * 0.16, h * 0.27, '#0a1026', 0.5, 55);
    // river
    const rv = c.createLinearGradient(0, h * 0.78, 0, h);
    rv.addColorStop(0, '#0d1738'); rv.addColorStop(1, '#040712');
    c.fillStyle = rv; c.fillRect(0, h * 0.78, w, h * 0.22);
    const rr = seeded(61);
    for (let i = 0; i < 46; i++) {
      const x = rr() * w, y = h * (0.79 + rr() * 0.2), lw2 = w * (0.02 + rr() * 0.07);
      c.strokeStyle = rgba(['#ffd074', '#9fd8ff', '#ff9a9a'][i % 3], 0.12 + rr() * 0.22); c.lineWidth = 4 + rr() * 4;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + lw2, y); c.stroke();
    }
    c.strokeStyle = 'rgba(255,210,130,.45)'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, h * 0.775); c.lineTo(w, h * 0.775); c.stroke();
  }

  function drawCafeVideoScene(c, w, h, t, dur) {
    t = t || 0;
    const bg = c.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#3d2619'); bg.addColorStop(0.6, '#28180f'); bg.addColorStop(1, '#150d09');
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    // window
    const wx = w * 0.07, wy = h * 0.1, ww = w * 0.44, wh = h * 0.5;
    const sky = c.createLinearGradient(0, wy, 0, wy + wh);
    sky.addColorStop(0, '#bfe1ff'); sky.addColorStop(0.65, '#ffe1b8'); sky.addColorStop(1, '#ffb680');
    fillRRect(c, wx, wy, ww, wh, 18, sky);
    c.fillStyle = '#24150d';
    c.fillRect(wx + ww * 0.5 - 8, wy, 16, wh); c.fillRect(wx, wy + wh * 0.48 - 8, ww, 16);
    c.strokeStyle = 'rgba(20,12,8,.9)'; c.lineWidth = 18; roundRect(c, wx, wy, ww, wh, 18); c.stroke();
    // light spill
    c.save(); c.globalAlpha = 0.14 + Math.sin(t * 0.8) * 0.025; c.fillStyle = '#ffd9a8';
    c.beginPath(); c.moveTo(wx, wy + wh * 0.4); c.lineTo(wx + ww, wy + wh * 0.4); c.lineTo(w * 1.05, h * 0.88); c.lineTo(w * 0.42, h * 0.88); c.closePath(); c.fill(); c.restore();
    // shelf
    c.fillStyle = '#1c110b'; c.fillRect(w * 0.6, h * 0.22, w * 0.38, 14);
    for (let i = 0; i < 4; i++) fillRRect(c, w * (0.64 + i * 0.085), h * 0.14 + (i % 2) * h * 0.015, w * 0.055, h * 0.085, 10, ['#6e4a30', '#8a5c3a', '#4a3020', '#a06c44'][i]);
    // bokeh
    const bkr = seeded(17);
    for (let i = 0; i < 14; i++) {
      const bx = bkr() * w + Math.sin(t * 0.5 + i) * 26, by = h * (0.06 + bkr() * 0.5) + Math.cos(t * 0.4 + i * 1.7) * 14;
      const r = w * (0.02 + bkr() * 0.055), col = ['#ffb36b', '#ffd9a0', '#ff8d7a'][i % 3];
      const g = c.createRadialGradient(bx, by, 0, bx, by, r);
      g.addColorStop(0, rgba(col, 0.3)); g.addColorStop(0.7, rgba(col, 0.13)); g.addColorStop(1, rgba(col, 0));
      circle(c, bx, by, r, g);
    }
    // table
    const tb = c.createLinearGradient(0, h * 0.6, 0, h);
    tb.addColorStop(0, '#5a361e'); tb.addColorStop(1, '#1e120b');
    c.fillStyle = tb; c.fillRect(0, h * 0.6, w, h * 0.4);
    c.strokeStyle = 'rgba(255,200,150,.12)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, h * 0.6); c.lineTo(w, h * 0.6); c.stroke();
    // cup
    const cx = w * 0.62, cy = h * 0.72;
    const sh = c.createRadialGradient(cx, cy + h * 0.05, 10, cx, cy + h * 0.05, w * 0.34);
    sh.addColorStop(0, 'rgba(0,0,0,.5)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = sh; c.beginPath(); c.ellipse(cx, cy + h * 0.055, w * 0.34, h * 0.045, 0, 0, 7); c.fill();
    c.fillStyle = '#f3ead9'; c.beginPath(); c.ellipse(cx, cy + h * 0.045, w * 0.3, h * 0.037, 0, 0, 7); c.fill();
    fillRRect(c, cx - w * 0.17, cy - h * 0.11, w * 0.34, h * 0.16, 34, '#f8f1e3');
    c.fillStyle = '#8a5a2b'; c.beginPath(); c.ellipse(cx, cy - h * 0.1, w * 0.165, h * 0.022, 0, 0, 7); c.fill();
    c.fillStyle = 'rgba(245,225,195,.9)'; c.beginPath(); c.ellipse(cx, cy - h * 0.1, w * 0.07, h * 0.009, 0, 0, 7); c.fill();
    // animated steam
    c.save(); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 8; c.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const sx0 = cx + (i - 1) * w * 0.07;
      c.beginPath();
      for (let k = 0; k <= 24; k++) {
        const kk = k / 24;
        const y = cy - h * 0.12 - kk * h * 0.26;
        const x = sx0 + Math.sin(kk * 6 + t * 2.2 + i * 1.9) * w * 0.03 * (0.4 + kk);
        if (k === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.globalAlpha = 0.5 - i * 0.1; c.stroke();
    }
    c.restore();
    // dust particles
    const pr = seeded(23);
    for (let i = 0; i < 26; i++) {
      const px = (pr() * w + t * (8 + pr() * 22)) % w, py = (pr() * h * 0.7 + Math.sin(t * 1.3 + i) * 16 + h * 0.05);
      circle(c, px, py, 2 + pr() * 4, 'rgba(255,225,180,' + (0.15 + pr() * 0.4) + ')');
    }
    c.fillStyle = 'rgba(255,180,120,' + (0.035 + 0.03 * Math.sin(t * 2)).toFixed(3) + ')'; c.fillRect(0, 0, w, h);
  }

  function createSampleMedia() {
    const defs = [
      { key: 'sunset', name: '별내의 저녁.jpg', isVideo: false },
      { key: 'latte', name: '라떼 한 잔.jpg', isVideo: false },
      { key: 'cafeVideo', name: '카페 창가 무빙.webm', isVideo: true, duration: 7 },
      { key: 'walk', name: '산책길.jpg', isVideo: false },
      { key: 'wine', name: '오늘의 한 잔.jpg', isVideo: false },
      { key: 'sunsetVideo', name: '노을 타임랩스.webm', isVideo: true, duration: 6 },
      { key: 'night', name: '별내 야경.jpg', isVideo: false }
    ];
    const scenes = {
      sunset: (c, w, h) => drawSunsetPhoto(c, w, h),
      latte: (c, w, h) => drawLatteScene(c, w, h),
      walk: (c, w, h, t) => drawWalkScene(c, w, h, t),
      wine: (c, w, h) => drawWineScene(c, w, h),
      night: (c, w, h) => drawNightScene(c, w, h),
      cafeVideo: (c, w, h, t, dur) => drawCafeVideoScene(c, w, h, t, dur),
      sunsetVideo: (c, w, h, t, dur) => drawSunsetVideo(c, w, h, t, dur)
    };
    return defs.map((d, i) => ({
      id: 's' + i + '_' + uid(), kind: 'sample', name: d.name, isVideo: !!d.isVideo,
      w: W, h: H, duration: d.duration || 0, scene: d.key,
      drawFull: (c, w, h, t) => scenes[d.key](c, w, h, t || 0, d.duration || 1),
      analysis: null, el: null
    }));
  }

  // ============================================================
  //  Renderer
  // ============================================================
  function drawCoverTransformed(c, el, sw, sh, m) {
    if (!sw || !sh) return;
    c.save();
    c.translate(W / 2 + m.ox * W, H / 2 + m.oy * H);
    c.scale(m.s, m.s);
    c.translate(-W / 2, -H / 2);
    const base = Math.max(W / sw, H / sh);
    const dw = sw * base, dh = sh * base;
    c.drawImage(el, (W - dw) / 2, (H - dh) / 2, dw, dh);
    c.restore();
  }
  function motionTransform(motion, p) {
    const id = normalizeMotionId(motion);
    switch (id) {
      case 'zoomIn': return { s: 1.04 + 0.16 * p, ox: 0, oy: 0 };
      case 'zoomOut': return { s: 1.2 - 0.16 * p, ox: 0, oy: 0 };
      case 'panLeft': return { s: 1.16, ox: (0.5 - p) * 0.085, oy: 0 };
      case 'panRight': return { s: 1.16, ox: (p - 0.5) * 0.085, oy: 0 };
      case 'panUp': return { s: 1.16, ox: 0, oy: (0.5 - p) * 0.075 };
      case 'panDown': return { s: 1.16, ox: 0, oy: (p - 0.5) * 0.075 };
      // v0.13.0 — 다이나믹 펀치: 컷 초반 0~16%에서 빠르게 1.34배로 튀어 오른 뒤 잔잔히 풀리며 미세한 좌우 흔들림
      case 'punch': {
        const q = clamp(p, 0, 1);
        let s;
        if (q < 0.16) s = 1 + 0.34 * easeOut(q / 0.16);
        else if (q < 0.55) s = 1.34 - 0.26 * easeInOut((q - 0.16) / 0.39);
        else s = 1.08 - 0.08 * clamp((q - 0.55) / 0.45, 0, 1);
        const ox = Math.sin(q * Math.PI * 2) * 0.012 * (1 - q * 0.5);
        return { s: s, ox: ox, oy: 0 };
      }
      default: return { s: 1, ox: 0, oy: 0 };
    }
  }
  // v0.13.0 — 모션 + 컷 프레이밍(확대 배율·초점) 합성.
  //  확대 배율 S = framing.scale × 모션 배율(최소 1, 최대 2로 클램프).
  //  초점(fx, fy)이 화면 중심으로 오도록 이동하되, 확대된 여유분(overscan = (S-1)/2) 밖으로는 절대 나가지 않게 클램프 → 검은 여백 0.
  function combineMotionFraming(motion, p, framing) {
    const m = motionTransform(motion, p);
    const f = normalizeFraming(framing);
    const fs = f.scale / 100, fx = f.focusX / 100, fy = f.focusY / 100;
    const S = clamp(fs * m.s, 1, 2);
    const maxOff = (S - 1) / 2;
    const ox = clamp(m.ox - (fx - 0.5) * S, -maxOff, maxOff);
    const oy = clamp(m.oy - (fy - 0.5) * S, -maxOff, maxOff);
    return { s: S, ox: ox, oy: oy, maxOff: maxOff };
  }
  function cutMediaTransform(cut, p) {
    if (!cut) return { s: 1, ox: 0, oy: 0, maxOff: 0 };
    return combineMotionFraming(framingMotionForCut(cut), p, cut.framing);
  }
  // ---- v0.6 자연 전환 해석: 자동 프리셋은 장면 계열·아크·분위기를 보고 전환 종류와 길이를 고른다 ----
  function rawTransType(t) {
    t = String(t || '').trim().toLowerCase();
    if (t === 'fade' || t === 'fadeblack' || t === 'black') return 'dip'; // 구버전 이름 호환
    if (t === 'zoom') return 'softzoom';
    if (t === 'auto') return 'auto';
    return TRANS_TYPES.indexOf(t) >= 0 ? t : null;
  }
  function normTransType(t) {
    const r = rawTransType(t);
    return (r && r !== 'auto') ? r : null;
  }
  function trimSec(v) { return (Math.round(v * 100) / 100).toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + 's'; }
  function toneFamily(t) {
    const lum = (t && t.lum) || 0, warm = (t && t.warm) || 0;
    return (lum < 0.28 ? 'dark' : lum > 0.62 ? 'bright' : 'mid') + '|' + (warm > 0.04 ? 'warm' : warm < -0.04 ? 'cool' : 'neutral');
  }
  function mediaTone(m) {
    if (!m) return { lum: 0.5, warm: 0 };
    if (m._tone) return m._tone;
    let lum = null, warm = null;
    try {
      if (m.analysis && m.analysis.samples && m.analysis.samples.length) {
        const ss = m.analysis.samples;
        lum = ss.reduce((a, s) => a + (s.lum || 0), 0) / ss.length;
        warm = ss.reduce((a, s) => a + (s.warm || 0), 0) / ss.length;
      } else if (m.eventAnalysis && m.eventAnalysis.windows && m.eventAnalysis.windows.length) {
        const ws = m.eventAnalysis.windows;
        lum = ws.reduce((a, w) => a + (w.lum || 0), 0) / ws.length;
        warm = 0;
      } else if (m.imageSignals && m.imageSignals.lum != null) {
        lum = m.imageSignals.lum; warm = 0;
      } else {
        // 아직 분석 전인 사진·샘플 씬도 작은 캔버스로 밝기·색온도를 즉석 계산(동기 · 저비용)
        const cv = document.createElement('canvas'); cv.width = 54; cv.height = 96;
        const c2 = cv.getContext('2d', { willReadFrequently: true });
        c2.fillStyle = '#000'; c2.fillRect(0, 0, 54, 96);
        if (m.kind === 'sample') m.drawFull(c2, 54, 96, m.isVideo ? 0.5 : 0);
        else if (m.el && !m.isVideo) {
          const sw = m.el.naturalWidth || m.w || 54, sh = m.el.naturalHeight || m.h || 96;
          const base = Math.max(54 / sw, 96 / sh);
          c2.drawImage(m.el, (54 - sw * base) / 2, (96 - sh * base) / 2, sw * base, sh * base);
        }
        const st = frameStats(c2.getImageData(0, 0, 54, 96).data, 54 * 96, null);
        lum = st.lum; warm = st.warm;
      }
    } catch (e) { lum = null; }
    if (lum == null) return { lum: 0.5, warm: 0 };
    m._tone = { lum: clamp(lum, 0, 1), warm: clamp(warm || 0, -1, 1) };
    return m._tone;
  }
  function cutTone(cut) {
    const m = getMedia(cut.mediaId); if (!m) return { lum: 0.5, warm: 0 };
    const t = mediaTone(m);
    if (m.isVideo && m.eventAnalysis && m.eventAnalysis.windows && m.eventAnalysis.windows.length) {
      const ws = m.eventAnalysis.windows.filter((w) => w.end > (cut.inTime || 0) + 0.01 && w.start < (cut.inTime || 0) + cut.duration - 0.01);
      if (ws.length) return { lum: ws.reduce((a, w) => a + (w.lum || 0), 0) / ws.length, warm: t.warm };
    }
    return t;
  }
  function cutRole(cut, idx, total) {
    const b = cut && cut.basis;
    if (b) {
      if (b.storyRole && STORY_ROLE_RANK[b.storyRole] != null) return b.storyRole;
      const m = { hook: 'hook', body: 'setup', climax: 'highlight', outro: 'ending' };
      if (b.role && m[b.role]) return m[b.role];
    }
    if (idx === 0) return 'hook';
    if (idx === total - 1) return 'ending';
    return 'setup';
  }
  function resolveTransition(idx) {
    const cuts = state.cuts; const cut = cuts[idx];
    if (!cut) return { type: 'cut', dur: 0, auto: false, first: true, label: '시작 컷', why: '' };
    if (idx === 0) return { type: 'cut', dur: 0, auto: false, first: true, label: '시작 컷', why: '첫 컷은 전환 없이 바로 시작' };
    const prev = cuts[idx - 1];
    const cutRaw = normTransType(cut.transition);
    const gRaw = normTransType(state.transition);
    const raw = cutRaw || gRaw || 'auto';
    const baseDur = clamp(Number(cut.transDur) > 0 ? Number(cut.transDur) : (Number(state.transDur) || 0.4), 0.15, 0.9);
    const maxDur = Math.min(0.9, Math.max(0.12, prev.duration * 0.65), Math.max(0.12, cut.duration * 0.65));
    const fit = (d) => Math.max(0.12, Math.round(clamp(d, 0.12, maxDur) * 100) / 100);
    if (raw === 'cut') return { type: 'cut', dur: 0, auto: false, label: '하드컷', why: (cutRaw ? '컷별 직접 선택' : '전역 전환 스타일') + ' · 전환 효과 없음' };
    if (raw !== 'auto') {
      const dur = fit(baseDur);
      return { type: raw, dur: dur, auto: false, label: TRANS_SHORT[raw] + ' ' + trimSec(dur), why: (cutRaw ? '컷별 직접 선택' : '전역 전환 스타일') + ' · 길이 ' + trimSec(dur) };
    }
    // ✨ 자동 자연 전환
    const role = cutRole(cut, idx, cuts.length), pRole = cutRole(prev, idx - 1, cuts.length);
    const t = cutTone(cut), pt = cutTone(prev);
    const sameMedia = cut.mediaId === prev.mediaId;
    const lumDiff = Math.abs((t.lum || 0) - (pt.lum || 0));
    const warmDiff = Math.abs((t.warm || 0) - (pt.warm || 0));
    const sameFamily = sameMedia || (toneFamily(t) === toneFamily(pt) && lumDiff < 0.24 && warmDiff < 0.28);
    let type = 'dissolve', dur = baseDur, why = '같은 장면 계열 → 부드러운 크로스 디졸브';
    if (role === 'highlight' && pRole !== 'highlight') {
      type = 'softzoom'; dur = Math.min(0.32, baseDur); why = '하이라이트 진입 → 짧은 소프트 줌 디졸브';
    } else if (role === 'ending' && pRole !== 'ending') {
      type = 'dip'; dur = baseDur + 0.15; why = '마무리 단계 진입 → 여유 있는 블랙 페이드';
    } else if (!sameFamily) {
      if (lumDiff >= 0.28 || warmDiff >= 0.3) {
        type = (t.lum - pt.lum) > 0.12 ? 'dipwhite' : 'dip';
        dur = baseDur + 0.1; why = type === 'dipwhite' ? '밝은 장면으로 분위기 전환 → 화이트 글로우 페이드' : '어두운 장면으로 분위기 전환 → 블랙 페이드';
      } else {
        type = 'dissolve'; dur = baseDur + 0.1; why = '다른 장면 계열 → 살짝 긴 크로스 디졸브';
      }
    } else if (pRole !== role) {
      type = 'dissolve'; dur = baseDur + 0.1; why = '아크 전환 → 살짝 긴 크로스 디졸브';
    }
    dur = fit(dur);
    return { type: type, dur: dur, auto: true, label: TRANS_SHORT[type] + ' ' + trimSec(dur), why: why };
  }
  function transBadgeHTML(i) {
    const tr = resolveTransition(i);
    if (tr.first) return '<span class="badge trans cut" title="첫 컷은 전환 없음">▶ 시작 컷</span>';
    const cls = tr.type === 'cut' ? 'cut' : (tr.auto ? 'auto' : '');
    return '<span class="badge trans ' + cls + '" title="' + escHtml((tr.auto ? '✨ 자동 판단: ' : '') + (tr.why || '')) + '">' + TRANS_ICON[tr.type] + ' ' + (tr.auto ? '자동 → ' : '') + escHtml(tr.label) + '</span>';
  }

  // local 을 컷 길이 밖(전환 중 이전 컷의 켄번즈 연장)까지 허용해 모션이 끊기지 않게 한다
  function drawCutMedia(c, cut, local) {
    const media = getMedia(cut.mediaId);
    if (!media) { c.fillStyle = '#0a0c18'; c.fillRect(0, 0, W, H); return; }
    if (media.needsRelink) {
      c.fillStyle = '#0a0c18'; c.fillRect(0, 0, W, H);
      c.fillStyle = 'rgba(255,255,255,.6)'; c.font = '600 42px ' + FONT_SANS; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('원본 영상 다시 연결 필요', W / 2, H / 2 - 26);
      c.font = '500 30px ' + FONT_SANS; c.fillStyle = 'rgba(255,255,255,.4)';
      c.fillText(String(media.name || '').slice(0, 28), W / 2, H / 2 + 30);
      return;
    }
    const p = clamp(local / Math.max(0.01, cut.duration), 0, 1.4);
    const pm = Math.min(1.4, p);
    // v0.13.0 — 사진·영상 모두 cutMediaTransform(모션 + 프레이밍 확대·초점, 검은 여백 방지 클램프) 경유
    if (media.isVideo) {
      const mt = clamp(cut.inTime + Math.max(0, local), 0, Math.max(0, media.duration - 0.02));
      if (media.kind === 'sample') {
        const m = cutMediaTransform(cut, pm);
        c.save();
        c.translate(W / 2 + m.ox * W, H / 2 + m.oy * H); c.scale(m.s, m.s); c.translate(-W / 2, -H / 2);
        media.drawFull(c, W, H, mt);
        c.restore();
        return;
      }
      const el = media.el;
      if (el && el.readyState >= 2 && el.videoWidth) {
        const m = cutMediaTransform(cut, pm);
        if (__exportDraw) cacheLastVideoFrame(media, el);
        drawCoverTransformed(c, el, el.videoWidth, el.videoHeight, m);
      } else if (__exportDraw && media._lastFrame) {
        // v0.10.1 — 내보내기 중 시킹·디코드 지연으로 프레임이 잠시 비면 마지막 정상 프레임을 그대로 그린다('영상 준비 중…' 문구가 파일에 찍히지 않게)
        const m = cutMediaTransform(cut, pm);
        drawCoverTransformed(c, media._lastFrame, media._lastFrame.width, media._lastFrame.height, m);
      } else {
        c.fillStyle = '#0a0c18'; c.fillRect(0, 0, W, H);
        c.fillStyle = 'rgba(255,255,255,.3)'; c.font = '600 40px ' + FONT_SANS; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('영상 준비 중…', W / 2, H / 2);
      }
    } else {
      const m = cutMediaTransform(cut, pm);
      if (media.kind === 'sample') {
        c.save();
        c.translate(W / 2 + m.ox * W, H / 2 + m.oy * H); c.scale(m.s, m.s); c.translate(-W / 2, -H / 2);
        media.drawFull(c, W, H, 0);
        c.restore();
      } else if (media.el) {
        drawCoverTransformed(c, media.el, media.w, media.h, m);
      }
    }
  }
  // 실제 프레임 블렌딩 전환: 이전 컷의 마지막 켄번즈 모션을 이어 가며 새 컷과 겹친다
  function drawTransition(c, prev, cut, q, tr) {
    const raw = clamp(q, 0, 1);
    const e = easeInOut(raw);
    const type = (tr && tr.type) || 'cut';
    const dur = (tr && tr.dur) || 0.34;
    const prevLocal = prev.duration - 0.001 + raw * dur;
    const nextLocal = raw * dur;
    if (type === 'dissolve' || type === 'softzoom' || type === 'dipwhite') {
      if (type === 'softzoom') {
        c.save(); const s1 = 1 + 0.045 * e; c.translate(W / 2, H / 2); c.scale(s1, s1); c.translate(-W / 2, -H / 2); drawCutMedia(c, prev, prevLocal); c.restore();
        c.save(); c.globalAlpha = e; const s2 = 1 + 0.07 * (1 - e); c.translate(W / 2, H / 2); c.scale(s2, s2); c.translate(-W / 2, -H / 2); drawCutMedia(c, cut, nextLocal); c.restore();
      } else {
        drawCutMedia(c, prev, prevLocal);
        c.save(); c.globalAlpha = e; drawCutMedia(c, cut, nextLocal); c.restore();
        if (type === 'dipwhite') {
          const w = Math.sin(Math.PI * raw);
          c.save(); c.fillStyle = 'rgba(255,250,240,' + (w * 0.55).toFixed(3) + ')'; c.fillRect(0, 0, W, H); c.restore();
        }
      }
    } else if (type === 'dip') {
      // 블랙 페이드: 앞 절반은 이전 컷→블랙, 뒤 절반은 블랙→새 컷
      c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
      if (raw < 0.5) {
        c.save(); c.globalAlpha = clamp(1 - easeInOut(raw / 0.5), 0, 1); drawCutMedia(c, prev, prevLocal); c.restore();
      } else {
        c.save(); c.globalAlpha = clamp(easeInOut((raw - 0.5) / 0.5), 0, 1); drawCutMedia(c, cut, nextLocal); c.restore();
      }
    } else if (type === 'slide') {
      c.save(); c.translate(-W * e, 0); drawCutMedia(c, prev, prevLocal); c.restore();
      c.save(); c.translate(W * (1 - e), 0); drawCutMedia(c, cut, nextLocal); c.restore();
    } else {
      drawCutMedia(c, cut, nextLocal);
    }
  }
  function drawGrade(c, g) {
    // v0.12.0 — 사용자 비네트(0~100%)는 색보정·비네트 레이어에서만 적용(자막·브랜드·안전 영역 미적용)
    const vig = g ? clamp(gradeNum(g.vignette, 0), 0, 100) : 0;
    if (vig > 0) {
      const vg = c.createRadialGradient(W / 2, H * 0.46, W * 0.34, W / 2, H * 0.5, W * 0.98);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,' + (vig / 100 * 0.8).toFixed(3) + ')');
      c.fillStyle = vg; c.fillRect(0, 0, W, H);
    }
    if (state.style === 'daily') {
      const g2 = c.createLinearGradient(0, H * 0.5, 0, H);
      g2.addColorStop(0, 'rgba(255,160,90,0)'); g2.addColorStop(1, 'rgba(255,140,80,.12)');
      c.fillStyle = g2; c.fillRect(0, 0, W, H);
    } else if (state.style === 'info') {
      const g2 = c.createLinearGradient(0, 0, 0, H * 0.4);
      g2.addColorStop(0, 'rgba(34,211,238,.08)'); g2.addColorStop(1, 'rgba(34,211,238,0)');
      c.fillStyle = g2; c.fillRect(0, 0, W, H);
    } else {
      const g2 = c.createLinearGradient(0, 0, 0, H * 0.35);
      g2.addColorStop(0, 'rgba(124,92,255,.08)'); g2.addColorStop(1, 'rgba(124,92,255,0)');
      c.fillStyle = g2; c.fillRect(0, 0, W, H);
    }
  }
  function drawBrand(c) {
    c.save();
    c.font = '700 27px ' + FONT_SANS;
    const txt = '컷플로우 · 시안';
    const tw = c.measureText(txt).width;
    const x = 46, y = 46, w = tw + 64, h = 54;
    fillRRect(c, x, y, w, h, 27, 'rgba(5,6,15,.46)');
    const lg = c.createLinearGradient(x + 18, y, x + 44, y + 26);
    lg.addColorStop(0, '#ff4d8d'); lg.addColorStop(1, '#7c5cff');
    circle(c, x + 30, y + h / 2, 9, lg);
    c.fillStyle = 'rgba(255,255,255,.82)'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(txt, x + 48, y + h / 2 + 1);
    c.restore();
  }
  function drawIdleScreen(c) {
    // v0.9.1 — 매트 스튜디오 팔레트 빈 화면(레거시 핑크/퍼플 그라데이션·가짜 카드 제거, HTML '+ 영상·사진 추가' CTA가 그 위에 올라간다)
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#12151c'); g.addColorStop(0.5, '#0f1115'); g.addColorStop(1, '#0b0d12');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    const r = c.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, W * 0.75);
    r.addColorStop(0, 'rgba(45,212,191,.1)'); r.addColorStop(1, 'rgba(45,212,191,0)');
    c.fillStyle = r; c.fillRect(0, 0, W, H);
  }

  // ---- text layout & subtitles ----
  // v0.8 — 안전 영역 가이드/겹침 판정 상태
  let lastSubBox = null;
  let guideDrawCount = 0;

  // v0.8 — `*강조*` 마크업 + 숫자/#해시태그 자동 강조 파싱
  const AUTO_HL_HASH_RE = /^#[^\s#]+$/;
  function looksAutoHighlight(tok) {
    tok = String(tok || '');
    if (!tok) return false;
    if (/\d/.test(tok)) return true;
    if (AUTO_HL_HASH_RE.test(tok)) return true;
    return false;
  }
  // 원문 → 문단별 { ch, accent } 배열 (*강조* 수동 + autoHl 시 숫자·#해시태그 토큰 자동)
  function parseSubChars(raw, autoHl) {
    const paras = []; let cur = []; let on = false;
    for (const ch of String(raw == null ? '' : raw)) {
      if (ch === '*') { on = !on; continue; }
      if (ch === '\n') { paras.push(cur); cur = []; continue; }
      cur.push({ ch: ch, accent: on, auto: false });
    }
    paras.push(cur);
    if (autoHl) {
      for (const pa of paras) {
        let tok = [];
        const flushTok = () => {
          if (tok.length) {
            const t = tok.map((x) => x.ch).join('');
            if (looksAutoHighlight(t)) tok.forEach((x) => { x.auto = true; });
            tok = [];
          }
        };
        for (const cc of pa) { if (cc.ch === ' ') flushTok(); else tok.push(cc); }
        flushTok();
      }
    }
    return paras.map((pa) => pa.map((cc) => ({ ch: cc.ch, accent: !!(cc.accent || cc.auto) })));
  }
  function parseSubMarkup(raw, autoHl) {
    const paras = parseSubChars(raw, autoHl);
    return paras.map((pa) => {
      const runs = []; let cur = null;
      for (const cc of pa) {
        if (!cur || cur.accent !== cc.accent) { cur = { text: cc.ch, accent: cc.accent }; runs.push(cur); }
        else cur.text += cc.ch;
      }
      return { text: pa.map((x) => x.ch).join(''), runs: runs };
    });
  }

  // v0.8 — 키네틱 애니메이션 계산 (순수 함수 — 단위 테스트 대상)
  function easeOutElastic(u) {
    u = clamp(u, 0, 1);
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    return Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
  }
  function kineticInDur(mode, dur, trDur) {
    dur = Math.max(0.1, Number(dur) || 0.1);
    const base = Math.max(0.18, Number(trDur) > 0 ? Number(trDur) : 0.22);
    if (mode === 'type') return Math.min(dur * 0.6, Math.max(0.32, base * 1.5));
    if (mode === 'karaoke') return Math.min(dur * 0.5, 0.14);
    if (mode === 'word') return Math.min(dur * 0.5, 0.16);
    if (mode === 'bounce') return Math.min(dur * 0.45, Math.max(0.3, base * 1.4));
    if (mode === 'glow') return Math.min(dur * 0.4, Math.max(0.24, base * 1.2));
    return Math.min(dur * 0.4, base);
  }
  // 진행률 0..1 — fade/pop/slide는 등장 구간(움직임 완료 시 1), type은 타이핑 구간, karaoke/word는 컷 전체 진행률
  function kineticRaw(mode, local, dur, inDur) {
    dur = Math.max(0.1, Number(dur) || 0.1);
    const t = clamp(Number(local) || 0, 0, dur);
    if (mode === 'karaoke' || mode === 'word') return clamp(t / dur, 0, 1);
    const win = Math.max(0.05, Number(inDur) > 0 ? Number(inDur) : kineticInDur(mode, dur, 0));
    return clamp(t / win, 0, 1);
  }
  function kineticProgress(mode, local, dur, inDur) {
    const u = kineticRaw(mode, local, dur, inDur);
    if (mode === 'fade' || mode === 'pop' || mode === 'slide') return easeOut(u);
    return u; // type · karaoke · word · bounce · glow: 선형 0..1
  }
  function kineticScale(mode, local, dur, inDur) {
    if (mode !== 'pop') return 1;
    const u = kineticRaw('pop', local, dur, inDur);
    if (u <= 0) return 0.55;
    if (u >= 1) return 1;
    return 0.55 + 0.45 * easeOutElastic(u);
  }
  function kineticSlideOffset(mode, local, dur, inDur, fs) {
    if (mode !== 'slide') return 0;
    const p = kineticProgress('slide', local, dur, inDur);
    return (1 - p) * (Number(fs) || 80) * 1.1;
  }
  // v0.13.0 — 바운스(탄성 점프) · 글로우(발광 펄스) · 워드 컷(단어 단독 표시) 순수 헬퍼
  function easeOutBounce(u) {
    u = clamp(u, 0, 1);
    const n1 = 7.5625, d1 = 2.75;
    if (u < 1 / d1) return n1 * u * u;
    if (u < 2 / d1) { u -= 1.5 / d1; return n1 * u * u + 0.75; }
    if (u < 2.5 / d1) { u -= 2.25 / d1; return n1 * u * u + 0.9375; }
    u -= 2.625 / d1; return n1 * u * u + 0.984375;
  }
  // 등장 구간: 아래(+0.9fs)에서 통통 튀어 올라 안착(0.7→1.0배) · 컷 36~68% 강조 구간: 작게 두 번 통통(위로 -0.14fs, +0.035배)
  function kineticBounce(local, dur, inDur, fs) {
    dur = Math.max(0.1, Number(dur) || 0.1);
    const win = Math.max(0.05, Number(inDur) > 0 ? Number(inDur) : kineticInDur('bounce', dur, 0));
    const t = clamp(Number(local) || 0, 0, dur);
    const u = clamp(t / win, 0, 1);
    const fsz = Number(fs) || 80;
    let ty = (1 - easeOutBounce(u)) * fsz * 0.9;
    let scale = 0.7 + 0.3 * easeOutBounce(u);
    const p = t / dur;
    if (p > 0.36 && p < 0.68) {
      const e = (p - 0.36) / 0.32;
      const hop = Math.abs(Math.sin(e * Math.PI * 2)) * (1 - e * 0.35);
      ty -= hop * fsz * 0.14;
      scale += hop * 0.035;
    }
    return { ty: ty, scale: scale };
  }
  function kineticGlowPulse(local) {
    const t = Math.max(0, Number(local) || 0);
    return 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 1.4 - Math.PI / 2);
  }
  // 줄 정보(runs)에서 공백 기준 단어 토큰 추출 — 워드 컷 모드용(강조 여부 포함)
  function subtitleWordTokens(lines) {
    const out = [];
    (lines || []).forEach((l) => {
      let cur = null;
      (l.runs || []).forEach((r) => {
        for (const ch of String(r.text || '')) {
          if (ch === ' ') { if (cur) { out.push(cur); cur = null; } }
          else {
            if (!cur) cur = { text: '', accent: false };
            cur.text += ch;
            if (r.accent) cur.accent = true;
          }
        }
      });
      if (cur) out.push(cur);
    });
    return out;
  }
  // 워드 컷: 진행률에 맞는 단어 인덱스와 그 단어 슬롯 안에서의 경과 시간(초)
  function kineticWordAt(local, dur, tokens) {
    const n = tokens ? tokens.length : 0;
    if (!n) return { index: -1, token: null, localIn: 0, slotDur: 0, progress: 0 };
    const d = Math.max(0.1, Number(dur) || 0.1);
    const progress = clamp((Number(local) || 0) / d, 0, 1);
    const slotDur = d / n;
    const index = Math.min(n - 1, Math.floor(progress * n));
    const localIn = clamp((Number(local) || 0) - index * slotDur, 0, slotDur);
    return { index: index, token: tokens[index], localIn: localIn, slotDur: slotDur, progress: progress };
  }
  // 워드 컷 스케일 펀치: 단어가 바뀌는 순간 1.16배 → 0.11초 안에 1.0으로 안착
  function kineticWordPunch(localIn) {
    const t = clamp(Number(localIn) || 0, 0, 10);
    return 1 + 0.16 * (1 - easeOut(clamp(t / 0.11, 0, 1)));
  }

  // v0.8 — 9:16 안전 영역 겹침 판정 (순수 함수)
  function rectIntersectArea(a, b) {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return x * y;
  }
  function checkSubtitleSafeZone(box, platform) {
    const z = SAFE_ZONES[platform] || SAFE_ZONES.off;
    const out = { platform: z.id, safe: true, hits: [], zone: z };
    if (!box || !(box.w > 0) || !(box.h > 0) || !z.rects.length) return out;
    const boxArea = box.w * box.h;
    for (const r of z.rects) {
      const area = rectIntersectArea(box, r);
      if (area > 0) {
        const ratio = area / boxArea;
        if (ratio >= 0.04) out.hits.push({ id: r.id, label: r.label, short: r.short, area: area, ratio: ratio });
      }
    }
    out.hits.sort((a, b) => b.area - a.area);
    out.safe = out.hits.length === 0;
    if (out.hits.length) out.primary = out.hits[0];
    return out;
  }
  // 내보내기(export:true) 녹화 프레임에는 절대 그리지 않는다
  function shouldDrawSafeZone(opts) {
    if (opts && opts.export) return false;
    const z = SAFE_ZONES[state.safeZone];
    return !!(z && z.rects && z.rects.length);
  }
  function subtitleMetrics(c, raw, opts) {
    opts = opts || {};
    const P = SUBS[opts.subPreset || state.subPreset] || SUBS.shorts;
    const fs = P.size * (Number(opts.subSize != null ? opts.subSize : state.subSize) || 1);
    const font = P.weight + ' ' + fs + 'px ' + (P.serif ? FONT_SERIF : FONT_SANS);
    c.save(); c.font = font; c.textBaseline = 'middle'; c.textAlign = 'left';
    const lines = wrapSmart(c, String(raw || '').trim(), W * P.maxW, !!opts.autoHl);
    c.restore();
    const lh = fs * P.lh;
    const blockH = lines.length * lh;
    const maxW = lines.length ? Math.max.apply(null, lines.map((l) => l.w)) : 0;
    return { P: P, fs: fs, font: font, lines: lines, lh: lh, blockH: blockH, maxW: maxW };
  }
  function subtitleBoxAt(pos, m) {
    const blockH = (m && m.blockH) || 0, maxW = (m && m.maxW) || 0;
    let topY;
    if (pos === 'top') topY = H * 0.14;
    else if (pos === 'mid') topY = H * 0.5 - blockH / 2;
    else topY = H * 0.83 - blockH;
    return { x: (W - maxW) / 2, y: topY, w: maxW, h: blockH };
  }

  function wrapSmart(c, raw, maxWidth, autoHl) {
    const paras = parseSubChars(raw, !!autoHl);
    const lines = [];
    for (const pa of paras) {
      const words = []; let w = [];
      for (const cch of pa) { if (cch.ch === ' ') { if (w.length) { words.push(w); w = []; } } else w.push(cch); }
      if (w.length) words.push(w);
      let line = []; let lineW = 0;
      const flush = () => { if (line.length) lines.push(line); line = []; lineW = 0; };
      for (const word of words) {
        const wordText = word.map((x) => x.ch).join('');
        const ww = c.measureText(wordText).width;
        const spaceW = line.length ? c.measureText(' ').width : 0;
        if (line.length && lineW + spaceW + ww > maxWidth) flush();
        if (ww > maxWidth) {
          for (const chh of word) {
            const cw = c.measureText(chh.ch).width;
            if (line.length && lineW + cw > maxWidth) flush();
            line.push(chh); lineW += cw;
          }
        } else {
          if (line.length) { line.push({ ch: ' ', accent: false }); lineW += spaceW; }
          for (const chh of word) { line.push(chh); lineW += c.measureText(chh.ch).width; }
        }
      }
      flush();
    }
    return lines.map((line) => {
      const runs = []; let cur = null;
      for (const chh of line) {
        if (!cur || cur.accent !== chh.accent) { cur = { text: chh.ch, accent: chh.accent }; runs.push(cur); }
        else cur.text += chh.ch;
      }
      for (const rnn of runs) rnn.w = c.measureText(rnn.text).width;
      const text = line.map((x) => x.ch).join('');
      return { runs, text, w: runs.reduce((a, rr2) => a + rr2.w, 0) };
    });
  }

  // v0.8 — 키네틱 자막 렌더러 (팝 · 슬라이드업 · 타이핑 · 단어 강조 + 프리셋 4종 스타일 유지)
  function drawLineTyped(c, line, x0, y, maxChars, strokeW, accent, textCol, pv) {
    let drawn = 0;
    let x = x0;
    for (const r of line.runs) {
      if (maxChars <= 0) break;
      const part = r.text.slice(0, maxChars);
      if (part) {
        if (strokeW > 0) { c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = strokeW; c.strokeText(part, x, y); }
        c.fillStyle = r.accent ? accent : textCol;
        c.fillText(part, x, y);
        x += c.measureText(part).width;
        drawn += part.length;
        maxChars -= part.length;
      }
    }
    return { drawn: drawn, x: x, y: y };
  }
  function layoutLineWords(c, line, lineIdx) {
    const words = [];
    const chars = [];
    for (const r of line.runs) for (const ch of r.text) chars.push({ ch: ch, accent: !!r.accent });
    let x = W / 2 - line.w / 2;
    let cur = null;
    const push = () => {
      if (cur) { cur.w = c.measureText(cur.text).width; cur.x = cur.x0; words.push(cur); x = cur.x0 + cur.w; cur = null; }
    };
    for (const cc of chars) {
      if (cc.ch === ' ') {
        push();
        x += c.measureText(' ').width;
      } else {
        if (!cur) cur = { line: lineIdx, x0: x, x: x, text: '', accent: false, w: 0 };
        cur.text += cc.ch;
        if (cc.accent) cur.accent = true;
      }
    }
    push();
    return words;
  }
  function drawSubtitleKinetic(c, cut, local, tr, m, accent, topY) {
    const mode = state.subAnim;
    const P = m.P, fs = m.fs, lines = m.lines, lh = m.lh, blockH = m.blockH, maxW = m.maxW;
    const cd = Math.max(0.1, cut.duration || 0.1);
    const trDur = (tr && tr.dur > 0) ? tr.dur : 0;
    const inDur = kineticInDur(mode, cd, trDur);
    const progress = kineticProgress(mode, local, cd, inDur);
    const foutDur = Math.min(cd * 0.32, 0.22);
    const aOut = easeInOut(clamp((cd - local) / foutDur, 0, 1));
    const cx = W / 2, cy = topY + blockH / 2;
    let alpha = aOut;
    let scale = 1, ty = 0;
    if (mode === 'pop') {
      scale = kineticScale('pop', local, cd, inDur);
      alpha *= clamp(kineticRaw('pop', local, cd, inDur) / 0.3, 0, 1) * aOut;
    } else if (mode === 'slide') {
      ty = kineticSlideOffset('slide', local, cd, inDur, fs);
      alpha *= progress * aOut;
    } else if (mode === 'bounce') {
      // v0.13.0 — 바운스: 등장 탄성 점프 + 컷 중반 강조 호핑
      const bo = kineticBounce(local, cd, inDur, fs);
      ty = bo.ty; scale = bo.scale;
      alpha *= clamp(local / 0.1, 0, 1) * aOut;
    } else if (mode === 'glow') {
      alpha *= clamp(local / 0.14, 0, 1) * aOut;
    } else if (mode === 'word') {
      alpha = clamp(local / 0.12, 0, 1);
    } else if (mode === 'type') {
      alpha *= clamp(local / 0.12, 0, 1) * aOut;
    } else if (mode === 'karaoke') {
      alpha *= clamp(local / 0.12, 0, 1) * aOut;
    }
    alpha = clamp(alpha, 0, 1);
    const strokeW = P.pv === 'p-shorts' ? fs * P.stroke : 0;
    const textCol = P.pv === 'p-serif' ? '#FFF7EA' : '#ffffff';

    c.save();
    c.font = m.font; c.textBaseline = 'middle'; c.textAlign = 'left';
    c.lineJoin = 'round'; c.miterLimit = 2;
    c.translate(cx, cy + ty); c.scale(scale, scale); c.translate(-cx, -cy);
    c.globalAlpha = alpha;

    if (P.pv === 'p-neon' && mode !== 'word') {
      const padX = fs * 0.55, padY = fs * 0.36;
      const boxW = Math.min(W * 0.92, maxW + padX * 2), boxH = blockH + padY * 2;
      const bx = (W - boxW) / 2, by = topY - padY;
      c.save();
      c.shadowColor = accent; c.shadowBlur = 34;
      roundRect(c, bx, by, boxW, boxH, fs * 0.32); c.fillStyle = 'rgba(9,10,28,.8)'; c.fill();
      c.strokeStyle = accent; c.lineWidth = 5; c.stroke();
      c.shadowBlur = 12; c.stroke();
      c.restore();
    }
    if (P.pv === 'p-minimal' || P.pv === 'p-serif') {
      c.shadowColor = P.pv === 'p-serif' ? 'rgba(0,0,0,.68)' : 'rgba(0,0,0,.62)';
      c.shadowBlur = P.pv === 'p-serif' ? 18 : 16;
      c.shadowOffsetY = P.pv === 'p-serif' ? 4 : 5;
    }

    if (mode === 'word') {
      // v0.13.0 — 워드 컷: 한 단어(어절)만 화면 중앙에 큼직하게 단독 표시, 진행률에 따라 단어가 바뀜
      const tokens = subtitleWordTokens(lines);
      const st = kineticWordAt(local, cd, tokens);
      if (st.index >= 0 && st.token) {
        const wordText = st.token.text;
        c.font = m.font;
        const baseW = Math.max(1, c.measureText(wordText).width);
        const wordFs = Math.max(fs * 0.9, Math.min(fs * 1.5, fs * (W * 0.86) / baseW));
        const wFont = P.weight + ' ' + wordFs + 'px ' + (P.serif ? FONT_SERIF : FONT_SANS);
        c.font = wFont;
        const wordW = c.measureText(wordText).width;
        const wStroke = P.pv === 'p-shorts' ? wordFs * P.stroke : 0;
        const punch = kineticWordPunch(st.localIn);
        const wAlpha = clamp(st.localIn / 0.07, 0, 1) * aOut;
        c.save();
        c.globalAlpha = clamp(alpha * wAlpha, 0, 1);
        c.translate(cx, cy); c.scale(punch, punch); c.translate(-cx, -cy);
        c.font = wFont;
        const wx = cx - wordW / 2;
        if (wStroke > 0) {
          c.save(); c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
          c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = wStroke; c.strokeText(wordText, wx, cy);
          c.restore();
        }
        c.fillStyle = st.token.accent ? accent : textCol;
        c.fillText(wordText, wx, cy);
        c.restore();
        // 안전 영역 겹침 판정도 실제로 그린 단어 상자 기준으로 갱신
        lastSubBox = { x: cx - wordW / 2, y: cy - wordFs * 0.56, w: wordW, h: wordFs * 1.12 };
      }
    } else if (mode === 'type') {
      const totalChars = lines.reduce((a, l) => a + l.text.length, 0);
      const vis = Math.min(totalChars, Math.floor(totalChars * progress + 1e-6));
      let remain = vis, cursor = null;
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2;
        const x0 = W / 2 - l.w / 2;
        if (remain > 0) {
          const res = drawLineTyped(c, l, x0, y, remain, strokeW, accent, textCol, P.pv);
          remain -= res.drawn;
          if (remain <= 0) cursor = { x: res.x, y: y };
        }
        if (i === 0 && remain <= 0 && !cursor) cursor = { x: x0, y: y };
      });
      if (progress < 1) {
        c.save();
        c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
        const cxp = cursor ? cursor.x : W / 2;
        const cyp = cursor ? cursor.y : topY + lh / 2;
        c.fillStyle = accent; c.globalAlpha = alpha * 0.9;
        c.fillRect(cxp + fs * 0.06, cyp - fs * 0.44, fs * 0.42, fs * 0.88);
        c.restore();
      }
    } else if (mode === 'karaoke') {
      const words = [];
      lines.forEach((l, i) => { layoutLineWords(c, l, i).forEach((w) => words.push(w)); });
      const active = words.length ? Math.min(words.length - 1, Math.floor(progress * words.length)) : -1;
      if (active >= 0) {
        const w = words[active];
        const y = topY + lh * w.line + lh / 2;
        c.save();
        c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
        fillRRect(c, w.x - fs * 0.12, y - lh * 0.44, w.w + fs * 0.24, lh * 0.88, fs * 0.18, accent);
        c.restore();
      }
      words.forEach((w, i) => {
        const y = topY + lh * w.line + lh / 2;
        if (i === active) {
          c.save();
          c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
          c.fillStyle = '#0b0c14';
          c.fillText(w.text, w.x, y);
          c.restore();
        } else if (i < active) {
          c.fillStyle = accent;
          c.fillText(w.text, w.x, y);
        } else {
          if (strokeW > 0) { c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = strokeW; c.strokeText(w.text, w.x, y); }
          c.fillStyle = w.accent ? accent : textCol;
          c.fillText(w.text, w.x, y);
        }
      });
    } else if (mode === 'glow') {
      // v0.13.0 — 글로우: 강조색 다중 스트로크 + shadowBlur가 은은하게 맥동(1.4Hz), 본문은 외곽선·채우기로 가독성 유지
      const pulse = kineticGlowPulse(local);
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2;
        const x0 = W / 2 - l.w / 2;
        c.save();
        c.shadowColor = accent;
        c.shadowBlur = fs * (0.22 + 0.36 * pulse);
        c.strokeStyle = accent;
        c.lineWidth = Math.max(2, fs * 0.07);
        c.strokeText(l.text, x0, y);
        c.strokeText(l.text, x0, y);
        c.restore();
        if (strokeW > 0) {
          c.save();
          c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
          c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = strokeW; c.strokeText(l.text, x0, y);
          c.restore();
        }
        let x = x0;
        for (const r of l.runs) {
          c.fillStyle = r.accent ? accent : textCol;
          c.fillText(r.text, x, y);
          x += r.w;
        }
      });
    } else {
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2;
        const x0 = W / 2 - l.w / 2;
        let x = x0;
        if (strokeW > 0) { c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = strokeW; c.strokeText(l.text, x0, y); }
        for (const r of l.runs) {
          c.fillStyle = r.accent ? accent : textCol;
          c.fillText(r.text, x, y);
          x += r.w;
        }
      });
    }

    if (P.pv === 'p-serif' && mode !== 'word') {
      c.save();
      c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
      const lineW = fs * 1.1, cyTop = topY - fs * 0.62, cyBot = topY + blockH + fs * 0.42;
      c.strokeStyle = accent; c.lineWidth = 3; c.fillStyle = accent; c.globalAlpha = alpha * 0.92;
      [cyTop, cyBot].forEach((cyy) => {
        c.beginPath(); c.moveTo(W / 2 - lineW / 2, cyy); c.lineTo(W / 2 - fs * 0.2, cyy); c.stroke();
        c.beginPath(); c.moveTo(W / 2 + fs * 0.2, cyy); c.lineTo(W / 2 + lineW / 2, cyy); c.stroke();
        c.beginPath(); c.arc(W / 2, cyy, 5, 0, 7); c.fill();
      });
      c.restore();
    }
    c.restore();
  }

  function drawSubtitle(c, cut, local, tr) {
    lastSubBox = null;
    if (!state.subsOn) return;
    const raw = (cut.text || '').trim();
    if (!raw) return;
    const m = subtitleMetrics(c, raw, { subPreset: state.subPreset, subSize: state.subSize, autoHl: state.subAutoHl });
    if (!m.lines.length) return;
    const P = m.P, fs = m.fs, font = m.font, lines = m.lines, lh = m.lh, blockH = m.blockH, maxW = m.maxW;
    const accent = state.accent || '#FFD84D';
    // v0.6 — 전환 타이밍에 맞춘 부드러운 fade-in / fade-out + 미세 슬라이드 업
    const cd = Math.max(0.1, cut.duration || 0.1);
    const finDur = Math.min(cd * 0.4, Math.max(0.18, (tr && tr.dur > 0) ? tr.dur : 0.22));
    const foutDur = Math.min(cd * 0.32, 0.22);
    const aIn = easeOut(clamp(local / finDur, 0, 1));
    const aOut = easeInOut(clamp((cd - local) / foutDur, 0, 1));
    const fadeA = aIn * aOut;
    const slideY = (1 - aIn) * fs * 0.26 - (1 - aOut) * fs * 0.14;
    let topY;
    if (state.subPos === 'top') topY = H * 0.14;
    else if (state.subPos === 'mid') topY = H * 0.5 - blockH / 2;
    else topY = H * 0.83 - blockH;
    lastSubBox = { x: (W - maxW) / 2, y: topY, w: maxW, h: blockH };
    // v0.8 — 키네틱 자막(팝 · 슬라이드업 · 타이핑 · 단어 강조)
    if (state.subAnim && state.subAnim !== 'fade' && SUB_ANIM[state.subAnim]) {
      drawSubtitleKinetic(c, cut, local, tr, m, accent, topY);
      return;
    }
    c.save();
    c.font = font; c.textBaseline = 'middle'; c.textAlign = 'left';

    if (P.pv === 'p-shorts') {
      const cx = W / 2, cy = topY + blockH / 2;
      const pop = 1 + (1 - easeOut(clamp(local / finDur, 0, 1))) * 0.16;
      c.translate(cx, cy + slideY); c.scale(pop, pop); c.translate(-cx, -cy);
      c.globalAlpha = fadeA;
      c.lineJoin = 'round'; c.miterLimit = 2;
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2; const x0 = cx - l.w / 2;
        c.strokeStyle = 'rgba(0,0,0,.95)'; c.lineWidth = fs * P.stroke;
        c.strokeText(l.text, x0, y);
        let x = x0;
        for (const r of l.runs) { c.fillStyle = r.accent ? accent : '#ffffff'; c.fillText(r.text, x, y); x += r.w; }
      });
    } else if (P.pv === 'p-minimal') {
      c.globalAlpha = fadeA; c.translate(0, slideY + (1 - aIn) * 14);
      c.shadowColor = 'rgba(0,0,0,.62)'; c.shadowBlur = 16; c.shadowOffsetY = 5;
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2; let x = W / 2 - l.w / 2;
        for (const r of l.runs) { c.fillStyle = r.accent ? accent : '#ffffff'; c.fillText(r.text, x, y); x += r.w; }
      });
    } else if (P.pv === 'p-neon') {
      const padX = fs * 0.55, padY = fs * 0.36;
      const boxW = Math.min(W * 0.92, maxW + padX * 2), boxH = blockH + padY * 2;
      const bx = (W - boxW) / 2, by = topY - padY;
      const pop = 1 + (1 - easeOut(clamp(local / finDur, 0, 1))) * 0.12;
      c.translate(W / 2, topY + blockH / 2 + slideY); c.scale(pop, pop); c.translate(-W / 2, -(topY + blockH / 2));
      c.globalAlpha = fadeA;
      c.shadowColor = accent; c.shadowBlur = 34;
      roundRect(c, bx, by, boxW, boxH, fs * 0.32); c.fillStyle = 'rgba(9,10,28,.8)'; c.fill();
      c.strokeStyle = accent; c.lineWidth = 5; c.stroke();
      c.shadowBlur = 12; c.stroke();
      c.shadowBlur = 0; c.shadowColor = 'transparent';
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2; let x = W / 2 - l.w / 2;
        for (const r of l.runs) { c.fillStyle = r.accent ? accent : '#ffffff'; c.fillText(r.text, x, y); x += r.w; }
      });
    } else {
      const a = easeInOut(clamp(local / Math.max(0.25, finDur + 0.18), 0, 1));
      const serifA = a * aOut;
      c.globalAlpha = serifA; c.translate(0, slideY + (1 - a) * 18);
      c.shadowColor = 'rgba(0,0,0,.68)'; c.shadowBlur = 18; c.shadowOffsetY = 4;
      lines.forEach((l, i) => {
        const y = topY + lh * i + lh / 2; let x = W / 2 - l.w / 2;
        for (const r of l.runs) { c.fillStyle = r.accent ? accent : '#FFF7EA'; c.fillText(r.text, x, y); x += r.w; }
      });
      c.shadowBlur = 0; c.shadowColor = 'transparent'; c.shadowOffsetY = 0;
      const lineW = fs * 1.1, cyTop = topY - fs * 0.62, cyBot = topY + blockH + fs * 0.42;
      c.strokeStyle = accent; c.lineWidth = 3; c.fillStyle = accent; c.globalAlpha = serifA * 0.92;
      [cyTop, cyBot].forEach((cyy) => {
        c.beginPath(); c.moveTo(W / 2 - lineW / 2, cyy); c.lineTo(W / 2 - fs * 0.2, cyy); c.stroke();
        c.beginPath(); c.moveTo(W / 2 + fs * 0.2, cyy); c.lineTo(W / 2 + lineW / 2, cyy); c.stroke();
        c.beginPath(); c.arc(W / 2, cyy, 5, 0, 7); c.fill();
      });
    }
    c.restore();
  }

  // v0.8 — 9:16 안전 영역 가이드 오버레이 (미리보기 전용: renderProject의 opts.export=true에서는 호출되지 않는다)
  function guidePill(c, text, x, y, bg, fg, fontPx) {
    c.save();
    c.font = '800 ' + (fontPx || 26) + 'px ' + FONT_SANS;
    c.textBaseline = 'middle'; c.textAlign = 'left';
    const tw = c.measureText(String(text || '')).width;
    const h = (fontPx || 26) + 16;
    fillRRect(c, x, y, tw + 26, h, h / 2, bg);
    c.fillStyle = fg; c.fillText(String(text || ''), x + 13, y + h / 2 + 1);
    c.restore();
  }
  function drawSafeZoneOverlay(c) {
    const z = SAFE_ZONES[state.safeZone];
    if (!z || !z.rects.length) return;
    guideDrawCount++;
    c.save();
    // 1) 플랫폼 UI가 덮는 위험 영역(반투명 빨강 + 점선)
    for (const r of z.rects) {
      c.fillStyle = 'rgba(255, 71, 108, 0.24)';
      c.fillRect(r.x, r.y, r.w, r.h);
      c.save();
      c.strokeStyle = 'rgba(255, 130, 150, 0.88)'; c.lineWidth = 4; c.setLineDash([18, 12]);
      c.strokeRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
      c.restore();
      if (r.id === 'right') guidePill(c, r.short, r.x + 8, r.y + 10, 'rgba(140, 16, 44, 0.88)', '#ffdbe3', 22);
      else guidePill(c, '🚫 ' + r.short, 20, r.y + 18, 'rgba(140, 16, 44, 0.88)', '#ffdbe3', 28);
    }
    // 2) 안전 영역 외곽선(초록 점선)
    const pad = 12;
    const sx = pad, sy = z.top + pad, sw = Math.max(0, z.rightX - pad * 2), sh = Math.max(0, H - z.bottom - z.top - pad * 2);
    c.save();
    c.strokeStyle = 'rgba(80, 240, 170, 0.85)'; c.lineWidth = 5; c.setLineDash([22, 14]);
    c.strokeRect(sx, sy, sw, sh);
    c.restore();
    guidePill(c, '✅ 안전 영역', sx + 14, sy + 14, 'rgba(8, 70, 48, 0.9)', '#b9ffd9', 28);
    // 3) 플랫폼 배지 (미리보기 전용 안내)
    c.save();
    c.font = '800 30px ' + FONT_SANS; c.textBaseline = 'middle'; c.textAlign = 'center';
    const title = z.label + ' 안전 영역 가이드 · 미리보기 전용';
    const tw = c.measureText(title).width;
    const bw = tw + 44, bh = 54;
    const bx = (W - bw) / 2, by = Math.max(120, z.top - bh - 20);
    fillRRect(c, bx, by, bw, bh, 27, 'rgba(8, 10, 24, 0.82)', 'rgba(124, 92, 255, 0.8)', 3);
    c.fillStyle = '#e9e3ff'; c.fillText(title, W / 2, by + bh / 2 + 1);
    c.restore();
    c.restore();
  }
  // 현재 자막 상자(lastSubBox)와 플랫폼 안전 영역의 겹침을 DOM 칩·안내문으로 반영
  function updateSafeZoneUI() {
    const chip = $('#safeChip'); const note = $('#safeZoneNote');
    const plat = state.safeZone || 'off';
    const z = SAFE_ZONES[plat] || SAFE_ZONES.off;
    if (plat === 'off' || !z.rects.length) {
      if (chip) { chip.hidden = true; chip.textContent = ''; chip.className = 'safe-chip'; }
      if (note) { note.textContent = '9:16 안전 영역 가이드 꺼짐 — 미리보기 캔버스에만 표시되고 내보내기(WebM)에는 찍히지 않아요.'; note.className = 'micro safe-note'; }
      return { platform: 'off', safe: true, hits: [] };
    }
    const chk = checkSubtitleSafeZone(lastSubBox, plat);
    if (chip) {
      if (!state.subsOn || !lastSubBox) { chip.hidden = true; chip.textContent = ''; chip.className = 'safe-chip'; }
      else if (!chk.safe && chk.primary) {
        chip.hidden = false;
        chip.className = 'safe-chip warn';
        chip.textContent = SAFE_CHIP_MSG[chk.primary.id] || '⚠ UI 겹침 주의';
        chip.title = z.label + ' · ' + chk.primary.label + ' 영역과 자막이 ' + Math.round(chk.primary.ratio * 100) + '% 겹쳐요';
      } else {
        chip.hidden = false;
        chip.className = 'safe-chip ok';
        chip.textContent = '✅ ' + z.label + ' 안전 영역';
        chip.title = '현재 자막이 ' + z.label + ' 안전 영역 안에 있어요';
      }
    }
    if (note) {
      if (!state.subsOn) { note.textContent = '자막 표시가 꺼져 있어요.'; note.className = 'micro safe-note'; }
      else if (!lastSubBox) { note.textContent = '자막이 있는 컷에서 겹침을 자동으로 확인해요.'; note.className = 'micro safe-note'; }
      else if (!chk.safe && chk.primary) {
        note.textContent = '⚠ ' + z.label + ' · ' + chk.primary.label + ' 영역과 ' + Math.round(chk.primary.ratio * 100) + '% 겹침 — [🎯 안전 위치로 이동]을 누르면 안전한 중앙으로 옮겨요.';
        note.className = 'micro safe-note warn';
      } else {
        note.textContent = '✅ ' + z.label + ' 안전 영역 안에 있어요 · ' + z.note;
        note.className = 'micro safe-note ok';
      }
    }
    return chk;
  }
  function setSubAnim(id) {
    if (SUB_ANIM_IDS.indexOf(id) < 0) return false;
    state.subAnim = id; syncSubUI(); render();
    History.push('자막 애니메이션 변경');
    const a = SUB_ANIM[id];
    toast('자막 애니메이션 「' + a.label + '」 — ' + a.desc);
    return true;
  }
  function setSafeZone(id) {
    if (SAFE_ZONE_IDS.indexOf(id) < 0) id = 'off';
    if (id !== 'off') lastSafePlatform = id;
    state.safeZone = id; syncSubUI(); render();
    History.push('안전 영역 가이드 변경');
    const z = SAFE_ZONES[id];
    toast(id === 'off' ? '안전 영역 가이드 꺼짐 — 미리보기 전용이라 내보내기에는 찍히지 않아요' : '9:16 안전 영역 가이드 「' + z.label + '」 — 미리보기 캔버스에만 표시되고 내보내기 파일(MP4·WebM)에는 찍히지 않아요');
    return true;
  }
  function safeMoveSubtitle() {
    const plat = state.safeZone || 'off';
    if (plat === 'off' || !SAFE_ZONES[plat] || !SAFE_ZONES[plat].rects.length) {
      toast('먼저 안전 영역 가이드에서 플랫폼(Shorts/Reels/TikTok)을 선택해 주세요'); return false;
    }
    const cut = state.cuts[findCutIndexAt(state.time)];
    const raw = cut ? String(cut.text || '').trim() : '';
    const curSize = Math.round((Number(state.subSize) || 1) * 100) / 100;
    const P = SUBS[state.subPreset] || SUBS.shorts;
    const calcDims = (size) => {
      const m = raw ? subtitleMetrics(ctx, raw, { subPreset: state.subPreset, subSize: size, autoHl: state.subAutoHl }) : null;
      return (m && m.lines.length) ? m : { blockH: P.size * size * P.lh, maxW: W * 0.6 };
    };
    const order = ['bottom', 'mid', 'top'];
    // 1) 현재 크기에서 안전한 위치를 먼저 찾고, 없으면 글자 크기를 5%씩 줄여(최소 70%) 안전 영역에 맞춘다
    const sizes = [curSize];
    for (let s = Math.round((curSize - 0.05) * 100) / 100; s >= 0.7 - 1e-9; s = Math.round((s - 0.05) * 100) / 100) sizes.push(s);
    let best = null;
    for (const size of sizes) {
      const dims = calcDims(size);
      for (const pos of order) {
        const chk = checkSubtitleSafeZone(subtitleBoxAt(pos, dims), plat);
        const score = chk.hits.reduce((a, h) => a + h.ratio, 0);
        if (chk.safe) { best = { pos: pos, size: size, safe: true, score: 0 }; break; }
        if (!best || score < best.score) best = { pos: pos, size: size, safe: false, score: score };
      }
      if (best && best.safe) break;
    }
    const picked = best ? best.pos : 'mid';
    const pickedSize = best ? best.size : curSize;
    const sizeChanged = Math.abs(pickedSize - curSize) > 1e-6;
    if (picked === state.subPos && !sizeChanged) {
      toast(best && best.safe ? '자막이 이미 안전 영역 안에 있어요 (' + SAFE_ZONES[plat].label + ')' : '더 안전하게 옮길 위치가 없어요 — 자막을 줄이거나 문장을 나눠 보세요');
      return false;
    }
    state.subPos = picked;
    state.subSize = pickedSize;
    syncSubUI(); render();
    History.push('자막 안전 위치로 이동');
    const posName = ({ top: '상단', mid: '중앙', bottom: '하단' })[picked] || picked;
    const sizeNote = sizeChanged ? ' · 글자 크기를 ' + Math.round(pickedSize * 100) + '%로 줄여 안전 영역에 맞췄어요' : '';
    toast('🎯 자막을 안전 위치(' + posName + ')로 옮겼어요' + sizeNote + ' — ' + SAFE_ZONES[plat].label + ' UI 겹침을 피했습니다');
    return true;
  }

  // v0.10.1 — 내보내기 렌더 중에만 켜지는 플래그(영상 프레임이 잠시 준비 안 됐을 때 마지막 정상 프레임으로 대체)
  let __exportDraw = false;
  function cacheLastVideoFrame(media, el) {
    try {
      let cv = media._lastFrame;
      if (!cv) {
        cv = document.createElement('canvas');
        cv.width = 360; cv.height = Math.max(2, Math.round(360 * (el.videoHeight || 640) / Math.max(1, el.videoWidth || 360)));
        media._lastFrame = cv;
      }
      cv.getContext('2d').drawImage(el, 0, 0, cv.width, cv.height);
    } catch (e) { }
  }
  function renderProject(c, time, opts) {
    const prevDraw = __exportDraw; __exportDraw = !!(opts && opts.export);
    try { renderProjectCore(c, time, opts); } finally { __exportDraw = prevDraw; }
  }
  // v0.12.0 — 영상·전환 레이어만 따로 그리는 헬퍼(색보정 필터 적용 시 오프스크린 버퍼에 먼저 렌더)
  function drawMediaLayer(c, cut, prev, tr, local) {
    if (prev && tr.type !== 'cut' && tr.dur > 0 && local < tr.dur) {
      drawTransition(c, prev, cut, local / tr.dur, tr);
    } else {
      drawCutMedia(c, cut, local);
    }
  }
  function renderProjectCore(c, time, opts) {
    opts = opts || {};
    c.save();
    c.fillStyle = '#05060c'; c.fillRect(0, 0, W, H);
    const cuts = state.cuts;
    if (!cuts.length) { drawIdleScreen(c); c.restore(); return; }
    const total = totalDuration();
    const t = clamp(time, 0, total);
    const idx = findCutIndexAt(t);
    const cut = cuts[idx];
    const start = cutStart(idx);
    let local = t - start;
    if (local >= cut.duration) local = Math.max(0, cut.duration - 0.001);
    const prev = idx > 0 ? cuts[idx - 1] : null;
    const tr = prev ? resolveTransition(idx) : { type: 'cut', dur: 0 };
    // v0.12.0 — 색보정·필터는 영상·사진 레이어에만 적용 → 반드시 자막·브랜드·안전 영역보다 먼저, 별도 레이어로 그린다
    const grade = effectiveGrade(cut);
    const fstr = gradeFilterString(grade);
    if (fstr !== 'none' && ctxFilterSupported(c)) {
      const gbuf = ensureGradeBuffer();
      const gctx = gbuf.getContext('2d');
      gctx.save();
      try { gctx.filter = 'none'; } catch (e) { }
      gctx.globalAlpha = 1;
      gctx.fillStyle = '#05060c'; gctx.fillRect(0, 0, W, H);
      drawMediaLayer(gctx, cut, prev, tr, local);
      gctx.restore();
      c.save();
      try { c.filter = fstr; } catch (e) { }
      c.drawImage(gbuf, 0, 0, W, H);
      c.restore();
    } else {
      drawMediaLayer(c, cut, prev, tr, local);
    }
    drawGrade(c, grade);
    drawSubtitle(c, cut, local, tr);
    drawBrand(c);
    // v0.8 — 안전 영역 가이드는 미리보기(opts.export 아님)에서만. 내보내기 녹화에는 절대 포함되지 않는다.
    if (shouldDrawSafeZone(opts)) drawSafeZoneOverlay(c);
    c.restore();
  }

  function render() {
    renderProject(ctx, state.time, {});
    updateEmptyHint();
    updateSafeZoneUI();
  }
  function updateEmptyHint() {
    const hint = $('#emptyHint');
    if (!hint) return;
    // v0.9.1 — 소스·컷이 하나도 없는 초기/빈 상태에서만 '+ 영상·사진 추가' CTA를 띄운다(소스가 생기면 자동으로 숨김)
    const empty = !state.cuts.length && !state.media.length;
    hint.hidden = !empty;
  }

  // ============================================================
  //  Media loading
  // ============================================================
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('image load')); img.src = url;
    });
  }
  function waitMediaEvent(el, ev, timeout) {
    return new Promise((resolve, reject) => {
      if (ev === 'loadedmetadata' && el.readyState >= 1) { resolve(); return; }
      let done = false;
      const ok = () => { if (done) return; done = true; cleanup(); resolve(); };
      const bad = () => { if (done) return; done = true; cleanup(); reject(new Error('timeout')); };
      const cleanup = () => { el.removeEventListener(ev, ok); el.removeEventListener('error', bad); clearTimeout(tm); };
      const tm = setTimeout(bad, timeout || 10000);
      el.addEventListener(ev, ok); el.addEventListener('error', bad);
    });
  }

  // v0.10.1 — 업로드한 소스를 타임라인에 바로 배치할 기본 컷 길이
  //  · 사진: 현재 스타일 범위 안의 2.5초(빠른 브이로그 2.2 · 감성 일상 2.5 · 정보/리뷰 2.5)
  //  · 영상: 클립 길이 그대로(컷 편집 입력 상한과 같은 8초, 최소 0.4초)
  function uploadCutDuration(m) {
    const style = STYLES[state.style] || STYLES.vlog;
    if (m && m.isVideo) {
      const d = Number(m.duration) || 0;
      return round(clamp(d > 0 ? d : style.maxCut, 0.4, 8), 2);
    }
    return round(clamp(2.5, style.minCut, style.maxCut), 2);
  }
  // v0.10.1 — 새로 올린 소스마다 타임라인 컷 1개를 만들어 추가(업로드 직후 프리뷰·타임라인에 즉시 표시)
  function appendUploadCuts(mediaList) {
    const style = STYLES[state.style] || STYLES.vlog;
    const out = [];
    let imgIdx = 0;
    (mediaList || []).forEach((m) => {
      if (!m) return;
      const isVideo = !!m.isVideo;
      const cut = {
        id: uid(), mediaId: m.id, inTime: 0, duration: uploadCutDuration(m),
        motion: isVideo ? 'none' : style.motions[imgIdx % style.motions.length],
        transition: 'auto', text: '', autoTrim: false
      };
      if (!isVideo) imgIdx++;
      normalizeCutAudio(cut);
      normalizeCutFraming(cut);
      state.cuts.push(cut);
      out.push(cut);
    });
    return out;
  }

  async function addFiles(fileList) {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;
    let added = 0, skipped = 0, relinked = 0;
    let skipBig = 0, skipType = 0, skipErr = 0;
    const addedMedia = [];
    for (const f of arr) {
      try {
        if (f.type.startsWith('image/')) {
          if (f.size > 40 * 1024 * 1024) { skipped++; skipBig++; continue; }
          const url = URL.createObjectURL(f);
          const img = await loadImage(url);
          const attach = state.media.find((m) => m.needsRelink && !m.isVideo && m.name === f.name && !m.el);
          if (attach) { attach.el = img; attach.url = url; attach.file = f; attach.w = img.naturalWidth; attach.h = img.naturalHeight; attach.needsRelink = false; attach._blobDirty = true; added++; relinked++; continue; }
          const m = { id: uid(), kind: 'image', name: f.name, isVideo: false, w: img.naturalWidth, h: img.naturalHeight, el: img, url, file: f, duration: 0, analysis: null };
          state.media.push(m); addedMedia.push(m);
          added++;
        } else if (f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(f.name)) {
          if (f.size > 300 * 1024 * 1024) { skipped++; skipBig++; continue; }
          const url = URL.createObjectURL(f);
          const v = document.createElement('video');
          v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.setAttribute('playsinline', '');
          await waitMediaEvent(v, 'loadedmetadata', 12000);
          let dur = v.duration;
          if (!isFinite(dur) || dur <= 0) {
            try { v.currentTime = 1e101; await waitMediaEvent(v, 'durationchange', 3000); v.currentTime = 0; dur = v.duration; } catch (e) { dur = NaN; }
          }
          if (!isFinite(dur) || dur <= 0) { URL.revokeObjectURL(url); skipped++; skipErr++; continue; }
          v.addEventListener('seeked', () => { if (!state.playing && !state.exporting) render(); });
          // v0.10.1 — 첫 프레임이 준비되면 미리보기를 즉시 다시 그려 '영상 준비 중…'에서 바로 넘어가게
          v.addEventListener('loadeddata', () => { if (!state.playing && !state.exporting) render(); });
          const attach = state.media.find((m) => m.needsRelink && m.isVideo && m.name === f.name && !m.el);
          if (attach) { attach.el = v; attach.url = url; attach.file = f; attach.w = v.videoWidth; attach.h = v.videoHeight; attach.duration = dur; attach.needsRelink = false; attach._blobDirty = true; added++; relinked++; continue; }
          const m = { id: uid(), kind: 'video', name: f.name, isVideo: true, w: v.videoWidth, h: v.videoHeight, el: v, url, file: f, duration: dur, analysis: null };
          state.media.push(m); addedMedia.push(m);
          added++;
        } else { skipped++; skipType++; }
      } catch (err) { console.warn('파일 로드 실패:', f && f.name, err); skipped++; skipErr++; }
    }
    // v0.10.1 — 새로 올린 소스를 타임라인 컷으로 즉시 배치 → 첫 컷 선택 · 프리뷰 · 타임라인 썸네일 즉시 표시
    const newCuts = addedMedia.length ? appendUploadCuts(addedMedia) : [];
    if (newCuts.length) {
      const firstIdx = state.cuts.length - newCuts.length;
      if (state.viewMode !== 'cuts') setViewMode('cuts', true);
      state.lastCutKey = null; state._storySig = null;
      renderCuts();
      updateTimeline();
      selectCut(firstIdx, { scroll: true });
      // 앞 컷과의 진입 전환 구간을 지나 새 컷이 온전히 보이는 시점에 플레이헤드를 둔다(첫 컷이면 0)
      const trIn = resolveTransition(firstIdx);
      const off = (firstIdx > 0 && trIn.type !== 'cut' && trIn.dur > 0) ? Math.min(trIn.dur + 0.05, Math.max(0, state.cuts[firstIdx].duration - 0.05)) : 0;
      seekTo(cutStart(firstIdx) + off);
    } else if (relinked) {
      // 원본 다시 연결 직후에도 프리뷰·타임라인 썸네일을 바로 갱신
      renderCuts(); updateTimeline(); render(); updateTransport();
    }
    renderMediaList(); renderSourceCards(); updateEmptyHint();
    if (added) History.push(relinked ? ('원본 ' + relinked + '개 다시 연결') : ('소스 ' + added + '개 추가'));
    // v0.10.1 — 모바일에서 미디어 시트 안에서 올린 경우 시트를 닫아 프리뷰·타임라인을 바로 보여 준다
    if (newCuts.length && studioIsMobile()) closeSheet();
    if (relinked) toast('📎 원본 ' + relinked + '개를 다시 연결했어요' + (added > relinked ? ' · 새 소스 ' + (added - relinked) + '개 추가' : '') + '. 이제 미리보기·내보내기가 정상 동작해요');
    else if (added) toast('소스 ' + added + '개를 추가하고 타임라인에 ' + newCuts.length + '컷을 배치했어요' + (skipped ? ' (' + skipped + '개 건너뜀)' : '') + '. 미리보기에서 바로 확인·편집할 수 있어요');
    else if (skipped) {
      const why = [];
      if (skipBig) why.push('용량 초과 ' + skipBig + '개(사진 40MB·영상 300MB 이하만)');
      if (skipType) why.push('지원하지 않는 형식 ' + skipType + '개(이미지·MP4/WebM/MOV만)');
      if (skipErr) why.push('읽지 못한 파일 ' + skipErr + '개(HEIC·손상 파일 등)');
      toast('불러오지 못한 파일 ' + skipped + '개 — ' + (why.length ? why.join(' · ') : '이미지 · MP4/WebM/MOV 영상만 지원'));
    }
  }

  function loadSample() {
    pause();
    CutAudio.reset();
    state.media = createSampleMedia();
    state.cuts = []; state.time = 0; state.lastCutKey = null;
    state.storyboard = null; state.viewMode = 'cuts'; selectedCutIdx = -1;
    $('#scriptInput').value = '';
    resetAutoScriptState();
    renderMediaList(); renderSourceCards(); renderStoryboard(); renderCuts(); updateTimeline(); render(); updateTransport();
    History.push('샘플 프로젝트 불러오기');
    toast('✨ 샘플 프로젝트를 불러왔어요. [🎬 영상 정밀 분석 & 스토리보드 짜기] 또는 [✨ AI 자동 컷편집]을 눌러 보세요!');
  }

  function removeMedia(id) {
    const m = getMedia(id); if (!m) return;
    // 되돌리기(Undo)로 소스를 되살릴 수 있도록 URL은 즉시 해제하지 않는다(새 프로젝트·페이지 종료 시 정리)
    state.media = state.media.filter((x) => x.id !== id);
    state.cuts = state.cuts.filter((c) => c.mediaId !== id);
    state.storyboard = null;
    if (state.time > totalDuration()) state.time = totalDuration();
    renderMediaList(); renderSourceCards(); renderStoryboard(); renderCuts(); updateTimeline(); render(); updateTransport();
    History.push('소스 제거');
  }

  function renderMediaList() {
    const el = $('#mediaList');
    $('#mediaCount').textContent = '불러온 소스 ' + state.media.length + '개';
    el.innerHTML = state.media.map((m) => {
      const ico = m.isVideo ? '🎬' : '🖼';
      const dur = m.needsRelink ? '<span class="dur">⚠ 원본 다시 연결 필요 — 같은 파일을 올려 주세요</span>' : (m.isVideo ? '<span class="dur">' + (m.duration || 0).toFixed(1) + '초</span>' : '');
      return '<span class="media-chip' + (m.isVideo ? ' vid' : '') + (m.needsRelink ? ' relink' : '') + '">' + ico + ' <span class="nm">' + escHtml(m.name) + '</span>' + dur + ' <button type="button" class="rm" data-rm="' + m.id + '" aria-label="소스 제거">✕</button></span>';
    }).join('');
  }

  // ============================================================
  //  Analysis (browser-side heuristics)
  // ============================================================
  function seekVideo(v, t) {
    return new Promise((resolve) => {
      if (!v) { resolve(); return; }
      if (v.readyState < 1) { v.addEventListener('loadedmetadata', () => seekVideo(v, t).then(resolve), { once: true }); return; }
      const target = clamp(t, 0, Math.max(0, (v.duration || 0) - 0.04));
      if (Math.abs(v.currentTime - target) < 0.02 && v.readyState >= 2) { resolve(); return; }
      let done = false;
      const finish = () => { if (done) return; done = true; v.removeEventListener('seeked', finish); clearTimeout(tm); resolve(); };
      const tm = setTimeout(finish, 900);
      v.addEventListener('seeked', finish);
      try { v.currentTime = target; } catch (e) { finish(); }
    });
  }

  async function computeAudioEnv(media) {
    try {
      if (media.kind !== 'video' || !media.file || media.file.size > 80 * 1024 * 1024 || media.duration > 90) return null;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
      const ab = await media.file.arrayBuffer();
      const ac = new AC();
      let buf;
      try { buf = await ac.decodeAudioData(ab); } finally { try { ac.close(); } catch (e) { } }
      const sr = buf.sampleRate; const d0 = buf.getChannelData(0); const d1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
      const win = Math.floor(sr * 0.1); const vals = [];
      for (let i = 0; i < d0.length && vals.length < 900; i += win) {
        const end = Math.min(d0.length, i + win); let sum = 0;
        for (let j = i; j < end; j++) { const v = d1 ? (d0[j] + d1[j]) / 2 : d0[j]; sum += v * v; }
        vals.push(Math.min(1, Math.sqrt(sum / Math.max(1, end - i)) / 0.12));
      }
      return { step: 0.1, vals };
    } catch (e) { return null; }
  }

  function frameStats(data, n, prevArr) {
    const lumArr = new Float32Array(n); let sum = 0, diff = 0, sr = 0, sb = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      const r = data[j], g = data[j + 1], b = data[j + 2];
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lumArr[i] = l; sum += l; sr += r; sb += b;
      if (prevArr) diff += Math.abs(l - prevArr[i]);
    }
    const lum = sum / n;
    const motion = prevArr ? clamp((diff / n) / 0.1, 0, 1) : 0.25;
    const warm = (sr - sb) / n / 255; // -1(찬 느낌) ~ +1(따뜻한 느낌)
    return { lum, motion, warm, arr: lumArr };
  }

  async function analyzeMedia(media) {
    const N = 24;
    const cv = document.createElement('canvas'); cv.width = 108; cv.height = 192;
    const c2 = cv.getContext('2d', { willReadFrequently: true });
    const dur = media.duration || 1;
    const env = media.kind === 'video' ? await computeAudioEnv(media) : null;
    const samples = []; let prevArr = null;
    for (let i = 0; i < N; i++) {
      const t = ((i + 0.5) / N) * dur;
      c2.fillStyle = '#000'; c2.fillRect(0, 0, 108, 192);
      if (media.kind === 'sample') {
        media.drawFull(c2, 108, 192, t);
      } else if (media.kind === 'video' && media.el && media.el.videoWidth) {
        await seekVideo(media.el, t);
        const el = media.el;
        const base = Math.max(108 / el.videoWidth, 192 / el.videoHeight);
        const dw = el.videoWidth * base, dh = el.videoHeight * base;
        c2.drawImage(el, (108 - dw) / 2, (192 - dh) / 2, dw, dh);
      } else if (media.kind === 'image' && media.el) {
        const el = media.el;
        const sw = el.naturalWidth || media.w || 108, sh = el.naturalHeight || media.h || 192;
        const base = Math.max(108 / sw, 192 / sh);
        const dw = sw * base, dh = sh * base;
        c2.drawImage(el, (108 - dw) / 2, (192 - dh) / 2, dw, dh);
      }
      const data = c2.getImageData(0, 0, 108, 192).data;
      const st = frameStats(data, 108 * 192, prevArr);
      prevArr = st.arr;
      const audio = env && env.vals.length ? (env.vals[Math.min(env.vals.length - 1, Math.floor(t / env.step))] || 0) : 0;
      samples.push({ t: round(t, 2), lum: round(st.lum, 3), motion: round(st.motion, 3), audio: round(audio, 3), warm: round(st.warm, 3) });
    }
    if (media.kind === 'video' && media.el) { try { media.el.currentTime = 0; } catch (e) { } }
    return { samples, duration: dur, hasAudio: !!env };
  }

  function scoreWindow(A, a, b) {
    if (!A || !A.samples || !A.samples.length) return 0.5;
    let motionSum = 0, lumSum = 0, audioSum = 0, n = 0;
    for (const s of A.samples) {
      if (s.t < a - 0.18 || s.t > b + 0.18) continue;
      motionSum += s.motion; lumSum += s.lum; audioSum += s.audio || 0; n++;
    }
    if (!n) return 0.5;
    const mot = motionSum / n, lum = lumSum / n, aud = audioSum / n;
    let sc = mot * 0.55 + aud * 0.45 + lum * 0.15;
    if (A.hasAudio && aud < 0.03) sc *= 0.72; // silence penalty heuristic
    return clamp(sc, 0, 1.2);
  }

  function pickHighlights(media, style, want) {
    const total = media.duration; const beat = 60 / style.bpm;
    const out = [];
    if (total <= style.maxCut * 1.1) return [{ in: 0, dur: round(total, 2), highlight: false }];
    for (let k = 0; k < want; k++) {
      const rawTarget = clamp(style.beatPattern[(k + 1) % style.beatPattern.length] * beat, style.minCut, style.maxCut);
      const target = Math.min(rawTarget, total * 0.8);
      let best = null;
      const step = Math.max(0.05, total / 100);
      for (let s = 0; s + target <= total + 1e-6; s += step) {
        let ok = true;
        for (const o of out) {
          const ov = Math.min(o.in + o.dur, s + target) - Math.max(o.in, s);
          if (ov > 0.15 * Math.min(o.dur, target)) { ok = false; break; }
        }
        if (!ok) continue;
        const sc = scoreWindow(media.analysis, s, s + target);
        const v = sc * (1 - 0.12 * Math.abs((s + target / 2) / total - 0.5));
        if (!best || v > best.v) best = { s, v, sc };
      }
      if (!best) break;
      out.push({ in: round(best.s, 2), dur: round(target, 2), highlight: true, score: round(best.sc, 3) });
    }
    return out.length ? out : [{ in: 0, dur: round(total, 2), highlight: false }];
  }

  function quantizeToBeat(rawDur, beat, minCut, maxCut, maxAvailable) {
    const hi = Math.min(maxCut, maxAvailable == null ? Infinity : maxAvailable);
    let beats = Math.max(1, Math.round(rawDur / beat));
    let d = beats * beat;
    if (d > hi) d = Math.max(1, Math.floor(hi / beat)) * beat;
    if (d < Math.min(minCut, hi)) d = Math.min(minCut, hi);
    d = clamp(d, 0.4, hi);
    return round(d, 2);
  }

  async function runAutoCut() {
    if (!state.media.length) { toast('먼저 샘플 프로젝트를 불러오거나 영상·사진을 올려 주세요'); return; }
    if (state.exporting) return;
    pause();
    History.mute();
    const style = STYLES[state.style];
    const logEl = $('#autoLog'); logEl.innerHTML = '';
    const log = (msg, cls) => { const d = document.createElement('div'); d.className = 'line ' + (cls || ''); d.textContent = msg; logEl.appendChild(d); };
    const btn = $('#autoCutBtn'); btn.disabled = true; btn.textContent = '🧠 분석 중…';
    try {
      log('🎬 스타일 「' + style.name + '」 · ' + style.bpm + 'BPM 비트 그리드');
      await wait(140);
      for (const m of state.media) {
        if (m.isVideo && !m.analysis) {
          log('🔎 「' + m.name + '」 ' + m.duration.toFixed(1) + '초 분석 중… (장면 밝기·움직임' + (m.kind === 'video' ? '·오디오 에너지' : '') + ')');
          await wait(40);
          m.analysis = await analyzeMedia(m); m._tone = null;
          log('✓ 「' + m.name + '」 분석 완료', 'done');
        }
      }
      log('✂️ 하이라이트 구간을 고르는 중…');
      await wait(240);
      const beat = 60 / style.bpm;
      const cuts = [];
      let beatIdx = 0;
      for (const m of state.media) {
        if (m.isVideo) {
          const nCuts = Math.max(1, Math.min(2, Math.floor(m.duration / 3.2)));
          const hl = pickHighlights(m, style, nCuts);
          hl.forEach((h, k) => {
            const avail = Math.max(0.4, m.duration - h.in - 0.05);
            const dur = quantizeToBeat(h.dur, beat, style.minCut, style.maxCut, Math.min(m.duration, avail + 0.05));
            const inT = round(clamp(h.in, 0, Math.max(0, m.duration - dur)), 2);
            cuts.push({ id: uid(), mediaId: m.id, inTime: inT, duration: dur, motion: 'none', transition: 'auto', text: '', autoTrim: true, hlIndex: k, hl: h });
            if (h.highlight) log('🎯 「' + m.name + '」 하이라이트 ' + (k + 1) + ': ' + fmtTime(inT) + ' ~ ' + fmtTime(inT + dur) + ' (점수 ' + (h.score != null ? h.score : '-') + ')', 'done');
          });
        } else {
          const raw = style.beatPattern[beatIdx % style.beatPattern.length] * beat;
          const dur = quantizeToBeat(raw, beat, style.minCut, style.maxCut);
          beatIdx++;
          cuts.push({ id: uid(), mediaId: m.id, inTime: 0, duration: dur, motion: style.motions[0], transition: 'auto', text: '', autoTrim: false });
        }
      }
      if (cuts.length > 24) { cuts.length = 24; log('⚠️ 컷이 많아 앞 24컷만 사용했어요', 'warn'); }
      let imgCount = 0;
      cuts.forEach((c, i) => {
        const media = getMedia(c.mediaId);
        if (media && !media.isVideo) { c.motion = style.motions[imgCount % style.motions.length]; imgCount++; }
        c.transition = 'auto'; // v0.6 — 기본은 자동 자연 전환(장면 계열·아크·분위기로 컷마다 결정)
      });
      const total = cuts.reduce((a, c) => a + c.duration, 0);
      log('⚡ 비트에 맞춰 ' + cuts.length + '컷 배치 완료 · 총 ' + total.toFixed(1) + '초', 'done');
      await wait(160);
      state.cuts = cuts; state.time = 0; state.lastCutKey = null; state._storySig = null;
      setStorySortEnabled(false);
      markCutsChangedForScript();
      const scriptText = $('#scriptInput').value.trim();
      if (scriptText) { syncScriptToCuts({ silent: true }); log('📝 입력한 대본을 컷에 자동 싱크했어요', 'done'); }
      else {
        await generateLocalAutoScript({ auto: true, silent: true });
        log('📝 화면 분석 없이 확인된 컷 정보(샘플 씬 설명·컷 메모)로 기본 자막을 배치했어요 — 화면 내용까지 반영하려면 [✨ 영상 분석해서 맞춤 자막 생성]', 'done');
      }
      log('✨ 새 컷에 맞춘 대본은 [✨ 맞춤 자막 생성 (기본 모드)] 또는 [✨ 영상 분석해서 맞춤 자막 생성]에서 다시 생성할 수 있어요 (직접 쓴 대본은 덮어쓰지 않음)', 'done');
      renderCuts(); updateTimeline(); render(); updateTransport();
      setViewMode('cuts', true);
      toast('✨ ' + cuts.length + '컷 자동 편집 완료! ▶ 재생을 눌러 확인하세요');
    } catch (err) {
      console.error(err);
      log('⚠️ 자동 컷편집 중 오류: ' + (err && err.message ? err.message : err), 'warn');
      toast('자동 컷편집 중 문제가 생겼어요. 다시 시도해 주세요.');
    } finally {
      btn.disabled = false; btn.textContent = '✨ AI 자동 컷편집 실행';
      History.unmute(); History.push('AI 자동 컷편집');
    }
  }

  // ============================================================
  //  Script / subtitle sync
  // ============================================================
  function splitSentences(text) {
    const out = [];
    text.split(/\n+/).forEach((line) => {
      const parts = line.match(/[^.!?~…]+[.!?~…]*/g) || [];
      parts.forEach((p) => { const s = p.trim(); if (s) out.push(s); });
    });
    return out;
  }
  function splitToCount(sentences, n) {
    let arr = sentences.slice();
    let guard = 0;
    while (arr.length < n && guard++ < 60) {
      let idx = -1, maxLen = 0;
      for (let i = 0; i < arr.length; i++) {
        const L = stripStars(arr[i]).length;
        if (L > maxLen && L > 16) { maxLen = L; idx = i; }
      }
      if (idx < 0) break;
      const s = arr[idx];
      const mid = Math.floor(s.length / 2);
      const spaces = [];
      for (let i = 0; i < s.length; i++) if (s[i] === ' ' && i > 2 && i < s.length - 3) spaces.push(i);
      let cutPos = mid;
      if (spaces.length) cutPos = spaces.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
      const a = s.slice(0, cutPos).trim(); let b = s.slice(cutPos).trim();
      if (!a || !b) break;
      arr.splice(idx, 1, a, b);
    }
    while (arr.length > n) {
      let bi = 0, bestLen = Infinity;
      for (let i = 0; i < arr.length - 1; i++) {
        const L = stripStars(arr[i]).length + stripStars(arr[i + 1]).length;
        if (L < bestLen) { bestLen = L; bi = i; }
      }
      arr.splice(bi, 2, arr[bi] + ' ' + arr[bi + 1]);
    }
    return arr;
  }
  function fillSampleCaptionData() {
    const style = STYLES[state.style]; const n = state.cuts.length;
    const lines = Array.from({ length: n }, (_, i) => style.samples[i % style.samples.length]);
    state.cuts.forEach((c, i) => { c.text = lines[i]; delete c.basis; });
    $('#scriptInput').value = lines.join('\n');
    asState.has = false; asState.edited = true; asState.lastText = ''; asState.lastMode = ''; asState.lastInfo = null;
  }
  function fillSampleSubs() {
    if (!state.cuts.length) { toast('컷이 없어요. 먼저 소스를 불러오고 AI 자동 컷편집을 실행해 주세요'); return; }
    fillSampleCaptionData(); renderCuts(); render();
    History.push('샘플 자막 채우기');
    toast('💬 스타일 샘플 자막을 채웠어요 — 고쳐서 [대본 자동 싱크]를 눌러 보세요');
  }
  function syncScriptToCuts(opts) {
    opts = opts || {};
    if (!state.cuts.length) { toast('컷이 없어요. 먼저 AI 자동 컷편집을 실행해 주세요'); return; }
    const raw = $('#scriptInput').value.trim();
    if (!raw) { toast('대본을 먼저 입력해 주세요'); return; }
    const sents = splitSentences(raw);
    if (!sents.length) { toast('문장을 찾지 못했어요'); return; }
    const n = state.cuts.length;
    const groups = splitToCount(sents, n);
    state.cuts.forEach((cut, i) => { cut.text = groups[i] || ''; });
    if ($('#syncDurChk').checked) {
      const total = totalDuration();
      const weights = state.cuts.map((c) => Math.max(4, stripStars(c.text || '').length + 2));
      const sum = weights.reduce((a, b) => a + b, 0);
      let durs = weights.map((w) => total * w / sum);
      const maxOf = (i) => {
        const c = state.cuts[i]; const m = getMedia(c.mediaId);
        let maxD = 8; if (m && m.isVideo) maxD = Math.max(0.4, m.duration - c.inTime);
        return Math.min(8, maxD);
      };
      durs = durs.map((d, i) => clamp(d, 0.5, maxOf(i)));
      const s2 = durs.reduce((a, b) => a + b, 0);
      if (s2 > 0) durs = durs.map((d) => d * total / s2);
      durs = durs.map((d, i) => round(clamp(d, 0.5, maxOf(i)), 1));
      state.cuts.forEach((c, i) => { c.duration = Math.max(0.4, durs[i]); });
    }
    if (state.time > totalDuration()) state.time = totalDuration();
    renderCuts(); updateTimeline(); render(); updateTransport();
    if (!opts.silent) { History.push('대본 자동 싱크'); toast('⚡ 대본 ' + groups.filter(Boolean).length + '문장을 ' + n + '컷에 자동 싱크했어요'); }
  }

  // ============================================================
  //  맞춤 자막 생성 — ① Gemini Vision(실제 프레임 분석) · ② 기본 모드(컷 메모·샘플 씬 기반)
  // ============================================================
  const AS_TONES = {
    friendly: { name: '친근한 구어체', desc: '브이로그·일상', speed: 4.6, guide: '친근한 구어체(~해요/~죠). 브이로그처럼 편하게 말하듯.' },
    essay: { name: '담백한 에세이', desc: '감성·잔잔한 톤', speed: 4.2, guide: '담백한 에세이체. 과장 없이 잔잔하고 절제된 문장.' },
    info: { name: '정보·핵심 강조', desc: '리뷰·꿀팁 쇼츠', speed: 4.8, guide: '정보·핵심 강조. 짧고 명확하게 보이는 사실만 전달.' },
    hype: { name: '유쾌한 훅 (텐션 UP)', desc: '쇼츠 초반 시선 집중', speed: 4.8, guide: '유쾌한 훅. 짧고 리듬감 있게 부르는 듯. 단 거짓 사실·과장된 평가는 금지.' }
  };
  const AS_ROLE_LABEL = { hook: '도입', body: '중간', climax: '클라이맥스', outro: '마무리' };
  const AS_SOURCE_LABEL = { memo: '컷 메모', sample: '샘플 씬', topic: '주제', none: '기본 문장', vision: '화면 관찰' };

  // 샘플 씬은 Canvas로 직접 그리는 장면이라 실제로 보이는 내용을 그대로 안다(지어낸 정보 없음).
  const AS_SAMPLE_DESC = {
    sunset: { subj: '산 위로 해가 걸린 하늘', observed: '구름 낀 하늘과 겹겹의 산, 해' },
    latte: { subj: '하트 라떼아트 라떼 한 잔', observed: '하트 라떼아트가 그려진 라떼 한 잔, 스푼과 원두' },
    cafeVideo: { subj: '창가 테이블 위 커피 한 잔', observed: '창가 옆 테이블의 김이 나는 커피 한 잔, 창밖 하늘' },
    walk: { subj: '나뭇잎 떨어지는 산책로', observed: '나무가 늘어선 산책로와 떨어지는 가을 나뭇잎' },
    wine: { subj: '포도 곁의 와인 한 잔', observed: '와인병 옆 레드와인 한 잔과 포도' },
    sunsetVideo: { subj: '해 지며 별 뜨는 노을', observed: '해가 지고 별이 뜨는 노을 타임랩스' },
    night: { subj: '달이 뜬 밤의 빌딩 야경', observed: '달과 별이 뜬 밤하늘, 불 켜진 빌딩과 강물 반영' }
  };

  // 기본 모드 문장 틀 — 확인된 컷 정보(컷 메모·샘플 씬 설명·사용자 주제)만 {M}에 넣는다.
  // 화면에 없는 가격·주소·수치·근거 없는 찬사/과장은 넣지 않는다.
  const AS_LOCAL_BANK = {
    friendly: {
      hook: ['오늘은 *{M}*', '{M} *시작해요*', '자, *{M}* 보여드릴게요'],
      body: ['{M} *보세요*', '여기 *{M}* 나와요', '다음은 *{M}*', '{M} *장면이에요*'],
      climax: ['여기가 *{M}*', '*{M}* 이 장면', '드디어 *{M}*'],
      outro: ['{M} *여기까지*예요', '오늘 *{M}* 마무리', '다음에 *{M}* 또 봐요']
    },
    essay: {
      hook: ['{M}의 한 장면', '문득, *{M}*', '오늘의 *{M}*'],
      body: ['{M} 곁의 *시간*', '*{M}*을 바라보며', '조용한 *{M}*'],
      climax: ['가장 오래 *남는 {M}*', '*{M}*의 한 컷', '마음에 *담는 {M}*'],
      outro: ['*{M}* 마지막 장면', '오늘의 *{M}*을 담아', '천천히, *{M}* 끝']
    },
    info: {
      hook: ['{M}, *핵심*만 정리', '{M} *정리*합니다', '오늘의 *{M}* 요약'],
      body: ['포인트는 *{M}*', '{M} *확인*하세요', '{M} *체크포인트*'],
      climax: ['다시 봐도 *{M}*', '*{M}* 이 한 컷', '기억할 건 *{M}*'],
      outro: ['저장해 둘 *{M}*', '{M} *여기까지*', '다음 편에서 *또* 만나요']
    },
    hype: {
      hook: ['잠깐! *{M}*', '*{M}* 등장!', '{M}, *갑니다*!'],
      body: ['와, *{M}*', '이 *{M}* 보세요', '*{M}* 지금 장면'],
      climax: ['바로 *{M}*!', '이게 *{M}*!', '*{M}* 이 순간!'],
      outro: ['*{M}* 놓치지 마세요', '저장하고 *{M}* 또 봐요', '{M} *끝*!']
    }
  };
  const AS_LOCAL_NEUTRAL = {
    friendly: {
      hook: ['오늘 영상 *시작해요*', '자, *시작*합니다'],
      body: ['이 장면 *보세요*', '다음 *장면*이에요', '잠깐 *멈춰* 볼까요'],
      climax: ['여기가 *포인트*예요', '이 장면 *눈에 담아요'],
      outro: ['오늘은 *여기까지*', '다음에 *또* 만나요']
    },
    essay: {
      hook: ['오늘의 *한 장면*', '고요한 *시작*'],
      body: ['조용한 *순간*', '빛이 *머문* 자리', '천천히 *지나가는* 장면'],
      climax: ['오래 *남는* 순간', '마음이 *머무는* 장면'],
      outro: ['천천히, *여기까지*', '오늘의 *기억*을 남기며']
    },
    info: {
      hook: ['오늘 *내용* 정리합니다', '핵심만 *정리*합니다'],
      body: ['이 장면 *확인*하세요', '다음 *포인트*입니다', '여기서 *체크*하세요'],
      climax: ['핵심은 *이 장면*', '다시 볼 *포인트*'],
      outro: ['저장해 두세요', '여기까지 *정리*였습니다']
    },
    hype: {
      hook: ['잠깐! *시작합니다*', '지금 *바로* 갑니다'],
      body: ['이 장면 *보세요*', '다음 *장면*!', '잠깐 *멈춰* 보세요'],
      climax: ['바로 *이 장면*!', '여기가 *피크*!'],
      outro: ['저장 *고고!*', '끝! *다음에* 또 봐요']
    }
  };

  // ---- Gemini Vision 설정 ----
  const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const GEMINI_KEY_LS = 'cutflow_gemini_key_v1';
  const GEMINI_MODEL_LS = 'cutflow_gemini_model_v1';
  const GEMINI_FALLBACK_LS = 'cutflow_gemini_fallback_v1';
  const GEMINI_STORY_AUTO_LS = 'cutflow_story_autosort_v1';
  // 기본 추천: 가장 빠르고 과부하가 적은 flash-lite. 자동 폴백 체인도 같은 순서로 시도한다.
  const GEMINI_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
  const GEMINI_MODELS = GEMINI_CHAIN.slice();
  const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
  // 경량 프레임: 최대 긴 변 384px(9:16 = 216×384) JPEG q=0.62 · 영상은 대표 2장(25%·75%)
  const VISION_FRAME_W = 216, VISION_FRAME_H = 384, VISION_JPEG_Q = 0.62;
  const VISION_BATCH_SIZE = 4, VISION_TIMEOUT_MS = 35000, VISION_PING_TIMEOUT_MS = 10000;
  const VISION_VIDEO_FRACS = [0.25, 0.75];
  const STORY_ROLES = ['hook', 'setup', 'highlight', 'ending'];
  const STORY_ROLE_RANK = { hook: 0, setup: 1, highlight: 2, ending: 3 };
  const STORY_ROLE_LABEL = { hook: '도입 훅', setup: '전개', highlight: '하이라이트', ending: '마무리' };
  const noThinkingModels = {}; // thinkingConfig 미지원(HTTP 400)으로 확인된 모델 — 이후 요청에서 필드를 뺀다

  const asState = { tone: 'friendly', topic: '', variant: 0, has: false, edited: false, lastText: '', lastRows: null, lastMode: '', lastInfo: null, storyReady: false };

  function lsGet(k) { try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) {
    try { if (v) window.localStorage.setItem(k, v); else window.localStorage.removeItem(k); return true; } catch (e) { return false; }
  }
  function activeGeminiKey() {
    const el = $('#geminiKey');
    const typed = el ? String(el.value || '').trim() : '';
    return typed || lsGet(GEMINI_KEY_LS);
  }
  function geminiModelValue() {
    const el = $('#geminiModel');
    const v = el ? el.value : '';
    return GEMINI_MODELS.indexOf(v) >= 0 ? v : GEMINI_DEFAULT_MODEL;
  }
  function geminiFallbackOn() {
    const el = $('#geminiFallback');
    if (el) return !!el.checked;
    return lsGet(GEMINI_FALLBACK_LS) !== '0';
  }
  function geminiModelChain(selected) {
    const chain = [];
    if (selected) chain.push(selected);
    GEMINI_CHAIN.forEach((m) => { if (chain.indexOf(m) < 0) chain.push(m); });
    return chain;
  }
  function geminiErrTag(err) {
    if (!err) return '오류';
    if (err.kind === 'timeout') return '타임아웃';
    if (err.kind === 'network') return '네트워크 오류';
    if (err.kind === 'api') {
      if (err.http === 503) return '503 과부하';
      if (err.http === 429) return '429 할당량';
      if (err.http === 404) return '404 모델 없음';
      if (err.http >= 500) return 'HTTP ' + err.http + ' 서버 오류';
      return 'HTTP ' + err.http;
    }
    return '오류';
  }
  function isRetryableGeminiError(err) {
    if (!err) return false;
    if (err.kind === 'timeout') return true;
    if (err.kind === 'api') return err.http === 429 || err.http === 404 || err.http >= 500;
    return false;
  }
  function visionStatus(msg, kind) {
    const el = $('#visionStatus'); if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; el.className = 'notice'; return; }
    el.hidden = false; el.className = 'notice ' + (kind || 'soft'); el.textContent = msg;
  }
  function updateVisionUI() {
    const key = activeGeminiKey();
    const stored = lsGet(GEMINI_KEY_LS);
    const fb = $('#visionFallbackNote'); if (fb) fb.hidden = !!key;
    const ks = $('#geminiKeyStatus');
    if (ks) {
      if (key && stored && (key === stored)) ks.textContent = '✓ 이 브라우저(localStorage)에 저장된 키를 사용 중 — 서버·GitHub로 전송되지 않습니다';
      else if (key) ks.textContent = '입력됨 — [💾 저장]을 누르면 이 기기에만 저장돼요 (아직 미저장)';
      else ks.textContent = '키 없음 — 지금은 화면을 볼 수 없는 기본 모드로 동작해요';
    }
    const toggle = $('#geminiKeyToggle'); const gk = $('#geminiKey');
    if (toggle && gk) toggle.textContent = gk.type === 'text' ? '🙈 숨기기' : '👁 보기';
    updateEngineNote();
    if (typeof updateStoryEngineNote === 'function') updateStoryEngineNote();
  }
  function saveGeminiKey() {
    const el = $('#geminiKey'); const v = el ? String(el.value || '').trim() : '';
    if (!v) { visionStatus('저장할 Gemini API 키를 입력해 주세요.', 'err'); return; }
    const ok = lsSet(GEMINI_KEY_LS, v);
    if (ok) visionStatus('✓ Gemini API 키를 이 기기 브라우저(localStorage)에만 저장했어요. 서버·GitHub로는 전송되지 않습니다.', 'ok');
    else visionStatus('이 브라우저에서는 localStorage 저장이 막혀 있어요(시크릿 모드 등). 저장하지 못했지만 이번 화면에서는 입력값으로 사용할 수 있어요.', 'err');
    updateVisionUI();
  }
  function clearGeminiKey() {
    const el = $('#geminiKey'); if (el) el.value = '';
    lsSet(GEMINI_KEY_LS, '');
    updateVisionUI();
    visionStatus('저장된 Gemini API 키를 삭제했어요. 기본 모드(화면 분석 없음)로 동작합니다.', 'soft');
    toast('🗑 저장된 Gemini API 키를 삭제했어요');
  }
  function initVisionUI() {
    const keyEl = $('#geminiKey'); if (keyEl) keyEl.value = lsGet(GEMINI_KEY_LS);
    const modelEl = $('#geminiModel'); const sm = lsGet(GEMINI_MODEL_LS);
    if (modelEl) modelEl.value = (GEMINI_MODELS.indexOf(sm) >= 0) ? sm : GEMINI_DEFAULT_MODEL;
    const fbEl = $('#geminiFallback');
    if (fbEl) fbEl.checked = lsGet(GEMINI_FALLBACK_LS) !== '0'; // 기본 ON
    const saEl = $('#storyAutoSort');
    if (saEl) saEl.checked = lsGet(GEMINI_STORY_AUTO_LS) === '1';
    setStorySortEnabled(false);
    updateVisionUI();
  }
  function setStorySortEnabled(on) {
    const btn = $('#storySortBtn'); if (btn) btn.disabled = !on;
    asState.storyReady = !!on;
  }

  function asCharCount(s) { return stripStars(String(s || '')).replace(/\s+/g, '').length; }
  function asRng(seedStr) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return seeded(h);
  }
  function asTargetChars(dur, tone) {
    const speed = (AS_TONES[tone] && AS_TONES[tone].speed) || 4.5;
    const target = Math.max(4, Math.min(24, dur * speed));
    const lo = Math.max(3, Math.round(target * 0.8));
    const hi = Math.max(lo, Math.round(target * 1.25));
    return { target, lo, hi, speed };
  }
  function asStarLastWord(m) {
    const s = String(m || '').trim(); if (!s) return '';
    if (/\*[^*]+\*/.test(s)) return s;
    const toks = s.split(/\s+/).filter(Boolean);
    if (!toks.length) return '';
    if (toks.length === 1) return toks[0].length >= 2 ? '*' + toks[0] + '*' : toks[0];
    const last = toks.pop();
    let tail = last;
    if (last.length < 2 && toks.length) tail = toks.pop() + ' ' + last;
    return (toks.length ? toks.join(' ') + ' ' : '') + '*' + tail + '*';
  }
  function asNormalizeStars(cap) {
    let s = String(cap || '').replace(/\s+/g, ' ').trim();
    const cnt = (s.match(/\*/g) || []).length;
    if (cnt % 2 === 1) s = s.replace(/\*([^*]*)$/, '$1').trim();
    let kept = false;
    s = s.replace(/\*([^*]+)\*/g, (m, inner) => { if (!kept) { kept = true; return m; } return inner; });
    if (!kept) s = asStarLastWord(s);
    return s.replace(/\*\s*\*/g, '').trim();
  }
  function asScoreText(text, target, lo, hi) {
    const len = asCharCount(text);
    let sc = 0;
    if (len >= lo && len <= hi) sc += 100;
    else sc -= Math.min(40, (len < lo ? lo - len : len - hi) * 10);
    sc -= Math.abs(len - target) * 5;
    const stars = ((text.match(/\*/g) || []).length) / 2;
    if (stars >= 1 && stars <= 2) sc += 4;
    return sc;
  }
  function asTooSimilar(a, b) {
    const wa = stripStars(a).split(/\s+/).filter((w) => w.length >= 2);
    const wb = stripStars(b).split(/\s+/).filter((w) => w.length >= 2);
    let common = 0;
    for (const x of wa) if (wb.indexOf(x) >= 0) common++;
    return common >= 2;
  }
  function highlightStars(s) {
    return escHtml(s).replace(/\*([^*]+)\*/g, '<mark>$1</mark>');
  }

  function asLocalRoles(cuts) {
    const n = cuts.length; const roles = new Array(n).fill('body');
    if (!n) return roles;
    if (n === 1) { roles[0] = 'hook'; return roles; }
    roles[0] = 'hook'; roles[n - 1] = 'outro';
    if (n >= 3) {
      let bi = 1, bd = -Infinity;
      for (let i = 1; i < n - 1; i++) {
        const d = (cuts[i].duration || 0) + (cuts[i].memo ? 0.01 : 0);
        if (d > bd) { bd = d; bi = i; }
      }
      roles[bi] = 'climax';
    }
    return roles;
  }

  function renderAutoScriptTones() {
    $$('#asTones .as-tone').forEach((b) => {
      const on = b.dataset.tone === asState.tone;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  function showRescriptHint() { const el = $('#rescriptHint'); if (el) el.hidden = false; }
  function hideRescriptHint() { const el = $('#rescriptHint'); if (el) el.hidden = true; }
  function resetAutoScriptState() {
    asState.has = false; asState.edited = false; asState.lastText = ''; asState.lastRows = null; asState.variant = 0; asState.lastMode = ''; asState.lastInfo = null;
    setStorySortEnabled(false);
    const list = $('#autoScriptList'); if (list) list.innerHTML = '';
    hideRescriptHint();
    const again = $('#autoScriptAgainBtn'); if (again) again.disabled = true;
    const stat = $('#autoScriptStat'); if (stat) stat.textContent = '';
  }
  function markCutsChangedForScript() {
    const list = $('#autoScriptList'); if (list) list.innerHTML = '';
    asState.lastRows = null;
    showRescriptHint();
  }

  function renderAutoScriptList(rows, info) {
    const el = $('#autoScriptList'); if (!el) return;
    if (!rows || !rows.length) { el.innerHTML = ''; return; }
    info = info || {};
    const vision = info.mode === 'vision';
    let meta;
    if (vision) {
      meta = '<div class="as-meta">👁 Gemini Vision 분석 · 모델 ' + escHtml(info.modelNote || info.model || '') + ' · 프레임 ' + (info.frameCount || 0) + '장 · 영상 컷 ' + (info.videoCount || 0) + '개' +
        (info.batchCount > 1 ? ' · 배치 ' + info.batchCount + '개(약 ' + (info.payloadKb || 0) + 'KB)' : '') +
        (info.topic ? ' · 주제 “' + escHtml(info.topic) + '”' : '') + ' · 화면에 보이는 것만 사용 · 스토리보드/품질 점수 포함</div>';
    } else {
      const srcs = [];
      if (info.memoCount) srcs.push('컷 메모 ' + info.memoCount + '컷');
      if (info.sampleCount) srcs.push('샘플 씬 ' + info.sampleCount + '컷');
      if (!srcs.length) srcs.push(info.topic ? '주제 반영' : '확인된 장면 정보 없음');
      meta = '<div class="as-meta">📝 기본 모드(화면 분석 없음) · ' + escHtml(srcs.join(' · ')) + ' · 화면에 없는 가격·수치·과장 문구는 넣지 않아요' +
        (info.topic ? ' · 주제 “' + escHtml(info.topic) + '”' : '') + '</div>';
    }
    const html = rows.map((r) => {
      const lowQ = vision && r.qualityScore != null && r.qualityScore <= 2;
      const roleChip = (vision && r.storyRole && STORY_ROLE_LABEL[r.storyRole])
        ? '<span class="as-chip story story-' + r.storyRole + '">' + STORY_ROLE_LABEL[r.storyRole] + '</span>'
        : '<span class="as-chip ' + (r.role === 'climax' ? 'role climax' : 'role') + '">' + (AS_ROLE_LABEL[r.role] || r.role) + '</span>';
      const qChip = (vision && r.qualityScore != null)
        ? '<span class="as-chip quality' + (lowQ ? ' low' : '') + '">품질 ' + r.qualityScore + '/5' + (lowQ ? ' ⚠' : '') + '</span>'
        : '';
      const chips = roleChip + qChip +
        '<span class="as-chip">' + Number(r.dur || 0).toFixed(1) + 's</span>' +
        '<span class="as-chip count">' + r.chars + '자</span>';
      let obs;
      if (vision) {
        obs = '<div class="as-obs"><span class="as-chip vision">👁 화면 관찰</span><span class="as-obs-text">' + escHtml(r.observed || '') + '</span></div>' +
          (r.reason ? '<div class="as-reason">근거 · ' + escHtml(r.reason) + '</div>' : '');
      } else {
        obs = '<div class="as-obs"><span class="as-chip">' + escHtml(AS_SOURCE_LABEL[r.source] || '기본 문장') + '</span><span class="as-obs-text">' + escHtml(r.observed || '확인된 장면 정보 없음 — 컷 메모를 적으면 반영돼요') + '</span></div>';
      }
      const recNote = (vision && r.recommendedSec != null) ? ('<span class="as-chip rec" title="AI 추천 길이">추천 ' + Number(r.recommendedSec).toFixed(1) + 's</span>') : '';
      return '<div class="as-row' + (lowQ ? ' low' : '') + '" data-as-idx="' + r.idx + '" title="이 컷으로 이동">' +
        '<div class="as-row-top"><span class="as-no">#' + (r.idx + 1) + '</span>' + chips + '</div>' +
        '<div class="as-line">' + highlightStars(r.text) + '</div>' + obs + (recNote ? '<div class="as-obs">' + recNote + '</div>' : '') +
        '</div>';
    }).join('');
    el.innerHTML = meta + html;
  }

  // ---- 기본 모드(무키) : 확인된 정보만으로 자막 생성 ----
  async function generateLocalAutoScript(opts) {
    opts = opts || {};
    if (!state.cuts.length) { toast('컷이 없어요. 먼저 소스를 불러오고 ✨ AI 자동 컷편집을 실행해 주세요'); return; }
    if (state.exporting) return;
    pause();
    asState.variant = (asState.has && asState.lastMode === 'local') ? asState.variant + 1 : 0;
    const tone = asState.tone;
    const topic = ($('#asTopic').value || '').trim().replace(/[\.\?!~…]+$/g, '');
    asState.topic = topic;
    const cuts = state.cuts; const n = cuts.length;
    const roles = asLocalRoles(cuts);
    const bank = AS_LOCAL_BANK[tone] || AS_LOCAL_BANK.friendly;
    const neutral = AS_LOCAL_NEUTRAL[tone] || AS_LOCAL_NEUTRAL.friendly;
    const used = []; const rows = []; const lines = [];
    let memoCount = 0, sampleCount = 0;
    for (let i = 0; i < n; i++) {
      const cut = cuts[i]; const media = getMedia(cut.mediaId); const role = roles[i];
      const memo = String(cut.memo || '').trim().replace(/[\.\?!~…]+$/g, '');
      let subject = '', observed = '', source = 'none';
      if (memo) { subject = memo; observed = memo; source = 'memo'; memoCount++; }
      else if (media && media.scene && AS_SAMPLE_DESC[media.scene]) { subject = AS_SAMPLE_DESC[media.scene].subj; observed = AS_SAMPLE_DESC[media.scene].observed; source = 'sample'; sampleCount++; }
      else if (topic) { subject = topic; observed = '한 줄 주제 · ' + topic; source = 'topic'; }
      else { observed = '확인된 장면 정보 없음 — 컷 메모를 적으면 자막에 반영돼요'; }
      const tc = asTargetChars(cut.duration, tone);
      const cands = [];
      const addCand = (text, bonus) => {
        if (!text) return;
        text = String(text).replace(/\s+/g, ' ').trim();
        if (asCharCount(text) < 2) return;
        if (((text.match(/\*/g) || []).length) % 2 !== 0) return;
        cands.push({ text: text, score: asScoreText(text, tc.target, tc.lo, tc.hi) + bonus });
      };
      if (subject) {
        const subjPlain = subject.replace(/\*/g, '');
        addCand(asStarLastWord(subjPlain), 8);
        const tpls = bank[role] || bank.body;
        for (let ti = 0; ti < tpls.length; ti++) addCand(tpls[ti].split('{M}').join(subjPlain), 4);
        if (asCharCount(subjPlain) < tc.target - 3) {
          const tails = { hook: ['시작해요', '보여드릴게요'], body: ['보세요', '이어집니다'], climax: ['이 장면', '포인트예요'], outro: ['마무리예요', '여기까지'] };
          (tails[role] || tails.body).forEach((tl) => addCand(asStarLastWord(subjPlain) + ' ' + tl, 2));
        }
      } else {
        const tpls = neutral[role] || neutral.body;
        for (let ti = 0; ti < tpls.length; ti++) addCand(tpls[ti], 0);
      }
      let list = cands.filter((c) => !used.some((u) => c.text === u || asTooSimilar(c.text, u)));
      if (!list.length) list = cands.filter((c) => used.indexOf(c.text) < 0);
      if (!list.length) list = cands;
      list.sort((a, b) => b.score - a.score);
      const best = list.length ? list[0].score : 0;
      let pool = list.filter((c) => c.score >= best - 6).slice(0, 6);
      if (!pool.length) pool = list.slice(0, 1);
      const rng = asRng(tone + '|' + topic + '|' + asState.variant + '|' + i + '|' + role + '|' + subject);
      let pick = pool[Math.floor(rng() * pool.length) % pool.length];
      const prevText = cut._asText || '';
      if (asState.variant > 0 && pick && pick.text === prevText && pool.length > 1) {
        const alt = pool.filter((c) => c.text !== prevText);
        pick = alt.length ? alt[Math.floor(rng() * alt.length) % alt.length] : pick;
      }
      if (!pick) pick = { text: asStarLastWord(subject || topic || '오늘의 순간') };
      used.push(pick.text);
      cut._asText = pick.text;
      rows.push({ idx: i, text: pick.text, role: role, dur: cut.duration, chars: asCharCount(pick.text), target: Math.round(tc.target), lo: tc.lo, hi: tc.hi, source: source, observed: observed, subject: subject, reason: '' });
      lines.push(pick.text);
      await wait(0);
    }
    const info = { mode: 'local', tone: tone, topic: topic, memoCount: memoCount, sampleCount: sampleCount, frameCount: 0 };
    applyAutoScriptRows(rows, info);
    const totalChars = lines.reduce((a, s) => a + asCharCount(s), 0);
    const statEl = $('#autoScriptStat');
    if (statEl) statEl.textContent = n + '컷 · ' + totalDuration().toFixed(1) + '초 · ' + totalChars + '자(공백 제외) · ' + AS_TONES[tone].name + ' · 기본 모드';
    if (!opts.silent) toast('✨ ' + n + '컷 맞춤 자막 생성 완료 (기본 모드 · ' + AS_TONES[tone].name + ') — 확인된 컷 정보만 반영했어요');
  }

  function applyAutoScriptRows(rows, info) {
    rows.forEach((r) => {
      const cut = state.cuts[r.idx]; if (!cut) return;
      cut.text = r.text;
      const prevB = cut.basis || {};
      if (prevB.mode === 'storyboard') {
        // 스토리보드 엔진이 배치한 메타(아크·태그·선정 이유)를 유지한 채 자막 근거만 붙인다
        cut.basis = Object.assign({}, prevB, { localText: true, role: r.role, dur: round(cut.duration, 1), chars: r.chars, observed: r.observed || prevB.observed || '', source: r.source || '', tone: info.tone || '' });
      } else {
        cut.basis = { mode: info.mode, role: r.role, dur: round(cut.duration, 1), chars: r.chars, observed: r.observed || '', reason: r.reason || '', source: r.source || '', model: info.model || '', tone: info.tone || '' };
      }
    });
    const scriptText = state.cuts.map((c) => c.text || '').join('\n');
    $('#scriptInput').value = scriptText;
    asState.has = true; asState.edited = false; asState.lastText = scriptText; asState.lastRows = rows; asState.lastMode = info.mode; asState.lastInfo = info;
    hideRescriptHint();
    renderCuts(); updateTimeline(); render(); updateTransport();
    renderAutoScriptList(rows, info);
    const again = $('#autoScriptAgainBtn'); if (again) again.disabled = false;
    History.push('맞춤 자막 생성');
  }

  // ---- Gemini Vision : 실제 프레임 추출 → generateContent 호출 ----
  function frameCanvas() { const cv = document.createElement('canvas'); cv.width = VISION_FRAME_W; cv.height = VISION_FRAME_H; return cv; }
  function drawFrameCover(c2, el, sw, sh) {
    if (!sw || !sh) return;
    const base = Math.max(VISION_FRAME_W / sw, VISION_FRAME_H / sh);
    const dw = sw * base, dh = sh * base;
    c2.drawImage(el, (VISION_FRAME_W - dw) / 2, (VISION_FRAME_H - dh) / 2, dw, dh);
  }
  function canvasJpegB64(cv) {
    const url = cv.toDataURL('image/jpeg', VISION_JPEG_Q) || '';
    const comma = url.indexOf(',');
    return comma >= 0 ? url.slice(comma + 1) : '';
  }
  async function extractCutFrames(cut) {
    const media = getMedia(cut.mediaId);
    if (!media) return [];
    const out = [];
    const grab = (cv, off) => {
      try { const b = canvasJpegB64(cv); if (b) out.push({ offset: round(off, 2), mimeType: 'image/jpeg', data: b }); } catch (e) { }
    };
    if (!media.isVideo) {
      const cv = frameCanvas(); const c2 = cv.getContext('2d');
      c2.fillStyle = '#05060c'; c2.fillRect(0, 0, VISION_FRAME_W, VISION_FRAME_H);
      if (media.kind === 'sample') media.drawFull(c2, VISION_FRAME_W, VISION_FRAME_H, 0);
      else if (media.el) drawFrameCover(c2, media.el, media.el.naturalWidth || media.w, media.el.naturalHeight || media.h);
      grab(cv, 0);
      return out;
    }
    const dur = Math.max(0.1, cut.duration || 1);
    const fracs = VISION_VIDEO_FRACS; // 영상은 대표 2장(25%·75% 지점)만 — 요청 경량화
    for (let k = 0; k < fracs.length; k++) {
      const off = round(dur * fracs[k], 2);
      const mt = clamp((cut.inTime || 0) + off, 0, Math.max(0, (media.duration || dur) - 0.04));
      const cv = frameCanvas(); const c2 = cv.getContext('2d');
      c2.fillStyle = '#05060c'; c2.fillRect(0, 0, VISION_FRAME_W, VISION_FRAME_H);
      if (media.kind === 'sample') media.drawFull(c2, VISION_FRAME_W, VISION_FRAME_H, mt);
      else if (media.el) {
        await seekVideo(media.el, mt);
        if (media.el.readyState >= 2) drawFrameCover(c2, media.el, media.el.videoWidth || VISION_FRAME_W, media.el.videoHeight || VISION_FRAME_H);
      }
      grab(cv, off);
      await wait(0);
    }
    return out;
  }

  function buildGeminiSystemPrompt(tone) {
    const T = AS_TONES[tone] || AS_TONES.friendly;
    return [
      '너는 한국어 쇼츠(9:16 숏폼) 영상의 편집 스토리보드 작가다. 사용자가 제공한 "실제 영상 프레임 이미지"만 보고 각 컷의 자막과 스토리보드 정보를 만든다.',
      '',
      '[반드시 지킬 원칙]',
      '1. 반드시 실제 이미지에 보이는 사물·장소·인물의 행동·색감·상황만 말한다.',
      '2. 화면에 없는 가격, 주소, 날짜, 사건, 수치, 브랜드명, 맛·가격 평가를 절대 지어내지 않는다. 확신할 수 없는 정보는 아예 쓰지 않는다.',
      '3. 각 컷의 길이에 맞춰 한국어 초당 4~5자 내외(공백 제외)로 짧고 자연스럽게 쓴다. 컷별 목표 글자수(targetChars) 범위를 참고한다.',
      '4. 말투는 "' + T.name + '" — ' + T.guide,
      '5. caption에는 핵심 단어 1개만 *별표*로 감싸 강조한다. (예: 창가에 앉아 *라떼* 한 잔)',
      '6. 사용자의 한 줄 주제나 컷 메모는 참고만 한다. 이미지에서 보이는 내용과 어긋나면 이미지에 보이는 것을 우선한다.',
      '7. 화면에 사람이 보이면 그 사람의 행동(웃는 모습, 걷는 모습 등)만 묘사하고, 신원·관계·이름은 지어내지 않는다.',
      '8. storyRole은 그 컷이 편집된 영상에서 가장 어울리는 위치다: hook(첫 컷 도입 훅 — 시선을 끄는 가장 강한 장면) / setup(전개 — 상황을 이어 주는 컷) / highlight(하이라이트 — 가장 인상적인 장면) / ending(마무리 — 여운·마무리 컷). 입력의 컷 순서는 사용자가 준 순서일 뿐이므로 영상 전체 흐름을 보고 역할을 배정한다. 보통 hook 1컷, ending 1컷, 나머지는 setup/highlight로 잡는다.',
      '9. qualityScore는 1~5 정수. 5=선명하고 구도·내용이 좋은 대표 컷, 4=좋음, 3=보통, 2=아쉬움(흐림·어두움·의미 불명·실수 컷), 1=매우 나쁨(교체 권장).',
      '10. recommendedSec은 그 컷에 어울리는 추천 길이(초). 0.5~8 사이, 0.1 단위. 자막을 다 읽고 장면을 인지하기에 맞는 길이로 제시한다.',
      '',
      '[출력 형식]',
      '반드시 JSON 배열만 출력한다. 설명 문장이나 코드 펜스(```) 없이 배열만.',
      '[{"cutIndex":0,"storyRole":"hook","qualityScore":4,"recommendedSec":1.8,"observed":"화면에서 실제로 본 내용 한 줄","caption":"자막 문장 (*강조* 1개, 줄바꿈 없이)","reason":"그 자막을 쓴 근거 — 프레임의 어떤 부분을 보았는지"}]',
      '모든 cutIndex에 대해 빠짐없이, cutIndex 오름차순으로 반환한다.'
    ].join('\n');
  }

  function buildGeminiPayload(metaList, tone, topic, batchInfo) {
    const parts = [];
    const summary = metaList.map((m) => ({ cutIndex: m.cutIndex, seconds: round(m.dur, 1), order: m.order, mediaType: m.isVideo ? '영상' : '사진', targetChars: m.lo + '~' + m.hi, frameCount: m.frames.length }));
    let intro = '아래 컷 목록과 각 컷의 실제 프레임 이미지를 보고, 모든 컷의 자막과 스토리보드 정보를 만들어 JSON 배열로만 답해라.\n';
    if (batchInfo && batchInfo.total > 1) intro += '이 요청은 배치 ' + batchInfo.index + '/' + batchInfo.total + '다(전체 ' + batchInfo.cutTotal + '컷 중 컷 ' + (metaList[0].cutIndex + 1) + '~' + (metaList[metaList.length - 1].cutIndex + 1) + '번). cutIndex는 전체 컷 기준 번호 그대로 써라.\n';
    intro += '컷 목록: ' + JSON.stringify(summary) + '\n';
    intro += '사용자 한 줄 주제: ' + (topic ? topic : '(없음)') + '\n';
    intro += '프레임 이미지는 컷 번호 순서대로, 각 컷의 시간 순(앞→뒤)으로 이어진다. 이미지 앞의 라벨로 어느 컷의 프레임인지 확인해라.\n';
    intro += 'caption·observed·reason은 실제 화면에 보이는 것만. storyRole·qualityScore·recommendedSec은 영상 흐름을 보고 판단해라.';
    parts.push({ text: intro });
    metaList.forEach((m) => {
      parts.push({ text: '\n[컷 ' + (m.cutIndex + 1) + ' · cutIndex=' + m.cutIndex + ' · ' + round(m.dur, 1) + '초 · 순서 ' + m.order + ' · ' + (m.isVideo ? '영상' : '사진') + ' · 목표 ' + m.lo + '~' + m.hi + '자' + (m.memo ? ' · 사용자 컷 메모: ' + m.memo : '') + ']' });
      m.frames.forEach((f, k) => {
        parts.push({ text: '컷 ' + (m.cutIndex + 1) + ' 프레임 ' + (k + 1) + '/' + m.frames.length + ' (' + f.offset + '초 지점)' });
        parts.push({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.data } });
      });
    });
    return {
      systemInstruction: { parts: [{ text: buildGeminiSystemPrompt(tone) }] },
      contents: [{ role: 'user', parts: parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.5,
        maxOutputTokens: 2048,
        responseSchema: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              cutIndex: { type: 'INTEGER' },
              storyRole: { type: 'STRING', enum: ['hook', 'setup', 'highlight', 'ending'] },
              qualityScore: { type: 'INTEGER' },
              recommendedSec: { type: 'NUMBER' },
              observed: { type: 'STRING' },
              caption: { type: 'STRING' },
              reason: { type: 'STRING' }
            },
            required: ['cutIndex', 'storyRole', 'qualityScore', 'recommendedSec', 'observed', 'caption', 'reason']
          }
        }
      }
    };
  }

  function parseGeminiRows(data, cutCount) {
    const cand = data && data.candidates && data.candidates[0];
    if (!cand) {
      const block = data && data.promptFeedback && data.promptFeedback.blockReason;
      throw { kind: 'empty', message: block ? ('안전 정책으로 응답이 차단되었어요 (blockReason: ' + block + ').') : 'Gemini 응답에 결과가 없어요.' };
    }
    const parts = (cand.content && cand.content.parts) || [];
    let text = parts.map((p) => p.text || '').join('').trim();
    if (!text) throw { kind: 'empty', message: 'Gemini 응답이 비어 있어요' + (cand.finishReason ? ' (finishReason: ' + cand.finishReason + ')' : '') + '.' };
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let arr = null;
    try { arr = JSON.parse(text); } catch (e) {
      const s = text.indexOf('['), t = text.lastIndexOf(']');
      if (s >= 0 && t > s) { try { arr = JSON.parse(text.slice(s, t + 1)); } catch (e2) { arr = null; } }
    }
    if (!Array.isArray(arr)) throw { kind: 'parse', message: 'Gemini 응답을 JSON 배열로 해석하지 못했어요.' };
    const rows = [];
    arr.forEach((o) => {
      if (!o || typeof o !== 'object') return;
      const rawIdx = o.cutIndex != null ? o.cutIndex : o.cut_index;
      const idx = Number(rawIdx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cutCount) return;
      let cap = String(o.caption == null ? '' : o.caption).replace(/\s+/g, ' ').trim();
      if (!cap) return;
      cap = cap.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
      cap = asNormalizeStars(cap);
      if (!cap) return;
      const storyRaw = String(o.storyRole != null ? o.storyRole : (o.story_role != null ? o.story_role : '')).trim().toLowerCase();
      const storyRole = STORY_ROLES.indexOf(storyRaw) >= 0 ? storyRaw : '';
      const qRaw = (o.qualityScore != null) ? o.qualityScore : o.quality_score;
      let qs = (qRaw === null || qRaw === undefined || qRaw === '') ? null : Number(qRaw);
      if (qs !== null) { if (!isFinite(qs)) qs = null; else qs = clamp(Math.round(qs), 1, 5); }
      const rRaw = (o.recommendedSec != null) ? o.recommendedSec : o.recommended_sec;
      let rec = (rRaw === null || rRaw === undefined || rRaw === '') ? null : Number(rRaw);
      if (rec !== null) { if (!isFinite(rec) || rec <= 0) rec = null; else rec = round(clamp(rec, 0.4, 8), 1); }
      rows.push({
        cutIndex: idx,
        storyRole: storyRole,
        qualityScore: qs,
        recommendedSec: rec,
        observed: String(o.observed == null ? '' : o.observed).replace(/\s+/g, ' ').trim(),
        caption: cap,
        reason: String(o.reason == null ? '' : o.reason).replace(/\s+/g, ' ').trim()
      });
    });
    return rows;
  }

  // thinkingConfig: thinkingLevel=\"minimal\"로 Thinking 최소화. 모델이 400으로 거부하면 필드를 빼고 즉시 재시도.
  function withThinkingConfig(payload, on) {
    const out = Object.assign({}, payload);
    const gc = Object.assign({}, payload.generationConfig || {});
    if (on) gc.thinkingConfig = { thinkingLevel: 'minimal' };
    else delete gc.thinkingConfig;
    out.generationConfig = gc;
    return out;
  }
  function isThinkingConfig400(err) {
    if (!err || err.kind !== 'api' || err.http !== 400) return false;
    return /thinking/i.test(String(err.status || '') + ' ' + String(err.apiMsg || ''));
  }
  async function geminiFetchOnce(model, key, payload, timeoutMs) {
    const url = GEMINI_ENDPOINT + encodeURIComponent(model) + ':generateContent';
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const tm = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) { } }, timeoutMs || VISION_TIMEOUT_MS) : null;
    let res, text;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined
      });
      text = await res.text();
    } catch (e) {
      if (e && e.name === 'AbortError') throw { kind: 'timeout' };
      throw { kind: 'network', message: (e && e.message) || '' };
    } finally { if (tm) clearTimeout(tm); }
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!res.ok) {
      const ae = data && data.error ? data.error : {};
      throw { kind: 'api', http: res.status, status: ae.status || '', apiMsg: ae.message || String(text || '').slice(0, 300) || ('HTTP ' + res.status) };
    }
    if (!data) throw { kind: 'parse', message: 'Gemini 응답이 JSON이 아니었어요 (HTTP ' + res.status + ').' };
    return data;
  }
  async function callGemini(model, key, payload, timeoutMs) {
    const useThinking = !noThinkingModels[model];
    try {
      return await geminiFetchOnce(model, key, withThinkingConfig(payload, useThinking), timeoutMs);
    } catch (err) {
      if (useThinking && isThinkingConfig400(err)) {
        noThinkingModels[model] = true;
        console.warn('Gemini ' + model + ': thinkingConfig 미지원(400) → 필드를 빼고 자동 재시도');
        return await geminiFetchOnce(model, key, withThinkingConfig(payload, false), timeoutMs);
      }
      throw err;
    }
  }
  // 자동 폴백 체인: 선택 모델 → 남은 모델(3.5-flash-lite → 3.1-flash-lite → 3.8-flash → 4-hydrogen)
  // 503 과부하·429 할당량·404·5xx·타임아웃이면 다음 모델로 즉시 재시도하고 onSwitch로 진행 상황을 알린다.
  async function callGeminiWithFallback(selectedModel, key, payload, timeoutMs, opts) {
    opts = opts || {};
    const chain = geminiFallbackOn() ? geminiModelChain(selectedModel) : [selectedModel];
    const tried = [];
    let prevErr = null;
    for (let i = 0; i < chain.length; i++) {
      const model = chain[i];
      if (i > 0 && opts.onSwitch) {
        try { opts.onSwitch({ from: chain[i - 1], to: model, err: prevErr, step: i + 1, total: chain.length }); } catch (e) { }
      }
      tried.push(model);
      try {
        const data = await callGemini(model, key, payload, timeoutMs);
        return { data: data, model: model, switched: i > 0, fromModel: i > 0 ? chain[0] : '', prevErr: prevErr, tried: tried };
      } catch (err) {
        prevErr = err;
        if (!isRetryableGeminiError(err) || i === chain.length - 1) {
          err._triedModels = tried.slice();
          throw err;
        }
        await wait(150);
      }
    }
    prevErr._triedModels = tried.slice();
    throw prevErr;
  }

  function geminiErrorInfo(err) {
    if (!err) return { short: '알 수 없는 오류가 발생했어요.', detail: '' };
    if (err.kind === 'network') return { short: '네트워크 오류로 Gemini API에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.', detail: err.message || '' };
    if (err.kind === 'timeout') return { short: 'Gemini 응답이 ' + Math.round(VISION_TIMEOUT_MS / 1000) + '초 안에 오지 않아 요청을 멈췄어요. 컷 수나 영상 길이를 줄여 다시 시도해 주세요.', detail: '' };
    if (err.kind === 'empty' || err.kind === 'parse') return { short: err.message || 'Gemini 응답을 읽지 못했어요.', detail: '' };
    if (err.kind === 'api') {
      const http = err.http, st = String(err.status || ''), m = String(err.apiMsg || '');
      if (http === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(m + ' ' + st)) return { short: 'Gemini API 키가 올바르지 않아요 (HTTP 400 · API 키 인증 실패). 키를 다시 확인해 주세요.', detail: m };
      if (http === 400 || st === 'INVALID_ARGUMENT') return { short: 'Gemini 요청이 거부되었어요 (HTTP 400 · ' + (st || 'INVALID_ARGUMENT') + '). 선택한 모델·요청 형식을 확인해 주세요.', detail: m };
      if (http === 401 || http === 403) return { short: 'Gemini API 키 권한이 없어요 (HTTP ' + http + '). AI Studio에서 키와 API 사용 설정을 확인해 주세요.', detail: m };
      if (http === 404) return { short: '선택한 Gemini 모델을 찾을 수 없어요 (HTTP 404). 모델을 바꿔 보세요.', detail: m };
      if (http === 429 || /RESOURCE_EXHAUSTED|quota/i.test(st + ' ' + m)) return { short: 'Gemini 무료 사용량(할당량)을 초과했어요 (HTTP 429). 잠시 후 다시 시도하거나 다른 무료 모델을 선택해 주세요.', detail: m };
      if (http === 503) return { short: 'Gemini 서버가 지금 과부하 상태예요 (HTTP 503 · 모델 사용량 급증). 잠시 후 다시 시도하거나 다른 모델을 선택해 주세요.', detail: m };
      if (http >= 500) return { short: 'Gemini 서버 오류예요 (HTTP ' + http + '). 잠시 후 다시 시도해 주세요.', detail: m };
      return { short: 'Gemini API 오류 (HTTP ' + http + (st ? ' · ' + st : '') + ')', detail: m };
    }
    return { short: (err && err.message) || '알 수 없는 오류가 발생했어요.', detail: '' };
  }

  // ---- 🔌 연결 테스트: 짧은 텍스트 핑으로 키·모델이 살아 있는지 1~2초 안에 확인 (503이면 대체 모델 자동 전환) ----
  function geminiPingPayload() {
    return {
      contents: [{ role: 'user', parts: [{ text: '연결 확인용 핑입니다. 정확히 OK 라고만 답해라.' }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 16 }
    };
  }
  async function pingGeminiModel(model, key, timeoutMs) {
    const data = await callGemini(model, key, geminiPingPayload(), timeoutMs || VISION_PING_TIMEOUT_MS);
    const cand = data && data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const txt = parts.map((p) => p.text || '').join('').trim();
    return txt || 'OK';
  }
  async function testGeminiConnection() {
    const key = activeGeminiKey();
    if (!key) {
      visionStatus('연결 테스트에 쓸 Gemini API 키가 없어요. 위 입력란에 Gemini API 키를 먼저 넣어 주세요.', 'err');
      const el = $('#geminiKey'); if (el) { try { el.focus(); } catch (e) { } }
      toast('Gemini API 키를 먼저 입력해 주세요');
      return { ok: false, reason: 'no_key' };
    }
    const btn = $('#geminiKeyTest'); const idle = '🔌 연결 테스트';
    if (btn) { btn.disabled = true; btn.textContent = '🔌 확인 중…'; }
    const selected = geminiModelValue();
    const fallbackOn = geminiFallbackOn();
    const now = () => ((window.performance && performance.now) ? performance.now() : Date.now());
    const t0 = now();
    visionStatus('🔌 ' + selected + '으로 짧은 핑을 보내 연결을 확인하는 중…', 'soft');
    try {
      let reply = '';
      try {
        reply = await pingGeminiModel(selected, key, VISION_PING_TIMEOUT_MS);
        const secs = (now() - t0) / 1000;
        visionStatus('✓ 연결 정상 · ' + selected + ' 응답 "' + String(reply).slice(0, 20) + '" (' + secs.toFixed(1) + '초). [✨ 영상 분석해서 맞춤 자막 생성]을 눌러 진행하세요.', 'ok');
        toast('🔌 Gemini 연결 정상 (' + selected + ')');
        return { ok: true, model: selected, reply: reply, elapsed: secs, switched: false };
      } catch (firstErr) {
        if (!fallbackOn || !isRetryableGeminiError(firstErr)) throw firstErr;
        // 선택한 모델이 503/429/타임아웃 → 남은 모델 체인에서 실제로 살아 있는 모델을 찾아 자동 선택
        const chain = geminiModelChain(selected).slice(1);
        let working = '', lastErr = firstErr, reply2 = '';
        for (let i = 0; i < chain.length; i++) {
          const m = chain[i];
          visionStatus('⚠ ' + geminiErrTag(firstErr) + ' → ' + m + '로 자동 전환 중… (연결 테스트)', 'soft');
          await wait(0);
          try {
            reply2 = await pingGeminiModel(m, key, VISION_PING_TIMEOUT_MS);
            working = m; break;
          } catch (e2) {
            lastErr = e2;
            if (!isRetryableGeminiError(e2)) throw e2;
          }
        }
        if (!working) { lastErr._triedModels = [selected].concat(chain); throw lastErr; }
        const sel = $('#geminiModel'); if (sel) sel.value = working;
        lsSet(GEMINI_MODEL_LS, working);
        const secs = (now() - t0) / 1000;
        visionStatus('⚠ ' + selected + ' ' + geminiErrTag(firstErr) + ' → 사용 가능한 ' + working + '로 모델을 자동 전환했어요 · 연결 정상(응답 "' + String(reply2).slice(0, 20) + '" · ' + secs.toFixed(1) + '초)', 'ok');
        toast('🔌 연결 정상 — ' + selected + ' 대신 ' + working + '로 자동 전환했어요');
        return { ok: true, model: working, reply: reply2, elapsed: secs, switched: true, switchedFrom: selected };
      }
    } catch (err) {
      console.warn('Gemini 연결 테스트 실패:', { kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
      const info = geminiErrorInfo(err);
      const triedNote = (err && err._triedModels && err._triedModels.length > 1) ? (' (시도: ' + err._triedModels.join(' → ') + ')') : '';
      const fbOffNote = (!geminiFallbackOn() && isRetryableGeminiError(err)) ? ' · 자동 폴백이 OFF예요 — 켜면 다른 모델로 자동 재시도합니다.' : '';
      const detail = info.detail ? (' · ' + String(info.detail).slice(0, 160)) : '';
      visionStatus('❌ ' + info.short + detail + triedNote + fbOffNote, 'err');
      toast('❌ ' + info.short);
      return { ok: false, err: err };
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = idle; }
    }
  }

  // ---- 🎬 스토리보드 기반 AI 자동 컷 재정렬 ----
  function storyRoleOfCut(cut) {
    const b = cut && cut.basis; if (!b) return '';
    if (b.storyRole && STORY_ROLE_RANK[b.storyRole] != null) return b.storyRole;
    const map = { hook: 'hook', body: 'setup', climax: 'highlight', outro: 'ending' };
    return (b.mode === 'vision' && map[b.role]) ? map[b.role] : '';
  }
  function syncAutoScriptAfterReorder() {
    const localRoles = asLocalRoles(state.cuts);
    const rows = state.cuts.map((cut, i) => {
      const b = cut.basis || {};
      return {
        idx: i, text: cut.text || '', role: b.role || localRoles[i],
        storyRole: b.storyRole || '',
        qualityScore: (b.qualityScore != null ? b.qualityScore : null),
        recommendedSec: (b.recommendedSec != null ? b.recommendedSec : null),
        dur: cut.duration, chars: asCharCount(cut.text || ''), target: 0, lo: 0, hi: 0,
        observed: b.observed || '', reason: b.reason || '', source: b.source || (b.mode === 'vision' ? 'vision' : '')
      };
    });
    const scriptText = state.cuts.map((c) => c.text || '').join('\n');
    $('#scriptInput').value = scriptText;
    asState.lastText = scriptText; asState.lastRows = rows; asState.edited = false;
    if (asState.lastMode === 'vision') renderAutoScriptList(rows, asState.lastInfo);
  }
  function applyStoryboardOrder(opts) {
    opts = opts || {};
    const cuts = state.cuts;
    if (!cuts.length) { toast('컷이 없어요. 먼저 소스를 불러오고 ✨ AI 자동 컷편집을 실행해 주세요'); return null; }
    const hasStory = cuts.some((c) => c.basis && STORY_ROLE_RANK[c.basis.storyRole] != null);
    if (!hasStory) { toast('먼저 [✨ 영상 분석해서 맞춤 자막 생성]으로 스토리보드 분석을 실행해 주세요'); return null; }
    pause();
    const beforeOrder = cuts.map((c) => c.id).join('|');
    const decorated = cuts.map((c, i) => {
      const role = storyRoleOfCut(c) || 'setup';
      return { c: c, i: i, rank: STORY_ROLE_RANK[role] != null ? STORY_ROLE_RANK[role] : 1 };
    });
    // hook → setup → highlight → ending · 같은 역할 안에서는 원래 순서를 유지(안정 정렬)
    decorated.sort((a, b) => (a.rank - b.rank) || (a.i - b.i));
    state.cuts = decorated.map((d) => d.c);
    const afterOrder = state.cuts.map((c) => c.id).join('|');
    let durApplied = 0; const low = []; const roleCount = { hook: 0, setup: 0, highlight: 0, ending: 0 };
    state.cuts.forEach((c, i) => {
      const b = c.basis || {};
      const media = getMedia(c.mediaId);
      if (b.recommendedSec != null) {
        const maxDur = (media && media.isVideo) ? Math.min(8, Math.max(0.4, media.duration || 8)) : 8;
        const nd = round(clamp(Number(b.recommendedSec) || c.duration, 0.4, maxDur), 1);
        if (Math.abs(nd - c.duration) >= 0.05) { c.duration = nd; durApplied++; }
        if (media && media.isVideo) c.inTime = clamp(c.inTime || 0, 0, Math.max(0, (media.duration || 0) - c.duration));
        b.dur = round(c.duration, 1);
      }
      const sr = storyRoleOfCut(c); if (sr && roleCount[sr] != null) roleCount[sr]++;
      if (b.qualityScore != null && b.qualityScore <= 2) low.push(i + 1);
    });
    if (state.cuts[0]) state.cuts[0].transition = 'auto';
    state.time = 0; state.lastCutKey = null;
    syncAutoScriptAfterReorder();
    renderCuts(); updateTimeline(); render(); updateTransport();
    const changed = beforeOrder !== afterOrder;
    const flow = ['hook', 'setup', 'highlight', 'ending'].filter((k) => roleCount[k]).map((k) => STORY_ROLE_LABEL[k] + ' ' + roleCount[k]).join(' · ');
    const statEl = $('#autoScriptStat');
    if (statEl && asState.lastInfo) statEl.textContent = state.cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초 · 프레임 ' + (asState.lastInfo.frameCount || 0) + '장 · ' + AS_TONES[asState.tone].name + ' · Gemini Vision (' + (asState.lastInfo.modelNote || asState.lastInfo.model || '') + ') · 스토리보드 정렬됨';
    visionStatus((changed ? '✓ 스토리보드 순서대로 컷을 재배열했어요' : '✓ 이미 스토리보드 순서예요') + (flow ? ' (' + flow + ')' : '') + (durApplied ? ' · 추천 길이 ' + durApplied + '컷 적용' : '') + (low.length ? ' · ⚠ 저품질 컷(2점 이하): #' + low.join(', #') : ' · 저품질 컷 없음') + (opts.silent ? '' : ' — 컷 카드에서 순서·길이를 확인하세요.'), 'ok');
    toast((changed ? '🎬 스토리보드 순서로 ' + state.cuts.length + '컷 재배열' : '🎬 스토리보드 순서 확인') + (durApplied ? ' · 추천 길이 ' + durApplied + '컷 적용' : '') + (low.length ? ' · 저품질 ' + low.length + '컷 표시' : ''));
    History.push('스토리보드 순서 정렬');
    return { changed: changed, durApplied: durApplied, low: low, roleCount: roleCount };
  }

  async function generateVisionAutoScript(opts) {
    opts = opts || {};
    if (!state.cuts.length) { toast('컷이 없어요. 먼저 소스를 불러오고 ✨ AI 자동 컷편집을 실행해 주세요'); return; }
    if (state.exporting) return;
    const key = activeGeminiKey();
    if (!key) {
      visionStatus('Gemini API 키가 없어요. 위 입력란에 Gemini API 키를 넣고 [💾 저장]을 눌러 주세요. (키 없이도 아래 [✨ 맞춤 자막 생성 (기본 모드)]로 컷 메모·샘플 씬 기반 자막을 만들 수 있어요.)', 'err');
      const el = $('#geminiKey'); if (el) { try { el.focus(); } catch (e) { } }
      toast('Gemini API 키를 먼저 입력해 주세요');
      return;
    }
    const selectedModel = geminiModelValue();
    const fallbackOn = geminiFallbackOn();
    const tone = asState.tone;
    const topic = ($('#asTopic').value || '').trim().replace(/[\.\?!~…]+$/g, '');
    asState.topic = topic;
    const btn = $('#visionBtn'); const idleLabel = '✨ 영상 분석해서 맞춤 자막 생성';
    if (btn) { btn.disabled = true; btn.textContent = '👁 프레임 추출 중…'; }
    visionStatus('👁 현재 타임라인의 컷에서 실제 대표 프레임을 뽑는 중…', 'soft');
    pause();
    const now = () => ((window.performance && performance.now) ? performance.now() : Date.now());
    const t0 = now();
    try {
      const cuts = state.cuts; const n = cuts.length;
      const roles = asLocalRoles(cuts);
      const metaList = []; let frameCount = 0, videoCount = 0;
      for (let i = 0; i < n; i++) {
        const cut = cuts[i]; const media = getMedia(cut.mediaId);
        const isVideo = !!(media && media.isVideo);
        if (isVideo) videoCount++;
        const tc = asTargetChars(cut.duration, tone);
        const frames = await extractCutFrames(cut);
        frameCount += frames.length;
        metaList.push({ cutIndex: i, dur: cut.duration, order: AS_ROLE_LABEL[roles[i]] || '중간', isVideo: isVideo, lo: tc.lo, hi: tc.hi, memo: String(cut.memo || '').trim(), frames: frames });
        if (btn) btn.textContent = '👁 프레임 추출 중… ' + (i + 1) + '/' + n;
        await wait(0);
      }
      // 영상 프레임을 찾느라 옮긴 재생 위치를 현재 재생 시점으로 되돌린다.
      try {
        cuts.forEach((c, i) => {
          const m = getMedia(c.mediaId);
          if (m && m.isVideo && m.kind === 'video' && m.el) {
            const cs = cutStart(i);
            const local = (state.time >= cs && state.time < cs + c.duration) ? (state.time - cs) : 0;
            seekVideo(m.el, c.inTime + local);
          }
        });
      } catch (e) { }
      render();
      if (!frameCount) throw { kind: 'empty', message: '추출된 프레임이 없어요. 미리보기에서 컷이 정상적으로 보이는지 확인해 주세요.' };

      // 컷이 5개 이상이면 4컷씩 배치로 나눠 요청(배치당 타임아웃 35초 · 90초 초과 대기 제거)
      const batches = [];
      for (let s = 0; s < n; s += VISION_BATCH_SIZE) batches.push(metaList.slice(s, s + VISION_BATCH_SIZE));
      const totalBatches = batches.length;
      let activeModel = selectedModel;
      let lastUsedModel = selectedModel;
      let switchedFrom = '';
      let totalPayloadBytes = 0;
      const byIdx = {};
      const batchErrList = [];
      for (let bi = 0; bi < totalBatches; bi++) {
        const batch = batches[bi];
        const firstNo = batch[0].cutIndex + 1, lastNo = batch[batch.length - 1].cutIndex + 1;
        const bFrames = batch.reduce((a, m) => a + m.frames.length, 0);
        const payload = buildGeminiPayload(batch, tone, topic, { index: bi + 1, total: totalBatches, cutTotal: n });
        const payloadBytes = JSON.stringify(payload).length;
        totalPayloadBytes += payloadBytes;
        const payloadKb = Math.max(1, Math.round(payloadBytes / 1024));
        const batchLbl = totalBatches > 1 ? ((bi + 1) + '/' + totalBatches + ' 배치 분석 중…') : '분석 중…';
        if (btn) btn.textContent = '👁 ' + batchLbl;
        visionStatus('👁 ' + batchLbl + ' (컷 ' + firstNo + '~' + lastNo + ' · 프레임 ' + bFrames + '장 · ' + activeModel + ' · 자동 폴백 ' + (fallbackOn ? 'ON' : 'OFF') + ' · 약 ' + payloadKb + 'KB / 배치 타임아웃 ' + Math.round(VISION_TIMEOUT_MS / 1000) + '초)', 'soft');
        await wait(0);
        try {
          const res = await callGeminiWithFallback(activeModel, key, payload, VISION_TIMEOUT_MS, {
            onSwitch: (sw) => {
              const msg = geminiErrTag(sw.err) + ' → ' + sw.to + '로 자동 전환 중…' + (totalBatches > 1 ? (' (' + (bi + 1) + '/' + totalBatches + ' 배치)') : '');
              visionStatus('⚠ ' + msg, 'soft');
              if (btn) btn.textContent = '👁 ' + msg;
              if (!switchedFrom) switchedFrom = sw.from;
            }
          });
          activeModel = res.model; lastUsedModel = res.model;
          const parsedRows = parseGeminiRows(res.data, n);
          parsedRows.forEach((r) => { if (!(r.cutIndex in byIdx)) { r._model = res.model; byIdx[r.cutIndex] = r; } });
        } catch (err) {
          batchErrList.push({ batch: bi + 1, err: err });
          console.warn('Gemini Vision 배치 실패:', { batch: bi + 1, kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
          break; // 키 인증 실패·폴백 소진 등은 남은 배치도 같으므로 중단
        }
      }
      const parsed = Object.keys(byIdx).map((k) => byIdx[k]);
      if (!parsed.length) {
        const e0 = batchErrList[0] ? batchErrList[0].err : { kind: 'parse', message: 'Gemini 응답에서 자막을 찾지 못했어요. 다시 시도해 주세요.' };
        throw e0;
      }
      const rows = []; const missing = [];
      const localStoryMap = { hook: 'hook', body: 'setup', climax: 'highlight', outro: 'ending' };
      for (let i = 0; i < n; i++) {
        const r = byIdx[i]; const cut = cuts[i];
        const tc = asTargetChars(cut.duration, tone);
        if (!r) { missing.push(i + 1); continue; }
        const storyRole = r.storyRole || localStoryMap[roles[i]] || 'setup';
        rows.push({
          idx: i, text: r.caption, role: roles[i], storyRole: storyRole,
          qualityScore: r.qualityScore, recommendedSec: r.recommendedSec,
          dur: cut.duration, chars: asCharCount(r.caption), target: Math.round(tc.target), lo: tc.lo, hi: tc.hi,
          observed: r.observed, reason: r.reason, source: 'vision', model: r._model || lastUsedModel
        });
      }
      rows.forEach((r) => {
        const cut = cuts[r.idx];
        cut.text = r.text;
        cut.basis = { mode: 'vision', role: r.role, storyRole: r.storyRole, qualityScore: r.qualityScore, recommendedSec: r.recommendedSec, dur: round(cut.duration, 1), chars: r.chars, observed: r.observed, reason: r.reason, model: r.model, source: 'vision', tone: tone };
      });
      const scriptText = cuts.map((c) => c.text || '').join('\n');
      $('#scriptInput').value = scriptText;
      asState.has = true; asState.edited = false; asState.lastText = scriptText; asState.lastRows = rows; asState.lastMode = 'vision';
      const modelNote = switchedFrom ? (selectedModel + ' → ' + lastUsedModel + ' 자동 전환') : lastUsedModel;
      const lowCount = rows.filter((r) => r.qualityScore != null && r.qualityScore <= 2).length;
      const totalKb = Math.max(1, Math.round(totalPayloadBytes / 1024));
      asState.lastInfo = { mode: 'vision', model: lastUsedModel, modelNote: modelNote, switchedFrom: switchedFrom, tone: tone, topic: topic, frameCount: frameCount, videoCount: videoCount, batchCount: totalBatches, payloadKb: totalKb, lowCount: lowCount };
      hideRescriptHint();
      renderCuts(); updateTimeline(); render(); updateTransport();
      renderAutoScriptList(rows, asState.lastInfo);
      const again = $('#autoScriptAgainBtn'); if (again) again.disabled = false;
      setStorySortEnabled(rows.length > 0);
      History.push('AI 화면 분석 자막');
      const elapsed = (now() - t0) / 1000;
      const statEl = $('#autoScriptStat');
      if (statEl) statEl.textContent = rows.length + '/' + n + '컷 · ' + totalDuration().toFixed(1) + '초 · 프레임 ' + frameCount + '장 · ' + AS_TONES[tone].name + ' · Gemini Vision (' + modelNote + ')' + (totalBatches > 1 ? (' · ' + totalBatches + '배치') : '');
      const failNote = batchErrList.length ? (' ⚠ ' + batchErrList[0].batch + '배치 실패(' + geminiErrTag(batchErrList[0].err) + ') — 나머지 컷은 이전 자막을 그대로 두었어요.') : '';
      if (missing.length) visionStatus('⚠️ ' + rows.length + '개 컷 자막을 반영했어요. 컷 #' + missing.join(', #') + ' 응답이 빠져 그 컷은 이전 자막을 그대로 두었어요.' + failNote + ' 다시 시도해 주세요.', 'soft');
      else visionStatus('✓ 실제 화면 프레임 ' + frameCount + '장을 Gemini(' + modelNote + ')가 분석해 ' + rows.length + '컷 자막·스토리보드를 만들었어요 (' + elapsed.toFixed(1) + '초 · 배치 ' + totalBatches + '개 · 총 약 ' + totalKb + 'KB).' + (switchedFrom ? (' ⚠ ' + switchedFrom + ' 과부하로 ' + lastUsedModel + '로 자동 전환했어요.') : '') + (lowCount ? (' ⚠ 저품질 컷(2점 이하) ' + lowCount + '개가 표시됐어요.') : '') + ' 아래 컷별 스토리보드·품질 점수를 보고 [✨ 스토리보드 순서대로 정렬]을 눌러 보세요.', 'ok');
      const autoSort = !!opts.autoSortAfter || !!($('#storyAutoSort') && $('#storyAutoSort').checked);
      if (autoSort) applyStoryboardOrder({ silent: true });
      toast('👁 영상 분석 완료 — ' + rows.length + '컷 자막에 반영했어요 (' + modelNote + ')');
    } catch (err) {
      console.warn('Gemini Vision 호출 실패:', { kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
      const info = geminiErrorInfo(err);
      const triedNote = (err && err._triedModels && err._triedModels.length > 1) ? (' (자동 폴백 시도: ' + err._triedModels.join(' → ') + ')') : '';
      const fbOffNote = (!geminiFallbackOn() && isRetryableGeminiError(err)) ? ' · 자동 폴백이 OFF예요 — 켜면 다른 모델로 자동 재시도합니다.' : '';
      const detail = info.detail ? (' · ' + String(info.detail).slice(0, 180)) : '';
      visionStatus('❌ ' + info.short + detail + triedNote + fbOffNote + ' — 이전 자막은 덮어쓰지 않았어요.', 'err');
      toast('❌ ' + info.short);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = idleLabel; }
    }
  }

  function generateAutoScript(opts) {
    opts = opts || {};
    const mode = opts.mode || (opts.again ? (asState.lastMode || 'local') : 'local');
    if (mode === 'vision') return generateVisionAutoScript(opts);
    return generateLocalAutoScript(opts);
  }

  function setAutoScriptTone(tone) {
    if (!AS_TONES[tone] || asState.tone === tone) return;
    asState.tone = tone; renderAutoScriptTones(); History.push('자막 말투 변경');
    if (asState.has && !asState.edited && state.cuts.length && asState.lastMode !== 'vision') {
      generateLocalAutoScript({ auto: true });
    } else if (state.cuts.length) {
      toast('말투 「' + AS_TONES[tone].name + '」 선택 — ' + (asState.lastMode === 'vision' ? '[✨ 영상 분석해서 맞춤 자막 생성]' : '[✨ 맞춤 자막 생성 (기본 모드)]') + '을 누르면 이 톤으로 만들어요');
    }
  }


  // ============================================================
  //  v0.5 — Event analysis + Storyboard engine (CapCut/VLLO-style)
  //  · 로컬: 실제 픽셀(장면 전환·움직임·선명도·단색/정지) + 오디오 RMS 신호 계산 (0원)
  //  · Gemini Vision: 이벤트 후보 키프레임을 실제로 읽어 맥락 스토리보드 재구성
  // ============================================================
  const EDIT_MODES = {
    highlight: { id: 'highlight', emoji: '🎯', name: '핵심 이벤트 하이라이트', desc: '오디오·움직임·선명도·중요도 점수가 높은 이벤트 구간만 압축', detail: '점수 상위 구간만 · 1.0~2.8초 컷' },
    story: { id: 'story', emoji: '📖', name: '기승전결 스토리보드', desc: '도입 훅 → 전개 → 핵심 이벤트/클라이맥스 → 마무리 흐름으로 컷을 재배열', detail: '4아크 재배열 · 맥락별 길이 배분' },
    silence: { id: 'silence', emoji: '✂️', name: '무음·지루한 구간 자동 컷', desc: '말소리/이벤트 없는 빈 구간과 흐림·흔들림 구간을 점프컷으로 자동 제거', detail: '제외 구간 삭제 · 남은 구간 연결' },
    rhythm: { id: 'rhythm', emoji: '⚡', name: '리듬·비트 빠른 컷', desc: '선택한 BGM 분위기에 맞춘 1.0~2.0초 짧은 임팩트 컷 위주로 교차 편집', detail: '비트 스냅 · 소스 교차 · 1.0~2.0초' }
  };
  const ARC_LIST = ['hook', 'setup', 'highlight', 'ending'];
  const ARC_LABEL = { hook: '🪝 도입 훅', setup: '🧭 전개', highlight: '🔥 핵심 이벤트', ending: '🎬 마무리' };
  const ARC_NAME = { hook: '도입 훅', setup: '전개', highlight: '핵심 이벤트', ending: '마무리' };
  const EXCLUDE_LABEL = { silence: '무음', blur: '흐림·흔들림', static: '정지·저움직임', dead: '검정·단색 화면', ai: 'AI 제외 추천', manual: '직접 제외' };
  const SB_TAG = {
    audioPeak: { e: '🔊', l: '소리 피크', c: 'audio' },
    audio: { e: '🔊', l: '소리·음성', c: 'audio' },
    motion: { e: '🏃', l: '움직임', c: 'motion' },
    scene: { e: '🎬', l: '장면전환', c: 'scene' },
    ai: { e: '👁', l: 'AI 사건', c: 'ai' },
    still: { e: '🖼', l: '사진', c: 'still' },
    visual: { e: '✨', l: '시각 변화', c: 'visual' }
  };
  const EV_W = 96, EV_H = 170;
  const EV_MAX_SAMPLES = 36, EV_MAX_SEG_SEC = 4.0, SB_MAX_CUTS = 16, SB_MAX_CAND = 16, SB_MAX_STORY_CUTS = 12;
  const EDIT_MODE_LS = 'cutflow_edit_mode_v1', SB_AUTO_APPLY_LS = 'cutflow_sb_autoapply_v1', VIEW_MODE_LS = 'cutflow_view_mode_v1';

  // ---- 통계 helpers ----
  function evSorted(arr) { return arr.slice().sort((a, b) => a - b); }
  function evPercentile(arr, p) {
    if (!arr || !arr.length) return 0;
    const s = evSorted(arr); const k = (s.length - 1) * clamp(p, 0, 1);
    const f = Math.floor(k), c = Math.min(s.length - 1, f + 1);
    return lerp(s[f], s[c], k - f);
  }
  function evTopPct(arr, v) { // 값 v의 상위 백분위(작을수록 상위)
    if (!arr || !arr.length) return 100;
    let below = 0; for (const x of arr) if (x < v) below++;
    return Math.max(1, Math.round(100 - (below / arr.length) * 100));
  }

  // ---- 프레임 1장의 실제 픽셀 지표: 밝기·분산·움직임(프레임 차)·장면전환(히스토그램+RGB 차)·선명도(라플라시안 분산) ----
  function evFrameMetrics(data, n, prev) {
    let sum = 0, sum2 = 0;
    const hist = new Float32Array(64);
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = i * 4, r = data[j], g = data[j + 1], b = data[j + 2];
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lum[i] = l; sum += l; sum2 += l * l;
      hist[((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)]++;
    }
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    for (let k = 0; k < 64; k++) hist[k] /= n;
    let motionRaw = 0, rgbDiff = 0, histDist = 0;
    if (prev) {
      for (let i = 0; i < n; i++) motionRaw += Math.abs(lum[i] - prev.lum[i]);
      motionRaw /= n;
      const pd = prev.data;
      for (let i = 0; i < n; i++) { const j = i * 4; rgbDiff += Math.abs(data[j] - pd[j]) + Math.abs(data[j + 1] - pd[j + 1]) + Math.abs(data[j + 2] - pd[j + 2]); }
      rgbDiff /= (n * 3 * 255);
      for (let k = 0; k < 64; k++) histDist += Math.abs(hist[k] - prev.hist[k]);
      histDist *= 0.5;
    }
    // 그레이스케일 라플라시안 분산(선명도) — 내부 픽셀
    let lc = 0, cnt = 0;
    for (let y = 1; y < EV_H - 1; y++) {
      for (let x = 1; x < EV_W - 1; x++) {
        const i = y * EV_W + x;
        const v = 4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - EV_W] - lum[i + EV_W];
        lc += v; cnt++;
      }
    }
    lc /= Math.max(1, cnt);
    let lvar = 0;
    for (let y = 1; y < EV_H - 1; y++) {
      for (let x = 1; x < EV_W - 1; x++) {
        const i = y * EV_W + x;
        const v = 4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - EV_W] - lum[i + EV_W] - lc;
        lvar += v * v;
      }
    }
    lvar /= Math.max(1, cnt);
    return {
      lum: mean, std, sharpRaw: lvar, motionRaw, sceneRaw: prev ? (0.65 * histDist + 0.35 * rgbDiff) : 0,
      hist, lumArr: lum, data: new Uint8ClampedArray(data)
    };
  }

  function evAudioAt(env, a, b) {
    if (!env || !env.vals || !env.vals.length) return { avg: 0, max: 0 };
    const s = Math.max(0, Math.floor(a / env.step));
    const e = Math.min(env.vals.length - 1, Math.floor((b - 1e-6) / env.step));
    let sum = 0, mx = 0, cnt = 0;
    for (let i = s; i <= e; i++) { const v = env.vals[i] || 0; sum += v; if (v > mx) mx = v; cnt++; }
    if (!cnt || s > e) { const v = env.vals[Math.min(env.vals.length - 1, Math.max(0, Math.floor(a / env.step)))] || 0; return { avg: v, max: v }; }
    return { avg: sum / cnt, max: mx };
  }

  // ---- 영상 1개 멀티 이벤트·씬 분석 (0.5~0.8초 간격, 총 샘플 상한 36) ----
  async function analyzeMediaEvents(media) {
    const dur = Math.max(0.2, media.duration || 1);
    const cv = document.createElement('canvas'); cv.width = EV_W; cv.height = EV_H;
    const c2 = cv.getContext('2d', { willReadFrequently: true });
    let step = clamp(dur / 28, 0.5, 0.8);
    if (dur / step > EV_MAX_SAMPLES) step = dur / EV_MAX_SAMPLES;
    const nWin = Math.max(1, Math.min(EV_MAX_SAMPLES, Math.round(dur / step)));
    step = dur / nWin;
    const env = media.kind === 'video' ? await computeAudioEnv(media) : null;
    const hasAudio = !!(env && env.vals && env.vals.length);
    const grabFrame = async (t) => {
      c2.fillStyle = '#000'; c2.fillRect(0, 0, EV_W, EV_H);
      if (media.kind === 'sample') media.drawFull(c2, EV_W, EV_H, t);
      else if (media.kind === 'video' && media.el && media.el.videoWidth) {
        await seekVideo(media.el, t);
        const el = media.el; const base = Math.max(EV_W / el.videoWidth, EV_H / el.videoHeight);
        c2.drawImage(el, (EV_W - el.videoWidth * base) / 2, (EV_H - el.videoHeight * base) / 2, el.videoWidth * base, el.videoHeight * base);
      }
      return c2.getImageData(0, 0, EV_W, EV_H).data;
    };
    const raws = [];
    // 기준 프레임(t=0)을 먼저 찍어 두어 첫 구간도 실제 프레임 차이로 측정한다
    const baseM = evFrameMetrics(await grabFrame(0), EV_W * EV_H, null);
    let prev = { lum: baseM.lumArr, data: baseM.data, hist: baseM.hist };
    for (let i = 0; i < nWin; i++) {
      const t = clamp(i * step + step / 2, 0, Math.max(0, dur - 0.03));
      const data = await grabFrame(t);
      const m = evFrameMetrics(data, EV_W * EV_H, prev);
      prev = { lum: m.lumArr, data: m.data, hist: m.hist };
      raws.push({ t: round(t, 2), lum: m.lum, std: m.std, sharpRaw: m.sharpRaw, motionRaw: m.motionRaw, sceneRaw: m.sceneRaw });
      await wait(0);
    }
    if (media.kind === 'video' && media.el) { try { media.el.currentTime = 0; } catch (e) { } }

    const windows = [];
    for (let i = 0; i < nWin; i++) {
      const start = round(i * step, 2), end = round(Math.min(dur, (i + 1) * step), 2);
      const r = raws[i];
      const au = hasAudio ? evAudioAt(env, start, end) : { avg: 0, max: 0 };
      windows.push({ i: i, start: start, end: end, dur: round(end - start, 2), t: r.t, lum: r.lum, std: r.std, sharpRaw: r.sharpRaw, motionRaw: r.motionRaw, sceneRaw: r.sceneRaw, audioAvg: au.avg, audioMax: au.max });
    }
    // 클립 내 상대 기준으로 정규화 (긴 영상·다양한 밝기에도 대응)
    const motVals = windows.map((w) => w.motionRaw);
    const motRef = Math.max(evPercentile(motVals, 0.9), 0.0006);
    const motPeakRef = Math.max(evPercentile(motVals, 0.8), 0.0012);
    const sceneMed = evPercentile(windows.map((w) => w.sceneRaw), 0.5);
    const sceneThr = Math.max(0.12, sceneMed * 2.4);
    const sharpRef = Math.max(evPercentile(windows.map((w) => w.sharpRaw), 0.85), 1e-5);
    const audVals = windows.map((w) => w.audioMax);
    const audRef = hasAudio ? Math.max(evPercentile(audVals, 0.95), 0.12) : 0;
    const audPeakRef = hasAudio ? Math.max(evPercentile(audVals, 0.8), 0.15) : 0;

    windows.forEach((w, i) => {
      w.motionNorm = clamp(w.motionRaw / motRef, 0, 1.25);
      w.sharpNorm = clamp(w.sharpRaw / sharpRef, 0, 1.25);
      w.sharpScore = clamp(Math.round(w.sharpNorm * 100), 0, 100);
      w.audioNorm = hasAudio ? clamp(w.audioMax / (audRef || 1), 0, 1) : 0;
      w.dead = w.lum < 0.045 || w.std < 0.012;
      w.sceneHere = i > 0 && w.sceneRaw >= sceneThr && w.sceneRaw >= 0.08;
    });
    windows.forEach((w) => {
      w.blur = !w.dead && w.sharpNorm < 0.34;
      // 무음 제외 후보: 소리가 사실상 없고 시각적 움직임도 잔잔한 빈 구간 (소리는 없어도 움직임이 뚜렷한 B-roll은 유지)
      w.silence = hasAudio && !w.dead && w.audioAvg < 0.05 && w.audioMax < 0.09 && w.motionNorm < 0.45;
      const lowMotion = w.motionNorm < 0.14 && w.motionRaw < motRef * 0.35;
      w.static = !w.dead && !w.sceneHere && !w.blur && lowMotion && (!hasAudio || w.audioAvg < 0.09);
      w.exclude = w.dead ? 'dead' : w.silence ? 'silence' : w.blur ? 'blur' : w.static ? 'static' : '';
      w.audioPeak = hasAudio && !w.exclude && w.audioMax >= audPeakRef && w.audioMax >= audRef * 0.55;
      w.motionPeak = !w.exclude && w.motionRaw >= motPeakRef && w.motionRaw > 0.0015;
      const sx = w.sceneHere ? 1 : 0;
      let sc;
      if (hasAudio) sc = 0.36 * w.audioNorm + 0.30 * Math.min(1, w.motionNorm) + 0.20 * Math.min(1, w.sharpNorm) + 0.14 * sx;
      else sc = 0.52 * Math.min(1, w.motionNorm) + 0.30 * Math.min(1, w.sharpNorm) + 0.18 * sx;
      w.score = w.exclude ? round(sc * 18, 1) : round(clamp(sc, 0, 1) * 100, 1);
    });

    // ---- 세그먼트 분할: 제외 클래스 변화·장면 전환 경계에서 자름, 긴 유지 구간은 점수 계곡에서 분할 ----
    const rawSegs = []; let cur = null;
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i]; const cls = w.exclude || '';
      if (cur && cur.cls === cls && !w.sceneHere) { cur.idxs.push(i); cur.end = w.end; }
      else { if (cur) rawSegs.push(cur); cur = { cls: cls, idxs: [i], start: w.start, end: w.end, sceneAtStart: !!w.sceneHere }; }
    }
    if (cur) rawSegs.push(cur);
    function evSplitLong(seg) {
      const d = seg.end - seg.start;
      if (seg.cls !== '' || d <= EV_MAX_SEG_SEC + 0.5 || seg.idxs.length < 4) return [seg];
      const k = seg.idxs.length;
      const lo = Math.max(1, Math.floor(k * 0.3)), hi = Math.min(k - 2, Math.ceil(k * 0.7));
      let bi = -1, bv = Infinity;
      for (let j = lo; j <= hi; j++) { const w = windows[seg.idxs[j]]; if (w.score < bv) { bv = w.score; bi = j; } }
      if (bi < 0) return [seg];
      const aIdx = seg.idxs.slice(0, bi), bIdx = seg.idxs.slice(bi);
      const a = { cls: seg.cls, idxs: aIdx, start: windows[aIdx[0]].start, end: windows[aIdx[aIdx.length - 1]].end, sceneAtStart: seg.sceneAtStart };
      const b = { cls: seg.cls, idxs: bIdx, start: windows[bIdx[0]].start, end: windows[bIdx[bIdx.length - 1]].end, sceneAtStart: !!windows[bIdx[0]].sceneHere };
      return evSplitLong(a).concat(evSplitLong(b));
    }
    let rawSegs2 = [];
    rawSegs.forEach((s) => { rawSegs2 = rawSegs2.concat(evSplitLong(s)); });

    const segments = rawSegs2.map((s, si) => {
      const ws = s.idxs.map((i) => windows[i]);
      const mean = (f) => ws.reduce((a, w) => a + (f(w) || 0), 0) / ws.length;
      const mx = (f) => ws.reduce((a, w) => Math.max(a, f(w) || 0), 0);
      let peakW = ws[0]; for (const w of ws) if (w.score > peakW.score) peakW = w;
      const endT = round(Math.min(dur, s.end), 2);
      const seg = {
        id: 'seg' + si, start: round(s.start, 2), end: endT, dur: round(endT - s.start, 2), idxs: s.idxs,
        exclude: s.cls, keep: !s.cls, sceneAtStart: !!s.sceneAtStart,
        audioAvg: round(mean((w) => w.audioAvg), 3), audioMax: round(mx((w) => w.audioMax), 3),
        motionAvg: round(mean((w) => Math.min(1, w.motionNorm)), 3), motionMax: round(mx((w) => w.motionNorm), 3),
        motionRawAvg: mean((w) => w.motionRaw),
        sharp: Math.round(mean((w) => w.sharpScore)),
        scoreRaw: mean((w) => w.score), scoreMax: mx((w) => w.score),
        audioPeak: ws.some((w) => w.audioPeak), motionPeak: ws.some((w) => w.motionPeak),
        blur: ws.some((w) => w.blur), silence: ws.some((w) => w.silence), dead: ws.some((w) => w.dead), static: ws.some((w) => w.static),
        photo: false
      };
      seg.peakT = round(clamp(peakW.t, seg.start, seg.end), 2);
      seg.score = round(clamp(seg.scoreRaw * 0.55 + seg.scoreMax * 0.45, 0, 100), 1);
      return seg;
    });

    const keepSegs = segments.filter((s) => s.keep);
    const keepWinMot = windows.filter((w) => !w.exclude).map((w) => w.motionRaw);
    const keepSegAud = keepSegs.map((s) => s.audioMax);
    segments.forEach((seg) => {
      seg.tags = [];
      if (seg.keep) {
        if (seg.audioPeak) seg.tags.push('audioPeak');
        else if (hasAudio && seg.audioAvg >= 0.08) seg.tags.push('audio');
        if (seg.motionPeak) seg.tags.push('motion');
        if (seg.sceneAtStart) seg.tags.push('scene');
        if (!seg.tags.length) seg.tags.push('visual');
        const parts = [];
        if (seg.audioPeak) parts.push('소리 피크 상위 ' + evTopPct(keepSegAud, seg.audioMax) + '%');
        else if (hasAudio && seg.audioAvg >= 0.08) parts.push('소리·음성 감지 (RMS ' + seg.audioAvg.toFixed(2) + ')');
        if (seg.motionPeak) parts.push('움직임 상위 ' + evTopPct(keepWinMot, seg.motionRawAvg) + '%');
        if (seg.sceneAtStart) parts.push('장면 전환 지점에서 시작');
        parts.push('선명도 ' + seg.sharp);
        seg.signalReason = parts.join(' · ');
      } else {
        seg.signalReason = (EXCLUDE_LABEL[seg.exclude] || '제외 후보') + ' 구간';
      }
    });

    // ---- 감지 이벤트 목록(칩) ----
    const events = [];
    windows.forEach((w) => { if (w.sceneHere) events.push({ type: 'scene', start: round(w.start, 2), end: round(w.start, 2), label: '장면 전환', strength: round(w.sceneRaw, 2) }); });
    if (hasAudio) {
      let a = null;
      windows.forEach((w) => {
        const on = !w.exclude && (w.audioPeak || w.audioAvg >= 0.08);
        if (on) { if (!a) a = { type: 'audioPeak', start: round(w.start, 2), end: round(w.end, 2), peak: false }; a.end = round(w.end, 2); if (w.audioPeak) a.peak = true; }
        else if (a) { events.push(a); a = null; }
      });
      if (a) events.push(a);
    }
    {
      let mm = null;
      windows.forEach((w) => {
        if (w.motionPeak) { if (!mm) mm = { type: 'motion', start: round(w.start, 2), end: round(w.end, 2) }; mm.end = round(w.end, 2); }
        else if (mm) { events.push(mm); mm = null; }
      });
      if (mm) events.push(mm);
    }
    events.sort((a, b) => a.start - b.start);
    const excludeEvents = segments.filter((s) => !s.keep).map((s) => ({ type: 'exclude', start: s.start, end: s.end, reason: s.exclude, label: EXCLUDE_LABEL[s.exclude] || '제외 후보' }));

    const out = {
      duration: dur, step: round(step, 3), n: nWin, hasAudio: hasAudio,
      audioNote: hasAudio ? ('오디오 디코드 완료 (' + env.vals.length + '샘플 · RMS)') : (media.kind === 'sample' ? '샘플 클립 — 오디오 트랙 없음(시각 신호만)' : '오디오 트랙 없음 또는 분석 생략(80MB/90초 초과)'),
      windows: windows, segments: segments, events: events, excludeEvents: excludeEvents,
      stats: {
        segCount: segments.length, keepCount: keepSegs.length, excludeCount: segments.length - keepSegs.length,
        eventCount: events.length, sceneCount: events.filter((e) => e.type === 'scene').length,
        audioPeakCount: keepSegs.filter((s) => s.audioPeak).length, motionPeakCount: keepSegs.filter((s) => s.motionPeak).length,
        sharpRef: round(sharpRef, 5), motRef: round(motRef, 5), audRef: round(audRef, 3), sceneThr: round(sceneThr, 3)
      }
    };
    media.eventAnalysis = out; media._tone = null;
    return out;
  }

  // ---- 사진 1장: 선명도·밝기 실제 계산 ----
  function analyzeImageEvents(media) {
    if (media.eventAnalysis) return media.eventAnalysis;
    try {
      const cv = document.createElement('canvas'); cv.width = EV_W; cv.height = EV_H;
      const c2 = cv.getContext('2d', { willReadFrequently: true });
      c2.fillStyle = '#000'; c2.fillRect(0, 0, EV_W, EV_H);
      if (media.kind === 'sample') media.drawFull(c2, EV_W, EV_H, 0);
      else if (media.el) {
        const sw = media.el.naturalWidth || media.w || EV_W, sh = media.el.naturalHeight || media.h || EV_H;
        const base = Math.max(EV_W / sw, EV_H / sh);
        c2.drawImage(media.el, (EV_W - sw * base) / 2, (EV_H - sh * base) / 2, sw * base, sh * base);
      }
      const data = c2.getImageData(0, 0, EV_W, EV_H).data;
      const m = evFrameMetrics(data, EV_W * EV_H, null);
      // 선명도: 라플라시안 표준편차를 영상 프레임과 같은 스케일로 환산 (0~100)
      const sharpScore = clamp(Math.round(Math.sqrt(m.sharpRaw) * 620), 10, 100);
      const dead = m.lum < 0.045 || m.std < 0.012;
      const seg = {
        id: 'photo', start: 0, end: 0, dur: 0, idxs: [], exclude: dead ? 'dead' : '', keep: !dead, sceneAtStart: false, photo: true,
        tags: dead ? [] : ['still'], score: dead ? 0 : round(clamp(46 + sharpScore * 0.44, 40, 90), 1), sharp: sharpScore,
        signalReason: dead ? '단색/검정 화면 감지' : ('정지 사진 · 선명도 ' + sharpScore), peakT: 0,
        audioAvg: 0, audioMax: 0, motionAvg: 0, motionMax: 0, motionRawAvg: 0, audioPeak: false, motionPeak: false, blur: false, silence: false, dead: dead, static: false
      };
      media.eventAnalysis = {
        duration: 0, photo: true, hasAudio: false, audioNote: '사진(정지 이미지)', windows: [], segments: [seg], events: [],
        excludeEvents: dead ? [{ type: 'exclude', start: 0, end: 0, reason: 'dead', label: '검정·단색 화면' }] : [],
        stats: { segCount: 1, keepCount: dead ? 0 : 1, excludeCount: dead ? 1 : 0, eventCount: 0, sceneCount: 0, audioPeakCount: 0, motionPeakCount: 0 }
      };
      media.imageSignals = { lum: round(m.lum, 3), std: round(m.std, 3), sharp: sharpScore, dead: dead };
      media._tone = null;
      return media.eventAnalysis;
    } catch (e) {
      media.eventAnalysis = { duration: 0, photo: true, hasAudio: false, windows: [], segments: [], events: [], excludeEvents: [], stats: { keepCount: 0, excludeCount: 0, eventCount: 0 } };
      return media.eventAnalysis;
    }
  }

  // ============================================================
  //  스토리보드 데이터 모델
  // ============================================================
  function sbArcRank(arc) { const i = ARC_LIST.indexOf(arc); return i < 0 ? 1 : i; }
  function sbSortByArc(items) {
    return items.map((it, i) => ({ it: it, i: i })).sort((a, b) => (sbArcRank(a.it.arc) - sbArcRank(b.it.arc)) || (a.i - b.i)).map((d) => d.it);
  }
  function sbChrono(a, b) {
    return (state.media.indexOf(a.media) - state.media.indexOf(b.media)) || ((a.seg.start || 0) - (b.seg.start || 0));
  }
  function sbMakeItem(media, seg, arc, dur, extra) {
    const maxDur = seg.dur ? Math.max(0.4, seg.dur) : Math.max(0.4, dur);
    dur = round(clamp(dur, 0.4, maxDur), 2);
    let inT = 0;
    if (seg.dur) {
      const center = seg.peakT != null ? seg.peakT : (seg.start + seg.dur / 2);
      inT = round(clamp(center - dur / 2, seg.start, Math.max(seg.start, seg.end - dur)), 2);
    }
    const it = {
      id: 'sb_' + uid(), mediaId: media.id, mediaName: media.name, inTime: inT, duration: dur,
      segStart: seg.start, segEnd: seg.end, arc: arc, tags: (seg.tags || []).slice(),
      reason: seg.signalReason || '', source: 'local', eventLabel: '', observed: '', caption: '',
      qualityScore: null, recommendedSec: null, keep: true, score: seg.score || 0, sharp: seg.sharp || 0
    };
    if (extra) Object.assign(it, extra);
    return it;
  }
  function collectEventSeeds() {
    const seeds = [];
    state.media.forEach((m) => {
      const ea = m.eventAnalysis; if (!ea) return;
      if (ea.photo) { const s = ea.segments[0]; if (s) seeds.push({ media: m, seg: s, photo: true }); }
      else (ea.segments || []).forEach((s) => seeds.push({ media: m, seg: s, photo: false }));
    });
    return seeds;
  }
  function photoDur(arc) { return { hook: 1.6, setup: 2.4, highlight: 2.6, ending: 3.0 }[arc] || 2.4; }

  // ---- 로컬 모드(0원): 실제 신호로 스토리보드 설계 — 편집 모드 4종 ----
  function buildLocalStoryboard(mode) {
    mode = EDIT_MODES[mode] ? mode : 'story';
    const style = STYLES[state.style];
    const all = collectEventSeeds();
    const keep = all.filter((s) => s.seg.keep);
    const excludedAuto = all.filter((s) => !s.seg.keep).map((s) => ({
      id: 'ex_' + uid(), mediaId: s.media.id, mediaName: s.media.name, start: s.seg.start, end: s.seg.end,
      dur: s.seg.dur || 0, reason: s.seg.exclude || 'static', label: EXCLUDE_LABEL[s.seg.exclude] || '제외 후보',
      score: s.seg.score || 0, signalReason: s.seg.signalReason || '', tags: (s.seg.tags || []).slice(), sharp: s.seg.sharp || 0, mediaIsVideo: !!s.media.isVideo
    }));
    let items = [];

    if (mode === 'story') {
      // 도입 훅: 점수 + 움직임/장면전환 보너스가 가장 큰 장면
      const hookScore = (x) => x.seg.score + (x.photo ? 0 : 8 * Math.min(1, x.seg.motionMax || 0)) + (x.seg.sceneAtStart ? 6 : 0);
      let hook = null, hv = -Infinity;
      keep.forEach((x) => { const v = hookScore(x); if (v > hv) { hv = v; hook = x; } });
      // 마무리: 움직임이 잔잔한 장면(사진 가산) + 뒤쪽 소스 가산
      const ord = new Map(); keep.forEach((x, i) => ord.set(x, i));
      const endScore = (x) => (x.photo ? 20 : 26 * (1 - Math.min(1, x.seg.motionAvg || 0))) + (x.seg.audioPeak ? -6 : 0) + (ord.get(x) || 0) * 1.5;
      let ending = null, ev = -Infinity;
      if (keep.length > 1) keep.forEach((x) => { if (x === hook) return; const v = endScore(x); if (v > ev) { ev = v; ending = x; } });
      const rest = keep.filter((x) => x !== hook && x !== ending).sort((a, b) => b.seg.score - a.seg.score);
      const hiN = rest.length ? Math.min(3, Math.max(1, Math.ceil(rest.length / 2))) : 0;
      const hi = rest.slice(0, hiN);
      let setup = rest.slice(hiN);
      while (1 + hi.length + setup.length + (ending ? 1 : 0) > SB_MAX_STORY_CUTS && setup.length) {
        setup.sort((a, b) => a.seg.score - b.seg.score); setup.shift();
      }
      setup.sort(sbChrono);
      hi.sort((a, b) => a.seg.score - b.seg.score); // 가장 강한 컷이 클라이맥스 정점(끝)에
      const mk = (x, arc, want, sfx) => { const it = sbMakeItem(x.media, x.seg, arc, x.photo ? photoDur(arc) : Math.min(x.seg.dur, want), null); it.reason = (x.seg.signalReason || '') + ' · ' + sfx; return it; };
      if (hook) items.push(mk(hook, 'hook', 1.6, '도입 훅 — 가장 강한 첫인상'));
      setup.forEach((x) => items.push(mk(x, 'setup', 2.8, '전개 — 흐름 연결 (적정 2.8초 배분)')));
      hi.forEach((x, k) => items.push(mk(x, 'highlight', 3.4, '핵심 이벤트 — 점수 상위' + (k === hi.length - 1 && hi.length > 1 ? ' · 클라이맥스' : ''))));
      if (ending) items.push(mk(ending, 'ending', 3.6, '마무리 — 여운 남기기 (긴 호흡 배분)'));
    } else if (mode === 'highlight') {
      const pool = keep.slice().sort((a, b) => b.seg.score - a.seg.score);
      const maxPick = Math.max(1, Math.min(8, Math.ceil(pool.length * 0.65)));
      const picked = []; const per = {};
      for (const x of pool) {
        if (picked.length >= maxPick) break;
        const c = per[x.media.id] || 0;
        if (c >= (x.photo ? 1 : 2)) continue;
        per[x.media.id] = c + 1; picked.push(x);
      }
      if (picked.length) {
        const hook = picked[0];
        const ending = picked.length >= 4 ? picked[picked.length - 1] : null;
        const rest = picked.slice(1, ending ? picked.length - 1 : picked.length);
        const hiN = Math.min(4, Math.max(1, Math.ceil(rest.length * 0.6)));
        const hi = rest.slice(0, hiN);
        const setup = rest.slice(hiN).sort(sbChrono);
        const mk = (x, arc, want, sfx) => { const it = sbMakeItem(x.media, x.seg, arc, x.photo ? photoDur(arc) : Math.min(x.seg.dur, want), null); it.reason = (x.seg.signalReason || '') + ' · ' + sfx; return it; };
        items.push(mk(hook, 'hook', 1.8, '최고 점수 이벤트 (1위)'));
        setup.forEach((x) => items.push(mk(x, 'setup', 2.4, '점수 상위 이벤트 · 짧게 압축')));
        hi.forEach((x) => items.push(mk(x, 'highlight', 2.8, '핵심 이벤트 — 점수 상위')));
        if (ending) items.push(mk(ending, 'ending', 2.6, '마무리 — 연결용'));
      }
    } else if (mode === 'silence') {
      const list = keep.slice().sort(sbChrono).slice(0, 24);
      const n = list.length;
      const midIdx = [];
      for (let i = 1; i < n - 1; i++) midIdx.push(i);
      const hiN = n >= 4 ? 2 : (midIdx.length ? 1 : 0);
      const hiSet = new Set(midIdx.slice().sort((a, b) => list[b].seg.score - list[a].seg.score).slice(0, hiN));
      list.forEach((x, i) => {
        let arc = 'setup';
        if (i === 0) arc = 'hook'; else if (n > 1 && i === n - 1) arc = 'ending'; else if (hiSet.has(i)) arc = 'highlight';
        let it;
        if (x.photo) it = sbMakeItem(x.media, x.seg, arc, photoDur(arc), null);
        else {
          it = sbMakeItem(x.media, x.seg, arc, Math.min(x.seg.dur, 5.0), null);
          it.inTime = round(x.seg.start, 2);
          it.duration = round(clamp(x.seg.dur, 0.5, Math.min(5.0, Math.max(0.5, x.media.duration - it.inTime))), 2);
        }
        it.reason = (x.seg.signalReason || '') + ' · 무음·지루한 구간 제외 후 남은 구간 (점프컷)';
        items.push(it);
      });
    } else if (mode === 'rhythm') {
      const moodBpmMap = { pop: 128, lofi: 84, calm: 76 };
      const bpm = moodBpmMap[state.mood] || style.bpm;
      const moodLabel = ({ pop: '경쾌한 팝', lofi: '로파이', calm: '잔잔한 피아노' }[state.mood]) || ('스타일 ' + style.name);
      const beat = 60 / bpm;
      const patt = [2, 3, 2, 4, 2, 3, 4, 2, 3, 2, 4, 2];
      const durs = patt.map((b) => round(clamp(b * beat, 1.0, 2.0), 2));
      const groups = [];
      state.media.forEach((m) => {
        const ea = m.eventAnalysis; if (!ea) return;
        const segs = (ea.segments || []).filter((s) => s.keep).sort((a, b) => b.score - a.score);
        if (segs.length) groups.push({ media: m, segs: segs, photo: !!ea.photo, ptr: 0 });
      });
      groups.sort((a, b) => b.segs[0].score - a.segs[0].score);
      const slices = [];
      let guard = 0;
      while (slices.length < SB_MAX_CUTS && groups.length && guard++ < 200) {
        let added = false;
        for (const g of groups) {
          if (slices.length >= SB_MAX_CUTS) break;
          if (g.ptr >= g.segs.length) continue;
          const seg = g.segs[g.ptr++]; added = true;
          const want = durs[slices.length % durs.length];
          const sliceDur = g.photo ? want : round(clamp(Math.min(want, seg.dur), 0.5, 2.0), 2);
          const it = sbMakeItem(g.media, seg, 'setup', sliceDur, null);
          if (g.photo) { it.duration = want; it.inTime = 0; }
          it.reason = (seg.signalReason || '') + ' · BGM ' + moodLabel + ' 리듬 ' + bpm + 'BPM 기준 ' + sliceDur.toFixed(2) + '초 임팩트 컷';
          it._sc = seg.score;
          slices.push(it);
        }
        if (!added) break;
      }
      const n = slices.length;
      if (n) {
        slices[0].arc = 'hook';
        slices[0].reason = (slices[0].reason || '').replace(/ · BGM .*$/, '') + ' · BGM ' + moodLabel + ' ' + bpm + 'BPM 비트 컷 · 도입 훅';
        for (let i = 1; i < n - 1; i++) slices[i].arc = 'setup';
        if (n > 1) slices[n - 1].arc = 'ending';
        const mid = []; for (let i = 1; i < n - 1; i++) mid.push(i);
        mid.sort((a, b) => slices[b]._sc - slices[a]._sc).slice(0, Math.min(2, mid.length)).forEach((i) => {
          slices[i].arc = 'highlight';
          slices[i].reason = (slices[i].reason || '').replace(/ · BGM .*$/, '') + ' · BGM ' + moodLabel + ' ' + bpm + 'BPM 비트 컷 · 핵심 이벤트';
        });
        slices.forEach((s) => { delete s._sc; });
        items = sbSortByArc(slices);
      }
    }
    items = sbSortByArc(items);
    return {
      id: 'sb_' + uid(), mode: mode, engine: 'local', engineNote: '로컬 신호 분석 (0원)',
      items: items, excluded: excludedAuto, createdAt: Date.now(),
      stats: { totalDur: round(items.reduce((a, it) => a + it.duration, 0), 1), keep: items.length, excluded: excludedAuto.length }
    };
  }

  // ============================================================
  //  Gemini Vision 스토리보드 (키 있을 때): 이벤트 후보 키프레임 → 맥락 스토리보드
  // ============================================================
  function buildStorySystemPrompt(storyBeats) {
    const lines = [
      '너는 한국어 쇼츠(9:16 숏폼) 영상의 편집 스토리보드 감독이다. 사용자가 제공한 "실제 영상 프레임 이미지"와 로컬 신호 요약(소리 피크·움직임·장면 전환·선명도)을 보고, 각 이벤트 후보 구간을 최종 스토리보드에 넣을지(keep)와 어떤 역할·길이로 배치할지 결정한다.',
      '',
      '[반드시 지킬 원칙]',
      '1. 반드시 실제 이미지에 보이는 사물·장소·인물의 행동·색감만 근거로 말한다. 화면에 없는 가격·주소·날짜·사건·수치·브랜드명은 절대 지어내지 않는다.',
      '2. keep=true는 실제로 쓸 가치가 있는 구간만. 같은 장면의 중복 컷, 맥락 없이 어색하게 잘린 구간, 가림·의미 없는 구간은 keep=false로 추천한다. 쓸 만한 컷이 부족하면 적극적으로 keep=true를 준다.',
      '3. storyRole: hook(첫 컷 도입 훅 — 시선을 끄는 가장 강한 장면) / setup(전개 — 상황을 이어 주는 컷) / highlight(핵심 이벤트·클라이맥스) / ending(마무리 — 여운·정리 컷). 보통 hook 1컷, ending 1컷, 나머지는 setup/highlight.',
      '4. editorialReason: 왜 이 구간을 이 역할로 배치했는지(또는 왜 keep=false인지) 실제 화면 내용을 근거로 한 문장.',
      '5. eventLabel: 화면에서 실제로 일어나는 사건을 12자 이내 짧은 명사구로. (예: "창가에 놓인 라떼", "노을 지는 하늘", "웃으며 걷는 사람")',
      '6. qualityScore는 1~5 정수. 5=선명하고 구도·내용이 좋은 대표 컷, 4=좋음, 3=보통, 2=아쉬움(흐림·어두움·의미 불명·실수 컷), 1=매우 나쁨.',
      '7. recommendedSec은 그 구간을 쇼츠에서 보여 줄 추천 길이(초). 0.8~6.0 사이 0.1 단위, availableSec(원본 구간 길이)를 넘지 않게 제시한다.',
      '8. observed: 화면에서 실제로 본 내용 한 줄(사물·배치·행동·색감·빛). caption: 그 구간에 어울리는 자막 문장(*강조* 1개 포함, 줄바꿈 없이, 공백 제외 초당 4~5자 내외).',
      '9. 로컬 신호(소리 피크·움직임·선명도)는 참고 자료일 뿐이다. 이미지에서 보이는 내용과 어긋나면 이미지에 보이는 것을 우선한다.'
    ];
    if (storyBeats && storyBeats.length) {
      lines.push('10. 사용자는 먼저 [스토리라인 비트]로 원하는 전개 흐름(1단계→2단계→…)을 정해 두었다. 각 후보를 어느 단계(beatIndex, 0부터 시작하는 정수)에 배치할지 실제 화면 내용과 단계 이름·역할을 비교해 정한다. 같은 beatIndex의 컷은 단계 순서대로 이어 붙는다. 어느 단계에도 어울리지 않는 컷은 keep=false로 두거나 가장 가까운 단계에 넣는다. 모든 단계를 억지로 채우지 말고, 맞는 컷이 없는 단계는 비워 두어도 된다(그 단계는 \'컷 부족\'으로 표시된다).',
        '11. transition: 그 컷으로 넘어올 때 어울리는 전환을 auto / dissolve(크로스 디졸브) / dip(블랙 페이드) / softzoom(짧은 소프트 줌 디졸브) / slide / cut(하드컷) 중에서 고른다. 같은 장소·같은 분위기가 이어지면 dissolve, 단계·분위기가 크게 바뀌면 dip, 하이라이트 단계 진입은 softzoom, 움직임이 많은 짧은 컷은 cut을 추천한다. 보통 auto를 써도 된다.');
    }
    lines.push('');
    lines.push('[출력 형식]');
    lines.push('반드시 JSON 배열만 출력한다. 설명 문장이나 코드 펜스(```) 없이 배열만.');
    lines.push((storyBeats && storyBeats.length)
      ? '[{"cutIndex":0,"storyRole":"hook","beatIndex":0,"transition":"auto","eventLabel":"짧은 사건명","editorialReason":"배치/제외 이유 한 문장","keep":true,"qualityScore":4,"recommendedSec":1.8,"observed":"화면에서 실제로 본 내용 한 줄","caption":"자막 문장 (*강조* 1개)"}]'
      : '[{"cutIndex":0,"storyRole":"hook","eventLabel":"짧은 사건명","editorialReason":"배치/제외 이유 한 문장","keep":true,"qualityScore":4,"recommendedSec":1.8,"observed":"화면에서 실제로 본 내용 한 줄","caption":"자막 문장 (*강조* 1개)"}]');
    lines.push('모든 cutIndex에 대해 빠짐없이, cutIndex 오름차순으로 반환한다.');
    return lines.join('\n');
  }

  function buildStoryPayload(cands, mode, batchInfo, storyBeats) {
    const parts = [];
    const summary = cands.map((c) => ({
      cutIndex: c.idx, mediaType: c.isVideo ? '영상' : '사진',
      segment: c.isVideo ? (c.start.toFixed(1) + '~' + c.end.toFixed(1) + '초') : '사진',
      availableSec: c.isVideo ? round(c.avail, 1) : null, signals: c.signal, tags: (c.tags || []).join(',')
    }));
    const M = EDIT_MODES[mode] || EDIT_MODES.story;
    let intro = '아래 이벤트 후보 구간과 각 후보의 실제 프레임 이미지를 보고, 최종 스토리보드용으로 각 후보의 역할·유지 여부·추천 길이·사건명·자막을 판단해 JSON 배열로만 답해라.\n';
    intro += '편집 모드: ' + M.name + ' — ' + M.desc + '\n';
    if (batchInfo && batchInfo.total > 1) intro += '이 요청은 배치 ' + batchInfo.index + '/' + batchInfo.total + '다(전체 ' + batchInfo.candTotal + '개 후보 중 ' + (cands[0].idx + 1) + '~' + (cands[cands.length - 1].idx + 1) + '번). cutIndex는 전체 후보 기준 번호 그대로 써라.\n';
    intro += '후보 목록: ' + JSON.stringify(summary) + '\n';
    const hasBeats = !!(storyBeats && storyBeats.length);
    if (hasBeats) {
      const beatSummary = storyBeats.map((b, i) => ({ beatIndex: i, name: b.name, roleHint: b.roleHint, weightLabel: b.weightLabel, sharePct: Math.round((b.share || 0) * 100) }));
      intro += '사용자 스토리라인 비트(반드시 이 순서의 흐름으로 편집): ' + JSON.stringify(beatSummary) + '\n';
      intro += '각 후보를 어느 beatIndex 단계에 넣을지 정하고, 그 단계에 맞는 자막(caption)과 전환(transition)을 골라라. beatIndex·transition 필드를 모든 항목에 반드시 포함한다.\n';
    }
    intro += '프레임 이미지는 후보 번호 순서대로 이어진다. 이미지 앞 라벨로 어느 후보의 프레임인지 확인해라.';
    parts.push({ text: intro });
    cands.forEach((c) => {
      parts.push({ text: '\n[후보 ' + (c.idx + 1) + ' · cutIndex=' + c.idx + ' · ' + (c.isVideo ? ('영상 ' + c.start.toFixed(1) + '~' + c.end.toFixed(1) + '초 (원본 ' + round(c.avail, 1) + '초 구간)') : '사진') + ' · ' + c.mediaName + ' · 로컬 신호: ' + c.signal + ']' });
      c.frames.forEach((f, k) => {
        parts.push({ text: '후보 ' + (c.idx + 1) + ' 프레임 ' + (k + 1) + '/' + c.frames.length + ' (' + f.offset + '초 지점)' });
        parts.push({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.data } });
      });
    });
    const props = {
      cutIndex: { type: 'INTEGER' },
      storyRole: { type: 'STRING', enum: ['hook', 'setup', 'highlight', 'ending'] },
      eventLabel: { type: 'STRING' },
      editorialReason: { type: 'STRING' },
      keep: { type: 'BOOLEAN' },
      qualityScore: { type: 'INTEGER' },
      recommendedSec: { type: 'NUMBER' },
      observed: { type: 'STRING' },
      caption: { type: 'STRING' }
    };
    const required = ['cutIndex', 'storyRole', 'eventLabel', 'editorialReason', 'keep', 'qualityScore', 'recommendedSec', 'observed', 'caption'];
    if (hasBeats) {
      props.beatIndex = { type: 'INTEGER' };
      props.transition = { type: 'STRING', enum: ['auto', 'dissolve', 'dip', 'softzoom', 'slide', 'cut'] };
      required.push('beatIndex', 'transition');
    }
    return {
      systemInstruction: { parts: [{ text: buildStorySystemPrompt(hasBeats ? storyBeats : null) }] },
      contents: [{ role: 'user', parts: parts }],
      generationConfig: {
        responseMimeType: 'application/json', temperature: 0.45, maxOutputTokens: 2048,
        responseSchema: {
          type: 'ARRAY',
          items: { type: 'OBJECT', properties: props, required: required }
        }
      }
    };
  }

  function parseStoryRows(data, count) {
    const cand = data && data.candidates && data.candidates[0];
    if (!cand) {
      const block = data && data.promptFeedback && data.promptFeedback.blockReason;
      throw { kind: 'empty', message: block ? ('안전 정책으로 응답이 차단되었어요 (blockReason: ' + block + ').') : 'Gemini 응답에 결과가 없어요.' };
    }
    const parts = (cand.content && cand.content.parts) || [];
    let text = parts.map((p) => p.text || '').join('').trim();
    if (!text) throw { kind: 'empty', message: 'Gemini 응답이 비어 있어요' + (cand.finishReason ? ' (finishReason: ' + cand.finishReason + ')' : '') + '.' };
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let arr = null;
    try { arr = JSON.parse(text); } catch (e) {
      const s = text.indexOf('['), t = text.lastIndexOf(']');
      if (s >= 0 && t > s) { try { arr = JSON.parse(text.slice(s, t + 1)); } catch (e2) { arr = null; } }
    }
    if (!Array.isArray(arr)) throw { kind: 'parse', message: 'Gemini 응답을 JSON 배열로 해석하지 못했어요.' };
    const rows = [];
    arr.forEach((o) => {
      if (!o || typeof o !== 'object') return;
      const rawIdx = o.cutIndex != null ? o.cutIndex : o.cut_index;
      const idx = Number(rawIdx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= count) return;
      const storyRaw = String(o.storyRole != null ? o.storyRole : (o.story_role != null ? o.story_role : '')).trim().toLowerCase();
      const storyRole = STORY_ROLES.indexOf(storyRaw) >= 0 ? storyRaw : '';
      const keepRaw = (o.keep != null) ? o.keep : o.keepCut;
      const keep = !(keepRaw === false || keepRaw === 'false' || keepRaw === 0 || keepRaw === '0');
      const qRaw = (o.qualityScore != null) ? o.qualityScore : o.quality_score;
      let qs = (qRaw === null || qRaw === undefined || qRaw === '') ? null : Number(qRaw);
      if (qs !== null) { if (!isFinite(qs)) qs = null; else qs = clamp(Math.round(qs), 1, 5); }
      const rRaw = (o.recommendedSec != null) ? o.recommendedSec : o.recommended_sec;
      let rec = (rRaw === null || rRaw === undefined || rRaw === '') ? null : Number(rRaw);
      if (rec !== null) { if (!isFinite(rec) || rec <= 0) rec = null; else rec = round(clamp(rec, 0.4, 8), 1); }
      let cap = String(o.caption == null ? '' : o.caption).replace(/\s+/g, ' ').trim();
      if (cap) { cap = cap.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim(); cap = asNormalizeStars(cap); }
      // v0.6 — 스토리 비트 배치(beatIndex)와 추천 전환(transition)
      const bRaw = o.beatIndex != null ? o.beatIndex : o.beat_index;
      let bIdx = (bRaw === null || bRaw === undefined || bRaw === '') ? null : Number(bRaw);
      if (bIdx !== null) { if (!isFinite(bIdx)) bIdx = null; else bIdx = Math.round(bIdx); if (bIdx < 0) bIdx = null; }
      const tRaw = String(o.transition == null ? '' : o.transition).trim().toLowerCase();
      const tNorm = rawTransType(tRaw);
      rows.push({
        cutIndex: idx, storyRole: storyRole || 'setup', keep: keep, qualityScore: qs, recommendedSec: rec,
        beatIndex: bIdx, transition: (tNorm && tNorm !== 'auto') ? tNorm : (tRaw === 'auto' ? 'auto' : null),
        eventLabel: String(o.eventLabel != null ? o.eventLabel : (o.event_label != null ? o.event_label : '')).replace(/\s+/g, ' ').trim(),
        editorialReason: String(o.editorialReason != null ? o.editorialReason : (o.editorial_reason != null ? o.editorial_reason : (o.reason != null ? o.reason : ''))).replace(/\s+/g, ' ').trim(),
        observed: String(o.observed == null ? '' : o.observed).replace(/\s+/g, ' ').trim(),
        caption: cap
      });
    });
    return rows;
  }

  async function sbExtractFrames(media, start, end, peakT, isVideo) {
    const out = [];
    const grabAt = async (t, off) => {
      const cv = frameCanvas(); const c2 = cv.getContext('2d');
      c2.fillStyle = '#05060c'; c2.fillRect(0, 0, VISION_FRAME_W, VISION_FRAME_H);
      if (media.kind === 'sample') media.drawFull(c2, VISION_FRAME_W, VISION_FRAME_H, t);
      else if (isVideo && media.el) {
        await seekVideo(media.el, t);
        if (media.el.readyState >= 2) drawFrameCover(c2, media.el, media.el.videoWidth || VISION_FRAME_W, media.el.videoHeight || VISION_FRAME_H);
      } else if (media.el) drawFrameCover(c2, media.el, media.el.naturalWidth || media.w, media.el.naturalHeight || media.h);
      const b = canvasJpegB64(cv);
      if (b) out.push({ offset: round(off, 2), mimeType: 'image/jpeg', data: b });
    };
    if (!isVideo) { await grabAt(0, 0); return out; }
    const mid = clamp(peakT != null ? peakT : (start + end) / 2, start, end);
    await grabAt(clamp(mid, 0, Math.max(0, media.duration - 0.04)), round(mid - start, 2));
    if (end - start >= 2.4) {
      await grabAt(clamp(start + (end - start) * 0.25, 0, Math.max(0, media.duration - 0.04)), round((end - start) * 0.25, 2));
      await grabAt(clamp(start + (end - start) * 0.75, 0, Math.max(0, media.duration - 0.04)), round((end - start) * 0.75, 2));
    }
    return out;
  }

  function buildStoryCandidates() {
    let cands = [];
    state.media.forEach((m) => {
      const ea = m.eventAnalysis; if (!ea) return;
      if (ea.photo) {
        const s = ea.segments[0]; if (!s || !s.keep) return;
        cands.push({ mediaId: m.id, mediaName: m.name, isVideo: false, start: 0, end: 0, peakT: 0, avail: 0, score: s.score, signal: s.signalReason, tags: (s.tags || []).slice(), seg: s });
      } else {
        (ea.segments || []).filter((s) => s.keep).forEach((s) => {
          cands.push({ mediaId: m.id, mediaName: m.name, isVideo: true, start: s.start, end: s.end, peakT: s.peakT, avail: s.dur, score: s.score, signal: s.signalReason, tags: (s.tags || []).slice(), seg: s });
        });
      }
    });
    if (cands.length > SB_MAX_CAND) {
      // 낮은 점수의 영상 후보부터 덜어내 사진은 유지
      const sorted = cands.slice().sort((a, b) => (a.isVideo === b.isVideo ? a.score - b.score : (a.isVideo ? -1 : 1)));
      const drop = new Set();
      let over = cands.length - SB_MAX_CAND;
      for (const c of sorted) { if (over <= 0) break; if (c.isVideo) { drop.add(c); over--; } }
      cands = cands.filter((c) => !drop.has(c));
    }
    cands.forEach((c, i) => { c.idx = i; c.frames = []; });
    return cands;
  }

  async function generateVisionStoryboard(opts) {
    opts = opts || {};
    const key = activeGeminiKey(); if (!key) return null;
    const mode = state.editMode;
    const cands = buildStoryCandidates();
    if (!cands.length) return null;
    const now = () => ((window.performance && performance.now) ? performance.now() : Date.now());
    const t0 = now();
    const selectedModel = geminiModelValue();
    const fallbackOn = geminiFallbackOn();
    const progress = (msg) => { if (opts.onProgress) { try { opts.onProgress(msg); } catch (e) { } } };
    const storyBeatsIn = (Array.isArray(opts.storyBeats) && opts.storyBeats.length) ? opts.storyBeats : null;
    let frameCount = 0;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i]; const m = getMedia(c.mediaId); if (!m) continue;
      c.frames = await sbExtractFrames(m, c.start, c.end, c.peakT, c.isVideo);
      frameCount += c.frames.length;
      progress('👁 후보 키프레임 추출 중… ' + (i + 1) + '/' + cands.length);
      await wait(0);
    }
    if (!frameCount) throw { kind: 'empty', message: '후보 프레임이 없어요.' };
    // 키프레임 없는 후보 제외
    const valid = cands.filter((c) => c.frames.length);
    valid.forEach((c, i) => { if (c.idx !== i) c.idx = i; });
    const n = valid.length;
    const batches = [];
    for (let s = 0; s < n; s += VISION_BATCH_SIZE) batches.push(valid.slice(s, s + VISION_BATCH_SIZE));
    const totalBatches = batches.length;
    const byIdx = {}; let activeModel = selectedModel, lastUsedModel = selectedModel, switchedFrom = '';
    let totalPayloadBytes = 0; const batchErrList = [];
    for (let bi = 0; bi < totalBatches; bi++) {
      const batch = batches[bi];
      const payload = buildStoryPayload(batch, mode, { index: bi + 1, total: totalBatches, candTotal: n }, storyBeatsIn);
      const payloadBytes = JSON.stringify(payload).length;
      totalPayloadBytes += payloadBytes;
      const payloadKb = Math.max(1, Math.round(payloadBytes / 1024));
      const batchLbl = totalBatches > 1 ? ((bi + 1) + '/' + totalBatches + ' 배치') : '';
      progress('👁 Gemini Vision 스토리보드 분석 중… ' + batchLbl + ' (' + activeModel + ' · ' + payloadKb + 'KB)');
      await wait(0);
      try {
        const res = await callGeminiWithFallback(activeModel, key, payload, VISION_TIMEOUT_MS, {
          onSwitch: (sw) => { progress('⚠ ' + geminiErrTag(sw.err) + ' → ' + sw.to + '로 자동 전환 중…' + (totalBatches > 1 ? (' (' + (bi + 1) + '/' + totalBatches + ' 배치)') : '')); if (!switchedFrom) switchedFrom = sw.from; }
        });
        activeModel = res.model; lastUsedModel = res.model;
        const parsedRows = parseStoryRows(res.data, n);
        parsedRows.forEach((r) => { if (!(r.cutIndex in byIdx)) { r._model = res.model; byIdx[r.cutIndex] = r; } });
      } catch (err) {
        batchErrList.push({ batch: bi + 1, err: err });
        console.warn('Gemini Vision 스토리보드 배치 실패:', { batch: bi + 1, kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
        break;
      }
    }
    const got = Object.keys(byIdx).map((k) => byIdx[k]);
    if (!got.length) {
      const e0 = batchErrList[0] ? batchErrList[0].err : { kind: 'parse', message: 'Gemini 응답에서 스토리보드 결과를 찾지 못했어요.' };
      throw e0;
    }
    const items = []; const aiExcluded = {}; let missing = 0;
    valid.forEach((c) => {
      const r = byIdx[c.idx];
      if (!r) { missing++; return; }
      const m = getMedia(c.mediaId); if (!m) return;
      const seg = c.seg;
      if (!r.keep) {
        aiExcluded[c.mediaId + ':' + c.start] = {
          id: 'ex_' + uid(), mediaId: c.mediaId, mediaName: c.mediaName, start: c.start, end: c.end, dur: c.avail || 0,
          reason: 'ai', label: EXCLUDE_LABEL.ai, signalReason: (r.eventLabel ? '👁 ' + r.eventLabel + ' — ' : '') + (r.editorialReason || 'AI가 중복·맥락 없음으로 판단'),
          tags: (c.tags || []).slice(), sharp: seg.sharp || 0, mediaIsVideo: c.isVideo, score: c.score || 0
        };
        return;
      }
      const arc = STORY_ROLES.indexOf(r.storyRole) >= 0 ? r.storyRole : 'setup';
      let want = r.recommendedSec != null ? r.recommendedSec : (c.isVideo ? Math.min(c.avail, 2.6) : 2.4);
      if (c.isVideo) want = clamp(want, 0.8, Math.min(6, Math.max(0.8, c.avail)));
      else want = clamp(want, 0.8, 4.0);
      const it = sbMakeItem(m, seg, arc, c.isVideo ? want : 2.4, null);
      if (!c.isVideo) { it.duration = round(want, 2); it.inTime = 0; }
      else {
        // 추천 길이(recommendedSec)를 원본 구간 안에 맞춰 중심(피크) 기준으로 다시 잡는다
        it.duration = round(clamp(want, 0.4, Math.max(0.4, seg.dur)), 2);
        const center = seg.peakT != null ? seg.peakT : (seg.start + seg.end) / 2;
        it.inTime = round(clamp(center - it.duration / 2, seg.start, Math.max(seg.start, seg.end - it.duration)), 2);
      }
      if (it.tags.indexOf('ai') < 0) it.tags.push('ai');
      it.source = 'vision'; it.eventLabel = r.eventLabel || ''; it.observed = r.observed || ''; it.caption = r.caption || '';
      it.qualityScore = r.qualityScore; it.recommendedSec = r.recommendedSec; it.editorialReason = r.editorialReason || '';
      it.reason = (r.editorialReason ? r.editorialReason : '') + (seg.signalReason ? ((r.editorialReason ? ' · ' : '') + seg.signalReason) : '');
      it.model = r._model || lastUsedModel;
      if (storyBeatsIn) {
        let bi = r.beatIndex;
        if (bi == null || bi < 0 || bi >= storyBeatsIn.length) {
          const fb = storyBeatsIn.findIndex((b) => b.roleHint === it.arc);
          bi = fb >= 0 ? fb : 0;
        }
        it.beatIndex = bi;
        if (r.transition) it.transitionRec = r.transition;
        it.arc = storyBeatsIn[bi].roleHint || it.arc;
      }
      items.push(it);
    });
    if (!items.length) return null;
    let ordered;
    if (storyBeatsIn) {
      ordered = items.map((it, i) => ({ it: it, i: i })).sort((a, b) => (a.it.beatIndex - b.it.beatIndex) || (a.i - b.i)).map((d) => d.it);
    } else {
      ordered = sbSortByArc(items);
      if (!ordered.some((it) => it.arc === 'hook')) ordered[0].arc = 'hook';
      if (ordered.length > 1 && !ordered.some((it) => it.arc === 'ending')) ordered[ordered.length - 1].arc = 'ending';
      ordered = sbSortByArc(ordered);
    }
    // 로컬 자동 제외 + AI 제외 추천 병합 (키: mediaId:start)
    const localSb = state.storyboard && state.storyboard.engine === 'local' ? state.storyboard : buildLocalStoryboard(mode);
    const exMap = {}; const excluded = [];
    (localSb.excluded || []).forEach((e) => { const k = e.mediaId + ':' + e.start; if (!aiExcluded[k] && !exMap[k]) { exMap[k] = e; excluded.push(e); } });
    Object.keys(aiExcluded).forEach((k) => { excluded.push(aiExcluded[k]); });
    const lowCount = ordered.filter((it) => it.qualityScore != null && it.qualityScore <= 2).length;
    const modelNote = switchedFrom ? (selectedModel + ' → ' + lastUsedModel + ' 자동 전환') : lastUsedModel;
    const totalKb = Math.max(1, Math.round(totalPayloadBytes / 1024));
    const sb = {
      id: 'sb_' + uid(), mode: storyBeatsIn ? 'story' : mode, engine: 'vision', engineNote: storyBeatsIn ? 'Gemini Vision 실제 프레임 분석 + 스토리라인 비트 배치' : 'Gemini Vision 실제 프레임 분석 + 로컬 신호',
      storyMode: !!storyBeatsIn, storyBeats: storyBeatsIn ? finalizeStoryBeats(storyBeatsIn, ordered) : null,
      model: lastUsedModel, modelNote: modelNote, switchedFrom: switchedFrom, items: ordered, excluded: excluded, createdAt: Date.now(),
      frameCount: frameCount, batchCount: totalBatches, payloadKb: totalKb, candCount: n, lowCount: lowCount, missing: missing,
      batchErr: batchErrList.length ? geminiErrTag(batchErrList[0].err) : '', elapsedSec: round((now() - t0) / 1000, 1),
      stats: { totalDur: round(ordered.reduce((a, it) => a + it.duration, 0), 1), keep: ordered.length, excluded: excluded.length }
    };
    return sb;
  }

  // ============================================================
  //  스토리보드 → 타임라인 반영
  // ============================================================
  async function applyStoryboardToTimeline(opts) {
    opts = opts || {};
    const sb = state.storyboard;
    if (!sb || !sb.items || !sb.items.length) { toast('먼저 스토리보드를 만들어 주세요 (✨ 이 흐름에 맞춰 컷편집 또는 🎬 영상 정밀 분석 & 스토리보드 짜기)'); return null; }
    if (state.exporting) return null;
    pause();
    const style = STYLES[state.style];
    const vision = sb.engine === 'vision';
    const storyB = (sb.storyBeats && sb.storyBeats.length) ? sb.storyBeats : null;
    const orderedItems = storyB ? sbSortStory(sb.items) : sb.items;
    const cuts = orderedItems.map((it, i) => {
      const media = getMedia(it.mediaId); if (!media) return null;
      let dur = it.duration; let inT = it.inTime || 0;
      if (media.isVideo) {
        const hi = Math.min(8, Math.max(0.4, media.duration || 8));
        dur = round(clamp(dur, 0.4, hi), 2);
        inT = round(clamp(inT, 0, Math.max(0, (media.duration || 0) - dur)), 2);
      } else { inT = 0; dur = round(clamp(dur, 0.4, 8), 2); }
      const beat = storyB ? storyB[(it.beatIndex != null ? it.beatIndex : 0)] : null;
      const roleArc = beat ? (beat.roleHint || 'setup') : it.arc;
      const basis = {
        mode: 'storyboard', role: roleArc === 'hook' ? 'hook' : roleArc === 'ending' ? 'outro' : roleArc === 'highlight' ? 'climax' : 'body',
        storyRole: roleArc, arc: roleArc, tags: (it.tags || []).slice(), reason: it.reason || '', observed: it.observed || '',
        eventLabel: it.eventLabel || '', qualityScore: it.qualityScore, recommendedSec: it.recommendedSec,
        source: it.source || 'local', engine: sb.engine, editorialReason: it.editorialReason || '', dur: round(dur, 1), chars: asCharCount(it.caption || ''), model: it.model || sb.model || ''
      };
      if (beat) {
        basis.storyBeat = (it.beatIndex != null ? it.beatIndex : 0) + 1;
        basis.storyBeatName = beat.name || '';
        basis.storyBeatTotal = storyB.length;
        basis.beatWeak = !!beat.weak;
      }
      return {
        id: uid(), mediaId: it.mediaId, inTime: inT, duration: dur, motion: 'none',
        transition: it.transitionRec || 'auto', text: it.caption || '',
        autoTrim: true, sbItemId: it.id, basis: basis
      };
    }).filter(Boolean);
    if (!cuts.length) { toast('스토리보드에 적용할 컷이 없어요'); return null; }
    cuts.forEach((c, i) => {
      const m = getMedia(c.mediaId);
      if (!m || !m.isVideo) c.motion = style.motions[i % style.motions.length];
      else c.motion = c.basis.arc === 'hook' ? 'zoomIn' : 'none';
    });
    state.cuts = cuts; state.time = 0; state.lastCutKey = null;
    state._storySig = storyB ? cuts.map((c) => c.id + ':' + ((c.basis && c.basis.storyBeat) || 0) + ':' + (c.basis && c.basis.beatWeak ? 1 : 0)).join('|') : null;
    setStorySortEnabled(false);
    markCutsChangedForScript();
    const scriptText = $('#scriptInput').value.trim();
    const lastAutoText = String(asState.lastText || '').trim();
    // 자동 생성된 대본(스토리보드 적용 전 컷 기준)은 새 컷 길이에 맞춰 다시 만들고, 사용자가 직접 쓴 대본만 그대로 싱크한다
    const isAutoScript = !scriptText || (asState.has && !asState.edited && scriptText === lastAutoText);
    const hasVisionCaption = vision && cuts.some((c) => c.text);
    if (isAutoScript) $('#scriptInput').value = '';
    if (scriptText && !isAutoScript) {
      syncScriptToCuts({ silent: true });
    } else if (hasVisionCaption) {
      const rows = cuts.map((cut, i) => ({
        idx: i, text: cut.text || '', role: cut.basis.role, storyRole: cut.basis.storyRole, qualityScore: cut.basis.qualityScore,
        recommendedSec: cut.basis.recommendedSec, dur: cut.duration, chars: asCharCount(cut.text || ''),
        observed: cut.basis.observed, reason: cut.basis.reason, source: 'vision'
      }));
      const scriptTxt = cuts.map((c) => c.text || '').join('\n');
      $('#scriptInput').value = scriptTxt;
      asState.has = true; asState.edited = false; asState.lastText = scriptTxt; asState.lastRows = rows; asState.lastMode = 'vision';
      asState.lastInfo = { mode: 'vision', model: sb.model || '', modelNote: sb.modelNote || sb.model || '', frameCount: sb.frameCount || 0, videoCount: cuts.filter((c) => { const m = getMedia(c.mediaId); return m && m.isVideo; }).length, batchCount: sb.batchCount || 1, payloadKb: sb.payloadKb || 0, topic: asState.topic || '' };
      hideRescriptHint();
      renderAutoScriptList(rows, asState.lastInfo);
      const again = $('#autoScriptAgainBtn'); if (again) again.disabled = false;
    } else {
      await generateLocalAutoScript({ auto: true, silent: true });
    }
    renderCuts(); updateTimeline(); render(); updateTransport(); renderStoryboard();
    History.push(storyB ? '스토리라인 타임라인 반영' : '스토리보드 타임라인 반영');
    if (!opts.silent) toast((storyB ? '🗺 스토리라인을 타임라인에 반영했어요 — ' : '🎬 스토리보드를 타임라인에 반영했어요 — ') + cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초');
    return { cuts: cuts.length, totalDur: totalDuration() };
  }

  // ============================================================
  //  엔진 UI 렌더: 모드 카드 · 원본 소스 이벤트 타임바 · 스토리보드
  // ============================================================
  function engineStatus(msg, kind) {
    const el = $('#engineStatus'); if (!el) return;
    if (!msg || kind === 'hidden') { el.hidden = true; el.textContent = ''; el.className = 'notice'; return; }
    el.hidden = false; el.className = 'notice ' + (kind || 'soft'); el.textContent = msg;
  }
  function updateEngineNote() {
    const note = $('#engineEngineNote'); if (!note) return;
    note.textContent = activeGeminiKey()
      ? '👁 Gemini API 키 저장됨 → 분석할 때 실제 이벤트 후보 키프레임을 읽어 맥락 스토리보드를 함께 만듭니다 (자동 폴백 ' + (geminiFallbackOn() ? 'ON' : 'OFF') + ')'
      : '🖥 Gemini 키 없음 → 실제 픽셀·오디오 신호 기반 로컬 스토리보드(0원). 키를 넣으면 화면 속 사물·행동까지 읽어 맥락을 더합니다.';
  }
  function renderEditModes() {
    const el = $('#editModes'); if (!el) return;
    el.innerHTML = Object.keys(EDIT_MODES).map((id) => {
      const m = EDIT_MODES[id]; const on = state.editMode === id;
      return '<button type="button" class="mode-card' + (on ? ' on' : '') + '" data-mode="' + id + '" role="radio" aria-checked="' + on + '">' +
        '<span class="mc-check">✓</span>' +
        '<span class="mc-emoji">' + m.emoji + '</span>' +
        '<span class="mc-name">' + escHtml(m.name) + '</span>' +
        '<span class="mc-desc">' + escHtml(m.desc) + '</span>' +
        '<span class="mc-detail">' + escHtml(m.detail) + '</span>' +
        '</button>';
    }).join('');
    const badge = $('#engineModeBadge'); if (badge) badge.textContent = EDIT_MODES[state.editMode].emoji + ' ' + EDIT_MODES[state.editMode].name;
    updateEngineNote();
  }
  function setEditMode(id) {
    if (!EDIT_MODES[id]) return;
    state.editMode = id; lsSet(EDIT_MODE_LS, id);
    renderEditModes();
    if (state.media.length && state.media.some((m) => m.eventAnalysis)) {
      state.storyboard = buildLocalStoryboard(id); state._storySig = null;
      renderStoryboard(); setViewMode('storyboard', true);
      toast('편집 모드 「' + EDIT_MODES[id].name + '」로 스토리보드를 다시 짰어요 — [이 스토리보드로 타임라인 적용]을 눌러 반영하세요');
    } else {
      toast('편집 모드 「' + EDIT_MODES[id].name + '」 선택 — [🎬 영상 정밀 분석 & 스토리보드 짜기]를 눌러 주세요');
    }
    History.push('편집 모드 변경');
  }

  function evTime(sec) { sec = Math.max(0, sec || 0); const m = Math.floor(sec / 60); const s = sec - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); }
  function evChipHTML(e) {
    if (e.type === 'scene') return '<span class="ev-chip scene" title="색 히스토그램·RGB 차이 피크">🎬 장면 전환 ' + e.start.toFixed(1) + 's</span>';
    if (e.type === 'audioPeak') return '<span class="ev-chip audio" title="오디오 RMS 피크 구간">🔊 소리 피크 ' + e.start.toFixed(1) + '–' + e.end.toFixed(1) + 's</span>';
    if (e.type === 'motion') return '<span class="ev-chip motion" title="프레임 간 변화량 피크 구간">🏃 움직임 피크 ' + e.start.toFixed(1) + '–' + e.end.toFixed(1) + 's</span>';
    return '';
  }
  function evBarHTML(ea) {
    const dur = Math.max(0.1, ea.duration || 1);
    const pct = (v) => (clamp(v / dur, 0, 1) * 100).toFixed(2) + '%';
    let audioHTML = '', motionHTML = '', exclHTML = '', sceneHTML = '';
    ea.windows.forEach((w) => {
      const left = pct(w.start), width = pct(w.end - w.start);
      if (ea.hasAudio && !w.exclude && (w.audioPeak || w.audioAvg >= 0.08)) {
        const op = w.audioPeak ? 0.95 : clamp(0.3 + w.audioAvg * 1.4, 0.3, 0.7);
        audioHTML += '<i class="ev-blk audio" style="left:' + left + ';width:' + width + ';opacity:' + op.toFixed(2) + '"></i>';
      }
      if (w.motionPeak) motionHTML += '<i class="ev-blk motion" style="left:' + left + ';width:' + width + '"></i>';
      if (w.exclude) exclHTML += '<i class="ev-blk excl" style="left:' + left + ';width:' + width + '"></i>';
      if (w.sceneHere) sceneHTML += '<i class="ev-tick" style="left:' + left + '"></i>';
    });
    return '<div class="ev-bar" aria-label="이벤트 타임바">' +
      '<div class="ev-lane-lbl" style="left:4px;top:3px">소리</div>' +
      audioHTML + motionHTML + sceneHTML + exclHTML +
      (ea.hasAudio ? '' : '<span class="ev-noaudio">오디오 트랙 없음 — 시각 신호만</span>') +
      '</div>';
  }
  function renderSourceCards() {
    const el = $('#sourceCards'); if (!el) return;
    if (!state.media.length) { el.innerHTML = ''; return; }
    const html = state.media.map((m) => {
      const ea = m.eventAnalysis;
      const ico = m.isVideo ? '🎬' : '🖼';
      if (!ea) {
        return '<div class="ev-card pending" data-media="' + m.id + '">' +
          '<div class="ev-head"><span class="ev-ico">' + ico + '</span><div class="ev-title"><b>' + escHtml(m.name) + '</b><span>' + (m.isVideo ? m.duration.toFixed(1) + '초 · 아직 분석 전' : '사진 · 아직 분석 전') + '</span></div><span class="ev-count">분석 대기</span></div></div>';
      }
      if (ea.photo) {
        const s = ea.segments[0] || {};
        return '<div class="ev-card photo" data-media="' + m.id + '">' +
          '<div class="ev-head"><span class="ev-ico">🖼</span><div class="ev-title"><b>' + escHtml(m.name) + '</b><span>사진(정지 이미지) · ' + (ea.hasAudio ? '' : '오디오 없음') + '</span></div>' +
          '<span class="ev-count">' + (s.keep ? '🖼 사진 1컷 후보' : '🚫 ' + escHtml(EXCLUDE_LABEL[s.exclude] || '제외 후보')) + '</span></div>' +
          '<div class="ev-chips"><span class="ev-chip still">🖼 정지 사진</span>' + (s.keep ? '<span class="ev-chip visual">선명도 ' + s.sharp + ' · 점수 ' + s.score + '</span>' : '') + '</div></div>';
      }
      const st = ea.stats;
      const chips = ea.events.map(evChipHTML).join('');
      const exChips = ea.excludeEvents.map((e) => '<span class="ev-chip excl">🚫 ' + escHtml(e.label) + ' ' + e.start.toFixed(1) + '–' + e.end.toFixed(1) + 's</span>').join('');
      const subs = (ea.segments || []).map((s, i) => {
        if (s.keep) return '<span class="ev-sub keep" title="' + escHtml(s.signalReason) + '">#' + (i + 1) + ' ✓ ' + fmtTime(s.start) + '–' + fmtTime(s.end) + ' · ' + s.dur.toFixed(1) + '초 · 점수 ' + s.score + '</span>';
        return '<span class="ev-sub excl" title="' + escHtml(s.signalReason) + '">🚫 ' + fmtTime(s.start) + '–' + fmtTime(s.end) + ' ' + escHtml(EXCLUDE_LABEL[s.exclude] || '제외 후보') + '</span>';
      }).join('');
      return '<div class="ev-card" data-media="' + m.id + '">' +
        '<div class="ev-head"><span class="ev-ico">🎬</span>' +
        '<div class="ev-title"><b>' + escHtml(m.name) + '</b><span>' + ea.duration.toFixed(1) + '초 · ' + ea.step.toFixed(2) + '초 간격 ' + ea.n + '프레임 훑음 · ' + escHtml(ea.audioNote) + '</span></div>' +
        '<span class="ev-count">서브클립 ' + st.segCount + ' <em>(유지 ' + st.keepCount + ' · 제외 ' + st.excludeCount + ')</em></span></div>' +
        evBarHTML(ea) +
        '<div class="ev-time"><span>0:00</span><span>' + fmtTime(ea.duration / 2) + '</span><span>' + fmtTime(ea.duration) + '</span></div>' +
        (chips || exChips ? '<div class="ev-chips">' + chips + exChips + '</div>' : '<div class="ev-chips"><span class="ev-chip visual">감지된 피크 이벤트 없음 — 시각 변화/선명도 기준</span></div>') +
        '<div class="ev-subs">' + subs + '</div>' +
        '</div>';
    }).join('');
    el.innerHTML = html;
  }

  // ============================================================
  //  v0.6 — 스토리라인 우선 워크플로 (비트 파싱·템플릿·로컬 매칭·UI)
  // ============================================================
  const STORY_TEMPLATES = [
    { id: 'vlog', emoji: '📷', name: '브이로그', desc: '도입→일상→하이라이트→여운', text: '도입 → 일상 → 하이라이트 → 여운' },
    { id: 'review', emoji: '🍽', name: '맛집·제품 리뷰', desc: '훅→외관/언박싱→핵심 경험→솔직 총평', text: '훅 → 외관·언박싱 → 핵심 경험 → 솔직 총평' },
    { id: 'travel', emoji: '🧳', name: '여행·나들이', desc: '출발→주요 코스→베스트 컷→마무리', text: '출발 → 주요 코스 → 베스트 컷 → 마무리' },
    { id: 'tips', emoji: '💡', name: '정보·꿀팁', desc: '질문 훅→핵심 3포인트→결론/요약', text: '질문 훅 → 핵심 3포인트 → 결론·요약' },
    { id: 'beforeafter', emoji: '🔄', name: '비포·애프터', desc: '문제→과정→변화→결과', text: '문제 → 과정 → 변화 → 결과' }
  ];
  const STORY_BEAT_HOOK_RE = /(훅|도입|인트로|오프닝|시작|출발|도착|문제|인사|첫|언박싱|외관)/;
  const STORY_BEAT_HOT_RE = /(하이라이트|핵심|메인|베스트|먹방|클라이맥스|경험|포인트|변화)/;
  const STORY_BEAT_END_RE = /(마무리|여운|총평|결과|결론|요약|후기|끝)/;
  const STORY_TERM_MAP = [
    { re: /(먹방|맛집|음식|요리|식사|한\s?잔|와인|커피|라떼|카페|디저트|메뉴|먹|시식|맛)/, kw: ['라떼', '커피', '와인', '카페', '한 잔', '한잔', '디저트', '메뉴', '음식', '요리', '맛', '먹'] },
    { re: /(산책|공원|길|야외|풍경|하늘|노을|해|바다|강|나들이|코스|여행)/, kw: ['산책', '공원', '길', '하늘', '노을', '해', '바다', '강', '나무', '잎', '가을', '걷', '타임랩스'] },
    { re: /(밤|야경|야간|불빛|빌딩|도시|저녁)/, kw: ['밤', '야경', '불', '빌딩', '달', '별', '도시', '건물', '저녁'] },
    { re: /(훅|도입|출발|도착|첫|시작|오프닝|인트로|외관|언박싱)/, kw: ['도착', '출발', '외관', '첫', '시작', '도입'] },
    { re: /(하이라이트|베스트|핵심|메인|클라이맥스)/, kw: ['라떼', '와인', '노을', '야경', '카페', '움직임'] }
  ];
  const SB_MAX_STORY_EDIT_CUTS = 12;
  const STORY_ROLE_KO = { hook: '도입 훅', setup: '전개', highlight: '하이라이트', ending: '마무리' };

  function beatMetaFor(name, i, n) {
    name = String(name || '').trim();
    let weight = 1.0, weightLabel = '보통';
    if (STORY_BEAT_HOOK_RE.test(name) && (i === 0 || /(훅|도입|인트로|오프닝)/.test(name))) { weight = 0.7; weightLabel = '짧게'; }
    if (STORY_BEAT_HOT_RE.test(name)) { weight = 1.5; weightLabel = '길게'; }
    if (STORY_BEAT_END_RE.test(name) && weight < 1.5) { weight = 1.1; weightLabel = weightLabel === '보통' ? '여유롭게' : weightLabel; }
    if (i === 0 && n > 1 && weight === 1.0) { weight = 0.8; weightLabel = '짧게'; }
    const isHot = STORY_BEAT_HOT_RE.test(name), isEnd = STORY_BEAT_END_RE.test(name);
    let roleHint = 'setup';
    if (isHot && !isEnd) roleHint = 'highlight';
    else if (n > 1 && i === n - 1) roleHint = 'ending';
    else if (i === 0) roleHint = 'hook';
    return { name: name, weight: weight, weightLabel: weightLabel, roleHint: roleHint, unitSec: round(clamp(2.2 * weight, 1.2, 3.4), 1) };
  }
  function parseStoryBeats(text) {
    if (!text || !String(text).trim()) return [];
    let parts = String(text).replace(/\r/g, '').split(/\n+|→|->|=>|⇒|➔|➜|►|▸|›/g);
    parts = parts.map((s) => s.replace(/^\s*(?:\d+\s*[\.\)\:]|[-*•])\s*/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const seen = {}; const out = [];
    parts.forEach((nm) => { const k = nm.toLowerCase(); if (seen[k]) return; seen[k] = 1; out.push(nm); });
    const cap = out.slice(0, 8);
    const metas = cap.map((nm, i) => { const m = beatMetaFor(nm, i, cap.length); m.id = 'bt_' + uid(); return m; });
    const wsum = metas.reduce((a, m) => a + m.weight, 0) || 1;
    metas.forEach((m) => { m.share = m.weight / wsum; });
    return metas;
  }
  function storyBeatsFromInput() {
    const ta = $('#storyInput');
    return parseStoryBeats(ta ? ta.value : '');
  }
  function syncStoryBeatsFromInput() {
    state.storyBeats = storyBeatsFromInput();
    return state.storyBeats;
  }
  function storyInputTextFromBeats(beats) { return beats.map((b) => b.name).join(' → '); }
  function finalizeStoryBeats(beats, items) {
    return beats.map((b, i) => {
      const list = (items || []).filter((it) => (it.beatIndex != null ? it.beatIndex : 0) === i);
      const dur = list.reduce((a, it) => a + it.duration, 0);
      const out = Object.assign({}, b, { count: list.length, dur: round(dur, 1) });
      out.weak = list.length === 0 || (b.alloc != null && list.length < b.alloc);
      return out;
    });
  }
  function refreshStoryBeatStats(sb) {
    if (!sb || !sb.storyBeats) return;
    sb.storyBeats = finalizeStoryBeats(sb.storyBeats, sb.items);
  }
  function sbSortStory(items) {
    return items.map((it, i) => ({ it: it, i: i })).sort((a, b) => {
      const ai = a.it.beatIndex == null ? 999 : a.it.beatIndex, bi = b.it.beatIndex == null ? 999 : b.it.beatIndex;
      return (ai - bi) || (a.i - b.i);
    }).map((d) => d.it);
  }
  function storyRoleFromBeat(beat, i, n) { return (beat && beat.roleHint) || (i === 0 ? 'hook' : i === n - 1 ? 'ending' : 'setup'); }

  function renderStoryTemplates() {
    const el = $('#storyTemplates'); if (!el) return;
    if (el.childElementCount !== STORY_TEMPLATES.length) {
      el.innerHTML = STORY_TEMPLATES.map((t) =>
        '<button type="button" class="story-tpl' + (state.storyTpl === t.id ? ' on' : '') + '" data-tpl="' + t.id + '" title="' + escHtml(t.desc) + '">' +
        '<b>' + t.emoji + ' ' + escHtml(t.name) + '</b><span>' + escHtml(t.desc) + '</span></button>').join('');
    } else {
      $$('#storyTemplates .story-tpl').forEach((b) => b.classList.toggle('on', b.dataset.tpl === state.storyTpl));
    }
  }
  function renderStoryBeats() {
    renderStoryTemplates();
    const el = $('#storyBeats'); if (!el) return;
    const beats = state.storyBeats || [];
    const sum = $('#storyBeatSummary');
    if (sum) sum.textContent = beats.length ? (beats.length + '단계') : '아직 없음';
    const hint = $('#storyBeatHint');
    if (hint) hint.textContent = beats.length ? '단계별 비중·목표 길이를 자동 추정했어요 — ↑/↓로 단계 순서를 바꿀 수 있어요' : '흐름을 적으면 단계별 비중·목표 길이를 자동으로 추정해요';
    if (!beats.length) { el.innerHTML = ''; return; }
    const sb = state.storyboard;
    const sbBeats = (sb && sb.storyBeats && sb.storyBeats.length === beats.length) ? sb.storyBeats : null;
    el.innerHTML = beats.map((b, i) => {
      const cls = storyRoleFromBeat(b, i, beats.length);
      const sbB = sbBeats ? sbBeats[i] : null;
      const matched = sbB ? '<span class="as-chip beat">배치 ' + sbB.count + '컷 · ' + Number(sbB.dur || 0).toFixed(1) + '초</span>' : '';
      const weak = sbB && sbB.weak ? '<span class="sb-short">⚠ 이 단계 컷이 부족해요</span>' : '';
      return '<div class="story-beat ' + cls + (sbB && sbB.weak ? ' weak' : '') + '" data-beat-card="' + i + '">' +
        '<span class="sbt-no">' + (i + 1) + '단계</span>' +
        '<div class="sbt-body">' +
          '<div class="sbt-name">' + escHtml(b.name) + '</div>' +
          '<div class="sbt-tags"><span class="as-chip story story-' + cls + '">' + (STORY_ROLE_KO[cls] || cls) + '</span><span class="as-chip">' + escHtml(b.weightLabel) + '</span><span class="as-chip">비중 ' + b.weight.toFixed(1) + '× · 목표 약 ' + Math.round((b.share || 0) * 100) + '%</span><span class="as-chip">컷당 약 ' + Number(b.unitSec || 2.2).toFixed(1) + 's</span>' + matched + weak + '</div>' +
        '</div>' +
        '<div class="sbt-act">' +
          '<button type="button" class="icon-btn" data-beat-act="up" ' + (i === 0 ? 'disabled' : '') + ' title="단계 위로" aria-label="단계 위로">↑</button>' +
          '<button type="button" class="icon-btn" data-beat-act="down" ' + (i === beats.length - 1 ? 'disabled' : '') + ' title="단계 아래로" aria-label="단계 아래로">↓</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }
  function moveStoryBeat(from, to) {
    const beats = state.storyBeats || [];
    if (from === to || from < 0 || to < 0 || from >= beats.length || to >= beats.length) return;
    const beforeIds = beats.map((b) => b.id);
    const moved = beats.splice(from, 1)[0];
    beats.splice(to, 0, moved);
    const n = beats.length;
    beats.forEach((bb, i) => { const m = beatMetaFor(bb.name, i, n); bb.weight = m.weight; bb.weightLabel = m.weightLabel; bb.unitSec = m.unitSec; bb.roleHint = m.roleHint; });
    const wsum = beats.reduce((a, m) => a + m.weight, 0) || 1;
    beats.forEach((m) => { m.share = m.weight / wsum; });
    const ta = $('#storyInput'); if (ta) ta.value = storyInputTextFromBeats(beats);
    state.storyBeats = beats; state.storyTpl = '';
    const sb = state.storyboard;
    if (sb && sb.storyBeats && sb.storyBeats.length === beats.length) {
      const oldOfNew = beats.map((nb) => beforeIds.indexOf(nb.id));
      const newIdxOfOld = {}; oldOfNew.forEach((oi, ni) => { if (oi >= 0) newIdxOfOld[oi] = ni; });
      sb.items.forEach((it) => { const oldI = it.beatIndex != null ? it.beatIndex : 0; if (newIdxOfOld[oldI] != null) it.beatIndex = newIdxOfOld[oldI]; });
      const oldStats = sb.storyBeats;
      sb.storyBeats = beats.map((nb, ni) => {
        const oi = oldOfNew[ni] >= 0 ? oldOfNew[ni] : ni;
        return Object.assign({}, oldStats[oi] || {}, { id: nb.id, name: nb.name, weight: nb.weight, weightLabel: nb.weightLabel, roleHint: nb.roleHint, share: nb.share, unitSec: nb.unitSec });
      });
      refreshStoryBeatStats(sb);
      sbTouch();
      toast('단계 순서를 바꿨어요 — 전환·미리보기에 즉시 반영됩니다');
    } else {
      renderStoryBeats();
      toast('단계 순서를 바꿨어요');
    }
    History.push('단계 순서 변경');
  }

  // ---- 로컬 무료 모드: 시각·오디오·파일명·시간 순서로 스토리 단계에 컷 매칭 ----
  function storySeedText(media) {
    let t = (media.name || '') + ' ';
    if (media.scene && AS_SAMPLE_DESC[media.scene]) t += AS_SAMPLE_DESC[media.scene].subj + ' ' + AS_SAMPLE_DESC[media.scene].observed + ' ';
    if (media.kind === 'sample' && media.scene) {
      const sc = { sunset: '하늘 해 노을 산', latte: '라떼 커피 카페 디저트', cafeVideo: '커피 카페 창가', walk: '산책 길 나무 잎', wine: '와인 한잔 포도', sunsetVideo: '노을 해 하늘 타임랩스', night: '밤 야경 달 별 빌딩 도시' }[media.scene];
      if (sc) t += sc + ' ';
    }
    return t;
  }
  function beatTokens(name) {
    const raw = String(name || '').split(/[^0-9A-Za-z가-힣]+/).filter(Boolean);
    const out = [];
    raw.forEach((w) => { if (w.length >= 2) out.push(w); if (w.length >= 3) { for (let i = 0; i <= w.length - 2; i++) out.push(w.slice(i, i + 2)); } });
    return Array.from(new Set(out));
  }
  function beatAffinity(b, bi, seed, nBeats) {
    let s = (seed.score || 50) * 0.32;
    const np = clamp(seed.pos, 0, 1);
    const role = b.roleHint;
    if (role === 'hook') s += seed.hot * 5 + (1 - Math.abs(np - 0.08)) * 9 + (seed.seg.sceneAtStart ? 4 : 0);
    else if (role === 'highlight') s += seed.hot * 9 + (seed.score || 50) * 0.22;
    else if (role === 'ending') s += seed.calm * 7 + (seed.photo ? 5 : 0) + np * 7;
    else s += np * 4;
    if (role !== 'hook' && role !== 'ending' && nBeats > 1) s -= Math.abs(np - bi / (nBeats - 1)) * 12;
    if (role === 'hook' && nBeats > 1) s -= np * 6;
    // 단계 목표 길이에 맞는 컷 길이 보너스 (긴 하이라이트는 긴 컷, 사진은 유연)
    const segDur = seed.seg ? (seed.seg.dur || 0) : 0;
    const fitDur = seed.photo ? (b.unitSec || 2.2) : segDur;
    s += Math.min(1.2, fitDur / Math.max(1, b.unitSec || 2.2)) * 6;
    let hit = 0;
    (b._tokens || []).forEach((tk) => { if (tk.length >= 2 && seed.text.indexOf(tk) >= 0) hit++; });
    s += Math.min(3, hit) * 16;
    STORY_TERM_MAP.forEach((tm) => {
      if (!tm.re.test(b.name)) return;
      let k = 0; tm.kw.forEach((kw) => { if (seed.text.indexOf(kw) >= 0) k++; });
      if (k) s += Math.min(2, k) * 14;
    });
    return s;
  }
  function buildLocalStoryEdit(beats) {
    beats = beats && beats.length ? beats : [];
    if (!beats.length) return null;
    const all = collectEventSeeds();
    const keep = all.filter((s) => s.seg.keep);
    const excludedAuto = all.filter((s) => !s.seg.keep).map((s) => ({
      id: 'ex_' + uid(), mediaId: s.media.id, mediaName: s.media.name, start: s.seg.start, end: s.seg.end,
      dur: s.seg.dur || 0, reason: s.seg.exclude || 'static', label: EXCLUDE_LABEL[s.seg.exclude] || '제외 후보',
      score: s.seg.score || 0, signalReason: s.seg.signalReason || '', tags: (s.seg.tags || []).slice(), sharp: s.seg.sharp || 0, mediaIsVideo: !!s.media.isVideo
    }));
    const mediaOrder = new Map(); state.media.forEach((m, i) => mediaOrder.set(m.id, i));
    const cands = keep.map((x) => {
      const m = x.media;
      return {
        media: m, mediaId: m.id, mediaName: m.name, seg: x.seg, photo: !!x.photo,
        score: x.seg.score || 0,
        hot: (x.seg.audioPeak ? 1 : 0) + (x.seg.motionPeak ? 1 : 0) + (x.seg.sceneAtStart ? 1 : 0),
        calm: 1 - Math.min(1, x.seg.motionAvg || 0),
        text: storySeedText(m) + ' ' + ((x.seg.tags || []).map((t) => (SB_TAG[t] ? SB_TAG[t].l : t)).join(' ')),
        order: (mediaOrder.get(m.id) || 0) * 1000 + (x.seg.start || 0)
      };
    }).sort((a, b) => a.order - b.order);
    const nC = cands.length;
    if (!nC) return null;
    cands.forEach((c, i) => { c.rank = i; c.pos = nC > 1 ? i / (nC - 1) : 0.5; });
    const nB = beats.length;
    const totalCuts = Math.min(SB_MAX_STORY_EDIT_CUTS, nC);
    const wsum = beats.reduce((a, b) => a + (b.weight || 1), 0) || 1;
    const alloc = beats.map((b) => Math.max(1, Math.round(totalCuts * (b.weight || 1) / wsum)));
    let sumA = alloc.reduce((a, v) => a + v, 0);
    let guard = 0;
    while (sumA > totalCuts && guard++ < 100) {
      let bi = -1, bv = -1;
      alloc.forEach((v, i) => { if (v > 1 && v / (beats[i].weight || 1) > bv) { bv = v / (beats[i].weight || 1); bi = i; } });
      if (bi < 0) break; alloc[bi]--; sumA--;
    }
    while (sumA < totalCuts && guard++ < 200) {
      let bi = -1, bv = -1;
      alloc.forEach((v, i) => { const sc = (beats[i].weight || 1) / (v + 1); if (sc > bv) { bv = sc; bi = i; } });
      if (bi < 0) break; alloc[bi]++; sumA++;
    }
    beats.forEach((b) => { b._tokens = beatTokens(b.name); b._weak = false; });
    const remaining = new Set(cands);
    const picked = beats.map(() => []);
    let cursor = -1;
    beats.forEach((b, bi) => {
      const want = alloc[bi];
      if (!want) { b._weak = true; return; }
      const elig = cands.filter((c) => remaining.has(c) && c.rank > cursor);
      const pool = elig.slice();
      let shortage = elig.length < want;
      if (pool.length < want) {
        const back = cands.filter((c) => remaining.has(c) && pool.indexOf(c) < 0)
          .sort((a, b2) => beatAffinity(b, bi, b2, nB) - beatAffinity(b, bi, a, nB));
        while (pool.length < want && back.length) pool.push(back.shift());
      }
      pool.sort((a, b2) => beatAffinity(b, bi, b2, nB) - beatAffinity(b, bi, a, nB));
      const take = pool.slice(0, want).sort((a, b2) => a.rank - b2.rank);
      take.forEach((c) => { remaining.delete(c); picked[bi].push(c); });
      if (take.length) cursor = Math.max(cursor, take[take.length - 1].rank);
      if (shortage || take.length < want || take.length === 0) b._weak = true;
    });
    const items = [];
    beats.forEach((b, bi) => {
      const role = storyRoleFromBeat(b, bi, nB);
      const unit = b.unitSec || 2.2;
      picked[bi].forEach((c) => {
        const seg = c.seg; let want = unit;
        if (c.photo) want = clamp(unit * 1.05, 1.2, 3.4);
        const it = sbMakeItem(c.media, seg, role, c.photo ? want : Math.min(seg.dur || want, want), null);
        if (c.photo) { it.duration = round(clamp(want, 1.2, 3.4), 2); it.inTime = 0; }
        it.beatIndex = bi; it.source = 'local';
        it.reason = (seg.signalReason || '') + ' · 🗺 ' + (bi + 1) + '단계 「' + b.name + '」 ' + (b.weightLabel || '보통') + ' 비중으로 배치' + ((b._weak && picked[bi].length < alloc[bi]) ? ' (매칭 약함 — 이 단계 컷이 부족해요)' : '');
        items.push(it);
      });
    });
    if (!items.length) return null;
    const ordered = sbSortStory(items);
    const beatsOut = beats.map((b, i) => { const o = Object.assign({}, b, { alloc: alloc[i] }); delete o._tokens; delete o._weak; return o; });
    return {
      id: 'sb_' + uid(), mode: 'story', engine: 'local', engineNote: '스토리라인 맞춤 로컬 분석 (0원)',
      storyMode: true, storyBeats: finalizeStoryBeats(beatsOut, ordered),
      items: ordered, excluded: excludedAuto, createdAt: Date.now(),
      stats: { totalDur: round(ordered.reduce((a, it) => a + it.duration, 0), 1), keep: ordered.length, excluded: excludedAuto.length }
    };
  }

  function sbCardHTML(it, no) {
    const sb = state.storyboard;
    const storyMode = !!(sb && sb.storyBeats && sb.storyBeats.length);
    const media = getMedia(it.mediaId);
    const isVid = !!(media && media.isVideo);
    const range = isVid ? ((it.inTime.toFixed(1).length < 4 ? '0' : '') + it.inTime.toFixed(1) + 's → ' + ((it.inTime + it.duration).toFixed(1).length < 4 ? '0' : '') + (it.inTime + it.duration).toFixed(1) + 's') : '사진 (정지 이미지)';
    const tags = (it.tags || []).map((t) => SB_TAG[t] ? '<span class="sb-tag ' + SB_TAG[t].c + '">' + SB_TAG[t].e + ' ' + SB_TAG[t].l + '</span>' : '').join('');
    const q = (it.source === 'vision' && it.qualityScore != null) ? '<span class="sb-tag q' + (it.qualityScore <= 2 ? ' low' : '') + '">품질 ' + it.qualityScore + '/5' + (it.qualityScore <= 2 ? ' ⚠' : '') + '</span>' : '';
    const rec = (it.source === 'vision' && it.recommendedSec != null) ? '<span class="sb-tag rec">추천 ' + Number(it.recommendedSec).toFixed(1) + 's</span>' : '';
    const label = it.eventLabel ? '<span class="sb-tag ai">👁 ' + escHtml(it.eventLabel) + '</span>' : '';
    let beatTag = '', moveSel, beatNum = it.beatIndex != null ? it.beatIndex : 0;
    if (storyMode) {
      const bt = sb.storyBeats[beatNum] || {};
      beatTag = '<span class="sb-tag beat">🗺 스토리 ' + (beatNum + 1) + '단계: ' + escHtml(bt.name || '') + '</span>' + (bt.weak ? '<span class="sb-tag weak">⚠ 이 단계 컷이 부족해요</span>' : '');
      moveSel = '<select data-sb-beat="' + it.id + '" aria-label="스토리 단계 변경">' + sb.storyBeats.map((b, i) => '<option value="' + i + '"' + (i === beatNum ? ' selected' : '') + '>' + (i + 1) + '단계 · ' + escHtml(b.name) + '</option>').join('') + '</select>';
    } else {
      moveSel = '<select data-sb-arc="' + it.id + '" aria-label="아크 변경">' + ARC_LIST.map((a) => '<option value="' + a + '"' + (a === it.arc ? ' selected' : '') + '>' + ARC_LABEL[a] + '</option>').join('') + '</select>';
    }
    const obs = it.observed ? '<div class="sb-obs"><b>👁 화면 관찰</b> ' + escHtml(it.observed) + '</div>' : '';
    const cap = it.caption ? '<div class="sb-cap">💬 ' + highlightStars(it.caption) + '</div>' : '';
    const upTitle = storyMode ? '위로 이동 (다른 단계로도 이동)' : '아크 안에서 위로';
    const downTitle = storyMode ? '아래로 이동 (다른 단계로도 이동)' : '아크 안에서 아래로';
    return '<div class="sb-card" data-sb="' + it.id + '"' + (storyMode ? ' data-beat="' + beatNum + '"' : '') + '>' +
      '<div class="sb-card-top">' +
        (storyMode ? '<span class="sb-drag-handle" draggable="true" title="드래그해서 다른 단계·순서로 옮기기" aria-label="드래그 핸들">⋮⋮</span>' : '') +
        '<img class="sb-thumb" data-sb-thumb="' + it.id + '" alt="' + escHtml(it.mediaName || (media ? media.name : '')) + '" src="' + PLACEHOLDER_THUMB + '">' +
        '<div class="sb-info">' +
          '<div class="sb-title">' + (no ? '#' + no + ' · ' : '') + escHtml(it.mediaName || (media ? media.name : '소스')) + '</div>' +
          '<div class="sb-range">' + range + ' <span class="sb-dur">· ' + it.duration.toFixed(1) + '초</span></div>' +
          '<div class="sb-tags">' + beatTag + tags + q + rec + label + '</div>' +
        '</div>' +
        '<div class="sb-tools">' +
          '<button type="button" class="icon-btn sm" data-sb-act="up" title="' + upTitle + '" aria-label="위로 이동">↑</button>' +
          '<button type="button" class="icon-btn sm" data-sb-act="down" title="' + downTitle + '" aria-label="아래로 이동">↓</button>' +
        '</div>' +
      '</div>' +
      obs + cap +
      '<div class="sb-reason"><b>선정 이유</b> · ' + escHtml(it.reason || '') + '</div>' +
      '<div class="sb-ctrl-row">' + moveSel +
        '<button type="button" class="btn ghost sm sb-x" data-sb-act="exclude" title="이 컷을 스토리보드에서 빼고 제외 목록으로">🚫 제외</button>' +
        '<button type="button" class="btn ghost sm" data-sb-act="jump" title="타임라인에서 이 컷으로 이동">▶ 미리보기</button>' +
      '</div>' +
    '</div>';
  }
  function sbExcludedHTML(e) {
    return '<div class="sb-ex-item" data-sb-ex="' + e.id + '">' +
      '<span class="sb-ex-badge">🚫 ' + escHtml(e.label || EXCLUDE_LABEL[e.reason] || '제외') + '</span>' +
      '<span class="sb-ex-name">' + escHtml(e.mediaName || '') + '</span>' +
      (e.mediaIsVideo ? '<span class="sb-ex-range">' + e.start.toFixed(1) + 's → ' + e.end.toFixed(1) + 's (' + Number(e.dur || 0).toFixed(1) + '초)</span>' : '') +
      (e.signalReason ? '<span class="sb-ex-why">' + escHtml(e.signalReason) + '</span>' : '') +
      '<button type="button" class="btn soft sm" data-sb-act="restore" data-ex="' + e.id + '">↩ 복원</button>' +
      '</div>';
  }
  function hydrateSbThumbs() {
    if (state.playing || state.exporting || !state.storyboard) return;
    const items = state.storyboard.items || [];
    $$('#sbArcs .sb-thumb').forEach((img) => {
      const it = items.find((x) => x.id === img.dataset.sbThumb); if (!it) return;
      const media = getMedia(it.mediaId); if (!media) return;
      const t0 = media.isVideo ? (it.inTime + 0.05) : 0;
      const key = media.id + ':' + (media.isVideo ? Math.round(t0 * 10) : 0);
      if (thumbCache.has(key)) { img.src = thumbCache.get(key); return; }
      if (media.kind === 'sample' || !media.isVideo) { const url = makeThumbFromMedia(media, t0); thumbCache.set(key, url); img.src = url; }
      else {
        captureVideoThumb(media, t0, (url) => { if (url) { thumbCache.set(key, url); img.src = url; } });
      }
    });
  }
  function applyViewVisibility() {
    const sb = state.storyboard;
    const hasSb = !!(sb && sb.items && sb.items.length);
    // v0.9 탭 구조: 스토리보드 본문은 '스토리' 탭에, 컷 목록은 '컷 편집' 탭에 항상 표시
    const view = studioTab === 'cuts' ? 'cuts' : (studioTab === 'story' ? 'storyboard' : state.viewMode);
    $$('#viewSeg button').forEach((b) => { const on = b.dataset.view === view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    const sbBody = $('#sbBody'), sbEmpty = $('#sbEmpty');
    if (sbBody) sbBody.hidden = !hasSb;
    if (sbEmpty) sbEmpty.hidden = hasSb;
    const cutsSec = $('#secCuts'); if (cutsSec) cutsSec.hidden = false;
  }
  function setViewMode(view, silent) {
    state.viewMode = view === 'storyboard' ? 'storyboard' : 'cuts';
    lsSet(VIEW_MODE_LS, state.viewMode);
    if (!silent) setStudioTab(state.viewMode === 'storyboard' ? 'story' : 'cuts', { openSheet: studioIsMobile() });
    else applyViewVisibility();
  }
  function renderStoryboard() {
    const sb = state.storyboard;
    const body = $('#sbBody'), empty = $('#sbEmpty');
    if (!sb) {
      if (body) body.hidden = true;
      if (empty) empty.hidden = false;
      const sum0 = $('#sbSummary'); if (sum0) sum0.textContent = '아직 없음';
      applyViewVisibility();
      return;
    }
    const items = sb.items || [];
    const storyMode = !!(sb.storyBeats && sb.storyBeats.length);
    if (empty) empty.hidden = true;
    if (body) body.hidden = false;
    const sum = $('#sbSummary'); if (sum) sum.textContent = items.length + '컷 · ' + sb.stats.totalDur.toFixed(1) + '초 · ' + (storyMode ? ('🗺 스토리라인 ' + sb.storyBeats.length + '단계') : EDIT_MODES[sb.mode].name);
    const badge = $('#sbEngineBadge');
    if (badge) {
      if (storyMode) {
        badge.textContent = (sb.engine === 'vision' ? '👁 Gemini Vision 실제 프레임 분석' : '🖥 로컬 스토리라인 매칭 · 0원') + ' · 🗺 스토리라인 비트 배치' + (sb.engine === 'vision' ? ' + 로컬 신호' : ' (화면 내용 해석 없음)');
        badge.className = 'as-badge sb-engine-badge ' + (sb.engine === 'vision' ? 'vision' : 'local');
      } else if (sb.engine === 'vision') { badge.textContent = '👁 Gemini Vision 실제 프레임 분석 + 로컬 신호'; badge.className = 'as-badge sb-engine-badge vision'; }
      else { badge.textContent = '🖥 로컬 신호 분석 · 0원 (화면 내용 해석 없음)'; badge.className = 'as-badge sb-engine-badge local'; }
    }
    const meta = $('#sbMeta');
    if (meta) {
      meta.textContent = (storyMode ? ('편집 모드: 🗺 스토리라인 (' + sb.storyBeats.map((b) => b.name).join(' → ') + ')') : ('편집 모드: ' + EDIT_MODES[sb.mode].name)) + ' · 유지 ' + items.length + '컷 / 제외 ' + (sb.excluded || []).length + '개' +
        (sb.engine === 'vision' ? (' · 모델 ' + (sb.modelNote || sb.model) + ' · 프레임 ' + (sb.frameCount || 0) + '장 · 배치 ' + (sb.batchCount || 1) + '개(약 ' + (sb.payloadKb || 0) + 'KB) · 실제 화면 기반 사건명·이유·품질 점수 포함') : ' · 실제 픽셀·오디오 신호 기반');
    }
    const arcsEl = $('#sbArcs'); if (!arcsEl) return;
    const noMap = {}; items.forEach((it, i) => { noMap[it.id] = i + 1; });
    let html = '';
    if (storyMode) {
      sb.storyBeats.forEach((beat, bi) => {
        const list = items.filter((it) => (it.beatIndex != null ? it.beatIndex : 0) === bi);
        const dur = list.reduce((a, it) => a + it.duration, 0);
        const cls = storyRoleFromBeat(beat, bi, sb.storyBeats.length);
        html += '<div class="sb-arc beat ' + cls + (beat.weak ? ' weak' : '') + '" data-beat="' + bi + '">' +
          '<div class="sb-arc-head"><span>🗺 ' + (bi + 1) + '단계 · ' + escHtml(beat.name) + '</span>' +
          '<span class="sb-arc-count">' + list.length + '컷 · ' + dur.toFixed(1) + '초</span>' +
          '<span class="sb-arc-count">' + escHtml(beat.weightLabel || '보통') + ' · 목표 ' + Math.round((beat.share || 0) * 100) + '%</span>' +
          (beat.weak ? '<span class="sb-short">⚠ 이 단계 컷이 부족해요</span>' : '') + '</div>' +
          (list.length ? '<div class="sb-cards" data-beat-cards="' + bi + '">' + list.map((it) => sbCardHTML(it, noMap[it.id])).join('') + '</div>'
            : '<div class="sb-arc-empty">이 단계 컷이 부족해요 — 다른 단계의 컷을 여기로 드래그하거나 카드의 단계 선택·↑/↓로 옮겨 보세요.</div>') +
          '</div>';
      });
    } else {
      ARC_LIST.forEach((arc) => {
        const list = items.filter((it) => it.arc === arc);
        const dur = list.reduce((a, it) => a + it.duration, 0);
        html += '<div class="sb-arc ' + arc + '" data-arc="' + arc + '">' +
          '<div class="sb-arc-head"><span>' + ARC_LABEL[arc] + '</span><span class="sb-arc-count">' + list.length + '컷 · ' + dur.toFixed(1) + '초</span></div>' +
          (list.length ? '<div class="sb-cards">' + list.map((it) => sbCardHTML(it, noMap[it.id])).join('') + '</div>' :
            '<div class="sb-arc-empty">이 아크에 배치된 컷이 없어요 — 아래 제외 목록에서 복원하거나 컷 타임라인에서 옮길 수 있어요.</div>') +
          '</div>';
      });
    }
    arcsEl.innerHTML = html;
    const exWrap = $('#sbExcludedWrap'), exList = $('#sbExcludedList'), exSum = $('#sbExcludedSummary');
    const ex = sb.excluded || [];
    if (exWrap) {
      exWrap.hidden = !ex.length;
      if (ex.length) {
        const aiN = ex.filter((e) => e.reason === 'ai').length;
        if (exSum) exSum.textContent = '🚫 자동 제외된 구간 ' + ex.length + '개' + (aiN ? (' (AI 제외 추천 ' + aiN + '개 · 무음/흐림/정지/AI)') : ' (무음·흐림·정지 화면)') + ' — 펼쳐서 범위를 보고 [↩ 복원]할 수 있어요';
        if (exList) exList.innerHTML = ex.map(sbExcludedHTML).join('');
      }
    }
    hydrateSbThumbs();
    applyViewVisibility();
  }
  function sbTouch() {
    const sb = state.storyboard; if (!sb) return;
    const storyB = !!(sb.storyBeats && sb.storyBeats.length);
    sb.items = storyB ? sbSortStory(sb.items) : sbSortByArc(sb.items);
    if (storyB) refreshStoryBeatStats(sb);
    sb.stats = Object.assign({}, sb.stats, { totalDur: round(sb.items.reduce((a, it) => a + it.duration, 0), 1), keep: sb.items.length, excluded: sb.excluded.length });
    renderStoryboard();
    if (storyB) { History.mute(); try { syncStoryTimelineFromBoard(); } finally { History.unmute(); } renderStoryBeats(); }
    History.push('스토리보드 편집');
  }
  // 스토리보드 단계·순서 변경을 타임라인·전환·자막 싱크·미리보기에 즉시 반영
  function syncStoryTimelineFromBoard() {
    const sb = state.storyboard; if (!sb || !sb.storyBeats || !sb.storyBeats.length) return;
    if (!state.cuts.length || !state.cuts.some((c) => c.sbItemId)) return;
    const map = new Map();
    state.cuts.forEach((c) => { if (c.sbItemId) map.set(c.sbItemId, c); });
    if (!map.size) return;
    const ordered = [];
    sb.items.forEach((it) => {
      const c = map.get(it.id); if (!c) return; map.delete(it.id);
      const bi = it.beatIndex != null ? it.beatIndex : 0;
      const beat = sb.storyBeats[bi] || sb.storyBeats[0];
      if (beat) {
        c.basis = Object.assign({}, c.basis || { mode: 'storyboard' }, {
          mode: 'storyboard', storyBeat: bi + 1, storyBeatName: beat.name || '', storyBeatTotal: sb.storyBeats.length, beatWeak: !!beat.weak,
          storyRole: beat.roleHint || 'setup', arc: beat.roleHint || 'setup',
          role: beat.roleHint === 'hook' ? 'hook' : beat.roleHint === 'ending' ? 'outro' : beat.roleHint === 'highlight' ? 'climax' : 'body'
        });
      }
      if (it.transitionRec) c.transition = it.transitionRec;
      ordered.push(c);
    });
    map.forEach((c) => ordered.push(c));
    const sig = ordered.map((c) => c.id + ':' + ((c.basis && c.basis.storyBeat) || 0) + ':' + (c.basis && c.basis.beatWeak ? 1 : 0)).join('|');
    if (sig === state._storySig) return;
    state._storySig = sig;
    if (state.playing) pause();
    state.cuts = ordered;
    if (state.time > totalDuration()) state.time = totalDuration();
    state.lastCutKey = null;
    const scriptText = $('#scriptInput').value.trim();
    const lastAutoText = String(asState.lastText || '').trim();
    const isUserScript = !!scriptText && (!asState.has || asState.edited || scriptText !== lastAutoText);
    if (isUserScript) syncScriptToCuts({ silent: true });
    else if (asState.lastMode !== 'vision') generateLocalAutoScript({ auto: true, silent: true });
    renderCuts(); updateTimeline(); render(); updateTransport();
  }
  function sbRestore(exId) {
    const sb = state.storyboard; if (!sb) return;
    const i = (sb.excluded || []).findIndex((x) => x.id === exId); if (i < 0) return;
    const e = sb.excluded[i]; sb.excluded.splice(i, 1);
    const media = getMedia(e.mediaId);
    if (e._item) { sb.items.push(e._item); }
    else if (media) {
      const isVid = !!media.isVideo;
      const seg = { start: e.start, end: e.end, dur: e.dur || 0, peakT: (e.start + e.end) / 2, keep: true, tags: (e.tags && e.tags.length ? e.tags : (isVid ? ['visual'] : ['still'])), signalReason: e.signalReason || '', score: e.score || 50, sharp: e.sharp || 0 };
      const want = isVid ? clamp(e.dur || 1.0, 0.6, 4.0) : 2.4;
      const it = sbMakeItem(media, seg, 'setup', want, null);
      if (isVid) { it.inTime = round(e.start, 2); it.duration = round(clamp(want, 0.5, Math.max(0.5, e.dur || 0.5)), 2); }
      it.reason = (e.signalReason || (EXCLUDE_LABEL[e.reason] || '')) + ' · 제외 목록에서 직접 복원';
      if (sb.storyBeats && sb.storyBeats.length) it.beatIndex = Math.max(0, sb.storyBeats.length - 1);
      sb.items.push(it);
    }
    sbTouch(); toast('제외 목록에서 복원했어요');
  }
  function onStoryboardClick(e) {
    const btn = e.target.closest('[data-sb-act]'); if (!btn) return;
    const act = btn.dataset.sbAct;
    const sb = state.storyboard; if (!sb) return;
    if (act === 'restore') { sbRestore(btn.dataset.ex); return; }
    const card = btn.closest('.sb-card'); if (!card) return;
    const id = card.dataset.sb;
    const idx = sb.items.findIndex((x) => x.id === id); if (idx < 0) return;
    const it = sb.items[idx];
    const storyB = !!(sb.storyBeats && sb.storyBeats.length);
    if (act === 'exclude') {
      sb.items.splice(idx, 1);
      sb.excluded.unshift({ id: 'ex_' + uid(), mediaId: it.mediaId, mediaName: it.mediaName, start: it.inTime, end: round(it.inTime + it.duration, 2), dur: it.duration, reason: 'manual', label: EXCLUDE_LABEL.manual, signalReason: it.reason || '', mediaIsVideo: !!((getMedia(it.mediaId) || {}).isVideo), _item: it });
      sbTouch(); toast('스토리보드에서 제외했어요 — 아래 [🚫 자동 제외된 구간]에서 되돌릴 수 있어요');
    } else if (act === 'up' || act === 'down') {
      const dir = act === 'up' ? -1 : 1;
      if (storyB) {
        const j = idx + dir;
        if (j < 0 || j >= sb.items.length) { toast(act === 'up' ? '이미 맨 위 단계의 첫 컷이에요' : '이미 맨 아래 단계의 마지막 컷이에요'); return; }
        const other = sb.items[j];
        const oldBeat = it.beatIndex != null ? it.beatIndex : 0;
        const newBeat = other.beatIndex != null ? other.beatIndex : 0;
        sb.items[j] = it; sb.items[idx] = other;
        it.beatIndex = newBeat; other.beatIndex = oldBeat;
        if (newBeat !== oldBeat) {
          it.reason = (it.reason || '').replace(/ · 스토리 단계 변경\(직접\)$/, '') + ' · 스토리 단계 변경(직접)';
          other.reason = (other.reason || '').replace(/ · 스토리 단계 변경\(직접\)$/, '') + ' · 스토리 단계 변경(직접)';
        }
        sbTouch();
        if (newBeat !== oldBeat) toast('컷을 ' + (newBeat + 1) + '단계 「' + (sb.storyBeats[newBeat] ? sb.storyBeats[newBeat].name : '') + '」로 옮겼어요 — 전환·자막 싱크·미리보기에 반영');
        return;
      }
      let j = idx + dir;
      while (j >= 0 && j < sb.items.length && sb.items[j].arc !== it.arc) j += dir;
      if (j < 0 || j >= sb.items.length) { toast(act === 'up' ? '이미 이 아크의 맨 위예요' : '이미 이 아크의 맨 아래예요'); return; }
      const tmp = sb.items[j]; sb.items[j] = sb.items[idx]; sb.items[idx] = tmp;
      sbTouch();
    } else if (act === 'jump') {
      const ci = state.cuts.findIndex((c) => c.sbItemId === it.id);
      if (ci < 0) { toast('먼저 [이 스토리보드로 타임라인 적용]을 누르거나, 바로 반영이 켜져 있는지 확인해 주세요'); return; }
      seekTo(cutStart(ci)); toast('타임라인 #' + (ci + 1) + ' 컷으로 이동했어요');
    }
  }
  function onStoryboardChange(e) {
    const sb = state.storyboard; if (!sb) return;
    const bSel = e.target.closest('[data-sb-beat]');
    if (bSel) {
      const it = sb.items.find((x) => x.id === bSel.dataset.sbBeat); if (!it) return;
      const ni = parseInt(bSel.value, 10);
      if (!(ni >= 0 && ni < (sb.storyBeats || []).length)) return;
      const old = it.beatIndex != null ? it.beatIndex : 0;
      if (ni === old) return;
      it.beatIndex = ni;
      it.reason = (it.reason || '').replace(/ · 스토리 단계 변경\(직접\)$/, '') + ' · 스토리 단계 변경(직접)';
      sbTouch();
      toast('컷을 ' + (ni + 1) + '단계 「' + sb.storyBeats[ni].name + '」로 옮겼어요 — 전환·자막 싱크·미리보기에 반영');
      return;
    }
    const sel = e.target.closest('[data-sb-arc]'); if (!sel) return;
    const it = sb.items.find((x) => x.id === sel.dataset.sbArc); if (!it) return;
    if (!ARC_LIST.includes(sel.value)) return;
    it.arc = sel.value;
    it.reason = (it.reason || '').replace(/ · 아크 변경\(직접\)$/, '') + ' · 아크 변경(직접)';
    sbTouch();
    toast('아크를 「' + ARC_NAME[sel.value] + '」로 옮겼어요');
  }
  // ---- 스토리보드 카드 드래그앤드롭 (다른 단계로 이동 / 같은 단계 안 순서 변경) ----
  let sbDragId = null;
  function clearSbDropMarks() { $$('#secStoryboard .sb-card.drop-before, #secStoryboard .sb-card.drop-after, #secStoryboard .sb-arc.drop-here').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-here')); }
  function onSbDragStart(e) {
    const sb = state.storyboard; if (!sb || !(sb.storyBeats && sb.storyBeats.length)) return;
    if (!e.target.closest || !e.target.closest('.sb-drag-handle')) return;
    const card = e.target.closest('.sb-card'); if (!card) return;
    sbDragId = card.dataset.sb;
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', sbDragId); } catch (err) { }
    setTimeout(() => { try { card.classList.add('dragging'); } catch (err) { } }, 0);
  }
  function onSbDragOver(e) {
    if (!sbDragId) return;
    const card = e.target.closest && e.target.closest('.sb-card');
    const arc = e.target.closest && e.target.closest('.sb-arc[data-beat]');
    if (!card && !arc) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (err) { }
    clearSbDropMarks();
    if (card && card.dataset.sb !== sbDragId) {
      const r = card.getBoundingClientRect();
      card.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
    } else if (arc) arc.classList.add('drop-here');
  }
  function onSbDrop(e) {
    if (!sbDragId) return;
    const sb = state.storyboard; if (!sb) { sbDragId = null; return; }
    const card = e.target.closest && e.target.closest('.sb-card');
    const arc = e.target.closest && e.target.closest('.sb-arc[data-beat]');
    if (!card && !arc) return;
    e.preventDefault();
    const dragId = sbDragId; sbDragId = null;
    const it = sb.items.find((x) => x.id === dragId); if (!it) return;
    const fromIdx = sb.items.indexOf(it);
    const oldBeat = it.beatIndex != null ? it.beatIndex : 0;
    let targetBeat = oldBeat, insertIdx = fromIdx;
    if (card && card.dataset.sb !== dragId) {
      const target = sb.items.find((x) => x.id === card.dataset.sb); if (!target) return;
      targetBeat = target.beatIndex != null ? target.beatIndex : 0;
      const r = card.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      sb.items.splice(fromIdx, 1);
      const tIdx = sb.items.indexOf(target);
      insertIdx = before ? tIdx : tIdx + 1;
    } else if (arc && (!card || card.dataset.sb === dragId)) {
      targetBeat = parseInt(arc.dataset.beat, 10); if (isNaN(targetBeat)) return;
      sb.items.splice(fromIdx, 1);
      insertIdx = sb.items.length;
    } else return;
    it.beatIndex = targetBeat;
    if (targetBeat !== oldBeat) it.reason = (it.reason || '').replace(/ · 스토리 단계 변경\(직접\)$/, '') + ' · 스토리 단계 변경(직접)';
    sb.items.splice(clamp(insertIdx, 0, sb.items.length), 0, it);
    clearSbDropMarks();
    $$('#secStoryboard .sb-card.dragging').forEach((c) => c.classList.remove('dragging'));
    sbTouch();
    toast(targetBeat !== oldBeat ? ('컷을 ' + (targetBeat + 1) + '단계 「' + (sb.storyBeats[targetBeat] ? sb.storyBeats[targetBeat].name : '') + '」로 옮겼어요 — 전환·자막 싱크·미리보기에 반영') : '같은 단계 안에서 순서를 바꿨어요');
  }
  function onSbDragEnd() { sbDragId = null; clearSbDropMarks(); $$('#secStoryboard .sb-card.dragging').forEach((c) => c.classList.remove('dragging')); }

  // ============================================================
  //  원클릭: 🎬 영상 정밀 분석 & 스토리보드 짜기
  // ============================================================
  async function runStoryboardEngine(opts) {
    opts = opts || {};
    if (!state.media.length) { toast('먼저 샘플 프로젝트를 불러오거나 영상·사진을 올려 주세요'); return null; }
    if (state.exporting) return null;
    pause();
    History.mute();
    const btn = $('#engineRunBtn'); const idle = '🎬 영상 정밀 분석 & 스토리보드 짜기';
    if (btn) { btn.disabled = true; btn.textContent = '🧠 영상 정밀 분석 중…'; }
    const logEl = $('#engineLog'); if (logEl) logEl.innerHTML = '';
    const logEach = (msg, cls) => { if (!logEl) return; const d = document.createElement('div'); d.className = 'line ' + (cls || ''); d.textContent = msg; logEl.appendChild(d); };
    const now = () => ((window.performance && performance.now) ? performance.now() : Date.now());
    const t0 = now();
    engineStatus('', 'hidden');
    try {
      logEach('🎬 편집 모드 「' + EDIT_MODES[state.editMode].name + '」 · 소스 ' + state.media.length + '개');
      await wait(40);
      const vids = state.media.filter((m) => m.isVideo);
      let vi = 0;
      for (const m of state.media) {
        if (m.isVideo) {
          vi++;
          if (btn) btn.textContent = '🔎 이벤트 분석 중… ' + vi + '/' + vids.length;
          logEach('🔎 「' + m.name + '」 ' + m.duration.toFixed(1) + '초 훑는 중… (장면 전환·움직임·선명도' + (m.kind === 'video' ? '·오디오 RMS' : '') + ')');
          await wait(16);
          const ea = await analyzeMediaEvents(m);
          logEach('✓ 「' + m.name + '」 이벤트 ' + ea.stats.eventCount + '개 · 서브클립 ' + ea.stats.segCount + '개 (유지 ' + ea.stats.keepCount + ' · 제외 후보 ' + ea.stats.excludeCount + ') · ' + ea.audioNote, 'done');
          renderSourceCards();
        } else {
          analyzeImageEvents(m);
        }
        await wait(0);
      }
      renderSourceCards();
      for (const m of state.media) if (!m.isVideo && !m.eventAnalysis) analyzeImageEvents(m);
      logEach('🧩 「' + EDIT_MODES[state.editMode].name + '」 모드로 스토리보드 설계 중…');
      await wait(30);
      const sbLocal = buildLocalStoryboard(state.editMode);
      state.storyboard = sbLocal; state._storySig = null;
      renderStoryboard();
      logEach('✓ 로컬 스토리보드: ' + sbLocal.items.length + '컷 · ' + sbLocal.stats.totalDur.toFixed(1) + '초 · 자동 제외 ' + sbLocal.excluded.length + '개 (실제 신호 기반 · 0원)', 'done');
      let finalSb = sbLocal;
      const key = activeGeminiKey();
      if (key) {
        logEach('👁 Gemini Vision으로 이벤트 후보 키프레임 심층 분석 중…');
        if (btn) btn.textContent = '👁 Gemini Vision 분석 중…';
        try {
          const vsb = await generateVisionStoryboard({ onProgress: (msg) => { if (btn) btn.textContent = msg; engineStatus(msg, 'soft'); } });
          if (vsb && vsb.items.length) {
            finalSb = vsb; state.storyboard = vsb; renderStoryboard();
            logEach('✓ Gemini Vision 스토리보드: ' + vsb.items.length + '컷 · AI 제외 추천 ' + vsb.excluded.filter((e) => e.reason === 'ai').length + '개 · 프레임 ' + vsb.frameCount + '장 · 배치 ' + vsb.batchCount + '개 · 모델 ' + vsb.modelNote + ' · ' + vsb.elapsedSec + '초', 'done');
            engineStatus('✓ 실제 이벤트 후보 프레임 ' + vsb.frameCount + '장을 Gemini Vision(' + vsb.modelNote + ')이 읽어 맥락 스토리보드를 만들었어요 (' + ((now() - t0) / 1000).toFixed(1) + '초 · 배치 ' + vsb.batchCount + '개 · 약 ' + vsb.payloadKb + 'KB)' + (vsb.lowCount ? ' · ⚠ 저품질 컷(2점 이하) ' + vsb.lowCount + '개' : '') + (vsb.batchErr ? ' · ⚠ 일부 배치 실패(' + vsb.batchErr + ')' : '') + (vsb.missing ? ' · 후보 ' + vsb.missing + '개 응답 누락' : ''), 'ok');
          } else {
            engineStatus('ℹ Gemini Vision이 유지할 컷을 찾지 못해 로컬 신호 스토리보드를 그대로 사용합니다.', 'soft');
            logEach('ℹ Gemini 응답에서 유지할 컷이 없어 로컬 스토리보드를 유지했어요.', 'warn');
          }
        } catch (err) {
          console.warn('Gemini Vision 스토리보드 실패:', { kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
          const info = geminiErrorInfo(err);
          const triedNote = (err && err._triedModels && err._triedModels.length > 1) ? (' (자동 폴백 시도: ' + err._triedModels.join(' → ') + ')') : '';
          const detail = info.detail ? (' · ' + String(info.detail).slice(0, 160)) : '';
          logEach('⚠ Gemini Vision 분석 실패: ' + info.short + triedNote + ' — 로컬 신호 스토리보드를 유지했어요.', 'warn');
          engineStatus('⚠ Gemini Vision 분석은 실패했지만 로컬 신호 스토리보드(0원)는 정상입니다 — ' + info.short + detail + triedNote, 'err');
        }
      } else {
        engineStatus('🖥 로컬 모드(0원): 실제 픽셀·오디오 신호(장면 전환·움직임·소리 RMS·선명도)로 스토리보드를 설계했어요. 이 모드에서는 화면 속 사물·행동을 해석하지 않습니다 — Gemini 키를 넣으면 실제 프레임 내용까지 읽어 맥락을 더해요.', 'soft');
      }
      const autoEl = $('#sbAutoApply');
      const autoApply = (autoEl ? !!autoEl.checked : true) || !!opts.autoApply;
      if (autoApply && finalSb.items.length) {
        await applyStoryboardToTimeline({ silent: true, fromEngine: true });
        logEach('🎞 스토리보드를 타임라인에 자동 반영했어요 (' + state.cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초)', 'done');
      }
      setViewMode('storyboard', true);
      toast('🎬 스토리보드 완성 — ' + finalSb.items.length + '컷 · ' + finalSb.stats.totalDur.toFixed(1) + '초 (' + (finalSb.engine === 'vision' ? 'Gemini Vision + 로컬 신호' : '로컬 신호') + ')');
      return finalSb;
    } catch (err) {
      console.error(err);
      logEach('⚠ 분석 중 오류: ' + (err && err.message ? err.message : err), 'warn');
      toast('분석 중 문제가 생겼어요. 다시 시도해 주세요.');
      return null;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = idle; }
      History.unmute(); History.push('영상 정밀 분석 & 스토리보드');
    }
  }

  // ============================================================
  //  v0.6 — 🗺 스토리라인 우선 편집: 이 흐름에 맞춰 컷편집
  //  로컬 무료 매칭(시각·오디오·파일명·시간 순서) → Gemini 키가 있으면 프레임을 보고 단계·자막·전환 결정(실패 시 로컬 유지)
  // ============================================================
  async function runStorylineEdit(opts) {
    opts = opts || {};
    if (state.exporting) return null;
    const logEl = $('#storyLog'); if (logEl) logEl.innerHTML = '';
    const logEach = (msg, cls) => { if (!logEl) return; const d = document.createElement('div'); d.className = 'line ' + (cls || ''); d.textContent = msg; logEl.appendChild(d); };
    const status = (msg, kind) => {
      const el = $('#storyStatus'); if (!el) return;
      if (!msg) { el.hidden = true; el.textContent = ''; el.className = 'notice'; return; }
      el.hidden = false; el.className = 'notice ' + (kind || 'soft'); el.textContent = msg;
    };
    status('', 'hidden');
    const beats = syncStoryBeatsFromInput();
    renderStoryBeats();
    if (!beats.length) {
      toast('먼저 위 칸에 원하는 흐름을 적거나 스토리 템플릿을 골라 주세요');
      status('스토리라인이 비어 있어요. 예) 도착·설렘 → 먹방 하이라이트 → 예상 밖 해프닝 → 또 가고 싶은 마무리 — 또는 위 스토리 템플릿을 1클릭으로 골라 보세요.', 'soft');
      const ta = $('#storyInput'); if (ta) { try { ta.focus(); } catch (e) { } }
      return null;
    }
    if (!state.media.length) {
      toast('먼저 샘플 프로젝트를 불러오거나 영상·사진을 올려 주세요 (2. 소스 가져오기)');
      status('소스가 없어요. 아래 2. 소스 가져오기에서 샘플 프로젝트를 불러오거나 영상·사진을 올린 뒤 다시 눌러 주세요.', 'err');
      return null;
    }
    pause();
    History.mute();
    const btn = $('#storyEditBtn'); const idle = '✨ 이 흐름에 맞춰 컷편집';
    if (btn) { btn.disabled = true; btn.textContent = '🗺 스토리라인 분석 중…'; }
    const now = () => ((window.performance && performance.now) ? performance.now() : Date.now());
    const t0 = now();
    try {
      logEach('🗺 스토리라인 ' + beats.length + '단계: ' + beats.map((b) => b.name).join(' → '));
      await wait(40);
      const vids = state.media.filter((m) => m.isVideo);
      let vi = 0;
      for (const m of state.media) {
        if (m.isVideo) {
          if (!m.eventAnalysis) {
            vi++;
            if (btn) btn.textContent = '🔎 이벤트 분석 중… ' + vi + '/' + vids.length;
            logEach('🔎 「' + m.name + '」 ' + m.duration.toFixed(1) + '초 훑는 중… (장면 전환·움직임·선명도' + (m.kind === 'video' ? '·오디오 RMS' : '') + ')');
            await wait(16);
            const ea = await analyzeMediaEvents(m);
            logEach('✓ 「' + m.name + '」 서브클립 ' + ea.stats.segCount + '개 (유지 ' + ea.stats.keepCount + ' · 제외 후보 ' + ea.stats.excludeCount + ')', 'done');
            renderSourceCards();
          }
        } else if (!m.eventAnalysis) { analyzeImageEvents(m); }
        await wait(0);
      }
      renderSourceCards();
      logEach('🧩 스토리 ' + beats.length + '단계에 맞춰 컷을 매칭하는 중… (시각·오디오 신호 · 파일명 · 시간 순서)');
      await wait(30);
      const sbLocal = buildLocalStoryEdit(beats);
      if (!sbLocal || !sbLocal.items.length) {
        status('분석 결과 흐름에 배치할 수 있는 컷이 없어요. 제외 후보(무음·흐림·정지)가 많다면 다른 소스를 올려 보세요.', 'err');
        logEach('⚠ 배치할 컷 후보가 없어요.', 'warn');
        return null;
      }
      state.storyboard = sbLocal; renderStoryboard(); renderStoryBeats();
      logEach('✓ 로컬 스토리라인 매칭: ' + sbLocal.items.length + '컷 · ' + sbLocal.stats.totalDur.toFixed(1) + '초 — ' + sbLocal.storyBeats.map((b, i) => (i + 1) + '단계 ' + b.name + ' ' + b.count + '컷' + (b.weak ? '⚠부족' : '')).join(' · '), 'done');
      let finalSb = sbLocal;
      const key = activeGeminiKey();
      if (key) {
        logEach('👁 Gemini Vision으로 실제 프레임을 보고 스토리 단계·자막·전환을 정하는 중…');
        if (btn) btn.textContent = '👁 Gemini Vision 스토리 분석 중…';
        try {
          const vsb = await generateVisionStoryboard({ storyBeats: beats, onProgress: (msg) => { if (btn) btn.textContent = msg; } });
          if (vsb && vsb.items.length) {
            finalSb = vsb; state.storyboard = vsb; renderStoryboard(); renderStoryBeats();
            logEach('✓ Gemini Vision 스토리라인: ' + vsb.items.length + '컷 · 프레임 ' + vsb.frameCount + '장 · 배치 ' + vsb.batchCount + '개 · 모델 ' + vsb.modelNote + ' · ' + vsb.elapsedSec + '초', 'done');
          } else {
            logEach('ℹ Gemini가 유지할 컷을 찾지 못해 로컬 스토리라인을 그대로 사용합니다.', 'warn');
          }
        } catch (err) {
          console.warn('Gemini Vision 스토리라인 실패:', { kind: err && err.kind, http: err && err.http, status: err && err.status, tried: err && err._triedModels });
          const info = geminiErrorInfo(err);
          const triedNote = (err && err._triedModels && err._triedModels.length > 1) ? (' (자동 폴백 시도: ' + err._triedModels.join(' → ') + ')') : '';
          logEach('⚠ Gemini Vision 분석 실패: ' + info.short + triedNote + ' — 로컬 스토리라인을 유지했어요.', 'warn');
        }
      }
      const autoEl = $('#storyAutoApply');
      const autoApply = (autoEl ? !!autoEl.checked : true) || !!opts.autoApply;
      if (autoApply && finalSb.items.length) {
        await applyStoryboardToTimeline({ silent: true, fromStory: true });
        logEach('🎞 흐름에 맞춰 타임라인에 반영했어요 (' + state.cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초)', 'done');
      }
      setViewMode('storyboard', true);
      refreshStoryBeatStats(finalSb); renderStoryBeats();
      const weakBeats = finalSb.storyBeats.filter((b) => b.weak);
      const summary = finalSb.storyBeats.map((b, i) => (i + 1) + '단계 ' + b.name + ' ' + b.count + '컷(' + Number(b.dur || 0).toFixed(1) + '초)').join(' · ');
      status('✓ 「' + finalSb.storyBeats.map((b) => b.name).join(' → ') + '」 흐름으로 ' + finalSb.items.length + '컷 · ' + finalSb.stats.totalDur.toFixed(1) + '초를 배치했어요 (' + (finalSb.engine === 'vision' ? 'Gemini Vision + 로컬 신호' : '로컬 신호 · 0원') + ', ' + ((now() - t0) / 1000).toFixed(1) + '초). ' + summary +
        (weakBeats.length ? ' — ⚠ 이 단계 컷이 부족해요: ' + weakBeats.map((b) => (finalSb.storyBeats.indexOf(b) + 1) + '단계 ' + b.name).join(', ') + ' (스토리보드에서 다른 단계의 컷을 드래그하거나 단계 선택·↑/↓로 옮겨 보세요)' : ''), weakBeats.length ? 'soft' : 'ok');
      toast('🗺 스토리라인 맞춤 컷편집 완료 — ' + finalSb.items.length + '컷 · ' + finalSb.stats.totalDur.toFixed(1) + '초');
      return finalSb;
    } catch (err) {
      console.error(err);
      logEach('⚠ 스토리라인 편집 중 오류: ' + (err && err.message ? err.message : err), 'warn');
      status('스토리라인 편집 중 문제가 생겼어요. 다시 시도해 주세요.', 'err');
      return null;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = idle; }
      History.unmute(); History.push('스토리라인 컷편집');
    }
  }

  // ============================================================
  //  Timeline bar & transport
  // ============================================================
  let isScrubbing = false;
  // ---- v0.9 스튜디오 타임라인: 눈금자 · 썸네일 클립 트랙 · 전환 배지 · 자막 트랙 · 플레이헤드 ----
  function tlIsMobile() { return !!((window.innerWidth || 1200) <= 900); }
  function tlComputePps(total) {
    const sc = $('#tlScroll');
    const w = (sc && sc.clientWidth) ? sc.clientWidth : 0;
    if (!total) return 40;
    const avail = Math.max(120, (w || (tlIsMobile() ? 375 : 1200)) - 28);
    if (tlIsMobile()) return Math.max(46, avail / total);
    return clamp(avail / total, 24, 120);
  }
  function updateTimeline() {
    const bar = $('#timelineBar'); const ruler = $('#tlRuler'); const subTrack = $('#tlSubTrack'); const ph = $('#tlPlayhead'); const content = $('#tlContent');
    if (!bar) return;
    const cuts = state.cuts; const total = totalDuration();
    if (!cuts.length) {
      tlPps = 40; selectedCutIdx = -1;
      bar.style.width = ''; bar.innerHTML = '<div class="timeline-empty">타임라인 — 샘플을 불러오고 자동 컷편집을 실행하면 여기에 컷이 표시됩니다</div>';
      if (ruler) { ruler.innerHTML = ''; ruler.style.width = ''; }
      if (subTrack) { subTrack.innerHTML = ''; subTrack.style.width = ''; }
      if (content) content.style.width = '';
      if (ph) ph.hidden = true;
      updateTlToolbar();
      return;
    }
    if (selectedCutIdx >= cuts.length) selectedCutIdx = cuts.length - 1;
    tlPps = tlComputePps(total);
    const contentW = Math.max(60, total * tlPps);
    if (content) content.style.width = contentW + 'px';
    // 1) 시간 눈금자
    if (ruler) {
      ruler.style.width = contentW + 'px';
      let step = 30;
      for (const cand of [0.5, 1, 2, 5, 10, 30]) { if ((total / cand) <= 26) { step = cand; break; } }
      let rh = '';
      for (let t = 0; t <= total + 1e-6; t += step) {
        const mm = Math.floor(t / 60); const ss = Math.floor(t % 60);
        const lbl = t >= 60 ? (mm + ':' + (ss < 10 ? '0' : '') + ss) : (t.toFixed(step < 1 ? 1 : 0) + 's');
        rh += '<span class="tl-tick" style="left:' + (t * tlPps).toFixed(1) + 'px">' + lbl + '</span>';
      }
      ruler.innerHTML = rh;
    }
    // 2) 클립 트랙 (썸네일 스트립 + 번호·길이 + 경계 전환 배지)
    bar.style.width = contentW + 'px';
    let bh = '';
    cuts.forEach((c, i) => {
      const m = getMedia(c.mediaId);
      const w = Math.max(18, c.duration * tlPps);
      const isVid = !!(m && m.isVideo);
      const nm = m ? m.name : '삭제된 소스';
      const subTxt = stripStars(c.text || '');
      bh += '<button type="button" class="tl-seg tl-clip' + (isVid ? ' vid' : ' pic') + (i === selectedCutIdx ? ' sel' : '') + '" data-idx="' + i + '" style="width:' + w.toFixed(1) + 'px" title="#' + (i + 1) + ' · ' + c.duration.toFixed(1) + '초 · ' + escHtml(nm) + (subTxt ? ' · ' + escHtml(subTxt) : '') + '">' +
        '<span class="tl-clip-thumb" data-idx="' + i + '" aria-hidden="true"></span>' +
        '<span class="tl-clip-no">#' + (i + 1) + '</span>' +
        '<span class="tl-clip-dur">' + c.duration.toFixed(1) + 's</span>' +
        '</button>';
      if (i > 0) {
        const tr = resolveTransition(i);
        const tx = (cutStart(i) * tlPps).toFixed(1);
        const tlabel = (TRANS_LABEL[tr.type] || tr.type) + (tr.auto ? ' (자동)' : '') + ' · ' + Number(tr.dur || 0).toFixed(2) + '초';
        bh += '<span class="tl-trans' + (tr.type === 'cut' ? ' hard' : '') + '" style="left:' + tx + 'px" title="전환: ' + escHtml(tlabel) + '">' + (TRANS_ICON[tr.type] || '✨') + '</span>';
      }
    });
    bar.innerHTML = bh;
    // 3) 자막 트랙
    if (subTrack) {
      subTrack.style.width = contentW + 'px';
      let sh = '';
      cuts.forEach((c, i) => {
        const txt = stripStars(c.text || '').trim();
        if (!txt) return;
        const left = cutStart(i) * tlPps;
        const w = Math.max(10, c.duration * tlPps - 2);
        sh += '<div class="tl-sub' + (i === selectedCutIdx ? ' sel' : '') + '" data-idx="' + i + '" style="left:' + left.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px" title="#' + (i + 1) + ' 자막 · ' + escHtml(txt) + '">' + escHtml(txt) + '</div>';
      });
      subTrack.innerHTML = sh;
    }
    if (ph) ph.hidden = false;
    hydrateTimelineThumbs();
    updateTimelinePlayhead();
    updateTlToolbar();
  }
  function hydrateTimelineThumbs() {
    if (state.playing || state.exporting) return;
    if (!document.querySelectorAll) return;
    $$('#timelineBar .tl-clip-thumb').forEach((el) => {
      if (el.dataset.ready === '1') return;
      const idx = +el.dataset.idx; const cut = state.cuts[idx]; if (!cut) return;
      const media = getMedia(cut.mediaId); if (!media) { el.dataset.ready = '1'; return; }
      const t0 = media.isVideo ? (cut.inTime + 0.05) : 0;
      const key = media.id + ':' + (media.isVideo ? Math.round(t0 * 10) : 0);
      const apply = (url) => { if (url) { el.style.backgroundImage = 'url("' + url + '")'; el.dataset.ready = '1'; } };
      if (thumbCache.has(key)) { apply(thumbCache.get(key)); return; }
      if (media.kind === 'sample' || !media.isVideo) {
        const url = makeThumbFromMedia(media, t0); thumbCache.set(key, url); apply(url);
      } else if (media.el) {
        el.dataset.ready = 'pending';
        captureVideoThumb(media, t0, (url) => { if (url) { thumbCache.set(key, url); apply(url); } else { el.dataset.ready = '0'; } });
      }
    });
  }
  function updateTimelinePlayhead() {
    const ph = $('#tlPlayhead'); const total = totalDuration(); if (!ph) return;
    if (!total) { ph.hidden = true; return; }
    ph.hidden = false;
    ph.style.left = (clamp(state.time, 0, total) * tlPps).toFixed(1) + 'px';
    const idx = findCutIndexAt(state.time);
    $$('#timelineBar .tl-seg').forEach((s) => s.classList.toggle('active', +s.dataset.idx === idx));
  }
  function updateTlToolbar() {
    const cuts = state.cuts; const n = cuts.length;
    const cur = (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : -1;
    const lbl = $('#tlSelLabel');
    if (lbl) lbl.textContent = cur >= 0 ? ('선택 컷 #' + (cur + 1)) : (n ? (studioIsMobile() ? '선택 없음' : '선택 컷 — 클립을 클릭하세요') : '컷 없음');
    $$('#tlToolbar [data-tl-act]').forEach((b) => {
      const a = b.dataset.tlAct;
      b.disabled = cur < 0 || ((a === 'left' && cur === 0) || (a === 'right' && cur === n - 1));
    });
    const sel = $('#tlTransSel');
    if (sel) {
      if (sel.dataset.filled !== '1') { sel.innerHTML = optionsHtml(TRANS_LABEL, 'auto'); sel.dataset.filled = '1'; }
      sel.disabled = cur < 0;
      if (cur >= 0) sel.value = normTransType(cuts[cur].transition) || 'auto';
    }
    const ab = $('#tlAutoCutBtn'); if (ab) ab.disabled = !state.media.length;
    $$('#tlSubTrack .tl-sub').forEach((el) => el.classList.toggle('sel', +el.dataset.idx === cur));
  }
  function selectCut(idx, opts) {
    opts = opts || {};
    const n = state.cuts.length; if (!n) { selectedCutIdx = -1; updateTlToolbar(); return; }
    selectedCutIdx = clamp(idx, 0, n - 1);
    $$('#timelineBar .tl-seg').forEach((s) => s.classList.toggle('sel', +s.dataset.idx === selectedCutIdx));
    $$('#cutList .cut-card').forEach((c) => c.classList.toggle('sel', +c.dataset.idx === selectedCutIdx));
    updateTlToolbar();
    try { syncCutAudioUI(); } catch (e) { }
    try { syncGradeUI(); } catch (e) { }
    try { syncFramingUI(); } catch (e) { }
    if (opts.seek) seekTo(cutStart(selectedCutIdx) + 0.001);
    if (opts.scroll) {
      const sc = $('#tlScroll');
      if (sc && sc.scrollWidth > sc.clientWidth + 4) {
        const left = cutStart(selectedCutIdx) * tlPps;
        if (left < sc.scrollLeft || left + 40 > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = Math.max(0, left - sc.clientWidth * 0.3);
      }
      const card = document.querySelector('#cutList .cut-card[data-idx="' + selectedCutIdx + '"]');
      if (card && card.scrollIntoView) { try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { } }
    }
  }
  function updateActiveCard(idx) {
    $$('#cutList .cut-card').forEach((c) => c.classList.toggle('active', +c.dataset.idx === idx));
  }
  function updateTransport() {
    const total = totalDuration();
    if (!isScrubbing) { const sc = $('#scrubber'); sc.max = Math.max(0.01, total); sc.value = state.time; }
    $('#timeLabel').textContent = fmtTime(state.time) + ' / ' + fmtTime(total);
    $('#playBtn').textContent = state.playing ? '❚❚' : '▶';
    const idx = findCutIndexAt(state.time);
    const lbl = $('#cutNowLabel');
    if (idx < 0) lbl.textContent = '컷 없음';
    else {
      const c = state.cuts[idx]; const txt = stripStars(c.text || '');
      lbl.textContent = '컷 #' + (idx + 1) + (txt ? ' · ' + txt.slice(0, 16) : '');
      updateActiveCard(idx);
    }
    const ph = $('#tlPlayhead'); if (ph && total) ph.style.left = (clamp(state.time, 0, total) * tlPps).toFixed(1) + 'px';
    $$('#timelineBar .tl-seg').forEach((s) => s.classList.toggle('active', +s.dataset.idx === idx));
    // 모바일: 재생 중 플레이헤드가 화면 밖으로 나가면 가로 스크롤이 따라 이동
    if (state.playing && total) {
      const sc = $('#tlScroll');
      if (sc && sc.scrollWidth > sc.clientWidth + 4) {
        const x = state.time * tlPps;
        if (x < sc.scrollLeft + 8 || x > sc.scrollLeft + sc.clientWidth - 20) sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.35);
      }
    }
  }

  // ---- v0.9 스튜디오 탭 · 모바일 시트 · 모달 · 타임라인 도구 ----
  function studioIsMobile() { return !!((window.innerWidth || 1200) <= 900); }
  function syncMobileTabs() {
    // v0.9.1 — 모바일 하단 탭 하이라이트는 시트가 실제로 열려 있을 때만(닫히면 모든 탭 불 꺼짐). 데스크톱 탭은 좌측 레일이 담당
    const s = $('#sidePanel');
    const sheetOpen = !!(s && s.classList.contains('open'));
    const mobile = studioIsMobile();
    $$('.mobile-tab').forEach((b) => {
      const on = mobile && sheetOpen && b.dataset.tab === studioTab;
      b.classList.toggle('on', on);
      if (b.setAttribute) b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  function openSheet() {
    const s = $('#sidePanel'), bd = $('#sheetBackdrop');
    if (s) s.classList.add('open'); if (bd) bd.classList.add('open');
    try { document.body.classList.add('sheet-open'); } catch (e) { }
    syncMobileTabs();
  }
  function closeSheet() {
    const s = $('#sidePanel'), bd = $('#sheetBackdrop');
    if (s) s.classList.remove('open'); if (bd) bd.classList.remove('open');
    try { document.body.classList.remove('sheet-open'); } catch (e) { }
    syncMobileTabs();
  }
  function setStudioTab(tab, opts) {
    opts = opts || {};
    if (!STUDIO_TABS[tab]) tab = 'media';
    studioTab = tab;
    if (document.querySelectorAll) {
      $$('.rail-btn').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
      $$('.tab-panel').forEach((p) => { p.hidden = p.dataset.tabPanel !== tab; });
    }
    const title = $('#tabTitle'); if (title) title.textContent = STUDIO_TABS[tab].title;
    const ps = $('#panelScroll'); if (ps && opts.scrollTop !== false) { try { ps.scrollTop = 0; } catch (e) { } }
    if (opts.openSheet && studioIsMobile()) openSheet();
    syncMobileTabs();
    applyViewVisibility();
    if (tab === 'audio') { try { syncAudioMixUI(); } catch (e) { } }
    if (tab === 'cuts') { try { syncGradeUI(); } catch (e) { } try { syncFramingUI(); } catch (e) { } }
  }
  function onStudioTabClick(tab) {
    if (studioIsMobile()) {
      const s = $('#sidePanel');
      const isOpen = !!(s && s.classList.contains('open'));
      if (isOpen && studioTab === tab) { closeSheet(); return; }
      setStudioTab(tab, { openSheet: true });
    } else {
      setStudioTab(tab);
    }
  }
  function openModalEl(sel) { const m = $(sel); if (m) m.hidden = false; }
  function closeModalEl(sel) { const m = $(sel); if (m) m.hidden = true; }
  function jumpCut(dir) {
    const n = state.cuts.length; if (!n) return;
    let idx = findCutIndexAt(state.time);
    if (dir < 0) { if (idx < 0) idx = 0; else if ((state.time - cutStart(idx)) <= 0.45) idx -= 1; }
    else idx += 1;
    idx = clamp(idx, 0, n - 1);
    selectCut(idx);
    seekTo(cutStart(idx) + 0.001);
  }
  function toggleSafeZoneQuick() {
    if ((state.safeZone || 'off') === 'off') setSafeZone(lastSafePlatform || 'shorts');
    else { lastSafePlatform = state.safeZone; setSafeZone('off'); }
  }
  function tlToolAction(act) {
    const n = state.cuts.length; if (!n) return;
    let idx = (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : findCutIndexAt(state.time);
    if (idx < 0) return;
    if (act === 'left' && idx > 0) { moveCut(idx, idx - 1); selectCut(idx - 1); }
    else if (act === 'right' && idx < n - 1) { moveCut(idx, idx + 1); selectCut(idx + 1); }
    else if (act === 'dup') { duplicateCut(idx); selectCut(idx + 1); }
    else if (act === 'del') { deleteCut(idx); selectCut(Math.min(idx, state.cuts.length - 1)); }
  }
  function setSelectedCutTransition(val) {
    const n = state.cuts.length; if (!n) return;
    const idx = (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : findCutIndexAt(state.time);
    const cut = state.cuts[idx]; if (!cut) return;
    cut.transition = val || 'auto';
    renderCuts(); render(); updateTimeline();
    History.push('컷 전환 변경');
    toast('#' + (idx + 1) + ' 컷 전환: ' + (TRANS_LABEL[cut.transition] || cut.transition));
  }

  // ============================================================
  //  Playback
  // ============================================================
  function pauseAllVideos() {
    state.media.forEach((m) => { if (m.kind === 'video' && m.el) { try { m.el.pause(); } catch (e) { } } });
  }
  function play() {
    if (state.exporting) return;
    if (!state.cuts.length) { toast('먼저 미디어를 불러오고 ✨ AI 자동 컷편집을 실행해 주세요'); return; }
    if (state.time >= totalDuration() - 0.02) state.time = 0;
    state.playing = true;
    state.playTimeStart = state.time;
    state.playWallStart = performance.now() / 1000;
    state.lastCutKey = null;
    if (state.mood !== 'off') Bgm.start(state.time, false);
    else if (projectHasAnyAudio()) Bgm.ensure(); // 컷 원본 소리·효과음(Web Audio)용 — 클릭 제스처 안에서 AudioContext 활성화
    updateTransport();
    ensureLoop();
  }
  function pause() {
    if (!state.playing) return;
    state.playing = false;
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { }
    Bgm.stop();
    CutAudio.stopAll(0.04);
    pauseAllVideos();
    state.lastCutKey = null;
    updateTransport();
    // snap active video to current frame
    const idx = findCutIndexAt(state.time);
    if (idx >= 0) {
      const cut = state.cuts[idx]; const m = getMedia(cut.mediaId);
      if (m && m.kind === 'video' && m.el) {
        const local = state.time - cutStart(idx);
        try { m.el.currentTime = clamp(cut.inTime + local, 0, Math.max(0, m.duration - 0.05)); } catch (e) { }
      }
    }
    render();
  }
  let loopRunning = false;
  function ensureLoop() { if (loopRunning) return; loopRunning = true; requestAnimationFrame(loopTick); }
  function loopTick() {
    loopRunning = false;
    if (!state.playing || state.exporting) return;
    const total = totalDuration();
    const wall = performance.now() / 1000;
    state.time = Math.min(total, state.playTimeStart + (wall - state.playWallStart));
    if (state.time >= total) { state.time = total; pause(); updateTransport(); return; }
    stepPlayback();
    if (state.mood !== 'off') { try { Bgm.applyDuck(isDuckActiveAt(state.time), state.duckStrength); } catch (e) { } }
    render();
    updateTransport();
    loopRunning = true; requestAnimationFrame(loopTick);
  }
  function stepPlayback() {
    const idx = findCutIndexAt(state.time); if (idx < 0) return;
    const cut = state.cuts[idx]; const local = state.time - cutStart(idx);
    const key = idx + ':' + cut.id;
    const media = getMedia(cut.mediaId);
    if (key !== state.lastCutKey) {
      const prevKey = state.lastCutKey || '';
      const prevIdx = prevKey ? parseInt(prevKey.split(':')[0], 10) : -1;
      state.lastCutKey = key;
      const tr = idx > 0 ? resolveTransition(idx) : { type: 'cut', dur: 0 };
      const prevCut = (prevIdx >= 0 && prevIdx < state.cuts.length) ? state.cuts[prevIdx] : null;
      const prevMedia = prevCut ? getMedia(prevCut.mediaId) : null;
      // 전환 중이면 이전 영상도 전환 길이만큼 계속 재생(화면·소리 크로스페이드)
      const keepPrev = !!(prevMedia && media && prevMedia.id !== media.id && prevMedia.kind === 'video' && prevMedia.el && tr.type !== 'cut' && tr.dur > 0 && !prevMedia.el.paused);
      if (keepPrev) CutAudio.crossfadeOut(prevMedia, tr.dur);
      state.media.forEach((m) => {
        if (m.kind === 'video' && m.el && (!media || m.id !== media.id) && !(keepPrev && m.id === prevMedia.id)) { try { m.el.pause(); } catch (e) { } }
      });
      if (keepPrev) {
        const pm = prevMedia;
        setTimeout(() => { try { if (state.lastCutKey === key && pm.el) pm.el.pause(); } catch (e) { } }, Math.round(tr.dur * 1000) + 40);
      }
      if (media && media.kind === 'video' && media.el) {
        try {
          media.el.currentTime = clamp(cut.inTime, 0, Math.max(0, media.duration - 0.05));
          const pr = media.el.play(); if (pr && pr.catch) pr.catch(() => { });
        } catch (e) { }
      }
      // 컷 오디오: 전환 진입이면 전환 길이만큼 페이드인, 아니면 짧은 페이드인(팝 방지) + 컷 끝 페이드아웃 예약
      if (media && media.kind === 'video' && media.el) {
        const nextCut = state.cuts[idx + 1];
        const nextTr = nextCut ? resolveTransition(idx + 1) : null;
        const crossNext = !!(nextCut && nextTr && nextTr.type !== 'cut' && nextTr.dur > 0 && nextCut.mediaId !== cut.mediaId);
        const inTrans = idx > 0 && tr.type !== 'cut' && tr.dur > 0;
        const fadeIn = inTrans ? clamp(tr.dur, 0.06, 0.4) : 0.05;
        const rem = Math.max(0.05, cut.duration - local);
        const cap = cutAudioParams(cut);
        CutAudio.playCut(media, { fadeIn: fadeIn, fadeOutAtSec: crossNext ? 0 : rem, fadeOutDur: Math.max(0.06, cap.fadeOut), cutFadeIn: cap.fadeIn, cutFadeOut: cap.fadeOut, vol: cap.vol });
      }
      // v0.11.0 — 컷 시작 효과음(SFX) 트리거 (컷 진입 직후에만)
      if (cut.sfx && cut.sfx !== 'none' && local < 0.25) { try { Sfx.play(cut.sfx); } catch (e) { } }
      if (state.ttsOn) speakCut(cut);
      updateActiveCard(idx);
    }
    if (media && media.kind === 'video' && media.el && !media.el.paused) {
      const target = cut.inTime + local;
      if (Math.abs(media.el.currentTime - target) > 0.28 && target < media.duration - 0.05) { try { media.el.currentTime = target; } catch (e) { } }
    }
  }
  function seekTo(t) {
    const total = totalDuration();
    state.time = clamp(t, 0, total);
    if (state.playing) {
      state.playTimeStart = state.time; state.playWallStart = performance.now() / 1000; state.lastCutKey = null;
      try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { }
      CutAudio.stopAll(0.03);
      if (state.mood !== 'off') Bgm.start(state.time, false);
    } else { CutAudio.stopAll(0.03); }
    const idx = findCutIndexAt(state.time);
    const cut = idx >= 0 ? state.cuts[idx] : null;
    const media = cut ? getMedia(cut.mediaId) : null;
    state.media.forEach((m) => { if (m.kind === 'video' && m.el && (!cut || m.id !== cut.mediaId)) { try { m.el.pause(); } catch (e) { } } });
    if (media && media.kind === 'video' && media.el) {
      const local = state.time - cutStart(idx);
      try { media.el.currentTime = clamp(cut.inTime + local, 0, Math.max(0, media.duration - 0.05)); } catch (e) { }
      if (state.playing) { const pr = media.el.play(); if (pr && pr.catch) pr.catch(() => { }); }
      else { try { media.el.pause(); } catch (e) { } }
    }
    if (!state.playing) render();
    updateTransport();
  }

  // ============================================================
  //  TTS (browser speechSynthesis)
  // ============================================================
  function setVoiceNote(msg, kind) {
    const el = $('#voiceNote'); el.hidden = false;
    el.className = 'notice' + (kind === 'soft' ? ' soft' : kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : '');
    el.textContent = msg;
  }
  function refreshVoices() {
    if (!('speechSynthesis' in window)) { setVoiceNote('이 브라우저는 음성 합성(speechSynthesis)을 지원하지 않아요.', 'err'); return; }
    let all = [];
    try { all = speechSynthesis.getVoices() || []; } catch (e) { all = []; }
    const ko = all.filter((v) => /^ko/i.test(v.lang));
    const sel = $('#voiceSelect'); sel.innerHTML = '';
    if (ko.length) {
      ko.forEach((v) => { const o = document.createElement('option'); o.value = v.voiceURI; o.textContent = v.name + ' (' + v.lang + ')'; sel.appendChild(o); });
      if (!ko.some((v) => v.voiceURI === state.voiceURI)) state.voiceURI = ko[0].voiceURI;
      sel.value = state.voiceURI;
      setVoiceNote('한국어 목소리 ' + ko.length + '개를 찾았어요. 재생하면 컷 자막을 그때그때 읽어 줍니다.', 'ok');
    } else {
      const o = document.createElement('option'); o.value = ''; o.textContent = all.length ? '한국어 음성 없음' : '음성 목록을 불러오는 중…'; sel.appendChild(o);
      if (all.length) setVoiceNote('이 브라우저/OS에서는 한국어 음성을 찾지 못했어요. OS 음성 설정에서 한국어를 추가하거나 Chrome·Edge에서 다시 열어 보세요. (BGM·자막·내보내기는 정상 동작)', 'soft');
      else setVoiceNote('브라우저 음성 목록을 기다리는 중이에요. 목소리가 안 보이면 페이지를 새로고침해 보세요.', 'soft');
    }
  }
  function speakCut(cut) {
    if (!('speechSynthesis' in window)) return;
    const text = stripStars(cut.text || '').trim(); if (!text) return;
    try { speechSynthesis.cancel(); } catch (e) { }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = state.ttsRate; u.pitch = state.ttsPitch;
    try { const v = (speechSynthesis.getVoices() || []).find((x) => x.voiceURI === state.voiceURI); if (v) u.voice = v; } catch (e) { }
    try { speechSynthesis.speak(u); } catch (e) { }
  }
  function previewVoice() {
    if (!('speechSynthesis' in window)) { toast('이 브라우저는 음성 합성을 지원하지 않아요'); return; }
    let text = state.cuts.map((c) => stripStars(c.text || '')).filter(Boolean).join(' ');
    if (!text) text = $('#scriptInput').value.replace(/\*/g, '').trim();
    if (!text) { toast('읽을 대본이 없어요'); return; }
    try { speechSynthesis.cancel(); } catch (e) { }
    const u = new SpeechSynthesisUtterance(text.slice(0, 400));
    u.lang = 'ko-KR'; u.rate = state.ttsRate; u.pitch = state.ttsPitch;
    try { const v = (speechSynthesis.getVoices() || []).find((x) => x.voiceURI === state.voiceURI); if (v) u.voice = v; } catch (e) { }
    try { speechSynthesis.speak(u); } catch (e) { }
    toast('🔊 보이스 미리듣기 중…');
  }

  // ============================================================
  //  BGM (Web Audio synthesized loops)
  // ============================================================
  const Bgm = (function () {
    let ac = null, master = null, sessionGain = null, streamDest = null, timer = null, running = false, startT = 0, nextStep = 0, noiseBuf = null;
    let duckGain = null, duckActive = false, duckLastFactor = 1; // v0.11.0 오토 더킹 게인 (sessionGain → duckGain → master · streamDest)
    const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
    function ensure() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
        ac = new AC();
        master = ac.createGain(); master.gain.value = state.bgmVol * 0.5; master.connect(ac.destination);
        duckGain = ac.createGain(); duckGain.gain.value = 1; duckGain.connect(master);
        noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') { try { ac.resume(); } catch (e) { } }
      return ac;
    }
    function setVolume(v) { if (master && ac) { try { master.gain.setTargetAtTime(v * 0.5, ac.currentTime, 0.02); } catch (e) { master.gain.value = v * 0.5; } } }
    function stepDur() { const bpm = (STYLES[state.style] && STYLES[state.style].bpm) || 110; return 60 / bpm / 4; }
    function note(t, freq, dur, type, gain, opts) {
      if (!sessionGain || !ac) return;
      opts = opts || {};
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slideTo), t + dur * 0.8);
      const atk = opts.attack == null ? 0.008 : opts.attack;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(sessionGain);
      o.start(t); o.stop(t + dur + 0.05);
    }
    function noise(t, dur, gain, ftype, freq, q) {
      if (!sessionGain || !noiseBuf || !ac) return;
      const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
      const f = ac.createBiquadFilter(); f.type = ftype; f.frequency.value = freq; f.Q.value = q || 1;
      const g = ac.createGain(); g.gain.setValueAtTime(Math.max(0.0002, gain), t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(sessionGain);
      s.start(t); s.stop(t + dur + 0.02);
    }
    function scheduleStep(step, t) {
      const mood = state.mood; if (mood === 'off' || !sessionGain) return;
      const s = step % 16, bar = Math.floor(step / 16) % 4;
      if (mood === 'pop') {
        const cords = [[60, 64, 67, 72], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]];
        const roots = [48, 43, 45, 41];
        const ch = cords[bar], root = roots[bar];
        if (s === 0 || s === 8 || s === 6) note(t, midi(root), 0.22, 'sine', 0.3);
        if (s === 0 || s === 8 || (s === 10 && bar % 2 === 1)) note(t, 150, 0.18, 'sine', 0.55, { slideTo: 45 });
        if (s === 4 || s === 12) noise(t, 0.09, 0.22, 'bandpass', 1800, 0.9);
        if (s % 4 === 2) noise(t, 0.04, 0.1, 'highpass', 7000);
        if (s % 2 === 0) note(t, midi(ch[((s / 2) + bar) % 4] + 12), 0.16, 'triangle', 0.1);
        if (s === 0) ch.slice(0, 3).forEach((n) => note(t, midi(n), 1.4, 'triangle', 0.035, { attack: 0.06 }));
      } else if (mood === 'lofi') {
        const chords = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]];
        const ch = chords[bar];
        if (s === 0 || s === 10) {
          ch.forEach((n, i) => { note(t + i * 0.012, midi(n), 1.1, 'sine', 0.075, { attack: 0.02 }); note(t + i * 0.012, midi(n), 1.0, 'triangle', 0.03, { attack: 0.03 }); });
          note(t, 110, 0.22, 'sine', 0.34, { slideTo: 45 });
        }
        if (s === 8) noise(t, 0.12, 0.12, 'lowpass', 1300);
        if (s % 2 === 0) noise(t, 0.035, 0.035, 'highpass', 5200);
        if (s % 4 === 0) noise(t, 0.02, 0.03, 'bandpass', 2500, 0.6);
      } else if (mood === 'calm') {
        const prog = [[48, 55, 60, 64, 67, 72], [45, 52, 57, 60, 64, 69], [41, 48, 53, 57, 60, 65], [43, 50, 55, 59, 62, 67]];
        const ch = prog[bar];
        if (s % 2 === 0) note(t, midi(ch[((s / 2) + bar) % ch.length] + 12), 0.5, 'sine', 0.085, { attack: 0.015 });
        if (s % 4 === 0) note(t, midi(ch[0] + 12), 1.2, 'sine', 0.1, { attack: 0.03 });
        if (s === 0) {
          ch.slice(1, 5).forEach((n) => note(t, midi(n), 2.4, 'sine', 0.032, { attack: 0.25 }));
          note(t, midi(ch[0]), 2.2, 'triangle', 0.05, { attack: 0.2 });
        }
      }
    }
    function schedule() {
      if (!running || !ac) return;
      const sd = stepDur(); const horizon = ac.currentTime + 0.14;
      let guard = 0;
      while (startT + nextStep * sd < horizon && guard++ < 64) {
        const t = startT + nextStep * sd;
        if (t >= ac.currentTime - 0.03) scheduleStep(nextStep, Math.max(t, ac.currentTime + 0.005));
        nextStep++;
      }
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      running = false;
      duckActive = false; duckLastFactor = 1;
      if (sessionGain && ac) {
        const g = sessionGain; sessionGain = null;
        try { g.gain.setTargetAtTime(0, ac.currentTime, 0.03); setTimeout(() => { try { g.disconnect(); } catch (e) { } }, 220); } catch (e) { try { g.disconnect(); } catch (e2) { } }
      }
    }
    function start(offset, withStream) {
      if (!ensure()) return null;
      stop();
      running = true;
      sessionGain = ac.createGain();
      try {
        const t0s = ac.currentTime;
        sessionGain.gain.setValueAtTime(0.0001, t0s);
        sessionGain.gain.linearRampToValueAtTime(1, t0s + 0.045); // 시작 클릭 방지용 짧은 페이드인
      } catch (e) { sessionGain.gain.value = 1; }
      sessionGain.connect(duckGain);
      if (withStream) {
        if (!streamDest) streamDest = ac.createMediaStreamDestination();
        duckGain.connect(streamDest);
      }
      // 시작 지점이 더킹 구간이면 처음부터 낮춘 상태로 시작(시작 직후 출렁임 방지)
      let startDuck = 1;
      try { startDuck = (state.duckOn && isDuckActiveAt(offset || 0)) ? duckFactor(state.duckStrength) : 1; } catch (e) { startDuck = 1; }
      try { duckGain.gain.cancelScheduledValues(ac.currentTime); duckGain.gain.setValueAtTime(startDuck, ac.currentTime); } catch (e) { try { duckGain.gain.value = startDuck; } catch (e2) { } }
      duckActive = startDuck < 1; duckLastFactor = startDuck;
      try { master.gain.setTargetAtTime(state.bgmVol * 0.5, ac.currentTime, 0.02); } catch (e) { master.gain.value = state.bgmVol * 0.5; }
      startT = ac.currentTime + 0.05 - (offset || 0);
      nextStep = 0;
      timer = setInterval(schedule, 25);
      schedule();
      return withStream ? streamDest.stream : null;
    }
    function ctx() { return ac; }
    function getStreamDest() { return streamDest; }
    function ensureStreamDest() {
      if (!ensure()) return null;
      if (!streamDest) streamDest = ac.createMediaStreamDestination();
      return streamDest;
    }
    function tap(node) { try { if (master && node) master.connect(node); } catch (e) { } }
    function untap(node) { try { if (master && node) master.disconnect(node); } catch (e) { } }
    // v0.11.0 — 오토 더킹: duckGain 게인을 factor(1=원음 · 0.316≈-10dB)로 램프
    function setDuck(factor, ramp) {
      if (!duckGain || !ac) return false;
      const t = ac.currentTime;
      const target = Math.max(0.0001, (factor == null || isNaN(factor)) ? 1 : factor);
      const r = Math.max(0.01, ramp == null ? DUCK_ATTACK_SEC : ramp);
      const g = duckGain.gain;
      try {
        const cur = (typeof g.value === 'number' && isFinite(g.value) && g.value > 0) ? g.value : 1;
        g.cancelScheduledValues(t);
        g.setValueAtTime(cur, t);
        g.linearRampToValueAtTime(target, t + r);
      } catch (e) { try { g.value = target; } catch (e2) { } }
      return true;
    }
    // 재생·내보내기 루프에서 매 프레임 호출 — 상태가 바뀔 때만 attack(내려감)/release(복귀) 램프를 예약
    function applyDuck(active, strength) {
      if (!duckGain || !ac) return false;
      const want = !!active;
      const fac = want ? duckFactor(strength || state.duckStrength) : 1;
      if (duckActive === want && Math.abs(duckLastFactor - fac) < 0.0005) return false;
      duckActive = want; duckLastFactor = fac;
      setDuck(fac, want ? DUCK_ATTACK_SEC : DUCK_RELEASE_SEC);
      return true;
    }
    function duckInfo() { return { active: duckActive, factor: duckLastFactor, value: duckGain ? duckGain.gain.value : 1, hasGain: !!duckGain }; }
    return { start, stop, setVolume, ensure, ctx, streamDest: getStreamDest, ensureStreamDest, tap, untap, setDuck, applyDuck, duckInfo, duckGain: () => duckGain };
  })();

  // ============================================================
  //  v0.6 — 컷 오디오 자연 페이드 (Web Audio gain ramp)
  //  업로드한 영상의 원본 소리를 Web Audio 그래프로 보내 컷 시작·끝의 클릭/팝을 막고,
  //  전환 구간에서는 이전 컷 소리를 살짝 더 재생하며 크로스페이드한다.
  //  (샘플 장면은 오디오 트랙이 없어 적용 대상이 아니다)
  // ============================================================
  const CutAudio = (function () {
    let bus = null, busStream = null;
    const nodes = new Map(); // media.id -> { src, gain }
    function ensureBus(ac) {
      if (!ac) return null;
      if (!bus) {
        bus = ac.createGain(); bus.gain.value = 1;
        try { bus.connect(ac.destination); } catch (e) { }
      }
      const sd = (Bgm.streamDest && Bgm.streamDest()) || null;
      if (sd && busStream !== sd) { try { bus.connect(sd); busStream = sd; } catch (e) { } }
      return bus;
    }
    function nodeFor(media) {
      if (!media || media.kind !== 'video' || !media.el) return null;
      if (nodes.has(media.id)) { ensureBus(Bgm.ctx()); return nodes.get(media.id); }
      const ac = Bgm.ensure(); if (!ac) return null;
      try {
        const src = ac.createMediaElementSource(media.el);
        const g = ac.createGain(); g.gain.value = 0.0001;
        src.connect(g); ensureBus(ac); g.connect(bus);
        const n = { src: src, gain: g };
        nodes.set(media.id, n);
        try { media.el.muted = false; media.el.volume = 1; } catch (e) { }
        return n;
      } catch (e) { return null; }
    }
    // 컷 시작: 짧은 페이드인(또는 전환 길이만큼 · 컷별 페이드 인) + 컷별 원본 볼륨(0~150%) + 컷 끝 페이드아웃 예약
    function playCut(media, opts) {
      opts = opts || {};
      const n = nodeFor(media); if (!n) return false;
      const ac = Bgm.ctx(); if (!ac) return false;
      const t = ac.currentTime + 0.005;
      const g = n.gain.gain;
      const target = Math.max(0.0001, opts.vol == null ? 1 : clamp(Number(opts.vol) || 0, 0, CUT_VOL_MAX));
      const fadeIn = Math.max(0.03, opts.fadeIn || 0.05, Math.max(0, Number(opts.cutFadeIn) || 0));
      try {
        g.cancelScheduledValues(t);
        g.setValueAtTime(0.0001, t);
        g.linearRampToValueAtTime(target, t + fadeIn);
        if (opts.fadeOutAtSec > 0) {
          const fo = Math.max(0.04, opts.fadeOutDur || 0.06, Math.max(0, Number(opts.cutFadeOut) || 0));
          const end = t + opts.fadeOutAtSec;
          g.setValueAtTime(target, Math.max(t + fadeIn + 0.01, end - fo));
          g.linearRampToValueAtTime(0.0001, Math.max(t + fadeIn + 0.02, end));
        }
      } catch (e) { try { g.value = target; } catch (e2) { } }
      return true;
    }
    // 재생 중 컷 볼륨/음소거를 즉시 반영(짧은 램프)
    function rampTo(media, value) {
      const n = media ? (nodes.get(media.id) || null) : null; if (!n) return false;
      const ac = Bgm.ctx(); if (!ac) return false;
      const t = ac.currentTime; const g = n.gain.gain;
      const target = Math.max(0.0001, clamp(Number(value) || 0, 0, CUT_VOL_MAX));
      try {
        const cur = (typeof g.value === 'number' && isFinite(g.value) && g.value > 0) ? g.value : 0.0001;
        g.cancelScheduledValues(t);
        g.setValueAtTime(cur, t);
        g.linearRampToValueAtTime(target, t + 0.06);
      } catch (e) { try { g.value = target; } catch (e2) { } }
      return true;
    }
    // 전환 크로스페이드: 이전 컷 소리를 전환 길이 동안 fade-out
    function crossfadeOut(media, dur) {
      const n = media ? (nodes.get(media.id) || nodeFor(media)) : null; if (!n) return;
      const ac = Bgm.ctx(); if (!ac) return;
      const t = ac.currentTime; const g = n.gain.gain;
      try {
        g.cancelScheduledValues(t);
        g.setValueAtTime(Math.max(0.0001, g.value || 0.0001), t);
        g.linearRampToValueAtTime(0.0001, t + Math.max(0.05, dur || 0.1));
      } catch (e) { }
    }
    function stopAll(dur) {
      const ac = Bgm.ctx(); if (!ac) return;
      nodes.forEach((n) => {
        const t = ac.currentTime; const g = n.gain.gain;
        try {
          g.cancelScheduledValues(t);
          g.setValueAtTime(Math.max(0.0001, g.value || 0.0001), t);
          g.linearRampToValueAtTime(0.0001, t + Math.max(0.02, dur || 0.04));
        } catch (e) { try { g.value = 0.0001; } catch (e2) { } }
      });
    }
    function reset() { nodes.clear(); }
    function tap(node) { try { const b = ensureBus(Bgm.ctx()); if (b && node) b.connect(node); } catch (e) { } }
    function untap(node) { try { if (bus && node) bus.disconnect(node); } catch (e) { } }
    function getBus() { const ac = Bgm.ctx(); if (!ac) return null; return ensureBus(ac); }
    return { playCut, crossfadeOut, stopAll, reset, nodeFor, tap, untap, rampTo, getBus };
  })();

  // ============================================================
  //  v0.11.0 — Web Audio 합성 SFX 효과음 팩 (외부 음원·다운로드·저작권 0)
  //  컷 시작 시점에 트리거 → CutAudio 믹스 버스로 출력 (미리보기·WebM·MP4 공통 경로)
  // ============================================================
  const Sfx = (function () {
    let noiseCache = null;
    function ac() { try { return Bgm.ensure(); } catch (e) { return null; } }
    function out(a) { try { return CutAudio.getBus ? CutAudio.getBus() : null; } catch (e) { return null; } }
    function noiseBuffer(a) {
      if (noiseCache && noiseCache.ac === a) return noiseCache.buf;
      const buf = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * 0.5)), a.sampleRate);
      const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      noiseCache = { ac: a, buf: buf };
      return buf;
    }
    function tone(a, bus, t, freq, dur, type, peak, slideTo) {
      const o = a.createOscillator(); const g = a.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur * 0.85);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(bus);
      o.start(t); o.stop(t + dur + 0.04);
    }
    function burst(a, bus, t, dur, peak, ftype, freq, q) {
      const s = a.createBufferSource(); s.buffer = noiseBuffer(a); s.loop = true;
      const f = a.createBiquadFilter(); f.type = ftype; f.frequency.setValueAtTime(freq, t); f.Q.value = q || 1;
      const g = a.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(bus);
      s.start(t); s.stop(t + dur + 0.03);
    }
    // SFX 5종: whoosh(휙) · pop(팝) · ding(팅) · click(클릭) · rim(드럼 림)
    function play(id, when) {
      if (!id || id === 'none' || SFX_IDS.indexOf(id) < 0) return false;
      const a = ac(); if (!a) return false;
      const bus = out(a); if (!bus) return false;
      const t = Math.max(a.currentTime + 0.002, Number(when) || 0);
      try {
        if (id === 'whoosh') {
          const s = a.createBufferSource(); s.buffer = noiseBuffer(a); s.loop = true;
          const f = a.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
          f.frequency.setValueAtTime(420, t);
          f.frequency.exponentialRampToValueAtTime(2600, t + 0.16);
          f.frequency.exponentialRampToValueAtTime(640, t + 0.42);
          const g = a.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.55, t + 0.10);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
          s.connect(f); f.connect(g); g.connect(bus);
          s.start(t); s.stop(t + 0.46);
        } else if (id === 'pop') {
          tone(a, bus, t, 520, 0.12, 'sine', 0.6, 160);
        } else if (id === 'ding') {
          tone(a, bus, t, 1318.5, 0.65, 'sine', 0.32);
          tone(a, bus, t, 1975.5, 0.5, 'sine', 0.16);
          tone(a, bus, t + 0.01, 2637, 0.35, 'sine', 0.08);
        } else if (id === 'click') {
          burst(a, bus, t, 0.045, 0.6, 'highpass', 2400, 0.7);
          tone(a, bus, t, 1400, 0.035, 'square', 0.18);
        } else if (id === 'rim') {
          tone(a, bus, t, 185, 0.13, 'triangle', 0.5, 120);
          burst(a, bus, t, 0.06, 0.35, 'highpass', 1800, 0.8);
        } else { return false; }
        return true;
      } catch (e) { return false; }
    }
    return { play, preview: play, ids: SFX_IDS, labels: SFX_LABELS };
  })();

  // ============================================================
  //  Export (canvas.captureStream + MediaRecorder, real-time)
  // ============================================================
  let exportState = null;
  function exportStepVideos(t) {
    const idx = findCutIndexAt(t); if (idx < 0) return;
    const cut = state.cuts[idx]; const local = t - cutStart(idx);
    const key = 'exp:' + idx + ':' + cut.id; const media = getMedia(cut.mediaId);
    // v0.11.0 — 내보내기 루프에서도 BGM 오토 더킹을 재생과 동일하게 적용
    if (state.mood !== 'off') { try { Bgm.applyDuck(isDuckActiveAt(t), state.duckStrength); } catch (e) { } }
    if (key !== state.lastCutKey) {
      const prevKey = state.lastCutKey || '';
      const prevIdx = prevKey.indexOf('exp:') === 0 ? parseInt(prevKey.split(':')[1], 10) : -1;
      state.lastCutKey = key;
      const tr = idx > 0 ? resolveTransition(idx) : { type: 'cut', dur: 0 };
      const prevCut = (prevIdx >= 0 && prevIdx < state.cuts.length) ? state.cuts[prevIdx] : null;
      const prevMedia = prevCut ? getMedia(prevCut.mediaId) : null;
      const keepPrev = !!(prevMedia && media && prevMedia.id !== media.id && prevMedia.kind === 'video' && prevMedia.el && tr.type !== 'cut' && tr.dur > 0 && !prevMedia.el.paused);
      if (keepPrev) CutAudio.crossfadeOut(prevMedia, tr.dur);
      state.media.forEach((m) => {
        if (m.kind === 'video' && m.el && (!media || m.id !== media.id) && !(keepPrev && m.id === prevMedia.id)) { try { m.el.pause(); } catch (e) { } }
      });
      if (keepPrev) {
        const pm = prevMedia;
        setTimeout(() => { try { if (state.lastCutKey === key && pm.el) pm.el.pause(); } catch (e) { } }, Math.round(tr.dur * 1000) + 40);
      }
      if (media && media.kind === 'video' && media.el) {
        try {
          media.el.currentTime = clamp(cut.inTime, 0, Math.max(0, media.duration - 0.05));
          const pr = media.el.play(); if (pr && pr.catch) pr.catch(() => { });
        } catch (e) { }
        const nextCut = state.cuts[idx + 1];
        const nextTr = nextCut ? resolveTransition(idx + 1) : null;
        const crossNext = !!(nextCut && nextTr && nextTr.type !== 'cut' && nextTr.dur > 0 && nextCut.mediaId !== cut.mediaId);
        const inTrans = idx > 0 && tr.type !== 'cut' && tr.dur > 0;
        const fadeIn = inTrans ? clamp(tr.dur, 0.06, 0.4) : 0.05;
        const rem = Math.max(0.05, cut.duration - local);
        const cap = cutAudioParams(cut);
        CutAudio.playCut(media, { fadeIn: fadeIn, fadeOutAtSec: crossNext ? 0 : rem, fadeOutDur: Math.max(0.06, cap.fadeOut), cutFadeIn: cap.fadeIn, cutFadeOut: cap.fadeOut, vol: cap.vol });
      }
      // v0.11.0 — 컷 시작 효과음(SFX) 트리거 (내보내기 파일에도 동일하게 담김)
      if (cut.sfx && cut.sfx !== 'none' && local < 0.25) { try { Sfx.play(cut.sfx); } catch (e) { } }
    }
    if (media && media.kind === 'video' && media.el && !media.el.paused) {
      const target = cut.inTime + local;
      // v0.10.1 — 느린 디코드 환경에서 보정 seek가 매 프레임(30fps) 반복되면 readyState가 계속 1('영상 준비 중…')로 떨어져 업로드 영상이 내보내기에 안 그려진다 → 준비된 상태에서만 보정
      const ready = (media.el.readyState == null) || media.el.readyState >= 2;
      if (ready && !media.el.seeking && Math.abs(media.el.currentTime - target) > 0.25 && target < media.duration - 0.05) { try { media.el.currentTime = target; } catch (e) { } }
    }
  }
  // ============================================================
  //  v0.10.0 Export — 포맷 선택(MP4 H.264/AAC · WebM) · 지원 탐지 · 자동 폴백
  //  MP4: WebCodecs VideoEncoder/AudioEncoder + mp4-muxer (버전 고정 CDN, 0원)
  //       프레임은 준실시간(실제 경과 시각 타임스탬프)으로 캡처 → 인코딩 → 끝에 한 번에 mux
  //       오디오는 AudioWorklet으로 PCM 수집 → AAC 인코딩(실동작 preflight 통과 시에만)
  //  WebM: 기존 canvas.captureStream + MediaRecorder 실시간 녹화 (폴백)
  // ============================================================
  const MP4_MUXER_URLS = [
    'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.js',
    'https://unpkg.com/mp4-muxer@5.2.2/build/mp4-muxer.js'
  ];
  // 지원 프로파일 자동 탐지: High@4.0 → Main@4.0 → Baseline@3.1 → High@5.0 → Main@5.0
  const MP4_VIDEO_CANDS = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f', 'avc1.640032', 'avc1.4d0032'];
  const MP4_AUDIO_CODEC = 'mp4a.40.2';
  const MP4_FPS = 30;
  const MP4_KEYFRAME_SEC = 2; // 2초 키프레임 간격 (숏폼 업로드 권장)
  function mp4VideoBitrate(qh) { return qh >= 1080 ? 8000000 : 5000000; }
  function mp4VideoConfig(codec, qw, qh2, qh) {
    return { codec: codec, width: qw, height: qh2, bitrate: mp4VideoBitrate(qh || qw), framerate: MP4_FPS, avc: { format: 'avc' }, latencyMode: 'quality' };
  }
  function mp4AudioConfig(sampleRate) { return { codec: MP4_AUDIO_CODEC, sampleRate: sampleRate || 48000, numberOfChannels: 2, bitrate: 128000 }; }
  let exportSupport = { probed: false, mp4: false, videoCodec: '', audio: false, reason: '' };
  let exportProbePromise = null;
  let aacPreflightFn = null; // 테스트 주입용
  let pcmCaptureFactory = null; // 테스트 주입용

  // AAC: AudioEncoder.isConfigSupported는 true여도 실제 encode()가 OperationError로 실패하는 빌드가 있어
  //      짧은 무음 1024프레임을 실제로 인코딩해 보고 동작 여부를 판정한다.
  async function preflightAacEncode(sampleRate) {
    if (aacPreflightFn) return !!(await aacPreflightFn(sampleRate));
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
    const sr = sampleRate || 48000;
    let enc = null;
    try {
      const sup = await AudioEncoder.isConfigSupported(mp4AudioConfig(sr));
      if (!sup || !sup.supported) return false;
      let ok = false, err = null;
      enc = new AudioEncoder({ output: () => { ok = true; }, error: (e) => { err = e; } });
      enc.configure(mp4AudioConfig(sr));
      const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: 1024, numberOfChannels: 2, timestamp: 0, data: new Float32Array(2048) });
      try { enc.encode(ad); } catch (e) { err = e; }
      try { ad.close(); } catch (e) { }
      try { await enc.flush(); } catch (e) { err = err || e; }
      try { if (enc.state !== 'closed') enc.close(); } catch (e) { }
      return ok && !err;
    } catch (e) { try { if (enc && enc.state !== 'closed') enc.close(); } catch (e2) { } return false; }
  }
  // probe: 720p 기준 VideoEncoder H.264 + AudioEncoder AAC 실동작 여부 (주입 가능)
  async function detectMp4Support(isSupportedVideo, isSupportedAudio, preflightAudio) {
    const res = { mp4: false, videoCodec: '', audio: false, reason: '' };
    const vsup = isSupportedVideo || ((typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined' && VideoEncoder.isConfigSupported) ? (cfg) => VideoEncoder.isConfigSupported(cfg) : null);
    if (!vsup) { res.reason = 'WebCodecs 미지원'; return res; }
    let codec = '';
    for (let i = 0; i < MP4_VIDEO_CANDS.length; i++) {
      try { const r = await vsup(mp4VideoConfig(MP4_VIDEO_CANDS[i], 720, 1280, 720)); if (r && r.supported) { codec = MP4_VIDEO_CANDS[i]; break; } } catch (e) { }
    }
    if (!codec) { res.reason = 'H.264 인코더 미지원'; return res; }
    res.videoCodec = codec; res.mp4 = true;
    const asup = isSupportedAudio || ((typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined' && AudioEncoder.isConfigSupported) ? (cfg) => AudioEncoder.isConfigSupported(cfg) : null);
    if (asup) {
      try {
        const ar = await asup(mp4AudioConfig(48000));
        res.audio = !!(ar && ar.supported);
        if (res.audio) {
          const pf = preflightAudio || (isSupportedAudio ? null : (sr) => preflightAacEncode(sr));
          if (pf) res.audio = !!(await pf(48000));
        }
      } catch (e) { res.audio = false; }
    }
    return res;
  }
  function probeExportSupport(force) {
    if (exportSupport.probed && !force) return Promise.resolve(exportSupport);
    if (exportProbePromise) return exportProbePromise;
    exportProbePromise = detectMp4Support().then((r) => {
      exportSupport = Object.assign({ probed: true, reason: '' }, r);
      exportProbePromise = null;
      updateExportFormatUI();
      return exportSupport;
    }).catch(() => {
      exportSupport = { probed: true, mp4: false, videoCodec: '', audio: false, reason: '지원 확인 실패' };
      exportProbePromise = null;
      updateExportFormatUI();
      return exportSupport;
    });
    return exportProbePromise;
  }
  function exportFormatBadgeInfo(sup) {
    sup = sup || exportSupport;
    if (!sup.probed) return { cls: 'probe', mp4: true, audio: false, text: '⏳ 이 브라우저의 MP4 인코딩 지원 확인 중…' };
    if (!sup.mp4) return { cls: 'warn', mp4: false, audio: false, text: '⚠ 이 브라우저는 MP4 미지원 → WebM 자동 전환' };
    if (!sup.audio) return { cls: 'warn', mp4: true, audio: false, text: '✅ MP4 지원 (' + (sup.videoCodec || 'H.264') + ') · AAC 오디오 인코더 미지원 → 무음 MP4로 내보내요 (소리 포함은 WebM)' };
    return { cls: 'ok', mp4: true, audio: true, text: '✅ MP4 지원 · ' + (sup.videoCodec || 'H.264') + ' / AAC' };
  }
  function updateExportFormatUI() {
    const info = exportFormatBadgeInfo(exportSupport);
    const sel = $('#exportFormat');
    if (sel) {
      const opts = sel.options || [];
      for (let i = 0; i < opts.length; i++) { if (opts[i] && opts[i].value === 'mp4') opts[i].disabled = !info.mp4; }
      if (!info.mp4) sel.value = 'webm';
      else if (sel.value !== 'webm' && sel.value !== 'mp4') sel.value = 'mp4';
    }
    const fmt = (sel && sel.value === 'webm') ? 'webm' : 'mp4';
    const badge = $('#exportFmtBadge');
    if (badge) { badge.textContent = info.text; badge.className = 'exp-fmt-badge ' + info.cls; }
    // v0.11.0 — AAC 인코더가 동작하지 않는 빌드: 무음 MP4 차이를 분명히 안내 + 소리 포함 WebM 원클릭 전환 버튼
    const aacWarn = !!(exportSupport.probed && fmt === 'mp4' && info.mp4 && !info.audio);
    const aacNote = $('#exportAacNote');
    if (aacNote) aacNote.hidden = !aacWarn;
    const aacText = $('#exportAacText');
    if (aacText && aacWarn) aacText.textContent = '무음 MP4는 화면만 담기고 BGM·영상 원본 소리·효과음이 모두 빠집니다. 소리까지 그대로 담으려면 소리 포함 WebM으로 바꿔서 내보내세요.';
    const aacSwitch = $('#exportWebmSwitch');
    if (aacSwitch) aacSwitch.hidden = !aacWarn;
    const title = $('#exportTitle');
    if (title) title.textContent = fmt === 'mp4' && info.mp4 ? (info.text.indexOf('무음 MP4') >= 0 ? '⬇ 영상 내보내기 (MP4 · H.264 무음)' : '⬇ 영상 내보내기 (MP4 · H.264/AAC)') : '⬇ 영상 내보내기 (WebM)';
    const desc = $('#exportDesc');
    if (desc) {
      if (fmt === 'mp4' && info.mp4) desc.textContent = info.audio
        ? '브라우저 안에서 H.264/AAC MP4로 인코딩해 바로 저장합니다. 서버 업로드 없이 0원, 기기·플랫폼 호환성이 가장 좋아요.'
        : '이 브라우저는 MP4용 AAC 오디오 인코더가 동작하지 않아 영상만 담긴 무음 MP4로 저장됩니다. BGM·원본 소리까지 담으려면 포맷을 WebM으로 선택하세요.';
      else desc.textContent = '브라우저 실시간 녹화로 9:16 WebM 파일을 만듭니다. 합성 BGM이 함께 담기며, 브라우저 TTS 음성은 녹음에 담기지 않을 수 있어요.';
    }
    return { info: info, fmt: fmt };
  }
  function getExportFormatChoice() {
    const sel = $('#exportFormat');
    if (sel && sel.value === 'webm') return 'webm';
    if (!exportSupport.probed) return 'mp4'; // 미탐지 상태에서도 startExportMp4가 자체 탐지 후 폴백
    return exportSupport.mp4 ? 'mp4' : 'webm';
  }

  let mp4MuxerLib = null, mp4MuxerLoadPromise = null;
  function loadMp4Muxer() {
    if (mp4MuxerLib) return Promise.resolve(mp4MuxerLib);
    if (mp4MuxerLoadPromise) return mp4MuxerLoadPromise;
    mp4MuxerLoadPromise = new Promise((resolve, reject) => {
      let i = 0;
      const tryNext = () => {
        if (i >= MP4_MUXER_URLS.length) { mp4MuxerLoadPromise = null; reject(new Error('mp4-muxer 스크립트를 불러오지 못했어요')); return; }
        const url = MP4_MUXER_URLS[i++];
        const s = document.createElement('script');
        s.src = url; s.async = true;
        let done = false;
        const fail = () => { if (done) return; done = true; try { s.remove(); } catch (e) { } tryNext(); };
        s.onload = () => {
          if (done) return; done = true;
          const lib = window.Mp4Muxer || (typeof Mp4Muxer !== 'undefined' ? Mp4Muxer : null);
          if (lib && lib.Muxer && lib.ArrayBufferTarget) { mp4MuxerLib = lib; mp4MuxerLoadPromise = null; resolve(lib); }
          else fail();
        };
        s.onerror = fail;
        try { (document.head || document.body || document.documentElement).appendChild(s); } catch (e) { fail(); }
      };
      tryNext();
    });
    return mp4MuxerLoadPromise;
  }
  // 수집한 오디오 청크(PCM) → startUs 이후부터 targetSamples 만큼 잘라 Float32 planar 2채널로
  function pcmSliceFromChunks(chunks, startUs, targetSamples, sampleRate) {
    const N = Math.max(0, targetSamples | 0);
    const L = new Float32Array(N), R = new Float32Array(N);
    let written = 0, skipped = 0;
    for (let ci = 0; ci < chunks.length && written < N; ci++) {
      const ch = chunks[ci]; const f = ch.frames || 0;
      let from = 0;
      if (startUs) {
        const skip = Math.ceil((startUs - ch.ts) * sampleRate / 1e6);
        if (skip > 0) { from = Math.min(f, skip); skipped += from; }
      }
      const avail = f - from;
      const take = Math.min(avail, N - written);
      if (take > 0) { L.set(ch.l.subarray(from, from + take), written); R.set(ch.r.subarray(from, from + take), written); written += take; }
    }
    return { l: L, r: R, samples: written, skippedSamples: skipped };
  }
  function exportPlanMp4(qh, total, frameCount) {
    const qw = qh >= 1080 ? 1080 : 720, qh2 = Math.round(qw * 16 / 9);
    return { qw: qw, qh2: qh2, bitrate: mp4VideoBitrate(qh), fps: MP4_FPS, expectedFrames: Math.ceil(total * MP4_FPS), remaining: Math.max(0, Math.ceil(total * MP4_FPS) - frameCount) };
  }
  // 남은 프레임 추정: 초반에는 30fps 기준, 이후 실제 인코딩 속도(프레임/경과)로 보정
  function estimateRemainingFrames(total, elapsed, frameCount, fps) {
    if (elapsed > 0.3 && frameCount > 3) return Math.max(0, Math.round((total - Math.min(elapsed, total)) * (frameCount / elapsed)));
    return Math.max(0, Math.ceil((total - Math.min(elapsed, total)) * (fps || MP4_FPS)));
  }
  function formatElapsedNote(fmtLabel, total, elapsed, frameCount) {
    const remain = estimateRemainingFrames(total, elapsed, frameCount, MP4_FPS);
    const sec = Math.max(0, total - Math.min(elapsed, total));
    return fmtLabel + ' · 남은 프레임 ' + remain + ' · 남은 시간 ' + sec.toFixed(1) + '초';
  }
  function setExportOverlayNote(txt) { const el = $('#exportTimeNote'); if (el) el.textContent = txt; }

  // ---------- 오디오 PCM 캡처 (AudioWorklet · 오디오 스레드에서 샘플 누락 없이 수집) ----------
  const PCM_CAP_WORKLET_SRC = "(function(){class CFCap extends AudioWorkletProcessor{constructor(){super();this.on=false;this.L=[];this.R=[];this.n=0;this.ts=0;var self=this;this.port.onmessage=function(e){if(e.data==='start'){self.on=true;self.L=[];self.R=[];self.n=0;self.ts=Math.round(currentTime*1e6);}else if(e.data==='stop'){self.flush();self.on=false;}};}flush(){if(this.n>0){var l=new Float32Array(this.n),r=new Float32Array(this.n);for(var i=0;i<this.n;i++){l[i]=this.L[i];r[i]=this.R[i];}this.port.postMessage({l:l,r:r,ts:this.ts},[l.buffer,r.buffer]);this.ts+=Math.round(this.n*1e6/sampleRate);this.L=[];this.R=[];this.n=0;}}process(inputs){if(!this.on)return true;var ch=inputs[0];if(!ch||!ch.length)return true;var l=ch[0],r=ch.length>1?ch[1]:ch[0];for(var i=0;i<l.length;i++){this.L.push(l[i]);this.R.push(r[i]);this.n++;if(this.n>=4800){this.flush();}}return true;}}registerProcessor('cf-pcm-cap',CFCap);})();";
  let pcmCapWorkletCtx = null;
  async function createPcmCapture(ac, onChunk) {
    if (pcmCaptureFactory) return pcmCaptureFactory(ac, onChunk);
    if (!ac || !ac.audioWorklet || typeof AudioWorkletNode === 'undefined') return null;
    try {
      if (pcmCapWorkletCtx !== ac) {
        const url = URL.createObjectURL(new Blob([PCM_CAP_WORKLET_SRC], { type: 'application/javascript' }));
        await ac.audioWorklet.addModule(url);
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { } }, 1000);
        pcmCapWorkletCtx = ac;
      }
      const node = new AudioWorkletNode(ac, 'cf-pcm-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      const mute = ac.createGain(); mute.gain.value = 0;
      node.connect(mute); mute.connect(ac.destination);
      node.port.onmessage = (e) => { try { if (e.data && e.data.l) onChunk(e.data); } catch (err) { } };
      Bgm.tap(node); CutAudio.tap(node);
      return {
        node: node, mute: mute,
        start: () => { try { node.port.postMessage('start'); } catch (e) { } },
        stop: () => { try { node.port.postMessage('stop'); } catch (e) { } },
        dispose: () => {
          try { Bgm.untap(node); } catch (e) { }
          try { CutAudio.untap(node); } catch (e) { }
          try { node.port.onmessage = null; } catch (e) { }
          try { node.disconnect(); } catch (e) { }
          try { mute.disconnect(); } catch (e) { }
          try { node.port.close && node.port.close(); } catch (e) { }
        }
      };
    } catch (e) { return null; }
  }

  function startExport() {
    if (state.exporting) return;
    if (!state.cuts.length) { toast('내보낼 컷이 없어요. 먼저 AI 자동 컷편집을 실행해 주세요'); return; }
    const fmt = getExportFormatChoice();
    if (fmt === 'mp4') { startExportMp4(); return; }
    if (($('#exportFormat') || {}).value === 'mp4') toast('이 브라우저는 MP4 미지원 → WebM으로 자동 전환했어요');
    startExportWebm();
  }

  function startExportWebm() {
    if (state.exporting) return;
    if (!state.cuts.length) { toast('내보낼 컷이 없어요. 먼저 AI 자동 컷편집을 실행해 주세요'); return; }
    if (!('MediaRecorder' in window)) { toast('이 브라우저는 MediaRecorder를 지원하지 않아요 (Chrome·Edge 최신 버전 권장)'); return; }
    pause();
    CutAudio.stopAll(0.02);
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { }
    const cands = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
    let mime = '';
    for (const m of cands) { try { if (MediaRecorder.isTypeSupported(m)) { mime = m; break; } } catch (e) { } }
    const total = totalDuration();
    const qSel = $('#exportQuality');
    const qh = qSel && qSel.value === '720' ? 720 : 1080;
    const ec = document.createElement('canvas'); ec.width = qh; ec.height = Math.round(qh * 16 / 9); const ex = ec.getContext('2d', { willReadFrequently: true });
    const fc = document.createElement('canvas'); fc.width = W; fc.height = H; const fctx = fc.getContext('2d', { willReadFrequently: true });
    // captureStream(0) + requestFrame(): 렌더 루프가 직접 프레임을 밀어 넣어,
    // 백그라운드/가상 디스플레이처럼 rAF·합성 주기가 느린 환경에서도 프레임이 빠지지 않는다.
    const vStream = ec.captureStream(0);
    const vTrack = vStream.getVideoTracks()[0];
    const manualFrames = !!(vTrack && typeof vTrack.requestFrame === 'function');
    let aStream = null;
    if (projectHasAnyAudio()) { try { aStream = Bgm.start(0, true); } catch (e) { aStream = null; } }
    const tracks = vStream.getVideoTracks().concat(aStream ? aStream.getAudioTracks() : []);
    const stream = new MediaStream(tracks);
    let rec = null;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 5000000, audioBitsPerSecond: 128000 });
    } catch (e) {
      try { rec = new MediaRecorder(stream); } catch (e2) { toast('녹화기를 초기화하지 못했어요: ' + e2.message); Bgm.stop(); return; }
    }
    const chunks = [];
    exportState = { mode: 'webm', rec, ec, ex, fc, fctx, stream, vStream, cancelled: false, timer: 0, chunks, frameCount: 0, wallStart: 0 };
    if (vTrack && 'mirrorStream' in vTrack) { try { vTrack.mirrorStream(false); } catch (e) { } }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      if (!exportState) return;
      clearTimeout(exportState.timer);
      const cancelled = exportState.cancelled;
      const frameCount = exportState.frameCount;
      Bgm.stop(); CutAudio.stopAll(0.02); pauseAllVideos();
      try { stream.getTracks().forEach((tr) => tr.stop()); } catch (e) { }
      state.exporting = false;
      $('#exportOverlay').hidden = true;
      exportState = null;
      if (cancelled) { toast('내보내기를 취소했어요'); updateTransport(); render(); return; }
      if (!chunks.length) { toast('녹화된 데이터가 없어요. 다시 시도해 주세요'); return; }
      const blob = new Blob(chunks, { type: 'video/webm' });
      if (window.CutFlow) window.CutFlow.lastExport = { format: 'webm', frames: frameCount, blocks: chunks.length, size: blob.size, manualFrames, quality: qh, mime };
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'cutflow_' + state.style + '_' + Date.now() + '.webm';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { } }, 60000);
      state.time = 0; state.lastCutKey = null;
      updateTransport(); render();
      toast('✓ 내보내기 완료! ' + (blob.size / 1024 / 1024).toFixed(1) + 'MB WebM 파일이 다운로드됩니다');
    };
    state.exporting = true; state.lastCutKey = null;
    $('#exportOverlay').hidden = false;
    const ot = $('#exportOverlayTitle'); if (ot) ot.textContent = 'WebM 녹화 중…';
    $('#exportPct').textContent = '0%'; $('#exportBar').style.width = '0%';
    setExportOverlayNote('영상 길이 ' + total.toFixed(1) + '초 · ' + (qh === 720 ? '720×1280' : '1080×1920') + ' WebM 실시간 렌더링');
    pauseAllVideos();
    state.media.forEach((m) => { if (m.kind === 'video' && m.el) { try { m.el.currentTime = 0; } catch (e) { } } });
    try { rec.start(1000); } catch (e) { toast('녹화를 시작하지 못했어요: ' + e.message); state.exporting = false; exportState = null; $('#exportOverlay').hidden = true; Bgm.stop(); return; }
    const wallStart = performance.now();
    const frameMs = 1000 / 30;
    let frameN = 0;
    // rAF 대신 타이머 기반 30fps 루프: 백그라운드/가상 디스플레이 환경에서 rAF가 1~5fps로
    // 스로틀되어도 녹화 프레임이 일정하게 나오도록 한다.
    function loop() {
      if (!exportState) return;
      const elapsed = (performance.now() - wallStart) / 1000;
      const t = Math.min(elapsed, Math.max(0, total - 0.001));
      exportStepVideos(t);
      renderProject(fctx, t, { export: true });
      if (ec.width === W) ex.drawImage(fc, 0, 0); else ex.drawImage(fc, 0, 0, ec.width, ec.height);
      if (manualFrames) { try { vTrack.requestFrame(); } catch (e) { } }
      exportState.frameCount++;
      const pct = Math.min(100, Math.round((elapsed / total) * 100));
      if (pct !== exportState.lastPct) {
        exportState.lastPct = pct;
        $('#exportPct').textContent = pct + '%'; $('#exportBar').style.width = pct + '%';
      }
      if (elapsed >= total + 0.25) { try { rec.stop(); } catch (e) { } return; }
      frameN++;
      const delay = Math.max(0, wallStart + frameN * frameMs - performance.now());
      exportState.timer = setTimeout(loop, delay);
    }
    exportState.timer = setTimeout(loop, 0);
  }

  // ---------- MP4 (WebCodecs H.264/AAC + mp4-muxer) ----------
  async function startExportMp4() {
    if (state.exporting) return;
    if (!state.cuts.length) { toast('내보낼 컷이 없어요. 먼저 AI 자동 컷편집을 실행해 주세요'); return; }
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      exportSupport = Object.assign({}, exportSupport, { probed: true, mp4: false, reason: 'WebCodecs 미지원' });
      updateExportFormatUI();
      toast('이 브라우저는 MP4 미지원 → WebM으로 자동 전환했어요');
      startExportWebm(); return;
    }
    pause();
    CutAudio.stopAll(0.02);
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { }
    state.exporting = true;
    const total = totalDuration();
    const qSel = $('#exportQuality');
    const qh = qSel && qSel.value === '720' ? 720 : 1080;
    const plan = exportPlanMp4(qh, total, 0);
    const qw = plan.qw, qh2 = plan.qh2;
    const failToWebm = (why) => {
      state.exporting = false;
      const ov = $('#exportOverlay'); if (ov) ov.hidden = true;
      try { Bgm.stop(); } catch (e) { }
      try { CutAudio.stopAll(0.02); } catch (e) { }
      pauseAllVideos();
      toast('MP4 인코딩을 시작하지 못해 WebM으로 자동 전환해요' + (why ? ' (' + why + ')' : ''));
      startExportWebm();
    };
    // 1) 선택 화질에서 쓸 H.264 프로파일 탐지
    let codec = '';
    for (let i = 0; i < MP4_VIDEO_CANDS.length; i++) {
      try { const r = await VideoEncoder.isConfigSupported(mp4VideoConfig(MP4_VIDEO_CANDS[i], qw, qh2, qh)); if (r && r.supported) { codec = MP4_VIDEO_CANDS[i]; break; } } catch (e) { }
    }
    if (!codec) {
      exportSupport = Object.assign({}, exportSupport, { probed: true, mp4: false, reason: 'H.264 인코더 미지원' });
      updateExportFormatUI();
      failToWebm('H.264 미지원'); return;
    }
    // 2) 오디오: AAC 인코더 실동작 preflight (실패하면 무음 MP4)
    let ac = null; try { ac = Bgm.ensure ? Bgm.ensure() : null; } catch (e) { ac = null; }
    const audioRate = (ac && ac.sampleRate) || 48000;
    const wantAudio = projectHasAnyAudio();
    let hasAudio = false;
    if (wantAudio) { try { hasAudio = !!(await preflightAacEncode(audioRate)); } catch (e) { hasAudio = false; } }
    // 3) mp4-muxer 로드 (버전 고정 CDN 2곳, 실패 시 WebM 폴백)
    let lib = null;
    try { lib = await loadMp4Muxer(); } catch (e) { failToWebm('muxer 로드 실패'); return; }
    // 4) 인코더 구성 — 인코딩된 청크는 모아 두었다가 끝에 한 번에 mux (오디오 실패 시 무음 트랙 정리)
    const ec = document.createElement('canvas'); ec.width = qw; ec.height = qh2; const ex = ec.getContext('2d', { willReadFrequently: true });
    const fc = document.createElement('canvas'); fc.width = W; fc.height = H; const fctx = fc.getContext('2d', { willReadFrequently: true });
    let videoEncoder = null, audioEncoder = null;
    let encFatal = null, audioFatal = null, videoChunkCount = 0, audioChunkCount = 0;
    const videoParts = [], audioParts = [];
    try {
      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          try {
            const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
            videoParts.push({ data: d, type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration || Math.round(1e6 / MP4_FPS), meta: (videoChunkCount === 0 && meta) ? meta : null });
            videoChunkCount++;
          } catch (e) { encFatal = e; }
        },
        error: (e) => { encFatal = e; }
      });
      videoEncoder.configure(mp4VideoConfig(codec, qw, qh2, qh));
      if (hasAudio) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            try {
              const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
              audioParts.push({ data: d, type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration || 21333, meta: (audioChunkCount === 0 && meta) ? meta : null });
              audioChunkCount++;
            } catch (e) { audioFatal = e; }
          },
          error: (e) => { audioFatal = e; }
        });
        audioEncoder.configure(mp4AudioConfig(audioRate));
      }
    } catch (e) {
      try { if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close(); } catch (e2) { }
      try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch (e2) { }
      failToWebm('인코더 초기화 실패'); return;
    }
    // 5) 오디오 PCM 캡처 노드 (기존 WebM 경로와 같은 Bgm master + CutAudio bus를 탭)
    let cap = null;
    const audioChunks = [];
    if (hasAudio) {
      try {
        cap = await createPcmCapture(ac, (d) => { if (exportState && !exportState.cancelled) audioChunks.push({ l: d.l, r: d.r, ts: d.ts, frames: d.l.length }); });
      } catch (e) { cap = null; }
    }
    try { Bgm.start(0, false); } catch (e) { }
    exportState = { mode: 'mp4', ec, ex, fc, fctx, cancelled: false, timer: 0, frameCount: 0, lastPct: -1, codec: codec, qh: qh, qh2: qh2, qw: qw, hasAudio: hasAudio, videoEncoder: videoEncoder, audioEncoder: audioEncoder, cap: cap, audioChunks: audioChunks, audioRate: audioRate, loopStartUs: 0, keyFrames: 0, lastKeyT: 0, finishing: false, ts0Us: null, ts0Sec: 0 };
    state.lastCutKey = null;
    const ov = $('#exportOverlay'); if (ov) ov.hidden = false;
    const ot = $('#exportOverlayTitle'); if (ot) ot.textContent = 'MP4 인코딩 중…';
    $('#exportPct').textContent = '0%'; $('#exportBar').style.width = '0%';
    setExportOverlayNote('MP4 ' + qw + '×' + qh2 + ' · ' + codec + (hasAudio ? ' · AAC' : ' · 무음') + ' · 남은 프레임 ' + plan.expectedFrames + ' · 남은 시간 ' + total.toFixed(1) + '초');
    pauseAllVideos();
    state.media.forEach((m) => { if (m.kind === 'video' && m.el) { try { m.el.currentTime = 0; } catch (e) { } } });
    const wallStart = performance.now();
    exportState.wallStart = wallStart;
    if (cap && ac) { exportState.loopStartUs = Math.round(ac.currentTime * 1e6); try { cap.start(); } catch (e) { } }
    const frameMs = 1000 / MP4_FPS;
    let frameN = 0;
    function loop() {
      if (!exportState || exportState.mode !== 'mp4') return;
      if (exportState.cancelled) { finishMp4Cancel(); return; }
      if (encFatal) { finishMp4Abort('인코딩 오류', encFatal); return; }
      const elapsed = (performance.now() - wallStart) / 1000;
      const t = Math.min(elapsed, Math.max(0, total - 0.001));
      exportStepVideos(t);
      renderProject(fctx, t, { export: true });
      if (ec.width === W) ex.drawImage(fc, 0, 0); else ex.drawImage(fc, 0, 0, ec.width, ec.height);
      // 타임스탬프 = 실제 경과 시각(µs). 인코딩이 30fps보다 느린 기기에서도 재생 속도·길이가 타임라인과 일치한다.
      // 첫 프레임을 정확히 0으로 맞춘다(mp4-muxer는 첫 청크 타임스탬프 0을 요구).
      const rawTsUs = Math.round(elapsed * 1e6);
      if (exportState.ts0Us == null) { exportState.ts0Us = rawTsUs; exportState.ts0Sec = rawTsUs / 1e6; }
      const tsUs = rawTsUs - exportState.ts0Us;
      let vf = null;
      try {
        vf = new VideoFrame(ec, { timestamp: tsUs, duration: Math.round(1e6 / MP4_FPS) });
        const isKey = exportState.frameCount === 0 || (elapsed - exportState.lastKeyT) >= MP4_KEYFRAME_SEC;
        videoEncoder.encode(vf, { keyFrame: isKey });
        if (isKey) { exportState.keyFrames++; exportState.lastKeyT = elapsed; }
      } catch (e) { encFatal = e; } finally { if (vf) { try { vf.close(); } catch (e) { } } }
      exportState.frameCount++;
      exportState.lastT = t;
      const pct = Math.min(100, Math.round((elapsed / total) * 100));
      if (pct !== exportState.lastPct) {
        exportState.lastPct = pct;
        $('#exportPct').textContent = pct + '%'; $('#exportBar').style.width = pct + '%';
        setExportOverlayNote(formatElapsedNote('MP4 ' + qw + '×' + qh2 + ' · ' + codec + (hasAudio ? ' · AAC' : ' · 무음'), total, elapsed, exportState.frameCount));
      }
      if (elapsed >= total) { finishMp4Encode(); return; }
      frameN++;
      const delay = Math.max(0, wallStart + frameN * frameMs - performance.now());
      exportState.timer = setTimeout(loop, delay);
    }
    exportState.timer = setTimeout(loop, 0);

    async function finishMp4Encode() {
      const st = exportState;
      if (!st || st.mode !== 'mp4' || st.finishing) return;
      st.finishing = true;
      clearTimeout(st.timer);
      // 오디오 캡처 종료 → 마지막 버퍼 flush 메시지가 도착할 시간을 잠깐 준다
      if (st.cap) { try { st.cap.stop(); } catch (e) { } await new Promise((r) => setTimeout(r, 90)); }
      try { Bgm.stop(); } catch (e) { }
      try { CutAudio.stopAll(0.02); } catch (e) { }
      pauseAllVideos();
      // 남은 비디오 프레임 flush
      try { await st.videoEncoder.flush(); } catch (e) { encFatal = encFatal || e; }
      try { if (st.videoEncoder.state !== 'closed') st.videoEncoder.close(); } catch (e) { }
      if (exportState !== st || st.cancelled) { if (exportState === st) finishMp4Cancel(); return; }
      if (encFatal) { finishMp4Abort('비디오 인코딩 오류', encFatal); return; }
      // 오디오 PCM → AAC (1024프레임 블록)
      if (st.hasAudio && st.audioEncoder) {
        try {
          const targetDur = Math.max(0, ((st.lastT != null) ? Math.min(total, st.lastT + 1 / MP4_FPS) : total) - (st.ts0Sec || 0));
          const targetSamples = Math.max(0, Math.round(targetDur * st.audioRate));
          const pcm = pcmSliceFromChunks(st.audioChunks, st.loopStartUs, targetSamples, st.audioRate);
          st.audioSamples = pcm.samples; st.audioSkipped = pcm.skippedSamples;
          const CH = 1024;
          for (let off = 0; off < targetSamples; off += CH) {
            const n = Math.min(CH, targetSamples - off);
            const buf = new Float32Array(n * 2);
            buf.set(pcm.l.subarray(off, off + n), 0); buf.set(pcm.r.subarray(off, off + n), n);
            const ad = new AudioData({ format: 'f32-planar', sampleRate: st.audioRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(off / st.audioRate * 1e6), data: buf });
            try { st.audioEncoder.encode(ad); } catch (e) { audioFatal = audioFatal || e; }
            try { ad.close(); } catch (e) { }
            if (off % (CH * 400) === 0) await new Promise((r) => setTimeout(r, 0));
            if (exportState !== st || st.cancelled) { if (exportState === st) finishMp4Cancel(); return; }
          }
          await st.audioEncoder.flush();
        } catch (e) { audioFatal = audioFatal || e; }
      }
      try { if (st.audioEncoder && st.audioEncoder.state !== 'closed') st.audioEncoder.close(); } catch (e) { }
      if (exportState !== st || st.cancelled) { if (exportState === st) finishMp4Cancel(); return; }
      // mux: 오디오가 실제로 인코딩된 경우에만 오디오 트랙 포함 (실패 시 깨끗한 무음 MP4)
      const useAudio = !!(st.hasAudio && audioParts.length > 0 && !audioFatal);
      let target = null, buf = null;
      try {
        target = new lib.ArrayBufferTarget();
        const muxOpts = { target: target, video: { codec: 'avc', width: qw, height: qh2, frameRate: MP4_FPS }, fastStart: 'in-memory' };
        if (useAudio) muxOpts.audio = { codec: 'aac', numberOfChannels: 2, sampleRate: audioRate };
        const mux = new lib.Muxer(muxOpts);
        for (let i = 0; i < videoParts.length; i++) { const p = videoParts[i]; mux.addVideoChunkRaw(p.data, p.type, p.timestamp, p.duration, p.meta || undefined); }
        if (useAudio) for (let i = 0; i < audioParts.length; i++) { const p = audioParts[i]; mux.addAudioChunkRaw(p.data, p.type, p.timestamp, p.duration, p.meta || undefined); }
        mux.finalize();
        buf = target.buffer;
      } catch (e) { finishMp4Abort('MP4 마무리 오류', e); return; }
      if (!buf || !buf.byteLength) { finishMp4Abort('빈 MP4 결과', null); return; }
      try { if (st.cap) st.cap.dispose(); } catch (e) { }
      const blob = new Blob([buf], { type: 'video/mp4' });
      const head = new Uint8Array(buf, 0, Math.min(64, buf.byteLength));
      const magic = head.length >= 8 ? String.fromCharCode(head[4], head[5], head[6], head[7]) : '';
      const vidDuration = videoParts.length ? (videoParts[videoParts.length - 1].timestamp + videoParts[videoParts.length - 1].duration) / 1e6 : 0;
      state.exporting = false;
      const ovEl = $('#exportOverlay'); if (ovEl) ovEl.hidden = true;
      exportState = null;
      if (window.CutFlow) window.CutFlow.lastExport = { format: 'mp4', codec: st.codec, audio: useAudio, audioWant: st.hasAudio, audioChunks: audioChunkCount, audioSamples: st.audioSamples || 0, audioSkipped: st.audioSkipped || 0, audioError: audioFatal ? String((audioFatal && audioFatal.message) || audioFatal) : '', frames: st.frameCount, keyFrames: st.keyFrames, videoChunks: videoParts.length, size: blob.size, quality: st.qh, mime: 'video/mp4', magic: magic, duration: +vidDuration.toFixed(3), audioCaptureChunks: st.audioChunks.length };
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = 'cutflow_' + state.style + '_' + Date.now() + '.mp4';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { } }, 60000);
      state.time = 0; state.lastCutKey = null;
      updateTransport(); render();
      toast('✓ MP4 내보내기 완료! ' + (blob.size / 1024 / 1024).toFixed(1) + 'MB · ' + st.frameCount + '프레임' + (useAudio ? ' · AAC 오디오' : ' · 무음(AAC 미지원)'));
    }
  }
  function finishMp4Cancel() {
    const st = exportState; if (!st) return;
    exportState = null;
    state.exporting = false;
    try { if (st.cap) st.cap.dispose(); } catch (e) { }
    try { if (st.videoEncoder && st.videoEncoder.state !== 'closed') st.videoEncoder.close(); } catch (e) { }
    try { if (st.audioEncoder && st.audioEncoder.state !== 'closed') st.audioEncoder.close(); } catch (e) { }
    try { Bgm.stop(); } catch (e) { }
    try { CutAudio.stopAll(0.02); } catch (e) { }
    pauseAllVideos();
    const ov = $('#exportOverlay'); if (ov) ov.hidden = true;
    toast('내보내기를 취소했어요'); updateTransport(); render();
  }
  function finishMp4Abort(why, err) {
    const st = exportState; exportState = null;
    try { if (st && st.cap) st.cap.dispose(); } catch (e) { }
    try { if (st && st.videoEncoder && st.videoEncoder.state !== 'closed') st.videoEncoder.close(); } catch (e) { }
    try { if (st && st.audioEncoder && st.audioEncoder.state !== 'closed') st.audioEncoder.close(); } catch (e) { }
    try { Bgm.stop(); } catch (e) { }
    try { CutAudio.stopAll(0.02); } catch (e) { }
    pauseAllVideos();
    const ov = $('#exportOverlay'); if (ov) ov.hidden = true;
    state.exporting = false;
    if (window.CutFlow) window.CutFlow.lastExportError = String((err && err.message) || err || why || '');
    toast('MP4 ' + why + ' → WebM으로 자동 전환해 다시 내보내요');
    startExportWebm();
  }
  function cancelExport() {
    if (!exportState) return;
    exportState.cancelled = true;
    clearTimeout(exportState.timer);
    if (exportState.mode === 'mp4') { finishMp4Cancel(); return; }
    try { exportState.rec.stop(); } catch (e) { }
  }

  // ============================================================
  //  Cut list UI
  // ============================================================
  const thumbCache = new Map();
  const PLACEHOLDER_THUMB = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="88" height="112"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4d8d"/><stop offset="1" stop-color="#7c5cff"/></linearGradient></defs><rect width="88" height="112" fill="url(#g)"/><text x="44" y="64" font-size="28" text-anchor="middle">🎬</text></svg>');

  function makeThumbFromMedia(media, t) {
    const tc = document.createElement('canvas'); tc.width = 88; tc.height = 112; const x = tc.getContext('2d');
    x.fillStyle = '#111'; x.fillRect(0, 0, 88, 112);
    if (media.kind === 'sample') {
      media.drawFull(x, 88, 112, media.isVideo ? t : 0);
    } else if (media.el) {
      const sw = media.isVideo ? media.el.videoWidth : media.w; const sh = media.isVideo ? media.el.videoHeight : media.h;
      if (sw && sh) { const base = Math.max(88 / sw, 112 / sh); x.drawImage(media.el, (88 - sw * base) / 2, (112 - sh * base) / 2, sw * base, sh * base); }
    }
    try { return tc.toDataURL('image/jpeg', 0.72); } catch (e) { return PLACEHOLDER_THUMB; }
  }
  function captureVideoThumb(media, t, cb) {
    const v = media.el;
    if (!v || v.readyState < 1) { cb(null); return; }
    const done = () => {
      try {
        const tc = document.createElement('canvas'); tc.width = 88; tc.height = 112; const x = tc.getContext('2d');
        x.fillStyle = '#111'; x.fillRect(0, 0, 88, 112);
        const base = Math.max(88 / v.videoWidth, 112 / v.videoHeight);
        x.drawImage(v, (88 - v.videoWidth * base) / 2, (112 - v.videoHeight * base) / 2, v.videoWidth * base, v.videoHeight * base);
        cb(tc.toDataURL('image/jpeg', 0.72));
      } catch (e) { cb(null); }
    };
    const target = clamp(t, 0, Math.max(0, (v.duration || 0) - 0.06));
    if (Math.abs(v.currentTime - target) < 0.08 && v.readyState >= 2) { done(); return; }
    let finished = false;
    const onSeek = () => { if (finished) return; finished = true; v.removeEventListener('seeked', onSeek); done(); };
    v.addEventListener('seeked', onSeek);
    setTimeout(() => { if (!finished) { finished = true; v.removeEventListener('seeked', onSeek); cb(null); } }, 1200);
    try { v.currentTime = target; } catch (e) { if (!finished) { finished = true; cb(null); } }
  }
  function hydrateThumbs() {
    if (state.playing || state.exporting) return;
    $$('#cutList .cut-thumb').forEach((img) => {
      if (img.dataset.ready === '1') return;
      const idx = +img.closest('.cut-card').dataset.idx; const cut = state.cuts[idx]; if (!cut) return;
      const media = getMedia(cut.mediaId); if (!media) { img.dataset.ready = '1'; return; }
      const t0 = media.isVideo ? (cut.inTime + 0.05) : 0;
      const key = media.id + ':' + (media.isVideo ? Math.round(t0 * 10) : 0);
      if (thumbCache.has(key)) { img.src = thumbCache.get(key); img.dataset.ready = '1'; return; }
      if (media.kind === 'sample' || !media.isVideo) {
        const url = makeThumbFromMedia(media, t0); thumbCache.set(key, url); img.src = url; img.dataset.ready = '1';
      } else {
        img.dataset.ready = 'pending';
        if (!img.getAttribute('src')) img.src = PLACEHOLDER_THUMB;
        captureVideoThumb(media, t0, (url) => { if (url) { thumbCache.set(key, url); img.dataset.ready = '1'; img.src = url; } else { img.dataset.ready = '0'; } });
      }
    });
  }
  function optionsHtml(map, cur) {
    return Object.keys(map).map((k) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + escHtml(map[k]) + '</option>').join('');
  }
  function cutCardHTML(cut, i) {
    const media = getMedia(cut.mediaId);
    const isVid = !!(media && media.isVideo);
    const maxIn = isVid ? Math.max(0, round((media.duration || 0) - cut.duration, 2)) : 0;
    cut.inTime = clamp(cut.inTime || 0, 0, maxIn);
    const sbBasis = cut.basis && cut.basis.mode === 'storyboard';
    const autoBadge = cut.autoTrim ? '<span class="badge auto" title="' + (sbBasis ? '스토리보드 엔진이 고른 구간 (이벤트 분석 기반)' : '자동으로 고른 구간 (밝기·움직임·오디오 휴리스틱)') + '">' + (sbBasis ? '스토리보드 컷' : '자동 컷 구간') + '</span>' : '';
    const hlInfo = cut.autoTrim && cut.hl && cut.hl.highlight === false ? '<span class="badge vid">원본 구간</span>' : '';
    const bLow = cut.basis && cut.basis.mode === 'vision' && cut.basis.qualityScore != null && cut.basis.qualityScore <= 2;
    const lowBadge = bLow ? '<span class="badge lowq" title="AI 품질 점수 ' + cut.basis.qualityScore + '/5 — 교체·삭제를 권장해요">⚠ 저품질 ' + cut.basis.qualityScore + '/5</span>' : '';
    const beatBadge = (cut.basis && cut.basis.storyBeat) ? '<span class="badge beat" title="스토리라인 단계에 배치된 컷">🗺 스토리 ' + cut.basis.storyBeat + '단계: ' + escHtml(cut.basis.storyBeatName || '') + '</span>' : '';
    const trBadge = transBadgeHTML(i);
    const gradeBadge = cut.grade ? '<span class="badge grade" title="이 컷만 개별 색보정 적용 중">🎨 ' + escHtml(gradePresetLabel(normalizeGrade(cut.grade))) + '</span>' : '';
    const frameBadgeTxt = framingBadgeText(cut);
    const frameBadge = frameBadgeTxt ? '<span class="badge frame" title="이 컷의 프레이밍·모션 설정">🎞 ' + escHtml(frameBadgeTxt) + '</span>' : '';
    const trDurSel = '<select data-field="transDur" aria-label="전환 길이">' + optionsHtml({ auto: '길이: 기본 (' + (Number(state.transDur) || 0.4) + 's)', '0.25': '길이: 0.25초', '0.4': '길이: 0.4초', '0.6': '길이: 0.6초' }, String(cut.transDur || 'auto')) + '</select>';
    return '' +
      '<div class="cut-head">' +
        '<span class="drag-handle" draggable="true" title="드래그해서 순서 변경" aria-label="순서 변경 핸들">⋮⋮</span>' +
        '<img class="cut-thumb" alt="" src="' + PLACEHOLDER_THUMB + '">' +
        '<div class="cut-title">' +
          '<div class="cut-no">#' + (i + 1) + ' <span class="badge ' + (isVid ? 'vid' : 'pic') + '">' + (isVid ? '🎬 영상' : '🖼 사진') + '</span> ' + autoBadge + ' ' + hlInfo + ' ' + lowBadge + ' ' + beatBadge + ' ' + gradeBadge + ' ' + frameBadge + '</div>' +
          '<div class="cut-name">' + escHtml(media ? media.name : '삭제된 소스') + '</div>' +
          '<div class="cut-tr-row">' + trBadge + '</div>' +
        '</div>' +
        '<div class="cut-tools">' +
          '<button type="button" class="icon-btn" data-act="left" ' + (i === 0 ? 'disabled' : '') + ' title="앞으로 이동">◀</button>' +
          '<button type="button" class="icon-btn" data-act="right" ' + (i === state.cuts.length - 1 ? 'disabled' : '') + ' title="뒤로 이동">▶</button>' +
          '<button type="button" class="icon-btn" data-act="dup" title="복제">⧉</button>' +
          '<button type="button" class="icon-btn" data-act="del" title="삭제">🗑</button>' +
        '</div>' +
      '</div>' +
      '<div class="cut-grid">' +
        '<div class="cut-field"><label>컷 길이 <output data-out="dur">' + cut.duration.toFixed(1) + '초</output></label>' +
          '<input type="range" data-field="duration" min="0.4" max="' + (isVid ? Math.min(8, Math.max(0.4, media.duration)).toFixed(1) : '8') + '" step="0.1" value="' + cut.duration.toFixed(1) + '"></div>' +
        '<div class="cut-field"><label>전환 효과 <span class="as-opt">컷별 override</span></label><select data-field="transition">' + optionsHtml(TRANS_LABEL, normTransType(cut.transition) || 'auto') + '</select></div>' +
        '<div class="cut-field"><label>전환 길이</label>' + trDurSel + '</div>' +
        (isVid ?
          '<div class="cut-field"><label>시작점 <output data-out="in">' + fmtTime(cut.inTime) + '</output></label>' +
          '<input type="range" data-field="inTime" min="0" max="' + maxIn.toFixed(2) + '" step="0.1" value="' + cut.inTime.toFixed(1) + '"></div>' +
          '<div class="cut-field"><label>모션(켄번즈)</label><select data-field="motion">' + optionsHtml(MOTION_LABEL, cut.motion || 'none') + '</select></div>'
          :
          '<div class="cut-field"><label>모션(켄번즈)</label><select data-field="motion">' + optionsHtml(MOTION_LABEL, cut.motion || 'zoomIn') + '</select></div>') +
        '<div class="cut-field wide"><label>컷 설명 메모 <span class="as-opt">선택 — 자막 생성에 반영</span></label>' +
          '<input type="text" data-field="memo" maxlength="60" value="' + escHtml(cut.memo || '') + '" placeholder="예) 채아 웃는 장면 · 별내 카페 창가 — Gemini 키 없이도 이 내용으로 자막을 만들어요"></div>' +
        '<div class="cut-field wide"><label>컷 자막 <span style="font-weight:600;color:var(--muted)">*강조*</span></label>' +
          '<input type="text" data-field="text" value="' + escHtml(cut.text || '') + '" placeholder="이 컷에 표시할 자막 (비워 두면 자막 없음)"></div>' +
      '</div>' +
      cutBasisHTML(cut);
  }
  function cutBasisHTML(cut) {
    const b = cut.basis; if (!b) return '';
    if (b.mode === 'storyboard') {
      const arc = b.storyRole || b.arc || 'setup';
      const vb = b.source === 'vision' || b.engine === 'vision';
      const lowQ = vb && b.qualityScore != null && b.qualityScore <= 2;
      const tagChips = (b.tags || []).map((t) => SB_TAG[t] ? '<span class="sb-tag ' + SB_TAG[t].c + '">' + SB_TAG[t].e + ' ' + SB_TAG[t].l + '</span>' : '').join('');
      const beatChip = b.storyBeat ? '<span class="as-chip beat">🗺 스토리 ' + b.storyBeat + '단계: ' + escHtml(b.storyBeatName || '') + '</span>' + (b.beatWeak ? '<span class="as-chip short">⚠ 이 단계 컷이 부족해요</span>' : '') : '';
      const chips = '<div class="cut-basis" title="스토리보드 엔진이 배치한 컷">' +
        beatChip + '<span class="as-chip story story-' + arc + '">' + (ARC_NAME[arc] || arc) + '</span>' + tagChips +
        (vb ? '<span class="as-chip vision">👁 화면 관찰</span>' : '<span class="as-chip">🖥 로컬 신호</span>') +
        (b.qualityScore != null ? '<span class="as-chip quality' + (lowQ ? ' low' : '') + '">품질 ' + b.qualityScore + '/5' + (lowQ ? ' ⚠' : '') + '</span>' : '') +
        '<span class="as-chip">' + Number(cut.duration).toFixed(1) + 's</span>' +
        '<span class="as-chip count">' + ((cut.text || '').trim() ? asCharCount(cut.text) : 0) + '자</span></div>';
      const obs = b.observed ? '<div class="cut-obs"><b>👁 화면 관찰</b>' + escHtml(b.observed) + '</div>' : '';
      const reason = b.reason ? '<div class="cut-reason">선정 이유 · ' + escHtml(b.reason) + '</div>' : '';
      return chips + obs + reason;
    }
    const vision = b.mode === 'vision';
    const lowQ = vision && b.qualityScore != null && b.qualityScore <= 2;
    const roleChip = (vision && b.storyRole && STORY_ROLE_LABEL[b.storyRole])
      ? '<span class="as-chip story story-' + b.storyRole + '">' + STORY_ROLE_LABEL[b.storyRole] + '</span>'
      : '<span class="as-chip ' + (b.role === 'climax' ? 'role climax' : 'role') + '">' + (AS_ROLE_LABEL[b.role] || b.role || '') + '</span>';
    const qChip = (vision && b.qualityScore != null) ? '<span class="as-chip quality' + (lowQ ? ' low' : '') + '">품질 ' + b.qualityScore + '/5' + (lowQ ? ' ⚠' : '') + '</span>' : '';
    const recChip = (vision && b.recommendedSec != null && Math.abs((Number(b.recommendedSec) || 0) - cut.duration) >= 0.05) ? '<span class="as-chip rec" title="AI 추천 길이">추천 ' + Number(b.recommendedSec).toFixed(1) + 's</span>' : '';
    const chips = '<div class="cut-basis" title="' + escHtml(vision ? 'Gemini Vision이 실제 프레임에서 본 내용' : '기본 모드 자막 생성 근거') + '">' +
      roleChip + qChip +
      '<span class="as-chip">' + Number(b.dur || cut.duration).toFixed(1) + 's</span>' +
      (vision
        ? '<span class="as-chip vision">👁 화면 관찰</span><span class="as-chip">' + escHtml(b.model || 'Gemini Vision') + '</span>'
        : '<span class="as-chip">' + escHtml(AS_SOURCE_LABEL[b.source] || '기본 문장') + '</span><span class="as-chip">기본 모드</span>') +
      recChip +
      '<span class="as-chip count">' + (b.chars || asCharCount(cut.text || '')) + '자</span></div>';
    const obs = b.observed ? '<div class="cut-obs">' + (vision ? '<b>👁 화면 관찰</b>' : '') + escHtml(b.observed) + '</div>' : '';
    const reason = vision && b.reason ? '<div class="cut-reason">근거 · ' + escHtml(b.reason) + '</div>' : '';
    return chips + obs + reason;
  }
  function renderCuts() {
    const list = $('#cutList'); const cuts = state.cuts;
    $('#cutEmpty').style.display = cuts.length ? 'none' : 'block';
    $('#cutSummary').textContent = cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초';
    if (!cuts.length) { list.innerHTML = ''; return; }
    const frag = document.createDocumentFragment();
    cuts.forEach((cut, i) => {
      const media = getMedia(cut.mediaId);
      if (media && media.isVideo) { const maxIn = Math.max(0, round(media.duration - cut.duration, 2)); cut.inTime = clamp(cut.inTime || 0, 0, maxIn); }
      const card = document.createElement('div');
      card.className = 'cut-card' + (i === findCutIndexAt(state.time) ? ' active' : '');
      card.dataset.idx = i;
      card.innerHTML = cutCardHTML(cut, i);
      frag.appendChild(card);
    });
    list.innerHTML = ''; list.appendChild(frag);
    hydrateThumbs();
  }
  function moveCut(from, to) {
    if (from === to || from < 0 || to < 0 || from >= state.cuts.length || to >= state.cuts.length) return;
    const [c] = state.cuts.splice(from, 1);
    state.cuts.splice(to, 0, c);
    state.cuts[0].transition = 'auto';
    state._storySig = null;
    if (state.time > totalDuration()) state.time = totalDuration();
    renderCuts(); updateTimeline(); render(); updateTransport();
    History.push('컷 순서 이동');
  }
  function duplicateCut(idx) {
    const c = state.cuts[idx]; if (!c) return;
    const copy = Object.assign({}, c, { id: uid(), autoTrim: false });
    state.cuts.splice(idx + 1, 0, copy);
    renderCuts(); updateTimeline(); render(); updateTransport();
    History.push('컷 복제');
    toast('컷을 복제했어요');
  }
  function deleteCut(idx) {
    if (!state.cuts[idx]) return;
    state.cuts.splice(idx, 1);
    if (state.cuts.length && state.cuts[0]) state.cuts[0].transition = 'auto';
    state._storySig = null;
    if (state.time > totalDuration()) state.time = totalDuration();
    renderCuts(); updateTimeline(); render(); updateTransport();
    History.push('컷 삭제');
  }

  // ============================================================
  //  UI renderers (style cards, presets, etc.)
  // ============================================================
  function renderStyleCards() {
    $('#styleCards').innerHTML = Object.keys(STYLES).map((id) => {
      const s = STYLES[id]; const on = state.style === id;
      return '<button type="button" class="style-card' + (on ? ' on' : '') + '" data-style="' + id + '" role="radio" aria-checked="' + on + '">' +
        '<span class="sc-check">✓</span>' +
        '<div class="sc-emo">' + s.emoji + '</div>' +
        '<div class="sc-name">' + escHtml(s.name) + '</div>' +
        '<div class="sc-desc">' + escHtml(s.desc) + '</div>' +
        '<div class="sc-meta"><span>' + s.minCut + '~' + s.maxCut + '초 컷</span><span>' + s.bpm + 'BPM</span><span>' + s.samples.length + '개 샘플 자막</span></div>' +
        '</button>';
    }).join('');
  }
  function renderPresetButtons() {
    $('#subPresetBtns').innerHTML = Object.keys(SUBS).map((id) => {
      const P = SUBS[id]; const on = state.subPreset === id;
      return '<button type="button" class="preset-card' + (on ? ' on' : '') + '" data-preset="' + id + '" role="radio" aria-checked="' + on + '">' +
        '<div class="pv ' + P.pv + '">' + PRESET_PREVIEW[id] + '</div><div class="pn">' + escHtml(P.name) + '</div></button>';
    }).join('');
  }
  function syncSubUI() {
    $('#accentColor').value = state.accent;
    $('#subSize').value = state.subSize;
    $('#subSizeVal').textContent = Math.round(state.subSize * 100) + '%';
    $('#subOn').checked = state.subsOn;
    $$('#posBtns button').forEach((b) => b.classList.toggle('on', b.dataset.pos === state.subPos));
    $$('#subPresetBtns .preset-card').forEach((b) => { const on = b.dataset.preset === state.subPreset; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $$('#subAnimBtns button').forEach((b) => { const on = b.dataset.anim === state.subAnim; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    const ahl = $('#subAutoHl'); if (ahl) ahl.checked = !!state.subAutoHl;
    const sz = $('#safeZoneSel'); if (sz) sz.value = state.safeZone || 'off';
    const szq = $('#safeZoneQuick'); if (szq) szq.value = state.safeZone || 'off';
    const stg = $('#safeToggleBtn'); if (stg) { const on = (state.safeZone || 'off') !== 'off'; stg.classList.toggle('on', on); stg.title = on ? '안전 영역 가이드 끄기' : '안전 영역 가이드 켜기 (Shorts로 시작)'; }
    updateSafeZoneUI();
  }
  function syncBgmUI() {
    $$('#bgmBtns button').forEach((b) => b.classList.toggle('on', b.dataset.mood === state.mood));
    const s = STYLES[state.style];
    $('#bgmTempo').textContent = 'BPM ' + s.bpm;
    $('#bgmVol').value = state.bgmVol;
    $('#bgmVolVal').textContent = Math.round(state.bgmVol * 100) + '%';
  }
  // v0.11.0 — 오토 더킹 · 선택 컷 오디오/효과음 UI 동기화
  function audioCutIndex() {
    const n = state.cuts.length; if (!n) return -1;
    return (selectedCutIdx >= 0 && selectedCutIdx < n) ? selectedCutIdx : 0;
  }
  function syncAudioMixUI() {
    const don = $('#duckOn'); if (don) don.checked = state.duckOn !== false;
    const sid = duckStrengthId(state.duckStrength);
    $$('#duckSeg button').forEach((b) => b.classList.toggle('on', b.dataset.duck === sid));
    const hint = $('#duckDbHint'); if (hint) hint.textContent = duckGainDb(sid) + 'dB';
    syncCutAudioUI();
  }
  function syncCutAudioUI() {
    const sel = $('#cutAudioSel');
    const idx = audioCutIndex();
    if (sel) {
      sel.innerHTML = '';
      if (!state.cuts.length) {
        const o = document.createElement('option'); o.value = ''; o.textContent = '컷 없음'; sel.appendChild(o); sel.disabled = true;
      } else {
        sel.disabled = false;
        state.cuts.forEach((c, i) => {
          const o = document.createElement('option'); o.value = String(i);
          const t = stripStars(c.text || '').trim();
          o.textContent = '#' + (i + 1) + ' · ' + (Number(c.duration) || 0).toFixed(1) + '초' + (t ? ' · ' + t.slice(0, 10) : '');
          sel.appendChild(o);
        });
        sel.value = String(idx);
      }
    }
    const cut = idx >= 0 ? state.cuts[idx] : null;
    const dis = !cut;
    const p = cutAudioParams(cut);
    const rawVol = cut ? (cut.vol == null ? 1 : Number(cut.vol)) : 1;
    const vol = $('#cutVol'), volv = $('#cutVolVal'), mute = $('#cutMute');
    const fi = $('#cutFadeIn'), fo = $('#cutFadeOut'), sfx = $('#cutSfx'), pv = $('#sfxPreviewBtn');
    if (vol) { vol.disabled = dis; vol.value = String(rawVol); }
    if (volv) volv.textContent = Math.round(rawVol * 100) + '%';
    if (mute) { mute.disabled = dis; mute.checked = !!(cut && cut.muted); }
    if (fi) { fi.disabled = dis; fi.value = String(cut ? (Number(cut.fadeIn) || 0) : 0); }
    if (fo) { fo.disabled = dis; fo.value = String(cut ? (Number(cut.fadeOut) || 0) : 0); }
    if (sfx) { sfx.disabled = dis; sfx.value = p.sfx || 'none'; }
    if (pv) pv.disabled = dis || (p.sfx || 'none') === 'none';
  }
  function selectedAudioCut() {
    const idx = audioCutIndex();
    if (idx < 0) { toast('먼저 컷을 만들어 주세요'); return null; }
    return state.cuts[idx] || null;
  }
  function applyCutVolLive(cut) {
    if (!cut || !state.playing) return;
    const curIdx = findCutIndexAt(state.time);
    const curCut = curIdx >= 0 ? state.cuts[curIdx] : null;
    if (!curCut || curCut.id !== cut.id) return;
    try { CutAudio.rampTo(getMedia(cut.mediaId), cutVolValue(cut)); } catch (e) { }
  }
  function setStyle(id) {
    if (!STYLES[id]) return;
    state.style = id;
    const s = STYLES[id];
    state.subPreset = s.subPreset; state.accent = s.accent; state.mood = s.mood;
    renderStyleCards(); renderPresetButtons(); syncSubUI(); syncBgmUI();
    if (state.playing && state.mood !== 'off') Bgm.start(state.time, false);
    render();
    History.push('스타일 변경');
    toast('스타일 「' + s.name + '」 적용 — 자막·BGM 기본값도 바뀌었어요. [AI 자동 컷편집]을 다시 누르면 이 스타일로 컷을 새로 짭니다');
  }

  // ============================================================
  //  STT demo (Web Speech API) — honest, browser-only
  // ============================================================
  let recog = null, recogActive = false, recogBase = '';
  function toggleSTT() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const st = $('#sttStatus'); const btn = $('#sttBtn');
    if (!SR) {
      st.hidden = false; st.className = 'notice';
      st.textContent = '이 브라우저는 Web Speech API 음성 인식을 지원하지 않아요 (Chrome·Edge 데스크톱 권장). Whisper 전사는 정식 버전에서 서버 연동 예정입니다.';
      return;
    }
    if (recogActive) { try { recog.stop(); } catch (e) { } return; }
    try {
      recog = new SR(); recog.lang = 'ko-KR'; recog.continuous = true; recog.interimResults = true;
      const cur = $('#scriptInput').value.trim();
      recogBase = cur ? cur + '\n' : '';
      let finalText = '';
      recog.onstart = () => {
        recogActive = true; btn.textContent = '⏹ 인식 중지'; st.hidden = false; st.className = 'notice soft';
        st.textContent = '🎤 듣고 있어요… 말씀하세요. (브라우저 음성 인식 데모 · 인식은 브라우저/OS 음성 서비스를 거칩니다)';
      };
      recog.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript + ' '; else interim += r[0].transcript;
        }
        $('#scriptInput').value = (recogBase + finalText + interim).trim();
      };
      recog.onerror = (ev) => {
        recogActive = false; btn.textContent = '🎤 STT 데모 (브라우저 음성 인식)'; st.hidden = false; st.className = 'notice err';
        st.textContent = '음성 인식 오류: ' + (ev && ev.error ? ev.error : 'unknown') + ' — 마이크 권한과 네트워크를 확인해 주세요.';
      };
      recog.onend = () => {
        recogActive = false; btn.textContent = '🎤 STT 데모 (브라우저 음성 인식)';
        if (st.textContent.indexOf('🎤') === 0) { st.className = 'notice ok'; st.textContent = '✓ 인식 결과를 대본에 넣었어요. [⚡ 대본 자동 싱크]를 눌러 컷에 배분하세요.'; }
      };
      recog.start();
    } catch (e) {
      st.hidden = false; st.className = 'notice err'; st.textContent = '음성 인식을 시작하지 못했어요: ' + e.message;
    }
  }

  // ---- v0.6 전환 UI (스테이지 전환 바 + 컷 카드 배지) ----
  function renderTransUI() {
    const sel = $('#transPreset'); if (!sel) return;
    if (!sel.options.length) sel.innerHTML = optionsHtml(TRANS_LABEL, state.transition || 'auto');
    sel.value = TRANS_TYPES.indexOf(state.transition) >= 0 ? state.transition : 'auto';
    $$('#transChips button').forEach((b) => b.classList.toggle('on', Math.abs((parseFloat(b.dataset.tdur) || 0.4) - (Number(state.transDur) || 0.4)) < 0.001));
    const note = $('#transNote');
    if (note) note.textContent = (state.transition === 'auto'
      ? '✨ 자동: 같은 장면 계열은 부드러운 크로스 디졸브, 아크·분위기가 바뀌는 곳은 살짝 긴 디졸브·블랙/화이트 페이드, 하이라이트 진입은 짧은 소프트 줌 디졸브.'
      : ('🎬 ' + (TRANS_LABEL[state.transition] || state.transition) + '을 컷 경계마다 적용합니다.')) +
      ' 전환 길이 ' + (Number(state.transDur) || 0.4) + 's · 개별 컷은 컷 카드에서 따로 바꿀 수 있어요.';
  }
  function setTransPreset(v) {
    if (TRANS_TYPES.indexOf(v) < 0) return;
    state.transition = v; lsSet(TRANS_LS, v);
    renderTransUI(); renderCuts(); render();
    History.push('전환 스타일 변경');
    toast(v === 'auto' ? '✨ 자동 자연 전환 — 장면 계열·아크·분위기에 맞춰 컷마다 전환을 고릅니다' : '컷 전환 스타일 「' + (TRANS_LABEL[v] || v) + '」 적용');
  }
  function setTransDur(v) {
    v = parseFloat(v); if (!(v > 0)) return;
    state.transDur = v; lsSet(TRANS_DUR_LS, String(v));
    renderTransUI(); renderCuts(); render();
    History.push('전환 길이 변경');
    toast('전환 길이 ' + v + '초 — 컷별로 길이를 따로 정한 컷은 그 값이 우선해요');
  }
  function updateStoryEngineNote() {
    const note = $('#storyEngineNote'); if (!note) return;
    note.textContent = activeGeminiKey()
      ? '👁 Gemini 키 저장됨 → 실제 프레임을 보고 단계별 배치·자막·전환을 AI가 정합니다 (실패 시 로컬 유지 · 자동 폴백 ' + (geminiFallbackOn() ? 'ON' : 'OFF') + ')'
      : '🖥 로컬 무료 모드 → 시각·오디오 신호·파일명·컷 메모·시간 순서로 단계에 매칭합니다 (0원). Gemini 키를 넣으면 화면 내용까지 읽어 배치합니다.';
  }

  // ============================================================
  //  v0.7 — 실행 취소/다시 실행(Undo/Redo) + 프로젝트 자동 저장(IndexedDB)
  //  · 편집 상태 스냅샷 스택(최대 40단계 · 깊은 복사 · 원본 Blob 제외)
  //  · 디바운스 자동 저장(800ms) · 용량 상한 100MB · QuotaExceeded 폴백 · 복구 배너
  // ============================================================
  const APP_VERSION = '0.13.0-motion-caption';
  const HIST_LIMIT = 40;
  const AUTOSAVE_DEBOUNCE = 800;
  const DRAFT_DB = 'cutflow_drafts_v1';
  const DRAFT_STORE = 'drafts';
  const BLOB_STORE = 'blobs';
  const DRAFT_KEY = 'current';
  const BLOB_LIMIT = 100 * 1024 * 1024; // 원본 이미지·영상 Blob 저장 상한 100MB

  function cloneJSON(v) {
    if (v == null) return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return null; }
  }
  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!el.isContentEditable;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(ts) {
    const d = new Date(ts || Date.now());
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtSavedAt(ts) {
    const d = new Date(ts || Date.now()); const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return (sameDay ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + fmtClock(ts);
  }

  function captureUiFields() {
    return {
      script: ($('#scriptInput') && $('#scriptInput').value) || '',
      storyInput: ($('#storyInput') && $('#storyInput').value) || '',
      asTopic: ($('#asTopic') && $('#asTopic').value) || '',
      asTone: asState.tone || 'friendly'
    };
  }

  // 편집 상태만 깊은 복사 — 대용량 원본 비디오 Blob·미디어 DOM(el/url)은 제외하고 클립 메타·ID 참조만
  function snapshotCore() {
    return {
      v: 1,
      projectName: state.projectName || '',
      style: state.style || 'vlog',
      subPreset: state.subPreset, subPos: state.subPos, subSize: state.subSize, accent: state.accent, subsOn: !!state.subsOn,
      subAnim: state.subAnim || 'fade', subAutoHl: !!state.subAutoHl, safeZone: state.safeZone || 'off',
      voiceURI: state.voiceURI || '', ttsRate: state.ttsRate, ttsPitch: state.ttsPitch, ttsOn: !!state.ttsOn,
      mood: state.mood, bgmVol: state.bgmVol,
      duckOn: state.duckOn !== false, duckStrength: duckStrengthId(state.duckStrength),
      grade: cloneJSON(state.grade || defaultGrade()) || defaultGrade(), gradeScope: state.gradeScope === 'cut' ? 'cut' : 'all',
      editMode: state.editMode, transition: state.transition, transDur: state.transDur,
      storyBeats: cloneJSON(state.storyBeats || []), storyTpl: state.storyTpl || '',
      // v0.13.0 — 컷 프레이밍·모션 정규화 포함(구버전 컷도 기본값으로 채워 스냅샷·드래프트에 기록)
      cuts: (cloneJSON(state.cuts || []) || []).map(function (c) { try { return normalizeCutFraming(c); } catch (e) { return c; } }),
      storyboard: cloneJSON(state.storyboard || null),
      ui: captureUiFields()
    };
  }

  function applyCore(core) {
    core = core || {};
    state.projectName = core.projectName || '';
    if (STYLES[core.style]) state.style = core.style;
    if (SUBS[core.subPreset]) state.subPreset = core.subPreset;
    if (core.subPos) state.subPos = core.subPos;
    state.subSize = Number(core.subSize) || 1;
    state.accent = core.accent || state.accent;
    state.subsOn = core.subsOn !== false;
    state.subAnim = SUB_ANIM_IDS.indexOf(core.subAnim) >= 0 ? core.subAnim : 'fade';
    state.subAutoHl = core.subAutoHl === true;
    state.safeZone = SAFE_ZONE_IDS.indexOf(core.safeZone) >= 0 ? core.safeZone : 'off';
    state.voiceURI = core.voiceURI || '';
    state.ttsRate = Number(core.ttsRate) || 1;
    state.ttsPitch = Number(core.ttsPitch) || 1;
    state.ttsOn = core.ttsOn !== false;
    state.mood = core.mood || 'pop';
    state.bgmVol = (core.bgmVol != null && !isNaN(Number(core.bgmVol))) ? Number(core.bgmVol) : 0.5;
    // v0.11.0 — 구버전 스냅샷·드래프트에는 없는 필드 → 기본값(더킹 켜짐 · 중) 폴백
    state.duckOn = core.duckOn !== false;
    state.duckStrength = duckStrengthId(core.duckStrength);
    // v0.12.0 — 색보정 전역값 + 컷별 오버라이드(구버전 스냅샷은 기본값·오버라이드 없음으로 폴백)
    state.grade = normalizeGrade(core.grade);
    state.gradeScope = core.gradeScope === 'cut' ? 'cut' : 'all';
    if (EDIT_MODES[core.editMode]) state.editMode = core.editMode;
    if (TRANS_TYPES.indexOf(core.transition) >= 0) state.transition = core.transition;
    if (Number(core.transDur) > 0) state.transDur = clamp(Number(core.transDur), 0.15, 0.9);
    state.storyBeats = cloneJSON(core.storyBeats || []) || [];
    state.storyTpl = core.storyTpl || '';
    state.cuts = cloneJSON(core.cuts || []) || [];
    state.cuts.forEach((c) => { try { normalizeCutAudio(c); normalizeCutGrade(c); normalizeCutFraming(c); } catch (e) { } });
    state.storyboard = cloneJSON(core.storyboard || null);
    const ui = core.ui || {};
    const sIn = $('#scriptInput'); if (sIn) sIn.value = ui.script || '';
    const stIn = $('#storyInput'); if (stIn) stIn.value = ui.storyInput || '';
    const topic = $('#asTopic'); if (topic) topic.value = ui.asTopic || '';
    if (AS_TONES[ui.asTone]) asState.tone = ui.asTone;
    asState.topic = ui.asTopic || '';
    if (state.time > totalDuration()) state.time = totalDuration();
    state.lastCutKey = null;
    state._storySig = null;
  }

  function refreshUIAfterRestore() {
    const pn = $('#projectName'); if (pn) pn.value = state.projectName || '';
    try { resetAutoScriptState(); } catch (e) { }
    renderStyleCards(); renderPresetButtons(); syncSubUI(); syncBgmUI(); syncAudioMixUI(); renderAutoScriptTones(); syncGradeUI(); syncFramingUI();
    renderEditModes(); renderTransUI(); renderStoryTemplates(); renderStoryBeats(); updateStoryEngineNote();
    renderMediaList(); renderSourceCards(); renderStoryboard(); applyViewVisibility();
    renderCuts(); updateTimeline(); render(); updateTransport();
    const vr = $('#voiceSelect'); if (vr && state.voiceURI) { try { vr.value = state.voiceURI; } catch (e) { } }
    const tr = $('#ttsRate'); if (tr) tr.value = state.ttsRate;
    const trv = $('#ttsRateVal'); if (trv) trv.textContent = Number(state.ttsRate).toFixed(2) + '×';
    const tp = $('#ttsPitch'); if (tp) tp.value = state.ttsPitch;
    const tpv = $('#ttsPitchVal'); if (tpv) tpv.textContent = Number(state.ttsPitch).toFixed(2);
    const ton = $('#ttsOn'); if (ton) ton.checked = !!state.ttsOn;
    const acc = $('#accentColor'); if (acc) acc.value = state.accent;
  }

  // ---- Undo / Redo 스택 ----
  const History = (function () {
    let stack = []; let idx = -1; let mute = 0; let applying = false; let lastCoalesce = { key: '', at: 0 };
    function makeEntry(label) {
      const core = snapshotCore();
      const mediaSig = state.media.map(function (m) { return m.id + (m.needsRelink ? '~R' : '') + ((m.el || m.kind === 'sample' || m.kind === 'video' && m.url) ? '' : '~N'); }).join(',');
      return { core: core, media: state.media.slice(), key: JSON.stringify(core) + '|M:' + mediaSig, label: label || '', at: Date.now() };
    }
    function updateUI() {
      const u = Math.max(0, idx), r = Math.max(0, stack.length - 1 - idx);
      const ub = $('#undoBtn'), rb = $('#redoBtn');
      if (ub) { ub.disabled = u <= 0; ub.textContent = '↶ 실행 취소' + (u ? ' (' + u + ')' : ''); ub.innerHTML = '↶ <span class="btn-lbl">실행 취소</span>' + (u ? ' <span class="btn-cnt">(' + u + ')</span>' : ''); ub.title = u ? ('실행 취소 (Ctrl/Cmd+Z) — 남은 ' + u + '단계') : '실행 취소할 작업이 없어요'; }
      if (rb) { rb.disabled = r <= 0; rb.textContent = '↷ 다시 실행' + (r ? ' (' + r + ')' : ''); rb.innerHTML = '↷ <span class="btn-lbl">다시 실행</span>' + (r ? ' <span class="btn-cnt">(' + r + ')</span>' : ''); rb.title = r ? ('다시 실행 (Ctrl/Cmd+Shift+Z · Ctrl+Y) — 남은 ' + r + '단계') : '다시 실행할 작업이 없어요'; }
      const info = $('#histInfo'); if (info) info.textContent = '기록 ' + Math.max(0, idx) + '/' + HIST_LIMIT;
    }
    function reset() {
      stack = [makeEntry('시작')]; idx = 0; lastCoalesce = { key: '', at: 0 }; updateUI();
    }
    function push(label, opts) {
      opts = opts || {};
      if (mute > 0 || applying) return false;
      if (!stack.length) reset();
      const entry = makeEntry(label);
      if (idx >= 0 && stack[idx] && stack[idx].key === entry.key) { updateUI(); return false; }
      const now = Date.now(); const ck = opts.coalesce || '';
      if (ck && lastCoalesce.key === ck && (now - lastCoalesce.at) < (opts.window || 1200) && idx >= 0) {
        entry.label = label || stack[idx].label;
        stack[idx] = entry;
        lastCoalesce.at = now; updateUI(); scheduleAutosave(); return true;
      }
      if (idx < stack.length - 1) stack = stack.slice(0, idx + 1);
      stack.push(entry);
      if (stack.length > HIST_LIMIT + 1) stack.shift();
      idx = stack.length - 1;
      lastCoalesce = { key: ck, at: now };
      updateUI(); scheduleAutosave();
      return true;
    }
    function applyAt(i) {
      applying = true;
      try {
        const e = stack[i];
        state.media = e.media.slice();
        applyCore(e.core);
        refreshUIAfterRestore();
      } finally { applying = false; }
    }
    function undo() {
      if (idx <= 0) return false;
      const lbl = stack[idx].label;
      idx -= 1; applyAt(idx); lastCoalesce = { key: '', at: 0 }; updateUI(); scheduleAutosave();
      toast('↶ 실행 취소' + (lbl ? ' — ' + lbl : ''));
      return true;
    }
    function redo() {
      if (idx >= stack.length - 1) return false;
      idx += 1; const lbl = stack[idx].label;
      applyAt(idx); lastCoalesce = { key: '', at: 0 }; updateUI(); scheduleAutosave();
      toast('↷ 다시 실행' + (lbl ? ' — ' + lbl : ''));
      return true;
    }
    function counts() { return { undo: Math.max(0, idx), redo: Math.max(0, stack.length - 1 - idx), total: stack.length, limit: HIST_LIMIT }; }
    return {
      reset: reset, push: push, undo: undo, redo: redo, counts: counts, updateUI: updateUI,
      mute: function () { mute++; }, unmute: function () { mute = Math.max(0, mute - 1); },
      isMuted: function () { return mute > 0; },
      _debug: function () { return { stack: stack.map(function (s) { return { label: s.label, key: s.key }; }), idx: idx, mute: mute, limit: HIST_LIMIT }; }
    };
  })();

  function scheduleAutosave() { Draft.schedule(); }

  // ---- IndexedDB 자동 저장(드래프트) ----
  function serializeMediaForDraft(m) {
    return {
      id: m.id, kind: m.kind, name: m.name, isVideo: !!m.isVideo, w: m.w || 0, h: m.h || 0,
      duration: m.duration || 0, scene: m.scene || null,
      size: m.file ? (m.file.size || 0) : (m.size || 0), mime: m.file ? (m.file.type || '') : (m.mime || ''),
      needsRelink: !!m.needsRelink,
      analysis: m.analysis || null, eventAnalysis: m.eventAnalysis || null, imageSignals: m.imageSignals || null, _tone: m._tone || null
    };
  }
  function mediaUploadSize(m) {
    if (!m) return 0;
    if (m.file && typeof m.file.size === 'number') return m.file.size || 0;
    return Number(m.size) || 0;
  }
  function isUploadKind(m) { return !!m && (m.kind === 'image' || m.kind === 'video'); }
  function normalizeDraft(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = Object.assign({}, raw);
    out.cuts = Array.isArray(raw.cuts) ? raw.cuts : [];
    out.media = Array.isArray(raw.media) ? raw.media : [];
    out.storyBeats = Array.isArray(raw.storyBeats) ? raw.storyBeats : [];
    out.storyboard = raw.storyboard || null;
    out.ui = (raw.ui && typeof raw.ui === 'object') ? raw.ui : { script: '', storyInput: '', asTopic: '', asTone: 'friendly' };
    out.projectName = raw.projectName || '';
    out.savedAt = Number(raw.savedAt) || 0;
    // v0.8 — 구버전(0.7 이전) 드래프트·잘못된 값은 기본값으로 안전 폴백
    out.subAnim = SUB_ANIM_IDS.indexOf(raw.subAnim) >= 0 ? raw.subAnim : 'fade';
    out.subAutoHl = raw.subAutoHl === true;
    out.safeZone = SAFE_ZONE_IDS.indexOf(raw.safeZone) >= 0 ? raw.safeZone : 'off';
    // v0.11.0 — 오디오 믹싱 설정·컷별 오디오 필드 (구버전 드래프트 호환)
    out.duckOn = raw.duckOn !== false;
    out.duckStrength = duckStrengthId(raw.duckStrength);
    // v0.12.0 — 색보정 설정·컷별 오버라이드 정규화 (구버전 드래프트 호환)
    out.grade = normalizeGrade(raw.grade);
    out.gradeScope = raw.gradeScope === 'cut' ? 'cut' : 'all';
    out.cuts.forEach(function (c) { try { normalizeCutAudio(c); } catch (e) { } });
    out.cuts.forEach(function (c) { try { normalizeCutGrade(c); } catch (e) { } });
    // v0.13.0 — 컷 프레이밍(확대 배율·초점)·모션 별칭 정규화(구버전 컷은 100%/50%/50% 폴백)
    out.cuts.forEach(function (c) { try { normalizeCutFraming(c); } catch (e) { } });
    return out;
  }
  function draftHasWork(rec) {
    const r = normalizeDraft(rec);
    return !!(r && (r.cuts.length > 0 || r.media.length > 0 || r.storyboard));
  }
  function planBlobStorage(mediaList, limit) {
    limit = (limit > 0) ? limit : BLOB_LIMIT;
    const candidates = (mediaList || []).filter(function (m) { return isUploadKind(m) && m.file && !m.needsRelink; });
    const total = candidates.reduce(function (a, m) { return a + mediaUploadSize(m); }, 0);
    if (total > limit) return { ids: [], total: total, overLimit: true, skipped: candidates.map(function (m) { return m.id; }) };
    return { ids: candidates.map(function (m) { return m.id; }), total: total, overLimit: false, skipped: [] };
  }

  const Draft = (function () {
    let db = null; let openPromise = null; let timer = 0; let saving = false; let again = false;
    let blobIds = {}; let pendingDraft = null; let ready = false; let lastSavedAt = 0;

    function idbAvailable() { return (typeof indexedDB !== 'undefined') && indexedDB && typeof indexedDB.open === 'function'; }
    function open() {
      if (db) return Promise.resolve(db);
      if (!idbAvailable()) return Promise.resolve(null);
      if (openPromise) return openPromise;
      openPromise = new Promise(function (resolve) {
        let settled = false; const done = function (v) { if (!settled) { settled = true; resolve(v); } };
        try {
          const req = indexedDB.open(DRAFT_DB, 1);
          req.onupgradeneeded = function () {
            const d = req.result;
            if (!d.objectStoreNames.contains(DRAFT_STORE)) d.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
            if (!d.objectStoreNames.contains(BLOB_STORE)) d.createObjectStore(BLOB_STORE, { keyPath: 'id' });
          };
          req.onsuccess = function () { db = req.result; done(db); };
          req.onerror = function () { done(null); };
          req.onblocked = function () { done(null); };
        } catch (e) { done(null); }
      });
      return openPromise;
    }
    function getAllKeys(store) {
      return new Promise(function (resolve, reject) {
        if (!db) return resolve([]);
        try {
          const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAllKeys();
          rq.onsuccess = function () { resolve(rq.result || []); }; rq.onerror = function () { reject(rq.error); };
        } catch (e) { reject(e); }
      });
    }
    function getRec(store, key) {
      return new Promise(function (resolve, reject) {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).get(key);
          rq.onsuccess = function () { resolve(rq.result || null); }; rq.onerror = function () { reject(rq.error); };
        } catch (e) { reject(e); }
      });
    }
    function putRec(store, val) {
      return new Promise(function (resolve, reject) {
        if (!db) return reject(new Error('no idb'));
        try {
          const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(val);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('idb put error')); };
          tx.onabort = function () { reject(tx.error || new Error('idb put abort')); };
        } catch (e) { reject(e); }
      });
    }
    function delRec(store, key) {
      return new Promise(function (resolve, reject) {
        if (!db) return resolve(true);
        try {
          const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('idb del error')); };
          tx.onabort = function () { reject(tx.error || new Error('idb del abort')); };
        } catch (e) { reject(e); }
      });
    }
    function clearStore(store) {
      return new Promise(function (resolve, reject) {
        if (!db) return resolve(true);
        try {
          const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).clear();
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('idb clear error')); };
          tx.onabort = function () { reject(tx.error || new Error('idb clear abort')); };
        } catch (e) { reject(e); }
      });
    }
    function isQuotaError(err) {
      const name = String((err && err.name) || ''); const msg = String((err && err.message) || '');
      return name === 'QuotaExceededError' || (err && err.code === 22) || /quota/i.test(name + ' ' + msg);
    }

    function setSaveBadge(status, detail, ts) {
      const el = $('#saveBadge'); if (!el) return;
      el.classList.remove('saving', 'saved', 'meta', 'failed');
      if (status === 'saving') { el.textContent = '저장 중…'; el.classList.add('saving'); el.title = '편집 내용을 이 브라우저에 자동 저장하는 중'; }
      else if (status === 'saved') { el.textContent = '💾 자동 저장됨 ' + fmtClock(ts || lastSavedAt || Date.now()); el.classList.add('saved'); el.title = 'IndexedDB에 자동 저장됨 (이 브라우저에만)'; }
      else if (status === 'saved-meta') { el.textContent = '💾 자동 저장됨(메타만) ' + fmtClock(ts || lastSavedAt || Date.now()); el.classList.add('meta'); el.title = detail || '원본 영상은 용량 상한으로 저장하지 않았어요 — 복구 후 같은 파일을 다시 올리면 연결돼요'; }
      else if (status === 'failed-meta') { el.textContent = '⚠ 저장 실패(메타만) ' + fmtClock(ts || lastSavedAt || Date.now()); el.classList.add('failed'); el.title = detail || '원본 영상 저장이 실패해 편집 메타만 저장했어요'; }
      else { el.textContent = '💾 자동 저장 대기'; el.title = '편집하면 이 브라우저에 자동 저장됩니다'; }
    }

    function buildDraftRecord() {
      const core = snapshotCore();
      const plan = planBlobStorage(state.media, BLOB_LIMIT);
      const keep = {}; plan.ids.forEach(function (id) { keep[id] = true; });
      const rec = Object.assign({ id: DRAFT_KEY, appVersion: APP_VERSION, savedAt: Date.now() }, core);
      rec.media = state.media.map(function (m) {
        const mm = serializeMediaForDraft(m);
        const upload = isUploadKind(mm);
        mm.blobInStore = !!(upload && keep[mm.id]);
        if (upload && !mm.blobInStore) mm.relinkNeeded = true;
        return mm;
      });
      rec.blobExpected = plan.total;
      rec.blobBytes = plan.overLimit ? 0 : plan.total;
      rec.blobsStored = !plan.overLimit;
      rec.blobError = plan.overLimit ? ('원본 용량 상한(100MB) 초과(' + Math.round(plan.total / 1048576) + 'MB) — 메타만 저장') : '';
      return { rec: rec, plan: plan };
    }
    function patchMetaOnly(rec, error) {
      rec.blobsStored = false;
      rec.blobBytes = 0;
      rec.blobError = error || '';
      rec.media = (rec.media || []).map(function (mm) {
        if (isUploadKind(mm)) { mm.blobInStore = false; mm.relinkNeeded = true; }
        return mm;
      });
      return rec;
    }
    function slimRecord(rec) {
      const out = Object.assign({}, rec);
      out.media = (rec.media || []).map(function (mm) { const c = Object.assign({}, mm); delete c.analysis; delete c.eventAnalysis; delete c.imageSignals; return c; });
      return out;
    }

    function putDraftMeta(rec, metaOnly, error) {
      if (metaOnly) patchMetaOnly(rec, error);
      return putRec(DRAFT_STORE, rec).then(function () {
        lastSavedAt = rec.savedAt || Date.now();
        return { metaOnly: !!metaOnly, error: error || '' };
      }).catch(function (err) {
        if (!isQuotaError(err)) throw err;
        // 메타만으로도 공간이 부족한 경우 — 분석 데이터를 빼고 한 번 더 시도
        const slim = patchMetaOnly(slimRecord(rec), error || '저장 공간 부족(QuotaExceeded) — 메타만 저장');
        return putRec(DRAFT_STORE, slim).then(function () {
          lastSavedAt = slim.savedAt || Date.now();
          return { metaOnly: true, error: slim.blobError || '저장 공간 부족 — 메타만 저장' };
        });
      });
    }

    function saveNow() {
      if (saving) { again = true; return Promise.resolve(); }
      saving = true; setSaveBadge('saving');
      return open().then(function (d) {
        if (!d) { setSaveBadge('failed-meta', 'IndexedDB를 사용할 수 없는 브라우저예요'); return { metaOnly: true, error: 'no-idb' }; }
        const built = buildDraftRecord(); const rec = built.rec; const plan = built.plan;
        return getAllKeys(BLOB_STORE).catch(function () { return []; }).then(function (keys) {
          blobIds = {}; (keys || []).forEach(function (k) { blobIds[k] = true; });
          const keep = {}; plan.ids.forEach(function (id) { keep[id] = true; });
          const stale = Object.keys(blobIds).filter(function (id) { return !keep[id]; });
          return stale.reduce(function (p, id) {
            return p.then(function () { return delRec(BLOB_STORE, id).then(function () { delete blobIds[id]; }).catch(function () { }); });
          }, Promise.resolve()).then(function () {
            if (plan.overLimit) return { quota: false };
            return (function putAll(i) {
              if (i >= state.media.length) return Promise.resolve({ quota: false });
              const m = state.media[i];
              if (!keep[m.id] || !m.file) return putAll(i + 1);
              if (blobIds[m.id] && !m._blobDirty) return putAll(i + 1);
              return putRec(BLOB_STORE, { id: m.id, name: m.name, type: m.file.type || '', size: m.file.size || 0, blob: m.file })
                .then(function () { blobIds[m.id] = true; m._blobDirty = false; return putAll(i + 1); })
                .catch(function (err) { return { quota: true, err: err }; });
            })(0);
          });
        }).then(function (res) {
          if (res && res.quota) {
            return clearStore(BLOB_STORE).then(function () { blobIds = {}; }).catch(function () { })
              .then(function () { return putDraftMeta(rec, true, '원본 저장 공간 부족(QuotaExceeded) — 메타만 저장'); });
          }
          return putDraftMeta(rec, !!plan.overLimit, rec.blobError);
        }).catch(function (err) {
          if (isQuotaError(err)) {
            return clearStore(BLOB_STORE).then(function () { blobIds = {}; }).catch(function () { })
              .then(function () { return putDraftMeta(rec, true, '저장 공간 부족(QuotaExceeded) — 메타만 저장'); });
          }
          throw err;
        });
      }).then(function (info) {
        if (info && info.error === 'no-idb') return;
        const metaOnly = !!(info && info.metaOnly);
        const failed = metaOnly && !!info.error && /Quota|공간 부족|실패/.test(info.error);
        setSaveBadge(failed ? 'failed-meta' : (metaOnly ? 'saved-meta' : 'saved'), info && info.error, lastSavedAt || Date.now());
      }).catch(function (err) {
        setSaveBadge('failed-meta', (err && err.message) ? err.message : '저장 실패', lastSavedAt || Date.now());
      }).then(function () {
        saving = false;
        if (again) { again = false; schedule(); }
      });
    }

    function schedule() {
      if (pendingDraft) dismissPendingOnEdit();
      setSaveBadge('saving');
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = 0; saveNow(); }, AUTOSAVE_DEBOUNCE);
    }

    function showRecoverBanner(rec) {
      const el = $('#recoverBanner'); if (!el) return;
      const n = (rec.cuts || []).length || (rec.media || []).length;
      const meta = $('#recoverMeta');
      if (meta) meta.textContent = '💾 저장된 작업 복구 (' + fmtSavedAt(rec.savedAt) + ' · 클립 ' + n + '개' + (rec.blobsStored === false ? ' · 원본 영상 다시 연결 필요' : '') + ')';
      el.hidden = false;
    }
    function hideBanner() { const el = $('#recoverBanner'); if (el) el.hidden = true; }
    function dismissPendingOnEdit() { pendingDraft = null; hideBanner(); }

    function boot() {
      return open().then(function (d) {
        if (!d) { setSaveBadge('idle'); ready = true; return; }
        return getAllKeys(BLOB_STORE).catch(function () { return []; }).then(function (keys) {
          blobIds = {}; (keys || []).forEach(function (k) { blobIds[k] = true; });
          return getRec(DRAFT_STORE, DRAFT_KEY);
        }).then(function (rec) {
          const nrec = normalizeDraft(rec);
          if (nrec && draftHasWork(nrec)) { pendingDraft = nrec; showRecoverBanner(nrec); }
          else setSaveBadge('idle');
          ready = true;
        }).catch(function () { setSaveBadge('idle'); ready = true; });
      });
    }

    async function rebuildMedia(metas, blobMap) {
      const out = [];
      const list = metas || [];
      for (let i = 0; i < list.length; i++) {
        const mm = list[i] || {};
        if (mm.kind === 'sample') {
          let sm = null;
          try { sm = makeSampleMediaItem(mm.scene, mm.id, mm.name, mm.isVideo, mm.duration); } catch (e) { sm = null; }
          if (!sm) sm = { id: mm.id, kind: 'sample', name: mm.name, isVideo: !!mm.isVideo, w: mm.w || W, h: mm.h || H, duration: mm.duration || 0, scene: mm.scene || 'sunset', drawFull: function (c, w, h) { c.fillStyle = '#0a0c18'; c.fillRect(0, 0, w, h); }, analysis: null, el: null };
          if (mm.analysis) sm.analysis = mm.analysis;
          if (mm.eventAnalysis) sm.eventAnalysis = mm.eventAnalysis;
          if (mm.imageSignals) sm.imageSignals = mm.imageSignals;
          if (mm._tone) sm._tone = mm._tone;
          out.push(sm);
          continue;
        }
        const blob = blobMap && blobMap[mm.id];
        if (blob) {
          try {
            if (mm.kind === 'image') {
              const url = URL.createObjectURL(blob);
              const img = await loadImage(url);
              out.push({ id: mm.id, kind: 'image', name: mm.name, isVideo: false, w: img.naturalWidth || mm.w, h: img.naturalHeight || mm.h, el: img, url: url, file: new File([blob], mm.name, { type: blob.type || mm.mime || 'image/*' }), duration: 0, analysis: mm.analysis || null, eventAnalysis: mm.eventAnalysis || null, imageSignals: mm.imageSignals || null, _tone: mm._tone || null });
              continue;
            }
            const url = URL.createObjectURL(blob);
            const v = document.createElement('video');
            v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.setAttribute('playsinline', '');
            await waitMediaEvent(v, 'loadedmetadata', 12000);
            let dur = v.duration;
            if (!isFinite(dur) || dur <= 0) dur = mm.duration || 0;
            v.addEventListener('seeked', function () { if (!state.playing && !state.exporting) render(); });
            out.push({ id: mm.id, kind: 'video', name: mm.name, isVideo: true, w: v.videoWidth || mm.w, h: v.videoHeight || mm.h, el: v, url: url, file: new File([blob], mm.name, { type: blob.type || mm.mime || 'video/*' }), duration: dur, analysis: mm.analysis || null, eventAnalysis: mm.eventAnalysis || null, imageSignals: mm.imageSignals || null, _tone: mm._tone || null });
            continue;
          } catch (e) { /* 아래 복원 불가 플레이스홀더로 */ }
        }
        out.push({ id: mm.id, kind: mm.kind, name: mm.name, isVideo: !!mm.isVideo, w: mm.w || W, h: mm.h || H, el: null, url: null, file: null, duration: mm.duration || 0, analysis: mm.analysis || null, eventAnalysis: mm.eventAnalysis || null, imageSignals: mm.imageSignals || null, _tone: mm._tone || null, needsRelink: true, size: mm.size || 0, mime: mm.mime || '' });
      }
      return out;
    }

    function restoreFromDraft(rec, blobMap) {
      const nrec = normalizeDraft(rec);
      return rebuildMedia(nrec.media, blobMap || {}).then(function (media) {
        state.media = media; state.time = 0; state.lastCutKey = null; state._storySig = null;
        resetAutoScriptState();
        applyCore(nrec);
        // v0.10.1 — 예전 버전에서 '소스만 올리고 컷 0'인 채 저장된 드래프트도 빈 화면 대신 바로 편집할 수 있게 기본 컷을 만든다
        if (!state.cuts.length && state.media.length) { appendUploadCuts(state.media); selectedCutIdx = 0; }
        refreshUIAfterRestore();
        return true;
      });
    }

    function recover() {
      if (!pendingDraft) return Promise.resolve(false);
      const rec = pendingDraft; pendingDraft = null; hideBanner();
      return open().then(function (d) {
        if (!d) return restoreFromDraft(rec, {});
        const blobMap = {};
        return (rec.media || []).reduce(function (p, mm) {
          return p.then(function () {
            if (!isUploadKind(mm) || rec.blobsStored === false || !mm.blobInStore) return;
            return getRec(BLOB_STORE, mm.id).then(function (b) { if (b && b.blob) blobMap[mm.id] = b.blob; }).catch(function () { });
          });
        }, Promise.resolve()).then(function () { return restoreFromDraft(rec, blobMap); });
      }).then(function () {
        History.reset();
        schedule();
        toast('💾 저장된 작업을 복구했어요 — ' + state.cuts.length + '컷');
        return true;
      }).catch(function (err) {
        setSaveBadge('failed-meta', (err && err.message) || '복구 실패');
        toast('저장된 작업을 복구하지 못했어요');
        return false;
      });
    }

    function deleteDraft() {
      clearTimeout(timer); timer = 0;
      return open().then(function (d) {
        if (!d) return;
        return delRec(DRAFT_STORE, DRAFT_KEY).catch(function () { }).then(function () { return clearStore(BLOB_STORE).catch(function () { }); }).then(function () { blobIds = {}; });
      }).catch(function () { });
    }
    function hasPending() { return !!pendingDraft; }
    function lastSaved() { return lastSavedAt; }

    return {
      boot: boot, schedule: schedule, saveNow: saveNow, recover: recover, deleteDraft: deleteDraft,
      dismissPendingOnEdit: dismissPendingOnEdit, hideBanner: hideBanner, hasPending: hasPending,
      setSaveBadge: setSaveBadge, buildDraftRecord: buildDraftRecord, restoreFromDraft: restoreFromDraft,
      lastSaved: lastSaved,
      _state: function () { return { saving: saving, ready: ready, pending: !!pendingDraft, lastSavedAt: lastSavedAt, blobIds: Object.keys(blobIds) }; }
    };
  })();

  function makeSampleMediaItem(sceneKey, id, name, isVideo, duration) {
    const all = createSampleMedia();
    const s = all.find(function (x) { return x.scene === sceneKey; }) || all[0];
    if (!s) return null;
    if (id) s.id = id;
    if (name) s.name = name;
    if (duration != null && isVideo) s.duration = duration;
    return s;
  }

  // 새 프로젝트 (확인 모달 후) — localStorage의 Gemini 키·모델 설정은 절대 건드리지 않음
  function newProject() {
    pause();
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { }
    state.media.forEach(function (m) { if (m.url) { try { URL.revokeObjectURL(m.url); } catch (e) { } } });
    state.media = []; state.cuts = []; state.time = 0; state.lastCutKey = null;
    state.storyboard = null; state.viewMode = 'cuts'; state._storySig = null; selectedCutIdx = -1;
    state.storyBeats = []; state.storyTpl = ''; state.projectName = '';
    state.grade = defaultGrade(); state.gradeScope = 'all';
    CutAudio.reset();
    const sIn = $('#scriptInput'); if (sIn) sIn.value = '';
    const stIn = $('#storyInput'); if (stIn) stIn.value = '';
    const topic = $('#asTopic'); if (topic) topic.value = '';
    if ($('#autoLog')) $('#autoLog').innerHTML = '';
    if ($('#engineLog')) $('#engineLog').innerHTML = '';
    if ($('#storyLog')) $('#storyLog').innerHTML = '';
    const sSt = $('#storyStatus'); if (sSt) { sSt.hidden = true; sSt.textContent = ''; sSt.className = 'notice'; }
    engineStatus('', 'hidden');
    resetAutoScriptState();
    const pn = $('#projectName'); if (pn) pn.value = '';
    renderMediaList(); renderSourceCards(); renderStoryboard(); renderStoryBeats(); renderCuts(); updateTimeline(); render(); updateTransport();
    try { syncGradeUI(); } catch (e) { }
    History.reset();
    Draft.dismissPendingOnEdit();
    Draft.deleteDraft();
    Draft.setSaveBadge('idle');
    toast('🆕 새 프로젝트를 시작했어요 (Gemini API 키·모델 설정은 그대로 유지)');
  }

  // 확인 모달
  let confirmAction = null;
  function openConfirm(title, msg, okLabel, cb) {
    const m = $('#confirmModal'); if (!m) { if (cb) cb(); return; }
    const t = $('#confirmTitle'); if (t) t.textContent = title || '확인';
    const p = $('#confirmMsg'); if (p) p.textContent = msg || '';
    const ok = $('#confirmOk'); if (ok) ok.textContent = okLabel || '확인';
    confirmAction = cb || null;
    m.hidden = false;
  }
  function closeConfirm() { const m = $('#confirmModal'); if (m) m.hidden = true; confirmAction = null; }

  // ============================================================
  //  Event wiring
  // ============================================================
  function bindEvents() {
    // play controls (v0.9 slim transport: 이전 컷 · 재생 · 시간 · 다음 컷 · 안전영역 토글 · 초기화)
    $('#playBtn').addEventListener('click', () => { state.playing ? pause() : play(); });
    const prevCutBtn = $('#prevCutBtn'); if (prevCutBtn) prevCutBtn.addEventListener('click', () => jumpCut(-1));
    const nextCutBtn = $('#nextCutBtn'); if (nextCutBtn) nextCutBtn.addEventListener('click', () => jumpCut(1));
    const safeTgl = $('#safeToggleBtn'); if (safeTgl) safeTgl.addEventListener('click', toggleSafeZoneQuick);
    const scrub = $('#scrubber');
    scrub.addEventListener('input', () => { isScrubbing = true; seekTo(parseFloat(scrub.value) || 0); });
    scrub.addEventListener('change', () => { isScrubbing = false; });
    scrub.addEventListener('pointerup', () => { isScrubbing = false; });

    // v0.9 스튜디오 탭 (데스크톱 좌측 레일 + 모바일 하단 탭 바 + 하단 시트)
    document.addEventListener('click', (e) => {
      const tb = (e.target && e.target.closest) ? e.target.closest('.rail-btn, .mobile-tab') : null;
      if (tb && tb.dataset && tb.dataset.tab) onStudioTabClick(tb.dataset.tab);
    });
    const scBtn = $('#sheetCloseBtn'); if (scBtn) scBtn.addEventListener('click', closeSheet);
    const sbk = $('#sheetBackdrop'); if (sbk) sbk.addEventListener('click', closeSheet);
    window.addEventListener('resize', () => {
      clearTimeout(resizeTlTmr);
      resizeTlTmr = setTimeout(() => { if (!studioIsMobile()) closeSheet(); updateTimeline(); }, 120);
    });

    // v0.9 하단 수평 타임라인 도크 (클릭 → 해당 컷 선택·점프)
    $('#timelineBar').addEventListener('click', (e) => {
      const seg = e.target.closest('.tl-seg'); if (!seg) return;
      const idx = +seg.dataset.idx;
      selectCut(idx, { scroll: true });
      seekTo(cutStart(idx) + 0.001);
    });
    const tlSub = $('#tlSubTrack'); if (tlSub) tlSub.addEventListener('click', (e) => {
      const sb = e.target.closest('.tl-sub'); if (!sb) return;
      const idx = +sb.dataset.idx; selectCut(idx, { scroll: true }); seekTo(cutStart(idx) + 0.001);
    });
    const tlToolbar = $('#tlToolbar'); if (tlToolbar) tlToolbar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tl-act]'); if (!b || b.disabled) return;
      tlToolAction(b.dataset.tlAct);
    });
    const tlAuto = $('#tlAutoCutBtn'); if (tlAuto) tlAuto.addEventListener('click', () => runAutoCut());
    const tlTr = $('#tlTransSel'); if (tlTr) tlTr.addEventListener('change', () => setSelectedCutTransition(tlTr.value));

    // v0.9 내보내기 모달 (v0.10.0: 포맷 선택 MP4/WebM + 지원 상태 배지 → 시작)
    $('#exportBtn').addEventListener('click', () => {
      if (!state.cuts.length) { toast('내보낼 컷이 없어요. 먼저 AI 자동 컷편집을 실행해 주세요'); return; }
      updateExportFormatUI();
      probeExportSupport();
      openModalEl('#exportModal');
    });
    const exFmt = $('#exportFormat'); if (exFmt) exFmt.addEventListener('change', () => { updateExportFormatUI(); });
    const exWebmSw = $('#exportWebmSwitch'); if (exWebmSw) exWebmSw.addEventListener('click', () => { const s = $('#exportFormat'); if (s) s.value = 'webm'; updateExportFormatUI(); toast('🔊 소리 포함 WebM으로 바꿨어요 — BGM·영상 원본 소리·효과음이 함께 담깁니다'); });
    const exStart = $('#exportStartBtn'); if (exStart) exStart.addEventListener('click', () => { closeModalEl('#exportModal'); startExport(); });
    const exClose = $('#exportClose'); if (exClose) exClose.addEventListener('click', () => closeModalEl('#exportModal'));
    const exMCancel = $('#exportModalCancel'); if (exMCancel) exMCancel.addEventListener('click', () => closeModalEl('#exportModal'));
    const exModal = $('#exportModal'); if (exModal) exModal.addEventListener('click', (e) => { if (e.target === exModal) closeModalEl('#exportModal'); });
    $('#exportCancelBtn').addEventListener('click', cancelExport);

    // v0.9 API 설정 모달 (Gemini 키·모델 — localStorage에만 저장)
    const openApi = () => { updateVisionUI(); openModalEl('#apiModal'); };
    const apiBtn = $('#apiSettingsBtn'); if (apiBtn) apiBtn.addEventListener('click', openApi);
    const apiBtn2 = $('#apiOpenBtn'); if (apiBtn2) apiBtn2.addEventListener('click', openApi);
    const apiClose = $('#apiModalClose'); if (apiClose) apiClose.addEventListener('click', () => closeModalEl('#apiModal'));
    const apiDone = $('#apiModalDone'); if (apiDone) apiDone.addEventListener('click', () => closeModalEl('#apiModal'));
    const apiM = $('#apiModal'); if (apiM) apiM.addEventListener('click', (e) => { if (e.target === apiM) closeModalEl('#apiModal'); });
    const szq = $('#safeZoneQuick'); if (szq) szq.addEventListener('change', () => setSafeZone(szq.value));

    const askNewProject = () => openConfirm('🆕 새 프로젝트 시작', '현재 작업과 자동 저장된 드래프트가 삭제됩니다. (Gemini API 키·모델 설정은 지워지지 않아요)', '새로 시작', newProject);
    $('#resetBtn').addEventListener('click', askNewProject);
    const npBtn = $('#newProjectBtn'); if (npBtn) npBtn.addEventListener('click', askNewProject);

    // v0.7 실행 취소/다시 실행 + 자동 저장 UI
    const undoBtn = $('#undoBtn'); if (undoBtn) undoBtn.addEventListener('click', () => History.undo());
    const redoBtn = $('#redoBtn'); if (redoBtn) redoBtn.addEventListener('click', () => History.redo());
    const pName = $('#projectName');
    if (pName) pName.addEventListener('input', () => { state.projectName = pName.value || ''; History.push('프로젝트명 변경', { coalesce: 'project-name', window: 1500 }); });
    const rBtn = $('#recoverBtn'); if (rBtn) rBtn.addEventListener('click', () => { Draft.recover(); });
    const rNew = $('#recoverNewBtn'); if (rNew) rNew.addEventListener('click', () => { Draft.dismissPendingOnEdit(); Draft.deleteDraft(); Draft.setSaveBadge('idle'); toast('새로 시작합니다 — 저장된 작업을 비웠어요'); });
    const rDel = $('#recoverDelBtn'); if (rDel) rDel.addEventListener('click', () => { Draft.dismissPendingOnEdit(); Draft.deleteDraft(); Draft.setSaveBadge('idle'); toast('저장된 작업을 삭제했어요'); });
    const cOk = $('#confirmOk'); if (cOk) cOk.addEventListener('click', () => { const cb = confirmAction; closeConfirm(); if (cb) cb(); });
    const cCancel = $('#confirmCancel'); if (cCancel) cCancel.addEventListener('click', closeConfirm);
    const cCancelX = $('#confirmCancelX'); if (cCancelX) cCancelX.addEventListener('click', closeConfirm);
    const cModal = $('#confirmModal'); if (cModal) cModal.addEventListener('click', (e) => { if (e.target === cModal) closeConfirm(); });

    // source
    const dz = $('#dropzone'); const fi = $('#fileInput');
    dz.addEventListener('click', () => fi.click());
    dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    fi.addEventListener('change', () => { addFiles(fi.files); fi.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });
    $('#sampleBtn').addEventListener('click', loadSample);
    // v0.9.1 — 빈 프리뷰 CTA · 타임라인 '+ 추가' 모두 기존 파일 입력(#fileInput)을 직접 트리거
    const emptyAdd = $('#emptyAddBtn'); if (emptyAdd) emptyAdd.addEventListener('click', () => fi.click());
    const emptySample = $('#emptySampleBtn'); if (emptySample) emptySample.addEventListener('click', () => loadSample());
    const tlAdd = $('#tlAddBtn'); if (tlAdd) tlAdd.addEventListener('click', () => fi.click());
    $('#mediaList').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) removeMedia(b.dataset.rm); });
    $('#styleCards').addEventListener('click', (e) => { const b = e.target.closest('[data-style]'); if (b) setStyle(b.dataset.style); });
    $('#autoCutBtn').addEventListener('click', runAutoCut);

    // cut list (delegated)
    const list = $('#cutList');
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) {
        const cardClick = e.target.closest('.cut-card');
        if (cardClick && !e.target.closest('input,select,textarea,label,option')) {
          const ci = +cardClick.dataset.idx;
          selectCut(ci);
          seekTo(cutStart(ci) + 0.001);
        }
        return;
      }
      const card = btn.closest('.cut-card'); if (!card) return;
      const idx = +card.dataset.idx; const act = btn.dataset.act;
      if (act === 'left' && idx > 0) { moveCut(idx, idx - 1); selectCut(idx - 1); }
      else if (act === 'right' && idx < state.cuts.length - 1) { moveCut(idx, idx + 1); selectCut(idx + 1); }
      else if (act === 'dup') { duplicateCut(idx); selectCut(idx + 1); }
      else if (act === 'del') { deleteCut(idx); selectCut(Math.min(idx, state.cuts.length - 1)); }
    });
    list.addEventListener('input', (e) => {
      const field = e.target.dataset && e.target.dataset.field; if (!field) return;
      const card = e.target.closest('.cut-card'); if (!card) return;
      const idx = +card.dataset.idx; const cut = state.cuts[idx]; if (!cut) return;
      if (field === 'memo') { cut.memo = e.target.value; delete cut.basis; History.push('컷 메모 수정', { coalesce: 'memo:' + cut.id, window: 1500 }); return; }
      if (field === 'duration') {
        const media = getMedia(cut.mediaId);
        let v = parseFloat(e.target.value) || 1;
        if (media && media.isVideo) v = Math.min(v, Math.max(0.4, Math.min(8, media.duration)));
        cut.duration = round(clamp(v, 0.4, 8), 1);
        if (media && media.isVideo) cut.inTime = clamp(cut.inTime, 0, Math.max(0, media.duration - cut.duration));
        const out = card.querySelector('[data-out="dur"]'); if (out) out.textContent = cut.duration.toFixed(1) + '초';
        if (media && media.isVideo) {
          const inRange = card.querySelector('[data-field="inTime"]');
          if (inRange) { inRange.max = Math.max(0, round(media.duration - cut.duration, 2)); inRange.value = cut.inTime.toFixed(1); }
          const inOut = card.querySelector('[data-out="in"]'); if (inOut) inOut.textContent = fmtTime(cut.inTime);
        }
        $('#cutSummary').textContent = state.cuts.length + '컷 · ' + totalDuration().toFixed(1) + '초';
        if (state.time > totalDuration()) state.time = totalDuration();
        updateTimeline(); render(); updateTransport();
        History.push('컷 길이 조정', { coalesce: 'dur:' + cut.id, window: 1500 });
      } else if (field === 'inTime') {
        const media = getMedia(cut.mediaId); const v = parseFloat(e.target.value) || 0;
        cut.inTime = clamp(v, 0, Math.max(0, ((media && media.duration) || 0) - cut.duration));
        const out = card.querySelector('[data-out="in"]'); if (out) out.textContent = fmtTime(cut.inTime);
        if (state.time < cutStart(idx) || state.time > cutStart(idx) + cut.duration) state.time = cutStart(idx);
        if (!state.playing) seekTo(state.time); else render();
        History.push('컷 시작점 조정', { coalesce: 'in:' + cut.id, window: 1500 });
      }
    });
    list.addEventListener('change', (e) => {
      const field = e.target.dataset && e.target.dataset.field; if (!field) return;
      const card = e.target.closest('.cut-card'); if (!card) return;
      const idx = +card.dataset.idx; const cut = state.cuts[idx]; if (!cut) return;
      if (field === 'transition') { cut.transition = e.target.value; renderCuts(); render(); History.push('컷 전환 변경'); toast('#' + (idx + 1) + ' 컷 전환: ' + (TRANS_LABEL[e.target.value] || e.target.value)); }
      else if (field === 'transDur') { const v = parseFloat(e.target.value); if (v > 0) cut.transDur = v; else delete cut.transDur; renderCuts(); render(); History.push('컷 전환 길이 변경'); toast('#' + (idx + 1) + ' 컷 전환 길이: ' + (v > 0 ? v + '초' : '기본 (' + (Number(state.transDur) || 0.4) + '초)')); }
      else if (field === 'motion') { cut.motion = normalizeMotionId(e.target.value); refreshFramingCutCards(); syncFramingUI(); render(); History.push('컷 모션 변경'); }
      else if (field === 'memo') { cut.memo = String(e.target.value || '').trim(); History.push('컷 메모 수정', { coalesce: 'memo:' + cut.id, window: 1500 }); }
      else if (field === 'text') { cut.text = e.target.value; delete cut.basis; asState.edited = true; render(); updateTransport(); History.push('컷 자막 수정', { coalesce: 'text:' + cut.id, window: 1500 }); }
      else if (field === 'duration' || field === 'inTime') {
        if (field === 'inTime') thumbCacheClear(cut.mediaId);
        renderCuts(); updateTimeline(); render(); updateTransport();
        History.push(field === 'inTime' ? '컷 시작점 조정' : '컷 길이 조정', { coalesce: (field === 'inTime' ? 'in:' : 'dur:') + cut.id, window: 1500 });
      }
    });
    // drag reorder
    let dragIdx = null;
    list.addEventListener('dragstart', (e) => {
      const h = e.target.closest && e.target.closest('.drag-handle'); if (!h) return;
      const card = h.closest('.cut-card'); dragIdx = +card.dataset.idx;
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragIdx)); } catch (err) { }
      setTimeout(() => card.classList.add('dragging'), 0);
    });
    list.addEventListener('dragover', (e) => {
      if (dragIdx === null) return;
      const card = e.target.closest && e.target.closest('.cut-card'); if (!card) return;
      e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch (err) { }
      $$('#cutList .cut-card').forEach((c) => c.classList.remove('drop-target'));
      if (+card.dataset.idx !== dragIdx) card.classList.add('drop-target');
    });
    list.addEventListener('drop', (e) => {
      if (dragIdx === null) return;
      const card = e.target.closest && e.target.closest('.cut-card'); if (!card) return;
      e.preventDefault(); const to = +card.dataset.idx; const from = dragIdx; dragIdx = null;
      if (to !== from) moveCut(from, to);
    });
    list.addEventListener('dragend', () => { dragIdx = null; $$('#cutList .cut-card').forEach((c) => c.classList.remove('dragging', 'drop-target')); });

    // script & subtitles
    $('#syncScriptBtn').addEventListener('click', () => { asState.edited = true; syncScriptToCuts(); });
    $('#sampleSubsBtn').addEventListener('click', fillSampleSubs);
    $('#sttBtn').addEventListener('click', toggleSTT);
    $('#scriptInput').addEventListener('input', () => {
      const v = $('#scriptInput').value;
      if (asState.has) asState.edited = (v !== asState.lastText);
    });
    // Gemini Vision key / model (localStorage only — never sent to any server of ours)
    const gk = $('#geminiKey');
    if (gk) {
      gk.addEventListener('input', updateVisionUI);
      gk.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveGeminiKey(); } });
    }
    if ($('#geminiKeyToggle')) $('#geminiKeyToggle').addEventListener('click', () => {
      const el = $('#geminiKey'); if (!el) return;
      el.type = el.type === 'password' ? 'text' : 'password';
      updateVisionUI();
    });
    if ($('#geminiKeySave')) $('#geminiKeySave').addEventListener('click', saveGeminiKey);
    if ($('#geminiKeyDel')) $('#geminiKeyDel').addEventListener('click', clearGeminiKey);
    if ($('#geminiKeyTest')) $('#geminiKeyTest').addEventListener('click', testGeminiConnection);
    if ($('#geminiModel')) $('#geminiModel').addEventListener('change', () => { lsSet(GEMINI_MODEL_LS, geminiModelValue()); });
    if ($('#geminiFallback')) $('#geminiFallback').addEventListener('change', (e) => { lsSet(GEMINI_FALLBACK_LS, e.target.checked ? '1' : '0'); });
    if ($('#storyAutoSort')) $('#storyAutoSort').addEventListener('change', (e) => { lsSet(GEMINI_STORY_AUTO_LS, e.target.checked ? '1' : '0'); });
    if ($('#storySortBtn')) $('#storySortBtn').addEventListener('click', () => applyStoryboardOrder());
    if ($('#visionBtn')) $('#visionBtn').addEventListener('click', () => generateVisionAutoScript());

    // auto script generator
    $('#autoScriptBtn').addEventListener('click', () => generateAutoScript({ mode: 'local' }));
    $('#autoScriptAgainBtn').addEventListener('click', () => generateAutoScript({ again: true }));
    $('#rescriptBtn').addEventListener('click', () => generateAutoScript({ mode: 'local' }));
    $('#rescriptDismiss').addEventListener('click', hideRescriptHint);
    $('#asTones').addEventListener('click', (e) => { const b = e.target.closest('[data-tone]'); if (b) setAutoScriptTone(b.dataset.tone); });
    $('#asTopic').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); generateAutoScript({ mode: 'local' }); } });
    $('#autoScriptList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-as-idx]'); if (!row) return;
      const idx = +row.dataset.asIdx; if (!state.cuts[idx]) return;
      seekTo(cutStart(idx));
      const card = document.querySelector('#cutList .cut-card[data-idx="' + idx + '"]');
      if (card && card.scrollIntoView) { try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { } }
    });
    $('#subPresetBtns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-preset]'); if (!b) return;
      state.subPreset = b.dataset.preset; syncSubUI(); render(); History.push('자막 스타일 변경');
    });
    $('#posBtns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pos]'); if (!b) return;
      state.subPos = b.dataset.pos; syncSubUI(); render(); History.push('자막 위치 변경');
    });
    $('#subSize').addEventListener('input', (e) => { state.subSize = parseFloat(e.target.value) || 1; $('#subSizeVal').textContent = Math.round(state.subSize * 100) + '%'; render(); History.push('자막 크기 조정', { coalesce: 'sub-size', window: 1500 }); });
    $('#accentColor').addEventListener('input', (e) => { state.accent = e.target.value; render(); History.push('강조색 변경', { coalesce: 'accent', window: 1500 }); });
    $('#accentSwatches').addEventListener('click', (e) => {
      const b = e.target.closest('[data-color]'); if (!b) return;
      state.accent = b.dataset.color; $('#accentColor').value = state.accent; render(); History.push('강조색 변경');
    });
    $('#subOn').addEventListener('change', (e) => { state.subsOn = e.target.checked; render(); History.push('자막 표시 전환'); });
    // v0.8 키네틱 자막 애니메이션 + 자동 강조 + 9:16 안전 영역 가이드
    const animBtns = $('#subAnimBtns');
    if (animBtns) animBtns.addEventListener('click', (e) => { const b = e.target.closest('[data-anim]'); if (b) setSubAnim(b.dataset.anim); });
    const ahlEl = $('#subAutoHl');
    if (ahlEl) ahlEl.addEventListener('change', (e) => {
      state.subAutoHl = !!e.target.checked; render(); History.push('자동 강조 전환');
      toast(state.subAutoHl ? '숫자·#해시태그 토큰을 강조색으로 자동 강조해요 (*강조*는 항상 적용)' : '자동 강조를 껐어요 — *강조* 마크업만 사용합니다');
    });
    const szSel = $('#safeZoneSel');
    if (szSel) szSel.addEventListener('change', () => setSafeZone(szSel.value));
    const szMove = $('#safeMoveBtn');
    if (szMove) szMove.addEventListener('click', () => safeMoveSubtitle());

    // voice & BGM
    const sel = $('#voiceSelect');
    if (sel) sel.addEventListener('change', () => { state.voiceURI = sel.value; History.push('목소리 변경'); });
    $('#ttsRate').addEventListener('input', (e) => { state.ttsRate = parseFloat(e.target.value) || 1; $('#ttsRateVal').textContent = state.ttsRate.toFixed(2) + '×'; History.push('보이스 속도 조정', { coalesce: 'tts-rate', window: 1500 }); });
    $('#ttsPitch').addEventListener('input', (e) => { state.ttsPitch = parseFloat(e.target.value) || 1; $('#ttsPitchVal').textContent = state.ttsPitch.toFixed(2); History.push('보이스 피치 조정', { coalesce: 'tts-pitch', window: 1500 }); });
    $('#ttsOn').addEventListener('change', (e) => { state.ttsOn = e.target.checked; if (!state.ttsOn) { try { speechSynthesis.cancel(); } catch (err) { } } History.push('보이스 읽기 전환'); });
    $('#previewVoiceBtn').addEventListener('click', previewVoice);
    $('#stopVoiceBtn').addEventListener('click', () => { try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { } toast('읽기를 멈췄어요'); });
    $('#bgmBtns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mood]'); if (!b) return;
      state.mood = b.dataset.mood; syncBgmUI(); History.push('BGM 무드 변경');
      if (state.playing) { if (state.mood === 'off') Bgm.stop(); else Bgm.start(state.time, false); }
    });
    $('#bgmVol').addEventListener('input', (e) => { state.bgmVol = parseFloat(e.target.value) || 0; $('#bgmVolVal').textContent = Math.round(state.bgmVol * 100) + '%'; Bgm.setVolume(state.bgmVol); History.push('BGM 음량 조정', { coalesce: 'bgm-vol', window: 1500 }); });

    // v0.11.0 — BGM 오토 더킹 · 선택 컷 원본 볼륨/페이드 · 합성 SFX
    const duckChk = $('#duckOn');
    if (duckChk) duckChk.addEventListener('change', (e) => {
      state.duckOn = !!e.target.checked;
      if (state.playing) { try { Bgm.applyDuck(isDuckActiveAt(state.time), state.duckStrength); } catch (err) { } }
      History.push('BGM 오토 더킹 전환');
      toast(state.duckOn ? '원본 소리·자막 구간에서 BGM을 자동으로 낮춥니다 (' + duckGainDb(state.duckStrength) + 'dB)' : 'BGM 오토 더킹을 껐어요');
    });
    const duckSeg = $('#duckSeg');
    if (duckSeg) duckSeg.addEventListener('click', (e) => {
      const b = e.target.closest ? e.target.closest('[data-duck]') : null; if (!b) return;
      state.duckStrength = duckStrengthId(b.dataset.duck); syncAudioMixUI();
      if (state.playing) { try { Bgm.applyDuck(isDuckActiveAt(state.time), state.duckStrength); } catch (err) { } }
      History.push('오토 더킹 강도 변경');
      toast('오토 더킹 강도 ' + DUCK_STRENGTHS[state.duckStrength].label + ' (' + duckGainDb(state.duckStrength) + 'dB)');
    });
    const caSel = $('#cutAudioSel');
    if (caSel) caSel.addEventListener('change', () => {
      const i = parseInt(caSel.value, 10);
      if (!isNaN(i)) { selectCut(i, { scroll: true }); if (!state.playing) { try { seekTo(cutStart(i) + 0.001); } catch (err) { } } }
      syncCutAudioUI();
    });
    const cutVol = $('#cutVol');
    if (cutVol) cutVol.addEventListener('input', (e) => {
      const cut = selectedAudioCut(); if (!cut) return;
      cut.vol = clamp(parseFloat(e.target.value) || 0, 0, CUT_VOL_MAX);
      if (cut.muted) { cut.muted = false; const m = $('#cutMute'); if (m) m.checked = false; }
      const vv = $('#cutVolVal'); if (vv) vv.textContent = Math.round(cut.vol * 100) + '%';
      applyCutVolLive(cut);
      History.push('컷 원본 볼륨 조정', { coalesce: 'cut-vol:' + cut.id, window: 1500 });
    });
    const cutMute = $('#cutMute');
    if (cutMute) cutMute.addEventListener('change', (e) => {
      const cut = selectedAudioCut(); if (!cut) return;
      cut.muted = !!e.target.checked;
      applyCutVolLive(cut);
      History.push(cut.muted ? '컷 원본 음소거' : '컷 원본 음소거 해제');
      toast(cut.muted ? '컷 #' + (audioCutIndex() + 1) + ' 원본 소리를 껐어요' : '컷 #' + (audioCutIndex() + 1) + ' 원본 소리를 다시 켰어요');
    });
    const cutFadeInEl = $('#cutFadeIn');
    if (cutFadeInEl) cutFadeInEl.addEventListener('change', (e) => {
      const cut = selectedAudioCut(); if (!cut) return;
      const v = Number(e.target.value); cut.fadeIn = CUT_FADE_CHOICES.indexOf(v) >= 0 ? v : 0;
      History.push('컷 페이드 인 변경');
    });
    const cutFadeOutEl = $('#cutFadeOut');
    if (cutFadeOutEl) cutFadeOutEl.addEventListener('change', (e) => {
      const cut = selectedAudioCut(); if (!cut) return;
      const v = Number(e.target.value); cut.fadeOut = CUT_FADE_CHOICES.indexOf(v) >= 0 ? v : 0;
      History.push('컷 페이드 아웃 변경');
    });
    const cutSfxEl = $('#cutSfx');
    if (cutSfxEl) cutSfxEl.addEventListener('change', (e) => {
      const cut = selectedAudioCut(); if (!cut) return;
      const v = SFX_IDS.indexOf(e.target.value) >= 0 ? e.target.value : 'none';
      cut.sfx = v;
      const pv = $('#sfxPreviewBtn'); if (pv) pv.disabled = v === 'none';
      History.push('컷 효과음 변경');
      if (v !== 'none') { try { Sfx.preview(v); } catch (err) { } toast('효과음 「' + SFX_LABELS[v] + '」 — 컷 #' + (audioCutIndex() + 1) + ' 시작에 재생됩니다'); }
      else toast('효과음을 없앴어요');
    });
    const sfxPvBtn = $('#sfxPreviewBtn');
    if (sfxPvBtn) sfxPvBtn.addEventListener('click', () => {
      const cut = selectedAudioCut(); if (!cut) return;
      const v = (cut.sfx && cut.sfx !== 'none') ? cut.sfx : 'none';
      if (v === 'none') { toast('먼저 효과음을 선택하세요'); return; }
      try { Sfx.preview(v); } catch (err) { }
    });

    // v0.12.0 — 색보정 · 필터 프리셋 · 비네트
    const gPresets = $('#gradePresets');
    if (gPresets) gPresets.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-grade-preset]') : null; if (!b) return;
      applyGradePreset(b.dataset.gradePreset);
    });
    [['#gradeBrightness', 'brightness', '#gradeBrightnessVal'], ['#gradeContrast', 'contrast', '#gradeContrastVal'], ['#gradeSaturation', 'saturation', '#gradeSaturationVal'], ['#gradeWarmth', 'warmth', '#gradeWarmthVal'], ['#gradeVignette', 'vignette', '#gradeVignetteVal']].forEach((row) => {
      const el = $(row[0]); if (!el) return;
      el.addEventListener('input', (e) => {
        const g = gradeSetValue(row[1], e.target.value); if (!g) return;
        const out = $(row[2]); if (out) out.textContent = gradeSignedPct(g[row[1]]);
        syncGradeUI(); render();
        History.push('색보정 ' + ({ brightness: '밝기', contrast: '대비', saturation: '채도', warmth: '색온도', vignette: '비네트' })[row[1]] + ' 조정', { coalesce: 'grade-' + row[1] + ':' + (activeGradeTarget() ? activeGradeTarget().id : 'all'), window: 1200 });
      });
    });
    const gScopeSeg = $('#gradeScopeSeg');
    if (gScopeSeg) gScopeSeg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-grade-scope]') : null; if (!b) return;
      setGradeScope(b.dataset.gradeScope);
    });
    const gResetBtn = $('#gradeResetBtn');
    if (gResetBtn) gResetBtn.addEventListener('click', () => resetGrade());
    const gCutClear = $('#gradeCutClearBtn');
    if (gCutClear) gCutClear.addEventListener('click', () => clearCutGrade());

    // v0.13.0 — 선택 컷 프레이밍 · 모션
    const fmSel = $('#frameMotion');
    if (fmSel) fmSel.addEventListener('change', () => { setCutMotion(fmSel.value); });
    [['#frameScale', 'scale'], ['#frameFocusX', 'focusX'], ['#frameFocusY', 'focusY']].forEach((row) => {
      const el = $(row[0]); if (!el) return;
      el.addEventListener('input', () => {
        const f = framingSet(row[1], el.value); if (!f) return;
        const out = $(row[0] + 'Val'); if (out) out.textContent = f[row[1]] + '%';
        syncFramingUI();
      });
    });
    const fReset = $('#frameResetBtn');
    if (fReset) fReset.addEventListener('click', () => resetFraming());

    // v0.6 natural transitions
    const tSel = $('#transPreset');
    if (tSel) tSel.addEventListener('change', () => setTransPreset(tSel.value));
    const tChips = $('#transChips');
    if (tChips) tChips.addEventListener('click', (e) => { const b = e.target.closest('[data-tdur]'); if (b) setTransDur(b.dataset.tdur); });

    // v0.6 storyline-first workflow
    const sInput = $('#storyInput');
    if (sInput) {
      let sTmr = 0;
      sInput.addEventListener('input', () => {
        state.storyTpl = ''; renderStoryTemplates();
        clearTimeout(sTmr);
        sTmr = setTimeout(() => { syncStoryBeatsFromInput(); renderStoryBeats(); History.push('스토리라인 입력', { coalesce: 'story-input', window: 1500 }); }, 120);
      });
    }
    const sTpl = $('#storyTemplates');
    if (sTpl) sTpl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      const t = STORY_TEMPLATES.find((x) => x.id === b.dataset.tpl); if (!t) return;
      const ta = $('#storyInput'); if (ta) ta.value = t.text;
      state.storyTpl = t.id;
      syncStoryBeatsFromInput(); renderStoryBeats();
      History.push('스토리 템플릿');
      toast('스토리 템플릿 「' + t.name + '」 — ' + t.desc + ' · [✨ 이 흐름에 맞춰 컷편집]을 누르면 이 흐름대로 매칭합니다');
    });
    const sBeats = $('#storyBeats');
    if (sBeats) sBeats.addEventListener('click', (e) => {
      const b = e.target.closest('[data-beat-act]'); if (!b) return;
      const card = b.closest('[data-beat-card]'); if (!card) return;
      const i = +card.dataset.beatCard;
      if (b.dataset.beatAct === 'up') moveStoryBeat(i, i - 1);
      else if (b.dataset.beatAct === 'down') moveStoryBeat(i, i + 1);
    });
    const sBtn = $('#storyEditBtn');
    if (sBtn) sBtn.addEventListener('click', () => runStorylineEdit());

    // v0.5 event/storyboard engine
    const modeEl = $('#editModes');
    if (modeEl) modeEl.addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setEditMode(b.dataset.mode); });
    const runBtn = $('#engineRunBtn');
    if (runBtn) runBtn.addEventListener('click', () => runStoryboardEngine());
    const autoChk = $('#sbAutoApply');
    if (autoChk) autoChk.addEventListener('change', (e) => lsSet(SB_AUTO_APPLY_LS, e.target.checked ? '1' : '0'));
    const applyBtn = $('#sbApplyBtn');
    if (applyBtn) applyBtn.addEventListener('click', () => applyStoryboardToTimeline());
    const viewSeg = $('#viewSeg');
    if (viewSeg) viewSeg.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setViewMode(b.dataset.view); });
    const sbSec = $('#secStoryboard');
    if (sbSec) {
      sbSec.addEventListener('click', onStoryboardClick);
      sbSec.addEventListener('change', onStoryboardChange);
      sbSec.addEventListener('dragstart', onSbDragStart);
      sbSec.addEventListener('dragover', onSbDragOver);
      sbSec.addEventListener('drop', onSbDrop);
      sbSec.addEventListener('dragend', onSbDragEnd);
    }

    // cost modal
    const modal = $('#costModal');
    const openCost = () => { modal.hidden = false; };
    const closeCost = () => { modal.hidden = true; };
    $('#costBtn').addEventListener('click', openCost);
    $('#costClose').addEventListener('click', closeCost);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeCost(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!modal.hidden) { closeCost(); return; }
        const cm0 = $('#confirmModal'); if (cm0 && !cm0.hidden) { closeConfirm(); return; }
        const am0 = $('#apiModal'); if (am0 && !am0.hidden) { closeModalEl('#apiModal'); return; }
        const em0 = $('#exportModal'); if (em0 && !em0.hidden) { closeModalEl('#exportModal'); return; }
        if (studioIsMobile()) { closeSheet(); return; }
      }
      const apiM1 = $('#apiModal'); const exM1 = $('#exportModal');
      const anyModalOpen = !modal.hidden || !!(apiM1 && !apiM1.hidden) || !!(exM1 && !exM1.hidden);
      if (e.code === 'Space' && !anyModalOpen && !state.exporting && document.activeElement && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(document.activeElement.tagName)) {
        e.preventDefault(); state.playing ? pause() : play();
      }
      // v0.7 Undo/Redo 단축키 — input·textarea·select 포커스 중에는 브라우저 기본 텍스트 undo를 방해하지 않는다
      const tgt = e.target || document.activeElement;
      if (isEditableTarget(tgt)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = String(e.key || '').toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); History.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); History.redo(); }
    });

    if ('speechSynthesis' in window) {
      try { speechSynthesis.addEventListener('voiceschanged', refreshVoices); } catch (e) { speechSynthesis.onvoiceschanged = refreshVoices; }
    }
  }
  function thumbCacheClear(mediaId) {
    Array.from(thumbCache.keys()).forEach((k) => { if (k.indexOf(mediaId + ':') === 0) thumbCache.delete(k); });
  }

  // ============================================================
  //  Init
  // ============================================================
  function init() {
    try { const em = lsGet(EDIT_MODE_LS); if (EDIT_MODES[em]) state.editMode = em; } catch (e) { }
    const autoEl = $('#sbAutoApply'); if (autoEl) autoEl.checked = lsGet(SB_AUTO_APPLY_LS) !== '0';
    try { const tp = lsGet(TRANS_LS); if (TRANS_TYPES.indexOf(tp) >= 0) state.transition = tp; } catch (e) { }
    try { const td = parseFloat(lsGet(TRANS_DUR_LS)); if (td > 0) state.transDur = clamp(td, 0.15, 0.9); } catch (e) { }
    state.viewMode = 'cuts';
    renderStyleCards(); renderPresetButtons(); renderMediaList(); renderCuts(); updateTimeline(); updateTransport(); syncSubUI(); syncBgmUI(); syncAudioMixUI(); renderAutoScriptTones(); syncGradeUI(); syncFramingUI(); initVisionUI();
    renderEditModes(); renderSourceCards(); renderStoryboard(); applyViewVisibility();
    renderTransUI(); renderStoryTemplates(); renderStoryBeats(); updateStoryEngineNote();
    render(); refreshVoices(); bindEvents();
    setStudioTab('media', { scrollTop: false });
    History.reset();
    try { Draft.boot(); } catch (e) { }
    setTimeout(refreshVoices, 600);
    if (document.fonts && document.fonts.load) {
      Promise.all([
        document.fonts.load('900 88px "Pretendard Variable"', '강조 테스트'),
        document.fonts.load('700 76px "Nanum Myeongjo"', '감성 명조')
      ]).then(() => render()).catch(() => { });
      if (document.fonts.ready) document.fonts.ready.then(() => render()).catch(() => { });
    }
  }
  init();

  // QA / debug hook (read-mostly)
  window.CutFlow = {
    state, STYLES, SUBS, AS_TONES, asState,
    loadSample, runAutoCut, play, pause, seekTo, startExport, setStyle,
    syncScriptToCuts, fillSampleSubs, render, totalDuration,
    generateAutoScript, generateLocalAutoScript, generateVisionAutoScript, setAutoScriptTone,
    extractCutFrames, buildGeminiPayload, parseGeminiRows, geminiErrorInfo, activeGeminiKey, geminiModelValue, updateVisionUI,
    testGeminiConnection, pingGeminiModel, geminiPingPayload, callGemini, callGeminiWithFallback, withThinkingConfig,
    geminiModelChain, geminiFallbackOn, isRetryableGeminiError, geminiErrTag, applyStoryboardOrder,
    GEMINI_CHAIN, GEMINI_DEFAULT_MODEL, VISION_FRAME_W, VISION_FRAME_H, VISION_JPEG_Q, VISION_BATCH_SIZE, VISION_TIMEOUT_MS, VISION_PING_TIMEOUT_MS,
    EDIT_MODES, ARC_LIST, ARC_LABEL, EDIT_MODE_LS, SB_AUTO_APPLY_LS, VIEW_MODE_LS, SB_MAX_CUTS, EV_MAX_SAMPLES,
    analyzeMediaEvents, analyzeImageEvents, buildLocalStoryboard, buildStoryCandidates, buildStoryPayload, buildStorySystemPrompt, parseStoryRows,
    generateVisionStoryboard, applyStoryboardToTimeline, runStoryboardEngine, setEditMode, setViewMode, renderStoryboard, renderSourceCards, renderEditModes,
    onStoryboardClick, onStoryboardChange, sbRestore, sbSortByArc, evPercentile, evTopPct,
    TRANS_LABEL, TRANS_TYPES, resolveTransition, transBadgeHTML, CutAudio, renderTransUI, setTransPreset, setTransDur,
    STORY_TEMPLATES, parseStoryBeats, buildLocalStoryEdit, runStorylineEdit, moveStoryBeat, renderStoryBeats, renderStoryTemplates,
    syncStoryTimelineFromBoard, sbSortStory, finalizeStoryBeats, updateStoryEngineNote,
    moveCut, duplicateCut, deleteCut, fillSampleCaptionData,
    History, Draft, undo: () => History.undo(), redo: () => History.redo(), newProject, openConfirm, closeConfirm,
    isEditableTarget, snapshotCore, applyCore, normalizeDraft, draftHasWork, planBlobStorage, serializeMediaForDraft, BLOB_LIMIT, HIST_LIMIT, AUTOSAVE_DEBOUNCE,
    SUB_ANIM, SUB_ANIM_IDS, SAFE_ZONES, SAFE_ZONE_IDS, SAFE_CHIP_MSG,
    kineticInDur, kineticRaw, kineticProgress, kineticScale, kineticSlideOffset, easeOutElastic,
    parseSubChars, parseSubMarkup, looksAutoHighlight, wrapSmart,
    rectIntersectArea, checkSubtitleSafeZone, shouldDrawSafeZone, subtitleMetrics, subtitleBoxAt,
    drawSafeZoneOverlay, drawSubtitle, drawSubtitleKinetic, renderProject,
    setSubAnim, setSafeZone, safeMoveSubtitle, updateSafeZoneUI,
    getGuideDrawCount: () => guideDrawCount, resetGuideDrawCount: () => { guideDrawCount = 0; }, getLastSubBox: () => lastSubBox,
    version: '0.13.0-motion-caption',
    // v0.12.0 — 색보정 · 필터 프리셋 · 비네트 (테스트·QA용 노출)
    GRADE_PRESETS, GRADE_PRESET_IDS, GRADE_RANGE, GRADE_KEYS, GRADE_SCOPES,
    defaultGrade, normalizeGrade, gradeMatchesPreset, gradeIsFlat, gradePresetLabel, gradeFilterString,
    normalizeCutGrade, effectiveGrade, gradeCutIndex, activeGradeTarget, gradeTargetValues,
    ctxFilterSupported, gradeSetValue, applyGradePreset, resetGrade, clearCutGrade, setGradeScope, gradeSignedPct, gradeStatusText, syncGradeUI,
    // v0.13.0 — 키네틱 자막 3종(바운스·글로우·워드 컷) · 컷 프레이밍/모션 확장 (테스트·QA용 노출)
    easeOutBounce, kineticBounce, kineticGlowPulse, subtitleWordTokens, kineticWordAt, kineticWordPunch,
    MOTION_IDS, MOTION_ALIASES, MOTION_PRESET_LABEL, FRAMING_RANGE, defaultFraming, normalizeMotionId, normalizeFraming, normalizeCutFraming,
    framingIsDefault, framingMotionForCut, framingSummary, motionTransform, combineMotionFraming, cutMediaTransform, drawCutMedia,
    framingCutIndex, activeFramingCut, framingTargetValues, framingSet, setCutMotion, resetFraming, syncFramingUI, framingBadgeText, refreshFramingCutCards,
    // v0.11.0 — 오디오 믹싱 (오토 더킹 · 컷별 볼륨/페이드 · SFX 팩)
    Bgm, Sfx, DUCK_STRENGTHS, DUCK_STRENGTH_IDS, DUCK_ATTACK_SEC, DUCK_RELEASE_SEC, CUT_VOL_MAX, CUT_FADE_CHOICES, SFX_IDS, SFX_LABELS,
    duckGainDb, duckFactor, duckStrengthId, normalizeCutAudio, cutVolValue, cutAudioParams, cutHasOriginalAudio, cutHasSubtitle, cutDuckTrigger, isDuckActiveAt, projectHasAnyAudio,
    syncAudioMixUI, syncCutAudioUI, audioCutIndex, applyCutVolLive,
    startExportWebm, startExportMp4, cancelExport, probeExportSupport, detectMp4Support, exportFormatBadgeInfo, updateExportFormatUI, getExportFormatChoice,
    pcmSliceFromChunks, exportPlanMp4, mp4VideoConfig, mp4AudioConfig, mp4VideoBitrate, MP4_VIDEO_CANDS, MP4_AUDIO_CODEC, MP4_FPS, MP4_KEYFRAME_SEC, MP4_MUXER_URLS,
    preflightAacEncode, estimateRemainingFrames, formatElapsedNote,
    getExportSupport: () => exportSupport, _setExportSupport: (s) => { exportSupport = Object.assign({ probed: true, mp4: false, videoCodec: '', audio: false, reason: '' }, s || {}); }, _setMp4MuxerLib: (l) => { mp4MuxerLib = l; },
    _setAacPreflight: (fn) => { aacPreflightFn = fn; }, _setPcmCaptureFactory: (fn) => { pcmCaptureFactory = fn; },
    STUDIO_TABS, setStudioTab, onStudioTabClick, openSheet, closeSheet, studioIsMobile, isMobileStudio: studioIsMobile, syncMobileTabs,
    selectCut, updateTlToolbar, jumpCut, toggleSafeZoneQuick, tlToolAction, setSelectedCutTransition, openModalEl, closeModalEl,
    getStudioTab: () => studioTab, getSelectedCut: () => selectedCutIdx, getTlPps: () => tlPps,
    updateTimeline, updateTransport, hydrateTimelineThumbs, renderCuts,
    // v0.10.1 — 업로드 → 타임라인 즉시 배치 (테스트용 노출)
    addFiles, appendUploadCuts, uploadCutDuration, updateEmptyHint, exportStepVideos,
    // v0.11.0 — 오디오 믹싱 테스트용 노출
    stepPlayback
  };
})();
