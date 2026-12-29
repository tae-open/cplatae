/**
 * 관리자 > 데이터 가져오기
 *  1) 대상 고르기 → 2) 원본(구글 시트·엑셀·CSV·드라이브 폴더) 불러오기 → 3) 탭·제목 줄 → 4) 칸 맞추기
 *  → 5) 검사(서버가 중복·오류 확인, 아무것도 쓰지 않음) → 6) 확인 후 실행 → 기록·되돌리기
 *  원본은 읽기만 합니다. 엑셀·CSV 파일은 브라우저 안에서 읽고, 맞춘 자료만 서버로 보냅니다.
 *  개인정보는 콘솔·브라우저 저장소에 남기지 않습니다(칸 맞추기 설정 = 원본 칸 이름만 기억).
 */
(function(){
  'use strict';
  var api = TAEUI.api, esc = TAEUI.esc;
  var $ = function(id){ return document.getElementById(id); };

  // [키, 화면 이름, 원본 칸 이름 후보, 옵션]
  var TARGETS = {
    cases: { label: '사건', sub: '전체사건 진행현황 › 사건총괄(백데이터)', preview: ['no', 'owner', 'worker', 'kind', 'performer', 'status', 'contractDate', 'fee'],
      hint: '사건총괄(백데이터) 탭(A~S열)을 고르세요. 개별사건·조회용 탭(IMPORTRANGE·FILTER 수식으로 만든 탭)은 가져오지 않아요 — 아래 「개별사건 진행현황과 비교」에서 확인해요.',
      fields: [
        ['no', '연번(사건 고유번호)', ['연번', '사건고유번호', '고유번호', '사건번호'], { req: 1 }], ['owner', '사건 수임자', ['사건수임자', '수임자'], { name: 1 }],
        ['worker', '근로자', ['근로자', '재해자', '근로자명', '성명']], ['route', '수임경로', ['수임경로', '경로']], ['contractDate', '수임일자', ['수임일자', '수임일']],
        ['certDate', '제증명 발급일자', ['제증명발급일자', '제증명발급일', '제증명']], ['terms', '약정조건', ['약정조건', '약정']], ['kind', '사건종류', ['사건종류', '종류']],
        ['diagnosis', '상병명', ['상병명', '상병']], ['performer', '사건 수행자', ['사건수행자', '수행자'], { name: 1 }], ['assignDate', '배정일자', ['배정일자', '배정일']],
        ['receiptDate', '접수일자', ['접수일자', '접수일']], ['injuryDate', '재해일자', ['재해일자', '재해일']], ['office', '관할', ['관할', '관할지사']],
        ['officeContact', '지사 담당자 연락처', ['지사담당자연락처', '담당자연락처', '지사담당자']], ['status', '진행상황', ['진행상황', '진행상태', '상태']],
        ['note', '비고', ['비고', '메모']], ['closeDate', '종결일자', ['종결일자', '종결일']], ['fee', '성공보수', ['성공보수', '보수']],
        ['ownerCode', '수임자 직원 고유번호', ['수임자코드', '수임자고유번호']], ['performerCode', '수행자 직원 고유번호', ['수행자코드', '수행자고유번호']]
      ] },
    staff: { label: '직원', sub: '직원 고유번호·성명·직급·팀', preview: ['code', 'name', 'position', 'team', 'active'],
      hint: '사건을 가져오기 전에 직원을 먼저 등록하면 수임자·수행자가 직원 고유번호와 바로 연결돼요.',
      fields: [
        ['code', '직원 고유번호', ['직원고유번호', '고유번호', '직원코드', '사번', '코드'], { req: 1 }], ['name', '성명', ['성명', '이름', '직원명'], { req: 1 }],
        ['position', '직급', ['직급', '직위']], ['team', '팀', ['팀', '소속', '소속팀']], ['active', '재직', ['재직', '재직여부', '상태']]
      ] },
    clients: { label: '영업처', sub: '명단 총괄(직원별 영업처 명단)', preview: ['staff', 'company', 'branch', 'contact', 'phone', 'terms', 'visitDate'],
      hint: '직원별로 탭이 나뉘어 있으면 탭을 여러 개 고르고, 「영업담당자」를 「(탭 이름)」으로 맞추세요. 같은 업체는 지우지 않고 「중복 후보」로 표시해요.',
      fields: [
        ['staff', '영업담당자(직원)', ['영업담당자', '담당직원', '담당노무사', '직원', '영업자'], { name: 1, meta: 1 }], ['staffCode', '영업담당자 직원 고유번호', ['직원고유번호', '직원코드'], { meta: 1 }],
        ['company', '업체명', ['업체명', '업체이름', '업체', '회사명', '상호', '거래처', '영업처'], { req: 1 }], ['branch', '지점명', ['지점명', '지점']], ['region', '지역', ['지역']],
        ['ctype', '업체유형', ['업체유형', '유형', '업종']], ['address', '주소', ['주소']], ['contact', '업체 담당자', ['담당자', '업체담당자', '담당자명', '이름']],
        ['contactTitle', '담당자 직위', ['직위', '담당자직위', '직책']], ['phone', '전화번호', ['전화번호', '연락처', '전화', '휴대폰']], ['terms', '약정조건', ['약정조건', '약정']],
        ['coop', '협력상태', ['협력상태', '진행상태', '상태']], ['visitDate', '방문일', ['방문일', '방문일자', '방문']], ['lastContact', '최근(기존) 연락일', ['기존연락일', '최근연락일', '최종연락일']],
        ['contact1', '1차 연락일', ['1st연락일', '1차연락일']], ['contact2', '2차 연락일', ['2nd연락일', '2차연락일']], ['contact3', '3차 연락일', ['3rd연락일', '3차연락일']],
        ['contactLog', '연락 기록', ['연락기록', '연락내용', '연락이력']], ['referrals', '소개 횟수', ['소개횟수', '소개여부', '소개건수', '소개']], ['note', '비고', ['비고', '메모']]
      ] },
    acts: { label: '영업활동', sub: '영업 보고(날짜별 활동)', preview: ['date', 'staff', 'team', 'type', 'company', 'content'],
      hint: '영업 보고처럼 날짜가 가로(칸)로 놓인 표는 「가로형」으로 읽어요: 한 칸 = 활동 1건, 칸 색 = 활동 유형(맨 위 범례: 미보고·재택·미팅or방문·동행).',
      fields: [
        ['date', '활동일자', ['활동일자', '일자', '날짜', '보고일']], ['month', '보고월', ['보고월', '월'], { month: 1, meta: 1 }], ['staff', '직원', ['직원', '성명', '이름', '보고자', '담당자'], { name: 1, meta: 1 }],
        ['staffCode', '직원 고유번호', ['직원고유번호', '직원코드'], { meta: 1 }], ['team', '소속팀', ['소속팀', '팀', '소속'], { meta: 1 }], ['type', '활동 유형', ['활동유형', '유형', '구분']],
        ['company', '방문 업체', ['방문업체', '업체명', '업체', '방문처']], ['content', '활동 내용', ['활동내용', '내용', '보고내용']], ['companion', '동행자', ['동행자', '동행']],
        ['result', '결과', ['결과', '성과']], ['plan', '향후 계획', ['향후계획', '계획']], ['note', '비고', ['비고', '메모']]
      ] },
    mvp: { label: '영업 MVP', sub: '영업 보고 › MVP 기록', preview: ['month', 'team', 'staff', 'title', 'content'],
      hint: '', fields: [
        ['month', '월', ['월', '보고월', '기간'], { month: 1, meta: 1 }], ['team', '팀', ['팀', '소속팀', '소속'], { meta: 1 }], ['staff', '직원', ['직원', '성명', '이름'], { name: 1, meta: 1 }],
        ['staffCode', '직원 고유번호', ['직원고유번호'], { meta: 1 }], ['title', '구분', ['구분', '부문', '항목']], ['content', 'MVP 내용', ['mvp', '내용', '사유', '실적']], ['note', '비고', ['비고']]
      ] },
    expenses: { label: '지출결의서', sub: '드라이브 지출결의서(2026년 11·12월)', preview: ['staff', 'month', 'date', 'account', 'detail', 'method', 'amount'],
      hint: '드라이브 폴더를 열어 결의서 파일(엑셀·구글 시트)과 영수증(사진·PDF)을 고르세요. 파일·탭 하나가 결의서 1장이 돼요. 원본에 결재 상태가 없으면 「결재확인필요」로 들어가요(승인으로 처리하지 않음).',
      fields: [
        ['staff', '작성자(직원)', ['작성자', '성명', '이름', '사용자', '신청자'], { name: 1, meta: 1 }], ['staffCode', '작성자 직원 고유번호', ['직원고유번호'], { meta: 1 }],
        ['month', '월', ['월', '귀속월', '사용월'], { month: 1, meta: 1 }], ['team', '소속', ['소속', '팀', '부서'], { meta: 1 }], ['position', '직급', ['직급', '직위'], { meta: 1 }],
        ['date', '사용일자', ['사용일자', '사용일', '일자', '날짜', '거래일']], ['account', '계정과목', ['계정과목', '계정', '과목', '항목']],
        ['detail', '상세내용', ['상세내용', '내용', '적요', '사용내역', '내역']], ['method', '결제수단', ['결제수단', '결제방법', '지불방법', '카드구분']],
        ['amount', '금액', ['금액', '사용금액', '지출금액', '합계금액'], { req: 1 }], ['note', '비고', ['비고', '메모']], ['caseNo', '사건번호', ['사건번호', '연번']],
        ['status', '결재 상태', ['결재상태', '결재', '승인여부']], ['approval', '기존 결재정보', ['결재정보', '결재자', '승인자']]
      ] }
  };
  var ORDER = ['staff', 'cases', 'clients', 'acts', 'mvp', 'expenses'];
  var ST_LABEL = { new: '새로 등록', same: '같은 자료 있음(건너뜀)', conflict: '내용 다름(검토 필요·건너뜀)', error: '오류(건너뜀)' };

  var S = fresh();
  function fresh(){ return { target: 'cases', srcTab: 'gsheet', url: '', info: null, drive: null, driveUrl: '', tabs: [], mapping: {}, built: null, report: null, filter: 'problem', shown: 100, busy: '', batches: null, cmp: { url: '', info: null, result: null }, perf: { url: '', info: null, tab: -1, result: null }, auto: { config: null, steps: null, after: null }, staff: [] }; }
  TAEUI.clearImport = function(){ S = fresh(); var r = $('impRoot'); if (r) r.innerHTML = ''; };   // 로그아웃하면 불러온 자료를 지움

  function norm(s){ return String(s || '').replace(/\([^)]*\)/g, '').replace(/[\s·.,:/_\-\[\]]/g, '').toLowerCase(); }
  function T(){ return TARGETS[S.target]; }
  function fieldOf(k){ return T().fields.filter(function(f){ return f[0] === k; })[0]; }

  async function open(){
    var root = $('impRoot');
    if (!root.dataset.ready) { root.dataset.ready = '1'; bind(root); }
    render();
    try { S.staff = (await api('staff.list')).staff || []; } catch (e) { S.staff = []; }
    loadBatches();
    if (!S.auto.config) { try { S.auto.config = (await api('import.config.get')).config; } catch (e) { S.auto.config = {}; } var el = $('impAuto'); if (el) el.outerHTML = autoHtml(); }
  }

  // ===== 화면 =====
  function render(){
    var t = T(), h = '';
    h += '<div class="page-head"><h1>데이터 가져오기</h1><a class="btn sm ghost" href="#work-settings">업무 설정으로</a></div>';
    h += '<p class="muted">기존 구글 시트·엑셀·CSV·드라이브 자료를 시스템으로 옮겨요. <b>원본은 읽기만</b> 하고, 검사 결과를 확인한 뒤 실행해야 등록돼요. 같은 자료를 다시 가져와도 중복 등록되지 않고, 가져온 작업은 기록에서 되돌릴 수 있어요.</p>';
    h += autoHtml();
    h += '<h2 class="imp-manual">하나씩 가져오기(직접 칸 맞추기)</h2>';
    // 1. 대상
    h += '<section class="panel"><div class="panel-head"><div><h2>1. 무엇을 가져올까요?</h2><p>권장 순서: 직원 → 사건 → 영업처 → 영업활동·MVP → 지출결의서</p></div></div><div class="imp-targets">' +
      ORDER.map(function(k){ var x = TARGETS[k]; return '<label class="imp-target' + (S.target === k ? ' on' : '') + '"><input type="radio" name="impTarget" value="' + k + '"' + (S.target === k ? ' checked' : '') + '><b>' + esc(x.label) + '</b><span>' + esc(x.sub) + '</span></label>'; }).join('') +
      '</div>' + (t.hint ? '<p class="imp-hint">' + esc(t.hint) + '</p>' : '') + '</section>';
    // 2. 원본
    h += '<section class="panel"><div class="panel-head"><div><h2>2. 원본 불러오기</h2></div></div>';
    h += '<div class="imp-srctabs">' + [['gsheet', '구글 스프레드시트'], ['xlsx', '엑셀 파일'], ['csv', 'CSV 파일'], ['drive', '구글 드라이브 폴더']].map(function(x){
      return '<button type="button" class="' + (S.srcTab === x[0] ? 'btn sm' : 'ghost') + '" data-srctab="' + x[0] + '">' + x[1] + '</button>'; }).join(' ') + '</div>';
    if (S.srcTab === 'gsheet') {
      h += '<div class="imp-row"><input id="impUrl" type="url" placeholder="https://docs.google.com/spreadsheets/d/…" value="' + esc(S.url) + '"><button class="btn sm" type="button" data-act="gs-open">탭 목록 보기</button></div>' +
        '<p class="muted small">서버(Apps Script)를 배포한 구글 계정에 그 시트의 <b>보기 권한</b>이 있어야 해요. 처음 한 번은 Apps Script 편집기에서 <code>authorizeImport</code> 를 실행해 권한을 승인해 주세요.</p>';
      if (S.info) h += '<div class="imp-tabs"><p><b>' + esc(S.info.title) + '</b> — 가져올 탭을 고르세요(같은 모양의 탭은 여러 개 고를 수 있어요)</p>' + S.info.sheets.map(function(sh, i){
        return '<label class="imp-tab' + (sh.lookup ? ' lookup' : '') + '"><input type="checkbox" data-gstab="' + i + '"' + (sh._on ? ' checked' : '') + '> ' + esc(sh.name) + ' <span class="muted">(' + sh.rows + '줄)</span>' +
          (sh.lookup ? ' <span class="chip warn">조회용(수식 ' + esc(sh.formulaFns.join('·')) + ') — 가져오지 마세요</span>' : '') + (sh.hidden ? ' <span class="chip">숨김</span>' : '') + '</label>'; }).join('') +
        '<div class="imp-row"><button class="btn sm" type="button" data-act="gs-read">고른 탭 읽기</button></div></div>';
    } else if (S.srcTab === 'xlsx' || S.srcTab === 'csv') {
      h += '<div class="imp-row"><input id="impFile" type="file" accept="' + (S.srcTab === 'xlsx' ? '.xlsx' : '.csv,.txt') + '"' + (S.srcTab === 'xlsx' ? ' multiple' : '') + '></div><p class="muted small">파일은 이 컴퓨터의 브라우저 안에서만 읽어요. ' + (S.srcTab === 'xlsx' ? '예전 .xls 파일은 엑셀에서 「다른 이름으로 저장 → .xlsx」 후 올려 주세요.' : 'UTF-8·EUC-KR(엑셀 CSV) 모두 읽어요.') + '</p>';
    } else {
      h += '<div class="imp-row"><input id="impDrive" type="url" placeholder="https://drive.google.com/drive/folders/…" value="' + esc(S.driveUrl) + '"><button class="btn sm" type="button" data-act="drive-open">폴더 열기</button></div>';
      if (S.drive) h += driveHtml();
    }
    if (S.tabs.length) h += '<p class="status ok">불러온 탭 ' + S.tabs.length + '개 · 원본 ' + S.tabs.reduce(function(a, x){ return a + x.values.length; }, 0) + '줄' + (S.evidence && S.evidence.length ? ' · 영수증 ' + S.evidence.length + '개' : '') + '</p>';
    h += '<div id="impSrcMsg" class="status bad" hidden></div></section>';
    // 3·4. 제목 줄 · 칸 맞추기
    if (S.tabs.length) h += mapHtml();
    // 5. 검사 결과
    if (S.report) h += reportHtml();
    // 기록 · 비교
    h += batchesHtml() + compareHtml() + perfHtml();
    $('impRoot').innerHTML = h;
  }
  function driveHtml(){
    var d = S.drive, sheetLike = function(f){ return /spreadsheet|ms-excel|csv/.test(f.mime) || /\.(xlsx|csv)$/i.test(f.name); }, img = function(f){ return /^image\/|pdf$/.test(f.mime); };
    var rows = d.files.map(function(f, i){
      var kind = sheetLike(f) ? '결의서' : img(f) ? '영수증' : '기타';
      return '<tr><td><input type="checkbox" data-dfile="' + i + '"' + (f._on ? ' checked' : '') + (kind === '기타' ? ' disabled' : '') + '></td><td>' + esc(f.path || '(맨 위)') + '</td><td>' + esc(f.name) + '</td><td>' + kind + '</td><td class="num">' + Math.ceil(f.size / 1024) + 'KB</td><td>' + esc(String(f.updated || '').slice(0, 10)) + '</td></tr>';
    }).join('');
    return '<div class="imp-tabs"><p><b>' + esc(d.folder) + '</b> — 파일 ' + d.files.length + '개. <input id="impDriveQ" type="text" placeholder="이름·폴더로 고르기(예: 2026년 11월)" value="' + esc(S.driveQ || '') + '"> <button class="ghost" type="button" data-act="drive-pick">이름이 맞는 파일 모두 고르기</button></p>' +
      '<div class="table-wrap imp-scroll"><table><thead><tr><th></th><th>폴더</th><th>파일</th><th>구분</th><th>크기</th><th>수정일</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="imp-row"><button class="btn sm" type="button" data-act="drive-read">고른 파일 읽기</button><span class="muted small">영수증(사진·PDF)은 내용을 읽지 않고 결의서에 연결만 해요(같은 폴더의 결의서에 연결).</span></div></div>';
  }
  function guessHeader(values){
    var syn = {}; T().fields.forEach(function(f){ f[2].forEach(function(s){ syn[norm(s)] = 1; }); });
    var best = 0, at = 0;
    for (var r = 0; r < Math.min(values.length, 30); r++) {
      var sc = values[r].filter(function(c){ return syn[norm(c)]; }).length;
      if (sc > best) { best = sc; at = r; }
    }
    return at;
  }
  function headersOf(tab){ return (tab.values[tab.header] || []).map(function(h, i){ return String(h || '').trim() || ('(' + colName(i) + '열)'); }); }
  function colName(i){ var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function autoMap(ignoreSaved){
    var saved = {}; if (!ignoreSaved) try { saved = JSON.parse(sessionStorage.getItem('imp.map.' + S.target) || '{}'); } catch (e) {}
    var heads = headersOf(S.tabs[0]), used = {}, m = {};
    T().fields.forEach(function(f){
      var sv = saved[f[0]];
      if (sv && (sv.type !== 'col' || heads.indexOf(sv.header) >= 0)) { m[f[0]] = sv; if (sv.type === 'col') used[sv.header] = 1; return; }
      var hit = heads.filter(function(h){ return !used[h] && f[2].some(function(s){ return norm(h) === norm(s); }); })[0];
      if (!hit) hit = heads.filter(function(h){ return !used[h] && norm(h).length >= 2 && f[2].some(function(s){ return norm(s).length >= 3 && norm(h).indexOf(norm(s)) >= 0; }); })[0];
      if (hit) { m[f[0]] = { type: 'col', header: hit }; used[hit] = 1; return; }
      // 칸이 없으면 탭 이름에서: 「김상덕(TAE002)」 → 직원, 「26. 12.」 → 월
      var names = S.tabs.map(function(x){ return [x.path, x.file, x.tab].filter(Boolean).join(' / '); });
      if (f[3] && f[3].name && S.tabs.every(function(x){ return /^.+\(\s*[A-Za-z]{2,6}\d{2,5}\s*\)$/.test(x.tab); })) m[f[0]] = { type: 'tab' };
      else if (f[3] && f[3].month && names.every(function(n){ return monthIn(n); })) m[f[0]] = { type: 'monthIn' };
    });
    S.mapping = m;
  }
  function mapHtml(){
    var t = T(), tab0 = S.tabs[0], heads = headersOf(tab0);
    var h = '<section class="panel"><div class="panel-head"><div><h2>3. 제목 줄 · 4. 칸 맞추기</h2><p>원본의 어느 칸이 시스템의 어느 항목인지 맞춰 주세요. 자동으로 맞춘 것도 꼭 확인해 주세요.</p></div></div>';
    h += '<div class="imp-row">' + S.tabs.map(function(x, i){ return '<label class="small">' + esc(x.label) + ' 제목 줄 <input type="number" min="1" max="' + Math.max(1, x.values.length) + '" value="' + (x.header + 1) + '" data-header="' + i + '" style="width:64px"></label>'; }).join(' ') + '</div>';
    S.tabs.forEach(function(x){ if (x.lookup) h += '<p class="status bad">「' + esc(x.label) + '」은(는) 수식으로 만든 조회용 탭이에요. 같은 자료가 두 번 들어갈 수 있으니 원본 탭을 가져와 주세요.</p>'; });
    var fcol = {}; (tab0.formulaCols || []).forEach(function(c){ fcol[c.col] = c; });
    var wideable = S.target === 'acts' && dateCols(tab0).length >= 5, wide = wideable && S.wide !== false;
    if (wideable) h += '<p class="imp-hint"><label><input type="checkbox" data-act="wide"' + (wide ? ' checked' : '') + '> 가로형으로 읽기 — 날짜 칸 ' + dateCols(tab0).length + '개(' + esc(dateCols(tab0)[0].date) + ' ~ ' + esc(dateCols(tab0).slice(-1)[0].date) + '), 한 칸 = 활동 1건, 칸 색 = 활동 유형' +
      (tab0.colors ? ' (범례: ' + esc(Object.keys(legendOf(tab0)).map(function(k){ return legendOf(tab0)[k]; }).join('·') || '못 찾음') + ')' : ' (엑셀·CSV는 칸 색을 읽지 못해 유형이 비어요)') + '</label></p>';
    var shownFields = wide ? t.fields.filter(function(f){ return ['staff', 'staffCode', 'team'].indexOf(f[0]) >= 0; }) : t.fields;
    var opts = function(k, cur){
      var f = fieldOf(k), o = '<option value="">(가져오지 않음)</option>';
      o += heads.map(function(hd){ return '<option value="col:' + esc(hd) + '"' + (cur && cur.type === 'col' && cur.header === hd ? ' selected' : '') + '>' + esc(hd) + '</option>'; }).join('');
      if (f[3] && f[3].name) { o += '<option value="tab"' + (cur && cur.type === 'tab' ? ' selected' : '') + '>(탭 이름)</option><option value="nameIn"' + (cur && cur.type === 'nameIn' ? ' selected' : '') + '>(탭·파일·폴더 이름에서 직원 이름 찾기)</option>'; }
      if (f[3] && f[3].month) o += '<option value="monthIn"' + (cur && cur.type === 'monthIn' ? ' selected' : '') + '>(탭·파일·폴더 이름에서 월 찾기)</option>';
      o += '<option value="fixed"' + (cur && cur.type === 'fixed' ? ' selected' : '') + '>(모든 줄에 같은 값 직접 입력)</option>';
      return o;
    };
    h += '<div class="table-wrap"><table class="imp-map"><thead><tr><th>시스템 항목</th><th>원본 칸</th><th>원본 예시(앞 3줄)</th></tr></thead><tbody>' + shownFields.map(function(f){
      var cur = S.mapping[f[0]], ex = '', warn = '';
      if (cur && cur.type === 'col') {
        var ci = heads.indexOf(cur.header);
        ex = tab0.values.slice(tab0.header + 1).map(function(r){ return r[ci]; }).filter(function(v){ return String(v || '').trim(); }).slice(0, 3).map(function(v){ return esc(String(v).slice(0, 30)); }).join(' · ');
        if (fcol[ci] && fcol[ci].fns.length) warn = ' <span class="chip warn">수식 칸(' + esc(fcol[ci].fns.join('·')) + ')</span>';
      } else if (cur && cur.type === 'fixed') ex = '<input type="text" data-fixed="' + f[0] + '" value="' + esc(cur.value || '') + '" placeholder="값">';
      else if (cur && cur.type === 'tab') ex = esc(S.tabs.map(function(x){ return x.tab; }).slice(0, 3).join(' · '));
      return '<tr><td>' + esc(f[1]) + (f[3] && f[3].req ? ' <em>*</em>' : '') + '</td><td><select data-map="' + f[0] + '">' + opts(f[0], cur) + '</select>' + warn + '</td><td class="muted small">' + ex + '</td></tr>';
    }).join('') + '</tbody></table></div>';
    var missing = wide ? [] : t.fields.filter(function(f){ return f[3] && f[3].req && !S.mapping[f[0]]; }).map(function(f){ return f[1]; });
    h += '<div class="imp-row">' + (missing.length ? '<span class="status bad">꼭 맞춰야 하는 항목: ' + esc(missing.join(', ')) + '</span>' : '') +
      '<button class="btn" type="button" data-act="check"' + (missing.length || S.busy ? ' disabled' : '') + '>' + (S.busy === 'check' ? '검사 중…' : '5. 검사하기(아직 등록 안 함)') + '</button></div>';
    h += '<div id="impMapMsg" class="status bad" hidden></div></section>';
    return h;
  }

  // ===== 원본 → 가져올 줄 =====
  var SUMMARY_ROW = /^(합\s*계|소\s*계|총\s*계|누\s*계|계)$/;
  function build(){
    var t = T(), out = [], skipped = { empty: 0, summary: 0, header: 0 };
    var content = t.fields.filter(function(f){ return !(f[3] && f[3].meta) && S.mapping[f[0]] && S.mapping[f[0]].type === 'col'; });
    S.tabs.forEach(function(tab){
      var heads = headersOf(tab), idx = {}, hnorm = (tab.values[tab.header] || []).map(norm);
      heads.forEach(function(hd, i){ if (idx[hd] === undefined) idx[hd] = i; });
      var where = [tab.path, tab.file, tab.tab].filter(Boolean).join(' / ');
      var wide = isWide(tab), dcols = wide ? dateCols(tab) : [], legend = wide ? legendOf(tab) : {};
      for (var r = tab.header + 1; r < tab.values.length; r++) {
        var line = tab.values[r];
        if (!line.some(function(c){ return String(c || '').trim(); })) { skipped.empty++; continue; }
        if (line.slice(0, 4).some(function(c){ return SUMMARY_ROW.test(String(c || '').trim()); })) { skipped.summary++; continue; }
        if (line.filter(function(c, i){ return String(c || '').trim() && norm(c) === hnorm[i]; }).length >= 3) { skipped.header++; continue; }   // 중간에 다시 나온 제목 줄
        var filled = line.map(function(c){ return String(c || '').trim(); }).filter(Boolean), uniq = {};
        filled.forEach(function(c){ uniq[c] = 1; });
        if (filled.length >= 5 && Object.keys(uniq).length <= 3 && !filled.some(function(c){ return /\d/.test(c); })) { skipped.header++; continue; }   // 「수임자 수임자 … 수행자」 같은 묶음 제목 줄
        if (S.target === 'expenses' && filled.some(function(c){ return /^\[\s*증빙\s*#?\s*\d+\s*\]/.test(c); })) { skipped.evidence = (skipped.evidence || 0) + 1; continue; }   // 결의서 아래 영수증 칸 제목
        if (!wide && content.length && content.every(function(f){ var i = idx[S.mapping[f[0]].header]; return i === undefined || !String(line[i] || '').trim(); })) { skipped.empty++; continue; }
        var o = { _src: tab.label + ' ' + (r + 1) + '행' };
        t.fields.forEach(function(f){
          var m = S.mapping[f[0]]; if (!m) return;
          if (m.type === 'col') o[f[0]] = idx[m.header] !== undefined ? line[idx[m.header]] : '';
          else if (m.type === 'tab') o[f[0]] = tab.tab;
          else if (m.type === 'fixed') o[f[0]] = m.value || '';
          else if (m.type === 'nameIn') o[f[0]] = staffIn(where);
          else if (m.type === 'monthIn') o[f[0]] = monthIn(where);
        });
        Object.keys(o).forEach(function(k){ if (typeof o[k] === 'string' && /^\d{4}[\/.\-]\d{1,2}[\/.\-]\d{1,2}[\/.]$/.test(o[k].trim())) o[k] = o[k].trim().slice(0, -1); });   // 「2024/12/6/」
        if (S.target === 'expenses' && !String(o.month || '').trim() && !/^\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}$/.test(String(o.date || '').trim())) o.month = monthIn(where);   // 「2026/11/01~30」 → 파일 이름의 월
        if (S.target === 'clients' && !String(o.company || '').trim()) {
          if (String(o.contact || '').trim() || String(o.phone || '').trim()) { o.company = '(업체명 미기재)'; skipped.noCompany = (skipped.noCompany || 0) + 1; }   // 담당자·전화번호만 있는 줄도 빠뜨리지 않음
        }
        if (S.target === 'expenses') { o.srcKey = (tab.fileId || tab.file || 'upload') + '|' + tab.tab; o.srcName = tab.file ? tab.file + (tab.multi ? ' › ' + tab.tab : '') : tab.tab; o.srcFileId = tab.fileId || ''; }
        if (wide) {   // 가로형: 날짜 칸 하나 = 활동 1건
          var any = false;
          dcols.forEach(function(dc){
            var text = String(line[dc.i] || '').trim(); if (!text) return;
            var bg = tab.colors && tab.colors[r] ? String(tab.colors[r][dc.i] || '').toLowerCase() : '';
            out.push(Object.assign({}, o, { _src: tab.label + ' ' + (r + 1) + '행 ' + colName(dc.i) + '열', date: dc.date, content: text, type: legend[bg] || '' }));
            any = true;
          });
          if (!any) skipped.empty++;
          continue;
        }
        out.push(o);
      }
    });
    return { rows: out, skipped: skipped };
  }
  // ----- 가로형(날짜가 칸) -----
  function ymd(v){
    var m = String(v || '').trim().match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[.일]?$/);
    return m ? m[1] + '-' + ('0' + Number(m[2])).slice(-2) + '-' + ('0' + Number(m[3])).slice(-2) : '';
  }
  function dateCols(tab){ return (tab.values[tab.header] || []).map(function(h, i){ return { i: i, date: ymd(h) }; }).filter(function(x){ return x.date; }); }
  function isWide(tab){ return S.target === 'acts' && S.wide !== false && dateCols(tab).length >= 5; }
  /** 제목 줄 위의 범례(미보고·재택·미팅or방문·동행)의 칸 색 → 활동 유형 */
  function legendOf(tab){
    var map = {};
    if (!tab.colors) return map;
    for (var r = 0; r < tab.header; r++) (tab.values[r] || []).forEach(function(c, i){
      var t = String(c || '').trim(), bg = String((tab.colors[r] || [])[i] || '').toLowerCase();
      if (t && t.length <= 12 && bg && bg !== '#ffffff') map[bg] = t;
    });
    return map;
  }
  function staffIn(s){
    var hit = S.staff.filter(function(x){ return x.name && s.indexOf(x.name) >= 0; }).sort(function(a, b){ return b.name.length - a.name.length; });
    return hit.length ? hit[0].name : '';
  }
  function monthIn(s){
    var m = String(s).match(/(20\d{2})\s*[년.\-_ ]?\s*(\d{1,2})\s*월/) || String(s).match(/(20\d{2})[.\-_](\d{1,2})(?!\d)/);
    if (m) return m[1] + '-' + ('0' + Number(m[2])).slice(-2);
    m = String(s).match(/(?:^|[^\d])(\d{2})\.\s*(\d{1,2})\.?(?!\d)/);   // 「26. 12.」 탭
    return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? '20' + m[1] + '-' + ('0' + Number(m[2])).slice(-2) : '';
  }
  /** 영수증 → 같은 폴더의 결의서(원본키)에 연결. 한 폴더에 결의서가 여러 개면 파일 이름의 직원 이름으로 고름 */
  function linkEvidence(){
    if (S.target !== 'expenses' || !S.evidence || !S.evidence.length) return [];
    var sheetsByPath = {};
    S.tabs.forEach(function(tab){ if (!tab.fileId) return; (sheetsByPath[tab.path || ''] = sheetsByPath[tab.path || ''] || []).push(tab); });
    return S.evidence.map(function(f){
      var cands = sheetsByPath[f.path || ''] || [], pick = null;
      if (cands.length === 1) pick = cands[0];
      else if (cands.length > 1) { var nm = staffIn(f.name); if (nm) pick = cands.filter(function(c){ return staffIn([c.path, c.file, c.tab].join('/')) === nm; })[0] || null; }
      return { srcKey: pick ? (pick.fileId + '|' + pick.tab) : '', fileId: f.id, fileName: f.name, mime: f.mime };
    });
  }

  // ===== 검사 · 실행 =====
  async function runCheck(){
    var b = build();
    if (!b.rows.length) { showMsg('impMapMsg', '가져올 줄이 없어요. 제목 줄 번호를 확인해 주세요.'); return; }
    try { sessionStorage.setItem('imp.map.' + S.target, JSON.stringify(S.mapping)); } catch (e) {}   // 칸 이름만(자료 값 없음)
    S.busy = 'check'; render();
    try {
      var ev = linkEvidence();
      var rep = await api('import.check', { target: S.target, rows: b.rows.map(strip), evidence: ev });
      S.built = b; S.evidenceLinked = ev; S.report = rep; S.filter = rep.summary.counts.conflict + rep.summary.counts.error + rep.summary.counts.warn ? 'problem' : 'all'; S.shown = 100;
    } catch (err) { S.report = null; S.busy = ''; render(); showMsg('impMapMsg', err.message); return; }
    S.busy = ''; render();
    var el = $('impReport'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function strip(o){ var c = {}; Object.keys(o).forEach(function(k){ if (k !== '_src') c[k] = typeof o[k] === 'string' ? o[k] : String(o[k] === undefined || o[k] === null ? '' : o[k]); }); return c; }
  async function runApply(){
    var c = S.report.summary.counts;
    if (!c.new) return;
    var text = T().label + ' ' + c.new + '건을 등록할까요?\n\n· 같은 자료 ' + c.same + '건, 내용이 다른 자료 ' + c.conflict + '건, 오류 ' + c.error + '건은 건너뛰어요(기존 자료는 바꾸지 않음).\n· 원본 시트·파일은 바뀌지 않아요.\n· 나중에 「가져오기 기록」에서 되돌릴 수 있어요.';
    if (!confirm(text)) return;
    S.busy = 'apply'; render();
    try {
      var r = await api('import.apply', { target: S.target, rows: S.built.rows.map(strip), evidence: S.evidenceLinked, expect: { new: c.new },
        source: { kind: { gsheet: '구글시트', xlsx: '엑셀', csv: 'CSV', drive: '드라이브' }[S.srcTab], name: S.tabs.map(function(x){ return x.label; }).join(', ').slice(0, 200), where: S.srcTab === 'gsheet' ? S.url : S.srcTab === 'drive' ? S.driveUrl : '' } });
      S.busy = ''; S.report = null; S.applied = r; render();
      alert('등록했어요: ' + r.added + '건 (가져오기 ID ' + r.batch + ')');
      if (TAEUI.workDropCaches) TAEUI.workDropCaches();
      loadBatches();
    } catch (err) { S.busy = ''; render(); showMsg('impMapMsg', err.message); }
  }
  function reportHtml(){
    var rep = S.report, c = rep.summary.counts, sm = rep.summary, b = S.built, t = T();
    var h = '<section class="panel" id="impReport"><div class="panel-head"><div><h2>5. 검사 결과 · 검증 보고서</h2><p>아직 아무것도 등록하지 않았어요. 아래 내용을 확인한 뒤 실행해 주세요.</p></div>' +
      '<button class="ghost" type="button" data-act="report-xlsx">보고서 엑셀 내려받기</button></div>';
    h += '<div class="imp-cards">' + [
      [S.wide !== false && S.tabs.some(isWide) ? '활동 칸(건)' : '원본 줄', b.rows.length + b.skipped.empty + b.skipped.summary + b.skipped.header], ['빈 줄·합계·제목 반복 제외', b.skipped.empty + b.skipped.summary + b.skipped.header], ['검사한 줄', c.total],
      ['새로 등록', c.new, 'ok'], ['같은 자료(건너뜀)', c.same], ['내용 다름(검토)', c.conflict, c.conflict ? 'warn' : ''], ['오류', c.error, c.error ? 'bad' : ''], ['경고 있는 줄', c.warn, c.warn ? 'warn' : '']
    ].map(function(x){ return '<div class="imp-card ' + (x[2] || '') + '"><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('') + '</div>';
    if (c.total !== b.rows.length) h += '<p class="status bad">원본 건수와 검사 건수가 달라요(' + b.rows.length + ' / ' + c.total + ').</p>';
    else h += '<p class="status ok">원본에서 읽은 ' + b.rows.length + '건을 모두 검사했어요(빈 줄 ' + b.skipped.empty + ' · 합계 줄 ' + b.skipped.summary + ' · 중간 제목 줄 ' + b.skipped.header + ' 제외).</p>';
    h += summaryHtml(sm);
    // 미리보기
    var list = rep.rows.map(function(r, i){ return { r: r, i: i }; }).filter(function(x){
      return S.filter === 'all' || (S.filter === 'problem' ? x.r.st !== 'new' && x.r.st !== 'same' || x.r.warns.length : x.r.st === S.filter);
    });
    h += '<div class="imp-row"><label>보기 <select data-act="filter">' + [['problem', '문제 있는 줄'], ['all', '전체'], ['new', '새로 등록'], ['same', '같은 자료'], ['conflict', '내용 다름'], ['error', '오류']].map(function(x){
      return '<option value="' + x[0] + '"' + (S.filter === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label><span class="muted">' + list.length + '줄</span></div>';
    var cols = t.preview;
    h += '<div class="table-wrap imp-scroll"><table class="imp-prev"><thead><tr><th>결과</th><th>원본 위치</th>' + cols.map(function(k){ return '<th>' + esc(fieldOf(k)[1]) + '</th>'; }).join('') + '<th>안내</th></tr></thead><tbody>' +
      list.slice(0, S.shown).map(function(x){
        var src = b.rows[x.i], r = x.r;
        var note = [].concat(r.errs, r.diff.length ? ['다른 칸: ' + r.diff.join(', ')] : [], r.warns, r.dupOf && r.dupOf.length ? ['중복 후보: ' + r.dupOf.join(', ')] : []);
        return '<tr class="st-' + r.st + '"><td><span class="chip st-' + r.st + '">' + ST_LABEL[r.st] + '</span></td><td class="small">' + esc(src._src) + '</td>' +
          cols.map(function(k){ var v = r.fix && r.fix[fieldOf(k)[1]] !== undefined ? r.fix[fieldOf(k)[1]] : src[k]; return '<td>' + esc(String(v === undefined ? '' : v).slice(0, 40)) + '</td>'; }).join('') +
          '<td class="small">' + esc(note.join(' / ')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    if (list.length > S.shown) h += '<div class="imp-row"><button class="ghost" type="button" data-act="more">더 보기 (' + (list.length - S.shown) + '줄 남음)</button></div>';
    h += '<div class="imp-row imp-apply"><button class="btn" type="button" data-act="apply"' + (!c.new || S.busy ? ' disabled' : '') + '>' + (S.busy === 'apply' ? '등록 중…' : '6. 확인했어요 — 새 자료 ' + c.new + '건 등록') + '</button>' +
      '<span class="muted small">같은 자료·내용이 다른 자료·오류 줄은 등록하지 않아요. 내용이 다른 자료는 사건관리 화면에서 직접 확인해 고쳐 주세요.</span></div></section>';
    return h;
  }
  function tbl(head, rows){ return rows.length ? '<div class="table-wrap"><table><thead><tr>' + head.map(function(x){ return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function(r){ return '<tr>' + r.map(function(v, i){ return '<td' + (typeof v === 'number' && i ? ' class="num"' : '') + '>' + esc(typeof v === 'number' ? v.toLocaleString('ko-KR') : String(v)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : ''; }
  function summaryHtml(sm){
    var h = '<div class="imp-sum">';
    if (S.target === 'cases') {
      h += '<h3>직원별 수임·수행 건수 (원본 기준, 오류 줄 제외)</h3>' + tbl(['직원', '직원 고유번호', '수임', '수행'], sm.byStaff.map(function(s){ return [s.name, s.code || '(연결 안 됨)', s.owner, s.performer]; }));
      h += '<p>성공보수 합계: <b>' + sm.feeSum.toLocaleString('ko-KR') + '원</b>' + (sm.feeBad ? ' · 숫자가 아닌 성공보수 ' + sm.feeBad + '건(원본 그대로 저장)' : '') + ' · 시스템에 이미 있는 사건 ' + sm.existingTotal + '건</p>';
      var uk = Object.keys(sm.unknownStaff || {});
      if (uk.length) h += '<p class="status bad">직원 목록에 없는 이름 ' + uk.length + '명: ' + esc(uk.map(function(k){ return k + '(' + sm.unknownStaff[k] + ')'; }).join(', ')) + ' — 먼저 「직원」을 가져오거나 업무 설정에서 등록한 뒤 다시 검사하면 직원 고유번호로 연결돼요.</p>';
      var so = Object.keys(sm.statusOdd || {});
      if (so.length) h += '<p class="status bad">시스템 진행상황 목록에 없는 값: ' + esc(so.map(function(k){ return k + '(' + sm.statusOdd[k] + ')'; }).join(', ')) + ' — 원본 그대로 저장해요.</p>';
      if (sm.contractByMonth.length) h += '<details><summary>월별 수임 건수(수임일자 기준)</summary>' + tbl(['월', '건수'], sm.contractByMonth) + '</details>';
    } else if (S.target === 'clients') {
      h += '<h3>직원별 영업처 건수(새로 등록할 것)</h3>' + tbl(['영업담당자', '건수'], sm.perStaff) + '<p>중복 후보로 표시할 영업처: <b>' + sm.dupCount + '건</b>(지우지 않음) · 시스템에 이미 있는 영업처 ' + sm.existingTotal + '건</p>';
    } else if (S.target === 'acts') {
      h += '<details open><summary>월별·직원별 활동 건수</summary>' + tbl(['월', '직원', '건수'], sm.byMonthStaff) + '</details>' + tbl(['활동 유형', '건수'], Object.keys(sm.byType).map(function(k){ return [k, sm.byType[k]]; }));
    } else if (S.target === 'expenses') {
      h += '<p>결의서 <b>' + sm.sheets + '장</b> · 영수증 연결 ' + sm.evidenceLinked + '개' + (sm.evidenceUnlinked ? ' · <span class="bad">연결할 결의서를 못 찾은 영수증 ' + sm.evidenceUnlinked + '개</span>' : '') + ' · 영수증 없는 결의서 ' + sm.noEvidence + '장</p>';
      h += '<h3>월별 지출 합계</h3>' + tbl(['월', '합계(원)'], sm.byMonth) + '<h3>직원별 지출 합계</h3>' + tbl(['작성자', '합계(원)'], sm.byStaff) +
        '<h3>결제수단별</h3>' + tbl(['결제수단', '합계(원)'], Object.keys(sm.byMethod).map(function(k){ return [k, sm.byMethod[k]]; })) + '<p class="muted small">법인카드는 「법인부담」으로, 그 밖의 결제수단은 개인이 돌려받을 비용으로 구분해 저장해요(이중 지급 방지).</p>';
    }
    return h + '</div>';
  }
  function reportXlsx(){
    var rep = S.report, b = S.built, t = T(), c = rep.summary.counts, sm = rep.summary;
    var sum = [['항목', '값'], ['대상', t.label], ['원본', S.tabs.map(function(x){ return x.label; }).join(', ')], ['검사 시각', new Date().toLocaleString('ko-KR')],
      ['원본 줄', b.rows.length + b.skipped.empty + b.skipped.summary + b.skipped.header], ['빈 줄 제외', b.skipped.empty], ['합계 줄 제외', b.skipped.summary], ['중간 제목 줄 제외', b.skipped.header], ['검사한 줄', c.total],
      ['새로 등록', c.new], ['같은 자료(건너뜀)', c.same], ['내용 다름(검토 필요)', c.conflict], ['오류', c.error], ['경고 있는 줄', c.warn]];
    if (S.target === 'cases') sum.push(['성공보수 합계(원)', sm.feeSum], ['숫자가 아닌 성공보수', sm.feeBad]);
    var cols = t.preview;
    var prob = [['결과', '원본 위치'].concat(cols.map(function(k){ return fieldOf(k)[1]; }), ['오류', '다른 칸', '경고'])].concat(rep.rows.map(function(r, i){ return { r: r, i: i }; }).filter(function(x){ return x.r.st !== 'new' && x.r.st !== 'same' || x.r.warns.length; }).map(function(x){
      return [ST_LABEL[x.r.st], b.rows[x.i]._src].concat(cols.map(function(k){ return String(b.rows[x.i][k] || ''); }), [x.r.errs.join(' / '), x.r.diff.join(', '), x.r.warns.join(' / ')]); }));
    var sheets = [{ name: '요약', rows: sum }, { name: '문제 자료', rows: prob }];
    if (S.target === 'cases') sheets.push({ name: '직원별', rows: [['직원', '고유번호', '수임', '수행']].concat(sm.byStaff.map(function(s){ return [s.name, s.code, s.owner, s.performer]; })) });
    if (S.target === 'expenses') sheets.push({ name: '월별 지출', rows: [['월', '합계']].concat(sm.byMonth) }, { name: '직원별 지출', rows: [['작성자', '합계']].concat(sm.byStaff) });
    if (S.target === 'clients') sheets.push({ name: '직원별 영업처', rows: [['영업담당자', '건수']].concat(sm.perStaff) });
    TaeXlsx.download('가져오기검사_' + t.label + '_' + new Date().toISOString().slice(0, 10) + '.xlsx', sheets);
  }

  // ===== 기록 · 되돌리기 =====
  async function loadBatches(){
    try { S.batches = (await api('import.batches')).batches; } catch (e) { S.batches = { error: e.message }; }
    var el = $('impBatches'); if (el) el.outerHTML = batchesHtml();
  }
  var TLABEL = {}; ORDER.forEach(function(k){ TLABEL[k] = TARGETS[k].label; });
  function batchesHtml(){
    var b = S.batches, h = '<section class="panel" id="impBatches"><div class="panel-head"><div><h2>가져오기 기록</h2><p>되돌리면 그 작업으로 등록된 줄만 지워요. 가져온 뒤 직접 고친 줄은 지우지 않고 남겨요.</p></div></div>';
    if (!b) return h + '<p class="muted">불러오는 중…</p></section>';
    if (b.error) return h + '<div class="status bad">' + esc(/알 수 없는 요청/.test(b.error) ? '서버(Code.gs)를 새 버전으로 바꾸고 배포해야 데이터 가져오기를 쓸 수 있어요.' : b.error) + '</div></section>';
    if (!b.length) return h + '<p class="none">아직 가져온 기록이 없어요.</p></section>';
    return h + '<div class="table-wrap"><table><thead><tr><th>일시</th><th>대상</th><th>원본</th><th>원본 줄</th><th>등록</th><th>건너뜀</th><th>검토</th><th>오류</th><th>상태</th><th></th></tr></thead><tbody>' + b.map(function(x){
      return '<tr><td>' + esc(x.at) + '<div class="muted small">' + esc(x.id) + ' · ' + esc(x.by) + '</div></td><td>' + esc(TLABEL[x.target] || x.target) + '</td><td>' + esc(x.kind) + ' ' + esc(x.name) + '</td><td class="num">' + esc(x.total) + '</td><td class="num">' + esc(x.added) +
        '</td><td class="num">' + esc(x.same) + '</td><td class="num">' + esc(x.conflict) + '</td><td class="num">' + esc(x.error) + '</td><td>' + esc(x.status) + (x.status === '되돌림' ? '<div class="muted small">' + esc(x.rolledAt) + ' · 지움 ' + esc(x.removed) + (Number(x.kept) ? ' · 남김 ' + esc(x.kept) : '') + '</div>' : '') +
        '</td><td>' + (x.status === '완료' && Number(x.added) ? '<button class="ghost" type="button" data-rollback="' + esc(x.id) + '">되돌리기</button>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div></section>';
  }

  // ===== 개별사건 진행현황 비교 =====
  function compareHtml(){
    var c = S.cmp, h = '<section class="panel"><div class="panel-head"><div><h2>개별사건 진행현황과 비교</h2><p>직원별 개별사건 시트(탭 이름 = 직원 이름)의 연번 목록과 시스템의 「내 사건」(수임·수행) 목록이 같은지 확인해요. 연번만 비교하고 아무것도 쓰지 않아요.</p></div></div>';
    h += '<div class="imp-row"><input id="impCmpUrl" type="url" placeholder="개별사건 진행현황 스프레드시트 주소" value="' + esc(c.url) + '"><button class="btn sm" type="button" data-act="cmp-open">탭 목록 보기</button></div>';
    if (c.info) h += '<div class="imp-tabs">' + c.info.sheets.map(function(sh, i){ return '<label class="imp-tab"><input type="checkbox" data-cmptab="' + i + '"' + (sh._on !== false ? ' checked' : '') + '> ' + esc(sh.name) + '</label>'; }).join('') +
      '<div class="imp-row"><button class="btn sm" type="button" data-act="cmp-run"' + (S.busy === 'cmp' ? ' disabled' : '') + '>' + (S.busy === 'cmp' ? '비교 중…' : '비교하기') + '</button></div></div>';
    if (c.result) h += tbl(['탭(직원)', '시트 건수', '시스템 건수', '결과', '시트에만 있는 연번', '시스템에만 있는 연번'], c.result.map(function(r){
      return [r.name, r.sheet, r.system, r.match ? '일치' : '다름', r.onlySheet.join(', '), r.onlySystem.join(', ')]; }));
    return h + '<div id="impCmpMsg" class="status bad" hidden></div></section>';
  }
  var CASE_NO = /^[A-Za-z]{2,6}\d{2,5}-\d{2}-\d{2,5}$/;
  function nosOf(values){
    var hr = -1, col = -1;
    for (var r = 0; r < Math.min(values.length, 30) && hr < 0; r++) values[r].forEach(function(c, i){ if (hr < 0 && norm(c) === '연번') { hr = r; col = i; } });
    if (col < 0) {   // 제목이 없으면 사건번호 모양이 가장 많은 칸
      var best = 0; (values[0] || []).forEach(function(_, i){ var n = values.filter(function(l){ return CASE_NO.test(String(l[i] || '').trim()); }).length; if (n > best) { best = n; col = i; } });
    }
    if (col < 0) return [];
    return values.slice(hr + 1).map(function(l){ return String(l[col] || '').trim(); }).filter(Boolean).filter(function(v){ return !/^연번$/.test(v); });
  }
  async function runCompare(){
    var c = S.cmp, picked = c.info.sheets.filter(function(sh){ return sh._on !== false; });
    if (!picked.length) return;
    S.busy = 'cmp'; render();
    try {
      var tabs = [];
      for (var i = 0; i < picked.length; i++) {
        var r = await api('import.source.read', { url: c.url, sheet: picked[i].name });
        tabs.push({ name: picked[i].name.replace(/\([^)]*\)|개별|사건|진행|현황|_|-/g, '').trim() || picked[i].name, nos: nosOf(r.values) });
      }
      c.result = (await api('import.compare', { tabs: tabs })).tabs;
    } catch (err) { S.busy = ''; render(); showMsg('impCmpMsg', err.message); return; }
    S.busy = ''; render();
  }

  // ===== 불러오기 =====
  function setTabs(list){
    S.tabs = list.map(function(x){ x.header = guessHeader(x.values); return x; });
    S.report = null; S.built = null;
    if (S.tabs.length) autoMap();
  }
  async function readGs(){
    var picked = S.info.sheets.filter(function(sh){ return sh._on; });
    if (!picked.length) { showMsg('impSrcMsg', '가져올 탭을 골라 주세요.'); return; }
    if (picked.some(function(sh){ return sh.lookup; }) && !confirm('수식으로 만든 조회용 탭이 들어 있어요. 같은 자료가 두 번 들어갈 수 있어요. 그래도 읽을까요?')) return;
    S.busy = 'read'; showMsg('impSrcMsg', '읽는 중…', true);
    try {
      var out = [];
      for (var i = 0; i < picked.length; i++) {
        var r = await api('import.source.read', { url: S.url, sheet: picked[i].name, colors: true });
        out.push({ tab: r.sheet, label: r.sheet, values: r.values, colors: r.colors || null, formulaCols: r.formulaCols, lookup: picked[i].lookup });
        if (r.truncated) alert('「' + r.sheet + '」은(는) 너무 커서 앞 20,000줄·80칸까지만 읽었어요. 나눠서 가져와 주세요.');
      }
      S.evidence = []; setTabs(out);
    } catch (err) { S.busy = ''; showMsg('impSrcMsg', err.message); return; }
    S.busy = ''; render();
  }
  async function readFiles(files){
    var out = [];
    try {
      for (var i = 0; i < files.length; i++) {
        var buf = await files[i].arrayBuffer();
        var sheets = S.srcTab === 'csv' ? TaeXlsxRead.csv(buf) : await TaeXlsxRead.read(buf);
        sheets.forEach(function(sh){ out.push({ tab: sh.name, file: files[i].name, label: (files.length > 1 || sheets.length > 1 ? files[i].name + ' › ' : '') + sh.name, values: sh.values, multi: sheets.length > 1 }); });
      }
    } catch (err) { showMsg('impSrcMsg', err.message); return; }
    if (out.length > 1 && !(S.srcTab === 'xlsx' && files.length > 1)) {
      var names = out.map(function(x, i){ return (i + 1) + '. ' + x.label + ' (' + x.values.length + '줄)'; }).join('\n');
      var ans = prompt('가져올 시트 번호를 쉼표로 적어 주세요(같은 모양의 시트만).\n\n' + names, '1');
      if (ans === null) return;
      var pick = ans.split(/[,\s]+/).map(Number).filter(function(n){ return n >= 1 && n <= out.length; });
      out = pick.map(function(n){ return out[n - 1]; });
    }
    S.evidence = []; setTabs(out); render();
  }
  async function readDrive(){
    var picked = S.drive.files.filter(function(f){ return f._on; });
    var sheets = picked.filter(function(f){ return /spreadsheet|ms-excel|csv/.test(f.mime) || /\.(xlsx|csv)$/i.test(f.name); });
    var ev = picked.filter(function(f){ return /^image\/|pdf$/.test(f.mime); });
    if (!sheets.length) { showMsg('impSrcMsg', '결의서 파일(엑셀·구글 시트)을 1개 이상 골라 주세요.'); return; }
    S.busy = 'read';
    try {
      var out = [];
      for (var i = 0; i < sheets.length; i++) {
        var f = sheets[i]; showMsg('impSrcMsg', '읽는 중… (' + (i + 1) + '/' + sheets.length + ') ' + f.name, true);
        var r = await api('import.drive.read', { id: f.id }), list;
        if (r.kind === 'gsheet') list = r.sheets;
        else { var buf = TaeXlsxRead.b64ToBuf(r.base64); list = /\.csv$/i.test(f.name) ? TaeXlsxRead.csv(buf) : await TaeXlsxRead.read(buf); }
        list = list.filter(function(sh){ return !sh.hidden && sh.values.some(function(l){ return l.some(function(c){ return String(c || '').trim(); }); }); });
        list.forEach(function(sh){ out.push({ tab: sh.name, file: f.name, fileId: f.id, path: f.path, label: (f.path ? f.path + ' / ' : '') + f.name + (list.length > 1 ? ' › ' + sh.name : ''), values: sh.values, multi: list.length > 1 }); });
      }
      S.evidence = ev; setTabs(out);
    } catch (err) { S.busy = ''; showMsg('impSrcMsg', err.message); return; }
    S.busy = ''; render();
  }

  function showMsg(id, text, good){ var el = $(id); if (!el) return; el.textContent = text || ''; el.hidden = !text; el.className = 'status ' + (good ? 'ok' : 'bad'); }

  function bind(root){
    root.addEventListener('change', function(e){
      var t = e.target;
      if (t.name === 'impTarget') { S.target = t.value; S.report = null; if (S.tabs.length) { S.tabs.forEach(function(x){ x.header = guessHeader(x.values); }); autoMap(); } render(); return; }
      if (t.dataset.gstab !== undefined) { S.info.sheets[Number(t.dataset.gstab)]._on = t.checked; return; }
      if (t.dataset.cmptab !== undefined) { S.cmp.info.sheets[Number(t.dataset.cmptab)]._on = t.checked; return; }
      if (t.dataset.dfile !== undefined) { S.drive.files[Number(t.dataset.dfile)]._on = t.checked; return; }
      if (t.dataset.header !== undefined) { var x = S.tabs[Number(t.dataset.header)]; x.header = Math.max(0, Math.min(x.values.length - 1, Number(t.value) - 1)); if (Number(t.dataset.header) === 0) autoMap(); S.report = null; render(); return; }
      if (t.dataset.map !== undefined) {
        var v = t.value, k = t.dataset.map;
        if (!v) delete S.mapping[k];
        else if (v.indexOf('col:') === 0) S.mapping[k] = { type: 'col', header: v.slice(4) };
        else S.mapping[k] = { type: v, value: '' };
        S.report = null; render(); return;
      }
      if (t.dataset.fixed !== undefined) { S.mapping[t.dataset.fixed].value = t.value; S.report = null; return; }
      if (t.id === 'impFile') { if (t.files.length) readFiles(Array.prototype.slice.call(t.files)); return; }
      if (t.dataset.act === 'filter') { S.filter = t.value; S.shown = 100; render(); return; }
      if (t.dataset.act === 'wide') { S.wide = t.checked; S.report = null; render(); return; }
      if (t.dataset.perftab !== undefined) { S.perf.tab = Number(t.dataset.perftab); return; }
    });
    root.addEventListener('input', function(e){
      if (e.target.id === 'impUrl') S.url = e.target.value.trim();
      if (e.target.id === 'impDrive') S.driveUrl = e.target.value.trim();
      if (e.target.id === 'impCmpUrl') S.cmp.url = e.target.value.trim();
      if (e.target.id === 'impPerfUrl') S.perf.url = e.target.value.trim();
      if (e.target.id === 'impDriveQ') S.driveQ = e.target.value;
    });
    root.addEventListener('click', async function(e){
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.srctab) { S.srcTab = b.dataset.srctab; render(); return; }
      if (b.dataset.rollback) {
        var id = b.dataset.rollback;
        if (!confirm('이 가져오기로 등록된 자료를 지울까요?\n(가져온 뒤 직접 고친 줄은 남겨요. 원본 시트는 그대로예요.)')) return;
        b.disabled = true;
        try { var r = await api('import.rollback', { id: id }); alert('되돌렸어요: ' + r.removed + '줄 지움' + (r.kept ? ', 고친 ' + r.kept + '줄은 남김' : '')); if (TAEUI.workDropCaches) TAEUI.workDropCaches(); }
        catch (err) { alert(err.message); }
        loadBatches(); return;
      }
      var act = b.dataset.act;
      if (act === 'gs-open' || act === 'cmp-open') {
        var isCmp = act === 'cmp-open', url = isCmp ? S.cmp.url : S.url;
        if (!url) return;
        b.disabled = true;
        try { var info = await api('import.source.sheets', { url: url }); if (isCmp) { S.cmp.info = info; S.cmp.result = null; info.sheets.forEach(function(sh){ sh._on = !sh.hidden; }); } else S.info = info; render(); }
        catch (err) { b.disabled = false; showMsg(isCmp ? 'impCmpMsg' : 'impSrcMsg', err.message); }
        return;
      }
      if (act === 'gs-read') return readGs();
      if (act === 'drive-open') {
        if (!S.driveUrl) return; b.disabled = true;
        try { S.drive = await api('import.drive.list', { url: S.driveUrl }); render(); } catch (err) { b.disabled = false; showMsg('impSrcMsg', err.message); }
        return;
      }
      if (act === 'drive-pick') {
        var q = String(S.driveQ || '').trim(); if (!q) return;
        var words = q.split(/\s+/);
        S.drive.files.forEach(function(f){ var s = (f.path + '/' + f.name).replace(/\s+/g, ''); if (words.every(function(w){ return s.indexOf(w.replace(/\s+/g, '')) >= 0; })) f._on = true; });
        render(); return;
      }
      if (act === 'drive-read') return readDrive();
      if (act === 'check') return runCheck();
      if (act === 'apply') return runApply();
      if (act === 'more') { S.shown += 200; render(); return; }
      if (act === 'report-xlsx') return reportXlsx();
      if (act === 'cmp-run') return runCompare();
      if (act === 'perf-open') {
        if (!S.perf.url) return; b.disabled = true;
        try { S.perf.info = await api('import.source.sheets', { url: S.perf.url }); S.perf.result = null; S.perf.tab = S.perf.info.sheets.findIndex(function(sh){ return /성과/.test(sh.name); }); render(); }
        catch (err) { b.disabled = false; showMsg('impPerfMsg', err.message); }
        return;
      }
      if (act === 'perf-run') return runPerf();
      if (act === 'auto-check') return autoCheck();
      if (act === 'auto-apply') return autoApply();
      if (act === 'auto-xlsx') return autoXlsx();
      if (b.dataset.autodetail !== undefined) {   // 그 단계를 아래 「하나씩 가져오기」에 펼쳐 줄별 결과를 보여 줌
        var st = S.auto.steps[Number(b.dataset.autodetail)];
        S.target = st.target; S.tabs = st.tabs; S.mapping = st.mapping; S.built = st.built; S.report = st.report; S.evidenceLinked = st.ev; S.wide = true; S.filter = 'problem'; S.shown = 100;
        render(); var el = $('impReport'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    });
  }

  // ===== 전체 자동 이전 =====
  var AUTO_SRC = [['cases', '전체사건 진행현황', 'https://docs.google.com/spreadsheets/d/…'], ['personal', '개별사건 진행현황', 'https://docs.google.com/spreadsheets/d/…'],
                  ['clients', '명단 총괄', 'https://docs.google.com/spreadsheets/d/…'], ['sales', '영업 보고', 'https://docs.google.com/spreadsheets/d/…'], ['expense', '지출결의서 드라이브 폴더(선택)', 'https://drive.google.com/drive/folders/…']];
  var AUTO_STEPS = [
    { target: 'staff', src: 'cases', title: '직원', pick: function(n){ return /고유번호/.test(n); } },
    { target: 'cases', src: 'cases', title: '사건', pick: function(n){ return /사건총괄/.test(n); } },
    { target: 'clients', src: 'clients', title: '영업처', pick: function(n){ return /\(\s*[A-Za-z]{2,6}\d{2,5}\s*\)\s*$/.test(n); } },
    { target: 'acts', src: 'sales', title: '영업활동', pick: function(n){ return !/미러/.test(n) && !!monthIn(n); } },
    { target: 'mvp', src: 'sales', title: '영업 MVP', pick: function(n){ return !/미러/.test(n) && !!monthIn(n); } },
    { target: 'expenses', src: 'expense', title: '지출결의서(2026년 11·12월)', drive: true }
  ];
  function autoHtml(){
    var a = S.auto, cfg = a.config || {}, h = '<section class="panel imp-auto" id="impAuto"><div class="panel-head"><div><h2>전체 자동 이전 (추천)</h2><p>원본 주소를 넣고 「전체 검사」를 누르면 직원 → 사건 → 영업처 → 영업활동·MVP → 지출결의서를 정해진 칸 맞추기로 한 번에 검사해요. 결과를 확인하고 「전체 등록」을 누르면 같은 순서로 등록한 뒤, 개별사건·월별 성과 총계와 자동으로 비교해요.</p></div></div>';
    if (!a.config) return h + '<p class="muted">불러오는 중…</p></section>';
    h += '<div class="imp-srcgrid">' + AUTO_SRC.map(function(x){ return '<label>' + esc(x[1]) + '<input type="url" data-autosrc="' + x[0] + '" placeholder="' + esc(x[2]) + '" value="' + esc(cfg[x[0]] || '') + '"></label>'; }).join('') + '</div>';
    h += '<p class="muted small">주소는 서버 설정에만 저장돼요(프로그램 코드·깃허브에는 들어가지 않음).</p>';
    h += '<div class="imp-row"><button class="btn" type="button" data-act="auto-check"' + (S.busy ? ' disabled' : '') + '>' + (S.busy === 'auto-check' ? '전체 검사 중…' : '전체 검사(아직 등록 안 함)') + '</button><span id="impAutoProg" class="muted"></span></div>';
    if (a.steps) {
      var tot = 0;
      h += '<div class="table-wrap"><table><thead><tr><th>단계</th><th>원본</th><th>읽은 건수</th><th>새로 등록</th><th>같은 자료</th><th>내용 다름</th><th>오류</th><th>경고</th><th>확인할 내용</th><th></th></tr></thead><tbody>' + a.steps.map(function(st, i){
        if (st.error) return '<tr><td>' + esc(st.title) + '</td><td colspan="8" class="bad">' + esc(st.error) + '</td><td></td></tr>';
        var c = st.report.summary.counts; tot += c.new;
        return '<tr><td><b>' + esc(st.title) + '</b></td><td class="small">' + esc(st.labels.join(', ')) + '</td><td class="num">' + c.total + '</td><td class="num"><b>' + c.new + '</b></td><td class="num">' + c.same + '</td><td class="num">' + c.conflict + '</td><td class="num' + (c.error ? ' bad' : '') + '">' + c.error + '</td><td class="num">' + c.warn + '</td><td class="small">' + esc(autoNote(st)) + '</td>' +
          '<td><button class="ghost" type="button" data-autodetail="' + i + '">자세히</button></td></tr>';
      }).join('') + '</tbody></table></div>';
      h += '<div class="imp-row"><button class="ghost" type="button" data-act="auto-xlsx">전체 검사 보고서 엑셀</button>' +
        '<button class="btn" type="button" data-act="auto-apply"' + (!tot || S.busy ? ' disabled' : '') + '>' + (S.busy === 'auto-apply' ? '등록 중…' : '확인했어요 — 새 자료 ' + tot + '건 전체 등록') + '</button>' +
        '<span class="muted small">「자세히」를 누르면 아래에 줄별 결과가 나와요. 문제가 있는 단계가 있으면 원본을 고친 뒤 다시 검사하세요.</span></div>';
    }
    if (a.after) {
      h += '<h3>등록 결과</h3>' + tbl(['단계', '등록', '가져오기 ID'], a.after.applied.map(function(x){ return [x.title, x.added, x.batch || x.error || '']; }));
      if (a.after.cmp) h += '<h3>개별사건 진행현황과 비교</h3>' + tbl(['탭(직원)', '시트 건수', '시스템 건수', '결과', '시트에만 있는 연번', '시스템에만 있는 연번'], a.after.cmp.map(function(r){ return [r.name, r.sheet, r.system, r.match ? '일치' : '다름', r.onlySheet.join(', '), r.onlySystem.join(', ')]; }));
      if (a.after.perf) { var bad = a.after.perf.filter(function(r){ return !r.ok; }); h += '<h3>월별 성과 총계와 비교</h3><p class="status ' + (bad.length ? 'bad' : 'ok') + '">' + a.after.perf.length + '칸 비교 · 일치 ' + (a.after.perf.length - bad.length) + ' · 다름 ' + bad.length + '</p>' + (bad.length ? tbl(['표', '직원', '기간', '원본', '시스템'], bad.map(function(r){ return [r.section, r.name, r.label, r.sheet, r.system]; })) : ''); }
      if (a.after.errors && a.after.errors.length) h += '<p class="status bad">' + esc(a.after.errors.join(' / ')) + '</p>';
    }
    return h + '<div id="impAutoMsg" class="status bad" hidden></div></section>';
  }
  function autoNote(st){
    var sm = st.report.summary, n = [];
    if (st.target === 'cases') { n.push('성공보수 합계 ' + sm.feeSum.toLocaleString('ko-KR') + '원'); var uk = Object.keys(sm.unknownStaff || {}); if (uk.length) n.push('직원 목록에 없는 이름: ' + uk.join(', ')); }
    if (st.target === 'staff') { n.push('직급은 등록 뒤 업무 설정에서 지정'); if (st.built.filled) n.push('이름이 빈 직원을 다른 원본의 탭 이름으로 채움: ' + st.built.filled.join(', ')); if (sm.counts.conflict) n.push('「내용 다름」은 시스템에 이미 있는 직원 — 기존 정보 유지'); }
    if (st.target === 'clients') n.push('중복 후보 ' + sm.dupCount + '건(지우지 않음)');
    if (st.target === 'acts') n.push('유형별 ' + Object.keys(sm.byType).map(function(k){ return k + ' ' + sm.byType[k]; }).join(', '));
    if (st.target === 'expenses') n.push('결의서 ' + sm.sheets + '장 · 영수증 연결 ' + sm.evidenceLinked + '개' + (sm.evidenceUnlinked ? ' · 미연결 ' + sm.evidenceUnlinked : ''));
    if (st.skipped) n.push('빈 줄·합계·제목 반복 ' + st.skipped + '줄 제외');
    if (st.built.skipped.noCompany) n.push('업체명 없이 담당자·전화번호만 있는 ' + st.built.skipped.noCompany + '줄은 「(업체명 미기재)」로 등록');
    if (st.built.skipped.evidence) n.push('영수증 칸 제목 ' + st.built.skipped.evidence + '줄 제외(영수증 그림은 원본 결의서 파일 링크로 연결)');
    var fx = (st.tabs || []).filter(function(x){ return (x.formulaCols || []).some(function(c){ return c.fns && c.fns.length; }); }).length;
    if (fx) n.push('수식으로 채운 칸이 있는 탭 ' + fx + '개(보이는 값으로 읽음)');
    return n.join(' · ');
  }
  function snap(){ return { target: S.target, tabs: S.tabs, mapping: S.mapping, report: S.report, built: S.built, evidence: S.evidence, evidenceLinked: S.evidenceLinked, wide: S.wide }; }
  function restore(x){ Object.keys(x).forEach(function(k){ S[k] = x[k]; }); }
  var infoCache = {};
  async function sheetsOf(url){ return infoCache[url] || (infoCache[url] = await api('import.source.sheets', { url: url })); }
  async function autoReadTabs(st, url){
    if (st.drive) {
      var d = await api('import.drive.list', { url: url });
      var inMonth = function(f){ return /2026\D{0,4}1[12]\s*월|2026[.\-_ ]?1[12](?!\d)|26[.\-_ ]\s*1[12](?!\d)/.test((f.path || '') + '/' + f.name); };
      var files = d.files.filter(inMonth);
      var sheets = files.filter(function(f){ return /spreadsheet|ms-excel|csv/.test(f.mime) || /\.(xlsx|csv)$/i.test(f.name); }), ev = files.filter(function(f){ return /^image\/|pdf$/.test(f.mime); });
      if (!sheets.length) throw new Error('폴더에서 2026년 11·12월 결의서 파일(엑셀·구글 시트)을 찾지 못했어요. 아래 「하나씩 가져오기 → 드라이브 폴더」에서 직접 골라 주세요.');
      var out = [];
      for (var i = 0; i < sheets.length; i++) {
        var f = sheets[i], r = await api('import.drive.read', { id: f.id }), list;
        if (r.kind === 'gsheet') list = r.sheets; else { var buf = TaeXlsxRead.b64ToBuf(r.base64); list = /\.csv$/i.test(f.name) ? TaeXlsxRead.csv(buf) : await TaeXlsxRead.read(buf); }
        list = list.filter(function(sh){ return !sh.hidden && sh.values.some(function(l){ return l.some(function(c){ return String(c || '').trim(); }); }); });
        list.forEach(function(sh){ out.push({ tab: sh.name, file: f.name, fileId: f.id, path: f.path, label: (f.path ? f.path + ' / ' : '') + f.name + (list.length > 1 ? ' › ' + sh.name : ''), values: sh.values, multi: list.length > 1 }); });
      }
      return { tabs: out, evidence: ev };
    }
    // 탭 이름으로 고름(수식이 일부 들어 있어도 원본 탭이면 가져옴 — 계산 칸은 화면에 보이는 값 그대로 읽음)
    var info = await sheetsOf(url), picked = info.sheets.filter(function(sh){ return st.pick(sh.name) && !sh.hidden; });
    if (!picked.length) throw new Error('「' + info.title + '」에서 ' + st.title + ' 탭을 찾지 못했어요.');
    var tabs = [];
    for (var k = 0; k < picked.length; k++) {
      var rr = await api('import.source.read', { url: url, sheet: picked[k].name, colors: true });
      tabs.push({ tab: rr.sheet, label: rr.sheet, values: rr.values, colors: rr.colors || null, formulaCols: rr.formulaCols });
    }
    return { tabs: tabs, evidence: [] };
  }
  async function autoCheck(){
    var cfg = {}; document.querySelectorAll('[data-autosrc]').forEach(function(i){ cfg[i.dataset.autosrc] = i.value.trim(); });
    if (!cfg.cases) { showMsg('impAutoMsg', '전체사건 진행현황 주소를 넣어 주세요.'); return; }
    var keep = snap();
    S.busy = 'auto-check'; S.auto.config = cfg; S.auto.steps = null; S.auto.after = null; render();
    try { await api('import.config.save', { config: cfg }); } catch (err) { S.busy = ''; render(); showMsg('impAutoMsg', err.message); return; }
    infoCache = {};
    var steps = [], extraStaff = [], reads = [], hints = {};
    for (var j = 0; j < AUTO_STEPS.length; j++) {   // 먼저 모두 읽기(직원 이름이 빈 경우 다른 원본의 탭 이름 「조수정(TAE007)」으로 채우기 위해)
      var sj = AUTO_STEPS[j], pj = $('impAutoProg'); if (pj) pj.textContent = (j + 1) + '/' + AUTO_STEPS.length + ' ' + sj.title + ' 읽는 중…';
      if (!cfg[sj.src]) { reads.push({ error: '원본 주소가 비어 있어 건너뜀' }); continue; }
      try { var g = await autoReadTabs(sj, cfg[sj.src]); reads.push({ got: g }); g.tabs.forEach(function(x){ var m = String(x.tab || '').match(/([가-힣]{2,5})\s*\(\s*([A-Za-z]{2,6}\d{2,5})\s*\)\s*$/); if (m) hints[m[2].toUpperCase()] = m[1]; }); }
      catch (err) { reads.push({ error: err.message }); }
    }
    for (var i = 0; i < AUTO_STEPS.length; i++) {
      var st = AUTO_STEPS[i], res = { target: st.target, title: st.title, labels: [] };
      var prog = $('impAutoProg'); if (prog) prog.textContent = (i + 1) + '/' + AUTO_STEPS.length + ' ' + st.title + ' 검사 중…';
      if (reads[i].error) { res.error = reads[i].error; steps.push(res); continue; }
      try {
        var got = reads[i].got;
        S.target = st.target; S.wide = true; S.evidence = got.evidence;
        S.tabs = got.tabs.map(function(x){ x.header = guessHeader(x.values); return x; });
        autoMap(true);
        var missing = T().fields.filter(function(f){ return f[3] && f[3].req && !S.mapping[f[0]]; });
        if (missing.length && !S.tabs.some(isWide)) throw new Error('칸을 자동으로 맞추지 못했어요: ' + missing.map(function(f){ return f[1]; }).join(', '));
        var b = build(), ev = linkEvidence();
        if (!b.rows.length) throw new Error('가져올 줄이 없어요.');
        if (st.target === 'staff') b.rows.forEach(function(o){ var code = String(o.code || '').trim().toUpperCase(); if (!String(o.name || '').trim() && hints[code]) { o.name = hints[code]; (b.filled = b.filled || []).push(code + ' ' + hints[code]); } });
        var rep = await api('import.check', { target: st.target, rows: b.rows.map(strip), evidence: ev, extraStaff: extraStaff });
        res.built = b; res.ev = ev; res.report = rep; res.mapping = S.mapping; res.tabs = S.tabs; res.labels = S.tabs.map(function(x){ return x.label; });
        res.skipped = b.skipped.empty + b.skipped.summary + b.skipped.header;
        if (st.target === 'staff') extraStaff = b.rows.map(function(o){ return { code: o.code, name: o.name }; });
      } catch (err) { res.error = err.message; }
      steps.push(res);
    }
    restore(keep);
    S.auto.steps = steps; S.busy = ''; render();
  }
  async function autoApply(){
    var steps = S.auto.steps.filter(function(st){ return !st.error && st.report.summary.counts.new; });
    var text = '아래 자료를 차례대로 등록할까요?\n\n' + steps.map(function(st){ return '· ' + st.title + ' ' + st.report.summary.counts.new + '건'; }).join('\n') +
      '\n\n같은 자료·내용이 다른 자료·오류 줄은 등록하지 않아요. 원본은 바뀌지 않고, 단계마다 「가져오기 기록」에서 되돌릴 수 있어요.';
    if (!confirm(text)) return;
    S.busy = 'auto-apply'; render();
    var applied = [], errors = [];
    for (var i = 0; i < steps.length; i++) {
      var st = steps[i], prog = $('impAutoProg'); if (prog) prog.textContent = st.title + ' 등록 중…';
      try {
        var r = await api('import.apply', { target: st.target, rows: st.built.rows.map(strip), evidence: st.ev, expect: { new: st.report.summary.counts.new },
          source: { kind: st.target === 'expenses' ? '드라이브' : '구글시트', name: st.labels.join(', ').slice(0, 200), where: '전체 자동 이전' } });
        applied.push({ title: st.title, added: r.added, batch: r.batch });
      } catch (err) { applied.push({ title: st.title, added: 0, error: err.message }); errors.push(st.title + ': ' + err.message); if (st.target === 'staff' || st.target === 'cases') break; }
    }
    var after = { applied: applied, errors: errors };
    try {
      var cfg = S.auto.config;
      if (cfg.personal) {
        var info = await sheetsOf(cfg.personal), tabs = [];
        for (var k = 0; k < info.sheets.length; k++) { if (info.sheets[k].hidden) continue; var rr = await api('import.source.read', { url: cfg.personal, sheet: info.sheets[k].name }); tabs.push({ name: info.sheets[k].name.replace(/\([^)]*\)|개별|사건|진행|현황|_|-/g, '').trim() || info.sheets[k].name, nos: nosOf(rr.values) }); }
        after.cmp = (await api('import.compare', { tabs: tabs })).tabs;
      }
      var ci = await sheetsOf(cfg.cases), pt = ci.sheets.findIndex(function(sh){ return /성과/.test(sh.name); });
      if (pt >= 0) { S.perf = { url: cfg.cases, info: ci, tab: pt, result: null }; await runPerf(true); after.perf = S.perf.result; }
    } catch (err) { errors.push('비교: ' + err.message); }
    if (TAEUI.workDropCaches) TAEUI.workDropCaches();
    S.auto.after = after; S.auto.steps = null; S.busy = ''; render(); loadBatches();
  }
  function autoXlsx(){
    var sheets = [{ name: '요약', rows: [['단계', '원본', '읽은 건수', '새로 등록', '같은 자료', '내용 다름', '오류', '경고', '확인할 내용']].concat(S.auto.steps.map(function(st){
      if (st.error) return [st.title, '', '', '', '', '', '', '', st.error];
      var c = st.report.summary.counts; return [st.title, st.labels.join(', '), c.total, c.new, c.same, c.conflict, c.error, c.warn, autoNote(st)]; })) }];
    S.auto.steps.forEach(function(st){
      if (st.error) return;
      var cols = TARGETS[st.target].preview, f = function(k){ return TARGETS[st.target].fields.filter(function(x){ return x[0] === k; })[0][1]; };
      var rows = [['결과', '원본 위치'].concat(cols.map(f), ['오류', '다른 칸', '경고'])].concat(st.report.rows.map(function(r, i){ return { r: r, i: i }; }).filter(function(x){ return x.r.st !== 'new' && x.r.st !== 'same' || x.r.warns.length; }).map(function(x){
        return [ST_LABEL[x.r.st], st.built.rows[x.i]._src].concat(cols.map(function(k){ return String(st.built.rows[x.i][k] || ''); }), [x.r.errs.join(' / '), x.r.diff.join(', '), x.r.warns.join(' / ')]); }));
      sheets.push({ name: (st.title.replace(/[^\w가-힣 ]/g, '') + ' 문제').slice(0, 28), rows: rows });
      if (st.target === 'cases') sheets.push({ name: '사건 직원별', rows: [['직원', '고유번호', '수임', '수행']].concat(st.report.summary.byStaff.map(function(s){ return [s.name, s.code, s.owner, s.performer]; })) });
    });
    TaeXlsx.download('전체검사_' + new Date().toISOString().slice(0, 10) + '.xlsx', sheets);
  }

  // ===== 월별 성과 총계 비교 =====
  function perfHtml(){
    var c = S.perf, h = '<section class="panel"><div class="panel-head"><div><h2>월별 성과 총계와 비교</h2><p>원본 「월별 성과 총계」(성공보수·수임·수행 표)의 숫자를 시스템 사건 자료로 다시 계산한 값과 비교해요. 사건을 가져온 뒤에 확인하세요.</p></div></div>';
    h += '<div class="imp-row"><input id="impPerfUrl" type="url" placeholder="전체사건 진행현황 스프레드시트 주소" value="' + esc(c.url || S.url) + '"><button class="btn sm" type="button" data-act="perf-open">탭 목록 보기</button></div>';
    if (c.info) h += '<div class="imp-tabs">' + c.info.sheets.map(function(sh, i){ return '<label class="imp-tab"><input type="radio" name="impPerfTab" data-perftab="' + i + '"' + (i === c.tab ? ' checked' : '') + '> ' + esc(sh.name) + '</label>'; }).join('') +
      '<div class="imp-row"><button class="btn sm" type="button" data-act="perf-run"' + (S.busy === 'perf' ? ' disabled' : '') + '>' + (S.busy === 'perf' ? '비교 중…' : '비교하기') + '</button></div></div>';
    if (c.result) {
      var bad = c.result.filter(function(r){ return !r.ok; }).length;
      h += '<p class="status ' + (bad ? 'bad' : 'ok') + '">' + c.result.length + '칸 비교 · 일치 ' + (c.result.length - bad) + ' · 다름 ' + bad + '</p>';
      h += tbl(['표', '직원', '기간', '원본', '시스템', '결과'], c.result.map(function(r){ return [r.section, r.name, r.label, r.sheet, r.system, r.ok ? '일치' + (r.basis ? ' (' + r.basis + ')' : '') : '다름']; }));
      h += '<p class="muted small">성공보수는 수임일자·접수일자·종결일자 중 어느 날짜 기준이든 같으면 일치로 봐요. 수임 건수는 수임일자, 수행 건수는 배정일자 기준이에요.</p>';
    }
    return h + '<div id="impPerfMsg" class="status bad" hidden></div></section>';
  }
  function labelMonth(l, year){
    var s = String(l || '').trim(); if (!s) return '';
    var m = s.match(/(20\d{2})\D{1,3}(\d{1,2})/); if (m) return m[1] + '-' + ('0' + Number(m[2])).slice(-2);
    m = s.match(/^(\d{1,2})\s*월$/); if (m && year) return year + '-' + ('0' + Number(m[1])).slice(-2);
    return monthIn(s);
  }
  function money(v){ var d = String(v || '').replace(/[₩,\s원]/g, ''); return /^-?\d+(\.\d+)?$/.test(d) ? Number(d) : null; }
  async function runPerf(quiet){
    var c = S.perf; if (c.tab < 0) { showMsg('impPerfMsg', '비교할 탭을 골라 주세요.'); return; }
    var keepBusy = S.busy;
    if (!quiet) { S.busy = 'perf'; render(); }
    try {
      var url = c.url || S.url, src = await api('import.source.read', { url: url, sheet: c.info.sheets[c.tab].name }), sys = (await api('import.perf')).staff;
      var v = src.values, out = [], sections = [], ownSeen = 0, year = '';
      v.forEach(function(row){ row.forEach(function(x){ var m = String(x).match(/(20\d{2})/); if (m && !year) year = m[1]; }); });
      if (!year) year = String(new Date().getFullYear());
      v.forEach(function(row, r){ var k = row.slice(0, 3).map(function(x){ return String(x).trim(); }).indexOf('수임자') >= 0 ? '수임자' : row.slice(0, 3).map(function(x){ return String(x).trim(); }).indexOf('수행자') >= 0 ? '수행자' : ''; if (k) sections.push({ r: r, who: k, col: row.findIndex(function(x){ return String(x).trim() === k; }) }); });
      sections.forEach(function(sec, si){
        var end = si + 1 < sections.length ? sections[si + 1].r : v.length, rows = v.slice(sec.r + 1, end).filter(function(row){ return String(row[sec.col] || '').trim(); });
        var isFee = rows.some(function(row){ return row.some(function(x){ return /₩|원$/.test(String(x)); }); });
        var kind = isFee ? 'fee' : sec.who === '수행자' ? 'perf' : 'own';
        if (kind === 'own') ownSeen++;
        var labels = v[sec.r].map(function(x, i){ return String(x || '').trim() || String((v[0] || [])[i] || '').trim(); });
        var cols = []; for (var i = sec.col + 1; i < labels.length; i++) if (rows.some(function(row){ return String(row[i] || '').trim(); })) cols.push(i);
        var months = cols.map(function(i){ return labelMonth(labels[i], year); });
        rows.forEach(function(row){
          var name = String(row[sec.col]).replace(/\s+/g, ''), st = sys[name] || {};
          var val = function(k, mon){ return st[k + '|' + mon] || 0; };
          cols.forEach(function(ci, j){
            var sheet = money(row[ci]); if (sheet === null) return;
            var mon = months[j], label = labels[ci] || colName(ci) + '열', sysv, basis = '';
            var monthsKnown = months.filter(Boolean);
            var sum = function(k){ return monthsKnown.reduce(function(a, m){ return a + val(k, m); }, 0); };
            if (kind === 'fee') {
              var cand = mon ? [['수임일자', val('feeC', mon)], ['접수일자', val('feeR', mon)], ['종결일자', val('feeE', mon)]] : [['수임일자', sum('feeC')], ['접수일자', sum('feeR')], ['종결일자', sum('feeE')]];
              var hit = cand.filter(function(x){ return Math.abs(x[1] - sheet) < 1; })[0];
              sysv = hit ? hit[1] : cand[0][1]; basis = hit ? hit[0] + ' 기준' : '';
            } else sysv = mon ? val(kind, mon) : sum(kind);
            out.push({ section: kind === 'fee' ? '성공보수' : kind === 'own' ? '수임 건수' : '수행 건수', name: name, label: mon ? mon : label + '(합계로 봄)', sheet: sheet, system: sysv, ok: Math.abs(sysv - sheet) < 1, basis: basis });
          });
        });
      });
      c.result = out;
      if (quiet) return;
      if (!out.length) { S.busy = ''; render(); showMsg('impPerfMsg', '표에서 「수임자」·「수행자」 제목을 찾지 못했어요. 월별 성과 총계 탭을 골랐는지 확인해 주세요.'); return; }
    } catch (err) { if (quiet) throw err; S.busy = ''; render(); showMsg('impPerfMsg', err.message); return; }
    S.busy = keepBusy === 'perf' ? '' : ''; render();
  }

  window.TaeImport = { open: open, _state: function(){ return S; }, _nosOf: nosOf, _monthIn: monthIn };
})();
