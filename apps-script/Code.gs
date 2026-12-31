/**
 * 노무법인 태(泰) 통합 업무시스템 서버 (Google Apps Script)
 *
 * 이 스크립트는 구글 시트에 붙여서(확장 프로그램 > Apps Script) 사용합니다.
 *  - '계정' 시트: 직원 계정 (비밀번호는 해시로만 저장)
 *  - '발급기록' 시트: 다운로드·팩스 발급 기록 (언제·누가·업무·서류·위임자 이름·수임자 이름·방식·파일 지문 — 주민등록번호는 기록하지 않음)
 *  - '팩스발송' 시트: 팩스 보내기 요청과 결과. 보낼 PDF 는 중계 서버가 가져갈 때까지만 드라이브에 잠시 두고 바로 지움
 *  - '정보공개_팩스수신처' 시트: 정보공개 청구서를 받는 근로복지공단 부서·팩스번호(관리자만 등록·수정, 직원은 사용 중인 곳 조회 — 발송은 검증완료만)
 *    4대보험 청구의 수신처(국민연금 관할지사 자료·근로복지공단 고정 번호)와는 따로 관리
 *
 * 팩스 설정(편집기 왼쪽 톱니바퀴 '프로젝트 설정' → 스크립트 속성):
 *  - FAX_MODE  : test(기본, 실제로 보내지 않음) 또는 relay(클라우드 중계 서버를 거쳐 하나팩스로 보냄)
 *  - RELAY_KEY : 중계 서버 비밀키(중계 서버 설정 파일과 같은 값). relay 모드에서 필수
 *
 * 처음 한 번: 편집기에서 setup 함수를 실행하세요. 관리자 계정(admin)과 임시 비밀번호가
 * 실행 로그에 표시됩니다. 그다음 [배포 > 새 배포 > 웹 앱]으로 배포하고 URL을 config.js에 넣으세요.
 */

// 서버 코드 버전 — 화면이 이 값을 보고 '예전 서버' 안내를 띄움. Code.gs 를 바꿀 때마다 올림
var SERVER_VERSION = '20261231d';
var SHEET_USERS = '계정';
var SHEET_LOG = '발급기록';
var USER_HEADERS = ['아이디', '이름', '역할', '상태', '솔트', '비밀번호해시', '비밀번호변경필요', '생성일', '마지막로그인'];
// 기존 기록과 맞도록 새 칸은 항상 뒤에 붙임 — 예전 줄은 그 칸이 비어 있음(업무가 비면 4대보험 청구)
var LOG_HEADERS = ['일시', '아이디', '작성자', '서류', '파일 지문(SHA-256)', '위임자', '수임자', '업무', '방식', '받는 곳', '팩스 작업번호'];
var L = { at: 0, id: 1, writer: 2, doc: 3, sha: 4, delegator: 5, delegatee: 6, ws: 7, method: 8, to: 9, job: 10 };
var SHEET_FAX = '팩스발송';
var FAX_HEADERS = ['작업번호', '요청일시', '아이디', '작성자', '업무', '서류', '받는 곳', '받는 번호', '쪽수', '상태', '결과코드', '결과',
                   '전송시작', '전송종료', '파일 지문(SHA-256)', '임시파일ID', '위임자', '수임자', '모드'];
var F = { job: 0, at: 1, id: 2, writer: 3, ws: 4, doc: 5, to: 6, number: 7, pages: 8, status: 9, code: 10, result: 11,
          start: 12, end: 13, sha: 14, file: 15, delegator: 16, delegatee: 17, mode: 18 };
// 사이트 주소 — 팩스 받는 번호가 공식 확인된 번호인지 사이트의 관할지사 자료로 확인할 때 씀(스크립트 속성 SITE_URL 로 바꿀 수 있음)
var SITE_URL = 'https://tae-open.github.io/cplatae/';
// 업무 → 화면 이름. 새 업무(평균임금 등)를 열 때 DOCS 에 그 업무의 서류 이름을 추가
var WORKSPACES = { insurance: '4대보험 청구', 'average-wage': '평균임금', 'hearing-loss': '난청',
                   musculoskeletal: '근골격계', pneumoconiosis: '진폐', factsheet: '사실관계확인서' };
var DUP_WINDOW_MS = 10 * 60 * 1000;   // 같은 직원이 같은 파일을 10분 안에 다시 받으면 한 번만 기록
// 화면의 내려받기 버튼(묶음) → 서류 이름. 이 목록에 없는 값은 기록하지 않음
var DOCS = {
  insurance: {
    nps: '국민연금 증명원 발급 신청서',
    tax_income: '소득금액증명원 발급 신청서 및 위임장',
    tax_daily: '일용근로소득증명원 발급 신청서 및 위임장',
    tax_all: '세무서 제출서류 일괄(소득금액증명원·일용근로소득증명원)',
    comwel: '고용보험 발급 신청서 및 위임장'
  },
  // 직종별 사실관계확인서: 화면 직종 번호(assets/factsheet/jobs.json 의 id) → 기록에 남길 서류 이름(직종).
  // 기록에는 생성일시·직종·담당자(로그인 계정)만 남김 — 재해자 이름·건강정보는 받지도 저장하지도 않음
  factsheet: {
    '1': '사실관계 확인서(형틀목공)',
    '2': '사실관계 확인서(미장공)',
    '3': '사실관계 확인서(조적공)',
    '4': '사실관계 확인서(내장(인테리어)목공)',
    '5': '사실관계 확인서(철근공)',
    '6': '사실관계 확인서(비계공)',
    '7': '사실관계 확인서(용접공)',
    '8': '사실관계 확인서(배관공)',
    '9': '사실관계 확인서(가시설공)',
    '10': '사실관계 확인서(타일공)',
    '11': '사실관계 확인서(건축석공)',
    '12': '사실관계 확인서(철골공)',
    '13': '사실관계 확인서(전기공_내선(신축건물))',
    '13-1': '사실관계 확인서(전기공_외선)',
    '14': '사실관계 확인서(도장공_건설(내벽))',
    '15': '사실관계 확인서(견출공)',
    '16': '사실관계 확인서(터널공)',
    '17': '사실관계 확인서(플랜트배관공)',
    '18': '사실관계 확인서(플랜트용접공)',
    '19': '사실관계 확인서(건물청소원)',
    '20': '사실관계 확인서(중량물배달원)',
    '21': '사실관계 확인서(급식조리원)',
    '22': '사실관계 확인서(환경미화원)',
    '23': '사실관계 확인서(보육교사)',
    '24': '사실관계 확인서(요양보호사(시설))',
    '25': '사실관계 확인서(요양보호사(재가))',
    '26': '사실관계 확인서(객실청소원)',
    '27': '사실관계 확인서(섬유직조공)',
    '28': '사실관계 확인서(자동차정비공)',
    '29': '사실관계 확인서(외선전공(통신주설치))',
    '30': '사실관계 확인서(채탄원(선산부, 후산부))',
    '30-1': '사실관계 확인서(굴진원(선산부, 후산부))',
    '30-2': '사실관계 확인서(보갱원(선산부, 후산부))',
    '31': '사실관계 확인서(벌목공)',
    '32': '사실관계 확인서(점검원(청소원))'
  }
};
var BUNDLE_NAMES = DOCS.insurance;   // 예전 코드 호환
var COL = { id: 0, name: 1, role: 2, status: 3, salt: 4, hash: 5, mustChange: 6, created: 7, lastLogin: 8 };
var SESSION_SECONDS = 6 * 60 * 60;   // 로그인 유지 6시간 (CacheService 최대치)
var MAX_FAILS = 5;                   // 비밀번호 5번 틀리면
var LOCK_SECONDS = 15 * 60;          // 15분 잠금
var HASH_ROUNDS = 300;              // 예전 방식(소금값에 r…$ 표시가 없는 계정) — 로그인하면 아래 강도로 자동으로 바뀜
var HASH_ROUNDS_NEW = 1500;         // 새 비밀번호의 해시 반복 횟수(소금값 앞에 r1500$ 로 기록)

// ===================== 진입점 =====================

function doGet() {
  return json_({ ok: true, service: 'taeui-4insurance', serverVersion: SERVER_VERSION, time: new Date().toISOString() });
}

function doPost(e) {
  var t0 = Date.now();
  resetMemo_();   // 한 번의 요청 안에서만 쓰는 임시 기억(시트 객체·읽은 줄)
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: '요청 형식이 올바르지 않아요.' });
  }
  try {
    var route = ROUTES[req.action];
    if (!route) throw appError_('알 수 없는 요청이에요.');
    var result = route(req) || {};
    result.ok = true;
    result.ms = Date.now() - t0;   // 서버 처리 시간(속도 측정용, 개인정보 아님)
    return json_(result);
  } catch (err) {
    if (err && err.isApp) return json_({ ok: false, error: err.message, code: err.code || '' });
    console.error(err);
    return json_({ ok: false, error: '서버에서 오류가 났어요. 잠시 후 다시 시도해 주세요.' });
  }
}

var ROUTES = {
  login: login_,
  logout: logout_,
  me: me_,
  changePassword: changePassword_,
  logCreate: logCreate_,
  myLogs: myLogs_,
  'admin.listUsers': adminListUsers_,
  'admin.addUser': adminAddUser_,
  'admin.updateUser': adminUpdateUser_,
  'admin.resetPassword': adminResetPassword_,
  'admin.listLogs': adminListLogs_,
  'records.search': recordsSearch_,
  'fax.info': faxInfo_,
  'fax.send': faxSend_,
  'fax.status': faxStatus_,
  'relay.poll': relayPoll_,
  'relay.report': relayReport_,
  'foi.recipients': foiRecipients_,
  'admin.foiRcp.list': adminFoiRcpList_,
  'admin.foiRcp.save': adminFoiRcpSave_,
  'admin.foiRcp.setActive': adminFoiRcpSetActive_,
  'admin.foiRcp.delete': adminFoiRcpDelete_,
  'admin.foiRcp.import': adminFoiRcpImport_,
  'foi.contents': foiContents_,
  'admin.foiContent.save': adminFoiContentSave_
};

// ===================== 최초 설정 =====================

/** 편집기에서 한 번 실행: 시트를 만들고 관리자 계정을 만듭니다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEET_USERS, USER_HEADERS);
  ensureSheet_(ss, SHEET_LOG, LOG_HEADERS);
  ensureSheet_(ss, SHEET_FAX, FAX_HEADERS);
  foiRcpSheet_();
  var seeded = foiRcpSeed_();   // 정보공개 팩스 수신처 최초 105건(처음 한 번, 중복은 건너뜀)
  if (seeded) console.log('정보공개 팩스 수신처 최초 등록: 추가 ' + seeded.added + '건, 건너뜀 ' + seeded.skipped + '건');
  foiContentSheet_();   // 정보공개 기본 청구 내용(처음 한 번 기본값 4개 등록, 이미 있으면 그대로)
  [SHEET_STAFF, SHEET_PERMS, SHEET_CASES, SHEET_CASE_HIST, SHEET_ACCESS].forEach(wmSheet_);   // 업무관리 시트(없으면 만듦, 있으면 그대로)
  imSheet_(SHEET_IMPORT_LOG); Object.keys(IM_TABLES).forEach(function (k) { imSheet_(IM_TABLES[k].sheet); });   // 데이터 가져오기 시트
  var users = readUsers_();
  var hasAdmin = users.some(function (u) { return u.role === '관리자'; });
  if (hasAdmin) {
    console.log('관리자 계정이 이미 있어요. 새로 만들지 않았습니다.');
    return;
  }
  var temp = tempPassword_();
  appendUser_('admin', '관리자', '관리자', temp);
  var msg = '관리자 계정을 만들었어요.\n아이디: admin\n임시 비밀번호: ' + temp + '\n처음 로그인할 때 새 비밀번호로 바꾸게 됩니다.';
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* 편집기에서 실행하면 UI가 없을 수 있어요 */ }
}

/** 관리자 비밀번호를 잊었을 때: 편집기에서 실행하면 admin 계정에 새 임시 비밀번호를 발급합니다. */
function resetAdminPassword() {
  var temp = tempPassword_();
  setPassword_('admin', temp, true);
  updateUserField_('admin', COL.status, '사용');
  CacheService.getScriptCache().remove('fail:admin');
  console.log('admin 임시 비밀번호: ' + temp);
}

// ===================== 인증 =====================

function login_(req) {
  var id = cleanId_(req.id);
  var pw = String(req.password || '');
  if (!id || !pw) throw appError_('아이디와 비밀번호를 입력해 주세요.');
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('fail:' + id) || 0);
  if (fails >= MAX_FAILS) throw appError_('비밀번호를 여러 번 틀려서 15분 동안 로그인할 수 없어요.');

  var user = findUser_(id);
  if (!user || user.hash !== hash_(pw, user.salt)) {
    cache.put('fail:' + id, String(fails + 1), LOCK_SECONDS);
    var left = MAX_FAILS - fails - 1;
    throw appError_('아이디 또는 비밀번호가 맞지 않아요.' + (left > 0 && left <= 2 ? ' (' + left + '번 더 틀리면 15분 잠김)' : ''));
  }
  if (user.status !== '사용') throw appError_('사용이 중지된 계정이에요. 관리자에게 문의해 주세요.');
  cache.remove('fail:' + id);
  if (!/^r\d{3,6}\$/.test(String(user.salt || ''))) {   // 예전 해시 → 더 강한 해시로 바꿔 저장(비밀번호·세션은 그대로)
    try { var ns = newSalt_(); updateUserField_(user.id, COL.salt, ns); updateUserField_(user.id, COL.hash, hash_(pw, ns)); cacheDrop_('users'); } catch (e) { /* 실패해도 로그인은 계속 */ }
  }

  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('s:' + token, user.id + '|' + sessionVersion_(user.id), SESSION_SECONDS);
  updateUserField_(user.id, COL.lastLogin, new Date());
  return { token: token, user: publicUser_(user) };
}

function logout_(req) {
  if (req.token) CacheService.getScriptCache().remove('s:' + req.token);
  return {};
}

function me_(req) {
  return { user: publicUser_(auth_(req)) };
}

function changePassword_(req) {
  var user = auth_(req, { allowMustChange: true });
  if (user.role !== '관리자') throw appError_('직원 계정의 비밀번호는 관리자만 바꿀 수 있어요.');
  if (user.hash !== hash_(String(req.current || ''), user.salt)) throw appError_('현재 비밀번호가 맞지 않아요.');
  var next = String(req.next || '');
  checkPassword_(next);
  if (next === String(req.current)) throw appError_('새 비밀번호는 현재 비밀번호와 달라야 해요.');
  setPassword_(user.id, next, false);
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('s:' + token, user.id + '|' + sessionVersion_(user.id), SESSION_SECONDS);
  return { user: publicUser_(findUser_(user.id)), token: token };
}

/** 토큰을 확인하고 최신 계정 정보를 돌려줍니다. */
function auth_(req, opts) {
  opts = opts || {};
  var token = String(req.token || '');
  var saved = token ? CacheService.getScriptCache().get('s:' + token) : null;
  var parts = saved ? String(saved).split('|') : [];
  var id = parts[0];
  if (!id) throw appError_('로그인이 필요해요. 다시 로그인해 주세요.', 'AUTH');
  if (parts[1] !== sessionVersion_(id)) {   // 비밀번호가 바뀌면 그 전에 로그인한 화면은 모두 로그아웃
    CacheService.getScriptCache().remove('s:' + token);
    throw appError_('비밀번호가 바뀌어 로그아웃됐어요. 새 비밀번호로 다시 로그인해 주세요.', 'AUTH');
  }
  var user = findUser_(id);
  if (!user || user.status !== '사용') {
    CacheService.getScriptCache().remove('s:' + token);
    throw appError_('사용할 수 없는 계정이에요. 관리자에게 문의해 주세요.', 'AUTH');
  }
  if (user.mustChange && !opts.allowMustChange) throw appError_('먼저 비밀번호를 바꿔 주세요.', 'MUST_CHANGE');
  if (opts.admin && user.role !== '관리자') throw appError_('관리자만 할 수 있어요.', 'FORBIDDEN');
  return user;
}

// ===================== 작성 이력 =====================

function logCreate_(req) {
  var user = auth_(req);
  var ws = String(req.workspace || 'insurance');
  var name = DOCS[ws] && DOCS[ws][String(req.bundleKey || '')];
  if (!name) throw appError_('알 수 없는 서류예요.');
  var sha = String(req.sha256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) throw appError_('파일 지문 형식이 올바르지 않아요.');
  var delegator = safe_(req.delegatorName, 20), delegatee = safe_(req.delegateeName, 20);
  if (ws === 'factsheet') delegator = delegatee = '';   // 사실관계확인서는 직종·담당자만 기록(개인정보 받지 않음)
  var duplicate = false;
  withLock_(function () {
    var sh = sheet_(SHEET_LOG), last = sh.getLastRow(), now = Date.now();
    if (last >= 2) {   // 최근 30줄에서 같은 직원·같은 파일 다운로드가 10분 안에 기록됐는지
      var from = Math.max(2, last - 29);
      var recent = sh.getRange(from, 1, last - from + 1, LOG_HEADERS.length).getValues();
      duplicate = recent.some(function (r) {
        var at = r[0] instanceof Date ? r[0].getTime() : Date.parse(r[0]);
        return String(r[L.id]) === user.id && String(r[L.sha]) === sha && String(r[L.method] || '다운로드') === '다운로드' && now - at < DUP_WINDOW_MS;
      });
    }
    if (!duplicate) sh.appendRow([new Date(), user.id, user.name, name, sha, delegator, delegatee, WORKSPACES[ws], '다운로드', '', '']);
  });
  return { duplicate: duplicate };
}

function myLogs_(req) {
  var user = auth_(req);
  return { logs: readLogs_(function (r) { return r.id === user.id; }, 200) };
}

function adminListLogs_(req) {
  auth_(req, { admin: true });
  return { logs: readLogs_(null, 500) };
}

function readLogs_(filter, limit) {
  var sh = sheet_(SHEET_LOG);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var rows = sh.getRange(2, 1, n, LOG_HEADERS.length).getValues();
  var out = [];
  for (var i = rows.length - 1; i >= 0 && out.length < limit; i--) {
    var item = logItem_(rows[i]);
    if (!filter || filter(item)) out.push(item);
  }
  return out;
}

function logItem_(r) {
  return { at: toIso_(r[L.at]), id: String(r[L.id]), writer: String(r[L.writer]), doc: String(r[L.doc]), sha256: String(r[L.sha]),
           delegator: String(r[L.delegator] || ''), delegatee: String(r[L.delegatee] || ''),
           workspace: String(r[L.ws] || '4대보험 청구'), method: String(r[L.method] || '다운로드'),
           to: String(r[L.to] || ''), job: String(r[L.job] || '') };
}

// ===================== 발급 기록 검색 =====================
// 시트의 모든 기록을 대상으로 찾음(개수 제한 없음). 화면에는 최근 것부터 한 번에 최대 100건씩 보냄.
// 직원은 자기 계정 기록만, 관리자는 전체(계정을 골라 볼 수 있음). 내보내기(export)는 조건에 맞는 기록을 최대 5,000건까지.

function kstDate_(v) {
  var d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? '' : new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function recordsSearch_(req) {
  // 같은 직원이 같은 서류 파일(파일 지문)로 한 다운로드·팩스는 한 줄로 묶음 → 발급 일시·업무·서류·위임자·수임자·PDF 다운로드·팩스·발급 계정
  var user = auth_(req);
  var admin = user.role === '관리자';
  var account = admin ? String(req.account || '') : user.id;    // 빈 값 = 전체(관리자만)
  var from = String(req.from || ''), to = String(req.to || '');
  var ws = String(req.workspace || '');
  var q = String(req.q || '').replace(/\s+/g, '').slice(0, 30);
  var exportAll = !!req.export;
  var limit = exportAll ? 5000 : Math.min(100, Math.max(1, Number(req.limit) || 50));
  var offset = exportAll ? 0 : Math.max(0, Number(req.offset) || 0);
  var sh = sheet_(SHEET_LOG), n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, LOG_HEADERS.length).getValues() : [];
  var faxes = faxMap_();
  var groups = {}, order = [];
  for (var i = 0; i < rows.length; i++) {
    var it = logItem_(rows[i]);
    if (account && it.id !== account) continue;
    if (ws && it.workspace !== ws) continue;
    var key = it.id + '|' + (it.sha256 || ('row' + i));
    var g = groups[key];
    if (!g) {
      g = groups[key] = { at: it.at, last: it.at, id: it.id, writer: it.writer, workspace: it.workspace, doc: it.doc, sha256: it.sha256,
                          delegator: it.delegator, delegatee: it.delegatee, downloads: 0, downloadAt: '', faxes: [] };
      order.push(key);
    }
    if (it.at < g.at) g.at = it.at;
    if (it.at > g.last) g.last = it.at;
    if (!g.delegator && it.delegator) g.delegator = it.delegator;
    if (!g.delegatee && it.delegatee) g.delegatee = it.delegatee;
    if (it.method === '팩스') {
      var f = faxes[it.job] || {};
      g.faxes.push({ at: it.at, to: it.to, status: f.status || '확인 중', result: f.result || '', job: it.job });
    } else {
      g.downloads++; if (!g.downloadAt || it.at > g.downloadAt) g.downloadAt = it.at;
    }
  }
  var list = [], counts = { download: 0, fax: 0 }, byWs = {};
  for (var k = 0; k < order.length; k++) {
    var gr = groups[order[k]], d = kstDate_(gr.at);
    if (from && d < from) continue;
    if (to && d > to) continue;
    if (q && (gr.delegator + gr.delegatee + gr.doc + gr.writer + gr.faxes.map(function (x) { return x.to; }).join('')).replace(/\s+/g, '').indexOf(q) < 0) continue;
    if (gr.downloads) counts.download++;
    if (gr.faxes.length) counts.fax++;
    byWs[gr.workspace] = (byWs[gr.workspace] || 0) + 1;
    list.push(gr);
  }
  list.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });   // 최근 발급이 맨 위
  var page = list.slice(offset, offset + limit);
  return { rows: page, total: list.length, counts: counts, byWorkspace: byWs, offset: offset,
           nextOffset: offset + page.length < list.length ? offset + page.length : null,
           accounts: admin ? readUsers_().map(function (u) { return { id: u.id, name: u.name }; }) : null };
}

// ===================== 계정 관리 (관리자) =====================

function adminListUsers_(req) {
  auth_(req, { admin: true });
  return { users: readUsers_().map(publicUser_) };
}

function adminAddUser_(req) {
  auth_(req, { admin: true });
  var id = cleanId_(req.id);
  if (!/^[a-z0-9._-]{3,30}$/.test(id)) throw appError_('아이디는 영문 소문자·숫자·.-_ 로 3~30자여야 해요.');
  var name = safe_(req.name, 30);
  if (!name) throw appError_('이름을 입력해 주세요.');
  var role = req.role === '관리자' ? '관리자' : '직원';
  var direct = String(req.password || '');
  if (direct) checkPassword_(direct);
  var password = direct || tempPassword_();
  // 직원(공용) 계정은 본인이 비밀번호를 바꿀 수 없으므로 처음 로그인 때 바꾸라고 하지 않음
  var mustChange = role === '관리자' && !direct;
  withLock_(function () {
    if (findUser_(id)) throw appError_('이미 있는 아이디예요.');
    appendUser_(id, name, role, password, mustChange);
  });
  return { user: publicUser_(findUser_(id)), tempPassword: direct ? '' : password };
}

function adminUpdateUser_(req) {
  var me = auth_(req, { admin: true });
  var id = cleanId_(req.id);
  var target = findUser_(id);
  if (!target) throw appError_('없는 계정이에요.');
  var role = req.role === undefined ? target.role : (req.role === '관리자' ? '관리자' : '직원');
  var status = req.status === undefined ? target.status : (req.status === '중지' ? '중지' : '사용');
  if (id === me.id && (role !== '관리자' || status !== '사용')) throw appError_('내 계정은 관리자 권한을 빼거나 중지할 수 없어요.');
  withLock_(function () {
    if (req.name !== undefined) {
      var name = safe_(req.name, 30);
      if (!name) throw appError_('이름을 입력해 주세요.');
      updateUserField_(id, COL.name, name);
    }
    updateUserField_(id, COL.role, role);
    updateUserField_(id, COL.status, status);
  });
  if (status !== '사용') endSessions_(id);
  return { user: publicUser_(findUser_(id)) };
}

/** 관리자가 계정 비밀번호를 정함(직접 입력 또는 자동 생성). 관리자 본인 비밀번호를 다시 확인하고,
 *  그 계정으로 이미 로그인한 화면은 모두 로그아웃시킴. */
function adminResetPassword_(req) {
  var me = auth_(req, { admin: true });
  if (me.hash !== hash_(String(req.adminPassword || ''), me.salt)) throw appError_('관리자 비밀번호가 맞지 않아요.');
  var id = cleanId_(req.id);
  var target = findUser_(id);
  if (!target) throw appError_('없는 계정이에요.');
  var direct = String(req.password || '');
  if (direct) checkPassword_(direct);
  var password = direct || tempPassword_();
  var mustChange = target.role === '관리자' && !direct && id !== me.id;
  withLock_(function () { setPassword_(id, password, mustChange); });
  CacheService.getScriptCache().remove('fail:' + id);
  if (id === me.id) {   // 내 비밀번호를 바꿨으면 지금 화면은 새 세션으로 이어 줌
    var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
    CacheService.getScriptCache().put('s:' + token, id + '|' + sessionVersion_(id), SESSION_SECONDS);
    return { tempPassword: direct ? '' : password, token: token };
  }
  return { tempPassword: direct ? '' : password };
}

// ===================== 팩스 보내기 =====================
// 화면(브라우저) → fax.send: PDF 와 받는 곳을 받아 '팩스발송' 시트에 요청을 남김
//   - test 모드: 실제로 보내지 않고 바로 '테스트 완료'(PDF 는 저장하지 않음)
//   - relay 모드: PDF 를 드라이브에 잠시 두고 '요청 접수' → 중계 서버가 relay.poll 로 가져가면 바로 지움
// 중계 서버 → relay.poll / relay.report: 비밀키(RELAY_KEY)가 맞아야만 동작
// 받는 번호는 공식 확인된 번호만(사이트의 관할지사 자료의 가입지원부 번호, 근로복지공단 고정 번호). 직접 입력한 번호는 보내지 않음
var FAX_DONE = ['성공', '실패', '테스트 완료', '취소'];
var FAX_ACTIVE = ['요청 접수', '서버 전달', '전송 중', '성공', '테스트 완료'];   // 같은 서류를 같은 번호로 다시 못 보내는 상태
var RESULT_CODES = { '801': '일부 쪽만 전송됨', '802': '전송 완료', '803': '통화 중(3번 시도)', '804': '잘못된 수신번호',
  '805': '응답 없음', '806': '사람이 받음', '807': '수신 거부', '808': '기타 오류', '809': '수신처 통화 몰림',
  '810': '파일 변환 오류', '811': '전송 데이터 누락', '812': '파일 저장 오류', '814': '입력 항목 오류', '815': '통신 오류' };
var MAX_PDF_BASE64 = 15 * 1024 * 1024;

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function faxMode_() { return prop_('FAX_MODE') === 'relay' ? 'relay' : 'test'; }
function digits_(s) { return String(s || '').replace(/\D/g, ''); }

function faxInfo_(req) {
  auth_(req);
  var seen = Number(prop_('RELAY_SEEN') || 0);
  return { mode: faxMode_(), relaySeen: seen ? new Date(seen).toISOString() : '', relayAlive: !!seen && Date.now() - seen < 3 * 60 * 1000 };
}

/** 공식 확인된 팩스번호 목록(6시간 보관) — 사이트의 assets/nps/directory.json */
function allowedNumbers_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('fax:allowed');
  if (hit) return JSON.parse(hit);
  var url = (prop_('SITE_URL') || SITE_URL).replace(/\/?$/, '/') + 'assets/nps/directory.json';
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw appError_('공식 팩스번호 목록을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  var data = JSON.parse(res.getContentText()), list = {};
  data.branches.forEach(function (b) {
    b.faxes.forEach(function (f) {
      if (f.purpose === '가입증명' || f.department === '가입지원부') list[digits_(f.fax)] = b.name + ' ' + f.department;
    });
  });
  if (data.comwel && data.comwel.fax) list[digits_(data.comwel.fax)] = data.comwel.name;
  cache.put('fax:allowed', JSON.stringify(list), 6 * 3600);
  return list;
}

function faxRows_() {
  var sh = sheet_(SHEET_FAX), n = sh.getLastRow() - 1;
  return { sh: sh, rows: n > 0 ? sh.getRange(2, 1, n, FAX_HEADERS.length).getValues() : [] };
}
function faxMap_() {
  var map = {};
  faxRows_().rows.forEach(function (r) { map[String(r[F.job])] = { status: String(r[F.status]), result: String(r[F.result]) }; });
  return map;
}
function faxItem_(r) {
  return { job: String(r[F.job]), at: toIso_(r[F.at]), id: String(r[F.id]), doc: String(r[F.doc]), to: String(r[F.to]),
           number: String(r[F.number]), pages: Number(r[F.pages]) || 0, status: String(r[F.status]), code: String(r[F.code]),
           result: String(r[F.result]), mode: String(r[F.mode]) };
}

function faxSend_(req) {
  var user = auth_(req);
  var ws = String(req.workspace || 'insurance');
  var doc = DOCS[ws] && DOCS[ws][String(req.bundleKey || '')];
  if (!doc) throw appError_('알 수 없는 서류예요.');
  var number = digits_(req.number);
  if (!/^0\d{8,11}$/.test(number)) throw appError_('팩스번호 형식이 올바르지 않아 전송할 수 없어요.', 'bad_number');
  var allowed = allowedNumbers_();
  if (!allowed[number]) throw appError_('공식 확인되지 않은 팩스번호라 전송할 수 없어요. 관할지사의 확인된 가입지원부 번호와 근로복지공단 번호만 보낼 수 있어요.', 'not_confirmed');
  var sha = String(req.sha256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) throw appError_('파일 지문 형식이 올바르지 않아요.');
  var b64 = String(req.pdfBase64 || '');
  if (!b64 || b64.length > MAX_PDF_BASE64) throw appError_('PDF 파일이 비었거나 너무 커서(10MB 초과) 보낼 수 없어요.');
  var bytes = Utilities.base64Decode(b64);
  var got = toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  if (got !== sha) throw appError_('전송 중 파일이 바뀌었어요. 다시 시도해 주세요.', 'changed');
  var pages = Math.max(1, Math.min(200, Number(req.pages) || 1));
  var mode = faxMode_();
  if (mode === 'relay' && !prop_('RELAY_KEY')) throw appError_('팩스 중계 서버 설정(RELAY_KEY)이 없어 보낼 수 없어요. 관리자에게 문의해 주세요.');
  var to = safe_(req.recipientName, 40) || allowed[number];
  var job = '';
  withLock_(function () {
    var t = faxRows_();
    var dup = t.rows.some(function (r) {
      return String(r[F.sha]) === sha && digits_(r[F.number]) === number && FAX_ACTIVE.indexOf(String(r[F.status])) >= 0;
    });
    if (dup) throw appError_('같은 서류를 같은 번호로 이미 보냈어요(접수·전송 중·성공). 다시 보낼 수 없어요 — 발급 기록을 확인해 주세요.', 'duplicate');
    job = 'F' + Utilities.getUuid().replace(/-/g, '').slice(0, 20);   // 하나팩스 strsid(30자 이내, 중복 금지)
    var fileId = '';
    if (mode === 'relay') {
      var blob = Utilities.newBlob(bytes, 'application/pdf', job + '.pdf');
      fileId = DriveApp.createFile(blob).getId();
    }
    var now = new Date();
    t.sh.appendRow([job, now, user.id, user.name, WORKSPACES[ws], doc, to, number, pages,
                    mode === 'test' ? '테스트 완료' : '요청 접수', '', mode === 'test' ? '테스트 모드 — 실제 팩스는 보내지 않았어요' : '',
                    '', '', sha, fileId, safe_(req.delegatorName, 20), safe_(req.delegateeName, 20), mode]);
    sheet_(SHEET_LOG).appendRow([now, user.id, user.name, doc, sha, safe_(req.delegatorName, 20), safe_(req.delegateeName, 20),
                                 WORKSPACES[ws], '팩스', to + ' ' + number, job]);
  });
  return { job: job, mode: mode, status: mode === 'test' ? '테스트 완료' : '요청 접수' };
}

function faxStatus_(req) {
  var user = auth_(req);
  var want = (req.jobs || []).map(String).slice(0, 20);
  var out = faxRows_().rows.filter(function (r) {
    return want.indexOf(String(r[F.job])) >= 0 && (user.role === '관리자' || String(r[F.id]) === user.id);
  }).map(faxItem_);
  return { jobs: out };
}

// ----- 중계 서버 전용 -----
function relayAuth_(req) {
  var key = prop_('RELAY_KEY'), got = String(req.key || '');
  if (!key || key.length < 24 || got.length !== key.length) throw appError_('중계 서버 키가 맞지 않아요.', 'RELAY');
  var diff = 0;
  for (var i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ got.charCodeAt(i);
  if (diff) throw appError_('중계 서버 키가 맞지 않아요.', 'RELAY');
  PropertiesService.getScriptProperties().setProperty('RELAY_SEEN', String(Date.now()));
}

/** 보낼 팩스를 최대 3건 넘겨줌(PDF 포함). 넘긴 건은 '서버 전달'로 바꿈 — PDF 파일은 relay.report(accepted) 때 지움 */
function relayPoll_(req) {
  relayAuth_(req);
  var jobs = [];
  withLock_(function () {
    var t = faxRows_();
    for (var i = 0; i < t.rows.length && jobs.length < 3; i++) {
      var r = t.rows[i];
      if (String(r[F.status]) !== '요청 접수' || String(r[F.mode]) !== 'relay') continue;
      var file = DriveApp.getFileById(String(r[F.file]));
      jobs.push({ job: String(r[F.job]), number: digits_(r[F.number]), subject: String(r[F.doc]).slice(0, 90),
                  pages: Number(r[F.pages]) || 0, sha256: String(r[F.sha]), pdfBase64: Utilities.base64Encode(file.getBlob().getBytes()) });
      t.sh.getRange(i + 2, F.status + 1).setValue('서버 전달');
    }
  });
  return { jobs: jobs, sender: digits_(prop_('FAX_SENDER')) || '07079665797' };
}

/** 중계 서버가 진행 상황을 알려 줌. state: accepted(서버에 저장·모듈에 넘김) / done(결과 코드) / failed(서버 쪽 오류) */
function relayReport_(req) {
  relayAuth_(req);
  var job = String(req.job || ''), state = String(req.state || '');
  withLock_(function () {
    var t = faxRows_();
    for (var i = 0; i < t.rows.length; i++) {
      var r = t.rows[i];
      if (String(r[F.job]) !== job) continue;
      var row = i + 2, set = function (col, v) { t.sh.getRange(row, col + 1).setValue(v); };
      if (state === 'accepted') {
        if (String(r[F.file])) { driveDelete_(String(r[F.file])); set(F.file, ''); }
        set(F.status, '전송 중');
      } else if (state === 'done') {
        var code = String(req.code || '').slice(0, 3);
        set(F.code, code);
        if (req.dryRun) {   // 중계 서버 연결 시험(dry-run) — 하나팩스로는 보내지 않음
          set(F.status, '테스트 완료'); set(F.result, '중계 서버 연결 시험(dry-run) — 실제 팩스는 보내지 않았어요');
        } else {
          set(F.status, code === '802' ? '성공' : '실패');
          set(F.result, (RESULT_CODES[code] || '알 수 없는 결과') + (req.pages ? ' · ' + Number(req.pages) + '쪽 전송' : ''));
        }
        set(F.start, safe_(req.start, 19)); set(F.end, safe_(req.end, 19));
      } else if (state === 'failed') {
        set(F.status, '실패'); set(F.result, '중계 서버 오류: ' + safe_(req.message, 120));
        if (String(r[F.file])) { driveDelete_(String(r[F.file])); set(F.file, ''); }
      } else {
        throw appError_('알 수 없는 상태예요.');
      }
      return;
    }
    throw appError_('없는 팩스 작업이에요.');
  });
  return {};
}


// ===================== 정보공개 청구 팩스 수신처 =====================
// 시트 '정보공개_팩스수신처' 한 줄 = 수신처 1곳(기관 × 담당부서 × 팩스번호). 한 부서에 번호가 여럿이면 줄도 여럿.
// 부서 분류(재활보상부·소음성난청전담TF·진폐보상부)로 청구 유형과 이어짐 — 유형 → 분류 연결은 화면의 assets/disclosure-config.js
//   일반산재 및 근골격계·평균임금 → 재활보상부(같은 줄을 함께 씀, 따로 복사하지 않음) / 난청 → 소음성난청전담TF / 진폐 → 진폐보상부
// 직원 화면에는 '사용' 인 줄을 보냄(미검증도 고르고 PDF 작성 가능, 화면에 '미검증' 표시). 실제 팩스 발송은 '검증완료'만. 팩스번호·날짜는 글자(텍스트 서식)로 저장해 앞자리 0 이 지워지지 않게 함.
// 나중에 하나팩스로 보낼 때도 화면이 보낸 번호를 믿지 않고 수신처ID 로 이 시트를 다시 찾아 검증·사용 여부와 번호를 확인할 것.
var SHEET_FOI_RCP = '정보공개_팩스수신처';
var FOI_RCP_HEADERS = ['수신처ID', '지역본부', '기관명', '담당부서', '부서분류', '팩스번호', '제출기관장', '출처', '최종확인일', '검증여부', '사용여부',
                       '등록일시', '수정일시', '수정자'];
var FR = { id: 0, region: 1, org: 2, dept: 3, cat: 4, fax: 5, head: 6, source: 7, checked: 8, verified: 9, active: 10, created: 11, updated: 12, by: 13 };
var FOI_CATS = { '재활보상부': 'RH', '소음성난청전담TF': 'NH', '진폐보상부': 'PN' };   // 분류 → 자동 ID 앞글자
var FOI_VERIFIED = '검증완료', FOI_UNVERIFIED = '미검증', FOI_ON = '사용', FOI_OFF = '중지';
var FOI_IMPORT_MAX = 1000;

// 최초 수신처 105건(2026-12-13, 관리자 제공 '근로복지공단_전국_팩스번호_105건_등록용.xlsx' 그대로). 모두 '미검증'·'사용'.
// [지역본부, 기관명, 담당부서, 부서분류, 팩스번호, 제출기관장, 출처(아래 주소 뒷부분)] — 출처는 민간 재게시 자료라 공식 원문·정보공개 접수 용도 확인 전.
// 처음 한 번만 시트에 넣음(foiRcpSeed_). 같은 기관·부서·팩스번호가 이미 있으면 건너뛰고, 기존 줄은 바꾸지 않음.
// 넣은 뒤 관리자가 고치거나 지운 줄은 다시 넣지 않음(스크립트 속성 foiRcpSeed 로 한 번만).
var FOI_RCP_SEED_SOURCE = 'https://insurance.thegreatpp.co.kr/branches/';
var FOI_RCP_SEED_KEY = 'foiRcpSeed-20261213-105';
var FOI_RCP_SEED = [
  ["서울지역본부", "서울지역본부", "재활보상1부", "재활보상부", "0505-353-2100", "근로복지공단 서울지역본부장", "comwel-5565"],
  ["서울지역본부", "서울지역본부", "재활보상2부", "재활보상부", "0505-139-1140", "근로복지공단 서울지역본부장", "comwel-5565"],
  ["서울지역본부", "서울강남지사", "재활보상부", "재활보상부", "0505-099-2102", "근로복지공단 서울강남지사장", "comwel-5564"],
  ["서울지역본부", "서울서초지사", "재활보상부", "재활보상부", "0505-340-3100", "근로복지공단 서울서초지사장", "comwel-5563"],
  ["서울지역본부", "서울동부지사", "재활보상1부", "재활보상부", "0505-284-2101", "근로복지공단 서울동부지사장", "comwel-5562"],
  ["서울지역본부", "서울동부지사", "재활보상2부", "재활보상부", "0505-738-0011", "근로복지공단 서울동부지사장", "comwel-5562"],
  ["서울지역본부", "서울성동지사", "재활보상부", "재활보상부", "0505-351-3100", "근로복지공단 서울성동지사장", "comwel-5561"],
  ["서울지역본부", "서울서부지사", "재활보상부", "재활보상부", "0505-338-2100", "근로복지공단 서울서부지사장", "comwel-5560"],
  ["서울지역본부", "서울남부지사", "재활보상1부", "재활보상부", "0505-273-2101", "근로복지공단 서울남부지사장", "comwel-5559"],
  ["서울지역본부", "서울남부지사", "재활보상2부", "재활보상부", "0505-246-1200", "근로복지공단 서울남부지사장", "comwel-5559"],
  ["서울지역본부", "서울북부지사", "재활보상1부", "재활보상부", "0505-335-2100", "근로복지공단 서울북부지사장", "comwel-5558"],
  ["서울지역본부", "서울북부지사", "재활보상2부", "재활보상부", "0505-150-2110", "근로복지공단 서울북부지사장", "comwel-5558"],
  ["서울지역본부", "서울관악지사", "재활보상1부", "재활보상부", "0505-215-2101", "근로복지공단 서울관악지사장", "comwel-5557"],
  ["서울지역본부", "서울관악지사", "재활보상2부", "재활보상부", "0505-084-2103", "근로복지공단 서울관악지사장", "comwel-5557"],
  ["서울지역본부", "의정부지사", "재활보상1부", "재활보상부", "0505-511-2101", "근로복지공단 의정부지사장", "comwel-5530"],
  ["서울지역본부", "의정부지사", "재활보상2부", "재활보상부", "0505-738-0013", "근로복지공단 의정부지사장", "comwel-5530"],
  ["서울지역본부", "남양주지사", "재활보상부", "재활보상부", "0505-084-2110", "근로복지공단 남양주지사장", "comwel-814777"],
  ["강원지역본부", "춘천지사", "재활보상부", "재활보상부", "0505-674-2100", "근로복지공단 춘천지사장", "comwel-5556"],
  ["강원지역본부", "태백지사", "재활보상부", "재활보상부", "0505-721-2101", "근로복지공단 태백지사장", "comwel-5555"],
  ["강원지역본부", "강릉지사", "재활보상부", "재활보상부", "0505-065-2100", "근로복지공단 강릉지사장", "comwel-5554"],
  ["강원지역본부", "강원지역본부", "재활보상부", "재활보상부", "0505-067-2100", "근로복지공단 강원지역본부장", "comwel-5553"],
  ["강원지역본부", "영월지사", "재활보상부", "재활보상부", "0505-520-2100", "근로복지공단 영월지사장", "comwel-5552"],
  ["대구지역본부", "대구지역본부", "재활보상1부", "재활보상부", "0505-232-2100", "근로복지공단 대구지역본부장", "comwel-5567"],
  ["대구지역본부", "대구지역본부", "재활보상2부", "재활보상부", "0505-073-1260", "근로복지공단 대구지역본부장", "comwel-5567"],
  ["대구지역본부", "경산지사", "재활보상부", "재활보상부", "0505-073-3100", "근로복지공단 경산지사장", "comwel-5568"],
  ["대구지역본부", "대구서부지사", "재활보상부", "재활보상부", "0505-215-2100", "근로복지공단 대구서부지사장", "comwel-5537"],
  ["대구지역본부", "대구북부지사", "재활보상부", "재활보상부", "0505-173-2100", "근로복지공단 대구북부지사장", "comwel-5536"],
  ["대구지역본부", "대구북부지사", "원스톱서비스팀", "재활보상부", "0505-845-2101", "근로복지공단 대구북부지사장", "comwel-5536"],
  ["대구지역본부", "포항지사", "재활보상부", "재활보상부", "0505-173-2102", "근로복지공단 포항지사장", "comwel-5535"],
  ["대구지역본부", "구미지사", "재활보상부", "재활보상부", "0505-150-2100", "근로복지공단 구미지사장", "comwel-5534"],
  ["대구지역본부", "영주지사", "재활보상부", "재활보상부", "0505-521-2100", "근로복지공단 영주지사장", "comwel-5533"],
  ["대구지역본부", "안동지사", "재활보상부", "재활보상부", "0505-381-2100", "근로복지공단 안동지사장", "comwel-5532"],
  ["경인지역본부", "경인지역본부", "재활보상1부", "재활보상부", "0505-084-2100", "근로복지공단 경인지역본부장", "comwel-5529"],
  ["경인지역본부", "경인지역본부", "재활보상2부", "재활보상부", "0505-173-2200", "근로복지공단 경인지역본부장", "comwel-5529"],
  ["경인지역본부", "인천북부지사", "재활보상1부", "재활보상부", "0505-600-2101", "근로복지공단 인천북부지사장", "comwel-5528"],
  ["경인지역본부", "인천북부지사", "재활보상2부", "재활보상부", "0505-067-2200", "근로복지공단 인천북부지사장", "comwel-5528"],
  ["경인지역본부", "수원지사", "재활보상1부", "재활보상부", "0505-377-2100", "근로복지공단 수원지사장", "comwel-5527"],
  ["경인지역본부", "수원지사", "재활보상1부", "재활보상부", "0505-073-1250", "근로복지공단 수원지사장", "comwel-5527"],
  ["경인지역본부", "수원지사", "재활보상2부", "재활보상부", "0505-738-0015", "근로복지공단 수원지사장", "comwel-5527"],
  ["경인지역본부", "부천지사", "재활보상1부", "재활보상부", "0505-331-2100", "근로복지공단 부천지사장", "comwel-5526"],
  ["경인지역본부", "부천지사", "재활보상2부", "재활보상부", "0505-173-2101", "근로복지공단 부천지사장", "comwel-5526"],
  ["경인지역본부", "안양지사", "재활보상1부", "재활보상부", "0505-393-2100", "근로복지공단 안양지사장", "comwel-5525"],
  ["경인지역본부", "안양지사", "재활보상2부", "재활보상부", "0505-351-2101", "근로복지공단 안양지사장", "comwel-5525"],
  ["경인지역본부", "안산지사", "재활보상1부", "재활보상부", "0505-338-1200", "근로복지공단 안산지사장", "comwel-5524"],
  ["경인지역본부", "안산지사", "재활보상2부", "재활보상부", "0505-300-2101", "근로복지공단 안산지사장", "comwel-5524"],
  ["경인지역본부", "안산지사", "원스톱서비스팀", "재활보상부", "0505-290-2102", "근로복지공단 안산지사장", "comwel-5524"],
  ["경인지역본부", "성남지사", "재활보상1부", "재활보상부", "0505-363-2100", "근로복지공단 성남지사장", "comwel-5523"],
  ["경인지역본부", "성남지사", "재활보상2부", "재활보상부", "0505-296-2101", "근로복지공단 성남지사장", "comwel-5523"],
  ["경인지역본부", "평택지사", "재활보상1부", "재활보상부", "0505-721-2100", "근로복지공단 평택지사장", "comwel-5522"],
  ["경인지역본부", "평택지사", "재활보상2부", "재활보상부", "0505-738-0018", "근로복지공단 평택지사장", "comwel-5522"],
  ["경인지역본부", "고양지사", "재활보상부", "재활보상부", "0505-099-2100", "근로복지공단 고양지사장", "comwel-5521"],
  ["경인지역본부", "파주지사", "재활보상부", "재활보상부", "0505-720-5904", "근로복지공단 파주지사장", "comwel-1115791"],
  ["경인지역본부", "화성지사", "재활보상1부", "재활보상부", "0505-290-2110", "근로복지공단 화성지사장", "comwel-811106"],
  ["경인지역본부", "화성지사", "재활보상2부", "재활보상부", "0505-738-0016", "근로복지공단 화성지사장", "comwel-811106"],
  ["경인지역본부", "용인지사", "재활보상1부", "재활보상부", "0505-173-2110", "근로복지공단 용인지사장", "comwel-812114"],
  ["경인지역본부", "용인지사", "재활보상2부", "재활보상부", "0505-738-0017", "근로복지공단 용인지사장", "comwel-812114"],
  ["대전지역본부", "충주지사", "재활보상부", "재활보상부", "0505-679-2100", "근로복지공단 충주지사장", "comwel-5570"],
  ["부산지역본부", "부산지역본부", "재활보상1부", "재활보상부", "0505-296-2100", "근로복지공단 부산지역본부장", "comwel-5546"],
  ["부산지역본부", "부산지역본부", "재활보상2부", "재활보상부", "0505-042-2200", "근로복지공단 부산지역본부장", "comwel-5546"],
  ["부산지역본부", "부산중부지사", "재활보상부", "재활보상부", "0505-282-3100", "근로복지공단 부산중부지사장", "comwel-5545"],
  ["부산지역본부", "부산동부지사", "재활보상1부", "재활보상부", "0505-139-2101", "근로복지공단 부산동부지사장", "comwel-5544"],
  ["부산지역본부", "부산동부지사", "재활보상2부", "재활보상부", "0505-067-2102", "근로복지공단 부산동부지사장", "comwel-5544"],
  ["부산지역본부", "부산북부지사", "재활보상부", "재활보상부", "0505-284-2100", "근로복지공단 부산북부지사장", "comwel-5543"],
  ["부산지역본부", "창원지사", "재활보상1부", "재활보상부", "0505-679-2101", "근로복지공단 창원지사장", "comwel-5542"],
  ["부산지역본부", "창원지사", "재활보상2부", "재활보상부", "0505-099-2201", "근로복지공단 창원지사장", "comwel-5542"],
  ["부산지역본부", "울산남부지사", "재활보상1부", "재활보상부", "0505-543-2100", "근로복지공단 울산남부지사장", "comwel-5541"],
  ["부산지역본부", "울산남부지사", "재활보상2부", "재활보상부", "0505-084-2201", "근로복지공단 울산남부지사장", "comwel-5541"],
  ["부산지역본부", "울산중부지사", "재활보상부", "재활보상부", "0505-720-5930", "근로복지공단 울산중부지사장", "comwel-1465657"],
  ["부산지역본부", "양산지사", "재활보상부", "재활보상부", "0505-139-2102", "근로복지공단 양산지사장", "comwel-5540"],
  ["부산지역본부", "양산지사", "재활보상부", "재활보상부", "0505-381-2101", "근로복지공단 양산지사장", "comwel-5540"],
  ["부산지역본부", "진주지사", "재활보상부", "재활보상부", "0505-579-2100", "근로복지공단 진주지사장", "comwel-5547"],
  ["부산지역본부", "통영지사", "재활보상부", "재활보상부", "0505-720-2100", "근로복지공단 통영지사장", "comwel-5548"],
  ["부산지역본부", "김해지사", "재활보상부", "재활보상부", "0505-290-2109", "근로복지공단 김해지사장", "comwel-958208"],
  ["광주지역본부", "광주지역본부", "재활보상1부", "재활보상부", "0505-139-2100", "근로복지공단 광주지역본부장", "comwel-5518"],
  ["광주지역본부", "광주지역본부", "재활보상2부", "재활보상부", "0505-067-2201", "근로복지공단 광주지역본부장", "comwel-5518"],
  ["광주지역본부", "광산지사", "재활보상부", "재활보상부", "0505-139-3100", "근로복지공단 광산지사장", "comwel-5517"],
  ["광주지역본부", "전주지사", "재활보상1부", "재활보상부", "0505-650-2101", "근로복지공단 전주지사장", "comwel-5516"],
  ["광주지역본부", "전주지사", "재활보상2부", "재활보상부", "0505-167-2102", "근로복지공단 전주지사장", "comwel-5516"],
  ["광주지역본부", "익산지사", "재활보상부", "재활보상부", "0505-570-2100", "근로복지공단 익산지사장", "comwel-5515"],
  ["광주지역본부", "군산지사", "재활보상부", "재활보상부", "0505-167-2100", "근로복지공단 군산지사장", "comwel-5514"],
  ["광주지역본부", "목포지사", "재활보상부", "재활보상부", "0505-252-2100", "근로복지공단 목포지사장", "comwel-5513"],
  ["광주지역본부", "여수지사", "재활보상부", "재활보상부", "0505-510-2100", "근로복지공단 여수지사장", "comwel-5512"],
  ["광주지역본부", "순천지사", "재활보상부", "재활보상부", "0505-348-1203", "근로복지공단 순천지사장", "comwel-514955"],
  ["광주지역본부", "순천지사", "원스톱서비스팀", "재활보상부", "0505-282-4107", "근로복지공단 순천지사장", "comwel-514955"],
  ["광주지역본부", "제주지사", "재활보상부", "재활보상부", "0505-572-2100", "근로복지공단 제주지사장", "comwel-5574"],
  ["대전지역본부", "대전지역본부", "재활보상1부", "재활보상부", "0505-233-2100", "근로복지공단 대전지역본부장", "comwel-5511"],
  ["대전지역본부", "대전지역본부", "재활보상2부", "재활보상부", "0505-290-2130", "근로복지공단 대전지역본부장", "comwel-5511"],
  ["대전지역본부", "대전지역본부", "원스톱서비스팀", "재활보상부", "0505-173-2132", "근로복지공단 대전지역본부장", "comwel-5511"],
  ["대전지역본부", "대전동부지사", "재활보상부", "재활보상부", "0505-720-5902", "근로복지공단 대전동부지사장", "comwel-1115515"],
  ["대전지역본부", "세종지사", "재활보상부", "재활보상부", "0505-732-3100", "근로복지공단 세종지사장", "comwel-5538"],
  ["대전지역본부", "청주지사", "재활보상1부", "재활보상부", "0505-720-2101", "근로복지공단 청주지사장", "comwel-5539"],
  ["대전지역본부", "청주지사", "재활보상2부", "재활보상부", "0505-738-0012", "근로복지공단 청주지사장", "comwel-5539"],
  ["대전지역본부", "천안지사", "재활보상1부", "재활보상부", "0505-650-2100", "근로복지공단 천안지사장", "comwel-5571"],
  ["대전지역본부", "천안지사", "재활보상2부", "재활보상부", "0505-289-2110", "근로복지공단 천안지사장", "comwel-5571"],
  ["대전지역본부", "보령지사", "재활보상부", "재활보상부", "0505-262-2100", "근로복지공단 보령지사장", "comwel-5572"],
  ["대전지역본부", "서산지사", "재활보상부", "재활보상부", "0505-139-2110", "근로복지공단 서산지사장", "comwel-859867"],
  ["서울지역본부", "서울지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-738-0010", "근로복지공단 서울지역본부장", "comwel-5565"],
  ["부산지역본부", "부산지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-720-5911", "근로복지공단 부산지역본부장", "comwel-5546"],
  ["대구지역본부", "대구지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-738-0020", "근로복지공단 대구지역본부장", "comwel-5567"],
  ["경인지역본부", "경인지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-720-5926", "근로복지공단 경인지역본부장", "comwel-5529"],
  ["광주지역본부", "광주지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-738-0040", "근로복지공단 광주지역본부장", "comwel-5518"],
  ["대전지역본부", "대전지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-738-0030", "근로복지공단 대전지역본부장", "comwel-5511"],
  ["강원지역본부", "강원지역본부", "소음성난청전담TF", "소음성난청전담TF", "0505-738-0050", "근로복지공단 강원지역본부장", "comwel-5553"],
  ["강원지역본부", "강원지역본부", "진폐보상부", "진폐보상부", "0505-284-2102", "근로복지공단 강원지역본부장", "comwel-5553"],
  ["광주지역본부", "광주지역본부", "진폐보상부", "진폐보상부", "0505-284-2203", "근로복지공단 광주지역본부장", "comwel-5518"]
];

function foiRcpSheet_() {
  var sh = ensureSheet_(SpreadsheetApp.getActiveSpreadsheet(), SHEET_FOI_RCP, FOI_RCP_HEADERS);
  if (!PropertiesService.getScriptProperties().getProperty('foiRcpFormat')) {   // 처음 한 번: 모든 칸을 텍스트 서식으로
    sh.getRange(1, 1, Math.max(sh.getMaxRows(), 1000), FOI_RCP_HEADERS.length).setNumberFormat('@');
    PropertiesService.getScriptProperties().setProperty('foiRcpFormat', '1');
  }
  return sh;
}

function kstNow_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'); }
function kstToday_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); }

/** 팩스번호 → 숫자만. 우리나라 지역번호·0505 등 지능망·070 형식만 받음 */
function foiFaxDigits_(v) {
  var d = digits_(v);
  return /^(02\d{7,8}|0(3[1-3]|4[1-4]|5[1-5]|6[1-4])\d{7,8}|050\d{8,9}|070\d{8})$/.test(d) ? d : '';
}
function foiFaxFmt_(d) {
  if (/^02/.test(d)) return d.replace(/^(02)(\d{3,4})(\d{4})$/, '$1-$2-$3');
  if (/^050/.test(d)) return d.replace(/^(050\d)(\d{3,4})(\d{4})$/, '$1-$2-$3');
  return d.replace(/^(0\d{2})(\d{3,4})(\d{4})$/, '$1-$2-$3');
}
/** 글자 칸 정리: 앞뒤 공백·줄바꿈 없앰, 수식으로 읽히는 앞글자(= + - @) 제거, 길이 제한 */
function foiText_(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().replace(/^[=+\-@]+/, '').trim().slice(0, max || 60);
}
function foiDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  var s = String(v || '').trim().replace(/[./]/g, '-').replace(/\s+/g, '');
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})-?$/);
  if (!m) return s ? null : '';
  var y = +m[1], mo = +m[2], d = +m[3], t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

function foiRow_(r, i) {
  var fax = digits_(r[FR.fax]);
  return {
    row: i + 2, id: String(r[FR.id]).trim(), region: String(r[FR.region]), org: String(r[FR.org]), dept: String(r[FR.dept]),
    category: String(r[FR.cat]), fax: fax, faxText: fax ? foiFaxFmt_(fax) : String(r[FR.fax]), head: String(r[FR.head]),
    source: String(r[FR.source]), checked: foiDate_(r[FR.checked]) || String(r[FR.checked] || ''),
    verified: String(r[FR.verified]) === FOI_VERIFIED, active: String(r[FR.active]) !== FOI_OFF,
    created: toIso_(r[FR.created]), updated: toIso_(r[FR.updated]), by: String(r[FR.by] || '')
  };
}
function foiReadAll_() {
  var sh = foiRcpSheet_(), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, FOI_RCP_HEADERS.length).getValues().map(foiRow_).filter(function (x) { return x.id; });
}
/** 직원이 고를 수 있음(사용 + 번호·분류 정상). 미검증도 고르고 PDF 는 만들 수 있음 */
function foiSelectable_(x) { return x.active && !!x.fax && !!FOI_CATS[x.category]; }
/** 실제 팩스를 보낼 수 있음: 고를 수 있음 + 관리자가 번호·접수 용도를 확인한 '검증완료' */
function foiUsable_(x) { return foiSelectable_(x) && x.verified; }

/** 최초 105건을 처음 한 번만 넣음. 중복(기관·부서·팩스번호)은 건너뜀, 기존 줄은 그대로 → { added, skipped } */
function foiRcpSeed_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(FOI_RCP_SEED_KEY)) return null;
  return withLock_(function () {
    if (props.getProperty(FOI_RCP_SEED_KEY)) return null;
    var list = foiReadAll_(), seen = {}, adds = [], skipped = 0;
    list.forEach(function (x) { seen[foiKey_(x)] = true; });
    FOI_RCP_SEED.forEach(function (r) {
      var c = foiClean_({ region: r[0], org: r[1], dept: r[2], category: r[3], fax: r[4], head: r[5],
                          source: FOI_RCP_SEED_SOURCE + r[6], verified: FOI_UNVERIFIED, active: FOI_ON });
      var k = foiKey_(c.item);
      if (c.errors.length || seen[k]) { skipped++; return; }
      c.item.id = foiNextId_(list, c.item.category, adds.map(function (a) { return a.id; }));
      seen[k] = true; adds.push(c.item);
    });
    if (adds.length) {
      var sh = foiRcpSheet_(), rg = sh.getRange(sh.getLastRow() + 1, 1, adds.length, FOI_RCP_HEADERS.length);
      rg.setNumberFormat('@');
      rg.setValues(adds.map(function (it) { return foiValues_(it, { id: '최초 등록' }); }));
    }
    props.setProperty(FOI_RCP_SEED_KEY, kstNow_() + ' 추가 ' + adds.length + ' · 건너뜀 ' + skipped);
    return { added: adds.length, skipped: skipped };
  });
}
/** 화면으로 보내는 모양(시트 줄 번호 등 내부 값은 빼고) */
function foiPublic_(x, full) {
  var o = { id: x.id, region: x.region, org: x.org, dept: x.dept, category: x.category, fax: x.fax, faxText: x.faxText, head: x.head,
            source: x.source, checked: x.checked, verified: x.verified, active: x.active };
  if (full) { o.created = x.created; o.updated = x.updated; o.by = x.by; o.usable = foiUsable_(x); o.selectable = foiSelectable_(x); }
  return o;
}
function foiKey_(x) { return [x.org, x.dept, x.fax].map(function (v) { return String(v).replace(/\s+/g, ''); }).join('|'); }

/**
 * 들어온 값(관리자 화면·엑셀 한 줄) 검사 → { item, errors[] }.
 * 검증완료로 두려면 출처와 최종확인일이 있어야 함. 팩스번호 앞자리 0 이 빠진 값은 임의로 고치지 않고 오류로 돌려보냄.
 */
function foiClean_(raw) {
  raw = raw || {};
  var errors = [];
  var item = {
    id: foiText_(raw.id, 30), region: foiText_(raw.region, 30), org: foiText_(raw.org, 40), dept: foiText_(raw.dept, 30),
    category: foiText_(raw.category, 20), head: foiText_(raw.head, 50), source: foiText_(raw.source, 120)
  };
  if (item.id && !/^[A-Za-z0-9_-]{2,30}$/.test(item.id)) errors.push('수신처ID는 영문·숫자·-_ 로 2~30자여야 해요.');
  if (!item.org) errors.push('기관명(지사명)을 입력해 주세요.');
  if (!item.dept) errors.push('담당부서를 입력해 주세요.');
  if (!FOI_CATS[item.category]) errors.push('부서 분류는 재활보상부·소음성난청전담TF·진폐보상부 중 하나여야 해요.');
  var rawFax = String(raw.fax === undefined || raw.fax === null ? '' : raw.fax).trim();
  item.fax = foiFaxDigits_(rawFax);
  if (!rawFax) errors.push('팩스번호를 입력해 주세요.');
  else if (!item.fax) errors.push(/^[1-9]\d{7,10}$/.test(digits_(rawFax))
    ? '팩스번호 앞자리 0이 없어요(엑셀에서 숫자로 바뀌었을 수 있어요). 하이픈을 넣거나 칸을 텍스트로 바꿔 주세요: ' + rawFax
    : '팩스번호 형식이 올바르지 않아요: ' + rawFax);
  if (!item.head) errors.push("제출기관장 명칭(청구서의 '○○○ 귀하')을 입력해 주세요.");
  var checked = foiDate_(raw.checked);
  if (checked === null) { errors.push('최종확인일은 2026-12-13 형식으로 입력해 주세요.'); checked = ''; }
  item.checked = checked;
  var v = String(raw.verified === true ? FOI_VERIFIED : raw.verified === false ? FOI_UNVERIFIED : raw.verified || '').trim();
  item.verified = /^(검증완료|검증|확인|완료|Y|YES|TRUE|O)$/i.test(v);
  var a = String(raw.active === true ? FOI_ON : raw.active === false ? FOI_OFF : raw.active || '').trim();
  item.active = !/^(중지|미사용|사용안함|비활성|N|NO|FALSE|X)$/i.test(a);
  if (item.verified && (!item.source || !item.checked)) errors.push('검증완료로 두려면 출처와 최종확인일을 함께 입력해 주세요.');
  return { item: item, errors: errors };
}
function foiNextId_(list, cat, taken) {
  var pre = FOI_CATS[cat] || 'FR', max = 0, re = new RegExp('^' + pre + '-(\\d+)$');
  list.concat(taken || []).forEach(function (x) { var m = String(x.id || x).match(re); if (m) max = Math.max(max, +m[1]); });
  return pre + '-' + ('000' + (max + 1)).slice(-4);
}
function foiValues_(item, me, created) {
  var now = kstNow_();
  return [item.id, item.region, item.org, item.dept, item.category, foiFaxFmt_(item.fax), item.head, item.source, item.checked,
          item.verified ? FOI_VERIFIED : FOI_UNVERIFIED, item.active ? FOI_ON : FOI_OFF, created || now, now, me.id];
}
function foiWrite_(sh, row, values) {
  var rg = sh.getRange(row, 1, 1, FOI_RCP_HEADERS.length);
  rg.setNumberFormat('@');            // 앞자리 0·날짜가 숫자/날짜로 바뀌지 않게
  rg.setValues([values]);
}
/** 같은 기관·부서·팩스번호가 이미 있는지(자기 자신 제외) */
function foiDuplicate_(list, item, exceptId) {
  var k = foiKey_(item);
  return list.filter(function (x) { return x.id !== exceptId && foiKey_(x) === k; })[0] || null;
}

/** 직원·관리자 공통: 청구 화면에서 고를 수 있는 수신처(사용 중인 곳. 미검증도 포함하고 verified 로 표시 — 팩스 발송은 검증완료만) */
function foiRecipients_(req) {
  auth_(req);
  foiRcpSeed_();
  return { items: foiReadAll_().filter(foiSelectable_).map(function (x) { return foiPublic_(x); }), categories: Object.keys(FOI_CATS) };
}

function adminFoiRcpList_(req) {
  auth_(req, { admin: true });
  foiRcpSeed_();
  return { items: foiReadAll_().map(function (x) { return foiPublic_(x, true); }), categories: Object.keys(FOI_CATS) };
}

/** 등록(originalId 없음) 또는 수정(originalId = 고칠 줄의 ID) */
function adminFoiRcpSave_(req) {
  var me = auth_(req, { admin: true });
  var c = foiClean_(req.item);
  if (c.errors.length) throw appError_(c.errors.join(' '));
  var item = c.item, originalId = foiText_(req.originalId, 30);
  return withLock_(function () {
    var sh = foiRcpSheet_(), list = foiReadAll_(), old = null;
    if (originalId) {
      old = list.filter(function (x) { return x.id === originalId; })[0];
      if (!old) throw appError_('고치려는 수신처를 찾지 못했어요. 목록을 새로 고친 뒤 다시 시도해 주세요.');
      if (!item.id) item.id = old.id;
    } else if (!item.id) item.id = foiNextId_(list, item.category);
    if (list.some(function (x) { return x.id === item.id && (!old || x.id !== old.id); })) throw appError_('이미 있는 수신처ID예요: ' + item.id);
    var dup = foiDuplicate_(list, item, old && old.id);
    if (dup) throw appError_('같은 기관·담당부서·팩스번호가 이미 등록되어 있어요(' + dup.id + ').');
    var values = foiValues_(item, me, old && old.created);
    if (old) foiWrite_(sh, old.row, values);
    else foiWrite_(sh, sh.getLastRow() + 1, values);
    var sameFax = list.filter(function (x) { return x.fax === item.fax && x.id !== item.id && (!old || x.id !== old.id); });
    return { item: foiPublic_(foiRow_(values, 0), true),
             warning: sameFax.length ? '같은 팩스번호를 쓰는 수신처가 ' + sameFax.length + '곳 더 있어요: ' + sameFax.map(function (x) { return x.id; }).join(', ') : '' };
  });
}

/** 사용 / 중지만 바꿈(직원 화면에서 바로 빠지거나 다시 보임). 미검증 줄도 사용이면 직원이 고를 수 있음(발송은 검증 후) */
function adminFoiRcpSetActive_(req) {
  var me = auth_(req, { admin: true });
  var id = foiText_(req.id, 30);
  return withLock_(function () {
    var x = foiReadAll_().filter(function (r) { return r.id === id; })[0];
    if (!x) throw appError_('수신처를 찾지 못했어요.');
    var sh = foiRcpSheet_();
    sh.getRange(x.row, FR.active + 1).setValue(req.active ? FOI_ON : FOI_OFF);
    sh.getRange(x.row, FR.updated + 1).setValue(kstNow_());
    sh.getRange(x.row, FR.by + 1).setValue(me.id);
    return { id: id, active: !!req.active };
  });
}

function adminFoiRcpDelete_(req) {
  auth_(req, { admin: true });
  var id = foiText_(req.id, 30);
  return withLock_(function () {
    var x = foiReadAll_().filter(function (r) { return r.id === id; })[0];
    if (!x) throw appError_('수신처를 찾지 못했어요.');
    foiRcpSheet_().deleteRow(x.row);
    return { id: id };
  });
}

/**
 * 엑셀 일괄 등록. commit=false 면 미리보기(각 줄의 상태만 돌려줌), commit=true 면 '신규' 줄만 추가.
 * 기존 줄은 절대 바꾸지 않음 — 같은 수신처(기관·부서·팩스번호)는 '이미 있음'으로 건너뛰고, 같은 ID 는 'ID 중복'으로 막음.
 */
function adminFoiRcpImport_(req) {
  var me = auth_(req, { admin: true });
  var rows = Array.isArray(req.rows) ? req.rows : [];
  if (!rows.length) throw appError_('등록할 줄이 없어요.');
  if (rows.length > FOI_IMPORT_MAX) throw appError_('한 번에 ' + FOI_IMPORT_MAX + '줄까지 올릴 수 있어요.');
  var run = function () {
    var list = foiReadAll_(), seenKeys = {}, seenIds = {}, out = [], adds = [];
    rows.forEach(function (raw, i) {
      var c = foiClean_(raw), item = c.item, r = { line: i + 1, item: null, status: 'new', message: '' };
      if (c.errors.length) { r.status = 'error'; r.message = c.errors.join(' '); }
      else {
        var dup = foiDuplicate_(list, item);
        var k = foiKey_(item);
        if (dup) { r.status = 'dup'; r.message = '이미 등록됨(' + dup.id + ') — 기존 값을 바꾸지 않고 건너뜀'; }
        else if (seenKeys[k]) { r.status = 'dup'; r.message = '파일 안에서 ' + seenKeys[k] + '번째 줄과 같은 수신처 — 건너뜀'; }
        else if (item.id && (list.some(function (x) { return x.id === item.id; }) || seenIds[item.id])) { r.status = 'idConflict'; r.message = '이미 있는 수신처ID(' + item.id + ') — ID를 비우면 자동으로 붙여요'; }
        else {
          if (!item.id) item.id = foiNextId_(list, item.category, Object.keys(seenIds));
          seenKeys[k] = i + 1; seenIds[item.id] = true;
          adds.push(item);
        }
      }
      r.item = { id: item.id, region: item.region, org: item.org, dept: item.dept, category: item.category, fax: item.fax,
                 faxText: item.fax ? foiFaxFmt_(item.fax) : String(raw && raw.fax || ''), head: item.head, source: item.source,
                 checked: item.checked, verified: item.verified, active: item.active };
      out.push(r);
    });
    var count = function (st) { return out.filter(function (r) { return r.status === st; }).length; };
    var summary = { total: out.length, add: adds.length, dup: count('dup'), error: count('error'), idConflict: count('idConflict') };
    if (req.commit && adds.length) {
      var sh = foiRcpSheet_(), start = sh.getLastRow() + 1;
      var values = adds.map(function (it) { return foiValues_(it, me); });
      var rg = sh.getRange(start, 1, values.length, FOI_RCP_HEADERS.length);
      rg.setNumberFormat('@');
      rg.setValues(values);
    }
    return { rows: out, summary: summary, committed: !!req.commit };
  };
  return req.commit ? withLock_(run) : run();
}

// ===================== 정보공개 기본 청구 내용 =====================
// 시트 '정보공개_청구내용': 유형별 기본 청구 내용(관리자만 수정). 청구 건마다 직원이 고친 내용은 브라우저에만 있고 여기 저장하지 않음.
// 첫 줄 '재해자 [위임자 성명]([주민등록번호])의' 은 청구 건마다 위임자 정보로 자동으로 만들어서 여기 넣지 않음(개인정보 저장 안 함).
var SHEET_FOI_CONTENT = '정보공개_청구내용';
var FOI_CONTENT_HEADERS = ['청구유형ID', '청구유형명', '기본청구내용', '최종수정일', '최종수정자'];
var FOI_CONTENT_MAX = 2000;
var FOI_TAIL = '전자우편 회신 주시면 감사하겠습니다!';
// 최초 기본값(2026-12-14 제공 원문 그대로). 시트에 없는 유형만 처음 한 번 넣고, 이미 있는 줄은 바꾸지 않음.
var FOI_CONTENT_SEED = [
  ['general-msd', '일반산재 및 근골격계', [
    '1. 보험급여원부(전산, 수기)',
    '2. 평균임금산정내역서, 평균임금 산정에 참고한 기초자료 일체',
    '3. 업무상 질병 판정서',
    '4. 재해조사서(재해조사복명서)',
    '5. 특별진찰 또는 자문의 회신서',
    '6. 직업력 조사표, 직업력 정보확인원, 직업력 통합조회 결과',
    '7. 보험가입자 의견서']],
  ['average-wage', '평균임금', [
    '1. 보험급여원부(전산, 수기)',
    '2. 평균임금산정내역서, 보험급여지급확인원',
    '3. 평균임금 산정에 참고한 기초 자료 일체']],
  ['hearing-loss', '난청', [
    '1. 보험급여원부(전산, 수기)',
    '2. 평균임금산정내역서, 평균임금 산정에 참고한 기초자료 일체',
    '3. 업무상 질병 판정서',
    '4. 재해조사서(재해조사복명서)',
    '5. 소음성난청 업무관련성 평가 회신서 또는 심사관 의견서',
    '6. 직업력 조사표, 직업력 정보확인원, 직업력 통합조회 결과',
    '7. 보험가입자 의견서']],
  ['pneumoconiosis', '진폐', [
    '1. 진폐 보험급여원부(전산, 수기), 일반산재 보험급여원부(전산, 수기)',
    '2. 평균임금산정내역서, 보험급여지급확인원(진폐 및 일반산재 모두 포함)',
    '3. 사업장 관리카드, 진폐근로자 건강관리카드',
    '4. 분진작업직력확인서',
    '5. 정밀진단병력조회서(전산, 수기), 정밀진단검사결과지(전산, 수기)',
    '6. 진폐 심사 회의 결과지, 요양결정통지서',
    '7. 폐질등급 결정 당시의 자문의소견서, 주치의소견서, 결정통지서']]
];
function foiSeedText_(lines) { return lines.join('\n') + '\n\n' + FOI_TAIL; }

function foiContentSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), fresh = !ss.getSheetByName(SHEET_FOI_CONTENT);
  var sh = ensureSheet_(ss, SHEET_FOI_CONTENT, FOI_CONTENT_HEADERS);
  if (fresh) sh.getRange(1, 1, 50, FOI_CONTENT_HEADERS.length).setNumberFormat('@');
  var have = {};
  foiContentRows_(sh).forEach(function (r) { have[r.id] = true; });
  FOI_CONTENT_SEED.forEach(function (x) {
    if (have[x[0]]) return;   // 이미 있는 유형은 그대로(관리자가 고친 내용을 덮어쓰지 않음)
    var row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, FOI_CONTENT_HEADERS.length).setNumberFormat('@')
      .setValues([[x[0], x[1], foiSeedText_(x[2]), kstNow_(), '최초 등록']]);
  });
  return sh;
}
function foiContentRows_(sh) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, FOI_CONTENT_HEADERS.length).getValues().map(function (v, i) {
    return { row: i + 2, id: String(v[0]).trim(), title: String(v[1]), content: String(v[2]).replace(/\r\n?/g, '\n'),
             updated: v[3] instanceof Date ? Utilities.formatDate(v[3], 'Asia/Seoul', 'yyyy-MM-dd HH:mm') : String(v[3]), by: String(v[4]) };
  }).filter(function (r) { return r.id; });
}
function foiContentKnown_(id) { return FOI_CONTENT_SEED.some(function (x) { return x[0] === id; }); }

/** 직원·관리자 공통: 유형별 기본 청구 내용 */
function foiContents_(req) {
  auth_(req);
  var rows = withLock_(function () { return foiContentRows_(foiContentSheet_()); });
  var items = {};
  rows.forEach(function (r) {
    if (!foiContentKnown_(r.id)) return;
    items[r.id] = { title: r.title, content: r.content, updated: r.updated, by: r.by };
  });
  return { items: items };
}

/** 관리자만: 기본 청구 내용 수정(다음에 새로 작성하는 청구 건부터 적용) */
function adminFoiContentSave_(req) {
  var me = auth_(req, { admin: true });
  var id = String(req.type || '').trim();
  if (!foiContentKnown_(id)) throw appError_('알 수 없는 청구 유형이에요.');
  var text = String(req.content === undefined || req.content === null ? '' : req.content).replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/^\n+|\s+$/g, '');
  if (!text) throw appError_('기본 청구 내용을 입력해 주세요.');
  if (text.length > FOI_CONTENT_MAX) throw appError_('기본 청구 내용은 ' + FOI_CONTENT_MAX + '자까지 입력할 수 있어요.');
  if (/^\s*재해자\s/.test(text)) throw appError_("첫 줄 '재해자 [성명]([주민등록번호])의' 는 청구 건마다 자동으로 들어가요. 그 줄은 빼고 세부 청구 항목부터 입력해 주세요.");
  if (/^[=+\-@]/.test(text)) throw appError_('기본 청구 내용은 = + - @ 기호로 시작할 수 없어요.');
  if (/\d{6}\s*-\s*[1-8]\d{6}/.test(text)) throw appError_('기본 청구 내용에 주민등록번호를 넣을 수 없어요.');
  return withLock_(function () {
    var sh = foiContentSheet_(), row = foiContentRows_(sh).filter(function (r) { return r.id === id; })[0];
    var title = FOI_CONTENT_SEED.filter(function (x) { return x[0] === id; })[0][1], now = kstNow_();
    var values = [[id, title, text, now, me.id]];
    var at = row ? row.row : sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, FOI_CONTENT_HEADERS.length).setNumberFormat('@').setValues(values);
    return { type: id, title: title, content: text, updated: now, by: me.id };
  });
}

// ===================== 시트 도우미 =====================

// ===== 속도: 한 요청 안의 임시 기억 + 서버 캐시 =====
// - MEMO: 같은 요청 안에서 시트를 여러 번 열거나 같은 표를 두 번 읽지 않게(요청이 끝나면 사라짐)
// - CacheService: 계정·직원·권한 목록(작고 자주 읽음)을 5분 동안 기억. 프로그램으로 고칠 때마다 바로 지움.
//   시트를 손으로 직접 고친 경우 최대 5분 뒤 반영(급하면 편집기에서 clearCaches 실행)
var MEMO = {};
function resetMemo_() { MEMO = { sheets: {}, ss: null }; }
resetMemo_();
var CACHE_TTL = 300;
function ss_() { return MEMO.ss || (MEMO.ss = SpreadsheetApp.getActiveSpreadsheet()); }
function cacheGet_(key) {
  try { var v = CacheService.getScriptCache().get('c:' + key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
function cachePut_(key, val) {
  try { var s = JSON.stringify(val); if (s.length < 90000) CacheService.getScriptCache().put('c:' + key, s, CACHE_TTL); } catch (e) { /* 캐시 실패는 무시(시트에서 읽음) */ }
}
function cacheDrop_(key) { try { CacheService.getScriptCache().remove('c:' + key); } catch (e) { /* 무시 */ } }
/** 편집기에서 실행: 시트를 손으로 고친 뒤 바로 반영하고 싶을 때 */
function clearCaches() { ['users', 'staff', 'perms'].forEach(cacheDrop_); }

function sheet_(name) {
  if (MEMO.sheets[name]) return MEMO.sheets[name];
  return (MEMO.sheets[name] = sheetNow_(name));
}
function sheetNow_(name) {
  var ss = ss_();
  if (name === SHEET_LOG) return ensureSheet_(ss, SHEET_LOG, LOG_HEADERS);   // 새 기록 시트는 처음 쓸 때 만듦
  if (name === SHEET_FAX) return ensureSheet_(ss, SHEET_FAX, FAX_HEADERS);
  if (name === SHEET_FOI_RCP) return foiRcpSheet_();
  if (name === SHEET_FOI_CONTENT) return foiContentSheet_();
  var sh = ss.getSheetByName(name);
  if (!sh) throw appError_('시트가 준비되지 않았어요. Apps Script 편집기에서 setup을 먼저 실행해 주세요.');
  return sh;
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  // 제목 칸 확인은 6시간에 한 번만(매 요청마다 제목 줄을 읽지 않음)
  var hk = 'h:' + name + ':' + headers.length + ':' + SERVER_VERSION;
  if (sh && CacheService.getScriptCache().get(hk)) return sh;
  sh = sh || ss.insertSheet(name);
  ensureHeaders_(sh, headers);
  CacheService.getScriptCache().put(hk, '1', 21600);
  return sh;
}
function ensureHeaders_(sh, headers) {
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else {   // 예전 시트에 새로 생긴 제목 칸만 채움(기존 기록은 그대로)
    var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    for (var i = 0; i < headers.length; i++) {
      if (!cur[i]) sh.getRange(1, i + 1).setValue(headers[i]).setFontWeight('bold');
    }
  }
  return sh;
}

function readUsers_(fresh) {
  if (!fresh) { var c = cacheGet_('users'); if (c) return c; }
  var list = readUsersNow_();
  cachePut_('users', list);
  return list;
}
function readUsersNow_() {
  var sh = sheet_(SHEET_USERS);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, USER_HEADERS.length).getValues().map(function (r, i) {
    return {
      row: i + 2, id: String(r[COL.id]), name: String(r[COL.name]), role: String(r[COL.role]),
      status: String(r[COL.status]), salt: String(r[COL.salt]), hash: String(r[COL.hash]),
      mustChange: r[COL.mustChange] === true || String(r[COL.mustChange]).toUpperCase() === 'TRUE',
      created: toIso_(r[COL.created]), lastLogin: toIso_(r[COL.lastLogin])
    };
  }).filter(function (u) { return u.id; });
}

function findUser_(id) {
  var users = readUsers_();
  for (var i = 0; i < users.length; i++) if (users[i].id === id) return users[i];
  return null;
}

function newSalt_() { return 'r' + HASH_ROUNDS_NEW + '$' + Utilities.getUuid(); }
function appendUser_(id, name, role, password, mustChange) {
  var salt = newSalt_();
  sheet_(SHEET_USERS).appendRow([id, name, role, '사용', salt, hash_(password, salt), mustChange !== false, new Date(), '']);
  cacheDrop_('users');
}

/** 계정별 세션 번호 — 비밀번호를 바꾸면 올라가서 그 전 로그인은 모두 끊김 */
function sessionVersion_(id) {
  return PropertiesService.getScriptProperties().getProperty('sv:' + id) || '0';
}
function endSessions_(id) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty('sv:' + id, String(Number(props.getProperty('sv:' + id) || 0) + 1));
}

function setPassword_(id, password, mustChange) {
  var salt = newSalt_();
  updateUserField_(id, COL.salt, salt);
  updateUserField_(id, COL.hash, hash_(password, salt));
  updateUserField_(id, COL.mustChange, !!mustChange);
  endSessions_(id);
}

function updateUserField_(id, col, value) {
  var u = findUser_(id), sh = sheet_(SHEET_USERS);
  // 캐시의 줄 번호가 시트와 다르면(시트를 손으로 고친 경우) 시트에서 다시 찾음 — 다른 계정 줄에 쓰지 않게
  if (u && String(sh.getRange(u.row, COL.id + 1).getValue()) !== id) {
    cacheDrop_('users');
    u = readUsers_(true).filter(function (x) { return x.id === id; })[0] || null;
  }
  if (!u) throw appError_('없는 계정이에요.');
  sh.getRange(u.row, col + 1).setValue(value);
  cacheDrop_('users');
}

function publicUser_(u) {
  return { id: u.id, name: u.name, role: u.role, status: u.status, mustChange: u.mustChange, created: toIso_(u.created), lastLogin: toIso_(u.lastLogin),
           serverVersion: SERVER_VERSION };
}

// ===================== 기타 도우미 =====================

function hash_(password, salt) {
  var m = /^r(\d{3,6})\$/.exec(String(salt || '')), rounds = m ? Number(m[1]) : HASH_ROUNDS;
  var h = salt + ':' + password;
  for (var i = 0; i < rounds; i++) {
    h = toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + ':' + salt, Utilities.Charset.UTF_8));
  }
  return h;
}

function toHex_(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = (bytes[i] + 256) % 256;
    s += (b < 16 ? '0' : '') + b.toString(16);
  }
  return s;
}

function checkPassword_(pw) {
  if (pw.length < 8) throw appError_('비밀번호는 8자 이상이어야 해요.');
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw appError_('비밀번호에 영문과 숫자를 모두 넣어 주세요.');
}

function tempPassword_() {
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
  var s = '';
  for (var i = 0; i < 10; i++) s += chars.charAt(((raw[i] + 256) % 256) % chars.length);
  return s.slice(0, 5) + (2 + ((raw[11] + 256) % 8)) + s.slice(5);
}

function cleanId_(v) {
  return String(v || '').trim().toLowerCase();
}

/** 시트 수식으로 해석되지 않게 막고 길이를 제한합니다. */
function safe_(v, max) {
  var s = String(v === undefined || v === null ? '' : v).trim().slice(0, max || 100);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function toIso_(v) {
  return v instanceof Date ? v.toISOString() : (v ? String(v) : '');
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function appError_(message, code) {
  var e = new Error(message);
  e.isApp = true;
  e.code = code || '';
  return e;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// =====================================================================
// 업무관리(1·2단계): 직원 · 권한 · 사건 · 사건이력 · 조회기록
//  - 설계: docs/업무관리_설계.md. 기존 시트·칸은 건드리지 않고 새 시트만 추가
//  - 모든 API 는 auth_ 로 로그인 확인 + 권한 키를 서버에서 다시 검사(화면 숨김과 별개)
//  - 조회 범위는 서버가 정함: 전체사건 권한이 없으면 수임자·수행자가 본인인 사건만
//  - 근로자·상병명·연락처는 이력에 값 대신 '(변경됨)'만, 조회기록·오류 로그에는 개인정보를 남기지 않음
// =====================================================================
var SHEET_STAFF = '직원', SHEET_PERMS = '권한', SHEET_CASES = '사건', SHEET_CASE_HIST = '사건이력', SHEET_ACCESS = '조회기록';
var STAFF_HEADERS = ['직원고유번호', '성명', '직급', '팀', '연결계정', '재직', '등록일시', '수정일시', '수정자'];
var PERM_HEADERS = ['계정', '권한목록', '수정일시', '수정자'];
// A~S: 전체사건 진행현황 > 사건총괄(백데이터)와 같은 순서(가져오기·내보내기 호환). T~ : 시스템 관리 칸
var CASE_FIELDS = [
  ['no', '연번'], ['owner', '사건 수임자'], ['worker', '근로자'], ['route', '수임경로'], ['contractDate', '수임일자'],
  ['certDate', '제증명 발급일자'], ['terms', '약정조건'], ['kind', '사건종류'], ['diagnosis', '상병명'], ['performer', '사건 수행자'],
  ['assignDate', '배정일자'], ['receiptDate', '접수일자'], ['injuryDate', '재해일자'], ['office', '관할'], ['officeContact', '지사 담당자 연락처'],
  ['status', '진행상황'], ['note', '비고'], ['closeDate', '종결일자'], ['fee', '성공보수'],
  ['ownerCode', '수임자코드'], ['performerCode', '수행자코드'], ['sourceId', '영업처ID'], ['createdBy', '등록자'], ['createdAt', '등록일시'],
  ['updatedBy', '수정자'], ['updatedAt', '수정일시'], ['statusAt', '상태변경일시'], ['deleted', '삭제'], ['importId', '가져오기ID']
];
var CASE_HEADERS = CASE_FIELDS.map(function (f) { return f[1]; });
var CI = {}; CASE_FIELDS.forEach(function (f, i) { CI[f[0]] = i; });
var CASE_LABEL = {}; CASE_FIELDS.forEach(function (f) { CASE_LABEL[f[0]] = f[1]; });
var CASE_HIST_HEADERS = ['일시', '사건번호', '계정', '이름', '구분', '항목', '이전값', '새값'];
var ACCESS_HEADERS = ['일시', '계정', '동작', '대상', '건수'];
var CASE_STATUS = ['접수전', '접수완료', '요양승인', '장해승인', '심사/재심사청구', '관리사건', '사건종결'];
var CASE_DATE_FIELDS = ['contractDate', 'certDate', 'assignDate', 'receiptDate', 'injuryDate', 'closeDate'];
var CASE_SENSITIVE = ['worker', 'diagnosis', 'officeContact'];   // 이력에 값을 남기지 않음, 목록 응답에서 뺌(근로자 제외)
var CASE_GROUPS = {
  basic: ['worker', 'route', 'contractDate', 'certDate', 'terms', 'kind', 'diagnosis', 'injuryDate'],   // 수임자
  assign: ['performerCode', 'assignDate'],                                                               // 배정 권한
  progress: ['receiptDate', 'status', 'office', 'officeContact', 'note', 'closeDate', 'fee']             // 수행자
};
var STAFF_POSITIONS = ['대표', '부대표', '노무사', '직원'];
var PERMS = [
  ['caseAll', '전체사건 조회'], ['caseOwn', '본인 사건 조회'], ['caseEdit', '사건 등록 및 수정'], ['caseAssign', '사건 배정'],
  ['crm', '영업처 조회 및 수정'], ['perfAll', '전체성과 조회'], ['expWrite', '지출결의서 작성'], ['expApprove', '지출결의서 승인'], ['acct', '회계 조회 및 관리']
];
var PERM_KEYS = PERMS.map(function (p) { return p[0]; });
var POSITION_PERMS = {
  '대표': PERM_KEYS, '부대표': PERM_KEYS,
  '노무사': ['caseOwn', 'caseEdit', 'crm', 'expWrite'],
  '직원': ['caseOwn', 'caseEdit', 'expWrite']
};

ROUTES['work.me'] = workMe_;
ROUTES['staff.list'] = staffList_;
ROUTES['admin.staff.save'] = adminStaffSave_;
ROUTES['admin.perms.list'] = adminPermsList_;
ROUTES['admin.perms.save'] = adminPermsSave_;
ROUTES['cases.list'] = casesList_;
ROUTES['cases.get'] = casesGet_;
ROUTES['cases.create'] = casesCreate_;
ROUTES['cases.update'] = casesUpdate_;
ROUTES['cases.delete'] = casesDelete_;
ROUTES['cases.export'] = casesExport_;
ROUTES['dashboard.summary'] = dashboardSummary_;

function wmSheet_(name) {
  if (MEMO.sheets[name]) return MEMO.sheets[name];
  return (MEMO.sheets[name] = wmSheetNow_(name));
}
function wmSheetNow_(name) {
  var ss = ss_();
  var map = {}; map[SHEET_STAFF] = STAFF_HEADERS; map[SHEET_PERMS] = PERM_HEADERS; map[SHEET_CASES] = CASE_HEADERS;
  map[SHEET_CASE_HIST] = CASE_HIST_HEADERS; map[SHEET_ACCESS] = ACCESS_HEADERS;
  var sh = ensureSheet_(ss, name, map[name]);
  if (name === SHEET_CASES || name === SHEET_STAFF) {   // 번호·날짜·전화번호가 숫자로 바뀌지 않게 글자 서식
    if (sh.getRange(1, 1).getNote() !== 'text') { sh.getRange(1, 1, sh.getMaxRows(), map[name].length).setNumberFormat('@'); sh.getRange(1, 1).setNote('text'); }
  }
  return sh;
}
function wmRows_(name, width) {
  var sh = wmSheet_(name), n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, width).getValues();
}
function cell_(v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd') : String(v === null || v === undefined ? '' : v); }
function plain_(v) { return String(v || '').replace(/^'/, ''); }
/** 수정 표시(동시 수정 감지용): 한국시간 + 밀리초 + 난수 — 같은 분에 두 번 고쳐도 다름 */
function stamp_() {
  var d = new Date();
  return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') + '.' + ('00' + d.getMilliseconds()).slice(-3) + Math.floor(Math.random() * 90 + 10);
}

// ----- 직원 · 권한 -----
function readStaff_(fresh) {
  if (!fresh) { var c = cacheGet_('staff'); if (c) return c; }
  var list = readStaffNow_(); cachePut_('staff', list); return list;
}
function readStaffNow_() {
  return wmRows_(SHEET_STAFF, STAFF_HEADERS.length).map(function (r, i) {
    return { row: i + 2, code: plain_(cell_(r[0])).toUpperCase(), name: plain_(cell_(r[1])), position: cell_(r[2]), team: plain_(cell_(r[3])),
             account: cell_(r[4]).toLowerCase(), active: cell_(r[5]) !== '퇴사' };
  }).filter(function (s) { return s.code; });
}
function readPerms_(fresh) {
  if (!fresh) { var c = cacheGet_('perms'); if (c) return c; }
  var p = readPermsNow_(); cachePut_('perms', p); return p;
}
function readPermsNow_() {
  var out = {};
  wmRows_(SHEET_PERMS, PERM_HEADERS.length).forEach(function (r) {
    var id = cell_(r[0]).toLowerCase(); if (!id) return;
    out[id] = cell_(r[1]).split(',').map(function (s) { return s.trim(); }).filter(function (k) { return PERM_KEYS.indexOf(k) >= 0; });
  });
  return out;
}
/** 로그인 계정 → 업무관리 정보(연결된 직원, 권한 목록) */
function workCtx_(user) {
  var staff = readStaff_().filter(function (s) { return s.account === user.id && s.active; })[0] || null;
  var explicit = readPerms_()[user.id];
  var perms = user.role === '관리자' ? PERM_KEYS.slice() : explicit ? explicit : staff ? (POSITION_PERMS[staff.position] || POSITION_PERMS['직원']).slice() : [];
  return { user: user, staff: staff, perms: perms, has: function (k) { return perms.indexOf(k) >= 0; } };
}
function need_(ctx, key) {
  if (!ctx.has(key)) throw appError_('이 작업을 할 권한이 없어요. 관리자에게 권한을 요청해 주세요.', 'FORBIDDEN');
}
function workMe_(req) { return workMeOf_(workCtx_(auth_(req))); }
function workMeOf_(ctx) {
  return { staff: ctx.staff && { code: ctx.staff.code, name: ctx.staff.name, position: ctx.staff.position, team: ctx.staff.team },
           perms: ctx.perms, permList: PERMS, statuses: CASE_STATUS, positions: STAFF_POSITIONS };
}
/** 직원 목록(수임자·수행자 고르기용) — 사건 권한이 있는 사람만 */
function staffList_(req) {
  var ctx = workCtx_(auth_(req));
  if (!ctx.has('caseOwn') && !ctx.has('caseAll') && ctx.user.role !== '관리자') need_(ctx, 'caseOwn');
  return { staff: staffListOf_(ctx) };
}
function staffListOf_(ctx) {
  if (!ctx.has('caseOwn') && !ctx.has('caseAll') && ctx.user.role !== '관리자') return [];
  var admin = ctx.user.role === '관리자';
  return readStaff_().map(function (s) {
    var o = { code: s.code, name: s.name, position: s.position, team: s.team, active: s.active };
    if (admin) o.account = s.account;
    return o;
  });
}
function adminStaffSave_(req) {
  var me = auth_(req, { admin: true });
  var code = String(req.code || '').trim().toUpperCase();
  if (!/^[A-Z]{2,6}\d{2,5}$/.test(code)) throw appError_('직원 고유번호는 영문 2~6자 + 숫자 2~5자로 적어 주세요(예: TAE001).');
  var name = safe_(req.name, 30); if (!name) throw appError_('성명을 입력해 주세요.');
  var position = STAFF_POSITIONS.indexOf(req.position) >= 0 ? req.position : '직원';
  var team = safe_(req.team, 30), account = cleanId_(req.account), active = req.active === false ? '퇴사' : '재직';
  if (account && !findUser_(account)) throw appError_('연결할 계정(' + account + ')이 없어요. 직원 계정 관리에서 먼저 만들어 주세요.');
  withLock_(function () {
    var list = readStaff_(true), cur = list.filter(function (s) { return s.code === code; })[0];
    if (req.isNew && cur) throw appError_('이미 있는 직원 고유번호예요.');
    if (!req.isNew && !cur) throw appError_('없는 직원이에요.');
    if (account && list.some(function (s) { return s.account === account && s.code !== code && s.active; })) throw appError_('그 계정은 이미 다른 직원과 연결돼 있어요.');
    var sh = wmSheet_(SHEET_STAFF), now = kstNow_();
    var row = [code, name, position, team, account, active, cur ? sh.getRange(cur.row, 7).getValue() : now, now, me.id];
    if (cur) sh.getRange(cur.row, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
    cacheDrop_('staff');
  });
  return { ok: true };
}
function adminPermsList_(req) {
  auth_(req, { admin: true });
  var perms = readPerms_(), staff = readStaff_();
  return { permList: PERMS, positions: POSITION_PERMS, accounts: readUsers_().map(function (u) {
    var s = staff.filter(function (x) { return x.account === u.id && x.active; })[0];
    return { id: u.id, name: u.name, role: u.role, status: u.status, staff: s ? { code: s.code, name: s.name, position: s.position } : null,
             custom: perms[u.id] || null, effective: workCtx_(u).perms };
  }) };
}
function adminPermsSave_(req) {
  var me = auth_(req, { admin: true });
  var id = cleanId_(req.id); if (!findUser_(id)) throw appError_('없는 계정이에요.');
  var reset = req.reset === true;
  var list = (req.perms || []).filter(function (k) { return PERM_KEYS.indexOf(k) >= 0; });
  withLock_(function () {
    var sh = wmSheet_(SHEET_PERMS), rows = wmRows_(SHEET_PERMS, PERM_HEADERS.length), at = -1;
    rows.forEach(function (r, i) { if (cell_(r[0]).toLowerCase() === id) at = i + 2; });
    cacheDrop_('perms');
    if (reset) { if (at > 0) sh.deleteRow(at); return; }   // 직급 기본값으로 되돌림
    var row = [id, list.join(','), kstNow_(), me.id];
    if (at > 0) sh.getRange(at, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
  });
  return { ok: true };
}

// ----- 사건 -----
function caseObj_(r, i) {
  var o = { row: i + 2 };
  CASE_FIELDS.forEach(function (f, k) { o[f[0]] = plain_(cell_(r[k])); });
  o.ownerCode = o.ownerCode.toUpperCase(); o.performerCode = o.performerCode.toUpperCase();
  return o;
}
function readCases_(withDeleted) {
  if (!MEMO.cases) MEMO.cases = wmRows_(SHEET_CASES, CASE_HEADERS.length).map(caseObj_);   // 한 요청에서 한 번만 읽음
  return MEMO.cases.filter(function (c) { return c.no && (withDeleted || c.deleted !== 'Y'); });
}
function isMine_(ctx, c) {
  if (!ctx.staff) return false;
  var code = ctx.staff.code, nm = ctx.staff.name;
  return { owner: c.ownerCode ? c.ownerCode === code : c.owner === nm, performer: c.performerCode ? c.performerCode === code : (!!c.performer && c.performer === nm) };
}
function canView_(ctx, c) {
  if (ctx.has('caseAll')) return true;
  if (!ctx.has('caseOwn')) return false;
  var m = isMine_(ctx, c); return m.owner || m.performer;
}
/** 이 사람이 이 사건에서 고칠 수 있는 항목 묶음 */
function editGroups_(ctx, c) {
  var g = [], m = isMine_(ctx, c), manager = ctx.has('caseAll') && ctx.has('caseEdit');
  if (ctx.has('caseEdit') && (m.owner || manager)) g.push('basic');
  if (ctx.has('caseAssign')) g.push('assign');
  if (ctx.has('caseEdit') && (m.performer || manager)) g.push('progress');
  return g;
}
function casePublic_(ctx, c, full) {
  var o = {};
  CASE_FIELDS.forEach(function (f) { if (f[0] !== 'deleted') o[f[0]] = c[f[0]]; });
  if (!full) { delete o.diagnosis; delete o.officeContact; }   // 목록에는 상병명·연락처를 보내지 않음
  var m = isMine_(ctx, c); o.mine = { owner: m.owner, performer: m.performer };
  o.canEdit = editGroups_(ctx, c);
  return o;
}
function access_(ctx, action, target, count) {
  try { wmSheet_(SHEET_ACCESS).appendRow([new Date(), ctx.user.id, action, String(target || '').slice(0, 120), count || '']); } catch (e) { /* 기록 실패로 업무를 막지 않음 */ }
}
function caseFilter_(ctx, cases, q) {
  q = q || {};
  var scope = q.scope || (ctx.has('caseAll') ? 'all' : 'mine');
  if (scope === 'all' && !ctx.has('caseAll')) scope = 'mine';
  if (!ctx.has('caseAll') && !ctx.has('caseOwn')) need_(ctx, 'caseOwn');
  var text = String(q.text || '').replace(/\s+/g, '').toLowerCase();
  return cases.filter(function (c) {
    if (!canView_(ctx, c)) return false;
    var m = isMine_(ctx, c), closed = c.status === '사건종결';
    if (scope === 'mine' && !(m.owner || m.performer)) return false;
    if (scope === 'mineOwner' && !m.owner) return false;
    if (scope === 'minePerformer' && !m.performer) return false;
    if (scope === 'mineBoth' && !(m.owner && m.performer)) return false;
    if (scope === 'mineOpen' && (!(m.owner || m.performer) || closed)) return false;
    if (scope === 'mineClosed' && (!(m.owner || m.performer) || !closed)) return false;
    if (q.ownerCode && c.ownerCode !== String(q.ownerCode).toUpperCase()) return false;
    if (q.performerCode && c.performerCode !== String(q.performerCode).toUpperCase()) return false;
    if (q.kind && c.kind !== q.kind) return false;
    if (q.status && (q.status === '진행중' ? (closed || c.status === '접수전' || !c.status) : (c.status || '접수전') !== q.status)) return false;
    if (q.from && (!c.contractDate || c.contractDate < q.from)) return false;
    if (q.to && (!c.contractDate || c.contractDate > q.to)) return false;
    if (text) {
      var hay = [c.no, c.worker, c.owner, c.performer, c.kind, c.route, c.office, c.note].join('|').replace(/\s+/g, '').toLowerCase();
      if (hay.indexOf(text) < 0) return false;
    }
    return true;
  });
}
function caseSort_(list) {   // 진행상황 순서 → 수임일자 최신 → 번호
  return list.sort(function (a, b) {
    var sa = CASE_STATUS.indexOf(a.status || '접수전'), sb = CASE_STATUS.indexOf(b.status || '접수전');
    if (sa !== sb) return (sa < 0 ? 99 : sa) - (sb < 0 ? 99 : sb);
    if (a.contractDate !== b.contractDate) return a.contractDate < b.contractDate ? 1 : -1;
    return a.no < b.no ? 1 : -1;
  });
}
function casesList_(req) {
  var ctx = workCtx_(auth_(req));
  var cases = readCases_();
  var all = caseFilter_(ctx, cases, req.q), size = Math.min(Math.max(Number(req.size) || 50, 10), 200), offset = Math.max(Number(req.offset) || 0, 0);
  caseSort_(all);
  var kinds = {}; cases.forEach(function (c) { if (c.kind && canView_(ctx, c)) kinds[c.kind] = 1; });
  // 목록 조회는 기록하지 않음(속도) — 개인정보를 자세히 보는 상세 조회·엑셀은 계속 기록
  var out = { rows: all.slice(offset, offset + size).map(function (c) { return casePublic_(ctx, c, false); }), total: all.length, offset: offset, size: size,
           kinds: Object.keys(kinds).sort(), canCreate: ctx.has('caseEdit'), canAssign: ctx.has('caseAssign'), canAll: ctx.has('caseAll') };
  if (req.boot) bootInfo_(ctx, out);
  return out;
}
/** 화면이 처음 열 때 필요한 내 정보·직원 목록을 같은 응답에 붙여 줌(요청 횟수 줄이기) */
function bootInfo_(ctx, out) {
  out.me = workMeOf_(ctx);
  out.staff = staffListOf_(ctx);
}
function caseFind_(no) {
  no = String(no || '').trim();
  var list = readCases_(true);
  for (var i = 0; i < list.length; i++) if (list[i].no === no && list[i].deleted !== 'Y') return list[i];
  return null;
}
function casesGet_(req) {
  var ctx = workCtx_(auth_(req));
  var c = caseFind_(req.no);
  if (!c || !canView_(ctx, c)) throw appError_('없는 사건이거나 볼 권한이 없어요.');
  access_(ctx, '사건상세', c.no, 1);
  var hist = wmRows_(SHEET_CASE_HIST, CASE_HIST_HEADERS.length).filter(function (r) { return cell_(r[1]) === c.no; }).map(function (r) {
    return { at: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Seoul', 'yyyy-MM-dd HH:mm') : cell_(r[0]), by: cell_(r[3]) || cell_(r[2]), type: cell_(r[4]),
             field: cell_(r[5]), before: plain_(cell_(r[6])), after: plain_(cell_(r[7])) };
  }).reverse();
  return { item: casePublic_(ctx, c, true), history: hist };
}
function cleanCaseValue_(k, v) {
  v = String(v === undefined || v === null ? '' : v).trim();
  if (CASE_DATE_FIELDS.indexOf(k) >= 0) {
    if (!v) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw appError_(CASE_LABEL[k] + '는 날짜(YYYY-MM-DD)로 적어 주세요.');
    return v;
  }
  if (k === 'status') { if (!v) return '접수전'; if (CASE_STATUS.indexOf(v) < 0) throw appError_('진행상황 값이 올바르지 않아요.'); return v; }
  if (k === 'fee') { var d = v.replace(/[,\s원]/g, ''); if (d && !/^\d{1,12}$/.test(d)) throw appError_('성공보수는 숫자(원)로 적어 주세요.'); return d; }
  var max = k === 'note' ? 1000 : k === 'diagnosis' ? 300 : 120;
  return safe_(v, max);
}
function staffByCode_(code) { code = String(code || '').toUpperCase(); return readStaff_().filter(function (s) { return s.code === code; })[0] || null; }
function nextCaseNo_(code, date) {
  var yy = String(date || kstToday_()).slice(2, 4), prefix = code + '-' + yy + '-', max = 0;
  readCases_(true).forEach(function (c) {
    if (c.no.indexOf(prefix) === 0) { var n = Number(c.no.slice(prefix.length)); if (n > max) max = n; }
  });
  var seq = String(max + 1); while (seq.length < 3) seq = '0' + seq;
  return prefix + seq;
}
function histRows_(no, ctx, type, field, before, after) {
  var sens = CASE_SENSITIVE.indexOf(field) >= 0;
  return [new Date(), no, ctx.user.id, ctx.staff ? ctx.staff.name : ctx.user.name, type, CASE_LABEL[field] || field,
          sens ? (before ? '(변경됨)' : '') : safe_(before, 200), sens ? (after ? '(변경됨)' : '') : safe_(after, 200)];
}
function casesCreate_(req) {
  var ctx = workCtx_(auth_(req));
  need_(ctx, 'caseEdit');
  var d = req.item || {}, manager = ctx.has('caseAll');
  var ownerCode = String(d.ownerCode || (ctx.staff && ctx.staff.code) || '').toUpperCase();
  if (!ownerCode) throw appError_('이 계정은 직원과 연결돼 있지 않아 사건을 등록할 수 없어요. 관리자 설정에서 직원과 계정을 연결해 주세요.');
  if (!manager && (!ctx.staff || ownerCode !== ctx.staff.code)) throw appError_('수임자는 본인만 지정할 수 있어요.');
  var owner = staffByCode_(ownerCode); if (!owner) throw appError_('수임자(직원 고유번호 ' + ownerCode + ')가 직원 목록에 없어요.');
  var row = CASE_HEADERS.map(function () { return ''; });
  CASE_GROUPS.basic.forEach(function (k) { row[CI[k]] = cleanCaseValue_(k, d[k]); });
  if (!row[CI.worker]) throw appError_('근로자 성명을 입력해 주세요.');
  ['note'].forEach(function (k) { row[CI[k]] = cleanCaseValue_(k, d[k]); });
  row[CI.status] = '접수전';
  if (d.performerCode) {
    if (!ctx.has('caseAssign')) throw appError_('수행자 배정은 배정 권한이 있는 사람만 할 수 있어요.');
    var p = staffByCode_(d.performerCode); if (!p) throw appError_('수행자가 직원 목록에 없어요.');
    row[CI.performerCode] = p.code; row[CI.performer] = p.name; row[CI.assignDate] = cleanCaseValue_('assignDate', d.assignDate) || kstToday_();
  }
  row[CI.owner] = owner.name; row[CI.ownerCode] = owner.code;
  var now = stamp_();
  row[CI.createdBy] = ctx.user.id; row[CI.createdAt] = now; row[CI.updatedBy] = ctx.user.id; row[CI.updatedAt] = now; row[CI.statusAt] = now;
  var no;
  withLock_(function () {
    no = nextCaseNo_(owner.code, row[CI.contractDate]);
    row[CI.no] = no;
    wmSheet_(SHEET_CASES).appendRow(row.map(function (v) { return v === '' ? '' : String(v); }));
    MEMO.cases = null;
    var h = wmSheet_(SHEET_CASE_HIST);
    h.appendRow(histRows_(no, ctx, '등록', 'no', '', no));
    if (row[CI.performerCode]) h.appendRow(histRows_(no, ctx, '배정', 'performer', '', row[CI.performer]));
  });
  return { no: no };
}
function casesUpdate_(req) {
  var ctx = workCtx_(auth_(req));
  var changes = req.changes || {}, rows = [], result;
  withLock_(function () {
    var c = caseFind_(req.no);
    if (!c || !canView_(ctx, c)) throw appError_('없는 사건이거나 볼 권한이 없어요.');
    if (req.updatedAt && c.updatedAt && req.updatedAt !== c.updatedAt) throw appError_('다른 사람이 먼저 이 사건을 고쳤어요. 새로 불러온 뒤 다시 고쳐 주세요.', 'CONFLICT');
    var groups = editGroups_(ctx, c), allowed = {};
    groups.forEach(function (g) { CASE_GROUPS[g].forEach(function (k) { allowed[k] = 1; }); });
    var next = {}, any = false;
    Object.keys(changes).forEach(function (k) {
      if (!CASE_LABEL[k] || ['no', 'owner', 'ownerCode', 'performer', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt', 'statusAt', 'deleted', 'sourceId'].indexOf(k) >= 0) throw appError_('바꿀 수 없는 항목이에요: ' + (CASE_LABEL[k] || k));
      if (!allowed[k]) throw appError_('「' + (k === 'performerCode' ? '사건 수행자' : CASE_LABEL[k]) + '」은(는) 고칠 권한이 없어요.', 'FORBIDDEN');
      var v;
      if (k === 'performerCode') {
        var code = String(changes[k] || '').toUpperCase(), p = code ? staffByCode_(code) : null;
        if (code && !p) throw appError_('수행자가 직원 목록에 없어요.');
        if (code === c.performerCode) return;
        next.performerCode = code; next.performer = p ? p.name : '';
        rows.push(histRows_(c.no, ctx, '배정', 'performer', c.performer, next.performer));
        any = true; return;
      }
      v = cleanCaseValue_(k, changes[k]);
      if (k === 'worker' && !v) throw appError_('근로자 성명은 비울 수 없어요.');
      if (v === c[k]) return;
      next[k] = v; any = true;
      rows.push(histRows_(c.no, ctx, k === 'status' ? '상태변경' : '수정', k, c[k], v));
    });
    if (next.performerCode && !c.assignDate && changes.assignDate === undefined) {   // 처음 배정하면 배정일자를 오늘로
      next.assignDate = kstToday_(); rows.push(histRows_(c.no, ctx, '배정', 'assignDate', '', next.assignDate));
    }
    if (!any) { result = { item: casePublic_(ctx, c, true), changed: 0 }; return; }
    var now = stamp_();
    next.updatedBy = ctx.user.id; next.updatedAt = now;
    if (next.status !== undefined) next.statusAt = now;
    var sh = wmSheet_(SHEET_CASES);
    // 바뀐 칸들을 한 번에 씀(칸마다 따로 쓰면 느림)
    var full = CASE_FIELDS.map(function (f) { return next[f[0]] !== undefined ? next[f[0]] : c[f[0]]; });
    full[CI.deleted] = c.deleted || '';
    // 읽을 때 뗀 수식 방지 표시(')를 다시 붙여 씀 — 새로 고친 값은 이미 붙어 있음
    sh.getRange(c.row, 1, 1, full.length).setValues([full.map(function (v) { v = v === null || v === undefined ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; })]);
    Object.keys(next).forEach(function (k) { c[k] = next[k]; });
    MEMO.cases = null;
    var h = wmSheet_(SHEET_CASE_HIST);
    if (rows.length) h.getRange(h.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);   // 이력 여러 줄도 한 번에
    result = { item: casePublic_(ctx, c, true), changed: rows.length };
  });
  return result;
}
function casesDelete_(req) {
  var ctx = workCtx_(auth_(req));
  if (ctx.user.role !== '관리자') throw appError_('사건 삭제는 관리자만 할 수 있어요.', 'FORBIDDEN');
  withLock_(function () {
    var c = caseFind_(req.no); if (!c) throw appError_('없는 사건이에요.');
    var sh = wmSheet_(SHEET_CASES);
    sh.getRange(c.row, CI.deleted + 1).setValue('Y'); sh.getRange(c.row, CI.updatedBy + 1).setValue(ctx.user.id); sh.getRange(c.row, CI.updatedAt + 1).setValue(stamp_());
    wmSheet_(SHEET_CASE_HIST).appendRow(histRows_(c.no, ctx, '삭제', 'deleted', '', 'Y'));
  });
  return { ok: true };
}
/** 엑셀 내려받기용: 지금 조건에 맞는(볼 수 있는) 사건 전체의 A~S열 */
function casesExport_(req) {
  var ctx = workCtx_(auth_(req));
  var list = caseSort_(caseFilter_(ctx, readCases_(), req.q));
  access_(ctx, '사건엑셀', (req.q && req.q.scope) || '', list.length);
  return { headers: CASE_HEADERS.slice(0, 19), rows: list.map(function (c) { return CASE_FIELDS.slice(0, 19).map(function (f) { return c[f[0]]; }); }) };
}
function dashboardSummary_(req) {
  var ctx = workCtx_(auth_(req));
  var month = kstToday_().slice(0, 7), cases = readCases_();
  function count(list) {
    var o = { total: list.length, before: 0, open: 0, closed: 0, monthContract: 0, byStatus: {} };
    CASE_STATUS.forEach(function (s) { o.byStatus[s] = 0; });
    list.forEach(function (c) {
      var s = c.status || '접수전'; o.byStatus[s] = (o.byStatus[s] || 0) + 1;
      if (s === '접수전') o.before++; else if (s === '사건종결') o.closed++; else o.open++;
      if ((c.contractDate || '').slice(0, 7) === month) o.monthContract++;
    });
    return o;
  }
  var mine = ctx.staff ? cases.filter(function (c) { var m = isMine_(ctx, c); return m.owner || m.performer; }) : [];
  var out = { month: month, staff: ctx.staff && { code: ctx.staff.code, name: ctx.staff.name }, perms: ctx.perms, mine: null, all: null };
  if (ctx.has('caseOwn') || ctx.has('caseAll')) {
    out.mine = count(mine);
    out.mine.owner = mine.filter(function (c) { return isMine_(ctx, c).owner; }).length;
    out.mine.performer = mine.filter(function (c) { return isMine_(ctx, c).performer; }).length;
    out.mine.monthContract = mine.filter(function (c) { return isMine_(ctx, c).owner && (c.contractDate || '').slice(0, 7) === month; }).length;
    out.recent = caseSort_(mine.filter(function (c) { return c.status !== '사건종결'; })).slice(0, 8).map(function (c) { return casePublic_(ctx, c, false); });
  }
  if (ctx.has('caseAll')) out.all = count(cases);
  if (req.boot) bootInfo_(ctx, out);
  return out;
}


// =====================================================================
// 데이터 가져오기(관리자) — 기존 구글 시트·엑셀·CSV·드라이브 자료를 시스템 시트로 옮김
//  - 원본은 읽기만 함(원본 시트·드라이브 파일에 쓰기·삭제 없음)
//  - 검사(import.check)는 아무것도 쓰지 않음 → 관리자가 결과를 확인한 뒤 실행(import.apply)
//  - 같은 자료를 다시 가져와도 중복 등록 안 됨(사건=연번, 나머지=원본 내용 지문)
//  - 이미 있는 자료와 내용이 다르면 덮어쓰지 않고 '검토 필요'로 건너뜀
//  - 가져온 줄마다 가져오기ID를 붙여 그 작업만 되돌릴 수 있음(가져온 뒤 고친 줄은 되돌리지 않고 알려 줌)
//  - 결재 상태가 원본에서 확인되지 않으면 승인으로 처리하지 않음('결재확인필요')
//  - 개인정보는 로그에 남기지 않음
// =====================================================================
var SHEET_IMPORT_LOG = '가져오기기록';
var IMPORT_LOG_HEADERS = ['가져오기ID', '일시', '계정', '대상', '원본종류', '원본이름', '원본위치', '원본건수', '등록', '건너뜀(같은자료)', '검토필요(다른내용)', '오류',
                          '상태', '되돌린일시', '되돌린계정', '되돌린건수', '되돌리지않음(수정됨)', '메모'];
function imFields_(list) { return list.map(function (x) { return x.split(':'); }); }
var IM_TABLES = {
  clients: { sheet: '영업처', label: '영업처', idPrefix: 'C', fields: imFields_([
    'id:관리번호', 'staff:영업담당자', 'staffCode:영업담당자코드', 'company:업체명', 'branch:지점명', 'region:지역', 'ctype:업체유형', 'address:주소',
    'contact:담당자', 'contactTitle:담당자직위', 'phone:전화번호', 'terms:약정조건', 'coop:협력상태', 'visitDate:방문일', 'lastContact:최근연락일',
    'contactLog:연락기록', 'referrals:소개횟수', 'nextContact:다음연락예정일', 'note:비고', 'dupOf:중복후보', 'fp:원본지문',
    'createdBy:등록자', 'createdAt:등록일시', 'updatedBy:수정자', 'updatedAt:수정일시', 'deleted:삭제', 'importId:가져오기ID']) },
  acts: { sheet: '영업활동', label: '영업활동', idPrefix: 'A', fields: imFields_([
    'id:활동ID', 'date:활동일자', 'month:보고월', 'staff:직원', 'staffCode:직원코드', 'team:팀', 'type:활동유형', 'company:방문업체', 'clientId:영업처관리번호',
    'content:내용', 'companion:동행자', 'result:결과', 'plan:향후계획', 'note:비고', 'fp:원본지문', 'createdBy:등록자', 'createdAt:등록일시', 'importId:가져오기ID']) },
  mvp: { sheet: '영업MVP', label: '영업 MVP', idPrefix: 'M', fields: imFields_([
    'id:MVP_ID', 'month:월', 'team:팀', 'staff:직원', 'staffCode:직원코드', 'title:구분', 'content:내용', 'note:비고', 'fp:원본지문',
    'createdBy:등록자', 'createdAt:등록일시', 'importId:가져오기ID']) },
  expenses: { sheet: '지출결의서', label: '지출결의서', idPrefix: 'E', fields: imFields_([
    'id:결의서ID', 'month:월', 'staff:작성자', 'staffCode:작성자코드', 'team:소속', 'position:직급', 'status:상태', 'approval:기존결재정보', 'total:합계',
    'srcKey:원본키', 'srcName:원본파일', 'srcFileId:원본파일ID', 'createdBy:등록자', 'createdAt:등록일시', 'updatedBy:수정자', 'updatedAt:수정일시', 'importId:가져오기ID']) },
  expItems: { sheet: '지출상세', label: '지출상세', idPrefix: 'D', fields: imFields_([
    'id:상세ID', 'expId:결의서ID', 'line:순번', 'date:사용일자', 'account:계정과목', 'detail:상세내용', 'method:결제수단', 'amount:금액', 'corp:법인부담',
    'note:비고', 'caseNo:사건번호', 'createdAt:등록일시', 'importId:가져오기ID']) },
  evidence: { sheet: '증빙자료', label: '증빙자료', idPrefix: 'V', fields: imFields_([
    'id:증빙ID', 'expId:결의서ID', 'itemId:상세ID', 'fileId:드라이브파일ID', 'fileName:파일명', 'mime:형식', 'createdBy:등록자', 'createdAt:등록일시', 'importId:가져오기ID']) }
};
var EXP_STATUS = ['임시저장', '제출', '결재대기', '승인', '반려', '정산완료', '결재확인필요'];
var IM_TARGETS = ['cases', 'staff', 'clients', 'acts', 'mvp', 'expenses'];
var IM_MAX_ROWS = 20000;

ROUTES['import.source.sheets'] = imSourceSheets_;
ROUTES['import.source.read'] = imSourceRead_;
ROUTES['import.drive.list'] = imDriveList_;
ROUTES['import.drive.read'] = imDriveRead_;
ROUTES['import.check'] = imCheck_;
ROUTES['import.apply'] = imApply_;
ROUTES['import.batches'] = imBatches_;
ROUTES['import.rollback'] = imRollback_;
ROUTES['import.compare'] = imCompare_;
ROUTES['import.perf'] = imPerf_;
ROUTES['import.config.get'] = imConfigGet_;
ROUTES['import.config.save'] = imConfigSave_;

/** 편집기에서 한 번 실행: 다른 스프레드시트·드라이브 폴더를 읽는 권한을 승인(데이터 가져오기 전에 필요) */
function authorizeImport() {
  SpreadsheetApp.openById(SpreadsheetApp.getActiveSpreadsheet().getId());
  DriveApp.getRootFolder();
  imSheet_(SHEET_IMPORT_LOG); Object.keys(IM_TABLES).forEach(function (k) { imSheet_(IM_TABLES[k].sheet); });
  console.log('데이터 가져오기 권한 승인 완료');
}

function imSheet_(name) {
  if (MEMO.sheets[name]) return MEMO.sheets[name];
  var headers = name === SHEET_IMPORT_LOG ? IMPORT_LOG_HEADERS : null;
  Object.keys(IM_TABLES).forEach(function (k) { if (IM_TABLES[k].sheet === name) headers = IM_TABLES[k].fields.map(function (f) { return f[1]; }); });
  var sh = ensureSheet_(ss_(), name, headers);
  if (sh.getRange(1, 1).getNote() !== 'text') { sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@'); sh.getRange(1, 1).setNote('text'); }
  return (MEMO.sheets[name] = sh);
}
function imRows_(key) {
  var t = IM_TABLES[key], sh = imSheet_(t.sheet), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, t.fields.length).getValues().map(function (r, i) {
    var o = { row: i + 2 }; t.fields.forEach(function (f, k) { o[f[0]] = plain_(cell_(r[k])); }); return o;
  });
}
function imCellOut_(v) { v = v === null || v === undefined ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; }   // 수식으로 바뀌지 않게
function imAppend_(name, width, rows) {
  if (!rows.length) return;
  var sh = name === SHEET_CASES ? wmSheet_(name) : imSheet_(name);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setValues(rows.map(function (r) { return r.map(imCellOut_); }));
}

// ----- 원본 읽기(읽기 전용) -----
function imSpreadsheetId_(v) {
  v = String(v || '').trim();
  var m = v.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/) || v.match(/^([A-Za-z0-9_-]{25,})$/);
  if (!m) throw appError_('구글 스프레드시트 주소를 확인해 주세요. (https://docs.google.com/spreadsheets/d/… 형식)');
  return m[1];
}
function imOpen_(v) {
  try { return SpreadsheetApp.openById(imSpreadsheetId_(v)); }
  catch (e) {
    if (e && e.code) throw e;
    throw appError_('스프레드시트를 열 수 없어요. ① 서버(Apps Script)를 배포한 구글 계정에 그 시트의 보기 권한이 있는지 ② 편집기에서 authorizeImport 를 한 번 실행해 권한을 승인했는지 확인해 주세요.');
  }
}
var IM_LOOKUP_FN = /\b(IMPORTRANGE|FILTER|QUERY|SORT|UNIQUE|ARRAYFORMULA|VLOOKUP|XLOOKUP|INDEX|MATCH|COUNTIFS?|SUMIFS?)\s*\(/ig;
function imFormulaFns_(formulas) {
  var found = {};
  formulas.forEach(function (row) { row.forEach(function (f) { if (f) { var m; IM_LOOKUP_FN.lastIndex = 0; while ((m = IM_LOOKUP_FN.exec(f))) found[m[1].toUpperCase()] = 1; } }); });
  return Object.keys(found);
}
function imSourceSheets_(req) {
  auth_(req, { admin: true });
  var ss = imOpen_(req.url);
  return { id: ss.getId(), title: ss.getName(), sheets: ss.getSheets().map(function (sh) {
    var rows = sh.getLastRow(), cols = sh.getLastColumn(), fns = [];
    if (rows && cols) fns = imFormulaFns_(sh.getRange(1, 1, Math.min(rows, 5), Math.min(cols, 60)).getFormulas());
    return { name: sh.getName(), rows: rows, cols: cols, hidden: sh.isSheetHidden(), formulaFns: fns,
             lookup: fns.some(function (f) { return /IMPORTRANGE|FILTER|QUERY|SORT|UNIQUE|ARRAYFORMULA/.test(f); }) };
  }) };
}
function imSourceRead_(req) {
  auth_(req, { admin: true });
  var ss = imOpen_(req.url), sh = ss.getSheetByName(String(req.sheet || ''));
  if (!sh) throw appError_('그 이름의 시트(탭)가 없어요.');
  return imReadSheet_(sh, ss, req.colors === true);
}
function imReadSheet_(sh, ss, colors) {
  var rows = Math.min(sh.getLastRow(), IM_MAX_ROWS + 30), cols = Math.min(sh.getLastColumn(), 80);
  if (!rows || !cols) return { title: ss.getName(), sheet: sh.getName(), values: [], formulaCols: [] };
  var range = sh.getRange(1, 1, rows, cols), values = range.getDisplayValues(), formulas = range.getFormulas();
  var fcols = [];
  for (var c = 0; c < cols; c++) {
    var n = 0, fns = {};
    for (var r = 0; r < rows; r++) if (formulas[r][c]) { n++; var m; IM_LOOKUP_FN.lastIndex = 0; while ((m = IM_LOOKUP_FN.exec(formulas[r][c]))) fns[m[1].toUpperCase()] = 1; }
    if (n) fcols.push({ col: c, count: n, fns: Object.keys(fns) });
  }
  var out = { id: ss.getId(), title: ss.getName(), sheet: sh.getName(), values: values, formulaCols: fcols, truncated: sh.getLastRow() > rows || sh.getLastColumn() > cols };
  if (colors && rows * cols <= 60000) out.colors = range.getBackgrounds();   // 칸 색(영업 보고의 활동 유형 = 색)
  return out;
}
function imFolderId_(v) {
  v = String(v || '').trim();
  var m = v.match(/\/folders\/([A-Za-z0-9_-]{15,})/) || v.match(/^([A-Za-z0-9_-]{20,})$/);
  if (!m) throw appError_('구글 드라이브 폴더 주소를 확인해 주세요. (https://drive.google.com/drive/folders/… 형식)');
  return m[1];
}
function imDriveList_(req) {
  auth_(req, { admin: true });
  var root;
  try { root = DriveApp.getFolderById(imFolderId_(req.url)); }
  catch (e) { if (e && e.code) throw e; throw appError_('드라이브 폴더를 열 수 없어요. 서버를 배포한 구글 계정에 그 폴더의 보기 권한이 있는지 확인해 주세요.'); }
  var out = [], stack = [{ f: root, path: '' }], guard = 0;
  while (stack.length && out.length < 2000 && guard++ < 300) {
    var cur = stack.shift(), it = cur.f.getFiles();
    while (it.hasNext() && out.length < 2000) {
      var f = it.next();
      out.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), updated: toIso_(f.getLastUpdated()), path: cur.path });
    }
    var sub = cur.f.getFolders();
    while (sub.hasNext()) { var d = sub.next(); stack.push({ f: d, path: (cur.path ? cur.path + '/' : '') + d.getName() }); }
  }
  return { folder: root.getName(), files: out };
}
function imDriveRead_(req) {
  auth_(req, { admin: true });
  var f;
  try { f = DriveApp.getFileById(String(req.id || '')); } catch (e) { throw appError_('드라이브 파일을 열 수 없어요.'); }
  var mime = f.getMimeType();
  if (mime === MimeType.GOOGLE_SHEETS) {
    var ss = SpreadsheetApp.openById(f.getId());
    return { kind: 'gsheet', name: f.getName(), sheets: ss.getSheets().map(function (sh) { var r = imReadSheet_(sh, ss); return { name: r.sheet, values: r.values }; }) };
  }
  if (f.getSize() > 15 * 1024 * 1024) throw appError_('파일이 너무 커요(15MB 넘음).');
  if (!/spreadsheetml|ms-excel|csv|text\/plain/.test(mime) && !/\.(xlsx|csv)$/i.test(f.getName())) throw appError_('엑셀(xlsx)·CSV·구글 시트 파일만 읽을 수 있어요. 영수증(사진·PDF)은 증빙으로 연결만 해요.');
  return { kind: 'file', name: f.getName(), mime: mime, base64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

// ----- 값 정리 -----
function imDate_(v) {
  v = String(v || '').trim();
  if (!v) return { v: '' };
  var m = v.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[.일]?\s*(\([^)]*\))?$/) || v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) { var y2 = v.match(/^(\d{2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/); if (y2) m = [0, (Number(y2[1]) > 50 ? '19' : '20') + y2[1], y2[2], y2[3]]; }
  if (!m) return { v: v, bad: true };
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return { v: v, bad: true };
  return { v: y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2) };
}
function imMonth_(v) {
  v = String(v || '').trim(); if (!v) return { v: '' };
  var m = v.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*월?$/) || v.match(/^(\d{4})(\d{2})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { v: m[1] + '-' + ('0' + Number(m[2])).slice(-2) };
  var d = imDate_(v); if (!d.bad && d.v) return { v: d.v.slice(0, 7) };
  return { v: v, bad: true };
}
function imAmount_(v) {
  v = String(v || '').trim(); if (!v) return { v: '' };
  var d = v.replace(/[,\s원₩]/g, '');
  if (/^\(\d+\)$/.test(d)) d = '-' + d.slice(1, -1);
  if (!/^-?\d{1,13}(\.\d+)?$/.test(d)) return { v: v, bad: true };
  return { v: String(Number(d)) };
}
function imText_(v, max) { return String(v === null || v === undefined ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max || 2000); }
function imNorm_(v) { return String(v || '').replace(/\s+/g, '').replace(/\(주\)|㈜|주식회사/g, '').toLowerCase(); }
function imDigits_(v) { return String(v || '').replace(/\D/g, ''); }
function imFp_(obj, keys) {
  var s = keys.map(function (k) { return imText_(obj[k]).replace(/\s+/g, ' '); }).join('\u241f');
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)).slice(0, 22);
}
function imStaffMap_(extra) {
  var byName = {}, byCode = {};
  readStaff_(true).forEach(function (s) { byCode[s.code] = s; (byName[s.name] = byName[s.name] || []).push(s); });
  // 전체 검사: 같은 차례에 등록할 직원도 아는 직원으로 봄(검사만, 등록할 때는 직원을 먼저 등록함)
  (Array.isArray(extra) ? extra : []).slice(0, 500).forEach(function (x) {
    var code = imText_(x && x.code, 12).toUpperCase(), name = imText_(x && x.name, 30);
    if (/^[A-Z]{2,6}\d{2,5}$/.test(code) && name && !byCode[code]) { var o = { code: code, name: name }; byCode[code] = o; (byName[name] = byName[name] || []).push(o); }
  });
  return { byName: byName, byCode: byCode };
}
/** 이름·코드 → 직원. 못 찾으면 이름만 남기고 경고 */
function imStaff_(sm, name, code, warn, label) {
  name = imText_(name, 40); code = imText_(code, 12).toUpperCase();
  var nc = name.match(/^(.+?)\s*\(\s*([A-Za-z]{2,6}\d{2,5})\s*\)$/);   // 탭 이름 「김예시(TAE002)」
  if (nc) { name = nc[1].trim(); if (!code) code = nc[2].toUpperCase(); }
  name = name.slice(0, 30);
  if (code) {
    if (sm.byCode[code]) return { name: name || sm.byCode[code].name, code: code };
    warn.push(label + ' 직원 고유번호(' + code + ')가 직원 목록에 없음');
    return { name: name, code: '' };
  }
  if (!name) return { name: '', code: '' };
  var hit = sm.byName[name.replace(/\s+/g, '')] || sm.byName[name];
  if (hit && hit.length === 1) return { name: name, code: hit[0].code };
  warn.push(hit ? label + ' 같은 이름 직원이 여러 명(' + name + ') — 코드로 지정 필요' : label + ' 직원 목록에 없는 이름(' + name + ')');
  return { name: name, code: '' };
}
function imNextId_(prefix, rows, n) {
  var max = 0; rows.forEach(function (r) { var m = String(r.id || '').match(/^[A-Z](\d+)$/); if (m && Number(m[1]) > max) max = Number(m[1]); });
  var out = []; for (var i = 1; i <= n; i++) { var s = String(max + i); while (s.length < 5) s = '0' + s; out.push(prefix + s); }
  return out;
}

// ----- 검사(쓰지 않음) -----
/**
 * req.target, req.rows(관리자가 칸을 맞춘 원본 줄: {_src: 원본 행번호, 필드: 값}) →
 *  rows[i] = { st: new|same|conflict|error, errs, warns, diff(칸 이름만), dupOf, fix(정리된 값 중 원본과 다른 것) }
 *  summary = 검증 보고서 숫자
 */
function imCheck_(req) {
  auth_(req, { admin: true });
  return imEvaluate_(req).report;
}
function imEvaluate_(req) {
  var target = String(req.target || '');
  if (IM_TARGETS.indexOf(target) < 0) throw appError_('가져올 대상을 골라 주세요.');
  var rows = Array.isArray(req.rows) ? req.rows : [];
  if (!rows.length) throw appError_('가져올 자료가 없어요.');
  if (rows.length > IM_MAX_ROWS) throw appError_('한 번에 ' + IM_MAX_ROWS + '줄까지 가져올 수 있어요. 나눠서 가져와 주세요.');
  var sm = imStaffMap_(req.applying ? null : req.extraStaff);
  var fn = { cases: imEvalCases_, staff: imEvalStaff_, clients: imEvalClients_, acts: imEvalActs_, mvp: imEvalMvp_, expenses: imEvalExpenses_ }[target];
  var ev = fn(rows, sm, req);
  var counts = { total: rows.length, new: 0, same: 0, conflict: 0, error: 0, warn: 0 };
  ev.results.forEach(function (r) { counts[r.st]++; if (r.warns.length) counts.warn++; });
  ev.summary.counts = counts;
  return { report: { target: target, rows: ev.results, summary: ev.summary }, plan: ev.plan };
}
function imRes_() { return { st: 'new', errs: [], warns: [], diff: [], fix: {} }; }
function imFix_(res, field, orig, out, key) { if (String(orig || '').trim() !== out.v && !out.bad) res.fix[key || field] = out.v; if (out.bad) res.warns.push(field + ' 형식을 알 수 없어 원본 그대로 둠'); return out.v; }

function imEvalCases_(rows, sm) {
  var existing = {}; readCases_(true).forEach(function (c) { existing[c.no] = c; });
  var seen = {}, results = [], plan = [], byStaff = {}, feeSum = 0, feeBad = 0, months = {}, statusOdd = {}, unknownStaff = {};
  var cmp = CASE_FIELDS.slice(0, 19).map(function (f) { return f[0]; });
  rows.forEach(function (src, i) {
    var res = imRes_(), o = {};
    o.no = imText_(src.no, 40);
    if (!o.no) { res.st = 'error'; res.errs.push('연번(사건 고유번호)이 비어 있음'); results.push(res); return; }
    if (seen[o.no] !== undefined) { res.st = 'error'; res.errs.push('원본 안에서 연번이 중복(' + (seen[o.no] + 1) + '번째 줄과 같음)'); results.push(res); return; }
    seen[o.no] = i;
    ['worker', 'route', 'terms', 'kind', 'diagnosis', 'office', 'officeContact', 'status', 'note'].forEach(function (k) { o[k] = imText_(src[k], k === 'note' ? 2000 : 300); });
    CASE_DATE_FIELDS.forEach(function (k) { o[k] = imFix_(res, CASE_LABEL[k], src[k], imDate_(src[k]), k); });
    o.fee = imFix_(res, '성공보수', src.fee, imAmount_(src.fee), 'fee');
    var ow = imStaff_(sm, src.owner, src.ownerCode, res.warns, '수임자'), pf = imStaff_(sm, src.performer, src.performerCode, res.warns, '수행자');
    o.owner = ow.name; o.ownerCode = ow.code; o.performer = pf.name; o.performerCode = pf.code;
    if (!o.worker) res.warns.push('근로자 성명이 비어 있음');
    if (o.status && CASE_STATUS.indexOf(o.status) < 0) { res.warns.push('진행상황 값(' + o.status + ')이 시스템 목록에 없음 — 원본 그대로 저장'); statusOdd[o.status] = (statusOdd[o.status] || 0) + 1; }
    if (ow.name && !ow.code) unknownStaff[ow.name] = (unknownStaff[ow.name] || 0) + 1;
    if (pf.name && !pf.code) unknownStaff[pf.name] = (unknownStaff[pf.name] || 0) + 1;
    var ex = existing[o.no];
    if (ex) {
      res.diff = cmp.filter(function (k) { return k !== 'no' && String(ex[k] || '') !== String(o[k] || ''); }).map(function (k) { return CASE_LABEL[k]; });
      res.st = res.diff.length ? 'conflict' : 'same';
    } else plan.push(o);
    // 보고서 숫자(원본 전체 기준 — 건너뛰는 줄 포함)
    [['owner', ow], ['performer', pf]].forEach(function (p) {
      if (!p[1].name) return; var k = p[1].name; byStaff[k] = byStaff[k] || { name: k, code: p[1].code, owner: 0, performer: 0 }; byStaff[k][p[0]]++;
    });
    if (o.fee && /^-?\d+(\.\d+)?$/.test(o.fee)) feeSum += Number(o.fee); else if (o.fee) feeBad++;
    if (o.contractDate && /^\d{4}-\d{2}/.test(o.contractDate)) { var mk = o.contractDate.slice(0, 7); months[mk] = (months[mk] || 0) + 1; }
    results.push(res);
  });
  return { results: results, plan: plan, summary: {
    byStaff: Object.keys(byStaff).sort().map(function (k) { return byStaff[k]; }), feeSum: feeSum, feeBad: feeBad,
    contractByMonth: Object.keys(months).sort().map(function (k) { return [k, months[k]]; }), statusOdd: statusOdd, unknownStaff: unknownStaff,
    existingTotal: Object.keys(existing).length } };
}
function imEvalStaff_(rows, sm) {
  var seen = {}, results = [], plan = [];
  rows.forEach(function (src, i) {
    var res = imRes_(), code = imText_(src.code, 12).toUpperCase().replace(/\s+/g, ''), name = imText_(src.name, 30);
    if (!/^[A-Z]{2,6}\d{2,5}$/.test(code)) { res.st = 'error'; res.errs.push('직원 고유번호 형식이 아님(예: TAE001)'); results.push(res); return; }
    if (!name) { res.st = 'error'; res.errs.push('성명이 비어 있음'); results.push(res); return; }
    if (seen[code] !== undefined) { res.st = 'error'; res.errs.push('원본 안에서 직원 고유번호가 중복'); results.push(res); return; }
    seen[code] = i;
    var position = imText_(src.position, 10); if (position && STAFF_POSITIONS.indexOf(position) < 0) { res.warns.push('직급(' + position + ')이 목록에 없어 「직원」으로 저장'); position = '직원'; }
    if (!position) res.warns.push('직급이 없어 「직원」으로 저장 — 업무 설정에서 직급(권한 기준)을 지정해 주세요');
    var o = { code: code, name: name, position: position || '직원', team: imText_(src.team, 30), active: /퇴사/.test(src.active || '') ? '퇴사' : '재직' };
    var ex = sm.byCode[code];
    if (ex) { res.diff = [['name', '성명'], ['position', '직급'], ['team', '팀']].filter(function (f) { return String(ex[f[0]] || '') !== String(o[f[0]] || ''); }).map(function (f) { return f[1]; }); res.st = res.diff.length ? 'conflict' : 'same'; }
    else plan.push(o);
    results.push(res);
  });
  return { results: results, plan: plan, summary: { existingTotal: Object.keys(sm.byCode).length } };
}
/** 영업처: 다시 가져와도 중복 안 됨(원본 지문) + 다른 직원 명단과 겹치는 업체는 지우지 않고 '중복후보'로 표시 */
function imEvalClients_(rows, sm) {
  var keys = ['staff', 'staffCode', 'company', 'branch', 'region', 'ctype', 'address', 'contact', 'contactTitle', 'phone', 'terms', 'coop', 'visitDate', 'lastContact', 'contactLog', 'referrals', 'note', 'contact1', 'contact2', 'contact3'];
  var old = imRows_('clients').filter(function (c) { return c.deleted !== 'Y'; }), fps = {}, byName = {}, byPhone = {};
  old.forEach(function (c) { if (c.fp) fps[c.fp] = c; imIndexClient_(byName, byPhone, c, c.id); });
  var results = [], plan = [], seenFp = {}, perStaff = {}, dupCount = 0;
  rows.forEach(function (src, i) {
    var res = imRes_(), o = {};
    keys.forEach(function (k) { o[k] = imText_(src[k], k === 'contactLog' || k === 'note' ? 3000 : 300); });
    o.fp = imFp_(o, keys);
    if (!o.company) { res.st = 'error'; res.errs.push('업체명이 비어 있음'); results.push(res); return; }
    o.visitDate = imFix_(res, '방문일', src.visitDate, imDate_(src.visitDate), 'visitDate');
    o.lastContact = imFix_(res, '최근연락일', src.lastContact, imDate_(src.lastContact), 'lastContact');
    // 1st·2nd·3rd 연락일 → 연락기록(원본 글 그대로) + 최근연락일(가장 늦은 날짜)
    var log = [], late = o.lastContact;
    ['contact1', 'contact2', 'contact3'].forEach(function (k, n) {
      if (!o[k]) return; log.push((n + 1) + '차 ' + o[k]);
      var d = imDate_(o[k]); if (!d.bad && d.v && (!/^\d{4}-/.test(late) || d.v > late)) late = d.v;
    });
    if (log.length) { o.contactLog = log.join(' / ') + (o.contactLog ? ' / ' + o.contactLog : ''); o.lastContact = late; }
    delete o.contact1; delete o.contact2; delete o.contact3;
    if (o.referrals) { var n = imAmount_(o.referrals); o.referrals = imFix_(res, '소개횟수', src.referrals, n, 'referrals'); }
    var st = imStaff_(sm, src.staff, src.staffCode, res.warns, '영업담당자'); o.staff = st.name; o.staffCode = st.code;
    if (!o.staff) res.warns.push('영업담당자가 비어 있음');
    if (fps[o.fp]) { res.st = 'same'; results.push(res); return; }
    if (seenFp[o.fp] !== undefined) { res.st = 'same'; res.warns.push('원본 안에서 완전히 같은 줄(' + (seenFp[o.fp] + 1) + '번째 줄)'); results.push(res); return; }
    seenFp[o.fp] = i;
    var cands = imClientDup_(byName, byPhone, o);
    if (cands.length) { res.dupOf = cands; res.warns.push('업체명 또는 전화번호가 같은 영업처가 있음 — 중복 검토 대상으로 표시(삭제하지 않음)'); dupCount++; }
    o._i = i; o.dupOf = cands.join(','); plan.push(o);
    imIndexClient_(byName, byPhone, o, '#' + (i + 1));
    var sk = o.staff || '(담당자 없음)'; perStaff[sk] = (perStaff[sk] || 0) + 1;
    results.push(res);
  });
  return { results: results, plan: plan, summary: { perStaff: Object.keys(perStaff).sort().map(function (k) { return [k, perStaff[k]]; }), dupCount: dupCount, existingTotal: old.length } };
}
function imIndexClient_(byName, byPhone, c, ref) {
  var n = imNorm_(c.company) + '|' + imNorm_(c.branch), p = imDigits_(c.phone);
  (byName[n] = byName[n] || []).push(ref);
  if (p.length >= 8) (byPhone[p] = byPhone[p] || []).push(ref);
}
function imClientDup_(byName, byPhone, o) {
  var out = {}, n = imNorm_(o.company) + '|' + imNorm_(o.branch), p = imDigits_(o.phone);
  (byName[n] || []).forEach(function (r) { out[r] = 1; });
  if (p.length >= 8) (byPhone[p] || []).forEach(function (r) { out[r] = 1; });
  return Object.keys(out);
}
function imEvalActs_(rows, sm) {
  var keys = ['date', 'month', 'staff', 'staffCode', 'team', 'type', 'company', 'content', 'companion', 'result', 'plan', 'note'];
  var fps = {}; imRows_('acts').forEach(function (a) { if (a.fp) fps[a.fp] = 1; });
  var results = [], plan = [], seen = {}, byMonthStaff = {}, byType = {};
  rows.forEach(function (src, i) {
    var res = imRes_(), o = {};
    keys.forEach(function (k) { o[k] = imText_(src[k], k === 'content' || k === 'note' || k === 'plan' || k === 'result' ? 3000 : 300); });
    o.fp = imFp_(o, keys);
    o.date = imFix_(res, '활동일자', src.date, imDate_(src.date), 'date');
    o.month = o.month ? imFix_(res, '보고월', src.month, imMonth_(src.month), 'month') : (/^\d{4}-\d{2}/.test(o.date) ? o.date.slice(0, 7) : '');
    if (!o.date && !o.month) res.warns.push('활동일자·보고월이 모두 비어 있음');
    if (!o.content && !o.type && !o.company) { res.st = 'error'; res.errs.push('활동 내용·유형·방문업체가 모두 비어 있음'); results.push(res); return; }
    var st = imStaff_(sm, src.staff, src.staffCode, res.warns, '직원'); o.staff = st.name; o.staffCode = st.code;
    if (fps[o.fp]) { res.st = 'same'; results.push(res); return; }
    if (seen[o.fp] !== undefined) { res.st = 'same'; res.warns.push('원본 안에서 완전히 같은 줄'); results.push(res); return; }
    seen[o.fp] = i; plan.push(o);
    var k = (o.month || '?') + '|' + (o.staff || '?'); byMonthStaff[k] = (byMonthStaff[k] || 0) + 1;
    byType[o.type || '(없음)'] = (byType[o.type || '(없음)'] || 0) + 1;
    results.push(res);
  });
  return { results: results, plan: plan, summary: { byMonthStaff: Object.keys(byMonthStaff).sort().map(function (k) { var p = k.split('|'); return [p[0], p[1], byMonthStaff[k]]; }), byType: byType } };
}
function imEvalMvp_(rows, sm) {
  var keys = ['month', 'team', 'staff', 'staffCode', 'title', 'content', 'note'];
  var fps = {}; imRows_('mvp').forEach(function (a) { if (a.fp) fps[a.fp] = 1; });
  var results = [], plan = [], seen = {};
  rows.forEach(function (src, i) {
    var res = imRes_(), o = {};
    keys.forEach(function (k) { o[k] = imText_(src[k], 2000); });
    o.fp = imFp_(o, keys);
    o.month = imFix_(res, '월', src.month, imMonth_(src.month), 'month');
    if (!o.content && !o.title) { res.st = 'error'; res.errs.push('MVP 내용이 비어 있음'); results.push(res); return; }
    var st = imStaff_(sm, src.staff, src.staffCode, res.warns, '직원'); o.staff = st.name; o.staffCode = st.code;
    if (fps[o.fp] || seen[o.fp] !== undefined) { res.st = 'same'; results.push(res); return; }
    seen[o.fp] = i; plan.push(o); results.push(res);
  });
  return { results: results, plan: plan, summary: {} };
}
/**
 * 지출결의서: 원본 한 줄 = 지출 한 건. 같은 원본키(파일·시트)를 가진 줄을 결의서 1장으로 묶음.
 * 결재 상태는 원본에 명확한 값(승인·반려·정산완료 등)이 있을 때만 그대로, 아니면 '결재확인필요'.
 * req.evidence = [{srcKey, fileId, fileName, mime}] 영수증(드라이브 파일) — 같은 원본키의 결의서에 연결
 */
function imEvalExpenses_(rows, sm, req) {
  var old = {}; imRows_('expenses').forEach(function (e) { if (e.srcKey) old[e.srcKey] = e; });
  var oldItems = {}; imRows_('expItems').forEach(function (d) { (oldItems[d.expId] = oldItems[d.expId] || []).push(d); });
  var groups = {}, order = [], results = [];
  rows.forEach(function (src, i) {
    var res = imRes_(), o = {};
    o.srcKey = imText_(src.srcKey, 300) || 'upload';
    o.srcName = imText_(src.srcName, 300); o.srcFileId = imText_(src.srcFileId, 100);
    o.date = imFix_(res, '사용일자', src.date, imDate_(src.date), 'date');
    o.month = src.month ? imFix_(res, '월', src.month, imMonth_(src.month), 'month') : (/^\d{4}-\d{2}/.test(o.date) ? o.date.slice(0, 7) : '');
    o.account = imText_(src.account, 100); o.detail = imText_(src.detail, 1000); o.method = imText_(src.method, 50);
    o.note = imText_(src.note, 1000); o.caseNo = imText_(src.caseNo, 40);
    o.amount = imFix_(res, '금액', src.amount, imAmount_(src.amount), 'amount');
    o.corp = /법인/.test(o.method) ? 'Y' : (o.method ? 'N' : '');   // 법인카드 = 법인 부담(반환 대상 아님)
    o.team = imText_(src.team, 30); o.position = imText_(src.position, 10); o.approval = imText_(src.approval, 300); o.statusRaw = imText_(src.status, 30);
    var st = imStaff_(sm, src.staff, src.staffCode, res.warns, '작성자'); o.staff = st.name; o.staffCode = st.code;
    if (!o.amount) { res.st = 'error'; res.errs.push('금액이 비어 있음'); results.push(res); return; }
    if (!/^-?\d+(\.\d+)?$/.test(o.amount)) { res.st = 'error'; res.errs.push('금액이 숫자가 아님'); results.push(res); return; }
    if (!o.date) res.warns.push('사용일자가 비어 있음');
    if (!o.staff) res.warns.push('작성자가 비어 있음');
    if (!o.month) res.warns.push('월을 알 수 없음');
    if (!groups[o.srcKey]) { groups[o.srcKey] = { key: o.srcKey, items: [], resIdx: [] }; order.push(o.srcKey); }
    o._i = i; groups[o.srcKey].items.push(o); groups[o.srcKey].resIdx.push(results.length);
    results.push(res);
  });
  var plan = [], byMonth = {}, byStaff = {}, byMethod = {}, evidence = Array.isArray(req.evidence) ? req.evidence : [], evLinked = 0, evUnlinked = 0;
  order.forEach(function (k) {
    var g = groups[k], first = g.items[0], total = 0;
    g.items.forEach(function (it) { total += Number(it.amount); });
    var heads = {}; g.items.forEach(function (it) { ['staff', 'staffCode', 'month', 'team', 'position', 'approval', 'statusRaw'].forEach(function (f) { if (!heads[f] && it[f]) heads[f] = it[f]; }); });
    var status = EXP_STATUS.indexOf(heads.statusRaw) >= 0 && heads.statusRaw !== '결재확인필요' ? heads.statusRaw : '결재확인필요';
    if (status === '결재확인필요') g.resIdx.forEach(function (ri) { if (results[ri].warns.indexOf('결재 상태 확인 안 됨 → 결재확인필요') < 0) results[ri].warns.push('결재 상태 확인 안 됨 → 결재확인필요'); });
    var ex = old[k];
    if (ex) {
      var exTotal = (oldItems[ex.id] || []).reduce(function (a, d) { return a + Number(d.amount || 0); }, 0);
      var same = (oldItems[ex.id] || []).length === g.items.length && Math.abs(exTotal - total) < 0.5;
      g.resIdx.forEach(function (ri) { if (results[ri].st === 'new') { results[ri].st = same ? 'same' : 'conflict'; if (!same) results[ri].diff = ['같은 원본 결의서가 이미 있지만 건수·합계가 다름']; } });
    } else {
      var head = { srcKey: k, srcName: first.srcName, srcFileId: first.srcFileId, staff: heads.staff || '', staffCode: heads.staffCode || '', month: heads.month || '',
                   team: heads.team || '', position: heads.position || '', approval: heads.approval || '', status: status, total: String(total) };
      var ev = evidence.filter(function (e) { return e && e.srcKey === k && e.fileId; });
      plan.push({ head: head, items: g.items, evidence: ev });
    }
    var mk = heads.month || '(월 모름)', sk = heads.staff || '(작성자 모름)';
    byMonth[mk] = (byMonth[mk] || 0) + total; byStaff[sk] = (byStaff[sk] || 0) + total;
    g.items.forEach(function (it) { var m = it.method || '(없음)'; byMethod[m] = (byMethod[m] || 0) + Number(it.amount); });
  });
  evidence.forEach(function (e) { if (e && groups[e.srcKey]) evLinked++; else evUnlinked++; });
  return { results: results, plan: plan, summary: {
    sheets: order.length, byMonth: Object.keys(byMonth).sort().map(function (k) { return [k, byMonth[k]]; }),
    byStaff: Object.keys(byStaff).sort().map(function (k) { return [k, byStaff[k]]; }), byMethod: byMethod,
    evidenceLinked: evLinked, evidenceUnlinked: evUnlinked,
    noEvidence: order.filter(function (k) { return !evidence.some(function (e) { return e && e.srcKey === k; }); }).length } };
}

// ----- 실행 -----
function imApply_(req) {
  var me = auth_(req, { admin: true });
  var out;
  withLock_(function () {
    MEMO.cases = null;
    req.applying = true;
    var ev = imEvaluate_(req), rep = ev.report, c = rep.summary.counts;
    if (req.expect && (req.expect.new !== c.new)) throw appError_('검사한 뒤 자료가 바뀌었어요(새로 등록할 건수가 달라짐). 다시 검사해 주세요.');
    var batch = 'IMP-' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd-HHmmss') + '-' + Math.floor(Math.random() * 900 + 100);
    var now = stamp_(), added = imWrite_(rep.target, ev.plan, batch, now, me);
    var src = req.source || {};
    imSheet_(SHEET_IMPORT_LOG).appendRow([batch, kstNow_(), me.id, rep.target, safe_(src.kind, 20), safe_(src.name, 200), safe_(src.where, 300),
      c.total, added, c.same, c.conflict, c.error, '완료', '', '', '', '', safe_(req.memo, 300)].map(imCellOut_));
    out = { batch: batch, added: added, counts: c };
  });
  return out;
}
function imWrite_(target, plan, batch, now, me) {
  if (!plan.length) return 0;
  var by = 'import:' + me.id;
  if (target === 'cases') {
    var rows = plan.map(function (o) {
      var r = CASE_HEADERS.map(function () { return ''; });
      Object.keys(o).forEach(function (k) { if (CI[k] !== undefined) r[CI[k]] = o[k]; });
      r[CI.createdBy] = by; r[CI.createdAt] = now; r[CI.updatedBy] = by; r[CI.updatedAt] = now; r[CI.statusAt] = now; r[CI.importId] = batch;
      return r;
    });
    imAppend_(SHEET_CASES, CASE_HEADERS.length, rows); MEMO.cases = null;
    return rows.length;
  }
  if (target === 'staff') {
    var t0 = kstNow_(), srows = plan.map(function (o) { return [o.code, o.name, o.position, o.team, '', o.active, t0, t0, 'import:' + batch]; });   // 수정자 칸에 가져오기ID(되돌리기용)
    imAppend_(SHEET_STAFF, STAFF_HEADERS.length, srows); cacheDrop_('staff');
    return srows.length;
  }
  if (target === 'expenses') {
    var heads = [], items = [], evs = [];
    var hid = imNextId_('E', imRows_('expenses'), plan.length), did = imNextId_('D', imRows_('expItems'), plan.reduce(function (a, g) { return a + g.items.length; }, 0));
    var vid = imNextId_('V', imRows_('evidence'), plan.reduce(function (a, g) { return a + g.evidence.length; }, 0)), di = 0, vi = 0;
    plan.forEach(function (g, gi) {
      var h = g.head; h.id = hid[gi]; h.createdBy = by; h.createdAt = now; h.updatedBy = by; h.updatedAt = now; h.importId = batch;
      heads.push(h);
      g.items.forEach(function (it, k) { items.push({ id: did[di++], expId: h.id, line: String(k + 1), date: it.date, account: it.account, detail: it.detail, method: it.method,
        amount: it.amount, corp: it.corp, note: it.note, caseNo: it.caseNo, createdAt: now, importId: batch }); });
      g.evidence.forEach(function (e) { evs.push({ id: vid[vi++], expId: h.id, itemId: '', fileId: imText_(e.fileId, 100), fileName: imText_(e.fileName, 300), mime: imText_(e.mime, 100), createdBy: by, createdAt: now, importId: batch }); });
    });
    imAppendObjs_('expenses', heads); imAppendObjs_('expItems', items); imAppendObjs_('evidence', evs);
    return items.length;
  }
  var t = IM_TABLES[target], ids = imNextId_(t.idPrefix, imRows_(target), plan.length);
  var idOf = {}; plan.forEach(function (o, k) { o.id = ids[k]; if (o._i !== undefined) idOf['#' + (o._i + 1)] = o.id; });
  plan.forEach(function (o) {
    if (o.dupOf) o.dupOf = o.dupOf.split(',').map(function (r) { return idOf[r] || r; }).filter(function (r) { return r !== o.id; }).join(',');
    o.createdBy = by; o.createdAt = now; o.updatedBy = by; o.updatedAt = now; o.importId = batch;
  });
  imAppendObjs_(target, plan);
  return plan.length;
}
function imAppendObjs_(key, objs) {
  var t = IM_TABLES[key];
  imAppend_(t.sheet, t.fields.length, objs.map(function (o) { return t.fields.map(function (f) { return o[f[0]] === undefined ? '' : o[f[0]]; }); }));
}

// ----- 기록 · 되돌리기 -----
function imBatches_(req) {
  auth_(req, { admin: true });
  var sh = imSheet_(SHEET_IMPORT_LOG), n = sh.getLastRow() - 1;
  if (n < 1) return { batches: [] };
  var rows = sh.getRange(2, 1, n, IMPORT_LOG_HEADERS.length).getValues().map(function (r) { return r.map(function (v) { return plain_(cell_(v)); }); });
  return { batches: rows.reverse().slice(0, 200).map(function (r) {
    return { id: r[0], at: r[1], by: r[2], target: r[3], kind: r[4], name: r[5], total: r[7], added: r[8], same: r[9], conflict: r[10], error: r[11],
             status: r[12], rolledAt: r[13], rolledBy: r[14], removed: r[15], kept: r[16], memo: r[17] };
  }) };
}
function imRollback_(req) {
  var me = auth_(req, { admin: true });
  var id = String(req.id || ''), out;
  if (!/^IMP-\d{8}-\d{6}-\d{3}$/.test(id)) throw appError_('가져오기 기록을 다시 골라 주세요.');
  withLock_(function () {
    var log = imSheet_(SHEET_IMPORT_LOG), n = log.getLastRow() - 1, at = -1, target = '';
    if (n > 0) log.getRange(2, 1, n, 13).getValues().forEach(function (r, i) { if (plain_(cell_(r[0])) === id) { at = i + 2; target = cell_(r[3]); if (cell_(r[12]) === '되돌림') at = -2; } });
    if (at === -2) throw appError_('이미 되돌린 작업이에요.');
    if (at < 0) throw appError_('그 가져오기 기록이 없어요.');
    var removed = 0, kept = 0;
    var del = function (sheet, rows, edited) {
      var drop = rows.filter(function (r) { if (edited(r)) { kept++; return false; } return true; }).map(function (r) { return r.row; }).sort(function (a, b) { return b - a; });
      imDeleteRows_(sheet, drop); removed += drop.length;
    };
    if (target === 'cases') {
      del(wmSheet_(SHEET_CASES), readCases_(true).filter(function (c) { return c.importId === id; }), function (c) { return c.updatedAt !== c.createdAt || c.deleted === 'Y'; });
      MEMO.cases = null;
    } else if (target === 'staff') {
      // 관리자가 가져온 뒤 고치면 수정자가 바뀜 → 그 줄은 남김. 사건이 연결된 직원도 남김
      var used = {}; readCases_(true).forEach(function (c) { used[c.ownerCode] = 1; used[c.performerCode] = 1; });
      var sr = wmRows_(SHEET_STAFF, STAFF_HEADERS.length).map(function (r, i) { return { row: i + 2, by: cell_(r[8]), code: plain_(cell_(r[0])).toUpperCase(), account: cell_(r[4]) }; });
      del(wmSheet_(SHEET_STAFF), sr.filter(function (r) { return r.by === 'import:' + id; }), function (r) { return r.account || used[r.code]; });
      cacheDrop_('staff');
    } else if (target === 'expenses') {
      var heads = imRows_('expenses').filter(function (e) { return e.importId === id; });
      var editedIds = {}; heads.forEach(function (e) { if (e.updatedAt !== e.createdAt) editedIds[e.id] = 1; });
      del(imSheet_(IM_TABLES.evidence.sheet), imRows_('evidence').filter(function (v) { return v.importId === id; }), function (v) { return editedIds[v.expId]; });
      del(imSheet_(IM_TABLES.expItems.sheet), imRows_('expItems').filter(function (d) { return d.importId === id; }), function (d) { return editedIds[d.expId]; });
      del(imSheet_(IM_TABLES.expenses.sheet), heads, function (e) { return editedIds[e.id]; });
    } else if (IM_TABLES[target]) {
      del(imSheet_(IM_TABLES[target].sheet), imRows_(target).filter(function (o) { return o.importId === id; }), function (o) { return o.updatedAt && o.updatedAt !== o.createdAt; });
    }
    log.getRange(at, 13, 1, 5).setValues([['되돌림', kstNow_(), me.id, String(removed), String(kept)]]);
    out = { removed: removed, kept: kept };
  });
  return out;
}
function imDeleteRows_(sh, rowsDesc) {
  // 붙어 있는 줄은 한 번에 지움(아래쪽부터)
  var i = 0;
  while (i < rowsDesc.length) {
    var end = rowsDesc[i], start = end; i++;
    while (i < rowsDesc.length && rowsDesc[i] === start - 1) { start = rowsDesc[i]; i++; }
    sh.deleteRows(start, end - start + 1);
  }
}

// ----- 비교 검증: 개별사건 진행현황(직원별 탭) ↔ 시스템 사건 -----
/** req.tabs = [{name: 탭이름(직원 이름), nos: [그 탭의 연번들]}] → 직원별로 시스템의 수임·수행 사건과 비교(개인정보 없이 연번만) */
function imCompare_(req) {
  auth_(req, { admin: true });
  var cases = readCases_(), tabs = Array.isArray(req.tabs) ? req.tabs.slice(0, 100) : [];
  return { tabs: tabs.map(function (t) {
    var name = imText_(t.name, 30).replace(/\s+/g, ''), want = {};
    (t.nos || []).forEach(function (n) { n = imText_(n, 40); if (n) want[n] = 1; });
    var mine = {}; cases.forEach(function (c) { if (c.owner.replace(/\s+/g, '') === name || c.performer.replace(/\s+/g, '') === name) mine[c.no] = 1; });
    var onlySheet = Object.keys(want).filter(function (n) { return !mine[n]; }), onlySys = Object.keys(mine).filter(function (n) { return !want[n]; });
    return { name: t.name, sheet: Object.keys(want).length, system: Object.keys(mine).length, onlySheet: onlySheet.slice(0, 200), onlySystem: onlySys.slice(0, 200),
             match: !onlySheet.length && !onlySys.length };
  }) };
}

// ----- 성과 비교: 시스템 사건으로 직원별·월별 수임·수행 건수와 성공보수를 다시 계산(원본 「월별 성과 총계」와 비교용) -----
function imPerf_(req) {
  auth_(req, { admin: true });
  var out = {}, add = function (name, kind, month, v) {
    name = String(name || '').replace(/\s+/g, ''); if (!name || !/^\d{4}-\d{2}/.test(month || '')) return;
    var o = out[name] = out[name] || {}; var k = kind + '|' + month.slice(0, 7); o[k] = (o[k] || 0) + v;
  };
  readCases_().forEach(function (c) {
    add(c.owner, 'own', c.contractDate, 1);
    add(c.performer, 'perf', c.assignDate, 1);
    var fee = /^-?\d+(\.\d+)?$/.test(c.fee) ? Number(c.fee) : 0;
    if (fee) { add(c.owner, 'feeC', c.contractDate, fee); add(c.owner, 'feeE', c.closeDate, fee); add(c.owner, 'feeR', c.receiptDate, fee); }
  });
  return { staff: out };
}

// ----- 전체 자동 이전: 원본 주소 기억(서버 설정에만 저장, 저장소·코드에는 넣지 않음) -----
var IM_CONFIG_KEYS = ['cases', 'personal', 'clients', 'sales', 'expense'];
function imConfigGet_(req) {
  auth_(req, { admin: true });
  var p = PropertiesService.getScriptProperties(), out = {};
  IM_CONFIG_KEYS.forEach(function (k) { out[k] = p.getProperty('imsrc:' + k) || ''; });
  return { config: out };
}
function imConfigSave_(req) {
  auth_(req, { admin: true });
  var p = PropertiesService.getScriptProperties(), c = req.config || {};
  IM_CONFIG_KEYS.forEach(function (k) {
    var v = String(c[k] || '').trim().slice(0, 300);
    if (v && !/^https:\/\/(docs|drive)\.google\.com\//.test(v)) throw appError_('구글 시트·드라이브 주소만 넣을 수 있어요.');
    if (v) p.setProperty('imsrc:' + k, v); else p.deleteProperty('imsrc:' + k);
  });
  return { ok: true };
}

// ===================== 보안: 파일 완전 삭제 · 자동 백업 =====================
/** 팩스로 보낸 PDF(주민번호·신분증 포함)를 휴지통에 남기지 않고 바로 지움. 안 되면 휴지통으로 */
function driveDelete_(id) {
  try {
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id),
      { method: 'delete', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() === 204 || res.getResponseCode() === 404) return;
  } catch (e) { /* 아래에서 휴지통으로 */ }
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e2) {}
}

var BACKUP_FOLDER_NAME = '노무법인태_시스템_백업(공유금지)';
var BACKUP_KEEP_DAYS = 30;
/** 처음 한 번 편집기에서 실행: 매일 새벽 3시(한국 시간) 자동 백업을 켜고 지금 한 번 백업해요. 권한 승인 창이 뜨면 허용해 주세요. */
function setupBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backupDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('backupDaily').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Seoul').create();
  var r = backupNow_('설정');
  console.log('자동 백업을 켰어요(매일 새벽 3시, ' + BACKUP_KEEP_DAYS + '일 보관). 첫 백업: ' + r.name);
}
function backupDaily() { backupNow_('자동'); }
function backupFolder_() {
  var id = prop_('BACKUP_FOLDER_ID');
  if (id) { try { var f0 = DriveApp.getFolderById(id); if (!f0.isTrashed()) return f0; } catch (e) {} }
  var f = DriveApp.createFolder(BACKUP_FOLDER_NAME);
  try { f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) {}
  PropertiesService.getScriptProperties().setProperty('BACKUP_FOLDER_ID', f.getId());
  return f;
}
function backupNow_(why) {
  var ss = ss_(), folder = backupFolder_();
  var name = ss.getName() + '_백업_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd_HHmm');
  var copy = DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  try { copy.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) {}
  // 보관 기간이 지난 백업 정리
  var cut = Date.now() - BACKUP_KEEP_DAYS * 86400000, removed = 0, kept = 0, it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.getId() === copy.getId()) { kept++; continue; }
    if (f.getDateCreated().getTime() < cut) { driveDelete_(f.getId()); removed++; } else kept++;
  }
  var info = { at: new Date().toISOString(), name: name, why: why || '', kept: kept, removed: removed };
  PropertiesService.getScriptProperties().setProperty('BACKUP_LAST', JSON.stringify(info));
  return info;
}
function backupStatus_(req) {
  auth_(req, { admin: true });
  var last = null; try { last = JSON.parse(prop_('BACKUP_LAST') || 'null'); } catch (e) {}
  var on = false; try { on = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'backupDaily'; }); } catch (e) {}
  return { last: last, auto: on, keepDays: BACKUP_KEEP_DAYS, folderUrl: prop_('BACKUP_FOLDER_ID') ? 'https://drive.google.com/drive/folders/' + prop_('BACKUP_FOLDER_ID') : '' };
}
function backupRun_(req) {
  var user = auth_(req, { admin: true });
  var info = withLock_(function () { return backupNow_('수동:' + user.id); });
  return { last: info };
}
ROUTES['admin.backup.status'] = backupStatus_;
ROUTES['admin.backup.run'] = backupRun_;
