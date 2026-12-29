// 정보공개 청구시스템: 위임자·수임자(공통) → 청구 유형(복수 선택) → 유형별 세부 청구 내용
// 4대보험 청구(issue.js)와 입력값을 따로 보관합니다. 입력값·신분증은 이 페이지의 메모리에만 있고,
// 30분이 지나거나 로그아웃·새로 작성 때 지웁니다. 서버로는 아무것도 보내지 않습니다.
//
// 데이터 구조(청구 건 1개)
//   common   : 모든 유형이 함께 쓰는 위임자·수임자 정보
//   requests : 유형 key → { selected, content:{ text, base, edited, fromServer }, recipients:[수신처ID], dispatches:[] }
//              - content: 세부 청구 항목 + 맺음말(첫 줄 '재해자 [성명]([주민번호])의' 는 위임자 정보로 자동, 여기 없음)
//                유형을 처음 고를 때 서버(시트 '정보공개_청구내용')의 기본값을 base·text 로 복사 → 직원이 text 를 고침
//                (작성 중에 관리자가 기본값을 바꿔도 이 청구 건은 그대로. 새로 작성하면 그때의 기본값을 다시 불러옴)
//              - content.edited = text 가 base 와 다름(이 청구 건에서만 고친 내용, 관리자 기본값은 그대로)
//                청구서 '청구 내용'과 정보공개 위임장 '정보 내용'은 이 text 하나를 함께 씀
//              - recipients: 직원이 고른 팩스 수신처의 ID(구글 시트 '정보공개_팩스수신처'). 자동으로 고르지 않음.
//                유형의 부서 분류(disclosure-config.js category)에 맞는 수신처만 고를 수 있고, 유형 선택을 풀면 비움
//              - dispatches: '유형 × 실제 수신처'마다 PDF·팩스 결과를 따로 담는 자리
//   유형을 선택하거나 풀어도 common 과 다른 유형의 내용은 지워지지 않습니다.
//   PDF: assets/foi-forms.js (공통 양식 4개를 유형·수신처마다 채움). 실제 팩스 발송은 아직 없음.
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };
  var esc = TAEUI.esc, CFG = window.TaeDisclosureConfig;
  var TTL_MS = 30 * 60 * 1000;
  var ROLES = { delegator: '위임자 신분증', delegatee: '수임자 신분증' };
  var EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
  var FIELDS = ['foDgName','foDgPhone','foDgRrn','foDgAddr','foDeName','foDePhone','foDeRrn','foDeEmail','foDeAddr','foDeFax','foiRelation','foiFeeReason','foiOpenEtc','foiReceiveEtc'];
  var CHOICES = {
    foiOpen:    { name: 'open',    opts: ['열람ㆍ시청','사본ㆍ출력물','전자파일','복제ㆍ인화물','기타'], def: '전자파일',  etc: 'foiOpenEtc' },
    foiReceive: { name: 'receive', opts: ['직접 방문','우편','팩스 전송','전자우편','기타'],          def: '전자우편',  etc: 'foiReceiveEtc' },
    foiFee:     { name: 'fee',     opts: ['감면 대상임','감면 대상 아님'],                           def: '감면 대상임' }
  };
  var FAX_RE = /^0\d{8,11}$/;
  var MAX_RCP = 10;
  var RCP = window.TaeFoiRcp, JUR = window.TaeFoiJurisdiction;

  var state = newState();
  function newState(){
    var requests = {};
    CFG.types.forEach(function(t){
      requests[t.key] = { selected: false, content: { text: null, base: null, edited: false, fromServer: false }, recipients: [], dispatches: [] };
    });
    return { images: {}, bornAt: 0, requests: requests, result: null };
  }
  function touch(){ if (!state.bornAt) state.bornAt = Date.now(); }
  function msg(text){ var el = $('foiMsg'); el.textContent = text || ''; el.hidden = !text; }
  function todayKst(){
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return p;   // YYYY-MM-DD
  }
  function isDefault(el){ return el.dataset.default != null && el.value === el.dataset.default; }
  /** 만든 PDF 가 지금 입력과 달라지면 결과를 닫음(다른 내용의 PDF 를 내려받지 않게) */
  function staleResult(){
    if (!state.result) { $('foiPlan').hidden = true; return; }
    dropResult();
    $('foiPlan').hidden = true;
    msg('입력이 바뀌어 만든 PDF를 닫았어요. 다시 [청구서 PDF 만들기]를 눌러 주세요.');
  }
  function dropResult(){
    state.result = null;
    $('foiPlanBody').innerHTML = ''; $('foiPreview').innerHTML = ''; $('foiPreviewWrap').hidden = true; $('foiResultMsg').hidden = true;
  }

  // ===== 입력 도우미 (4대보험 청구와 같은 형식) =====
  ['foDgRrn','foDeRrn'].forEach(function(id){
    $(id).addEventListener('input', function(e){
      var d = e.target.value.replace(/\D/g,'').slice(0,13);
      e.target.value = d.length > 6 ? d.slice(0,6) + '-' + d.slice(6) : d;
    });
  });
  ['foDgPhone','foDePhone'].forEach(function(id){
    $(id).addEventListener('input', function(e){
      var d = e.target.value.replace(/\D/g,'').slice(0,11), out = d;
      if (d.length > 7) out = d.slice(0,3) + '-' + d.slice(3, d.length - 4) + '-' + d.slice(-4);
      else if (d.length > 3) out = d.slice(0,3) + '-' + d.slice(3);
      e.target.value = out;
    });
  });
  ['foDeFax'].forEach(function(id){
    $(id).addEventListener('input', function(e){
      var d = e.target.value.replace(/\D/g,'').slice(0,12), out = d;
      if (/^02/.test(d)) out = d.length > 5 ? d.slice(0,2) + '-' + d.slice(2, d.length - 4) + '-' + d.slice(-4) : d.length > 2 ? d.slice(0,2) + '-' + d.slice(2) : d;
      else if (/^050/.test(d)) out = d.length > 8 ? d.slice(0,4) + '-' + d.slice(4, d.length - 4) + '-' + d.slice(-4) : d.length > 4 ? d.slice(0,4) + '-' + d.slice(4) : d;
      else out = d.length > 7 ? d.slice(0,3) + '-' + d.slice(3, d.length - 4) + '-' + d.slice(-4) : d.length > 3 ? d.slice(0,3) + '-' + d.slice(3) : d;
      e.target.value = out;
    });
  });
  function onAnyInput(e){
    if (e.target.closest && e.target.closest('#foiPlan')) return;
    if (e.target.hasAttribute && e.target.hasAttribute('data-combo')) return;   // 수신처 검색어 입력은 청구 내용이 아님
    msg('');
    if (FIELDS.indexOf(e.target.id) >= 0 && e.target.value.trim() && !isDefault(e.target)) touch();
    staleResult();
  }
  $('foiForm').addEventListener('input', onAnyInput);
  $('foiForm').addEventListener('change', function(e){ if (e.target.type === 'radio' || e.target.type === 'checkbox') onAnyInput(e); });

  // ===== 이메일(선택) 형식 검사 =====
  function emailError(v){
    v = String(v || '').trim();
    if (!v) return '';
    if (v.length > 100 || !EMAIL_RE.test(v) || /\.\./.test(v)) return '이메일 형식이 올바르지 않아요. (예: name@example.com)';
    return '';
  }
  function showEmailError(){
    var err = emailError($('foDeEmail').value);
    $('foDeEmailErr').textContent = err;
    $('foDeEmail').classList.toggle('invalid', !!err);
    $('foDeEmail').setAttribute('aria-invalid', err ? 'true' : 'false');
    return err;
  }
  $('foDeEmail').addEventListener('blur', showEmailError);
  $('foDeEmail').addEventListener('input', function(){ if ($('foDeEmailErr').textContent) showEmailError(); });

  // ===== 신분증 올리기 + 글자 읽기 (assets/forms.js · assets/ocr.js 재사용) =====
  // 위임자·수임자 신분증 1장씩 — 4가지 유형이 모두 같은 신분증을 씀(유형을 바꾸거나 더해도 그대로).
  // 메모리에만 있고(브라우저 저장소·서버에 넣지 않음) '새로 작성'·로그아웃·30분 경과 때 지움.
  // 신분증마다 올릴 때의 성명(owner)을 기억해, 그 뒤 성명이 바뀌면(다른 사람) 최종 PDF 를 막고 교체를 안내함.
  var NAME_ID = { delegator: 'foDgName', delegatee: 'foDeName' };
  var WHO = { delegator: '위임자', delegatee: '수임자' };
  var PAGE_NO = { delegator: 5, delegatee: 6 };
  function zone(role){ return document.querySelector('#foiForm .idzone[data-role="' + role + '"]'); }
  function normName(v){ return String(v || '').replace(/\s+/g, ''); }
  function nameNow(role){ return $(NAME_ID[role]).value.trim(); }
  function ownerMismatch(role){
    var img = state.images[role];
    return !!(img && img.owner && normName(img.owner) !== normName(nameNow(role)));
  }
  function drawOwner(role){
    var el = zone(role).querySelector('.dz-owner'); if (!el) return;
    var img = state.images[role];
    if (!img) { el.hidden = true; el.innerHTML = ''; return; }
    if (ownerMismatch(role)) {
      el.hidden = false; el.className = 'dz-owner bad';
      el.innerHTML = '이 신분증은 <b>' + esc(img.owner) + '</b> 님 이름으로 올렸는데 지금 ' + WHO[role] + ' 성명은 <b>' + esc(nameNow(role) || '(비어 있음)') + '</b>이에요. ' +
        WHO[role] + '가 바뀌었다면 신분증을 <b>교체</b>해 주세요.' +
        (nameNow(role) ? ' <button type="button" class="ghost sm" data-act="own">같은 사람 맞음</button>' : '');
    } else if (img.owner) {
      el.hidden = false; el.className = 'dz-owner';
      el.textContent = img.owner + ' 님 신분증 · 최종 PDF ' + PAGE_NO[role] + '쪽';
    } else { el.hidden = true; el.textContent = ''; }
  }
  function drawZone(role){
    var z = zone(role), img = state.images[role];
    z.classList.toggle('has-image', !!img);
    z.innerHTML = img
      ? '<strong>' + ROLES[role] + '</strong><img class="dz-thumb" alt="' + ROLES[role] + ' 미리보기" src="' + (img.thumb || img.url) + '">' +
        '<div class="dz-actions"><button type="button" class="ghost" data-act="pick">교체</button>' +
        '<button type="button" class="ghost" data-act="rot" title="시계 방향으로 90° 돌리기">90° 회전</button>' +
        '<button type="button" class="ghost danger" data-act="del">삭제</button></div>'
      : '<strong>' + ROLES[role] + '</strong><span>이미지를 여기로 끌어다 놓거나</span>' +
        '<button type="button" class="ghost" data-act="pick">파일 선택</button><span class="muted">JPG·JPEG·PNG, 10MB 이하, 1장</span>' +
        '<span class="muted">모든 청구 유형의 최종 PDF ' + PAGE_NO[role] + '쪽에 붙어요</span>';
    z.insertAdjacentHTML('beforeend', '<input type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" hidden><p class="dz-owner" hidden></p><p class="dz-status" aria-live="polite"></p>');
    drawOwner(role); drawIdState();
  }
  /** 버튼 위 안내: 어떤 신분증이 아직 없는지(없어도 서류별 PDF 는 만들 수 있음) */
  function drawIdState(){
    var el = $('foiIdState'); if (!el) return;
    var miss = Object.keys(NAME_ID).filter(function(r){ return !state.images[r]; }).map(function(r){ return ROLES[r]; });
    el.className = 'foi-idstate' + (miss.length ? ' warn' : ' ok');
    el.textContent = miss.length
      ? miss.join('·') + '이 아직 첨부되지 않았어요. 서류별 미리보기는 되지만, 통합 PDF 다운로드·팩스 발송에는 위임자·수임자 신분증이 모두 필요해요.'
      : '위임자·수임자 신분증이 첨부됐어요. 모든 청구 유형의 통합 PDF 5·6쪽에 붙어요.';
  }
  /** 돌린 그림(미리보기·글자 읽기용, 메모리에만). PDF 에는 원본 bytes 를 다시 압축하지 않고 넣고 그릴 때만 돌림 */
  async function rotatedBlob(img, maxSide){
    var bmp = await createImageBitmap(new Blob([img.bytes], { type: img.type === 'png' ? 'image/png' : 'image/jpeg' }));
    var sc = maxSide ? Math.min(1, maxSide / Math.max(bmp.width, bmp.height)) : 1;
    var w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc), side = img.rot % 180 !== 0;
    var c = document.createElement('canvas'); c.width = side ? h : w; c.height = side ? w : h;
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2); g.rotate(img.rot * Math.PI / 180); g.drawImage(bmp, -w / 2, -h / 2, w, h);
    bmp.close && bmp.close();
    return new Promise(function(res){ c.toBlob(res, 'image/png'); });
  }
  async function rotate(role){
    var img = state.images[role]; if (!img) return;
    img.rot = (img.rot + 90) % 360;
    var blob = await rotatedBlob(img, 480);
    if (state.images[role] !== img) return;
    img.thumb = blob ? await new Promise(function(res){ var r = new FileReader(); r.onload = function(){ res(r.result); }; r.readAsDataURL(blob); }) : null;
    if (state.images[role] !== img) return;
    drawZone(role); staleResult();
    // 방향이 틀려 못 읽었을 수 있으니 돌린 그림으로 다시 읽음(직접 입력한 값은 덮어쓰지 않음)
    var full = await rotatedBlob(img, 0);
    if (state.images[role] === img && full) readId(role, img, full);
  }
  async function setImage(role, file){
    var st = zone(role).querySelector('.dz-status'); st.textContent = '확인 중…'; st.classList.remove('bad');
    try {
      var img = await TaeForms.cleanImage(file);
      img.rot = 0; img.thumb = null;
      img.owner = nameNow(role);          // 올릴 때의 성명(비어 있으면 글자 읽기 뒤·PDF 만들 때 정함)
      if (state.images[role]) URL.revokeObjectURL(state.images[role].url);
      state.images[role] = img; touch(); drawZone(role); staleResult();
    } catch(e) { st.textContent = e.message; st.classList.add('bad'); return; }
    readId(role, state.images[role]);
  }
  var OCR_FIELDS = {
    delegator: [['name','foDgName','성명'], ['rrn','foDgRrn','주민등록번호'], ['address','foDgAddr','주소']],
    delegatee: [['name','foDeName','성명'], ['rrn','foDeRrn','주민등록번호']]
  };
  function fillAuto(id, value){
    var el = $(id);
    if (!value) return 'none';
    if (el.value.trim() && el.dataset.auto !== el.value) return 'kept';   // 직접 입력한 값은 덮어쓰지 않음
    el.value = value; el.dataset.auto = value; el.classList.add('auto');
    if (id === 'foDgName' || id === 'foDeName') drawStamps();   // 신분증에서 읽은 성명 → 막도장도 바꿈
    return 'filled';
  }
  async function readId(role, img, source){
    if (!window.TaeOCR) return;
    var status = function(text, bad){
      var z = zone(role).querySelector('.dz-status');
      if (z && state.images[role] === img) { z.textContent = text; z.classList.toggle('bad', !!bad); }
    };
    status('신분증 글자를 읽는 중…');
    try {
      var r = await TaeOCR.readId(source || img.source, function(t){ status(t); });
      if (state.images[role] !== img) return;   // 그사이 다른 사진으로 바뀌었거나 지워짐
      var filled = [], missed = [], kept = [];
      OCR_FIELDS[role].forEach(function(f){
        var res = fillAuto(f[1], r[f[0]]);
        (res === 'filled' ? filled : res === 'kept' ? kept : missed).push(f[2]);
      });
      var msgs = [];
      if (filled.length) msgs.push('신분증에서 읽어 채웠어요: ' + filled.join(', ') + '. 틀린 글자가 없는지 꼭 확인해 주세요.');
      if (kept.length) msgs.push('이미 입력한 값은 그대로 두었어요: ' + kept.join(', ') + '.');
      if (missed.length) msgs.push('읽지 못한 칸: ' + missed.join(', ') + ' — 직접 입력해 주세요.');
      if (nameNow(role) && (!img.owner || filled.indexOf('성명') >= 0)) img.owner = nameNow(role);   // 신분증 주인 = 읽어 채운(또는 입력된) 성명
      drawOwner(role);
      status(msgs.join(' '), !filled.length);
      if (filled.length) staleResult();
    } catch(e) {
      status('신분증 글자를 읽지 못했어요. 직접 입력해 주세요. (' + e.message + ')', true);
    }
  }
  ['foDgName','foDgRrn','foDgAddr','foDeName','foDeRrn'].forEach(function(id){
    $(id).addEventListener('input', function(){ if (this.value !== this.dataset.auto) this.classList.remove('auto'); });
  });
  Object.keys(NAME_ID).forEach(function(role){ $(NAME_ID[role]).addEventListener('input', function(){ drawOwner(role); }); });
  document.querySelectorAll('#foiForm .idzone').forEach(function(z){
    var role = z.dataset.role;
    drawZone(role);
    z.addEventListener('click', function(e){
      var act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'del') {
        URL.revokeObjectURL(state.images[role].url); delete state.images[role]; drawZone(role); staleResult(); return;
      }
      if (act && act.dataset.act === 'rot') { rotate(role); return; }
      if (act && act.dataset.act === 'own') {   // 성명만 고친 같은 사람 → 지금 성명을 신분증 주인으로
        if (state.images[role]) { state.images[role].owner = nameNow(role); drawOwner(role); msg(''); }
        return;
      }
      if (act || e.target === z) z.querySelector('input[type=file]').click();
    });
    z.addEventListener('keydown', function(e){ if ((e.key === 'Enter' || e.key === ' ') && e.target === z) { e.preventDefault(); z.querySelector('input[type=file]').click(); } });
    z.addEventListener('change', function(e){ if (e.target.files && e.target.files[0]) setImage(role, e.target.files[0]); e.target.value = ''; });
    ['dragenter','dragover'].forEach(function(n){ z.addEventListener(n, function(e){ e.preventDefault(); z.classList.add('drag'); }); });
    ['dragleave','drop'].forEach(function(n){ z.addEventListener(n, function(e){ e.preventDefault(); z.classList.remove('drag'); }); });
    z.addEventListener('drop', function(e){ var f = e.dataTransfer.files[0]; if (f) setImage(role, f); });
  });

  // ===== 청구 유형(복수 선택) =====
  function drawTypes(){
    $('foiTypes').innerHTML = CFG.types.map(function(t){
      var on = state.requests[t.key].selected;
      return '<li><label class="foi-type' + (on ? ' on' : '') + '">' +
        '<input type="checkbox" value="' + esc(t.key) + '"' + (on ? ' checked' : '') + '>' +
        '<span class="ws-icon-wrap">' + TaeWorkspaces.icon(t.icon, 26) + '</span>' +
        '<span class="foi-type-text"><b>' + esc(t.title) + '</b><span class="muted">' + esc(t.desc) + '</span></span></label></li>';
    }).join('');
  }
  $('foiTypes').addEventListener('change', function(e){
    var cb = e.target.closest('input[type=checkbox]'); if (!cb) return;
    state.requests[cb.value].selected = cb.checked;   // 다른 입력값은 그대로
    if (!cb.checked) state.requests[cb.value].recipients = [];   // 유형을 풀면 그 유형의 수신처는 비움(잘못된 수신처가 남지 않게)
    cb.closest('.foi-type').classList.toggle('on', cb.checked);
    touch(); msg(''); staleResult();
    drawDetails();
  });

  // ===== 유형별 세부 청구 내용 =====
  // 지금 이 청구 건에 쓸 청구 내용(세부 항목 + 맺음말). 직원이 고친 그대로 PDF 에 들어감
  function contentOf(key){
    var t = state.requests[key].content.text;
    return t == null ? '' : t;
  }
  // 기본 청구 내용(시트 '정보공개_청구내용')
  var conState = { loaded: false, busy: false, error: '' };
  function loadContents(force){
    if (!force && (conState.loaded || conState.busy)) return;
    conState.busy = true;
    TAEUI.api('foi.contents', {}).then(function(res){
      var map = {};
      Object.keys(res.items || {}).forEach(function(k){ map[k] = { content: res.items[k].content }; });
      CFG.applyAdminDefaults(map, 'server');
      conState = { loaded: true, busy: false, error: '' };
    }).catch(function(e){
      var m = e && e.message || '';
      conState = { loaded: false, busy: false, error: /알 수 없는 요청/.test(m)
        ? '서버(Apps Script)가 예전 버전이라 기본 청구 내용을 불러오지 못했어요. 관리자에게 Code.gs 업데이트를 요청해 주세요.'
        : '기본 청구 내용을 불러오지 못했어요. ' + m };
    }).then(function(){ if (CFG.types.some(function(t){ return state.requests[t.key].selected; })) drawDetails(); });
  }
  /** 유형을 고르면 그때의 기본값을 이 청구 건에 복사(직원이 고친 내용은 건드리지 않음) */
  function snapshot(key){
    var c = state.requests[key].content;
    if (c.edited) return;
    if (conState.loaded && !c.fromServer) { var d = CFG.defaultsFor(key).content; c.text = d; c.base = d; c.fromServer = true; }
    else if (!conState.loaded && c.text == null && conState.error) { c.text = ''; c.base = ''; }   // 불러오지 못하면 직접 입력
  }
  /** 첫 줄: 재해자 [위임자 성명]([위임자 주민등록번호])의 — 위임자 정보에서 자동(주민번호와 괄호는 PDF 에서 굵게) */
  function headlineHtml(){
    var name = $('foDgName').value.trim(), rrn = $('foDgRrn').value.trim();
    return '재해자 ' + (name ? esc(name) : '<span class="muted">[위임자 성명]</span>') +
      '<b>(' + (rrn ? esc(rrn) : '<span class="muted">[위임자 주민등록번호]</span>') + ')</b>의';
  }
  function drawHeadlines(){ document.querySelectorAll('#foiDetails .foi-headline-text').forEach(function(el){ el.innerHTML = headlineHtml(); }); }
  ['foDgName','foDgRrn'].forEach(function(id){ $(id).addEventListener('input', drawHeadlines); });

  // ===== 팩스 수신처(시트 '정보공개_팩스수신처'에서 불러온 목록에서 직원이 직접 고름) =====
  var rcpState = { loaded: false, error: '' };
  function loadRecipients(force){
    if (!force && (rcpState.loaded || rcpState.busy)) return;
    rcpState.busy = true;
    if (CFG.types.some(function(t){ return state.requests[t.key].selected; })) drawDetails();
    RCP.load(force).then(function(res){
      rcpState.busy = false; rcpState.loaded = !res.error; rcpState.error = res.error || '';
      drawDetails();
      recipientsChanged(true);
    });
  }
  function catOf(key){ return CFG.typeOf(key).category; }
  function rcpCard(key, id){
    var x = RCP.byId(id);
    var del = '<button type="button" class="ghost danger sm" data-rcp-del="' + esc(key) + '" data-id="' + esc(id) + '">빼기</button>';
    if (!x || x.category !== catOf(key)) {
      return '<li class="rcp-card bad"><p>선택했던 수신처(' + esc(id) + ')를 지금은 쓸 수 없어요. 관리자가 사용 중지했거나 삭제했을 수 있어요. 빼고 다시 골라 주세요.</p>' + del + '</li>';
    }
    var f = function(k, v){ return '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>'; };
    var warn = x.verified ? '' : '<p class="rcp-unv"><span class="pill warn">미검증</span> 서류 작성은 되지만, 실제 팩스 발송은 관리자가 수신번호와 정보공개 접수 용도를 확인(검증완료)한 뒤에 할 수 있어요.</p>';
    return '<li class="rcp-card' + (x.verified ? '' : ' unv') + '" data-id="' + esc(id) + '"><div class="rcp-body"><dl>' + f('수신기관', RCP.fullName(x)) + f('담당부서', x.dept) + f('수신 팩스번호', x.faxText) + f('제출기관장 명칭', x.head) + '</dl>' + warn + '</div>' + del + '</li>';
  }
  function jurisdictionHtml(key){
    if (!JUR || key !== 'pneumoconiosis') return '';
    var picked = state.requests[key].recipients.map(RCP.byId).filter(Boolean);
    var rows = JUR.groups.map(function(g){
      var on = picked.some(function(x){ return (x.region + ' ' + x.org).indexOf(g.match) >= 0; });
      var chips = g.branches.map(function(b){
        return '<li' + (g.emphasis.indexOf(b) >= 0 ? ' class="em" title="진폐는 ' + esc(g.office) + ' 관할"' : '') + '>' + esc(b) + '</li>';
      }).join('');
      return '<tr class="' + (on ? 'on' : '') + '" data-jur="' + esc(g.key) + '"><th scope="row">' + esc(g.office) + '<span class="jur-count">' + g.branches.length + '개소</span>' +
        (on ? '<span class="pill on">선택한 수신처</span>' : '') + '</th>' +
        '<td><p class="jur-note">' + esc(g.note) + '</p><ul class="jur-list">' + chips + '</ul></td></tr>';
    }).join('');
    return '<div class="jur" id="foiJurisdiction"><h4>' + esc(JUR.title) + '</h4>' +
      '<table class="jur-table"><thead><tr><th scope="col">담당</th><th scope="col">관할 지사</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="jur-remark"><b>충주지사</b> — ' + esc(JUR.remark) + '</p></div>';
  }
  function recipientsHtml(key){
    var t = CFG.typeOf(key), rq = state.requests[key], all = RCP.forCategory(t.category);
    var cards = rq.recipients.map(function(id){ return rcpCard(key, id); }).join('');
    var status;
    if (rcpState.error) status = '<p class="rcp-status bad">' + esc(rcpState.error) + ' <button type="button" class="ghost sm" data-rcp-reload>다시 불러오기</button></p>';
    else if (!rcpState.loaded) status = '<p class="rcp-status">수신처 목록을 불러오는 중…</p>';
    else if (!all.length) status = '<p class="rcp-status bad">사용 중인 ' + esc(t.category) + ' 수신처가 아직 없어요. 관리자가 [팩스 수신처 관리]에서 등록하고 사용으로 두면 여기에 나와요. <button type="button" class="ghost sm" data-rcp-reload>목록 새로 고침</button></p>';
    else status = '<p class="rcp-status muted">' + esc(t.category) + ' 수신처 ' + all.length + '곳 중에서 골라요. 수신처마다 FAX 표지·청구서를 따로 만들고, 표지의 팩스번호가 그대로 발송 번호가 돼요. <button type="button" class="ghost sm" data-rcp-reload>목록 새로 고침</button></p>';
    var canPick = rcpState.loaded && all.length && rq.recipients.length < MAX_RCP;
    var qid = 'foiRcpQ-' + key, lid = 'foiRcpList-' + key;
    var combo = canPick ? '<div class="combo" data-type="' + esc(key) + '">' +
        '<label class="sr-only" for="' + qid + '">' + esc(t.title) + ' 팩스 수신처 검색</label>' +
        '<input id="' + qid + '" type="search" data-combo="' + esc(key) + '" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="' + lid + '" autocomplete="off" spellcheck="false"' +
        ' placeholder="' + (rq.recipients.length ? '다른 수신처 추가(선택) — ' : '') + '지역본부·지사·담당부서·팩스번호로 검색">' +
        '<ul class="combo-list" id="' + lid + '" role="listbox" aria-label="' + esc(t.title) + ' 팩스 수신처" hidden></ul></div>' : '';
    return '<div class="rcp-head"><span class="label">팩스 수신처 <em>*</em></span> <span class="pill off">' + esc(t.category) + '</span>' +
        (rq.recipients.length ? '' : ' <span class="muted">직접 선택해 주세요</span>') + '</div>' +
      (cards ? '<ul class="rcp-cards">' + cards + '</ul>' : '') + combo + status;
  }
  // ----- 검색 드롭다운(콤보박스) -----
  var combo = { key: '', list: [], idx: -1 };
  function comboInput(key){ return $('foiRcpQ-' + key); }
  function openCombo(key){
    var inp = comboInput(key); if (!inp) return;
    var rq = state.requests[key];
    var pool = RCP.forCategory(catOf(key)).filter(function(x){ return rq.recipients.indexOf(x.id) < 0; });
    var found = RCP.search(pool, inp.value), shown = found.slice(0, 60);
    combo = { key: key, list: shown, idx: shown.length ? 0 : -1 };
    var ul = $('foiRcpList-' + key);
    ul.innerHTML = shown.length ? shown.map(function(x, i){
      return '<li role="option" id="foiRcpOpt-' + esc(key) + '-' + i + '" data-i="' + i + '" aria-selected="' + (i === 0) + '"' + (i === 0 ? ' class="active"' : '') + '>' +
        '<span class="opt-main">' + esc(RCP.fullName(x)) + ' ' + esc(x.dept) + '</span><span class="opt-sep"> | </span><span class="opt-fax">' + esc(x.faxText) + '</span>' + (x.verified ? '' : '<span class="opt-unv">미검증</span>') +
        (x.region && x.org.indexOf(x.region) < 0 ? '<span class="opt-region">' + esc(x.region) + '</span>' : '') + '</li>';
    }).join('') + (found.length > shown.length ? '<li class="combo-more" aria-disabled="true">' + (found.length - shown.length) + '곳 더 있어요 — 검색어를 더 입력해 주세요</li>' : '')
      : '<li class="combo-more" aria-disabled="true">' + (pool.length ? '찾는 수신처가 없어요. 지사명·담당부서·팩스번호 일부로 찾아보세요.' : '더 고를 수 있는 수신처가 없어요.') + '</li>';
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (shown.length) inp.setAttribute('aria-activedescendant', 'foiRcpOpt-' + key + '-0'); else inp.removeAttribute('aria-activedescendant');
  }
  function closeCombo(){
    if (!combo.key) return;
    var inp = comboInput(combo.key), ul = $('foiRcpList-' + combo.key);
    if (ul) ul.hidden = true;
    if (inp) { inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); }
    combo = { key: '', list: [], idx: -1 };
  }
  function moveCombo(d){
    if (!combo.list.length) return;
    combo.idx = (combo.idx + d + combo.list.length) % combo.list.length;
    var ul = $('foiRcpList-' + combo.key);
    ul.querySelectorAll('[role=option]').forEach(function(li, i){ li.classList.toggle('active', i === combo.idx); li.setAttribute('aria-selected', String(i === combo.idx)); });
    var act = $('foiRcpOpt-' + combo.key + '-' + combo.idx);
    comboInput(combo.key).setAttribute('aria-activedescendant', act.id);
    act.scrollIntoView({ block: 'nearest' });
  }
  function pickRecipient(key, x){
    var rq = state.requests[key];
    closeCombo();
    if (!x || x.category !== catOf(key) || rq.recipients.indexOf(x.id) >= 0) return;
    if (rq.recipients.length >= MAX_RCP) { msg('한 유형에 수신처는 ' + MAX_RCP + '곳까지 고를 수 있어요.'); return; }
    rq.recipients.push(x.id);
    touch(); msg('');
    drawDetails();
    recipientsChanged();
  }
  $('foiDetails').addEventListener('focusin', function(e){ var k = e.target.getAttribute && e.target.getAttribute('data-combo'); if (k) openCombo(k); });
  $('foiDetails').addEventListener('focusout', function(e){ if (e.target.hasAttribute && e.target.hasAttribute('data-combo')) setTimeout(function(){
    if (!document.activeElement || !document.activeElement.hasAttribute('data-combo')) closeCombo(); }, 120); });
  $('foiDetails').addEventListener('keydown', function(e){
    var k = e.target.getAttribute && e.target.getAttribute('data-combo'); if (!k) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (combo.key !== k) openCombo(k); else moveCombo(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveCombo(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (combo.key === k && combo.idx >= 0) pickRecipient(k, combo.list[combo.idx]); }
    else if (e.key === 'Escape') { if (combo.key) { e.preventDefault(); closeCombo(); } }
  });
  $('foiDetails').addEventListener('mousedown', function(e){
    var li = e.target.closest('.combo-list [role=option]'); if (!li) return;
    e.preventDefault();   // 검색칸 포커스를 잃기 전에 고름
    var key = li.closest('.combo').dataset.type;
    if (combo.key === key) pickRecipient(key, combo.list[+li.dataset.i]);
  });
  /** 수신처가 바뀌면: 만든 PDF 가 있으면 바뀐 수신처로 바로 다시 만듦(표지 수신·팩스, 청구서 제출기관이 즉시 반영) */
  function recipientsChanged(fromLoad){
    if (!state.result) { $('foiPlan').hidden = true; return; }
    if (fromLoad) {   // 목록을 새로 불러온 뒤: 만든 PDF 의 수신처가 지금도 같은지 확인
      var same = state.result.res.dispatches.every(function(d){
        var x = RCP.byId(d.recipient.id);
        return x && x.fax === d.recipient.fax && RCP.fullName(x) === d.recipient.name && x.dept === d.recipient.dept && x.head === d.recipient.head;
      });
      if (same) return;
    }
    build(true);
  }
  function drawDetails(){
    var sel = CFG.types.filter(function(t){ return state.requests[t.key].selected; });
    if (!sel.length) { $('foiDetails').innerHTML = '<p class="foi-empty">위 3번에서 청구 유형을 선택하면 유형별 청구 내용이 여기에 나와요.</p>'; return; }
    sel.forEach(function(t){ snapshot(t.key); });
    var waiting = !conState.loaded && !conState.error;
    $('foiDetails').innerHTML = sel.map(function(t){
      var rq = state.requests[t.key], text = contentOf(t.key), edited = rq.content.edited;
      var tag = edited ? '<span class="pill warn">이 청구 건만 수정됨</span>'
        : rq.content.base ? '<span class="pill on">기본 청구 내용</span>' : waiting ? '<span class="pill off">기본 청구 내용 불러오는 중</span>' : '<span class="pill off">기본 청구 내용 없음</span>';
      return '<div class="foi-detail" data-type="' + esc(t.key) + '">' +
        '<h3>' + esc(t.title) + ' ' + tag + '</h3>' +
        '<div class="field rcp" data-type="' + esc(t.key) + '">' + recipientsHtml(t.key) + '</div>' + jurisdictionHtml(t.key) +
        '<div class="field"><label for="foiText-' + esc(t.key) + '">청구 내용</label>' +
          '<p class="foi-headline"><span class="foi-headline-text">' + headlineHtml() + '</span> <span class="muted">← 첫 줄은 위임자 정보에서 자동으로 들어가요</span></p>' +
          '<textarea id="foiText-' + esc(t.key) + '" rows="11" maxlength="2000" data-type="' + esc(t.key) + '"' + (waiting && !edited ? ' disabled' : '') + ' placeholder="' +
          (waiting ? '기본 청구 내용을 불러오는 중이에요…' : '세부 청구 항목을 입력해 주세요.') + '">' + esc(text) + '</textarea>' +
          (conState.error ? '<p class="rcp-status bad">' + esc(conState.error) + ' <button type="button" class="ghost sm" data-con-reload>다시 불러오기</button></p>' : '') +
          '<div class="foi-detail-acts"><button type="button" class="ghost" data-revert="' + esc(t.key) + '"' + (edited ? '' : ' disabled') + '>기본 청구 내용 복원</button>' +
          '<span class="muted">항목을 고치거나 더하고 지울 수 있어요. 저장 버튼 없이 PDF에 바로 반영되고, 이 청구 건에만 쓰여요(관리자 기본값은 그대로).</span></div></div>' +
      '</div>';
    }).join('');
    if (!rcpState.loaded && !rcpState.busy && !rcpState.error) loadRecipients();
  }
  $('foiDetails').addEventListener('input', function(e){
    var ci = e.target.getAttribute && e.target.getAttribute('data-combo');
    if (ci) { openCombo(ci); return; }
    var ta = e.target.closest('textarea[data-type]'); if (!ta) return;
    var key = ta.dataset.type, rq = state.requests[key];
    var wasEdited = rq.content.edited;
    rq.content.text = ta.value;
    rq.content.edited = ta.value !== (rq.content.base || '');
    touch(); staleResult();
    if (wasEdited !== rq.content.edited) {   // 표시(수정됨/기본)만 다시 그림 — 커서 위치 유지
      var pos = ta.selectionStart; drawDetails();
      var again = $('foiText-' + key); again.focus(); again.setSelectionRange(pos, pos);
    }
  });
  $('foiDetails').addEventListener('click', function(e){
    var del = e.target.closest('[data-rcp-del]');
    if (del) {
      var l = state.requests[del.dataset.rcpDel].recipients, at = l.indexOf(del.dataset.id);
      if (at >= 0) l.splice(at, 1);
      drawDetails(); recipientsChanged();
      var q = comboInput(del.dataset.rcpDel); if (q) q.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('[data-rcp-reload]')) { loadRecipients(true); return; }
    if (e.target.closest('[data-con-reload]')) { loadContents(true); drawDetails(); return; }
    var b = e.target.closest('[data-revert]'); if (!b) return;
    var key = b.dataset.revert, rq = state.requests[key], t = CFG.typeOf(key);
    if (rq.content.edited && !window.confirm("'" + t.title + "' 청구 내용을 기본 청구 내용으로 되돌릴까요?\n이 청구 건에서 고친 내용은 사라져요.")) return;
    rq.content = { text: null, base: null, edited: false, fromServer: false };
    snapshot(key);
    staleResult();
    drawDetails();
    var ta = $('foiText-' + key); if (ta) ta.focus({ preventScroll: true });
  });

  // ===== 5. 청구서 작성 정보(작성일 · 공개/수령 방법 · 수수료 · 관계) =====
  function drawChoices(){
    Object.keys(CHOICES).forEach(function(id){
      var c = CHOICES[id];
      $(id).innerHTML = c.opts.map(function(o){
        return '<label class="choice"><input type="radio" name="foi-' + c.name + '" value="' + esc(o) + '"' + (o === c.def ? ' checked' : '') + '> ' + esc(o) + '</label>';
      }).join('');
    });
    syncChoices();
  }
  function choice(id){ var el = document.querySelector('#' + id + ' input:checked'); return el ? el.value : ''; }
  function syncChoices(){
    Object.keys(CHOICES).forEach(function(id){ var c = CHOICES[id]; if (c.etc) $(c.etc).hidden = choice(id) !== '기타'; });
    $('foiFeeReason').disabled = choice('foiFee') !== '감면 대상임';
  }
  Object.keys(CHOICES).forEach(function(id){ $(id).addEventListener('change', syncChoices); });

  // ===== 6. 막도장 미리보기(4대보험과 같은 TaeForms.makeStamp, PDF에도 같은 도장을 넣음) =====
  var stampSeq = 0, stampTimer = null;
  function drawStamps(){
    var seq = ++stampSeq;
    [['foiStampDe','foDeName','수임자'],['foiStampDg','foDgName','위임자']].forEach(function(p){
      var box = $(p[0]), name = $(p[1]).value.trim();
      if (!name) { box.innerHTML = '<span class="muted">성명 입력 전</span>'; box.classList.remove('on'); return; }
      TaeForms.makeStamp(name, p[2], {}).then(function(st){
        if (seq !== stampSeq) return;
        box.innerHTML = '<img alt="' + p[2] + ' 막도장 미리보기" src="' + st.dataUrl + '">'; box.classList.add('on');
      }).catch(function(e){ if (seq === stampSeq) box.textContent = e.message; });
    });
  }
  ['foDeName','foDgName'].forEach(function(id){
    $(id).addEventListener('input', function(){ clearTimeout(stampTimer); stampTimer = setTimeout(drawStamps, 200); });
  });

  // ===== 입력 정리 =====
  function cleanForm(){
    var people = {};
    [['foDg','delegator','위임자'],['foDe','delegatee','수임자']].forEach(function(p){
      var name = $(p[0] + 'Name').value.trim();
      if (!name || name.length > 20) throw new Error(p[2] + ' 성명을 20자 이내로 입력해 주세요.');
      var rrn = $(p[0] + 'Rrn').value.replace(/[\s-]/g, '');
      if (rrn && !/^\d{13}$/.test(rrn)) throw new Error(p[2] + ' 주민등록번호는 숫자 13자리로 입력해 주세요.');
      var phone = $(p[0] + 'Phone').value.trim().slice(0, 20);
      if (phone && !/^[\d\- ]+$/.test(phone)) throw new Error(p[2] + " 휴대폰 번호는 숫자와 '-' 로 입력해 주세요.");
      var address = $(p[0] + 'Addr').value.trim();
      if (address.length > 120) throw new Error(p[2] + ' 주소를 120자 이내로 입력해 주세요.');
      people[p[1]] = { name: name, rrn: rrn ? rrn.slice(0,6) + '-' + rrn.slice(6) : '', phone: phone, address: address };
    });
    if (showEmailError()) throw new Error('수임자 이메일 형식이 올바르지 않아요. 고치거나 비워 주세요.');
    people.delegatee.email = $('foDeEmail').value.trim();
    var fax = $('foDeFax').value.replace(/\D/g, '');
    if (fax && !FAX_RE.test(fax)) throw new Error('수임자 팩스번호(발신)를 확인해 주세요. (예: 070-7966-5797)');
    people.delegatee.fax = fax ? TaeFoiForms.fmtFax(fax) : '';    // 수임자(발신) 팩스 — 수신기관 팩스와 다른 값
    var keys = CFG.types.filter(function(t){ return state.requests[t.key].selected; }).map(function(t){ return t.key; });
    if (!keys.length) throw new Error('정보공개 청구 유형을 1개 이상 선택해 주세요.');
    return { common: people, types: keys };
  }
  function cleanCase(){
    var input = cleanForm();
    var date = $('foiDate').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('작성일을 입력해 주세요.');
    var options = { open: choice('foiOpen'), openEtc: $('foiOpenEtc').value.trim(), receive: choice('foiReceive'), receiveEtc: $('foiReceiveEtc').value.trim(),
                    fee: choice('foiFee'), feeReason: $('foiFeeReason').value.trim(), relation: $('foiRelation').value.trim() };
    if (options.open === '기타' && !options.openEtc) throw new Error('공개 방법 [기타] 내용을 입력해 주세요.');
    if (options.receive === '기타' && !options.receiveEtc) throw new Error('수령 방법 [기타] 내용을 입력해 주세요.');
    var requests = input.types.map(function(key){
      var t = CFG.typeOf(key), body = contentOf(key);
      if (!body.trim()) throw new Error("'" + t.title + "' 청구 내용을 입력해 주세요. (기본 청구 내용이 아직 등록되지 않았어요)");
      var recipients = recipientsFor(key);
      return { type: key, title: t.title, body: body, edited: state.requests[key].content.edited, recipients: recipients };
    });
    return { date: date, delegator: input.common.delegator, delegatee: input.common.delegatee, options: options, requests: requests, common: input.common, types: input.types,
             ids: idsForCase() };
  }
  /** 신분증(메모리) → PDF 에 넣을 것. 올린 사람과 지금 성명이 다르면(다른 사람 신분증) 막음. 없는 신분증은 null(서류별 PDF 만) */
  function idsForCase(){
    var out = {};
    Object.keys(NAME_ID).forEach(function(role){
      var img = state.images[role];
      if (!img) { out[role] = null; return; }
      if (!img.owner) { img.owner = nameNow(role); drawOwner(role); }   // 성명 없이 올렸던 신분증은 지금 성명의 것으로
      if (ownerMismatch(role))
        throw new Error(WHO[role] + " 신분증은 '" + img.owner + "' 님 이름으로 올렸는데 지금 " + WHO[role] + " 성명은 '" + nameNow(role) + "'이에요. " +
          WHO[role] + '가 바뀌었다면 ' + (role === 'delegator' ? '1번' : '2번') + '에서 신분증을 교체하고, 같은 사람이면 신분증 칸의 [같은 사람 맞음]을 눌러 주세요.');
      out[role] = { type: img.type, bytes: img.bytes, w: img.w, h: img.h, rot: img.rot || 0 };
    });
    return out;
  }

  /** 유형의 고른 수신처 → PDF·발송 단위에 넘길 얼린 수신처 객체(목록에 지금 없거나 분류가 다르면 막음) */
  function recipientsFor(key){
    var t = CFG.typeOf(key), ids = state.requests[key].recipients;
    if (!rcpState.loaded) throw new Error(rcpState.error || '팩스 수신처 목록을 불러오는 중이에요. 잠시 후 다시 눌러 주세요.');
    if (!ids.length) throw new Error("'" + t.title + "' 의 팩스 수신처를 4번에서 선택해 주세요.");
    return ids.map(function(id){
      var x = RCP.byId(id);
      if (!x) throw new Error("'" + t.title + "' 에서 고른 수신처(" + id + ")를 지금은 쓸 수 없어요. 4번에서 빼고 다시 골라 주세요.");
      if (x.category !== t.category) throw new Error("'" + t.title + "' 에는 " + t.category + ' 수신처만 고를 수 있어요. 4번에서 수신처를 다시 골라 주세요.');
      if (!FAX_RE.test(x.fax)) throw new Error("'" + t.title + "' 수신처(" + id + ')의 팩스번호가 올바르지 않아요. 관리자에게 알려 주세요.');
      return RCP.toRecipient(x);   // 수신기관 팩스(recipient.fax) — 수임자(발신) 팩스와 다른 값
    });
  }

  /**
   * 청구 건 → 만들 청구서 목록(공통 양식 1개 × 선택한 유형 수).
   * 유형마다 같은 common(위임자·수임자)에 그 유형의 청구 내용·수신처만 바꿔 끼웁니다.
   * dispatches 는 '유형 × 수신처'마다 하나씩 — PDF·팩스 결과를 따로 담는 자리입니다.
   */
  function buildPlan(input){
    return input.types.map(function(key){
      var t = CFG.typeOf(key), rq = state.requests[key];
      var recipients = rq.recipients.map(RCP.byId).filter(Boolean).map(RCP.toRecipient);
      return {
        type: key, title: t.title,
        common: input.common,                                    // 모든 유형이 같은 객체를 씀
        content: contentOf(key), contentEdited: rq.content.edited,
        recipients: recipients,
        dispatches: recipients.map(function(r){ return { type: key, recipientId: r.id, recipient: r, pdf: null, fax_job: null, status: '대기', result: null }; })
      };
    });
  }

  // ===== PDF 만들기 · 결과 =====
  var building = false, rebuildAgain = false;
  $('foiForm').addEventListener('submit', function(e){ e.preventDefault(); msg(''); build(false); });
  /** PDF 만들기. auto=true 는 수신처를 바꿨을 때 자동으로 다시 만드는 경우(열려 있던 미리보기도 바뀐 PDF 로 다시 그림) */
  async function build(auto){
    if (building) { if (auto) rebuildAgain = true; return; }
    var input;
    try { input = cleanCase(); } catch(err) {
      dropResult(); $('foiPlan').hidden = true;
      msg(auto ? '수신처가 바뀌어 만든 PDF를 닫았어요. ' + err.message : err.message);
      if (!auto) window.scrollTo(0, 0);
      return;
    }
    touch();
    building = true;
    var openPv = auto && !$('foiPreviewWrap').hidden ? lastPreview : null;
    var btn = $('foiCheck'), label = btn.textContent; btn.disabled = true; btn.textContent = 'PDF 만드는 중…';
    try {
      var res = await TaeFoiForms.buildCase(input);
      state.result = { input: input, res: res, born: state.bornAt };
      drawResult();
      $('foiPlan').hidden = false;
      if (auto) {
        resultMsg('수신처가 바뀌어 PDF를 다시 만들었어요. FAX 표지의 수신·팩스와 청구서의 제출기관이 바뀐 수신처로 반영됐어요.');
        if (openPv) {
          var i = res.dispatches.map(function(d){ return d.id; }).indexOf(openPv.id);
          var again = i >= 0 ? pdfOf(i, openPv.doc) : null;
          if (again) preview(again); else { pvToken++; $('foiPreview').innerHTML = ''; $('foiPreviewWrap').hidden = true; }
        }
      } else $('foiPlan').scrollIntoView({ block: 'start' });
    } catch(err) {
      dropResult(); $('foiPlan').hidden = true;
      msg(err.name === 'FoiError' ? err.message : '청구서 PDF를 만들지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요. (' + err.message + ')');
      if (!auto) window.scrollTo(0, 0);
    } finally {
      building = false; btn.disabled = false; btn.textContent = label;
      if (rebuildAgain) { rebuildAgain = false; if (state.result) build(true); }
    }
  }

  var DOC_SHORT = { fax_cover: 'FAX 표지', claim: '정보공개 청구서', poa: '위임장', foi_poa: '정보공개 위임장', id_delegator: '위임자 신분증', id_delegatee: '수임자 신분증' };
  var DOC_FILE = { fax_cover: 'FAX표지', claim: '정보공개청구서', poa: '위임장', foi_poa: '정보공개위임장', id_delegator: '위임자신분증', id_delegatee: '수임자신분증' };
  var ID_KEYS = ['id_delegator', 'id_delegatee'];
  function missingText(res){   // 어떤 신분증이 빠졌는지 분명히
    return res.missing.join('·') + '이 첨부되지 않았어요. ' +
      res.missing.map(function(t){ return (t.indexOf('위임자') === 0 ? '1번 위임자 정보' : '2번 수임자 정보') + '에서 ' + t + '을 올려 주세요.'; }).join(' ') +
      ' 서류별 미리보기·다운로드는 할 수 있지만, 통합 PDF 다운로드와 팩스 발송은 신분증을 모두 올린 뒤 다시 [청구서 PDF 만들기]를 눌러야 해요.';
  }
  function drawResult(){
    var r = state.result, res = r.res, input = r.input, order = TaeFoiForms._specs().order;
    var sealTxt = ['막도장 자동 날인: 정보공개 청구서(수임자 ' + input.delegatee.name + ')', '위임장·정보공개 위임장(위임자 ' + input.delegator.name + ')'];
    var ok = res.complete, all6 = order.concat(ID_KEYS), lock = ok ? '' : ' disabled title="신분증을 모두 올린 뒤 만들 수 있어요"';
    var rows = res.dispatches.map(function(d, i){
      var docs = all6.map(function(k, n){
        if (!d.docs[k]) return '<span class="foi-doc missing"><b>' + (n + 1) + '. ' + DOC_SHORT[k] + '</b><span class="pill bad">첨부 안 됨</span></span>';
        return '<span class="foi-doc"><b>' + (n + 1) + '. ' + DOC_SHORT[k] + '</b>' +
          '<button type="button" class="ghost sm" data-pv="' + i + '" data-doc="' + k + '">미리보기</button>' +
          '<button type="button" class="ghost sm" data-dl="' + i + '" data-doc="' + k + '">PDF</button></span>';
      }).join('');
      var pages = d.merged ? d.merged.captions.length + '쪽' : '통합 PDF 없음(신분증 빠짐)';
      return '<li class="foi-dispatch">' +
        '<div class="foi-dispatch-head"><div><span class="pill on">' + esc(d.title) + '</span> <b>' + esc(d.recipient.name) + (d.recipient.dept ? ' ' + esc(d.recipient.dept) : '') + '</b>' +
          '<span class="muted"> · 수신 팩스 ' + esc(TaeFoiForms.fmtFax(d.recipient.fax) || '없음') + ' · 제출기관 ' + esc(d.recipient.head) + ' · ' + pages + '</span></div>' +
          '<div class="foi-dispatch-acts"><button type="button" class="ghost" data-pv="' + i + '"' + lock + '>통합 미리보기</button>' +
          '<button type="button" class="btn sm" data-dl="' + i + '"' + lock + '>통합 PDF 다운로드</button></div></div>' +
        '<div class="foi-docs">' + docs + '</div>' +
        '<p class="muted foi-file">' + esc(d.fileName) + '</p></li>';
    }).join('');
    var many = res.dispatches.length > 1;
    $('foiPlanBody').innerHTML =
      '<p>위임자 <b>' + esc(input.delegator.name) + '</b> · 수임자 <b>' + esc(input.delegatee.name) + '</b> · 작성일 ' + esc(input.date) +
      ' — 공통 양식 4개로 <b>' + res.dispatches.length + '건</b>(유형 × 수신처)을 만들었어요. 각 건은 FAX 표지 → 정보공개 청구서 → 위임장 → 정보공개 위임장 → 위임자 신분증 → 수임자 신분증 순서예요.</p>' +
      '<p class="muted">' + esc(sealTxt.join(' · ')) + '</p>' +
      (ok ? '' : '<p class="status bad" id="foiIdMissing" role="alert">' + esc(missingText(res)) + '</p>') +
      (many ? '<div class="foi-all-acts"><button type="button" class="btn" data-dl-all' + lock + '>전체 병합 PDF 다운로드' + (ok ? ' (' + res.all.captions.length + '쪽)' : '') + '</button>' +
        '<button type="button" class="ghost" data-dl-each' + lock + '>일괄 다운로드 (파일 ' + res.dispatches.length + '개)</button></div>' : '') +
      '<ol class="foi-dispatches">' + rows + '</ol>' +
      '<p class="notice foi-later">팩스 보내기는 하나팩스 연동 후 제공돼요. 지금은 PDF 미리보기·다운로드만 할 수 있어요. 정보공개 청구 PDF는 아직 발급 기록에 남지 않아요.</p>';
  }
  function pdfOf(i, doc){
    var res = state.result.res;
    if (i === 'all') return res.all ? { bytes: res.all.bytes, captions: res.all.captions, name: res.allFileName, title: '전체 병합' } : null;
    var d = res.dispatches[+i];
    if (doc) {
      if (!d.docs[doc]) return null;
      var idDoc = ID_KEYS.indexOf(doc) >= 0;   // 신분증은 모든 유형이 같은 쪽 → 파일 이름에 유형·수신처를 넣지 않음
      return { bytes: d.docs[doc].bytes, captions: [(idDoc ? '' : d.title + ' · ') + DOC_SHORT[doc]],
               name: idDoc ? '정보공개청구_' + DOC_FILE[doc] + '_' + d.delegator.name.replace(/\s+/g, '') + '_' + state.result.input.date.replace(/-/g, '') + '.pdf' : d.baseName + '_' + DOC_FILE[doc] + '.pdf',
               title: idDoc ? DOC_SHORT[doc] : d.title + ' · ' + d.recipient.name + ' · ' + DOC_SHORT[doc] };
    }
    if (!d.merged) return null;   // 신분증이 빠진 통합 PDF 는 없음
    return { bytes: d.merged.bytes, captions: d.merged.captions, name: d.fileName, title: d.title + ' · ' + d.recipient.name + ' (통합 ' + d.merged.captions.length + '쪽)' };
  }
  function saveFile(p){
    var url = URL.createObjectURL(new Blob([p.bytes], { type: 'application/pdf' }));
    var a = document.createElement('a'); a.href = url; a.download = p.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
  }
  function resultMsg(text){ var el = $('foiResultMsg'); el.textContent = text; el.hidden = !text; }
  var pvToken = 0, lastPreview = null;
  async function preview(p){
    var token = ++pvToken, box = $('foiPreview');
    $('foiPreviewWrap').hidden = false; $('foiPreviewTitle').textContent = '미리보기 · ' + p.title;
    box.innerHTML = '<p class="muted">미리보기를 그리는 중…</p>';
    await TAEUI.pdfLibs();
    var pdf = await pdfjsLib.getDocument({ data: p.bytes.slice(0), isEvalSupported: false }).promise;
    if (token !== pvToken) { pdf.destroy(); return; }
    box.innerHTML = '';
    var w = Math.min(box.clientWidth || 600, 820), dpr = Math.min(2, window.devicePixelRatio || 1);
    for (var i = 1; i <= pdf.numPages; i++){
      var page = await pdf.getPage(i), base = page.getViewport({ scale: 1 }), sc = w / base.width, vp = page.getViewport({ scale: sc * dpr });
      var fig = document.createElement('figure'), cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height); cv.style.width = Math.floor(base.width * sc) + 'px';
      fig.appendChild(cv);
      var cap = document.createElement('figcaption'); cap.textContent = i + ' / ' + pdf.numPages + ' · ' + (p.captions[i - 1] || ''); fig.appendChild(cap);
      if (token !== pvToken) { pdf.destroy(); return; }
      box.appendChild(fig);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
    pdf.destroy();
  }
  $('foiPlan').addEventListener('click', function(e){
    if (!state.result) return;
    var pv = e.target.closest('[data-pv]'), dl = e.target.closest('[data-dl]');
    var blocked = function(){ resultMsg(missingText(state.result.res)); };
    if (pv) {
      if (!pdfOf(pv.dataset.pv, pv.dataset.doc)) { blocked(); return; }
      lastPreview = { id: pv.dataset.pv === 'all' ? 'all' : state.result.res.dispatches[+pv.dataset.pv].id, doc: pv.dataset.doc || '' };
      preview(pdfOf(pv.dataset.pv, pv.dataset.doc)).then(function(){ $('foiPreviewWrap').scrollIntoView({ block: 'start' }); }); return;
    }
    if (dl) { var p = pdfOf(dl.dataset.dl, dl.dataset.doc); if (!p) { blocked(); return; } saveFile(p); resultMsg('내려받았어요: ' + p.name); return; }
    if (e.target.closest('[data-dl-all]')) { var a = pdfOf('all'); if (!a) { blocked(); return; } saveFile(a); resultMsg('내려받았어요: ' + a.name); return; }
    if (e.target.closest('[data-dl-each]')) {
      if (!state.result.res.complete) { blocked(); return; }
      var list = state.result.res.dispatches.map(function(d, i){ return pdfOf(i); });
      list.forEach(function(p, i){ setTimeout(function(){ if (state.result) saveFile(p); }, i * 700); });
      resultMsg('파일 ' + list.length + '개를 차례로 내려받아요. 브라우저가 "여러 파일 다운로드"를 물으면 허용해 주세요.');
      return;
    }
    if (e.target.closest('#foiPreviewClose')) { pvToken++; $('foiPreview').innerHTML = ''; $('foiPreviewWrap').hidden = true; }
  });

  // ===== 새로 작성 · 30분 보관 · 지우기 =====
  var resetArmed = false;
  $('foiReset').addEventListener('click', function(){
    var b = this;
    if (!resetArmed) { resetArmed = true; b.textContent = '한 번 더 누르면 모두 지워요';
      setTimeout(function(){ resetArmed = false; b.textContent = '새로 작성'; }, 3000); return; }
    resetArmed = false; b.textContent = '새로 작성';
    clearAll(); window.scrollTo(0, 0);
    conState.loaded = false; loadContents(true);   // 새 청구 건: 그때의 기본 청구 내용을 다시 불러옴
  });
  function clearAll(){
    Object.keys(state.images).forEach(function(r){ URL.revokeObjectURL(state.images[r].url); });
    pvToken++;
    dropResult();                       // 만든 PDF(메모리)도 버림
    state = newState();
    $('foiForm').reset();               // 수임자 주소·발신 팩스·관계·감면 사유는 기본값으로
    FIELDS.forEach(function(id){ $(id).classList.remove('auto', 'invalid'); delete $(id).dataset.auto; });
    $('foDeEmailErr').textContent = '';
    $('foiDate').value = todayKst();
    document.querySelectorAll('#foiForm .idzone').forEach(function(z){ drawZone(z.dataset.role); });
    drawStamps();
    $('foiPlan').hidden = true; $('foiExpire').textContent = '';
    closeCombo(); lastPreview = null;
    msg(''); drawChoices(); drawTypes(); drawDetails();
  }
  function hasData(){
    if (Object.keys(state.images).length || state.result) return true;
    if (FIELDS.some(function(id){ var el = $(id); return el.value.trim() && !isDefault(el); })) return true;
    return CFG.types.some(function(t){ var r = state.requests[t.key]; return r.selected || r.content.edited || r.recipients.length; });
  }
  setInterval(function(){
    if (!state.bornAt) { $('foiExpire').textContent = ''; return; }
    var left = state.bornAt + TTL_MS - Date.now();
    if (left <= 0) {
      clearAll();
      msg('30분이 지나 입력한 정보·신분증과 만든 PDF를 지웠어요. 다시 입력해 주세요.');
      return;
    }
    var m = Math.floor(left / 60000), s = Math.floor(left % 60000 / 1000);
    $('foiExpire').textContent = '입력한 정보와 신분증은 ' + m + '분 ' + String(s).padStart(2, '0') + '초 뒤 자동으로 지워져요.';
  }, 1000);

  $('foiDate').value = todayKst();
  drawChoices(); drawTypes(); drawDetails();
  drawStamps();

  // 로그아웃·세션 만료 때 app.js 가 부름 — 입력값과 함께 수신처 목록도 비움(다음 로그인 때 새로 불러옴)
  TAEUI.clearDisclosure = function(){ clearAll(); RCP.clear(); rcpState = { loaded: false, error: '' }; CFG.applyAdminDefaults({}, 'builtin'); conState = { loaded: false, busy: false, error: '' }; };
  TAEUI.disclosureHasData = hasData;         // 메인 화면의 '작성 중인 서류 있음' 표시용
  // 들어올 때 수신처·기본 청구 내용을 새로(관리자가 바꾼 내용 반영). 단 3분 안에 다시 들어오면 받아 둔 것을 씀(요청 2건 줄임)
  var openedAt = 0;
  TAEUI.disclosureOpen = function(){
    if (Date.now() - openedAt < 180000 && rcpState.loaded && conState.loaded) return;
    openedAt = Date.now(); loadRecipients(true); loadContents(true);
  };
  TAEUI.disclosureStale = function(){ openedAt = 0; };   // 관리자가 수신처·청구 내용 관리 화면을 열면 다음에 새로 받음   // 들어올 때마다 수신처·기본 청구 내용을 새로(관리자가 바꾼 내용은 새로 고르는 유형·새 청구 건부터, 입력값은 유지)
  // 테스트·향후 PDF 단계에서 쓰는 읽기 전용 창구(개인정보를 밖으로 보내지 않음)
  window.TaeDisclosure = { _state: function(){ return state; }, _plan: function(){ return buildPlan(cleanForm()); }, _result: function(){ return state.result; } };
})();
