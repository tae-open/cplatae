/* 관리자 전용: 정보공개 기본 청구 내용 관리(시트 '정보공개_청구내용').
 * 서버(admin.foiContent.save)에서도 관리자인지 확인합니다. 직원이 청구 건에서 고친 내용과는 따로입니다. */
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };
  var api = TAEUI.api, esc = TAEUI.esc, CFG = window.TaeDisclosureConfig;
  var items = {}, busy = false;

  function msg(text, ok){ $('fcMsg').hidden = $('fcOk').hidden = true; var el = $(ok ? 'fcOk' : 'fcMsg'); el.textContent = text || ''; el.hidden = !text; }
  function draw(){
    $('fcList').innerHTML = CFG.types.map(function(t){
      var it = items[t.key] || { content: '', updated: '', by: '' };
      return '<div class="foi-detail fc-item" data-type="' + esc(t.key) + '">' +
        '<h3>' + esc(t.title) + ' <span class="muted fc-meta">최종 수정 ' + esc(it.updated || '—') + ' · ' + esc(it.by || '—') + '</span></h3>' +
        '<p class="foi-headline">재해자 [위임자 성명]<b>([위임자 주민등록번호])</b>의 <span class="muted">← 청구 건마다 자동</span></p>' +
        '<textarea id="fcText-' + esc(t.key) + '" rows="11" maxlength="2000" aria-label="' + esc(t.title) + ' 기본 청구 내용">' + esc(it.content) + '</textarea>' +
        '<div class="foi-detail-acts"><button type="button" class="btn sm" data-fc-save="' + esc(t.key) + '">저장</button>' +
        '<button type="button" class="ghost sm" data-fc-undo="' + esc(t.key) + '">고친 내용 취소</button>' +
        '<span class="muted fc-state" id="fcState-' + esc(t.key) + '"></span></div></div>';
    }).join('');
  }
  function load(){
    if (busy) return; busy = true; msg('');
    $('fcList').innerHTML = '<p class="muted">불러오는 중…</p>';
    api('foi.contents', {}).then(function(r){ items = r.items || {}; draw(); })
      .catch(function(e){ $('fcList').innerHTML = ''; msg(/알 수 없는 요청/.test(e.message) ? '서버(Apps Script)가 예전 버전이에요. Code.gs를 새로 붙여 넣고 새 버전으로 배포해 주세요.' : e.message); })
      .then(function(){ busy = false; });
  }
  $('fcReload').addEventListener('click', load);
  $('fcList').addEventListener('input', function(e){
    var ta = e.target.closest('textarea'); if (!ta) return;
    var key = ta.id.replace('fcText-', ''), it = items[key] || { content: '' };
    $('fcState-' + key).textContent = ta.value !== it.content ? '저장하지 않은 변경이 있어요.' : '';
  });
  $('fcList').addEventListener('click', function(e){
    var u = e.target.closest('[data-fc-undo]');
    if (u) { var k = u.dataset.fcUndo; $('fcText-' + k).value = (items[k] || {}).content || ''; $('fcState-' + k).textContent = ''; return; }
    var b = e.target.closest('[data-fc-save]'); if (!b) return;
    var key = b.dataset.fcSave, t = CFG.typeOf(key), text = $('fcText-' + key).value;
    if (!window.confirm("'" + t.title + "' 기본 청구 내용을 저장할까요?\n다음에 새로 작성하는 청구 건부터 적용돼요.")) return;
    b.disabled = true; msg('');
    api('admin.foiContent.save', { type: key, content: text }).then(function(r){
      items[key] = { title: r.title, content: r.content, updated: r.updated, by: r.by };
      draw(); msg("'" + t.title + "' 기본 청구 내용을 저장했어요.", true);
    }).catch(function(e){ msg(e.message); b.disabled = false; });
  });
  window.TaeFoiConAdmin = { open: load };
})();
