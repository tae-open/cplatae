/* 정보공개 청구서 PDF 자동작성 — 4대보험 청구(assets/forms.js)와 같은 방식(pdf-lib + fontkit, pdf.js 로 다시 읽어 확인).
 *
 * 공통 양식 4개(유형과 상관없이 같은 양식): assets/foi/*.pdf + 칸 좌표 assets/foi/specs.json
 *   1 FAX 표지 → 2 정보공개 청구서 → 3 위임장 → 4 정보공개 위임장 → 5 위임자 신분증 → 6 수임자 신분증
 *   (유형 × 수신처마다 이 순서. 신분증은 4대보험 청구와 같은 A4 쪽 배치로 맨 뒤에 붙임)
 *   빈 양식은 tools/build_foi_templates.py 로 원본에서 개인정보·인장을 PDF 안에서 지워 만든 것(원본은 저장소에 없음).
 *
 * 데이터(이름을 섞지 않도록 구분)
 *   delegator  위임자 = 재해자 = 위임인        { name, rrn, address, phone }
 *   delegatee  수임자 = 담당 노무사 = 청구인 = 수임인 { name, rrn, address, phone, fax(수임자·발신 팩스), email }
 *   recipient  정보공개 청구를 받는 기관     { id, name, dept, fax(수신 팩스), head(제출기관장 명칭) }
 *   claimContent  청구 내용 1개 — 청구서와 정보공개 위임장이 '같은 객체'를 그대로 씀(따로 관리하지 않음)
 *   dispatch   발송 단위 = 유형 × 수신처 1곳 → 그 4쪽 PDF + recipient(표지의 수신 팩스번호와 같은 객체)
 *              { id, type, title, delegator, delegatee, recipient, content, docs, merged, to_fax(=recipient.fax), sendable, fax_job, status, result }
 *
 * 날인: 4대보험 청구와 같은 막도장 생성기(TaeForms.makeStamp)로 성명에서 만든 막도장을 찍음.
 * 신분증: 위임자·수임자 신분증 1장씩을 모든 유형이 함께 씀(유형마다 다시 올리지 않음). 둘 중 하나라도 없으면
 *         서류별 PDF 만 만들고 통합 PDF(다운로드·나중 팩스용)는 만들지 않음 — 신분증 빠진 팩스가 나가지 않게.
 * 입력값·신분증·만든 PDF 는 이 브라우저 메모리에만 있음 — 서버로 보내지 않음, 콘솔에도 남기지 않음.
 */
(function(){
  'use strict';
  var APP_V = (document.querySelector('meta[name="app-version"]') || {}).content || '';
  var withV = function(u){ return APP_V ? u + '?v=' + APP_V : u; };
  var BASE = 'assets/foi/';
  var FIRM = { name: '노무법인 태' };
  var CONTENT_MIN = 8;          // 청구 내용 글자 크기 하한(pt) — 이보다 작아지면 줄이지 않고 안내
  var FIELD_MIN = 6;
  // 원본(한글 문서의 바탕·돋움)은 글자 사이가 넓어서, 같은 느낌이 나도록 서식별로 자간(pt)을 줌
  var TRACKING = { fax_cover: 1.1, poa: 0.9 };
  // 한 줄로 안 들어가면 칸(표 선 안쪽) 안에서 두 줄로 — 청구서 전자우편주소 칸(위·아래 표 선 161.3~175.2pt)
  var TWO_LINE = { claim: { applicant_email: { top: 161.3, bottom: 175.2, maxSize: 6.4, minSize: 4.8, breakAt: '@' } } };

  function FoiError(msg){ var e = new Error(msg); e.name = 'FoiError'; return e; }

  // ===== 자료 =====
  var assets = null;
  async function fetchBytes(url, what){
    var r = await fetch(withV(url));
    if (!r.ok) throw FoiError((what || '파일') + '을(를) 불러오지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.');
    return new Uint8Array(await r.arrayBuffer());
  }
  var loading = null;   // 미리 받기와 PDF 만들기가 겹쳐도 한 번만 받음
  function load(){
    if (assets) return Promise.resolve(assets);
    if (!loading) loading = loadNow().finally(function(){ loading = null; });
    return loading;
  }
  async function loadNow(){
    var libs = TAEUI.pdfLibs();
    var r = await fetch(withV(BASE + 'specs.json'));
    if (!r.ok) throw FoiError('정보공개 청구 양식 정보를 불러오지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.');
    var specs = await r.json(), templates = {};
    // 양식·글꼴을 동시에 받음(예전에는 하나씩 차례로)
    var got = await Promise.all(specs.order.map(function(k){ return fetchBytes(BASE + specs.forms[k].file, specs.forms[k].title + ' 양식'); }).concat([
      TAEUI.assetBytes(withV('assets/NotoSansKR-Regular.ttf')), fetchBytes(BASE + 'NotoSerifKR-Regular-KS.ttf', '글꼴'), fetchBytes(BASE + 'NotoSerifKR-Bold-KS.ttf', '글꼴')]));
    for (var i = 0; i < specs.order.length; i++){
      var k = specs.order[i], f = specs.forms[k], bytes = got[i];
      if (await TaeForms.sha256Hex(bytes) !== f.sha256) throw FoiError(f.title + ' 양식 파일이 검증된 상태와 달라요. 관리자에게 문의해 주세요.');
      templates[k] = bytes;
    }
    var n = specs.order.length, fonts = { sans: got[n], serif: got[n + 1], serifBold: got[n + 2] };
    await libs;
    var fk = {}; Object.keys(fonts).forEach(function(n){ fk[n] = fontkit.create(fonts[n]); });
    assets = { specs: specs, templates: templates, fonts: fonts, fk: fk };
    return assets;
  }

  // ===== 글자 =====
  function hasAll(face, s){
    var f = assets.fk[face];
    return Array.from(s).every(function(ch){ return /\s/.test(ch) || f.hasGlyphForCodePoint(ch.codePointAt(0)); });
  }
  function width(face, s, size, tracking){
    if (!s) return 0;
    var f = assets.fk[face], run = f.layout(s), adv = 0;
    for (var i = 0; i < run.positions.length; i++) adv += run.positions[i].xAdvance;
    return adv / f.unitsPerEm * size + (tracking || 0) * Math.max(0, Array.from(s).length - 1);
  }
  /** 칸에 쓸 글꼴: 명조 칸이라도 명조 글꼴(KS X 1001 한글)에 없는 글자가 있으면 고딕으로. 고딕에도 없으면 오류. */
  function faceFor(field, text, label){
    if (field.font === 'serif'){
      var want = field.bold ? 'serifBold' : 'serif';
      if (hasAll(want, text)) return { face: want, fakeBold: false };
    }
    if (!hasAll('sans', text)){
      var bad = Array.from(text).filter(function(ch){ return !/\s/.test(ch) && !assets.fk.sans.hasGlyphForCodePoint(ch.codePointAt(0)); });
      throw FoiError("'" + label + "' 에 PDF 글꼴로 쓸 수 없는 글자가 있어요: " + bad.slice(0, 3).join(' ') + ' — 다른 글자로 바꿔 주세요.');
    }
    return { face: 'sans', fakeBold: !!field.bold };
  }
  /** 띄어쓰기 기준 줄바꿈(긴 단어는 글자 단위). width 를 넘는 줄이 없게. */
  function wrapLine(face, text, maxW, size, indentW, tracking){
    var lines = [], cur = '', first = true;
    var limit = function(){ return first ? maxW : maxW - indentW; };
    var push = function(){ lines.push(cur); cur = ''; first = false; };
    text.split(' ').forEach(function(word){
      var trial = cur ? cur + ' ' + word : word;
      if (width(face, trial, size, tracking) <= limit()) { cur = trial; return; }
      if (cur) push();
      Array.from(word).forEach(function(ch){
        if (width(face, cur + ch, size, tracking) <= limit()) cur += ch; else { push(); cur = ch; }
      });
    });
    lines.push(cur);
    return lines;
  }

  // ===== 그리기 =====
  function Writer(doc, page, fonts, H, tracking){
    this.page = page; this.fonts = fonts; this.H = H; this.written = []; this.tracking = tracking || 0;
  }
  Writer.prototype.text = function(s, x, baseline, size, face, fakeBold, tracking){
    var PL = PDFLib, opts = { x: x, y: this.H - baseline, size: size, font: this.fonts[face], color: PL.rgb(0, 0, 0) };
    if (fakeBold) this.page.pushOperators(PL.setTextRenderingMode(PL.TextRenderingMode.FillAndOutline), PL.setLineWidth(size * 0.035), PL.setStrokingRgbColor(0, 0, 0));
    if (tracking) this.page.pushOperators(PL.setCharacterSpacing(tracking));
    this.page.drawText(s, opts);
    if (tracking) this.page.pushOperators(PL.setCharacterSpacing(0));
    if (fakeBold) this.page.pushOperators(PL.setTextRenderingMode(PL.TextRenderingMode.Fill));
  };
  /** 칸 하나 쓰기. 넘치면 글자 크기를 줄이고(minSize 까지), 그래도 넘치면 오류 — 글자를 자르지 않음. */
  Writer.prototype.field = function(key, field, text, label){
    if (!text) return;
    var f = faceFor(field, text, label), r = field.rect, size = field.size, min = field.minSize || Math.min(field.size, FIELD_MIN);
    var maxW = r[2] - r[0], lines, suffixW, tk;
    var sfx = field.suffix;
    for (;;){
      tk = this.tracking * size / field.size;
      var ss = sfx ? sfx.size * size / field.size : 0;
      suffixW = sfx ? sfx.gap + width(f.face, sfx.text, ss) : 0;
      if (field.maxLines > 1) lines = wrapLine(f.face, text, maxW - 1, size, 0, tk);
      else lines = [text];
      var ok = lines.length <= (field.maxLines || 1) && lines.every(function(l, i){ return width(f.face, l, size, tk) + (i === lines.length - 1 ? suffixW : 0) <= maxW; });
      if (ok) break;
      size = Math.round((size - 0.25) * 100) / 100;
      if (size < min) {
        if (this.two && this.two[key]) return this.fieldTwoLines(key, field, text, label, f, this.two[key]);
        throw FoiError("'" + label + "' 이(가) 너무 길어 서식 칸에 들어가지 않아요. 줄여서 입력해 주세요. (글자를 임의로 지우지 않았어요)");
      }
    }
    var self = this, pitch = field.pitch || size * 1.3;
    lines.forEach(function(line, i){
      var w = width(f.face, line, size, tk), x;
      if (field.align === 'center') x = (field.center != null ? field.center : (r[0] + r[2]) / 2) - (w + (i === lines.length - 1 ? suffixW : 0)) / 2;
      else if (field.align === 'right') x = r[2] - w;
      else x = r[0];
      var base = field.baseline + i * pitch;
      self.text(line, x, base, size, f.face, f.fakeBold, tk);
      if (sfx && i === lines.length - 1) self.text(sfx.text, x + w + sfx.gap, base, sfx.size * size / field.size, f.face, false);
    });
    this.written.push({ key: key, label: label, rect: [r[0] - 1, r[1] - 2, r[2] + 1, Math.max(r[3], field.baseline + (lines.length - 1) * pitch + 2)], text: text + (sfx ? sfx.text : '') });
  };
  /** 두 줄 쓰기(가능하면 breakAt 글자 앞에서 나눔). 그래도 안 들어가면 오류 — 자르지 않음. */
  Writer.prototype.fieldTwoLines = function(key, field, text, label, f, t){
    var r = field.rect, maxW = r[2] - r[0];
    for (var size = t.maxSize; size >= t.minSize - 1e-9; size = Math.round((size - 0.2) * 100) / 100){
      var lines = null, at = t.breakAt ? text.indexOf(t.breakAt) : -1;
      if (at > 0) { var a = text.slice(0, at), b = text.slice(at); if (width(f.face, a, size) <= maxW && width(f.face, b, size) <= maxW) lines = [a, b]; }
      if (!lines) { var w = wrapLine(f.face, text.replace(/ /g, '\u00a0'), maxW, size, 0); if (w.length <= 2) lines = w; }
      if (!lines) continue;
      var pitch = size * 1.12, b2 = t.bottom - 1.7, b1 = b2 - pitch;
      if (b1 - size * 0.88 < t.top + 0.4) continue;
      this.text(lines[0], r[0], b1, size, f.face, f.fakeBold);
      if (lines[1]) this.text(lines[1], r[0], b2, size, f.face, f.fakeBold);
      this.written.push({ key: key, label: label, rect: [r[0] - 1, t.top, r[2] + 1, t.bottom], text: text });
      return;
    }
    throw FoiError("'" + label + "' 이(가) 너무 길어 서식 칸에 들어가지 않아요(두 줄로도 부족해요). 줄여서 입력해 주세요. (글자를 임의로 지우지 않았어요)");
  };
  /** [√] 표시(원본의 √ 글자 자리, 선으로 그림) */
  Writer.prototype.check = function(c, size){
    var s = size, x = c[0], y = this.H - c[1], th = Math.max(0.8, s * 0.09), PL = PDFLib, col = PL.rgb(0, 0, 0);
    this.page.drawLine({ start: { x: x - s * 0.30, y: y + s * 0.02 }, end: { x: x - s * 0.10, y: y - s * 0.30 }, thickness: th, color: col });
    this.page.drawLine({ start: { x: x - s * 0.10, y: y - s * 0.30 }, end: { x: x + s * 0.24, y: y + s * 0.42 }, thickness: th, color: col });
    this.page.drawLine({ start: { x: x + s * 0.24, y: y + s * 0.42 }, end: { x: x + s * 0.40, y: y + s * 0.42 }, thickness: th * 0.8, color: col });
  };

  // ===== 청구 내용(청구서·정보공개 위임장 공통) =====
  var MARK_RE = /^(\s*(?:\d{1,2}[.)]|\(\d{1,2}\)|[①-⑳]|[-·•※○●□■▶]|[가-하][.)])\s*)/;
  /**
   * 청구 내용 1개를 두 서식에 똑같은 줄바꿈·글자 크기로 배치. 두 서식 중 좁은 쪽에 맞춤.
   * 넘치면 글자 크기를 CONTENT_MIN 까지 줄이고, 그래도 넘치면 내용을 지우지 않고 오류로 안내.
   */
  function layoutContent(content){
    var cl = assets.specs.forms.claim.fields.content, fp = assets.specs.forms.foi_poa.fields.content;
    var maxW = Math.min(cl.rect[2] - cl.body.x, fp.rect[2] - fp.body.x) - 3;
    var body = String(content.body || '').replace(/\*\*/g, '');   // 마크다운 굵게 표시(**)는 PDF 에 찍지 않음
    var paras = body.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n').map(function(p){ return p.replace(/\s+$/, ''); });
    while (paras.length && !paras[paras.length - 1].trim()) paras.pop();
    while (paras.length && !paras[0].trim()) paras.shift();
    if (!paras.length) throw FoiError("'" + content.title + "' 청구 내용이 비어 있어요. 청구 내용을 입력해 주세요.");
    faceFor({ font: 'sans' }, body + content.delegatorName + (content.delegatorRrn || ''), content.title + ' 청구 내용');   // 글꼴에 없는 글자(이모지 등) 미리 안내
    // 맺음말: 마지막 빈 줄 뒤의 번호 없는 문장(예: '전자우편 회신 주시면 감사하겠습니다!')은 원본처럼 한 줄 띄우고 조금 작은 글자로
    var tailParas = [], gapAt = paras.lastIndexOf('');
    if (gapAt > 0) {
      var after = paras.slice(gapAt + 1).filter(function(p){ return p.trim(); });
      if (after.length && after.length <= 2 && after.every(function(p){ return !MARK_RE.test(p); })) {
        tailParas = after; paras = paras.slice(0, gapAt);
        while (paras.length && !paras[paras.length - 1].trim()) paras.pop();
      }
    }
    var limit = function(f){ return f.body.baseline + 6 * f.body.pitch + f.tail.gap + 0.01; };   // 원본(항목 7줄 + 맺음말)의 마지막 줄 — 표 선과 여백 유지
    var size = cl.body.size, best = null, need = 0;
    for (; size >= CONTENT_MIN - 1e-9; size = Math.round((size - 0.25) * 100) / 100){
      var k = size / cl.body.size, lines = [], tail = [], ts = cl.tail.size * k;
      paras.forEach(function(p){
        var m = p.match(MARK_RE), ind = m ? width('sans', m[1], size) : 0;
        wrapLine('sans', p, maxW, size, ind).forEach(function(l, i){ lines.push({ text: l, indent: i ? ind : 0 }); });
      });
      tailParas.forEach(function(p){ wrapLine('sans', p.trim(), maxW, ts, 0).forEach(function(l){ tail.push(l); }); });
      var fits = [cl, fp].every(function(f){
        var last = f.body.baseline + (lines.length - 1) * f.body.pitch * k;
        if (tail.length) last += f.tail.gap * k + (tail.length - 1) * f.body.pitch * k * 0.9;
        return last <= limit(f);
      });
      need = lines.length + tail.length;
      if (fits) { best = { size: size, k: k, lines: lines, tail: tail, tailSize: ts }; break; }
    }
    if (!best){
      var km = CONTENT_MIN / cl.body.size;
      var cap = Math.floor((6 * cl.body.pitch + cl.tail.gap - (tailParas.length ? cl.tail.gap * km : 0)) / (cl.body.pitch * km) + 1e-6) + 1;
      throw FoiError("'" + content.title + "' 청구 내용이 길어 청구서 한 쪽에 들어가지 않아요(가장 작은 글자로 " + need + '줄, 최대 약 ' + cap + '줄). ' +
        '내용을 줄이거나 항목을 나눠 주세요. 내용을 임의로 지우지 않았어요.');
    }
    return best;
  }
  function drawContent(w, field, content, lay){
    var head = '재해자 ' + content.delegatorName, rrn = content.delegatorRrn ? '(' + content.delegatorRrn + ')' : '', after = '의';
    var hs = field.head.size, x = field.head.x;
    w.text(head, x, field.head.baseline, hs, 'sans', false); x += width('sans', head, hs);
    if (rrn) { w.text(rrn, x, field.head.baseline, hs, 'sans', true); x += width('sans', rrn, hs); }   // 주민등록번호와 괄호만 굵게
    w.text(after, x, field.head.baseline, hs, 'sans', false);
    var size = lay.size, pitch = field.body.pitch * lay.k, last = field.body.baseline;
    lay.lines.forEach(function(l, i){
      last = field.body.baseline + i * pitch;
      if (l.text) w.text(l.text, field.body.x + l.indent, last, size, 'sans', false);
    });
    lay.tail.forEach(function(t, i){   // 맺음말: 한 줄 띄운 자리(원본 간격)에서 시작
      last += i ? pitch * 0.9 : field.tail.gap * lay.k;
      w.text(t, field.tail.x, last, lay.tailSize, 'sans', false);
    });
    w.written.push({ key: 'content', label: '청구 내용', rect: field.rect, text: head + rrn + after + lay.lines.map(function(l){ return l.text; }).join('') + lay.tail.join('') });
  }

  // ===== 서식별 채우기 =====
  function ymd(date){ var p = date.split('-'); return { y: p[0], m: String(+p[1]), d: String(+p[2]) }; }
  function dotted(num){   // 010-1234-5678 → 010. 1234. 5678. (원본 표지 형식)
    var parts = String(num || '').split('-').filter(Boolean);
    return parts.length ? parts.join('. ') + '.' : '';
  }
  function spaced(name){ return Array.from(name || '').join(' '); }
  function fmtFax(d){
    var s = String(d || '').replace(/\D/g, '');
    if (/^02\d{7,8}$/.test(s)) return s.replace(/^(02)(\d{3,4})(\d{4})$/, '$1-$2-$3');
    if (/^050\d{8,9}$/.test(s)) return s.replace(/^(050\d)(\d{3,4})(\d{4})$/, '$1-$2-$3');
    if (/^0\d{2}\d{7,8}$/.test(s)) return s.replace(/^(0\d{2})(\d{3,4})(\d{4})$/, '$1-$2-$3');
    if (/^1\d{3}\d{4}$/.test(s)) return s.replace(/^(1\d{3})(\d{4})$/, '$1-$2');
    return String(d || '').trim();
  }

  var FILL = {
    fax_cover: function(w, F, c){
      var d = ymd(c.date);
      w.field('tel', F.tel, 'TEL ' + dotted(c.delegatee.phone), '표지 TEL(수임자 연락처)');
      w.field('sender_fax', F.sender_fax, 'FAX ' + dotted(c.delegatee.fax), '표지 FAX(발신 팩스번호)');
      w.field('to', F.to, [c.recipient.name, c.recipient.dept].filter(Boolean).join(' '), '표지 수신');
      w.field('to_fax', F.to_fax, fmtFax(c.recipient.fax), '표지 팩스(수신 팩스번호)');
      w.field('date', F.date, d.y + '년 ' + d.m + '월 ' + d.d + '일', '표지 일자');
      w.field('subject', F.subject, '재해자 ' + c.delegator.name + ', 정보공개청구의 건', '표지 제목');
      w.field('contact', F.contact, '담당 : ' + c.delegatee.name + ' 노무사' + (c.delegatee.phone ? ' (' + c.delegatee.phone + ')' : ''), '표지 담당');
    },
    claim: function(w, F, c, spec){
      var d = ymd(c.date), o = c.options;
      w.field('applicant_name', F.applicant_name, c.delegatee.name + '(' + FIRM.name + ')', '청구인 성명');
      w.field('applicant_rrn', F.applicant_rrn, c.delegatee.rrn, '청구인 주민등록번호');
      w.field('applicant_address', F.applicant_address, c.delegatee.address, '청구인 주소');
      w.field('applicant_phone', F.applicant_phone, c.delegatee.phone, '청구인 전화번호');
      w.field('applicant_fax', F.applicant_fax, c.delegatee.fax, '청구인 팩스번호');
      w.field('applicant_email', F.applicant_email, c.delegatee.email, '청구인 전자우편주소');
      drawContent(w, F.content, c.content, c.layout);
      [['open', o.open], ['receive', o.receive], ['fee', o.fee]].forEach(function(g){
        if (!g[1]) return;
        var hit = spec.checks[g[0]].filter(function(x){ return x.label === g[1]; })[0];
        if (!hit) throw FoiError("'" + g[1] + "' 선택지를 서식에서 찾지 못해 생성을 중단했어요.");
        w.check(hit.center, hit.size);
      });
      if (o.open === '기타') w.field('open_etc', F.open_etc, o.openEtc, '공개 방법 기타');
      if (o.receive === '기타') w.field('receive_etc', F.receive_etc, o.receiveEtc, '수령 방법 기타');
      if (o.fee === '감면 대상임') w.field('fee_reason', F.fee_reason, o.feeReason, '감면 사유');
      w.field('date_y', F.date_y, d.y, '작성일(년)'); w.field('date_m', F.date_m, d.m, '작성일(월)'); w.field('date_d', F.date_d, d.d, '작성일(일)');
      w.field('sign_name', F.sign_name, spaced(c.delegatee.name), '청구인 서명란 성명');
      w.field('head', F.head, c.recipient.head, '제출기관장 명칭');
    },
    poa: function(w, F, c){
      var d = ymd(c.date);
      w.field('date_y', F.date_y, d.y, '위임장 작성일(년)'); w.field('date_m', F.date_m, d.m, '위임장 작성일(월)'); w.field('date_d', F.date_d, d.d, '위임장 작성일(일)');
      w.field('dg_name', F.dg_name, spaced(c.delegator.name), '위임장 위임자 성명');
      w.field('dg_rrn', F.dg_rrn, c.delegator.rrn, '위임장 위임자 주민번호');
      w.field('dg_address', F.dg_address, c.delegator.address, '위임장 위임자 주소');
      w.field('dg_phone', F.dg_phone, c.delegator.phone, '위임장 위임자 연락처');
    },
    foi_poa: function(w, F, c){
      var d = ymd(c.date);
      w.field('dg_name', F.dg_name, c.delegator.name, '정보공개 위임장 위임인 성명');
      w.field('dg_rrn', F.dg_rrn, c.delegator.rrn, '정보공개 위임장 위임인 주민등록번호');
      w.field('dg_address', F.dg_address, c.delegator.address, '정보공개 위임장 위임인 주소');
      w.field('de_name', F.de_name, c.delegatee.name, '정보공개 위임장 수임인 성명');
      w.field('de_rrn', F.de_rrn, c.delegatee.rrn, '정보공개 위임장 수임인 주민등록번호');
      w.field('de_address', F.de_address, c.delegatee.address, '정보공개 위임장 수임인 주소');
      w.field('relation', F.relation, c.options.relation, '위임인과의 관계');
      drawContent(w, F.content, c.content, c.layout);   // 청구서와 같은 c.content · c.layout
      w.field('date_y', F.date_y, d.y, '정보공개 위임장 작성일(년)'); w.field('date_m', F.date_m, d.m, '정보공개 위임장 작성일(월)'); w.field('date_d', F.date_d, d.d, '정보공개 위임장 작성일(일)');
      w.field('dg_sign_name', F.dg_sign_name, spaced(c.delegator.name), '정보공개 위임장 위임인 서명란 성명');
    }
  };

  /** 서식 1장 만들기 → { bytes, written, seals } */
  async function buildForm(key, c){
    var PL = PDFLib, spec = assets.specs.forms[key];
    var doc = await PL.PDFDocument.load(assets.templates[key], { updateMetadata: false });
    doc.registerFontkit(fontkit);
    var fonts = {};
    for (var n in assets.fonts) fonts[n] = await doc.embedFont(assets.fonts[n], { subset: true });
    var page = doc.getPages()[0], H = page.getHeight();
    var w = new Writer(doc, page, fonts, H, TRACKING[key]); w.two = TWO_LINE[key];
    FILL[key](w, spec.fields, c, spec);
    var seals = [];
    for (var sk in spec.seals){
      var slot = spec.seals[sk], img = c.seals[slot.signer];
      if (!img) throw FoiError("'" + spec.title + "' 막도장을 만들지 못했어요.");
      // 4대보험과 같은 크기: 높이 = slot.size(40.82pt), 너비 = 높이 × 도장 비율
      var emb = await doc.embedPng(img.png), ih = slot.size, iw = slot.size * img.ratio;
      page.drawImage(emb, { x: slot.center[0] - iw / 2, y: H - slot.center[1] - ih / 2, width: iw, height: ih });
      seals.push({ slot: sk, signer: slot.signer });
    }
    var bytes = await doc.save({ useObjectStreams: false });
    await verify(bytes, spec, w.written, H);
    return { key: key, title: spec.title, bytes: bytes, written: w.written, seals: seals };
  }

  /** 만든 PDF 를 다시 읽어 칸마다 써 넣은 글자와 같은지 확인(다르면 내보내지 않음). */
  async function readChars(bytes, H){
    await TAEUI.pdfLibs();
    var pdf = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    var page = await pdf.getPage(1), tc = await page.getTextContent(), list = [];
    tc.items.forEach(function(it){
      var s = it.str || ''; if (!s) return;
      var arr = Array.from(s), x = it.transform[4], base = H - it.transform[5], wd = it.width;
      arr.forEach(function(ch, i){ if (ch.trim()) list.push({ cx: x + wd * (i + 0.5) / arr.length, base: base, left: x + wd * i / arr.length, ch: ch }); });
    });
    pdf.destroy();
    return list;
  }
  function textIn(chars, r){
    var found = chars.filter(function(c){ return r[0] <= c.cx && c.cx < r[2] && r[1] <= c.base - 1 && c.base - 1 < r[3] + 1; });
    found.sort(function(a, b){ return a.base - b.base || a.left - b.left; });
    var lines = [];
    found.forEach(function(c){
      if (lines.length && Math.abs(c.base - lines[lines.length - 1].base) < 2) lines[lines.length - 1].cs.push(c);
      else lines.push({ base: c.base, cs: [c] });
    });
    return lines.map(function(l){ return l.cs.sort(function(a, b){ return a.left - b.left; }).map(function(c){ return c.ch; }).join(''); }).join('');
  }
  var squash = function(s){ return String(s).replace(/\s/g, ''); };
  async function verify(bytes, spec, written, H){
    var chars = await readChars(bytes, H);
    written.forEach(function(wr){
      if (squash(textIn(chars, wr.rect)) !== squash(wr.text))
        throw FoiError(spec.title + "의 '" + wr.label + "' 내용이 입력과 달라 생성을 중단했어요. 관리자에게 문의해 주세요.");
    });
  }

  // ===== 신분증 쪽 (4대보험 청구 assets/forms.js buildBundle 의 신분증 쪽과 같은 크기·여백·배치) =====
  var ID_A4 = [595, 842], ID_MARGIN = 36;
  var ID_ROLES = ['delegator', 'delegatee'];
  var ID_TITLE = { delegator: '위임자 신분증', delegatee: '수임자 신분증' };
  /** im = TaeForms.cleanImage 결과 { type, bytes, w, h } + rot(0·90·180·270, 시계 방향).
   *  원본 그림을 다시 압축하지 않고 그대로 넣고, 회전은 PDF 에 그릴 때만 돌림(화질 그대로). 비율 유지·잘림 없이 가운데. */
  async function buildIdPage(role, im){
    await TAEUI.pdfLibs();
    var PL = PDFLib, out = await PL.PDFDocument.create({ updateMetadata: false });
    var emb = im.type === 'png' ? await out.embedPng(im.bytes) : await out.embedJpg(im.bytes);
    var rot = (((im.rot || 0) % 360) + 360) % 360;
    if ([0, 90, 180, 270].indexOf(rot) < 0) throw FoiError('신분증 회전 값이 올바르지 않아요. 신분증을 다시 올려 주세요.');
    var iw = emb.width, ih = emb.height, side = rot % 180 !== 0;
    var vw = side ? ih : iw, vh = side ? iw : ih;                     // 돌린 뒤 보이는 가로·세로
    var page = out.addPage(ID_A4), bw = ID_A4[0] - 2 * ID_MARGIN, bh = ID_A4[1] - 2 * ID_MARGIN;
    var sc = Math.min(bw / vw, bh / vh), w = vw * sc, h = vh * sc;
    var bx = ID_MARGIN + (bw - w) / 2, by = ID_A4[1] - (ID_MARGIN + (bh - h) / 2) - h;   // 보이는 상자의 왼쪽 아래
    var W = iw * sc, H = ih * sc, at;
    if (rot === 0) at = { x: bx, y: by, r: 0 };
    else if (rot === 90) at = { x: bx, y: by + W, r: -90 };            // pdf-lib 각도는 반시계 방향
    else if (rot === 180) at = { x: bx + W, y: by + H, r: 180 };
    else at = { x: bx + H, y: by, r: 90 };
    page.drawImage(emb, { x: at.x, y: at.y, width: W, height: H, rotate: PL.degrees(at.r) });
    return { key: 'id_' + role, role: role, title: ID_TITLE[role], bytes: await out.save({ useObjectStreams: false }),
             box: [bx, by, bx + w, by + h], pixels: [iw, ih], rot: rot, written: [], seals: [] };
  }

  // ===== 합치기 =====
  async function merge(parts){   // parts: [{ bytes, caption }]
    await TAEUI.pdfLibs();
    var PL = PDFLib, out = await PL.PDFDocument.create({ updateMetadata: false }), captions = [];
    for (var i = 0; i < parts.length; i++){
      var src = await PL.PDFDocument.load(parts[i].bytes, { updateMetadata: false });
      var pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(function(pg, n){ out.addPage(pg); captions.push(parts[i].captions ? parts[i].captions[n] : parts[i].caption); });
    }
    return { bytes: await out.save({ useObjectStreams: false }), captions: captions };
  }

  function safeName(s){ return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, '').slice(0, 40); }

  /**
   * 청구 건 전체 만들기.
   * input = { date, delegator, delegatee, options, ids:{ delegator, delegatee }, requests:[{ type, title, body, recipients:[recipient] }] }
   * → { dispatches:[{ id, type, title, recipient, content, docs:{fax_cover,claim,poa,foi_poa,id_delegator,id_delegatee}, merged, fileName, complete, missing }],
   *     all, allFileName, missing }   신분증이 빠지면 merged·all 은 null(서류별 PDF 만)
   */
  async function buildCase(input){
    await load();
    var order = assets.specs.order, ds = input.date.replace(/-/g, ''), dgName = safeName(input.delegator.name);
    var dispatches = [], poaCache = null, multiType = input.requests.length > 1;
    // 막도장: 4대보험 청구시스템과 같은 생성기(TaeForms.makeStamp — 모양·색·글꼴·크기 같음)로 성명에서 만듦.
    // 청구서 = 수임자, 위임장·정보공개 위임장 = 위임자(같은 도장). 미리보기·다운로드·병합·팩스용 모두 이 PDF 하나를 씀.
    var stampCache = {};
    var seals = { delegator: await TaeForms.makeStamp(input.delegator.name, '위임자', stampCache),
                  delegatee: await TaeForms.makeStamp(input.delegatee.name, '수임자', stampCache) };
    // 신분증 쪽: 청구 건마다 1번만 만들어 모든 유형·수신처가 같은 쪽을 씀
    var ids = input.ids || {}, idDocs = {}, missing = [];
    for (var q = 0; q < ID_ROLES.length; q++){
      var role = ID_ROLES[q];
      if (ids[role]) idDocs[role] = await buildIdPage(role, ids[role]); else missing.push(ID_TITLE[role]);
    }
    var complete = !missing.length;
    for (var t = 0; t < input.requests.length; t++){
      var rq = input.requests[t];
      if (!rq.recipients.length) throw FoiError("'" + rq.title + "' 의 수신기관을 1곳 이상 입력해 주세요.");
      // 청구 내용 객체 1개 → 청구서·정보공개 위임장이 함께 참조
      var content = { type: rq.type, title: rq.title, delegatorName: input.delegator.name, delegatorRrn: input.delegator.rrn, body: rq.body };
      var layout = layoutContent(content);
      for (var r = 0; r < rq.recipients.length; r++){
        var recipient = rq.recipients[r];
        var c = { date: input.date, delegator: input.delegator, delegatee: input.delegatee, options: input.options,
                  seals: seals, recipient: recipient, content: content, layout: layout };
        var docs = {};
        for (var i = 0; i < order.length; i++){
          var k = order[i];
          if (k === 'poa' && poaCache) { docs[k] = poaCache; continue; }   // 위임장은 유형·수신처와 상관없이 같은 내용
          docs[k] = await buildForm(k, c);
          if (k === 'poa') poaCache = docs[k];
        }
        ID_ROLES.forEach(function(role){ if (idDocs[role]) docs['id_' + role] = idDocs[role]; });
        // 통합 PDF(다운로드·나중 팩스용 같은 파일): 서류 4개 → 위임자 신분증 → 수임자 신분증. 신분증이 빠지면 만들지 않음
        var merged = complete ? await merge(order.concat(ID_ROLES.map(function(r){ return 'id_' + r; })).map(function(k){
          return { bytes: docs[k].bytes, caption: rq.title + ' · ' + docs[k].title }; })) : null;
        var base = '정보공개청구_' + safeName(rq.title) + '_' + dgName + '_' + ds;
        if (rq.recipients.length > 1) base += '_' + safeName(String(recipient.name || '').replace(/^근로복지공단\s*/, '') + (recipient.dept || ''));   // 예: _안동지사재활보상1부 (1부·2부 구분)
        // 발송 단위(유형 × 수신처 1곳): 이 4쪽 PDF 는 이 수신처의 팩스번호로만 보냄(다른 유형·수신처 번호와 섞지 않음)
        var dispatch = {
          id: rq.type + ':' + recipient.id, type: rq.type, title: rq.title,
          delegator: input.delegator, delegatee: input.delegatee,   // 위임자·수임자(모든 발송 단위가 같은 객체)
          recipient: recipient,            // 표지의 '팩스'와 나중 팩스 발송 번호가 같은 이 객체를 씀
          content: content, docs: docs, merged: merged, fileName: base + '.pdf', baseName: base,
          complete: complete, missing: missing,   // 신분증이 다 있어야 통합 PDF·팩스 가능
          sendable: !!recipient.verified && complete,  // 관리자가 검증한 수신처 + 신분증 모두 있을 때만 나중에 하나팩스로 보낼 수 있음
          fax_job: null, status: '대기', result: null
        };
        // 실제 발송 번호 = 표지에 찍은 번호(같은 recipient.fax 를 읽기만 함 — 따로 적어 두지 않음)
        Object.defineProperty(dispatch, 'to_fax', { enumerable: true, get: function(){ return this.recipient.fax; } });
        dispatches.push(dispatch);
      }
    }
    var all = !complete ? null : dispatches.length > 1 ? await merge(dispatches.map(function(d){ return { bytes: d.merged.bytes, captions: d.merged.captions }; })) : dispatches[0].merged;
    return { dispatches: dispatches, all: all, missing: missing, complete: complete, allFileName: '정보공개청구_' + (multiType ? '전체' : safeName(input.requests[0].title)) + '_' + dgName + '_' + ds + (dispatches.length > 1 ? '_병합' : '') + '.pdf' };
  }

  window.TaeFoiForms = { load: load, buildCase: buildCase, fmtFax: fmtFax, firm: FIRM, idTitle: ID_TITLE, idRoles: ID_ROLES,
                         _specs: function(){ return assets && assets.specs; }, _internals: { layoutContent: layoutContent, wrapLine: wrapLine } };
})();
