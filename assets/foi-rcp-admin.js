// 관리자: 정보공개 청구 팩스 수신처 관리(구글 시트 '정보공개_팩스수신처')
// 등록 · 수정 · 사용 중지/다시 사용 · 삭제 · 검색 · 부서 분류 필터 · 엑셀 다운로드 · 엑셀 일괄 등록(미리보기 → 신규만 추가)
// 권한은 서버(Code.gs)가 다시 확인합니다 — 직원 계정은 이 화면의 요청이 모두 거부돼요.
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };
  var api = TAEUI.api, esc = TAEUI.esc, CFG = window.TaeDisclosureConfig;
  var ORG = '근로복지공단';
  var XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  // 엑셀 칸 제목 → 항목 (띄어쓰기·괄호는 무시하고 비교)
  var COLS = [
    ['id', '수신처ID', ['수신처id', '수신처고유id', 'id']],
    ['region', '지역본부', ['지역본부']],
    ['org', '기관명', ['기관명', '기관명및지사명', '지사명', '기관명지사명', '기관']],
    ['dept', '담당부서', ['담당부서', '부서', '부서명']],
    ['category', '부서분류', ['부서분류', '분류']],
    ['fax', '팩스번호', ['팩스번호', '수신팩스번호', '팩스']],
    ['head', '제출기관장', ['제출기관장', '제출기관장명칭', '기관장']],
    ['source', '출처', ['출처']],
    ['checked', '최종확인일', ['최종확인일', '확인일']],
    ['verified', '검증여부', ['검증여부', '검증']],
    ['active', '사용여부', ['사용여부', '사용']]
  ];
  var ST_LABEL = { 'new': ['신규', 'on'], dup: ['이미 있음 · 건너뜀', 'off'], idConflict: ['ID 중복', 'warn'], error: ['오류', 'bad'] };

  var items = [], editing = null, importRows = null, importName = '';

  function msg(text){ var el = $('frMsg'); el.textContent = text || ''; el.hidden = !text; }
  function ok(html){ var el = $('frOk'); el.innerHTML = html || ''; el.hidden = !html; }
  function fullName(x){ var o = String(x.org || '').trim(); return o.indexOf(ORG) === 0 ? o : ORG + ' ' + o; }
  function digits(s){ return String(s == null ? '' : s).replace(/\D/g, ''); }
  function fmtFax(v){
    var d = digits(v);
    if (/^02/.test(d)) return d.length > 5 ? d.slice(0,2) + '-' + d.slice(2, d.length - 4) + '-' + d.slice(-4) : d;
    if (/^050/.test(d)) return d.length > 8 ? d.slice(0,4) + '-' + d.slice(4, d.length - 4) + '-' + d.slice(-4) : d;
    return d.length > 7 ? d.slice(0,3) + '-' + d.slice(3, d.length - 4) + '-' + d.slice(-4) : d;
  }
  var FAX_OK = /^(02\d{7,8}|0(3[1-3]|4[1-4]|5[1-5]|6[1-4])\d{7,8}|050\d{8,9}|070\d{8})$/;
  function todayKst(){ return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()); }
  function busy(btn, on, label){
    btn.disabled = on;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || '처리 중…'; }
    else if (btn.dataset.label) btn.textContent = btn.dataset.label;
  }

  // ===== 목록 =====
  async function load(){
    $('frBody').innerHTML = '<tr><td class="none" colspan="8">불러오는 중…</td></tr>';
    try { items = (await api('admin.foiRcp.list')).items || []; draw(); }
    catch(err) {
      var m = /알 수 없는 요청/.test(err.message) ? '서버 프로그램(Apps Script)이 예전 버전이에요. 새 Code.gs 로 바꾸고 새 버전으로 배포해 주세요.' : err.message;
      $('frBody').innerHTML = '<tr><td class="none" colspan="8">' + esc(m) + '</td></tr>';
    }
  }
  function filtered(){
    var q = $('frQ').value.trim().toLowerCase(), cat = $('frCat').value, st = $('frState').value;
    var words = q.split(/\s+/).filter(Boolean);
    return items.filter(function(x){
      if (cat && x.category !== cat) return false;
      if (st === 'usable' && !x.usable) return false;
      if (st === 'unverified' && x.verified) return false;
      if (st === 'off' && x.active) return false;
      if (!words.length) return true;
      var hay = [x.id, x.region, x.org, fullName(x), x.dept, x.faxText, x.head, x.source].join(' ').toLowerCase();
      return words.every(function(w){ var d = digits(w); return (/^[\d-]+$/.test(w) && d.length >= 2) ? x.fax.indexOf(d) >= 0 : hay.indexOf(w) >= 0; });
    });
  }
  function draw(){
    var unv = items.filter(function(x){ return !x.verified; }).length;
    var off = items.filter(function(x){ return x.verified && !x.active; }).length;
    $('frUnverified').hidden = !unv;
    $('frUnverified').innerHTML = unv ? '<strong>미검증 수신처 ' + unv + '곳</strong> — 직원이 고르고 서류(PDF)는 만들 수 있지만 실제 팩스 발송은 안 돼요. 공식 자료로 수신번호와 정보공개 접수 용도를 확인한 뒤 [검증·활성화]를 눌러 출처와 확인일을 적어 주세요. ' +
      '<button type="button" class="ghost sm" id="frShowUnv">미검증만 보기</button>' : '';
    var list = filtered();
    var usable = items.filter(function(x){ return x.usable; }).length, selectable = items.filter(function(x){ return x.selectable !== undefined ? x.selectable : x.usable; }).length;
    $('frCount').textContent = '전체 ' + items.length + '곳 · 직원이 고를 수 있는 곳 ' + selectable + '곳 · 팩스 발송 가능(검증완료) ' + usable + '곳' + (off ? ' · 사용 중지 ' + off + '곳' : '') + (list.length !== items.length ? ' · 지금 보이는 ' + list.length + '곳' : '');
    if (!list.length) { $('frBody').innerHTML = '<tr><td class="none" colspan="8">' + (items.length ? '조건에 맞는 수신처가 없어요.' : '등록된 수신처가 없어요. [+ 수신처 등록]이나 [엑셀 일괄 등록]으로 추가해 주세요.') + '</td></tr>'; return; }
    $('frBody').innerHTML = list.map(function(x){
      return '<tr data-id="' + esc(x.id) + '" class="' + ((x.selectable !== undefined ? x.selectable : x.usable) ? '' : 'dim') + '">' +
        '<td><code class="fr-id">' + esc(x.id) + '</code></td>' +
        '<td><b>' + esc(x.org) + '</b>' + (x.region && x.region !== x.org ? '<span class="sub">' + esc(x.region) + '</span>' : '') + '</td>' +
        '<td>' + esc(x.dept) + (x.dept !== x.category ? '<span class="sub">' + esc(x.category) + '</span>' : '') + '</td>' +
        '<td class="num">' + esc(x.faxText) + '</td><td class="fr-wrap">' + esc(x.head) + '</td>' +
        '<td class="fr-wrap">' + esc(x.source || '—') + (x.checked ? '<span class="sub">' + esc(x.checked) + '</span>' : '') + '</td>' +
        '<td><span class="pill ' + (x.verified ? 'on' : 'warn') + '">' + (x.verified ? '검증완료' : '미검증') + '</span> ' +
          '<span class="pill ' + (x.active ? 'on' : 'off') + '">' + (x.active ? '사용' : '중지') + '</span></td>' +
        '<td><div class="fr-row-acts">' +
          (x.verified ? '' : '<button type="button" class="ghost sm strong" data-act="verify">검증·활성화</button>') +
          '<button type="button" class="ghost sm" data-act="edit">수정</button>' +
          '<button type="button" class="ghost sm' + (x.active ? ' danger' : '') + '" data-act="active">' + (x.active ? '사용 중지' : '다시 사용') + '</button>' +
          '<button type="button" class="ghost sm danger" data-act="delete">삭제</button></div></td></tr>';
    }).join('');
  }
  ['frQ', 'frCat', 'frState'].forEach(function(id){ $(id).addEventListener('input', draw); $(id).addEventListener('change', draw); });
  $('frUnverified').addEventListener('click', function(e){ if (e.target.id === 'frShowUnv') { $('frState').value = 'unverified'; draw(); } });
  $('frReload').addEventListener('click', function(){ msg(''); ok(''); load(); });

  // 위험한 버튼은 두 번 눌러 실행
  var pending = null;
  $('frBody').addEventListener('click', async function(e){
    var btn = e.target.closest('button[data-act]'); if (!btn) return;
    var id = btn.closest('tr').dataset.id, act = btn.dataset.act;
    var x = items.filter(function(i){ return i.id === id; })[0]; if (!x) return;
    if (act === 'edit' || act === 'verify') { openForm(x, act === 'verify'); return; }
    var key = id + ':' + act;
    if (pending !== key) {
      pending = key; btn.dataset.orig = btn.textContent; btn.textContent = '한 번 더 누르면 ' + (act === 'delete' ? '삭제' : '실행');
      setTimeout(function(){ if (pending === key) { pending = null; if (btn.isConnected) btn.textContent = btn.dataset.orig; } }, 3000);
      return;
    }
    pending = null; msg(''); ok('');
    busy(btn, true);
    try {
      if (act === 'active') {
        await api('admin.foiRcp.setActive', { id: id, active: !x.active });
        ok('<b>' + esc(x.id) + '</b> 을(를) ' + (x.active ? '사용 중지했어요. 직원 화면에서 바로 빠져요.' : '다시 사용으로 바꿨어요.' + (x.verified ? '' : ' (미검증이라 고르고 서류 작성은 되지만 팩스 발송은 검증 후에 돼요)')));
      } else if (act === 'delete') {
        await api('admin.foiRcp.delete', { id: id });
        ok('<b>' + esc(x.id) + '</b> 수신처를 삭제했어요.');
      }
      changed(); await load();
    } catch(err) { msg(err.message); busy(btn, false); }
  });
  function changed(){ if (window.TaeFoiRcp) TaeFoiRcp.clear(); }   // 정보공개 청구 화면이 다음에 새 목록을 불러오게

  // ===== 등록 · 수정 폼 =====
  var F = { id: 'frId', category: 'frCatSel', region: 'frRegion', org: 'frOrg', dept: 'frDept', fax: 'frFax', head: 'frHead', source: 'frSource', checked: 'frChecked', verified: 'frVerified', active: 'frActive' };
  var autoHead = '';
  function suggestHead(org){ org = String(org || '').trim().replace(new RegExp('^' + ORG + '\\s*'), ''); return org ? ORG + ' ' + org + '장' : ''; }
  function openForm(x, verify){
    editing = x || null; msg(''); ok('');
    $('frFormTitle').textContent = x ? (verify ? '검증·활성화 · ' : '수신처 수정 · ') + x.id : '수신처 등록';
    $(F.id).value = x ? x.id : ''; $(F.category).value = x ? x.category : ($('frCat').value || CFG.categories[0]);
    $(F.region).value = x ? x.region : ''; $(F.org).value = x ? x.org : ''; $(F.dept).value = x ? x.dept : '';
    $(F.fax).value = x ? x.faxText : ''; $(F.head).value = x ? x.head : ''; $(F.source).value = x ? x.source : '';
    $(F.checked).value = x && /^\d{4}-\d{2}-\d{2}$/.test(x.checked) ? x.checked : '';
    $(F.verified).value = (x && x.verified) || verify ? '검증완료' : '미검증';
    $(F.active).value = x && !x.active && !verify ? '중지' : '사용';
    if (verify && !$(F.checked).value) $(F.checked).value = todayKst();
    autoHead = x ? '' : $(F.head).value;
    $('frFormMsg').hidden = true;
    $('frImport').hidden = true;
    $('frForm').hidden = false;
    (verify ? $(F.source) : $(F.org)).focus();
    $('frForm').scrollIntoView({ block: 'nearest' });
  }
  $('frNew').addEventListener('click', function(){ openForm(null); });
  $('frCancel').addEventListener('click', function(){ $('frForm').hidden = true; editing = null; });
  $(F.org).addEventListener('input', function(){   // 제출기관장 명칭 자동 제안(직접 고친 뒤에는 그대로 둠)
    var h = $(F.head);
    if (!h.value || h.value === autoHead) { autoHead = suggestHead(this.value); h.value = autoHead; }
  });
  $(F.fax).addEventListener('input', function(e){ e.target.value = fmtFax(e.target.value).slice(0, 14); });
  $(F.fax).addEventListener('blur', function(e){ var d = digits(e.target.value); fieldErr(d && !FAX_OK.test(d) ? '팩스번호 형식을 확인해 주세요. (예: 0505-381-2100)' : ''); });
  function fieldErr(t){ var el = $('frFormMsg'); el.textContent = t; el.hidden = !t; }
  $('frForm').addEventListener('submit', async function(e){
    e.preventDefault(); fieldErr('');
    var item = {}; Object.keys(F).forEach(function(k){ item[k] = $(F[k]).value.trim(); });
    item.verified = item.verified === '검증완료'; item.active = item.active !== '중지';
    if (!item.org || !item.dept || !item.head) { fieldErr('기관명·담당부서·제출기관장 명칭을 입력해 주세요.'); return; }
    if (!FAX_OK.test(digits(item.fax))) { fieldErr('팩스번호 형식을 확인해 주세요. (예: 0505-381-2100)'); return; }
    if (item.verified && (!item.source || !item.checked)) { fieldErr('검증완료로 두려면 출처와 최종확인일을 함께 입력해 주세요.'); return; }
    var btn = $('frSave'); busy(btn, true, '저장 중…');
    try {
      var r = await api('admin.foiRcp.save', { item: item, originalId: editing ? editing.id : '' });
      $('frForm').hidden = true;
      ok('<b>' + esc(r.item.id) + '</b> ' + esc(fullName(r.item)) + ' ' + esc(r.item.dept) + ' | ' + esc(r.item.faxText) + ' — ' + (editing ? '수정했어요.' : '등록했어요.') +
        (r.item.usable ? ' 직원 화면에 바로 보여요.' : r.item.selectable ? ' 직원 화면에 보여요(미검증 — 팩스 발송은 검증 후).' : ' 사용 중지라 직원 화면에는 안 보여요.') + (r.warning ? '<br><span class="muted">' + esc(r.warning) + '</span>' : ''));
      editing = null; changed(); await load();
    } catch(err) { fieldErr(err.message); }
    finally { busy(btn, false); }
  });

  // ===== 엑셀(CSV·XLSX) 읽기·쓰기 =====
  var xlsxLoading = null;
  function loadXlsx(){
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (xlsxLoading) return xlsxLoading;
    xlsxLoading = new Promise(function(res, rej){
      var s = document.createElement('script'); s.src = XLSX_URL; s.async = true;
      s.onload = function(){ window.XLSX ? res(window.XLSX) : rej(new Error('엑셀 도구를 불러오지 못했어요.')); };
      s.onerror = function(){ xlsxLoading = null; rej(new Error('엑셀 도구를 불러오지 못했어요. 인터넷 연결을 확인하거나 CSV 파일로 올려 주세요.')); };
      document.head.appendChild(s);
    });
    return xlsxLoading;
  }
  function parseCsv(text){
    text = String(text).replace(/^﻿/, '');
    var first = text.split(/\r?\n/)[0] || '', delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++){
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function norm(h){ return String(h || '').toLowerCase().replace(/[\s()\[\]·*_\-]/g, ''); }
  /** 표(첫 줄 = 제목) → 수신처 줄 목록 */
  function rowsFromTable(aoa){
    aoa = aoa.filter(function(r){ return r.some(function(c){ return String(c).trim(); }); });
    if (aoa.length < 2) throw new Error('제목 줄 아래에 등록할 줄이 없어요.');
    var head = aoa[0].map(norm), map = {};
    COLS.forEach(function(c){ var i = head.findIndex(function(h){ return c[2].indexOf(h) >= 0; }); if (i >= 0) map[c[0]] = i; });
    ['org', 'dept', 'category', 'fax', 'head'].forEach(function(k){
      if (map[k] === undefined) throw new Error("제목 줄에 '" + COLS.filter(function(c){ return c[0] === k; })[0][1] + "' 칸이 없어요. [빈 양식 받기]의 제목을 그대로 써 주세요.");
    });
    return aoa.slice(1).map(function(r){
      var o = {}; Object.keys(map).forEach(function(k){ o[k] = String(r[map[k]] == null ? '' : r[map[k]]).trim(); }); return o;
    });
  }
  async function readFile(file){
    if (/\.csv$|\.txt$/i.test(file.name) || /csv|text\/plain/.test(file.type)) return rowsFromTable(parseCsv(await file.text()));
    if (!/\.xlsx?$/i.test(file.name)) throw new Error('엑셀(.xlsx) 또는 CSV 파일을 올려 주세요.');
    var X = await loadXlsx();
    var wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellNF: true });   // cellNF: 칸 서식(날짜인지)도 읽음
    var ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws || !ws['!ref']) throw new Error('엑셀 첫 번째 시트가 비어 있어요.');
    // 칸 값을 직접 읽음: 날짜 칸 → 2026-12-13, 숫자 칸 → 숫자 그대로(팩스번호가 숫자로 바뀌어 0 이 빠졌으면 서버가 오류로 알려 줌), 나머지 → 보이는 글자
    var rg = X.utils.decode_range(ws['!ref']), aoa = [];
    for (var r = rg.s.r; r <= rg.e.r; r++){
      var line = [];
      for (var c = rg.s.c; c <= rg.e.c; c++){
        var cell = ws[X.utils.encode_cell({ r: r, c: c })], v = '';
        if (cell) {
          if (cell.t === 'n' && cell.z && X.SSF.is_date(cell.z)) {
            var dc = X.SSF.parse_date_code(cell.v);
            v = dc ? dc.y + '-' + String(dc.m).padStart(2, '0') + '-' + String(dc.d).padStart(2, '0') : String(cell.v);
          } else if (cell.t === 'd' && cell.v instanceof Date) v = cell.v.toISOString().slice(0, 10);
          else if (cell.t === 'n') v = String(cell.v);
          else v = cell.w != null ? cell.w : String(cell.v == null ? '' : cell.v);
        }
        line.push(v);
      }
      aoa.push(line);
    }
    return rowsFromTable(aoa);
  }
  function table(list){
    return [COLS.map(function(c){ return c[1]; })].concat(list.map(function(x){
      return [x.id, x.region, x.org, x.dept, x.category, x.faxText, x.head, x.source, x.checked, x.verified ? '검증완료' : '미검증', x.active ? '사용' : '중지'];
    }));
  }
  function saveBlob(blob, name){
    var url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
  }
  async function exportTable(aoa, base){
    try {
      var X = await loadXlsx();
      var ws = X.utils.aoa_to_sheet(aoa);
      Object.keys(ws).forEach(function(k){ if (k[0] !== '!') { ws[k].t = 's'; ws[k].v = String(ws[k].v); ws[k].z = '@'; } });   // 모두 글자 칸(앞자리 0 유지)
      ws['!cols'] = [10, 14, 18, 16, 16, 15, 26, 30, 12, 9, 8].map(function(w){ return { wch: w }; });
      var wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, '정보공개_팩스수신처');
      var out = X.write(wb, { bookType: 'xlsx', type: 'array' });
      saveBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), base + '.xlsx');
      return base + '.xlsx';
    } catch(err) {   // 엑셀 도구를 못 불러오면 CSV(엑셀에서 열림)
      var csv = '﻿' + aoa.map(function(r){ return r.map(function(v){ v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
      saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), base + '.csv');
      return base + '.csv';
    }
  }
  $('frExport').addEventListener('click', async function(){
    msg(''); var b = this; busy(b, true, '만드는 중…');
    try { var name = await exportTable(table(filtered()), '정보공개_팩스수신처_' + todayKst().replace(/-/g, '')); ok('내려받았어요: ' + esc(name) + ' (지금 화면에 보이는 ' + filtered().length + '곳)'); }
    finally { busy(b, false); }
  });
  $('frTemplate').addEventListener('click', async function(){
    msg(''); var name = await exportTable(table([]), '정보공개_팩스수신처_양식');
    ok('빈 양식을 내려받았어요: ' + esc(name) + '. 부서분류는 재활보상부·소음성난청전담TF·진폐보상부 중 하나, 검증여부는 검증완료·미검증, 사용여부는 사용·중지로 적어 주세요. 수신처ID는 비우면 자동으로 붙어요.');
  });
  $('frPick').addEventListener('click', function(){ $('frFile').click(); });
  $('frFile').addEventListener('change', async function(){
    var f = this.files && this.files[0]; this.value = ''; if (!f) return;
    msg(''); ok('');
    try { await preview(await readFile(f), f.name); } catch(err) { msg(err.message); }
  });
  $('frCandidates').addEventListener('click', async function(){
    msg(''); ok('');
    try {
      var res = await fetch('assets/foi/fax-candidates.csv', { cache: 'no-store' });
      if (!res.ok) throw new Error('사전 조사 후보 파일을 찾지 못했어요.');
      await preview(rowsFromTable(parseCsv(await res.text())), '사전 조사 후보(미검증)');
    } catch(err) { msg(err.message); }
  });

  // ===== 일괄 등록: 미리보기 → 신규만 추가 =====
  async function preview(rows, name){
    $('frForm').hidden = true;
    var box = $('frImport');
    box.hidden = false; box.innerHTML = '<p class="muted">확인하는 중…</p>';
    try {
      var r = await api('admin.foiRcp.import', { rows: rows, commit: false });
      importRows = rows; importName = name;
      drawImport(r);
    } catch(err) { box.hidden = true; importRows = null; msg(err.message); }
  }
  function drawImport(r){
    var s = r.summary;
    $('frImport').innerHTML = '<h3>일괄 등록 미리보기 · ' + esc(importName) + '</h3>' +
      '<p>모두 ' + s.total + '줄 — <b>신규 ' + s.add + '곳</b>만 추가돼요. 이미 있는 수신처 ' + s.dup + '줄은 건너뛰고(기존 값을 바꾸지 않음), ' +
      'ID 중복 ' + s.idConflict + '줄 · 오류 ' + s.error + '줄은 등록하지 않아요.</p>' +
      '<div class="table-wrap"><table class="fr-table"><thead><tr><th>줄</th><th>결과</th><th>수신처ID</th><th>분류</th><th>기관명</th><th>담당부서</th><th>팩스번호</th><th>제출기관장</th><th>검증</th><th>안내</th></tr></thead><tbody>' +
      r.rows.map(function(x){
        var st = ST_LABEL[x.status] || [x.status, 'off'], it = x.item || {};
        return '<tr class="imp-' + x.status + '"><td>' + x.line + '</td><td><span class="pill ' + st[1] + '">' + st[0] + '</span></td><td><code>' + esc(it.id || '') + '</code></td><td>' + esc(it.category || '') + '</td>' +
          '<td>' + esc(it.org || '') + '</td><td>' + esc(it.dept || '') + '</td><td class="num">' + esc(it.faxText || '') + '</td><td>' + esc(it.head || '') + '</td>' +
          '<td>' + (it.verified ? '검증완료' : '미검증') + '</td><td class="fr-wrap">' + esc(x.message || '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="acts fr-imp-acts">' + (s.add ? '<button type="button" class="btn sm" id="frImpGo">신규 ' + s.add + '곳 등록</button>' : '<span class="muted">새로 등록할 줄이 없어요.</span>') +
      '<button type="button" class="ghost" id="frImpCancel">닫기</button></div>';
  }
  $('frImport').addEventListener('click', async function(e){
    if (e.target.id === 'frImpCancel') { $('frImport').hidden = true; importRows = null; return; }
    if (e.target.id !== 'frImpGo' || !importRows) return;
    var b = e.target; busy(b, true, '등록 중…');
    try {
      var r = await api('admin.foiRcp.import', { rows: importRows, commit: true });   // 서버가 다시 검사하고 신규만 추가
      $('frImport').hidden = true; importRows = null;
      ok('<b>' + r.summary.add + '곳</b>을 등록했어요.' + (r.rows.some(function(x){ return x.status === 'new' && !x.item.verified; }) ? ' 미검증 수신처도 직원이 고르고 서류를 만들 수 있어요. 실제 팩스 발송은 확인 후 [검증·활성화]를 눌러야 돼요.' : ''));
      changed(); await load();
    } catch(err) { msg(err.message); busy(b, false); }
  });

  window.TaeFoiRcpAdmin = {
    open: function(){ msg(''); ok(''); $('frForm').hidden = true; $('frImport').hidden = true; load(); },
    _parseCsv: parseCsv, _rowsFromTable: rowsFromTable
  };

  // 부서 분류 선택지
  $('frCat').innerHTML = '<option value="">전체</option>' + CFG.categories.map(function(c){ return '<option>' + esc(c) + '</option>'; }).join('');
  $('frCatSel').innerHTML = CFG.categories.map(function(c){ return '<option>' + esc(c) + '</option>'; }).join('');
})();
