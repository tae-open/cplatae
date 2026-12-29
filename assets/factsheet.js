/* 직종별 사실관계확인서 — 입력 화면(직종 선택 → 업무내용·작업 공정 자동 작성 → 확인 → PDF)
 *
 * 자료: assets/factsheet/jobs.json (직종 35개·작업 118개, 한글 원본에서 옮긴 참고 설명 + 작업사진 목록)
 * 사건 자료(입력값)는 이 브라우저 메모리에만 있음 — 서버로 보내지 않고, 저장소·콘솔·브라우저 저장소에 남기지 않음.
 * 로그아웃·세션 만료·'새로 작성' 하면 지움. 발급 기록에는 생성일시·직종·담당자(로그인 계정)만 남김.
 *
 * 규칙(개발지시서)
 *  - 직종을 고르면 근무내용(3.가)·작업 공정(4.가)·추가 확인 사항(4.나)이 원본 그대로 채워짐(AI 없이)
 *  - 작업 기본값: 수행·상시(서로 배타), 확인 안 됨. 시간·비율은 입력한 값만(자동 배분 없음)
 *  - 동의·관계·기초질환 등 당사자 답은 미리 체크하지 않음. 서명·인장은 넣지 않음(출력 후 자필)
 *  - 모든 작업 확인 + 최종 확인 전에는 '검토용' 미리보기만, 최종 PDF 는 그 뒤에만 내려받기
 *  - 데이터 출처 구분: 원본(template) / 직원 입력(user)
 */
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };
  var esc = TAEUI.esc;
  var REGIONS = [];
  var DB = null, S = fresh(), pvToken = 0, logged = {};
  var root = null;

  function today(){ var d = new Date(Date.now() + 9 * 3600e3); return d.toISOString().slice(0, 10); }   // 한국 시간
  function fresh(){
    return { jobId: '', regions: {}, diagnosis: '', annex: { print: false, draft: '', approved: false },
      victim: {}, writer: { date: today() }, branch: '', site: {}, basic: {}, work: {},
      career: { regular: [], daily: [], other: [] }, tasks: {}, extra: { boxes: {}, answers: {} }, final: false, edited: false };
  }
  function job(){ return DB && DB.jobs.filter(function(j){ return j.id === S.jobId; })[0] || null; }
  function get(path){ return path.split('.').reduce(function(o, k){ return o == null ? undefined : o[k]; }, S); }
  function set(path, val){
    var ks = path.split('.'), o = S;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = val;
  }
  function msg(text, good){ var el = $('fsMsg'); el.textContent = text || ''; el.hidden = !text; el.className = 'status' + (good ? ' ok' : ' bad'); }

  // ===== 화면 조각 =====
  var uid = 0;
  function fld(label, path, o){
    o = o || {}; var id = 'fs_' + (++uid), val = get(path); val = val == null ? '' : val;
    var tag = o.area ? '<textarea id="' + id + '" data-k="' + path + '" rows="' + (o.rows || 3) + '" maxlength="' + (o.max || 2000) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + '>' + esc(val) + '</textarea>'
      : '<input id="' + id + '" data-k="' + path + '" type="' + (o.type || 'text') + '"' + (o.num ? ' inputmode="decimal"' : '') + ' maxlength="' + (o.max || 60) + '" value="' + esc(val) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + ' autocomplete="off">';
    return '<div class="field' + (o.wide ? ' wide' : '') + (o.cls ? ' ' + o.cls : '') + '"><label for="' + id + '">' + esc(label) + (o.unit ? '<span class="hint">' + esc(o.unit) + '</span>' : '') + '</label>' + tag +
      (o.help ? '<p class="hint-line">' + esc(o.help) + '</p>' : '') + '</div>';
  }
  function chips(path, list, many, label){
    var cur = get(path);
    return '<div class="fs-chips" role="group"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + list.map(function(o){
      var on = many ? (cur || []).indexOf(o) >= 0 : cur === o;
      return '<button type="button" class="fs-chip" data-chip="' + path + '" data-v="' + esc(o) + '"' + (many ? ' data-many="1"' : '') + ' aria-pressed="' + on + '">' + esc(o) + '</button>';
    }).join('') + '</div>';
  }
  function chipRow(label, path, list, many){ return '<div class="fs-row"><span class="fs-row-l">' + esc(label) + '</span>' + chips(path, list, many, label) + '</div>'; }
  function when(cond, html){ return '<div data-show="' + cond + '"' + (evalShow(cond) ? '' : ' hidden') + '>' + html + '</div>'; }
  function evalShow(cond){   // 'path=값' 또는 'path=값1|값2' 또는 'path' (값 있음)
    var m = /^([^=!]+)(!?=)?(.*)$/.exec(cond), v = get(m[1]);
    if (!m[2]) return Array.isArray(v) ? v.length > 0 : !!v;
    var hit = m[3].split('|').some(function(x){ return Array.isArray(v) ? v.indexOf(x) >= 0 : String(v == null ? '' : v) === x; });
    return m[2] === '=' ? hit : !hit;
  }
  function card(n, title, body, hint){ return '<section class="card"><h2><span class="badge">' + n + '</span>' + esc(title) + (hint ? ' <span class="hint">' + esc(hint) + '</span>' : '') + '</h2>' + body + '</section>'; }

  function render(){
    uid = 0;
    var j = job();
    root.innerHTML = '<form id="fsForm" class="issue fs" novalidate autocomplete="off">' +
      '<div class="page-head"><h1>직종별 사실관계확인서 <span class="step">직종 선택 · 입력 · 작업 확인 · PDF</span></h1></div>' +
      '<div class="status bad" id="fsMsg" role="alert" hidden></div>' +
      card(1, '직종 선택', jobPicker()) +
      (j ? card(2, '신청 상병·신체 부위', regionsHtml(), '선택 — 자동 진단하지 않아요') +
        card(3, '인적사항', personHtml()) +
        card(4, '근무사업장 정보', siteHtml()) +
        card(5, '검사 등 기초확인사항', basicHtml(), '모르면 비워 두세요(미리 체크하지 않아요)') +
        card(6, '재해유형별 업무 내용', workHtml() + careerHtml()) +
        card(7, '작업내용 조사', tasksHtml() + extraHtml()) +
        card(8, '작성내용 확인 · PDF', finalHtml())
        : '<p class="muted fs-empty">직종을 고르면 그 직종의 근무내용·작업 공정·작업사진이 원본 그대로 채워져요.</p>') +
      '<p class="privacy">입력한 내용은 이 브라우저 안에서만 처리되고 서버로 보내지 않아요. 로그아웃하면 지워집니다. 발급 기록에는 생성일시·직종·담당자만 남아요.</p>' +
      '<div class="actions"><button type="button" class="ghost danger" id="fsReset">새로 작성</button></div>' +
      '</form>';
    refresh();
  }

  function jobPicker(){
    var j = job();
    return '<div class="grid"><div class="field"><label for="fsJobQ">직종 검색</label><input id="fsJobQ" type="search" placeholder="예: 목공, 용접, 청소" autocomplete="off"></div>' +
      '<div class="field wide"><label for="fsJob">직종 (' + DB.jobs.length + '개)</label><select id="fsJob" size="7">' + jobOptions('') + '</select></div></div>' +
      (j ? '<p class="fs-jobinfo">선택: <strong>' + esc(j.sourceTitle) + '</strong> · 작업 ' + j.tasks.length + '개 · 작업사진 ' +
        j.tasks.reduce(function(a, t){ return a + t.photos.length; }, 0) + '장 <span class="muted">(원본: ' + esc(j.sourceFile) + ')</span></p>' : '');
  }
  function jobOptions(q){
    q = (q || '').replace(/\s/g, '');
    return DB.jobs.filter(function(j){ return !q || (j.id + j.name + j.tasks.map(function(t){ return t.name; }).join('')).replace(/\s/g, '').indexOf(q) >= 0; })
      .map(function(j){ return '<option value="' + esc(j.id) + '"' + (j.id === S.jobId ? ' selected' : '') + '>' + esc(j.id + '. ' + j.name) + ' — 작업 ' + j.tasks.length + '개</option>'; }).join('');
  }

  function regionsHtml(){
    var html = '<div class="fs-regions">' + REGIONS.map(function(r){
      var on = !!(S.regions[r.id] && S.regions[r.id].on);
      return '<div class="fs-region"><button type="button" class="fs-chip" data-region="' + r.id + '" aria-pressed="' + on + '">' + esc(r.label) + '</button>' +
        when('regions.' + r.id + '.on', chips('regions.' + r.id + '.side', ['좌', '우', '양측', '해당없음'], false, r.label + ' 좌우')) + '</div>';
    }).join('') + '</div>';
    html += '<div class="grid">' + fld('상병명', 'diagnosis', { max: 120, wide: true, ph: '진단서의 상병명을 그대로 적어 주세요' }) + '</div>';
    html += '<label class="fs-check"><input type="checkbox" data-bool="annex.print"' + (S.annex.print ? ' checked' : '') + '> 상병·부위를 PDF 맨 뒤에 별지로 출력(참고용 — 공단 서식 아님)</label>';
    html += '<div class="fs-draft"><button type="button" class="ghost" id="fsDraftBtn">선택 부위 관련 업무내용 초안 만들기</button>' +
      '<p class="hint-line">원본 작업설명에서 고른 부위와 관련된 표현이 있는 문장을 그대로 모아요(새 사실을 만들지 않아요). 직원이 확인·수정하고 승인해야 별지에 들어가요.</p>' +
      when('annex.draft', fld('초안(수정 가능)', 'annex.draft', { area: true, rows: 6, max: 4000, wide: true }) +
        '<label class="fs-check"><input type="checkbox" data-bool="annex.approved"' + (S.annex.approved ? ' checked' : '') + '> 초안 내용을 확인했고 별지에 넣을게요</label>') + '</div>';
    return html;
  }

  function personHtml(){
    return '<h3 class="fs-sub">재해자(신청인)</h3><div class="grid">' +
      fld('성명', 'victim.name', { max: 20 }) + fld('생년월일', 'victim.birth', { type: 'date' }) + fld('재해일자', 'victim.injuryDate', { type: 'date' }) + fld('사업장명', 'victim.company', { max: 60 }) +
      fld('제출 지사', 'branch', { max: 30, ph: '예: ○○지사 (비우면 ○○지사로 출력)', help: '안내문 “귀 공단 ○○지사에 제출한…”에 들어가요.' }) + '</div>' +
      '<h3 class="fs-sub">작성자</h3><div class="grid">' +
      fld('성명', 'writer.name', { max: 20, help: '서명은 출력 후 자필로 해요(자동으로 넣지 않아요).' }) + fld('작성일자', 'writer.date', { type: 'date' }) +
      fld('연락처(휴대폰)', 'writer.mobile', { type: 'tel', max: 20 }) + fld('연락처(기타)', 'writer.otherPhone', { type: 'tel', max: 20 }) + '</div>' +
      chipRow('관계', 'writer.relation', ['본인', '대리인', '가족', '동료근로자', '기타', '사업장']) +
      when('writer.relation=대리인', '<div class="grid">' + fld('대리인 자격', 'writer.relationDetail', { max: 20 }) + '</div>') +
      when('writer.relation=가족', '<div class="grid">' + fld('가족 관계', 'writer.relationDetail', { max: 20 }) + '</div>') +
      when('writer.relation=기타', '<div class="grid">' + fld('기타 관계', 'writer.relationDetail', { max: 30 }) + '</div>') +
      when('writer.relation=사업장', '<div class="grid">' + fld('사업장명(직인은 출력 후 날인)', 'writer.relationDetail', { max: 40 }) + '</div>');
  }

  function siteHtml(){
    return '<div class="grid">' + fld('사업장명(공사명)', 'site.name', { max: 60 }) + fld('현장주소지', 'site.address', { max: 120 }) +
      fld('채용일자', 'site.hireDate', { type: 'date' }) +
      when('site.employed!=1', fld('퇴사일자', 'site.leaveDate', { type: 'date' })) + '</div>' +
      '<label class="fs-check"><input type="checkbox" data-bool="site.employed"' + (S.site.employed ? ' checked' : '') + '> 재직 중(퇴사일자 없음)</label>' +
      chipRow('종사상지위', 'site.status', ['상용', '임시', '일용', '근로자아님']) +
      chipRow('고용형태', 'site.empType', ['정규직', '비정규직']) +
      '<div class="grid">' + fld('직종', 'site.job', { max: 40, help: '고른 직종이 자동으로 들어가요. 고쳐 써도 돼요.' }) + fld('일당', 'site.wage', { num: true, max: 12, unit: '원' }) + '</div>';
  }

  function basicHtml(){
    var YN = ['유', '무'];
    return '<div class="fs-basic">' +
      chipRow('고혈압', 'basic.hypertension', YN) + when('basic.hypertension=유', chipRow('혈압치료', 'basic.bpTreat', ['미복용', '부정기복용', '정기복용'])) +
      chipRow('고지혈증', 'basic.lipid', YN) +
      chipRow('당뇨', 'basic.diabetes', YN) + when('basic.diabetes=유', chipRow('당뇨치료', 'basic.dmTreat', ['미복용', '약물복용', '인슐린'])) +
      chipRow('결핵', 'basic.tb', YN) + chipRow('간염', 'basic.hepatitis', YN) + chipRow('상병관련가족력', 'basic.family', YN) +
      '<div class="grid">' + fld('기타·특이사항(과거병력, 사고이력 등)', 'basic.etc', { max: 200, wide: true }) +
      fld('신장', 'basic.height', { num: true, max: 5, unit: 'cm' }) + fld('체중', 'basic.weight', { num: true, max: 5, unit: 'kg' }) + '</div>' +
      chipRow('비만도', 'basic.obesity', ['정상', '경도', '중등도', '고도']) +
      chipRow('현재흡연', 'basic.smoke', YN) +
      when('basic.smoke=유', '<div class="grid">' + fld('1일', 'basic.packs', { num: true, max: 4, unit: '갑' }) + fld('흡연기간', 'basic.smokeYears', { num: true, max: 3, unit: '년' }) + '</div>') +
      '<div class="grid">' + fld('과거흡연 — 금연 시작', 'basic.quitYear', { num: true, max: 4, unit: '년도 이후 금연' }) + '</div>' +
      chipRow('음주', 'basic.drink', YN) +
      when('basic.drink=유', '<div class="grid">' + fld('1주', 'basic.drinkPerWeek', { num: true, max: 3, unit: '회' }) + fld('음주기간', 'basic.drinkYears', { num: true, max: 3, unit: '년' }) +
        fld('1회 소주기준', 'basic.soju', { num: true, max: 4, unit: '병' }) + fld('1회 맥주기준', 'basic.beer', { num: true, max: 4, unit: '병' }) + '</div>') +
      '<h3 class="fs-sub">사고이력</h3><div class="grid">' + fld('교통사고', 'basic.traffic', { num: true, max: 4, unit: '년도' }) + fld('산업재해', 'basic.industrial', { num: true, max: 4, unit: '년도' }) +
      fld('기타 종류', 'basic.accidentEtc', { max: 30 }) + fld('사고발생년도', 'basic.accidentYear', { num: true, max: 4, unit: '년도' }) + '</div>' +
      '<h3 class="fs-sub">운동 및 취미생활</h3><div class="grid">' + fld('구기종목', 'basic.ballSports', { max: 40 }) + fld('기타종목', 'basic.otherSports', { max: 40 }) + '</div>' +
      chipRow('우세(dominant)손', 'basic.hand', ['좌', '우']) + '</div>';
  }

  function workHtml(){
    var j = job(), desc = S.work.desc == null ? j.referenceJobDescription : S.work.desc;
    return '<h3 class="fs-sub">가. 근로내용</h3><div class="grid">' +
      fld('통상근무 1일평균', 'work.hoursDay', { num: true, max: 4, unit: '시간' }) + fld('1주평균', 'work.daysWeek', { num: true, max: 3, unit: '일' }) +
      fld('1주평균', 'work.hoursWeek', { num: true, max: 4, unit: '시간' }) + fld('기타', 'work.hoursEtc', { max: 80 }) +
      fld('점심시간', 'work.lunch', { num: true, max: 4, unit: '분' }) + fld('저녁시간', 'work.dinner', { num: true, max: 4, unit: '분' }) +
      fld('휴식 1일', 'work.restCount', { num: true, max: 3, unit: '회' }) + fld('휴식 1회', 'work.restMin', { num: true, max: 4, unit: '분' }) + '</div>' +
      '<div class="field wide"><label for="fsDesc">근무내용 <span class="hint">원본 직종 설명(수정 가능)</span></label>' +
      '<textarea id="fsDesc" data-k="work.desc" rows="4" maxlength="2000">' + esc(desc) + '</textarea>' +
      '<p class="hint-line"><button type="button" class="ghost" id="fsDescRestore">원본 설명으로 복원</button> <span id="fsDescSrc" class="muted"></span></p></div>' +
      chipRow('근무내용', 'work.agree', ['동의', '미동의']) +
      when('work.agree=미동의', '<div class="grid">' + fld('미동의시 업무내용', 'work.disagreeText', { area: true, rows: 3, max: 2000, wide: true }) + '</div>') +
      chipRow('근로형태', 'work.shift', ['고정주간근무', '고정저녁/야간근무', '교대근무']) +
      when('work.shift=교대근무', chipRow('교대 형태', 'work.shiftKinds', ['12시간 교대근무', '24시간 교대근무', '규칙적교대근무', '불규칙적 교대근무'], true)) +
      chipRow('식사시간(충분한 식사와 휴식)', 'work.meal', ['가능', '불가능']) +
      chipRow('정해진 휴게시간', 'work.breakSet', ['있음', '없음']) +
      when('work.breakSet=있음', '<div class="grid">' + fld('정해진 휴게시간', 'work.breakMin', { num: true, max: 4, unit: '분' }) + '</div>') +
      chipRow('휴게시간(정해진 시간을)', 'work.breakKeep', ['준수', '미준수']) +
      '<div class="fs-row fs-row-col"><span class="fs-row-l">직무자율성</span>' + chips('work.autonomy', TaeFactsheetPdf.AUTONOMY, true, '직무자율성') + '</div>';
  }

  var CAREER = {
    regular: { title: '① 상용직(노동보험 취업및영업확인 다운로드 자료 입력 후 송부)', cols: [['kind', '구분', 'text'], ['company', '사업장명', 'text'], ['fromDate', '취득일자', 'date'], ['toDate', '상실일자', 'date'], ['duty', '담당업무', 'text']] },
    daily: { title: '② 일용직(노동보험 취업및영업확인 다운로드 자료 입력 후 송부)', cols: [['kind', '구분', 'text'], ['company', '사업장명', 'text'], ['month', '근로연월', 'month'], ['days', '근무일수', 'num'], ['duty', '담당업무', 'text']] },
    other: { title: '③ 상기 내용 외 근무 이력', cols: [['kind', '구분', 'text'], ['company', '사업장명', 'text'], ['fromDate', '근로시작년월일', 'date'], ['toDate', '근무종료년월일', 'date'], ['duty', '담당업무', 'text']] }
  };
  function careerHtml(){ return '<h3 class="fs-sub">나. 4대보험 등 공적자료상 확인되는 직력</h3>' + careerBlocks(); }
  function careerBlocks(){
    return Object.keys(CAREER).map(function(k){
      var def = CAREER[k], list = S.career[k];
      return '<div class="fs-career" data-career="' + k + '"><p class="fs-career-t">' + esc(def.title) + '</p>' +
        '<div class="table-wrap"><table class="fs-table"><thead><tr><th>순번</th>' + def.cols.map(function(c){ return '<th>' + esc(c[1]) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
        (list.length ? list.map(function(r, i){
          return '<tr><td>' + (i + 1) + '</td>' + def.cols.map(function(c){
            var t = c[2] === 'num' ? 'text" inputmode="numeric' : c[2];
            return '<td><input type="' + t + '" data-k="career.' + k + '.' + i + '.' + c[0] + '" value="' + esc(r[c[0]] || '') + '" maxlength="60" aria-label="' + (i + 1) + '번 ' + esc(c[1]) + '"></td>';
          }).join('') + '<td><button type="button" class="ghost danger" data-row-del="' + k + ':' + i + '">삭제</button></td></tr>';
        }).join('') : '<tr><td colspan="' + (def.cols.length + 2) + '" class="muted">입력한 직력이 없어요. PDF에는 빈 칸으로 나와요.</td></tr>') +
        '</tbody></table></div><button type="button" class="ghost" data-row-add="' + k + '">+ 줄 추가</button></div>';
    }).join('');
  }

  function tasksHtml(){
    var j = job();
    return '<h3 class="fs-sub">가. 작업 공정별 작업내용 <span class="hint">작업마다 신청인과 확인한 뒤 “확인했어요”를 체크해 주세요</span></h3>' +
      j.tasks.map(function(t){
        var p = 'tasks.' + t.id, ts = S.tasks[t.id];
        return '<article class="fs-task" data-task="' + t.id + '">' +
          '<h4>작업 ' + t.order + ' : ' + esc(t.name) + ' <span class="fs-task-state" data-task-state="' + t.id + '"></span></h4>' +
          '<div class="fs-photos">' + (t.photos.length ? t.photos.map(function(ph, i){ return '<img src="assets/factsheet/' + esc(ph.file) + '" alt="작업 ' + t.order + ' ' + esc(t.name) + ' 사진 ' + (i + 1) + '" loading="lazy">'; }).join('') : '<span class="muted">원본에 사진 없음</span>') + '</div>' +
          '<p class="fs-desc">' + esc(t.referenceDescription) + '</p><p class="muted fs-src">원본 작업설명 그대로 출력돼요. 다른 점은 아래 “차이점”에 적어 주세요.</p>' +
          chipRow('수행 여부', p + '.performedText', ['수행', '미수행']) +
          '<div class="grid">' + fld('수행하였으나 작업내용이 다른 경우(차이점)', p + '.diff', { area: true, rows: 2, max: 1500, wide: true }) + '</div>' +
          when(p + '.performedText=수행', chipRow('작업빈도', p + '.freqText', ['상시 작업', '간헐 작업']) +
            when(p + '.freqText=간헐 작업', '<div class="grid">' + fld('1주', p + '.perWeek', { num: true, max: 3, unit: '회 정도 수행' }) + '</div>') +
            '<div class="grid">' + fld('1일 중 해당 작업 수행 시간', p + '.hours', { num: true, max: 5, unit: '시간' }) + fld('1일 전체 작업 시간에서 차지하는 비율', p + '.ratio', { num: true, max: 5, unit: '%' }) + '</div>') +
          when(p + '.performedText=미수행', '<p class="muted">미수행이면 빈도·시간 칸은 비워서 출력해요.</p>') +
          '<p class="fs-task-err" data-task-err="' + t.id + '" aria-live="polite"></p>' +
          '<label class="fs-check fs-confirm"><input type="checkbox" data-bool="' + p + '.confirmed"' + (ts.confirmed ? ' checked' : '') + '> 이 작업 내용을 신청인과 확인했어요</label>' +
          '</article>';
      }).join('');
  }

  function extraHtml(){
    var j = job();
    var lines = String(j.additionalQuestionsReference || '').split('\n');
    return '<h3 class="fs-sub">나. 추가 확인 사항 <span class="hint">원본 질문 그대로 — 답한 것만 출력해요</span></h3><div class="fs-extra">' + lines.map(function(line, li){
      var parts = line.split('□'), html = '';
      parts.forEach(function(seg, k){
        if (k > 0) { var on = !!((S.extra.boxes[li] || {})[k - 1]); html += '<button type="button" class="fs-box" data-qbox="' + li + ':' + (k - 1) + '" aria-pressed="' + on + '" aria-label="선택: ' + esc((parts[k] || '').trim().slice(0, 20) || (parts[k - 1] || '').trim().slice(-20)) + '"></button>'; }
        html += esc(seg);
      });
      var note = /^\s*※/.test(line);
      return '<div class="fs-q"><div class="fs-q-t">' + html + '</div>' + (note ? '' : '<input type="text" data-k="extra.answers.' + li + '" value="' + esc(S.extra.answers[li] || '') + '" maxlength="300" placeholder="답(선택)" aria-label="추가 확인 사항 ' + (li + 1) + '번째 줄 답">') + '</div>';
    }).join('') + '</div>';
  }

  function finalHtml(){
    return '<p class="fs-agree">신청인(작성자)는 상기 작업내용 및 작업사진을 확인하고 본인(신청인)이 수행한 업무내용과 비교하여 동일(유사) 등 상세 내용을 작성하였으므로 현장조사를 대신하여 상기내용 및 사진으로 진행하는 것에 대해 동의합니다.</p>' +
      '<p class="muted">PDF 5번 칸에 위 문구·작성일자·작성자 성명이 들어가고, 서명(인)은 출력 후 자필로 받아요.</p>' +
      '<ul class="fs-checklist" id="fsChecklist"></ul>' +
      '<label class="fs-check fs-confirm"><input type="checkbox" data-bool="final"' + (S.final ? ' checked' : '') + ' id="fsFinal"> 입력 내용과 작업별 확인을 마쳤고 최종 PDF를 만들게요</label>' +
      '<div class="dl-pair"><button type="button" class="btn sm" id="fsPreviewBtn">미리보기</button><button type="button" class="btn sm" id="fsDownload" disabled>최종 PDF 내려받기</button></div>' +
      '<p class="hint-line" id="fsDlHint"></p>' +
      '<div class="foi-preview" id="fsPreviewWrap" hidden><div class="foi-preview-head"><h3 id="fsPreviewTitle">미리보기</h3><button type="button" class="ghost" id="fsPreviewClose">미리보기 닫기</button></div>' +
      '<div class="preview-pages" id="fsPreview"></div></div>';
  }

  // ===== 직종 선택 =====
  function initTasks(j){
    S.tasks = {};
    j.tasks.forEach(function(t){
      var dd = t.draftDefaults || {};
      S.tasks[t.id] = { performed: dd.performed !== false, performedText: dd.performed !== false ? '수행' : '미수행',
        frequency: dd.frequency || 'regular', freqText: dd.frequency === 'intermittent' ? '간헐 작업' : '상시 작업', confirmed: !!dd.confirmed, diff: '', hours: '', ratio: '', perWeek: '' };
    });
  }
  function jobEdited(){
    if (!S.jobId) return false;
    if (S.work.desc != null || S.work.agree || S.work.disagreeText) return true;
    if (Object.keys(S.extra.boxes).length || Object.keys(S.extra.answers).some(function(k){ return S.extra.answers[k]; })) return true;
    return Object.keys(S.tasks).some(function(id){ var t = S.tasks[id]; return t.confirmed || t.diff || t.hours || t.ratio || t.perWeek || t.performedText !== '수행' || t.freqText !== '상시 작업'; });
  }
  function selectJob(id){
    if (id === S.jobId) return;
    var nj = DB.jobs.filter(function(j){ return j.id === id; })[0]; if (!nj) return;
    if (jobEdited() && !confirm('직종을 바꾸면 작업별 입력(수행 여부·빈도·시간·차이점·확인), 근무내용 수정·동의 여부, 추가 확인 사항 답이 초기화돼요.\n인적사항·사업장·기초확인사항·직력은 그대로 둬요. 바꿀까요?')) {
      var sel = $('fsJob'); if (sel) sel.value = S.jobId; return;
    }
    var old = job();
    S.jobId = id; initTasks(nj);
    S.work.desc = null; delete S.work.agree; delete S.work.disagreeText;
    S.extra = { boxes: {}, answers: {} };
    if (!S.site.job || (old && S.site.job === old.name)) S.site.job = nj.name;
    S.annex.draft = ''; S.annex.approved = false;
    S.final = false; S.edited = true;
    render();
    msg('');
  }

  // ===== 검증 =====
  function n(v){ var s = String(v == null ? '' : v).trim(); if (!s) return null; var x = Number(s.replace(/,/g, '')); return isFinite(x) ? x : NaN; }
  function validate(){
    var errs = [], warns = [], taskErr = {}, j = job();
    if (!j) { errs.push('직종을 골라 주세요.'); return { errs: errs, warns: warns, taskErr: taskErr }; }
    function D(s){ return /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : ''; }
    if (D(S.site.hireDate) && !S.site.employed && D(S.site.leaveDate) && S.site.leaveDate < S.site.hireDate) errs.push('퇴사일자가 채용일자보다 빨라요.');
    if (D(S.victim.birth) && D(S.victim.injuryDate) && S.victim.injuryDate < S.victim.birth) errs.push('재해일자가 생년월일보다 빨라요.');
    if (D(S.victim.birth) && S.victim.birth > today()) errs.push('생년월일이 오늘 이후예요.');
    [['site.wage', '일당'], ['work.hoursDay', '1일평균 근무시간'], ['work.daysWeek', '1주평균 근무일'], ['work.hoursWeek', '1주평균 근무시간'], ['basic.height', '신장'], ['basic.weight', '체중']].forEach(function(a){
      var x = n(get(a[0])); if (x !== null && (isNaN(x) || x < 0)) errs.push(a[1] + '은(는) 0 이상의 숫자로 적어 주세요.');
    });
    var hd = n(S.work.hoursDay), dw = n(S.work.daysWeek);
    if (hd !== null && hd > 24) errs.push('1일평균 근무시간이 24시간을 넘어요.');
    if (dw !== null && dw > 7) errs.push('1주평균 근무일이 7일을 넘어요.');
    var hw = n(S.work.hoursWeek); if (hw !== null && hw > 168) errs.push('1주평균 근무시간이 168시간을 넘어요.');
    var sumH = 0, sumR = 0, cntH = 0, cntR = 0;
    j.tasks.forEach(function(t){
      var ts = S.tasks[t.id], e = [];
      if (ts.performedText === '수행') {
        var h = n(ts.hours), r = n(ts.ratio), w = n(ts.perWeek);
        if (h !== null) { if (isNaN(h) || h < 0) e.push('수행 시간은 0 이상의 숫자로'); else if (h > 24) e.push('수행 시간이 24시간을 넘어요'); else { if (h === 0) warns.push('작업 ' + t.order + '(' + t.name + ') 수행 시간이 0시간이에요. 미수행이면 “미수행”을 골라 주세요.'); if (hd !== null && !isNaN(hd) && h > hd) e.push('1일평균 근무시간(' + hd + '시간)보다 길어요'); sumH += h; cntH++; } }
        if (r !== null) { if (isNaN(r) || r < 0) e.push('비율은 0 이상의 숫자로'); else if (r > 100) e.push('비율이 100%를 넘어요'); else { if (r === 0) warns.push('작업 ' + t.order + '(' + t.name + ') 비율이 0%예요.'); sumR += r; cntR++; } }
        if (h !== null && r !== null && !isNaN(h) && !isNaN(r) && hd && hd > 0 && h <= 24 && r <= 100) {
          var calc = Math.round(h / hd * 100);
          if (Math.abs(calc - r) > 20) warns.push('작업 ' + t.order + '(' + t.name + '): ' + h + '시간은 1일평균 ' + hd + '시간의 약 ' + calc + '%인데 비율은 ' + r + '%로 적었어요. 맞는지 확인해 주세요(자동으로 고치지 않아요).');
        }
        if (ts.freqText === '간헐 작업' && w !== null && (isNaN(w) || w <= 0 || w > 99 || Math.floor(w) !== w)) e.push('1주 횟수는 1 이상의 정수로');
      }
      if (e.length) { taskErr[t.id] = e; errs.push('작업 ' + t.order + '(' + t.name + '): ' + e.join(', ')); }
    });
    if (cntR && sumR > 100) warns.push('작업별 비율의 합이 ' + sumR + '%로 100%를 넘어요.');
    if (cntH && hd !== null && !isNaN(hd) && sumH > hd) warns.push('작업별 수행 시간의 합(' + sumH + '시간)이 1일평균 근무시간(' + hd + '시간)보다 길어요.');
    var unconf = j.tasks.filter(function(t){ return !S.tasks[t.id].confirmed; });
    return { errs: errs, warns: warns, taskErr: taskErr, unconfirmed: unconf };
  }
  function canFinal(v){ return job() && !v.errs.length && !v.unconfirmed.length && S.final; }

  // ===== 화면 갱신(입력할 때마다) =====
  function refresh(){
    if (!job()) return;
    document.querySelectorAll('#fsForm [data-show]').forEach(function(el){ el.hidden = !evalShow(el.dataset.show); });
    var v = validate();
    job().tasks.forEach(function(t){
      var st = document.querySelector('[data-task-state="' + t.id + '"]'), er = document.querySelector('[data-task-err="' + t.id + '"]');
      if (st) { st.textContent = S.tasks[t.id].confirmed ? '확인됨' : '확인 전'; st.className = 'fs-task-state ' + (S.tasks[t.id].confirmed ? 'ok' : 'warn'); }
      if (er) er.textContent = (v.taskErr[t.id] || []).join(' · ');
    });
    var desc = $('fsDesc'), src = $('fsDescSrc');
    if (src) src.textContent = S.work.desc == null || S.work.desc === job().referenceJobDescription ? '출처: 원본(직종 설명)' : '출처: 직원 수정';
    var items = [];
    v.errs.forEach(function(e){ items.push('<li class="bad">' + esc(e) + '</li>'); });
    if (v.unconfirmed.length) items.push('<li class="bad">확인 안 된 작업: ' + v.unconfirmed.map(function(t){ return '작업 ' + t.order + '(' + esc(t.name) + ')'; }).join(', ') + '</li>');
    v.warns.forEach(function(w){ items.push('<li class="warn">' + esc(w) + '</li>'); });
    if (!items.length) items.push('<li class="ok">입력 확인 완료 — 최종 확인을 체크하면 최종 PDF를 내려받을 수 있어요.</li>');
    var cl = $('fsChecklist'); if (cl) cl.innerHTML = items.join('');
    var dl = $('fsDownload'), hint = $('fsDlHint'), ok = canFinal(v);
    if (dl) dl.disabled = !ok;
    if (hint) hint.textContent = ok ? '최종 PDF에는 “검토용” 표시가 없어요.' : '최종 확인 전에는 “검토용” 표시가 있는 미리보기만 볼 수 있어요.';
    if (desc && S.work.desc == null) desc.value = job().referenceJobDescription;
  }

  // 입력을 고치면 최종 확인은 풀림(다시 확인해야 최종 PDF)
  function changed(keepFinal){ S.edited = true; if (S.final && !keepFinal) { S.final = false; var f = $('fsFinal'); if (f) f.checked = false; } }

  // ===== 이벤트 =====
  function onInput(e){
    var el = e.target;
    if (el.id === 'fsJobQ') { var sel = $('fsJob'); sel.innerHTML = jobOptions(el.value); return; }
    if (el.dataset.k) {
      set(el.dataset.k, el.value);
      if (el.dataset.k === 'work.desc' && el.value === job().referenceJobDescription) S.work.desc = null;
      changed(); refresh();
    }
  }
  function onChange(e){
    var el = e.target;
    if (el.id === 'fsJob') { selectJob(el.value); return; }
    if (el.dataset.bool) {
      set(el.dataset.bool, el.checked);
      changed(el.dataset.bool === 'final');
      if (el.dataset.bool === 'final' && el.checked) {
        var v = validate();
        if (!canFinal(v)) { S.final = false; el.checked = false; msg(v.errs.length ? '고칠 내용이 있어요: ' + v.errs[0] : '확인 안 된 작업이 있어요. 작업마다 “확인했어요”를 체크해 주세요.'); }
        else msg('');
      }
      refresh();
    }
  }
  function onClick(e){
    var b = e.target.closest('button'); if (!b || !root.contains(b)) return;
    if (b.dataset.chip) {
      var path = b.dataset.chip, val = b.dataset.v;
      if (b.dataset.many) { var arr = (get(path) || []).slice(), i = arr.indexOf(val); if (i >= 0) arr.splice(i, 1); else arr.push(val); set(path, arr); }
      else {
        var cur = get(path);
        // 수행/미수행·상시/간헐은 늘 둘 중 하나(배타) — 다시 눌러도 해제하지 않음. 그 밖의 답은 다시 누르면 선택 해제(미선택 허용)
        var exclusive = /\.(performedText|freqText)$/.test(path);
        set(path, cur === val && !exclusive ? undefined : val);
        var tm = /^tasks\.([^.]+)\.(performedText|freqText)$/.exec(path);
        if (tm) { var ts = S.tasks[tm[1]]; ts.performed = ts.performedText === '수행'; ts.frequency = ts.freqText === '간헐 작업' ? 'intermittent' : 'regular'; }
      }
      b.parentNode.querySelectorAll('[data-chip]').forEach(function(x){
        var v2 = get(x.dataset.chip); x.setAttribute('aria-pressed', String(x.dataset.many ? (v2 || []).indexOf(x.dataset.v) >= 0 : v2 === x.dataset.v));
      });
      changed(); refresh(); return;
    }
    if (b.dataset.region) {
      var r = S.regions[b.dataset.region] || (S.regions[b.dataset.region] = {});
      r.on = !r.on; b.setAttribute('aria-pressed', String(r.on)); changed(); refresh(); return;
    }
    if (b.dataset.qbox) {
      var q = b.dataset.qbox.split(':'), bx = S.extra.boxes[q[0]] || (S.extra.boxes[q[0]] = {});
      bx[q[1]] = !bx[q[1]]; if (!bx[q[1]]) delete bx[q[1]]; if (!Object.keys(bx).length) delete S.extra.boxes[q[0]];
      b.setAttribute('aria-pressed', String(!!bx[q[1]])); changed(); refresh(); return;
    }
    if (b.dataset.rowAdd) { S.career[b.dataset.rowAdd].push({}); changed(); rerenderCareer(); return; }
    if (b.dataset.rowDel) { var rd = b.dataset.rowDel.split(':'); S.career[rd[0]].splice(+rd[1], 1); changed(); rerenderCareer(); return; }
    if (b.id === 'fsDescRestore') {
      if (S.work.desc != null && S.work.desc !== job().referenceJobDescription && !confirm('수정한 근무내용을 지우고 원본 설명으로 되돌릴까요?')) return;
      S.work.desc = null; $('fsDesc').value = job().referenceJobDescription; changed(); refresh(); return;
    }
    if (b.id === 'fsDraftBtn') { makeDraft(); return; }
    if (b.id === 'fsPreviewBtn') { doPreview(); return; }
    if (b.id === 'fsPreviewClose') { pvToken++; $('fsPreviewWrap').hidden = true; $('fsPreview').innerHTML = ''; return; }
    if (b.id === 'fsDownload') { doDownload(b); return; }
    if (b.id === 'fsReset') {
      if (hasData() && !confirm('입력한 내용을 모두 지우고 새로 작성할까요?')) return;
      clearAll(); msg('새로 작성할 수 있어요.', true); return;
    }
  }
  function rerenderCareer(){
    var y = window.scrollY, tmp = document.createElement('div'); tmp.innerHTML = careerBlocks();
    root.querySelectorAll('.fs-career').forEach(function(el){ el.replaceWith(tmp.firstElementChild); });
    window.scrollTo(0, y); refresh();
  }

  // 선택 부위 관련 업무내용 초안 — 원본 작업설명에서 부위 관련 표현이 있는 문장을 그대로 모음(규칙 기반, 새 사실 없음)
  var KEYS = {
    neck: ['목을', '목이', '고개', '경추', '머리를 숙', '올려다', '머리 위', '목 부위'],
    shoulder_upper_arm: ['어깨', '팔을 올', '팔을 들', '머리 위', '위팔', '팔을 뻗', '팔을 앞으로', '양팔'],
    elbow_forearm: ['팔꿈치', '아래팔', '전완', '팔을 굽', '비틀', '망치', '돌려'],
    hand_wrist: ['손목', '손가락', '쥐고', '쥔', '잡고', '움켜', '양손', '한손', '손으로'],
    back_hip: ['허리', '고관절', '굽히', '굽혀', '숙이', '숙여', '들어 올', '들어올', '들고'],
    knee_ankle: ['무릎', '쪼그', '쭈그', '발목', '앉아', '앉은', '계단', '사다리']
  };
  function makeDraft(){
    var j = job(), sel = REGIONS.filter(function(r){ return S.regions[r.id] && S.regions[r.id].on; });
    if (!sel.length) { msg('먼저 신체 부위를 골라 주세요.'); return; }
    if (S.annex.draft && !confirm('지금 초안을 지우고 다시 만들까요?')) return;
    var out = [];
    sel.forEach(function(r){
      out.push('[' + r.label + (S.regions[r.id].side ? ' · ' + S.regions[r.id].side : '') + ']');
      var hit = 0;
      j.tasks.forEach(function(t){
        String(t.referenceDescription).split(/\n/).map(function(s){ return s.replace(/^[-\s]+/, '').trim(); }).filter(Boolean).forEach(function(s){
          if (KEYS[r.id].some(function(k){ return s.indexOf(k) >= 0; })) { out.push('- 작업 ' + t.order + ' ' + t.name + ': “' + s + '”'); hit++; }
        });
      });
      if (!hit) out.push('- 원본 작업설명에서 이 부위와 관련된 표현을 찾지 못했어요. 직접 확인해 주세요.');
      out.push('');
    });
    S.annex.draft = out.join('\n').trim(); S.annex.approved = false; changed(); render();
    msg('초안을 만들었어요. 내용을 확인·수정한 뒤 승인해야 별지에 들어가요.', true);
  }

  // ===== PDF =====
  function input(){
    var j = job();
    var tasks = {};
    j.tasks.forEach(function(t){ var ts = S.tasks[t.id]; tasks[t.id] = { performed: ts.performedText === '수행', frequency: ts.freqText === '간헐 작업' ? 'intermittent' : 'regular', perWeek: ts.perWeek, hours: ts.hours, ratio: ts.ratio, diff: ts.diff }; });
    var regionList = REGIONS.filter(function(r){ return S.regions[r.id] && S.regions[r.id].on; }).map(function(r){ return { id: r.id, label: r.label, side: S.regions[r.id].side || '' }; });
    var w = Object.assign({}, S.work); if (w.desc == null) w.desc = j.referenceJobDescription;
    return { victim: S.victim, writer: S.writer, branch: S.branch, site: Object.assign({}, S.site, { employed: !!S.site.employed }), basic: S.basic, work: w,
      career: S.career, tasks: tasks, extra: S.extra, diagnosis: S.diagnosis, regions: regionList.length ? regionList : null, regionList: regionList,
      annex: { print: !!S.annex.print, draft: S.annex.approved ? S.annex.draft : '' } };
  }
  async function doPreview(){
    var v = validate(), draft = !canFinal(v), token = ++pvToken, box = $('fsPreview');
    $('fsPreviewWrap').hidden = false; $('fsPreviewTitle').textContent = '미리보기 · ' + job().name + (draft ? ' (검토용)' : ' (최종)');
    box.innerHTML = '<p class="muted">PDF를 만드는 중…</p>';
    try {
      var out = await TaeFactsheetPdf.build(input(), job(), { draft: draft });
      if (token !== pvToken) return;
      if (out.warnings.length) msg(out.warnings.join(' '));
      await TAEUI.pdfLibs();
      var pdf = await pdfjsLib.getDocument({ data: out.bytes.slice(0), isEvalSupported: false }).promise;
      if (token !== pvToken) { pdf.destroy(); return; }
      box.innerHTML = '';
      var wd = Math.min(box.clientWidth || 600, 820), dpr = Math.min(2, window.devicePixelRatio || 1);
      for (var i = 1; i <= pdf.numPages; i++) {
        var page = await pdf.getPage(i), base = page.getViewport({ scale: 1 }), sc = wd / base.width, vp = page.getViewport({ scale: sc * dpr });
        var fig = document.createElement('figure'), cv = document.createElement('canvas');
        cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height); cv.style.width = Math.floor(base.width * sc) + 'px';
        fig.appendChild(cv); var cap = document.createElement('figcaption'); cap.textContent = i + ' / ' + pdf.numPages; fig.appendChild(cap);
        if (token !== pvToken) { pdf.destroy(); return; }
        box.appendChild(fig);
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      }
      pdf.destroy();
    } catch (err) { if (token === pvToken) box.innerHTML = '<p class="status bad">' + esc(err.message || '미리보기를 만들지 못했어요.') + '</p>'; }
  }
  async function doDownload(btn){
    var v = validate();
    if (!canFinal(v)) { msg('최종 확인을 마친 뒤 내려받을 수 있어요.'); return; }
    btn.disabled = true; var label = btn.textContent; btn.textContent = '만드는 중…';
    try {
      var j = job(), out = await TaeFactsheetPdf.build(input(), j, { draft: false });
      var name = TaeFactsheetPdf.fileName(j, S.writer.date || today());
      var url = URL.createObjectURL(new Blob([out.bytes], { type: 'application/pdf' }));
      var a = document.createElement('a'); a.href = url; a.download = name; a.hidden = true; document.body.appendChild(a); a.click();
      setTimeout(function(){ a.remove(); URL.revokeObjectURL(url); }, 30000);
      try {
        var sha = await TaeForms.sha256Hex(out.bytes);
        if (logged[sha]) { msg('다시 내려받았어요: ' + name + ' (같은 파일이라 발급 기록은 한 번만 남겨요)', true); return; }
        // 발급 기록에는 직종(서류 이름)·파일 지문만 보냄 — 이름·생년월일·건강정보는 보내지 않음
        var r = await TAEUI.api('logCreate', { workspace: 'factsheet', bundleKey: j.id, sha256: sha });
        logged[sha] = true;
        msg(r.duplicate ? '다시 내려받았어요: ' + name : '내려받고 발급 기록에 남겼어요: ' + name, true);
      } catch (err) { msg('PDF는 내려받았지만 발급 기록을 남기지 못했어요. ' + (/알 수 없는 서류/.test(err.message) ? '서버 프로그램(Code.gs)을 새 버전으로 바꿔야 기록돼요.' : err.message)); }
    } catch (err) { msg(err.message || 'PDF를 만들지 못했어요.'); }
    finally { btn.textContent = label; refresh(); }
  }

  // ===== 지우기·상태 =====
  function hasData(){ return !!S.jobId || S.edited; }
  function clearAll(){ pvToken++; S = fresh(); logged = {}; if (root && DB) render(); }
  TAEUI.clearFactsheet = clearAll;
  // 사건관리에서 넘어올 때: 사건에 있는 값만 빈칸에 채움(이미 입력한 값은 그대로, 서버 저장 없음)
  TAEUI.factsheetPrefill = function(d){
    d = d || {};
    if (d.worker && !S.victim.name) S.victim.name = d.worker;
    if (d.injuryDate && !S.victim.injuryDate) S.victim.injuryDate = d.injuryDate;
    if (d.diagnosis && !S.diagnosis) S.diagnosis = d.diagnosis;
    if (root && DB) render();
  };
  TAEUI.factsheetHasData = hasData;

  TAEUI.factsheetOpen = async function(){
    root = $('fsRoot');
    if (DB) { if (!root.firstChild) render(); return; }
    root.innerHTML = '<p class="muted">직종 자료를 불러오는 중…</p>';
    try {
      var APP_V = (document.querySelector('meta[name="app-version"]') || {}).content || '';
      var r = await fetch('assets/factsheet/jobs.json' + (APP_V ? '?v=' + APP_V : ''), { cache: 'no-cache' });
      if (!r.ok) throw new Error();
      DB = await r.json(); REGIONS = (DB.guideline && DB.guideline.bodyRegions) || [];
      render();
      root.addEventListener('input', onInput);
      root.addEventListener('change', onChange);
      root.addEventListener('click', onClick);
    } catch (e) { root.innerHTML = '<p class="status bad">직종 자료를 불러오지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.</p>'; }
  };
})();
