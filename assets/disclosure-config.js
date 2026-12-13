/* 정보공개 청구시스템 — 청구 유형과 유형별 기본값(관리자 관리 항목).
 *
 * 구조 원칙
 *  - 청구서 양식은 4가지 유형 모두 하나(공통 양식)입니다. 유형별 양식이나 PDF 만드는 코드를 따로 두지 않습니다.
 *  - 유형마다 다른 것은 아래 세 가지뿐입니다: 기본 청구 내용 · 팩스 수신기관 · 팩스번호
 *  - 기본 청구 내용은 소스코드에 적지 않고 구글 시트 '정보공개_청구내용'(관리자 → 청구 내용 관리)에서 불러옵니다.
 *    첫 줄 '재해자 [위임자 성명]([주민등록번호])의' 는 청구 건마다 위임자 정보로 만들고, 시트에는 세부 항목과 맺음말만 둡니다.
 *  - 팩스 수신처는 소스코드에 적지 않고 구글 시트 '정보공개_팩스수신처'(관리자 → 팩스 수신처 관리)에서 불러옵니다.
 *    유형마다 category(부서 분류)로 고를 수 있는 수신처가 정해집니다(assets/foi-recipients.js).
 *      일반산재 및 근골격계·평균임금 → 재활보상부(같은 수신처 목록을 함께 씀) / 난청 → 소음성난청전담TF / 진폐 → 진폐보상부
 *  - 한 유형에 팩스 수신처를 여러 곳 고를 수 있습니다. 수신처마다 FAX 표지·청구서를 따로 만듭니다.
 *
 * 관리자 기본값 vs 직원 개별 수정
 *  - 이 파일(나중에는 관리자 페이지 → 서버)의 값은 '관리자 기본값'입니다. 모든 청구 건이 처음에 이 값을 불러옵니다.
 *  - 직원이 화면에서 고친 청구 내용은 그 청구 건(브라우저 메모리)에만 남고, 이 기본값은 바뀌지 않습니다.
 *
 * 서버 값 적용
 *  - 화면을 열 때 서버('foi.contents')에서 받은 값을 TaeDisclosureConfig.applyAdminDefaults(값) 으로 넣습니다.
 *  - 청구 건은 유형을 처음 고를 때의 기본값을 그 청구 건에 복사해 씁니다(작성 중에 관리자가 바꿔도 그 건은 그대로, 새 청구 건부터 적용).
 *  - 값 모양: { '유형key': { content: '기본 청구 내용' } }
 *  - 수신처(기관명·담당부서·수신 팩스번호·제출기관장 명칭)는 '정보공개_팩스수신처' 시트에서 관리합니다.
 *      ※ 수신기관 팩스(recipient.fax)는 수임자 팩스(delegatee.fax)와 다른 값입니다.
 */
(function(){
  'use strict';

  // 청구 유형(표시 순서대로). key 는 주소·기록·서버에서 쓰는 이름이라 바꾸지 마세요.
  // category: 이 유형에서 고를 수 있는 팩스 수신처의 부서 분류(시트 '부서분류' 칸과 같은 글자)
  var TYPES = [
    { key: 'general-msd',    title: '일반산재 및 근골격계', icon: 'bone',       desc: '일반 산업재해 및 근골격계 질환', category: '재활보상부' },
    { key: 'average-wage',   title: '평균임금',            icon: 'calculator', desc: '평균임금 산정 관련',            category: '재활보상부' },
    { key: 'hearing-loss',   title: '난청',               icon: 'ear',        desc: '소음성 난청 관련',              category: '소음성난청전담TF' },
    { key: 'pneumoconiosis', title: '진폐',               icon: 'lungs',      desc: '진폐 관련',                    category: '진폐보상부' }
  ];
  // 부서 분류(관리자 화면의 선택지와 같은 순서)
  var CATEGORIES = ['재활보상부', '소음성난청전담TF', '진폐보상부'];

  // 서버 값을 받기 전 자리(내용은 시트에서만 관리)
  var BUILTIN = {
    'general-msd':    { content: '' },
    'average-wage':   { content: '' },
    'hearing-loss':   { content: '' },
    'pneumoconiosis': { content: '' }
  };

  var admin = clone(BUILTIN), source = 'builtin';

  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function typeOf(key){ return TYPES.filter(function(t){ return t.key === key; })[0] || null; }

  /** 유형의 관리자 기본값(복사본). 청구 건에서 고쳐도 원본은 바뀌지 않음 */
  function defaultsFor(key){
    var d = admin[key] || { content: '' };
    return { content: String(d.content || '') };
  }

  /** 향후 관리자 페이지(서버)에서 받은 기본값 적용. 모르는 유형 key 는 무시 */
  function applyAdminDefaults(map, from){
    var next = clone(BUILTIN);
    Object.keys(map || {}).forEach(function(k){
      if (!next[k]) return;
      var v = map[k] || {};
      next[k] = { content: String(v.content || '') };
    });
    admin = next; source = from || 'server';
  }

  window.TaeDisclosureConfig = {
    types: TYPES,
    categories: CATEGORIES,
    typeOf: typeOf,
    defaultsFor: defaultsFor,
    applyAdminDefaults: applyAdminDefaults,
    source: function(){ return source; }
  };
})();
