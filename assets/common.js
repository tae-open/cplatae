// 서버(Apps Script) 연결과 로그인 상태 관리
(function(){
  var KEY = 'taeui.session';

  function getSession(){
    try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch(e){ return null; }
  }
  function setSession(s){
    try { s ? sessionStorage.setItem(KEY, JSON.stringify(s)) : sessionStorage.removeItem(KEY); } catch(e){}
  }

  // Apps Script는 text/plain으로 보내야 브라우저의 사전 확인(CORS) 없이 바로 받습니다.
  async function api(action, data){
    var url = window.TAEUI_CONFIG && window.TAEUI_CONFIG.API_URL;
    if (!url || url.indexOf('여기에') >= 0) throw apiError('config.js에 Apps Script 주소가 아직 없어요. 설치 안내를 따라 넣어 주세요.', 'CONFIG');
    var s = getSession();
    var body = Object.assign({ action: action, token: s ? s.token : '' }, data || {});
    var res;
    try {
      res = await fetch(url, { method:'POST', headers:{ 'Content-Type':'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect:'follow' });
    } catch(e) {
      throw apiError('서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.', 'NETWORK');
    }
    var j;
    try { j = await res.json(); } catch(e) {
      throw apiError('서버 응답을 읽지 못했어요. Apps Script 배포 설정(액세스 권한: 모든 사용자)을 확인해 주세요.', 'BAD_RESPONSE');
    }
    if (!j.ok){
      if (j.code === 'AUTH') { setSession(null); if (window.TAEUI && TAEUI.onAuthLost) TAEUI.onAuthLost(j.error); }
      throw apiError(j.error || '요청을 처리하지 못했어요.', j.code);
    }
    return j;
  }
  function apiError(msg, code){ var e = new Error(msg); e.code = code || ''; return e; }

  function fmtDateTime(iso){
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return iso;
    // 어느 나라에서 열어도 한국 시간(KST)으로 표시
    var k = new Date(d.getTime() + 9 * 3600 * 1000);
    var p = function(n){ return String(n).padStart(2,'0'); };
    return k.getUTCFullYear() + '.' + p(k.getUTCMonth()+1) + '.' + p(k.getUTCDate()) + ' ' + p(k.getUTCHours()) + ':' + p(k.getUTCMinutes());
  }
  function esc(s){ var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }

  // ===== PDF 도구 지연 불러오기 =====
  // 첫 화면을 빠르게: pdf.js·pdf-lib·fontkit 은 PDF 를 만들거나 미리 볼 때 처음 한 번만 불러옴(예전과 같은 파일·같은 순서)
  // PDF 도구는 외부 CDN이 아니라 이 사이트 안(assets/vendor)에서 불러옴 — 외부 서버가 바뀌어도 주민번호가 보이는 화면에 다른 코드가 끼어들 수 없음
  var PDF_LIBS = [
    'assets/vendor/pdf.min.js',          // pdf.js 3.11.174 (Apache-2.0)
    'assets/vendor/pdf.worker.min.js',
    'assets/vendor/pdf-lib.min.js',      // pdf-lib 1.17.1 (MIT)
    'assets/vendor/fontkit.umd.min.js'   // @pdf-lib/fontkit 1.1.1 (MIT)
  ];
  var libsPromise = null;
  function loadScript(src){
    return new Promise(function(ok, fail){
      var s = document.createElement('script'); s.src = src; s.async = false;
      s.onload = function(){ ok(); };
      s.onerror = function(){ s.remove(); fail(new Error('PDF 도구를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.')); };
      document.head.appendChild(s);
    });
  }
  function pdfLibs(){
    if (window.PDFLib && window.pdfjsLib && window.fontkit) return Promise.resolve();
    if (!libsPromise) {
      // 네 파일을 동시에 받되 실행은 순서대로(async=false)
      libsPromise = Promise.all(PDF_LIBS.map(loadScript)).catch(function(e){ libsPromise = null; throw e; });
    }
    return libsPromise;
  }
  // 같은 파일(예: 한글 글꼴 5MB)을 여러 기능이 따로 받지 않게 한 번 받은 것을 함께 씀
  var shared = {};
  function assetBytes(url){
    if (!shared[url]) shared[url] = fetch(url).then(function(r){
      if (!r.ok) throw new Error('파일을 불러오지 못했어요(' + url.split('/').pop().split('?')[0] + '). 페이지를 새로 고친 뒤 다시 시도해 주세요.');
      return r.arrayBuffer();
    }).catch(function(e){ delete shared[url]; throw e; });
    return shared[url].then(function(buf){ return new Uint8Array(buf.slice(0)); });
  }

  window.TAEUI = Object.assign(window.TAEUI || {}, { api: api, getSession: getSession, setSession: setSession, fmtDateTime: fmtDateTime, esc: esc,
    pdfLibs: pdfLibs, assetBytes: assetBytes });
})();
