/* 정보공개 청구 팩스 수신처 — 구글 시트 '정보공개_팩스수신처'에서 불러온 목록(직원: 사용 중인 곳. 미검증은 verified=false 로 표시, 팩스 발송은 검증완료만).
 * 팩스번호를 소스코드에 적지 않습니다. 화면은 이 목록에서 고른 수신처만 PDF 에 씁니다.
 *
 * 수신처 1곳 = { id, region 지역본부, org 기관명(지사명), dept 담당부서, category 부서분류, fax 숫자, faxText 하이픈, head 제출기관장 명칭, source, checked, verified, active }
 * PDF·발송 단위에 넘길 때는 toRecipient() 로 바꿔 얼려(freeze) 둡니다 — FAX 표지의 '팩스'와 나중 하나팩스 발송 번호가 같은 이 객체를 봄.
 *   name '근로복지공단 ○○지사' · dept · fax(수신 팩스, 숫자) · head
 *   ※ 수신기관 팩스(recipient.fax)와 수임자(발신) 팩스(delegatee.fax)는 다른 값입니다.
 */
(function(){
  'use strict';
  var ORG = '근로복지공단';
  var cache = null, loading = null;

  function fullName(x){ var o = String(x.org || '').trim(); return o.indexOf(ORG) === 0 ? o : ORG + ' ' + o; }
  function label(x){ return fullName(x) + ' ' + x.dept + ' | ' + x.faxText; }
  function digits(s){ return String(s == null ? '' : s).replace(/\D/g, ''); }

  /** 목록 불러오기(로그인한 동안 한 번, force 면 다시) → { items, error } */
  function load(force){
    if (cache && !force) return Promise.resolve(cache);
    if (loading && !force) return loading;
    loading = TAEUI.api('foi.recipients').then(function(r){
      cache = { items: (r.items || []).filter(function(x){ return x && x.id && x.active && x.fax; }), error: '', at: Date.now() };
      return cache;
    }, function(err){
      var m = err && err.message || '';
      cache = null;
      return { items: [], error: /알 수 없는 요청/.test(m) ? '서버 프로그램(Apps Script)이 예전 버전이라 수신처 목록을 불러올 수 없어요. 관리자에게 서버 업데이트를 요청해 주세요.' : (m || '수신처 목록을 불러오지 못했어요.') };
    }).then(function(res){ loading = null; return res; });
    return loading;
  }
  function items(){ return cache ? cache.items : []; }
  function byId(id){ return items().filter(function(x){ return x.id === id; })[0] || null; }
  function forCategory(cat){ return items().filter(function(x){ return x.category === cat; }); }

  /** 검색: 띄어 쓴 낱말이 모두 들어 있어야 함(지역본부·지사명·담당부서·팩스번호). 숫자는 하이픈 없이도 찾음 */
  function search(list, q){
    var words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return list.slice();
    return list.filter(function(x){
      var hay = [x.region, x.org, fullName(x), x.dept, x.faxText].join(' ').toLowerCase().replace(/\s+/g, ' ');
      var hayFlat = hay.replace(/\s+/g, ''), fax = x.fax;
      return words.every(function(w){
        var d = digits(w);
        if (d && d.length >= 2 && /^[\d-]+$/.test(w)) return fax.indexOf(d) >= 0;
        return hay.indexOf(w) >= 0 || hayFlat.indexOf(w) >= 0;
      });
    });
  }

  /** PDF·발송 단위에 넘길 수신처(얼린 복사본) */
  function toRecipient(x){
    return Object.freeze({ id: x.id, name: fullName(x), dept: x.dept, fax: x.fax, head: x.head,
                           category: x.category, region: x.region, verified: !!x.verified, checked: x.checked, source: x.source });
  }
  function clear(){ cache = null; loading = null; }

  window.TaeFoiRcp = { ORG: ORG, load: load, items: items, byId: byId, forCategory: forCategory, search: search,
                       label: label, fullName: fullName, toRecipient: toRecipient, clear: clear };
})();
