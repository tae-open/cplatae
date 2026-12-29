/* 노무법인 태(泰) 통합 업무시스템 — 업무 목록(메인 화면 카드)과 업무별 화면 연결.
 * 원래 Python 프로그램의 app/workspaces/__init__.py 와 같은 구조입니다.
 *
 * 업무를 추가하는 방법
 *  1) 아래 WORKSPACES 에 한 줄 추가(route·제목·설명·아이콘·ready)
 *  2) ready: false 면 '준비 중인 서비스입니다' 화면이 자동으로 나옴
 *  3) 기능을 만들 때는 index.html 에 <section data-view="업무route"> 를 만들고 ready: true 로 바꿈
 *     (4대보험 청구시스템처럼 기존 화면을 쓰면 view 에 그 화면 이름을 적음)
 * 주소는 https://…/cplatae/#업무route — 새로 고침하거나 주소로 바로 들어와도 같은 화면이 열림.
 */
(function(){
  'use strict';
  // 평균임금·난청·근골격계·진폐는 '정보공개 청구시스템' 안의 청구 유형으로 옮겼습니다(assets/disclosure-config.js).
  // 예전 주소(#average-wage 등)는 app.js 에서 정보공개 청구 화면으로 이어 줍니다.
  // group: work(업무관리) · auto(산재 업무 자동화). nav: false 면 상단 메뉴에는 넣지 않고 홈 카드에만 표시
  var WORKSPACES = [
    { route: 'dashboard', view: 'dashboard', group: 'work', title: '업무 대시보드', nav: '대시보드', icon: 'gauge', ready: true,
      desc: '내 수임·수행 사건, 접수 전·진행 중·종결 건수, 당월 수임 실적을 한눈에(관리자는 법인 전체)' },
    { route: 'cases', view: 'cases', group: 'work', title: '사건관리', nav: '사건관리', icon: 'folder', ready: true,
      desc: '전체사건 진행현황과 나의 사건 — 등록·배정·진행상황·검색·필터·엑셀 다운로드' },
    { route: 'crm', group: 'work', title: '영업처 관리', nav: false, icon: 'users', ready: false,
      desc: '명단 총괄 기반 영업처·연락 이력·소개 사건 실적' },
    { route: 'sales', group: 'work', title: '영업활동 관리', nav: false, icon: 'calendar', ready: false,
      desc: '일일 영업 보고와 월별 캘린더' },
    { route: 'performance', group: 'work', title: '성과관리', nav: false, icon: 'chart', ready: false,
      desc: '수임·배정·성공보수 자동집계(일·월·연, 직원·팀·법인)' },
    { route: 'expense', group: 'work', title: '지출 및 회계관리', nav: false, icon: 'receipt', ready: false,
      desc: '지출결의서 작성·증빙 첨부·전자결재·월별 정산' },
    { route: 'insurance', view: 'write', group: 'auto', title: '4대보험 청구시스템', nav: '4대보험 청구', icon: 'shield', ready: true,
      desc: '위임자·수임자 정보로 국민연금·세무서·근로복지공단 서류를 자동 작성하고 미리보기·다운로드' },
    { route: 'disclosure', view: 'disclosure', group: 'auto', title: '정보공개 청구시스템', nav: '정보공개 청구', icon: 'document', ready: true,
      desc: '일반산재·근골격계, 평균임금, 난청, 진폐 정보공개 청구 — 위임자·수임자 정보로 유형별 청구서 작성' },
    { route: 'factsheet', view: 'factsheet', group: 'auto', title: '직종별 사실관계확인서', nav: '사실관계확인서', icon: 'clipboard', ready: true,
      desc: '직종을 고르면 근무내용·작업 공정·작업사진이 원본대로 채워지는 근로복지공단 사실관계 확인서 작성·PDF' }
  ];

  // 업무 카드 아이콘(선 그림 SVG — 원래 프로그램의 templates/workspaces/_icons.html 과 같음)
  var ICONS = {
    gauge: '<path d="M4 15a8 8 0 0 1 16 0"/><path d="M12 15l4-5"/><circle cx="12" cy="15" r="1.2"/><path d="M4 19h16"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 13h8"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 19c0-3 3-5 6-5s6 2 6 5"/><path d="M16 5a3 3 0 0 1 0 6"/><path d="M18 14c2 .5 3 2.5 3 5"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><path d="M8 14h2M12 14h2M8 17h2"/>',
    chart: '<path d="M4 20h16"/><path d="M7 16v-5M12 16V7M17 16v-8"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    clipboard: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/><path d="M9 11l1.5 1.5L13 10"/><path d="M9 16h6"/>',
    document: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
    shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
    calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8"/><path d="M8 11h.01M12 11h.01M16 11h.01M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01M16 17h.01"/>',
    ear: '<path d="M7 9a5 5 0 0 1 10 0c0 3-2 3.5-3 5.5S13 19 11 19a2.5 2.5 0 0 1-2.5-2.5"/><path d="M10 9.5a2 2 0 0 1 4 0c0 1-1 1.5-1.5 2"/>',
    bone: '<circle cx="12" cy="4.5" r="1.8"/><path d="M12 7v5"/><path d="M8 9.5l4-1 4 1"/><path d="M12 12l-3 8"/><path d="M12 12l3 8"/><path d="M10.5 15h3"/>',
    lungs: '<path d="M12 4v8"/><path d="M12 10c-1 1-2 1.5-3 1.5"/><path d="M12 10c1 1 2 1.5 3 1.5"/><path d="M9 7c-2.5 1-4 4-4 8 0 2.5 1 4 2.5 4S10 18 10 15v-4"/><path d="M15 7c2.5 1 4 4 4 8 0 2.5-1 4-2.5 4S14 18 14 15v-4"/>'
  };
  function icon(name, size){
    return '<svg class="ws-icon" viewBox="0 0 24 24" width="' + (size || 36) + '" height="' + (size || 36) + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      (ICONS[name] || '<rect x="4" y="4" width="16" height="16" rx="3"/>') + '</svg>';
  }
  function esc(s){ var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }

  /** 메인 화면 카드 그리기. busy(route) 가 true 면 '작성 중' 표시 */
  var GROUPS = [['work', '업무관리'], ['auto', '산재 업무 자동화 프로그램']];
  function renderHome(el, busy){
    el.innerHTML = GROUPS.map(function(g){
      var items = WORKSPACES.filter(function(w){ return (w.group || 'auto') === g[0]; });
      return '<li class="ws-group"><h2 class="ws-group-title">' + esc(g[1]) + '</h2><ul class="ws-grid">' + cards(items, busy) + '</ul></li>';
    }).join('');
  }
  function cards(list, busy){
    return list.map(function(w){
      var badge = w.ready ? '<span class="ws-badge ok">사용 가능</span>' : '<span class="ws-badge warn">준비 중</span>';
      var doing = busy && busy(w.route) ? '<span class="ws-badge doing">작성 중인 서류 있음</span>' : '';
      return '<li><a class="ws-card' + (w.ready ? '' : ' is-preparing') + '" href="#' + w.route + '">' +
        '<span class="ws-icon-wrap">' + icon(w.icon) + '</span>' +
        '<span class="ws-text"><span class="ws-title">' + esc(w.title) + '</span><span class="ws-desc">' + esc(w.desc) + '</span></span>' +
        '<span class="ws-badges">' + badge + doing + '</span></a></li>';
    }).join('');
  }
  function renderPreparing(el, w){
    el.innerHTML = '<span class="ws-icon-wrap big">' + icon(w.icon, 44) + '</span><h1>' + esc(w.title) + '</h1>' +
      '<p class="preparing-msg">준비 중인 서비스입니다.</p>' +
      '<p class="muted">이 업무는 현재 개발 중입니다. 완료되면 이 메뉴에서 바로 이용할 수 있습니다.</p>' +
      '<p><a class="btn sm" href="#home">메인 화면으로 돌아가기</a></p>';
  }
  function find(route){ return WORKSPACES.filter(function(w){ return w.route === route; })[0] || null; }

  window.TaeWorkspaces = { list: WORKSPACES, find: find, renderHome: renderHome, renderPreparing: renderPreparing, icon: icon };
})();
