/* 업무관리(1·2단계): 업무 대시보드 · 사건관리(전체사건·나의 사건·등록·배정·상세·이력·엑셀) · 관리자 업무 설정
 * - 화면은 보조 수단이고 권한·조회 범위는 서버(Code.gs)가 다시 검사함
 * - 사건 자료는 화면 메모리에만 두고(브라우저 저장소에 저장하지 않음) 로그아웃하면 지움
 * - 상병명·지사 담당자 연락처는 목록에 오지 않고 상세에서만 보임
 */
(function(){
  'use strict';
  var api = TAEUI.api, esc = TAEUI.esc;
  var $ = function(id){ return document.getElementById(id); };

  var STATUS = ['접수전', '접수완료', '요양승인', '장해승인', '심사/재심사청구', '관리사건', '사건종결'];
  var STATUS_CLS = { '접수전': 's0', '접수완료': 's1', '요양승인': 's2', '장해승인': 's3', '심사/재심사청구': 's4', '관리사건': 's5', '사건종결': 's6' };
  var F = {   // key: [라벨, 종류, 최대 길이]
    no: ['연번(사건 고유번호)'], owner: ['사건 수임자'], worker: ['근로자', 'text', 20], route: ['수임경로', 'text', 60],
    contractDate: ['수임일자', 'date'], certDate: ['제증명 발급일자', 'date'], terms: ['약정조건', 'text', 120], kind: ['사건종류', 'kind'],
    diagnosis: ['상병명', 'text', 300], performerCode: ['사건 수행자', 'staff'], assignDate: ['배정일자', 'date'], receiptDate: ['접수일자', 'date'],
    injuryDate: ['재해일자', 'date'], office: ['관할', 'text', 60], officeContact: ['지사 담당자 연락처', 'text', 60], status: ['진행상황', 'status'],
    note: ['비고', 'area', 1000], closeDate: ['종결일자', 'date'], fee: ['성공보수(원)', 'money']
  };
  var GROUPS = [
    ['basic', '수임정보', '수임자가 입력', ['worker', 'route', 'contractDate', 'certDate', 'terms', 'kind', 'diagnosis', 'injuryDate']],
    ['assign', '배정', '대표 또는 배정 권한자', ['performerCode', 'assignDate']],
    ['progress', '수행정보', '수행자가 관리', ['status', 'receiptDate', 'office', 'officeContact', 'closeDate', 'fee', 'note']]
  ];
  var KIND_HINT = ['일반산재', '근골격계', '난청', '진폐', '평균임금', '유족', '장해', '심사청구', '재심사청구', '기타'];
  var SCOPES = [['mine', '나의 사건 전체'], ['mineOwner', '내가 수임'], ['minePerformer', '내가 수행'], ['mineBoth', '수임+수행'], ['mineOpen', '진행 중'], ['mineClosed', '종결']];

  var W = fresh();
  function fresh(){
    return { me: null, staff: [], kinds: [], scope: '', q: {}, offset: 0, size: 50, rows: [], total: 0, caps: {},
             detail: null, dirty: false, loadingMe: null, listCache: {}, dashHtml: '' };
  }

  function statusPill(s){ s = s || '접수전'; return '<span class="cs-pill ' + (STATUS_CLS[s] || 's0') + '">' + esc(s) + '</span>'; }
  function money(v){ return v ? Number(v).toLocaleString('ko-KR') + '원' : ''; }
  function staffName(code){ var s = W.staff.filter(function(x){ return x.code === code; })[0]; return s ? s.name : ''; }
  function staffOptions(sel, withEmpty, onlyActive){
    return (withEmpty ? '<option value="">' + esc(withEmpty) + '</option>' : '') + W.staff.filter(function(s){ return !onlyActive || s.active || s.code === sel; }).map(function(s){
      return '<option value="' + esc(s.code) + '"' + (s.code === sel ? ' selected' : '') + '>' + esc(s.name) + ' (' + esc(s.code) + (s.position ? ' · ' + esc(s.position) : '') + (s.active ? '' : ' · 퇴사') + ')</option>';
    }).join('');
  }
  function msg(id, text, good){ var el = $(id); if (!el) return; el.textContent = text || ''; el.hidden = !text; el.className = 'status' + (good ? ' ok' : ' bad'); }
  function has(p){ return !!(W.me && W.me.perms.indexOf(p) >= 0); }

  // 서버 응답에 붙어 온 내 정보·직원 목록(boot)을 받아 둠 — 따로 요청하지 않아도 됨
  function takeBoot(r){ if (r && r.me) { W.me = r.me; W.staff = r.staff || []; } }
  async function ensureMe(force){
    if (W.me && !force) return W.me;
    if (!W.loadingMe || force) W.loadingMe = (async function(){
      var r = await api('work.me');
      W.me = r;
      try { W.staff = (await api('staff.list')).staff || []; } catch (e) { W.staff = []; }
      return r;
    })();
    try { return await W.loadingMe; } finally { W.loadingMe = null; }
  }
  function serverOld(err){ return /알 수 없는 요청/.test(err && err.message || ''); }
  function oldMsg(){ return '서버 프로그램(Code.gs)이 예전 버전이라 업무관리 기능을 쓸 수 없어요. 관리자가 새 Code.gs로 바꾸고 「배포 → 배포 관리 → 연필 → 새 버전 → 배포」를 해야 해요.'; }
  function noStaffNote(){
    return W.me && !W.me.staff ? '<div class="status warn-note">이 계정은 아직 직원과 연결돼 있지 않아요. 「내 사건」을 보려면 관리자에게 <b>업무 설정 → 직원</b>에서 계정 연결을 요청해 주세요.' +
      (W.me.perms.length ? '' : ' 지금은 업무관리 권한이 없어요.') + '</div>' : '';
  }

  // ======================= 업무 대시보드 =======================
  async function openDashboard(){
    var root = $('dashRoot');
    // 전에 본 대시보드가 있으면 바로 보여 주고 뒤에서 새 숫자로 바꿈
    root.innerHTML = W.dashHtml ? W.dashHtml : '<p class="muted">불러오는 중…</p>';
    try {
      var d = await api('dashboard.summary', { boot: !W.me });   // 처음에는 내 정보·직원 목록도 같은 요청으로(요청 3번 → 1번)
      takeBoot(d);
      if (!W.me) await ensureMe();
      var html = '<div class="page-head"><h1>업무 대시보드 <span class="step">' + esc(d.month.replace('-', '년 ')) + '월</span></h1>' +
        (has('caseEdit') && W.me.staff ? '<a class="btn sm" href="#cases" data-new-case>새 사건 등록</a>' : '') + '</div>' + noStaffNote();
      if (d.mine) {
        var m = d.mine;
        // 처음 요청(boot)에서는 d.staff 자리에 직원 목록(배열)이 들어오므로 내 이름은 W.me에서 읽음
        var myName = (W.me && W.me.staff && W.me.staff.name) || (d.staff && !Array.isArray(d.staff) && d.staff.name) || '';
        html += '<h2 class="dash-h">' + esc(myName ? myName + '님의 사건' : '내 사건') + '</h2><div class="dash-grid">' +
          tile('내 수임 사건', m.owner, '#cases', 'mineOwner') + tile('내 수행 사건', m.performer, '#cases', 'minePerformer') +
          tile('접수 전', m.before, '#cases', 'mine:접수전') + tile('진행 중', m.open, '#cases', 'mineOpen') +
          tile('종결', m.closed, '#cases', 'mineClosed') + tile('당월 수임 실적', m.monthContract, '', '') +
          tile('방문·연락 예정 영업처', null, '', '', '3단계(영업처 관리)에서 연결') +
          tile('당월 지출금액', null, '', '', '5단계(지출결의)에서 연결') + tile('결재 대기', null, '', '', '5단계(전자결재)에서 연결') + '</div>';
        html += '<h2 class="dash-h">진행 중인 내 사건</h2>' + (d.recent && d.recent.length ? caseTable(d.recent, true) : '<p class="muted">진행 중인 사건이 없어요.</p>');
      }
      if (d.all) {
        var a = d.all;
        html += '<h2 class="dash-h">법인 전체</h2><div class="dash-grid">' + tile('전체 사건', a.total, '#cases', 'all') + tile('접수 전', a.before, '#cases', 'all:접수전') +
          tile('진행 중', a.open, '#cases', 'all:진행중') + tile('종결', a.closed, '#cases', 'all:사건종결') + tile('당월 수임', a.monthContract, '', '') + '</div>' + statusBar(a.byStatus, a.total);
      }
      if (!d.mine && !d.all) html += '<p class="muted">볼 수 있는 업무관리 정보가 없어요.</p>';
      root.innerHTML = html; W.dashHtml = html;
    } catch (err) {
      root.innerHTML = '<div class="status bad">' + esc(serverOld(err) ? oldMsg() : err.message) + '</div>';
    }
  }
  function tile(label, n, href, scope, sub){
    var inner = '<span class="dash-label">' + esc(label) + '</span>' + (n == null ? '<span class="dash-num off">준비 중</span><span class="dash-sub">' + esc(sub || '') + '</span>' : '<span class="dash-num">' + n + '<small>건</small></span>');
    return href ? '<a class="dash-tile" href="' + href + '" data-scope="' + esc(scope) + '">' + inner + '</a>' : '<div class="dash-tile' + (n == null ? ' off' : '') + '">' + inner + '</div>';
  }
  function statusBar(by, total){
    if (!total) return '';
    return '<div class="cs-bar" role="img" aria-label="진행상황별 사건 수">' + STATUS.map(function(s){
      var n = by[s] || 0; return n ? '<span class="cs-seg ' + STATUS_CLS[s] + '" style="flex:' + n + '" title="' + esc(s) + ' ' + n + '건"></span>' : '';
    }).join('') + '</div><ul class="cs-legend">' + STATUS.map(function(s){ return '<li>' + statusPill(s) + ' ' + (by[s] || 0) + '건</li>'; }).join('') + '</ul>';
  }

  // ======================= 사건관리 =======================
  async function openCases(opts){
    var root = $('casesRoot');
    opts = opts || {};
    if (!root.dataset.ready || opts.force) root.innerHTML = '<p class="muted">불러오는 중…</p>';
    var first = null;
    try {
      if (!W.me) {   // 처음 열 때: 목록과 내 정보·직원 목록을 한 요청으로(요청 3번 → 1번)
        var q0 = opts.scope ? scopeQuery(opts.scope) : { q: {}, scope: '' };
        try {
          first = await api('cases.list', { q: Object.assign({ scope: q0.scope }, q0.q), offset: 0, size: W.size, boot: true });
          takeBoot(first);
        } catch (e) { if (e.code !== 'FORBIDDEN') throw e; first = null; }   // 사건 권한이 없으면 아래에서 안내
        if (!W.me) await ensureMe();
      }
    } catch (err) { root.innerHTML = '<div class="status bad">' + esc(serverOld(err) ? oldMsg() : err.message) + '</div>'; return; }
    if (!has('caseAll') && !has('caseOwn')) { root.innerHTML = noStaffNote() + '<p class="muted">사건을 볼 권한이 없어요. 관리자에게 권한을 요청해 주세요.</p>'; return; }
    if (opts.scope) applyScopeShortcut(opts.scope);
    if (!W.scope) W.scope = has('caseAll') ? 'all' : 'mine';
    if (!root.dataset.ready) { root.innerHTML = shell(); root.dataset.ready = '1'; bindCases(root); }
    else syncFilters();
    if (opts.newCase) openNew();
    if (first && first.me) cacheList(first);   // 방금 받은 목록을 그대로 씀(같은 요청을 다시 보내지 않음)
    var p = loadList();
    if (opts.open) openDetail(opts.open, true);
    await p;
  }
  function scopeQuery(s){ var p = s.split(':'), q = {}; if (p[1]) q.status = p[1]; return { scope: p[0], q: q }; }
  function applyScopeShortcut(s){
    var p = s.split(':'); W.q = {}; W.offset = 0;
    W.scope = p[0] === 'all' && !has('caseAll') ? 'mine' : p[0];
    if (p[1]) W.q.status = p[1];
  }
  function shell(){
    var tabs = (has('caseAll') ? '<button type="button" class="cs-tab" data-scope="all">전체사건</button>' : '') +
      SCOPES.map(function(s){ return '<button type="button" class="cs-tab" data-scope="' + s[0] + '"' + (W.me.staff ? '' : ' disabled title="직원과 연결된 계정만"') + '>' + esc(s[1]) + '</button>'; }).join('');
    return '<div class="page-head"><h1>사건관리</h1><div class="cs-actions">' +
        (has('caseEdit') ? '<button class="btn sm" type="button" data-act="new">신규 등록</button>' : '') +
        '<button class="ghost" type="button" data-act="excel">엑셀 다운로드</button></div></div>' + noStaffNote() +
      '<div class="cs-tabs" role="tablist" aria-label="사건 보기">' + tabs + '</div>' +
      '<form class="cs-filters" id="csFilter" autocomplete="off">' +
        '<div class="field wide2"><label for="csText">검색</label><input id="csText" type="text" placeholder="연번·근로자·수임자·수행자·관할·비고"></div>' +
        '<div class="field"><label for="csOwner">수임자</label><select id="csOwner">' + staffOptions('', '전체') + '</select></div>' +
        '<div class="field"><label for="csPerformer">수행자</label><select id="csPerformer">' + staffOptions('', '전체') + '</select></div>' +
        '<div class="field"><label for="csKind">사건종류</label><select id="csKind"><option value="">전체</option></select></div>' +
        '<div class="field"><label for="csStatus">진행상황</label><select id="csStatus"><option value="">전체</option><option value="진행중">진행 중(접수완료~관리사건)</option>' + STATUS.map(function(s){ return '<option>' + s + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="csFrom">수임일자 부터</label><input id="csFrom" type="date"></div>' +
        '<div class="field"><label for="csTo">까지</label><input id="csTo" type="date"></div>' +
        '<div class="cs-fbtn"><button class="btn sm" type="submit">검색</button><button class="ghost" type="button" data-act="reset">초기화</button></div>' +
      '</form><div class="status bad" id="csMsg" role="alert" hidden></div>' +
      '<div class="panel"><div class="cs-count" id="csCount"></div><div class="table-wrap" id="csTable"></div><div class="pager cs-pager" id="csPager"></div></div>' +
      '<div class="cs-drawer-back" id="csBack" hidden></div><aside class="cs-drawer" id="csDrawer" hidden aria-modal="true" role="dialog" aria-labelledby="csDTitle"></aside>';
  }
  function syncFilters(){
    var root = $('casesRoot'); if (!root.dataset.ready) return;
    root.querySelectorAll('.cs-tab').forEach(function(t){ t.setAttribute('aria-selected', t.dataset.scope === W.scope ? 'true' : 'false'); });
    var q = W.q;
    $('csText').value = q.text || ''; $('csOwner').value = q.ownerCode || ''; $('csPerformer').value = q.performerCode || '';
    $('csStatus').value = q.status || ''; $('csFrom').value = q.from || ''; $('csTo').value = q.to || '';
    var k = $('csKind'), cur = q.kind || '';
    k.innerHTML = '<option value="">전체</option>' + W.kinds.map(function(x){ return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
  }
  function syncKinds(){
    var k = $('csKind'); if (!k) return;
    var cur = k.value || W.q.kind || '';
    k.innerHTML = '<option value="">전체</option>' + W.kinds.map(function(x){ return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
  }
  function readFilters(){
    W.q = { text: $('csText').value.trim(), ownerCode: $('csOwner').value, performerCode: $('csPerformer').value, kind: $('csKind').value,
            status: $('csStatus').value, from: $('csFrom').value, to: $('csTo').value };
    Object.keys(W.q).forEach(function(k){ if (!W.q[k]) delete W.q[k]; });
  }
  function query(){ var q = Object.assign({}, W.q); q.scope = W.scope; return q; }
  var listSeq = 0;
  function listKey(){ return JSON.stringify([query(), W.offset, W.size]); }
  function cacheList(r){
    var key = JSON.stringify([Object.assign({}, W.q, { scope: W.scope }), W.offset, W.size]);
    W.listCache[key] = { r: r, fresh: true };
  }
  async function loadList(){
    syncFilters();
    var seq = ++listSeq;   // 늦게 도착한 예전 응답이 새 결과를 덮지 않게
    var key = listKey(), hit = W.listCache[key];
    msg('csMsg', '');
    if (hit) { drawList(hit.r); if (hit.fresh) { hit.fresh = false; return; } }   // 같은 조건을 전에 봤으면 바로 보여 주고 뒤에서 새로 고침
    else $('csTable').innerHTML = '<p class="muted">불러오는 중…</p>';
    try {
      var r = await api('cases.list', { q: query(), offset: W.offset, size: W.size });
      if (seq !== listSeq) return;
      W.listCache[key] = { r: r };
      drawList(r);
    } catch (err) { if (seq !== listSeq) return; if (!hit) $('csTable').innerHTML = ''; msg('csMsg', serverOld(err) ? oldMsg() : err.message); }
  }
  function drawList(r){
    {
      W.rows = r.rows; W.total = r.total; W.kinds = r.kinds || []; W.caps = r;
      syncKinds();   // 불러오는 동안 입력한 검색어는 지우지 않음(사건종류 목록만 새로)
      $('csCount').textContent = '총 ' + r.total + '건' + (r.total > r.size ? ' · ' + (r.offset + 1) + '~' + Math.min(r.offset + r.size, r.total) + '번째' : '');
      $('csTable').innerHTML = r.rows.length ? caseTable(r.rows) : '<p class="none">조건에 맞는 사건이 없어요.</p>';
      var pages = Math.ceil(r.total / r.size), page = Math.floor(r.offset / r.size) + 1;
      $('csPager').innerHTML = pages > 1 ? '<button class="ghost" type="button" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>이전</button> ' + page + ' / ' + pages +
        ' <button class="ghost" type="button" data-page="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>다음</button>' : '';
    }
  }
  function dropCaches(){ W.listCache = {}; W.dashHtml = ''; }   // 사건을 등록·수정·삭제하면 기억한 목록을 버림
  TAEUI.workDropCaches = dropCaches;   // 데이터 가져오기·되돌리기 뒤에도 버림
  function caseTable(rows, compact){
    return '<table class="cs-table"><thead><tr><th>연번</th><th>진행상황</th><th>근로자</th><th>사건종류</th><th>수임자</th><th>수행자</th><th>수임일자</th>' +
      (compact ? '' : '<th>배정일자</th><th>접수일자</th><th>관할</th><th>성공보수</th>') + '</tr></thead><tbody>' +
      rows.map(function(c){
        var mine = c.mine && c.mine.owner && c.mine.performer ? '수임·수행' : c.mine && c.mine.owner ? '수임' : c.mine && c.mine.performer ? '수행' : '';
        return '<tr class="cs-row" tabindex="0" data-no="' + esc(c.no) + '"><td><a href="#cases" data-open="' + esc(c.no) + '">' + esc(c.no) + '</a>' + (mine ? ' <span class="cs-mine">' + mine + '</span>' : '') + '</td>' +
          '<td>' + statusPill(c.status) + '</td><td>' + esc(c.worker) + '</td><td>' + esc(c.kind) + '</td><td>' + esc(c.owner) + '</td><td>' + (c.performer ? esc(c.performer) : '<span class="muted">미배정</span>') + '</td>' +
          '<td>' + esc(c.contractDate) + '</td>' + (compact ? '' : '<td>' + esc(c.assignDate) + '</td><td>' + esc(c.receiptDate) + '</td><td>' + esc(c.office) + '</td><td class="num">' + esc(money(c.fee)) + '</td>') + '</tr>';
      }).join('') + '</tbody></table>';
  }
  function bindCases(root){
    root.addEventListener('click', function(e){
      var t = e.target.closest('.cs-tab');
      if (t && !t.disabled) { W.scope = t.dataset.scope; W.offset = 0; loadList(); return; }
      var a = e.target.closest('[data-act]');
      if (a) {
        var act = a.dataset.act;
        if (act === 'new') openNew();
        else if (act === 'reset') { W.q = {}; W.offset = 0; loadList(); }
        else if (act === 'excel') exportExcel(a);
        else if (act === 'close') closeDrawer();
        else if (act === 'save') saveDetail(a);
        else if (act === 'create') createCase(a);
        else if (act === 'delete') deleteCase(a);
        else if (act === 'reload') openDetail(W.detail.item.no, true);
        else if (act === 'toProgram') toProgram(a.dataset.to);
        else if (act === 'closeToday') { var cd = $('cd_closeDate'); if (cd && !cd.value) { cd.value = TAEUI_today(); onDirty(); } }
        return;
      }
      var p = e.target.closest('[data-page]');
      if (p && !p.disabled) { W.offset = (Number(p.dataset.page) - 1) * W.size; loadList(); return; }
      var row = e.target.closest('.cs-row');
      if (row && $('casesRoot').contains(row)) { e.preventDefault(); openDetail(row.dataset.no); return; }
      if (e.target.id === 'csBack') closeDrawer();
    });
    root.addEventListener('keydown', function(e){
      var row = e.target.closest && e.target.closest('.cs-row');
      if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetail(row.dataset.no); }
      if (e.key === 'Escape' && !$('csDrawer').hidden) closeDrawer();
    });
    root.addEventListener('submit', function(e){ if (e.target.id === 'csFilter') { e.preventDefault(); readFilters(); W.offset = 0; loadList(); } });
    root.addEventListener('input', function(e){ if (e.target.closest('#csDrawer')) onDirty(); });
    root.addEventListener('change', function(e){
      if (e.target.closest('#csDrawer')) onDirty();
      if (e.target.id === 'cd_status' && e.target.value === '사건종결') { var cd = $('cd_closeDate'); if (cd && !cd.value) msg('cdMsg', '사건종결로 바꿨어요. 종결일자를 입력해 주세요(「오늘로」 버튼).', true); }
    });
  }
  function TAEUI_today(){ var d = new Date(Date.now() + 9 * 3600e3); return d.toISOString().slice(0, 10); }
  function onDirty(){ W.dirty = true; var b = $('csDrawer').querySelector('[data-act="save"],[data-act="create"]'); if (b) b.disabled = false; }

  // ----- 상세·수정 -----
  async function openDetail(no, force){
    if (!force && W.dirty && !$('csDrawer').hidden && !confirm('고친 내용을 저장하지 않았어요. 버리고 다른 사건을 열까요?')) return;
    var d = $('csDrawer'); showDrawer('<p class="muted">불러오는 중…</p>');
    try {
      W.detail = await api('cases.get', { no: no }); W.dirty = false;
      d.innerHTML = detailHtml(W.detail);
      var first = d.querySelector('input:not([disabled]),select:not([disabled]),textarea:not([disabled])'); (first || d.querySelector('[data-act="close"]')).focus();
    } catch (err) { d.innerHTML = drawerHead('사건') + '<div class="status bad">' + esc(err.message) + '</div>'; }
  }
  function drawerHead(title, sub){ return '<div class="cs-dhead"><div><h2 id="csDTitle">' + esc(title) + '</h2>' + (sub || '') + '</div><button class="ghost" type="button" data-act="close" aria-label="닫기">닫기</button></div>'; }
  function input(k, v, editable){
    var f = F[k], id = 'cd_' + k, dis = editable ? '' : ' disabled', t = f[1];
    var ctl;
    if (t === 'status') ctl = '<select id="' + id + '"' + dis + '>' + STATUS.map(function(s){ return '<option' + ((v || '접수전') === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>';
    else if (t === 'staff') ctl = '<select id="' + id + '"' + dis + '>' + staffOptions(v, '미배정', true) + '</select>';
    else if (t === 'area') ctl = '<textarea id="' + id + '" rows="3" maxlength="' + f[2] + '"' + dis + '>' + esc(v) + '</textarea>';
    else if (t === 'kind') ctl = '<input id="' + id + '" type="text" list="csKinds" maxlength="40" value="' + esc(v) + '"' + dis + '>';
    else if (t === 'money') ctl = '<input id="' + id + '" type="text" inputmode="numeric" maxlength="16" value="' + esc(v ? Number(v).toLocaleString('ko-KR') : '') + '"' + dis + '>';
    else ctl = '<input id="' + id + '" type="' + (t === 'date' ? 'date' : 'text') + '"' + (f[2] ? ' maxlength="' + f[2] + '"' : '') + ' value="' + esc(v) + '"' + dis + '>';
    var extra = k === 'closeDate' && editable ? ' <button class="ghost sm" type="button" data-act="closeToday">오늘로</button>' : '';
    return '<div class="field' + (t === 'area' || k === 'diagnosis' ? ' wide' : '') + '"><label for="' + id + '">' + esc(f[0]) + (k === 'worker' ? ' <em>*</em>' : '') + extra + '</label>' + ctl + '</div>';
  }
  function kindList(){ var all = KIND_HINT.concat(W.kinds).filter(function(x, i, a){ return x && a.indexOf(x) === i; }); return '<datalist id="csKinds">' + all.map(function(k){ return '<option value="' + esc(k) + '">'; }).join('') + '</datalist>'; }
  function detailHtml(r){
    var c = r.item, can = c.canEdit || [], editable = can.length > 0;
    var html = drawerHead(c.no, '<p class="cs-dsub">' + statusPill(c.status) + ' 근로자 <b>' + esc(c.worker) + '</b> · 수임자 ' + esc(c.owner) + ' · 수행자 ' + (c.performer ? esc(c.performer) : '미배정') + '</p>') +
      '<div class="status" id="cdMsg" role="status" hidden></div>' + kindList();
    GROUPS.forEach(function(g){
      var ok = can.indexOf(g[0]) >= 0;
      html += '<section class="cs-sec"><h3>' + esc(g[1]) + ' <span class="hint">' + esc(g[2]) + (ok ? '' : ' · 읽기 전용') + '</span></h3><div class="grid">' +
        g[3].map(function(k){ return input(k, k === 'performerCode' ? c.performerCode : c[k], ok); }).join('') + '</div></section>';
    });
    html += '<section class="cs-sec"><h3>기본 정보</h3><dl class="cs-meta"><dt>사건 수임자</dt><dd>' + esc(c.owner) + ' (' + esc(c.ownerCode) + ')</dd><dt>등록</dt><dd>' + esc(c.createdBy) + ' · ' + esc((c.createdAt || '').slice(0, 16)) + '</dd>' +
      '<dt>최근 수정</dt><dd>' + esc(c.updatedBy) + ' · ' + esc((c.updatedAt || '').slice(0, 16)) + '</dd><dt>상태 변경</dt><dd>' + esc((c.statusAt || '').slice(0, 16)) + '</dd></dl></section>';
    html += '<section class="cs-sec"><h3>산재 업무 프로그램으로 이어서 작성 <span class="hint">근로자 성명·재해일자·상병명을 빈칸에만 채워요(서버에 저장하지 않음)</span></h3><div class="cs-links">' +
      '<button class="ghost" type="button" data-act="toProgram" data-to="insurance">4대보험 청구</button>' +
      '<button class="ghost" type="button" data-act="toProgram" data-to="disclosure">정보공개 청구(일반산재·근골격계·평균임금·난청·진폐)</button>' +
      '<button class="ghost" type="button" data-act="toProgram" data-to="factsheet">사실관계확인서</button></div></section>';
    html += '<section class="cs-sec"><h3>변경 이력</h3>' + (r.history.length ? '<ol class="cs-hist">' + r.history.map(function(h){
      return '<li><span class="muted">' + esc(h.at) + '</span> <b>' + esc(h.by) + '</b> · ' + esc(h.type) + (h.field && h.type !== '등록' ? ' — ' + esc(h.field) + ': ' + (h.before ? esc(h.before) : '<span class="muted">(없음)</span>') + ' → ' + (h.after ? esc(h.after) : '<span class="muted">(없음)</span>') : h.type === '등록' ? ' — ' + esc(h.after) : '') + '</li>';
    }).join('') + '</ol>' : '<p class="muted">이력이 없어요.</p>') + '</section>';
    html += '<div class="cs-dfoot">' + (editable ? '<button class="btn sm" type="button" data-act="save" disabled>저장</button>' : '<span class="muted">이 사건을 고칠 권한이 없어요.</span>') +
      (TAEUI_isAdmin() ? '<button class="ghost danger" type="button" data-act="delete">사건 삭제</button>' : '') + '</div>';
    return html;
  }
  function TAEUI_isAdmin(){ return !!(window.TAEUI && TAEUI.me && TAEUI.me.role === '관리자'); }
  function valueOf(k){
    var el = $('cd_' + k); if (!el) return undefined;
    var v = el.value.trim();
    if (F[k][1] === 'money') v = v.replace(/[,\s원]/g, '');
    return v;
  }
  async function saveDetail(btn){
    var c = W.detail.item, changes = {}, n = 0;
    (c.canEdit || []).forEach(function(g){
      GROUPS.filter(function(x){ return x[0] === g; })[0][3].forEach(function(k){
        var v = valueOf(k), cur = k === 'performerCode' ? c.performerCode : (c[k] || '');
        if (k === 'status' && !cur) cur = '접수전';
        if (v !== undefined && v !== cur) { changes[k] = v; n++; }
      });
    });
    if (!n) { msg('cdMsg', '바뀐 내용이 없어요.', true); return; }
    if (changes.worker === '') { msg('cdMsg', '근로자 성명은 비울 수 없어요.'); return; }
    if (changes.fee && !/^\d+$/.test(changes.fee)) { msg('cdMsg', '성공보수는 숫자(원)로 적어 주세요.'); return; }
    btn.disabled = true; btn.textContent = '저장 중…';
    try {
      var r = await api('cases.update', { no: c.no, updatedAt: c.updatedAt, changes: changes });
      W.dirty = false; dropCaches();
      await openDetail(c.no, true);
      msg('cdMsg', '저장했어요(' + r.changed + '개 항목).', true);
      loadList();
    } catch (err) {
      btn.disabled = false; btn.textContent = '저장';
      msg('cdMsg', err.code === 'CONFLICT' ? err.message : err.message);
      if (err.code === 'CONFLICT') $('cdMsg').insertAdjacentHTML('beforeend', ' <button class="ghost sm" type="button" data-act="reload">새로 불러오기</button>');
    }
  }
  async function deleteCase(btn){
    var c = W.detail.item;
    if (!confirm(c.no + ' 사건을 삭제할까요?\n(시트에서 지우지 않고 "삭제" 표시만 해요. 같은 번호는 다시 발급되지 않아요.)')) return;
    btn.disabled = true;
    try { await api('cases.delete', { no: c.no }); W.dirty = false; dropCaches(); closeDrawer(true); loadList(); }
    catch (err) { btn.disabled = false; msg('cdMsg', err.message); }
  }

  // ----- 신규 등록 -----
  function openNew(){
    if (!has('caseEdit')) return;
    if (!W.me.staff && !has('caseAll')) { msg('csMsg', '직원과 연결된 계정만 사건을 등록할 수 있어요. 관리자에게 계정 연결을 요청해 주세요.'); return; }
    if (W.dirty && !$('csDrawer').hidden && !confirm('고친 내용을 저장하지 않았어요. 버리고 새 사건을 등록할까요?')) return;
    W.detail = null; W.dirty = false;
    var ownerSel = has('caseAll') ? '<div class="field"><label for="cd_ownerCode">사건 수임자 <em>*</em></label><select id="cd_ownerCode">' + staffOptions(W.me.staff ? W.me.staff.code : '', W.me.staff ? '' : '수임자 선택', true) + '</select></div>'
      : '<div class="field"><label>사건 수임자</label><input type="text" value="' + esc(W.me.staff.name + ' (' + W.me.staff.code + ')') + '" disabled></div>';
    var html = drawerHead('신규 사건 등록', '<p class="cs-dsub">사건 고유번호는 저장할 때 「수임자 고유번호-수임연도-순번」으로 자동 발급돼요.</p>') +
      '<div class="status" id="cdMsg" role="status" hidden></div>' + kindList() +
      '<section class="cs-sec"><h3>수임정보</h3><div class="grid">' + ownerSel + ['worker', 'route', 'contractDate', 'certDate', 'terms', 'kind', 'diagnosis', 'injuryDate'].map(function(k){ return input(k, k === 'contractDate' ? TAEUI_today() : '', true); }).join('') + '</div></section>' +
      (has('caseAssign') ? '<section class="cs-sec"><h3>배정 <span class="hint">선택 — 나중에 배정해도 돼요</span></h3><div class="grid">' + input('performerCode', '', true) + input('assignDate', '', true) + '</div></section>' : '') +
      '<section class="cs-sec"><div class="grid">' + input('note', '', true) + '</div></section>' +
      '<div class="cs-dfoot"><button class="btn sm" type="button" data-act="create">등록</button></div>';
    showDrawer(html);
    $('cd_worker').focus();
  }
  async function createCase(btn){
    var item = {};
    ['worker', 'route', 'contractDate', 'certDate', 'terms', 'kind', 'diagnosis', 'injuryDate', 'note', 'performerCode', 'assignDate'].forEach(function(k){ var v = valueOf(k); if (v) item[k] = v; });
    var o = $('cd_ownerCode'); if (o) item.ownerCode = o.value;
    if (!item.worker) { msg('cdMsg', '근로자 성명을 입력해 주세요.'); $('cd_worker').focus(); return; }
    if (o && !o.value) { msg('cdMsg', '사건 수임자를 골라 주세요.'); return; }
    btn.disabled = true; btn.textContent = '등록 중…';
    try {
      var r = await api('cases.create', { item: item });
      W.dirty = false; dropCaches();
      await openDetail(r.no, true);
      msg('cdMsg', '등록했어요. 사건 고유번호: ' + r.no, true);
      loadList();
    } catch (err) { btn.disabled = false; btn.textContent = '등록'; msg('cdMsg', err.message); }
  }

  function showDrawer(html){
    var d = $('csDrawer'); d.innerHTML = html; d.hidden = false; $('csBack').hidden = false; document.body.classList.add('cs-lock');
  }
  function closeDrawer(force){
    if (!force && W.dirty && !confirm('고친 내용을 저장하지 않았어요. 닫을까요?')) return;
    W.dirty = false; W.detail = null;
    var d = $('csDrawer'); if (!d) return;
    d.hidden = true; d.innerHTML = ''; $('csBack').hidden = true; document.body.classList.remove('cs-lock');
  }

  // ----- 엑셀 -----
  async function exportExcel(btn){
    var label = btn.textContent; btn.disabled = true; btn.textContent = '만드는 중…';
    try {
      var r = await api('cases.export', { q: query() });
      var rows = [r.headers].concat(r.rows);
      var d = TAEUI_today().replace(/-/g, '');
      TaeXlsx.download('사건_' + (W.scope === 'all' ? '전체' : '나의사건') + '_' + d + '.xlsx', [{ name: '사건총괄', rows: rows }]);
      msg('csMsg', '엑셀 파일을 내려받았어요(' + r.rows.length + '건). 파일에 근로자 개인정보가 있으니 업무 목적 외로 보관·전달하지 마세요.', true);
    } catch (err) { msg('csMsg', err.message); }
    finally { btn.disabled = false; btn.textContent = label; }
  }

  // ----- 산재 업무 프로그램 연결 -----
  function toProgram(to){
    var c = W.detail && W.detail.item; if (!c) return;
    if (W.dirty && !confirm('고친 내용을 저장하지 않았어요. 저장하지 않고 이동할까요?')) return;
    var data = { worker: c.worker, injuryDate: c.injuryDate, diagnosis: c.diagnosis };
    function fill(id, v){ var el = $(id); if (el && v && !el.value.trim()) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } }
    if (to === 'insurance') fill('dgName', data.worker);
    else if (to === 'disclosure') fill('foDgName', data.worker);
    else if (to === 'factsheet' && TAEUI.factsheetPrefill) TAEUI.factsheetPrefill(data);
    W.dirty = false; closeDrawer(true);
    location.hash = '#' + to;
  }

  // ======================= 관리자: 업무 설정(직원·권한) =======================
  var A = { staff: [], perms: null, edit: null };
  async function openSettings(){
    var root = $('wsetRoot');
    root.innerHTML = '<p class="muted">불러오는 중…</p>';
    try {
      var s = await api('staff.list'), p = await api('admin.perms.list');
      A.staff = s.staff; A.perms = p; A.edit = null;
      renderSettings();
    } catch (err) { root.innerHTML = '<div class="status bad">' + esc(serverOld(err) ? oldMsg() : err.message) + '</div>'; }
  }
  function renderSettings(){
    var root = $('wsetRoot'), p = A.perms;
    var accOpts = function(sel){ return '<option value="">(로그인 안 함)</option>' + p.accounts.map(function(a){ return '<option value="' + esc(a.id) + '"' + (a.id === sel ? ' selected' : '') + '>' + esc(a.id) + ' · ' + esc(a.name) + '</option>'; }).join(''); };
    var e = A.edit || { isNew: true, code: '', name: '', position: '노무사', team: '', account: '', active: true };
    var html = '<div class="page-head"><h1>업무 설정 <span class="step">직원 · 권한</span></h1><a class="btn sm" href="#work-import">데이터 가져오기</a></div><div class="status" id="wsMsg" role="status" hidden></div>' +
      '<section class="panel"><div class="panel-head"><div><h2>직원</h2><p>직원 고유번호(예: TAE001)는 사건 고유번호 앞부분이 돼요. 로그인하는 직원은 계정을 연결하면 「내 사건」이 보여요.</p></div></div>' +
      '<div class="table-wrap"><table><thead><tr><th>고유번호</th><th>성명</th><th>직급</th><th>팀</th><th>연결 계정</th><th>재직</th><th></th></tr></thead><tbody>' +
      (A.staff.length ? A.staff.map(function(s){
        return '<tr><td>' + esc(s.code) + '</td><td>' + esc(s.name) + '</td><td>' + esc(s.position) + '</td><td>' + esc(s.team) + '</td><td>' + (s.account ? esc(s.account) : '<span class="muted">없음</span>') + '</td>' +
          '<td><span class="pill ' + (s.active ? 'on' : 'off') + '">' + (s.active ? '재직' : '퇴사') + '</span></td><td><button class="ghost" type="button" data-edit-staff="' + esc(s.code) + '">수정</button></td></tr>';
      }).join('') : '<tr><td class="none" colspan="7">등록된 직원이 없어요. 아래에서 추가해 주세요.</td></tr>') + '</tbody></table></div>' +
      '<form class="addform" id="staffForm" autocomplete="off"><div class="field"><label for="sfCode">고유번호</label><input id="sfCode" type="text" maxlength="11" placeholder="TAE001" value="' + esc(e.code) + '"' + (e.isNew ? '' : ' disabled') + '></div>' +
      '<div class="field"><label for="sfName">성명</label><input id="sfName" type="text" maxlength="30" value="' + esc(e.name) + '"></div>' +
      '<div class="field"><label for="sfPos">직급</label><select id="sfPos">' + W_positions().map(function(x){ return '<option' + (x === e.position ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="sfTeam">팀</label><input id="sfTeam" type="text" maxlength="30" value="' + esc(e.team) + '"></div>' +
      '<div class="field"><label for="sfAcc">연결 계정</label><select id="sfAcc">' + accOpts(e.account) + '</select></div>' +
      '<div class="field"><label for="sfActive">재직</label><select id="sfActive"><option value="1"' + (e.active ? ' selected' : '') + '>재직</option><option value="0"' + (e.active ? '' : ' selected') + '>퇴사</option></select></div>' +
      '<div class="field"><button class="btn sm" type="submit">' + (e.isNew ? '직원 추가' : '수정 저장') + '</button>' + (e.isNew ? '' : ' <button class="ghost" type="button" data-cancel-staff>취소</button>') + '</div></form></section>';
    html += '<section class="panel" style="margin-top:16px"><div class="panel-head"><div><h2>계정별 권한</h2><p>직급 기본값을 따르다가, 체크를 바꿔 저장하면 그 계정만 따로 정해져요. 「관리자」 역할 계정은 항상 모든 권한이에요. 서버에서도 같은 권한으로 검사해요.</p></div></div>' +
      '<div class="table-wrap"><table class="perm-table"><thead><tr><th>계정</th><th>직원</th>' + p.permList.map(function(x){ return '<th>' + esc(x[1]) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
      p.accounts.map(function(a){
        var admin = a.role === '관리자';
        return '<tr data-acc="' + esc(a.id) + '"><td>' + esc(a.id) + '<div class="muted">' + esc(a.name) + (admin ? ' · 관리자' : '') + (a.status !== '사용' ? ' · 중지' : '') + '</div></td><td>' + (a.staff ? esc(a.staff.name + ' · ' + a.staff.position) : '<span class="muted">연결 안 됨</span>') + '<div class="muted">' + (admin ? '관리자 전체 권한' : a.custom ? '개별 설정' : '직급 기본값') + '</div></td>' +
          p.permList.map(function(x){ return '<td class="c"><input type="checkbox" aria-label="' + esc(a.id + ' ' + x[1]) + '" data-perm="' + x[0] + '"' + (a.effective.indexOf(x[0]) >= 0 ? ' checked' : '') + (admin ? ' disabled' : '') + '></td>'; }).join('') +
          '<td>' + (admin ? '' : '<div class="acts"><button class="ghost" type="button" data-save-perm>저장</button>' + (a.custom ? '<button class="ghost" type="button" data-reset-perm>기본값으로</button>' : '') + '</div>') + '</td></tr>';
      }).join('') + '</tbody></table></div></section>';
    html += '<section class="panel" style="margin-top:16px"><div class="panel-head"><div><h2>속도 측정</h2><p>실제 서버(Apps Script)에 요청을 보내 걸리는 시간을 재요. 자료는 바꾸지 않고 읽기만 해요. 「서버 처리」는 Apps Script 안에서 걸린 시간, 나머지는 구글 서버 연결·전달 시간이에요.</p></div>' +
      '<button class="ghost" type="button" data-speed>측정 시작</button></div><div id="speedOut"></div></section>';
    root.innerHTML = html;
  }
  async function speedTest(btn){
    var tests = [['me', '로그인 확인', {}], ['dashboard.summary', '대시보드', {}], ['cases.list', '사건 목록(50건)', { q: { scope: 'all' } }],
                 ['records.search', '발급 기록', {}], ['foi.recipients', '정보공개 수신처', {}]];
    var out = $('speedOut'), rows = [];
    btn.disabled = true; btn.textContent = '측정 중…';
    for (var i = 0; i < tests.length; i++) {
      var t = tests[i], times = [], server = [];
      for (var k = 0; k < 3; k++) {
        var t0 = performance.now();
        try { var r = await api(t[0], t[2]); times.push(performance.now() - t0); if (typeof r.ms === 'number') server.push(r.ms); }
        catch (err) { times.push(NaN); }
      }
      var ok = times.filter(function(x){ return !isNaN(x); });
      var avg = ok.length ? ok.reduce(function(a, b){ return a + b; }, 0) / ok.length : NaN;
      var sv = server.length ? server.reduce(function(a, b){ return a + b; }, 0) / server.length : NaN;
      rows.push('<tr><td>' + esc(t[1]) + '</td><td class="num">' + (isNaN(avg) ? '실패' : (avg / 1000).toFixed(2) + '초') + '</td><td class="num">' + (ok.length ? (Math.min.apply(null, ok) / 1000).toFixed(2) + '초' : '') +
        '</td><td class="num">' + (isNaN(sv) ? '-' : (sv / 1000).toFixed(2) + '초') + '</td><td class="num">' + (isNaN(avg) || isNaN(sv) ? '-' : ((avg - sv) / 1000).toFixed(2) + '초') + '</td></tr>');
      out.innerHTML = '<div class="table-wrap"><table><thead><tr><th>요청</th><th>평균(3번)</th><th>가장 빠름</th><th>서버 처리</th><th>연결·전달</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
    }
    var nav = performance.getEntriesByType('navigation')[0];
    out.insertAdjacentHTML('beforeend', '<p class="muted" style="margin-top:8px">이 페이지 첫 로딩: ' + (nav ? (nav.loadEventEnd / 1000).toFixed(2) + '초' : '-') + ' · 측정 시각 ' + esc(new Date().toLocaleString('ko-KR')) + '</p>');
    btn.disabled = false; btn.textContent = '다시 측정';
  }
  function W_positions(){ return (W.me && W.me.positions) || ['대표', '부대표', '노무사', '직원']; }
  function bindSettings(){
    var root = $('wsetRoot');
    root.addEventListener('submit', async function(e){
      if (e.target.id !== 'staffForm') return;
      e.preventDefault();
      var isNew = !A.edit, btn = e.target.querySelector('button[type=submit]');
      var body = { isNew: isNew, code: isNew ? $('sfCode').value.trim().toUpperCase() : A.edit.code, name: $('sfName').value.trim(), position: $('sfPos').value,
                   team: $('sfTeam').value.trim(), account: $('sfAcc').value, active: $('sfActive').value === '1' };
      btn.disabled = true;
      try { await api('admin.staff.save', body); W.me = null; await openSettings(); msg('wsMsg', '저장했어요: ' + body.name + ' (' + body.code + ')', true); }
      catch (err) { btn.disabled = false; msg('wsMsg', err.message); }
    });
    root.addEventListener('click', async function(e){
      var sp = e.target.closest('[data-speed]');
      if (sp) { speedTest(sp); return; }
      var ed = e.target.closest('[data-edit-staff]');
      if (ed) { var s = A.staff.filter(function(x){ return x.code === ed.dataset.editStaff; })[0]; A.edit = Object.assign({ isNew: false }, s); renderSettings(); $('sfName').focus(); return; }
      if (e.target.closest('[data-cancel-staff]')) { A.edit = null; renderSettings(); return; }
      var tr = e.target.closest('tr[data-acc]'); if (!tr) return;
      var save = e.target.closest('[data-save-perm]'), reset = e.target.closest('[data-reset-perm]');
      if (!save && !reset) return;
      var perms = Array.prototype.map.call(tr.querySelectorAll('[data-perm]:checked'), function(x){ return x.dataset.perm; });
      (save || reset).disabled = true;
      try { await api('admin.perms.save', reset ? { id: tr.dataset.acc, reset: true } : { id: tr.dataset.acc, perms: perms }); W.me = null; await openSettings(); msg('wsMsg', tr.dataset.acc + ' 계정의 권한을 ' + (reset ? '직급 기본값으로 되돌렸어요.' : '저장했어요.'), true); }
      catch (err) { (save || reset).disabled = false; msg('wsMsg', err.message); }
    });
  }

  // ======================= 공개 =======================
  var bound = false;
  window.TaeWork = {
    dashboard: openDashboard,
    cases: function(){
      var opts = TaeWork._next || {}; TaeWork._next = null;
      return openCases(opts);
    },
    settings: function(){ if (!bound) { bindSettings(); bound = true; } return openSettings(); },
    _next: null
  };
  // 대시보드 숫자 카드 → 그 조건으로 사건관리 열기
  document.addEventListener('click', function(e){
    var t = e.target.closest('#dashRoot [data-scope]'); if (t) TaeWork._next = { scope: t.dataset.scope };
    if (e.target.closest('#dashRoot [data-new-case]')) TaeWork._next = { newCase: true };
    var row = e.target.closest('#dashRoot .cs-row');
    if (row) { e.preventDefault(); TaeWork._next = { open: row.dataset.no }; location.hash = '#cases'; }
  });
  TAEUI.clearWork = function(){
    var root = $('casesRoot'); if (root) { root.innerHTML = ''; delete root.dataset.ready; }
    ['dashRoot', 'wsetRoot'].forEach(function(id){ var el = $(id); if (el) el.innerHTML = ''; });
    document.body.classList.remove('cs-lock');
    W = fresh(); A = { staff: [], perms: null, edit: null };
  };
  TAEUI.workHasUnsaved = function(){ return !!W.dirty; };
})();
