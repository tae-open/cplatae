/* 직종별 사실관계확인서 PDF — pdf-lib 로 표·줄바꿈·쪽나눔·체크박스·작업사진을 직접 그림.
 *
 * 한글 원본(assets/factsheet/jobs.json 의 sourceFile)은 저장소에 없음(예시 이름 등이 들어 있어서).
 * 원본의 제목·안내문·1~5번 항목·표·작업사진 순서를 그대로 따라 새로 그리고, 원본의 파란 글씨는 모두 검정으로 씀.
 * 단순 좌표 덮어쓰기가 아니라 글자 길이에 맞춰 줄바꿈·행 높이·쪽나눔을 계산함(긴 내용도 잘리지 않음).
 * 체크박스는 글꼴 기호가 아니라 선으로 그림(☑ 글자가 없는 글꼴에서도 보이게).
 *
 * TaeFactsheetPdf.build(input, job, { draft }) → { bytes, pages, warnings }
 *   draft: true 면 모든 쪽에 '검토용' 표시(최종 확인 전 미리보기). 최종 PDF 는 draft: false.
 * 입력값은 이 함수 안에서만 쓰고 저장·전송·콘솔 출력하지 않음.
 */
(function(){
  'use strict';
  var APP_V = (document.querySelector('meta[name="app-version"]') || {}).content || '';
  var withV = function(u){ return APP_V ? u + '?v=' + APP_V : u; };
  var PW = 595.28, PH = 841.89, ML = 46, MR = 46, MT = 44, MB = 44, CW = PW - ML - MR;
  var PAD = 3.2, LINE = 1.42;                    // 칸 안쪽 여백(pt), 줄 간격(글자 크기 배수)
  var BODY = 9, SMALL = 8.4, LABEL = 9;          // 글자 크기(pt)
  var GREY = [0.86, 0.86, 0.86], LIGHT = [0.94, 0.94, 0.94];
  // 원본 한글 문서에만 있는 글자 → 글꼴에 있는 같은 뜻의 글자
  var MAP = { '･': '·', '㎠': 'cm²', '❷': '②', '❸': '③', '☞': '▶', '∼': '~', '►': '▶', '√': '✓' };

  var res = null;
  async function bytesOf(url, what){
    var r = await fetch(withV(url));
    if (!r.ok) throw new Error((what || '파일') + '을(를) 불러오지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.');
    return new Uint8Array(await r.arrayBuffer());
  }
  var loading = null;
  function load(){
    if (res) return Promise.resolve(res);
    if (!loading) loading = loadNow().finally(function(){ loading = null; });
    return loading;
  }
  async function loadNow(){
    var libs = TAEUI.pdfLibs();
    var both = await Promise.all([TAEUI.assetBytes(withV('assets/NotoSansKR-Regular.ttf')), bytesOf('assets/factsheet/comwel-logo.png', '공단 로고')]);
    var font = both[0], logo = both[1];
    await libs;
    res = { font: font, fk: fontkit.create(font), logo: logo, photos: {} };
    return res;
  }
  async function photo(file){
    if (!res.photos[file]) res.photos[file] = await bytesOf('assets/factsheet/' + file, '작업사진');
    return res.photos[file];
  }

  // ===== 글자 측정·줄바꿈 =====
  function Engine(doc, font){
    this.doc = doc; this.font = font; this.pages = []; this.cache = {}; this.missing = {};
    this.newPage();
  }
  Engine.prototype.newPage = function(){
    this.page = this.doc.addPage([PW, PH]); this.pages.push(this.page); this.y = PH - MT;
  };
  Engine.prototype.clean = function(s){
    var self = this;
    s = String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u{F0000}-\u{10FFFF}]/gu, '-');
    return Array.from(s).map(function(ch){
      if (MAP[ch]) return MAP[ch];
      if (ch === '\n' || ch === ' ') return ch;
      if (!res.fk.hasGlyphForCodePoint(ch.codePointAt(0))) { self.missing[ch] = true; return '?'; }
      return ch;
    }).join('');
  };
  Engine.prototype.cw = function(ch, size){
    var k = ch;
    if (this.cache[k] === undefined) this.cache[k] = this.font.widthOfTextAtSize(ch, 1000) / 1000;
    return this.cache[k] * size;
  };
  Engine.prototype.tw = function(s, size){ var w = 0; for (var ch of s) w += this.cw(ch, size); return w; };

  /* 흐름 글: tokens = [문자열 | {t, bold} | {box: true/false}] → 줄 목록.
   * hang: 문단이 '- ', '① ', '1. ' 등으로 시작하면 다음 줄부터 그만큼 들여씀 */
  Engine.prototype.flow = function(tokens, maxW, size, hang){
    var self = this, paras = [[]], boxW = size * 0.82 + size * 0.42;
    tokens.forEach(function(tk){
      if (tk == null) return;
      if (typeof tk === 'string') tk = { t: tk };
      if (tk.box !== undefined) { paras[paras.length - 1].push({ box: !!tk.box, w: boxW }); return; }
      var s = self.clean(tk.t), re = /\n| |[A-Za-z0-9]+|./gu, m;
      while ((m = re.exec(s))) {
        if (m[0] === '\n') { paras.push([]); continue; }
        paras[paras.length - 1].push({ t: m[0], bold: !!tk.bold, w: self.tw(m[0], size), sp: m[0] === ' ' });
      }
    });
    var lines = [];
    paras.forEach(function(units){
      var indent = 0;
      if (hang) {
        var head = units.slice(0, 8).map(function(u){ return u.t || ''; }).join('');
        var mm = /^((?:[-·•※▶]|[①-⑮]|\d{1,2}[.)])\s*)/.exec(head);
        if (mm) indent = Math.min(self.tw(mm[1], size), maxW * 0.3);
      }
      var cur = [], x = 0, first = true;
      function push(){ lines.push({ items: cur }); cur = []; x = indent; first = false; }
      units.forEach(function(u){
        if (u.sp && !cur.length && !first) return;                 // 이어지는 줄 첫머리 공백은 버림
        if (x + u.w > maxW + 0.01 && cur.length) { push(); if (u.sp) return; }
        if (u.t && u.w > maxW - x + 0.01) {                         // 한 단어가 칸보다 길면 글자 단위로
          for (var ch of u.t) { var w = self.cw(ch, size); if (x + w > maxW + 0.01 && cur.length) push(); cur.push({ t: ch, bold: u.bold, x: x, w: w }); x += w; }
          return;
        }
        cur.push(u.box !== undefined ? { box: u.box, x: x, w: u.w } : { t: u.t, bold: u.bold, x: x, w: u.w });
        x += u.w;
      });
      lines.push({ items: cur });
    });
    lines.forEach(function(l){ while (l.items.length && l.items[l.items.length - 1].t === ' ') l.items.pop(); var last = l.items[l.items.length - 1]; l.w = last ? last.x + last.w : 0; });
    return lines;
  };
  Engine.prototype.drawLines = function(lines, x, yTop, size, w, align){
    var page = this.page, font = this.font, lh = size * LINE;
    lines.forEach(function(l, i){
      var base = yTop - i * lh - size * 1.02;
      var off = align === 'center' ? (w - l.w) / 2 : align === 'right' ? (w - l.w) : 0;
      // 이어 붙은 글자는 한 번에 그림
      var run = '', runX = 0, runBold = false;
      function flush(){
        if (!run) return;
        page.drawText(run, { x: x + off + runX, y: base, size: size, font: font, color: PDFLib.rgb(0, 0, 0) });
        if (runBold) page.drawText(run, { x: x + off + runX + size * 0.035, y: base, size: size, font: font, color: PDFLib.rgb(0, 0, 0) });
        run = '';
      }
      l.items.forEach(function(it){
        if (it.box !== undefined) {
          flush();
          var s = size * 0.82, bx = x + off + it.x + size * 0.16, by = base - size * 0.1;
          page.drawRectangle({ x: bx, y: by, width: s, height: s, borderColor: PDFLib.rgb(0, 0, 0), borderWidth: 0.6 });
          if (it.box) {
            page.drawLine({ start: { x: bx + s * 0.18, y: by + s * 0.52 }, end: { x: bx + s * 0.42, y: by + s * 0.2 }, thickness: 1.1, color: PDFLib.rgb(0, 0, 0) });
            page.drawLine({ start: { x: bx + s * 0.42, y: by + s * 0.2 }, end: { x: bx + s * 0.86, y: by + s * 0.9 }, thickness: 1.1, color: PDFLib.rgb(0, 0, 0) });
          }
          return;
        }
        if (run && (it.bold !== runBold)) flush();
        if (!run) { runX = it.x; runBold = it.bold; }
        run += it.t;
      });
      flush();
    });
  };
  Engine.prototype.para = function(tokens, opt){
    opt = opt || {};
    var size = opt.size || BODY, x = ML + (opt.indent || 0), w = CW - (opt.indent || 0);
    var lines = this.flow(Array.isArray(tokens) ? tokens : [tokens], w, size, opt.hang !== false);
    var lh = size * LINE, i = 0;
    while (i < lines.length) {
      var fit = Math.floor((this.y - MB) / lh);
      if (fit < 1) { this.newPage(); continue; }
      var part = lines.slice(i, i + fit);
      this.drawLines(part, x, this.y, size, w, opt.align);
      this.y -= part.length * lh; i += part.length;
    }
    this.y -= (opt.after == null ? 4 : opt.after);
  };
  Engine.prototype.gap = function(h){ this.y -= h; };
  Engine.prototype.ensure = function(h){ if (this.y - h < MB) this.newPage(); };

  /* 표: cols = 열 너비 비율, rows = [{ cells: [{ c: 내용, span, fill, align, v, size, bold }], minH }]
   * 내용 c: 문자열 | tokens 배열 | { photos: [{ img, w, h }] } | { draw: fn(page, x, y, w, h) }
   * opt.keep: 표 전체가 한 쪽에 들어가면 쪼개지 않음(작업별 표 등) */
  Engine.prototype.measureRow = function(cols, row){
    var self = this, ci = 0, h = row.minH || 0;
    row._cells = row.cells.map(function(cell){
      var span = cell.span || 1, w = 0;
      for (var k = 0; k < span; k++) w += cols[ci + k];
      var x = cols.slice(0, ci).reduce(function(a, b){ return a + b; }, 0);
      ci += span;
      var m = { cell: cell, x: x, w: w, size: cell.size || BODY };
      if (cell.c && (cell.c.photos || cell.c.draw)) m.h = cell.minH || 0;
      else {
        var tokens = Array.isArray(cell.c) ? cell.c : [{ t: cell.c == null ? '' : String(cell.c), bold: cell.bold }];
        m.lines = self.flow(tokens, w - PAD * 2, m.size, cell.hang !== false);
        m.h = m.lines.length * m.size * LINE + PAD * 2 + 1;
      }
      h = Math.max(h, m.h, cell.minH || 0);
      return m;
    });
    return h;
  };
  Engine.prototype.drawRow = function(row, h, partLines){
    var self = this, page = this.page, top = this.y;
    row._cells.forEach(function(m, idx){
      var cell = m.cell, x = ML + m.x;
      if (cell.fill) page.drawRectangle({ x: x, y: top - h, width: m.w, height: h, color: PDFLib.rgb.apply(null, cell.fill) });
      page.drawRectangle({ x: x, y: top - h, width: m.w, height: h, borderColor: PDFLib.rgb(0, 0, 0), borderWidth: 0.6 });
      if (cell.c && cell.c.draw) { cell.c.draw(page, x, top, m.w, h); return; }
      if (cell.c && cell.c.photos) { self.drawPhotos(cell.c.photos, x, top, m.w, h); return; }
      var lines = partLines ? partLines[idx] : m.lines;
      var th = lines.length * m.size * LINE;
      var v = cell.v || 'middle';
      var yTop = v === 'top' ? top - PAD : top - (h - th) / 2;
      self.drawLines(lines, x + PAD, yTop, m.size, m.w - PAD * 2, cell.align);
    });
  };
  Engine.prototype.drawPhotos = function(list, x, top, w, h){
    var page = this.page, n = list.length; if (!n) return;
    var gap = 6, bw = (w - PAD * 2 - gap * (n - 1)) / n, bh = h - PAD * 2;
    list.forEach(function(p, i){
      var r = Math.min(bw / p.w, bh / p.h), dw = p.w * r, dh = p.h * r;
      var bx = x + PAD + i * (bw + gap) + (bw - dw) / 2, by = top - PAD - (bh - dh) / 2 - dh;
      page.drawImage(p.img, { x: bx, y: by, width: dw, height: dh });
    });
  };
  Engine.prototype.table = function(cols, rows, opt){
    opt = opt || {};
    var self = this, total = cols.reduce(function(a, b){ return a + b; }, 0);
    var widths = cols.map(function(c){ return c / total * CW; });
    var heights = rows.map(function(r){ return self.measureRow(widths, r); });
    var sum = heights.reduce(function(a, b){ return a + b; }, 0), body = PH - MT - MB;
    if (opt.keep && sum <= body && this.y - sum < MB) this.newPage();
    rows.forEach(function(row, i){
      var h = heights[i];
      // 다음 줄과 붙여야 하는 줄(머리글 등)은 같이 넘김
      var need = h + (row.keepNext && heights[i + 1] ? Math.min(heights[i + 1], 60) : 0);
      if (self.y - need < MB && self.y < PH - MT - 1) self.newPage();
      if (h <= self.y - MB + 0.01) { self.drawRow(row, h); self.y -= h; return; }
      // 한 쪽보다 긴 줄: 글을 줄 단위로 나눠 여러 쪽에 이어 그림(내용을 자르지 않음)
      var rest = row._cells.map(function(m){ return m.lines ? m.lines.slice() : null; });
      while (rest.some(function(l){ return l && l.length; })) {
        var avail = self.y - MB;
        if (avail < 40) { self.newPage(); continue; }
        var part = row._cells.map(function(m, k){
          if (!rest[k]) return [];
          var fit = Math.max(1, Math.floor((avail - PAD * 2 - 1) / (m.size * LINE)));
          return rest[k].splice(0, fit);
        });
        var ph = Math.max.apply(null, part.map(function(l, k){ return l.length * row._cells[k].size * LINE + PAD * 2 + 1; }));
        if (!rest.some(function(l){ return l && l.length; })) ph = Math.max(ph, row.minH || 0);
        ph = Math.min(ph, avail);
        var saved = row._cells.map(function(m){ return m.cell.v; });
        row._cells.forEach(function(m){ m.cell.v = 'top'; });
        self.drawRow(row, ph, part);
        row._cells.forEach(function(m, k){ m.cell.v = saved[k]; });
        self.y -= ph;
        if (rest.some(function(l){ return l && l.length; })) self.newPage();
      }
    });
    this.y -= (opt.after == null ? 8 : opt.after);
  };

  // ===== 서식 내용 =====
  function v(s, blank){ s = s == null ? '' : String(s).trim(); return s || ' '.repeat(blank || 6); }
  function box(on){ return { box: !!on }; }
  function opts(sel, list, sep){   // 선택지 목록 → [□, '라벨', ' ', □, …]
    var out = [];
    list.forEach(function(o, i){ out.push(box(Array.isArray(sel) ? sel.indexOf(o) >= 0 : sel === o), o + (i < list.length - 1 ? (sep == null ? '  ' : sep) : '')); });
    return out;
  }
  function num(s){ var d = String(s || '').replace(/[^\d]/g, ''); return d ? Number(d).toLocaleString('ko-KR') : ''; }
  function ymdK(d){ var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? m[1] + '. ' + (+m[2]) + '. ' + (+m[3]) + '.' : ''; }
  function L(text, extra){ return Object.assign({ c: text, align: 'center', fill: LIGHT, size: LABEL }, extra || {}); }
  function C(c, extra){ return Object.assign({ c: c }, extra || {}); }

  async function build(input, job, options){
    options = options || {};
    await load();
    var doc = await PDFLib.PDFDocument.create();
    doc.registerFontkit(fontkit);
    var font = await doc.embedFont(res.font, { subset: true });
    var E = new Engine(doc, font);
    var d = input, vi = d.victim || {}, wr = d.writer || {}, st = d.site || {}, bs = d.basic || {}, wk = d.work || {};
    var title = '사실관계 확인서 (' + job.sourceTitle.replace(/^사실관계\s*확인서\s*\(|\)$/g, '') + ')';
    doc.setTitle(title); doc.setProducer('노무법인 태 통합 업무시스템'); doc.setCreator('노무법인 태 통합 업무시스템');

    // ── 머리: 근로복지공단 로고 + 제목 ──
    var logo = await doc.embedPng(res.logo);
    E.table([1], [
      { cells: [C({ draw: function(page, x, top, w, h){
        var lw = 13, lh = lw * logo.height / logo.width, tw = E.tw('근로복지공단', 9);
        page.drawImage(logo, { x: x + w - tw - lw - 12, y: top - h / 2 - lh / 2, width: lw, height: lh });
        page.drawText('근로복지공단', { x: x + w - tw - 6, y: top - h / 2 - 3.2, size: 9, font: font, color: PDFLib.rgb(0, 0, 0) });
      } }, { minH: 22 })] },
      { cells: [C(title, { align: 'center', fill: GREY, size: 16, minH: 36 })] },
      { cells: [C('', { minH: 12 })] }
    ], { after: 14 });

    // ── 재해자·작성자 인적사항 ──
    var rel = wr.relation || '';
    var relTokens = [box(rel === '본인'), '본인  ', box(rel === '대리인'), '대리인(자격 : ' + v(rel === '대리인' ? wr.relationDetail : '', 6) + ')  ',
      box(rel === '가족'), '가족(관계 : ' + v(rel === '가족' ? wr.relationDetail : '', 4) + ')  ', box(rel === '동료근로자'), '동료근로자  ',
      box(rel === '기타'), '기타(' + v(rel === '기타' ? wr.relationDetail : '', 8) + ')\n',
      box(rel === '사업장'), '사업장(작성자가 사업장인 경우 날인)\n', '사업장명  ' + v(rel === '사업장' ? wr.relationDetail : '', 12) + '  (직인)'];
    E.table([16, 34, 16, 34], [
      { cells: [L('재해자(신청인) 인적사항', { span: 2 }), L('작성자 인적사항', { span: 2, fill: GREY })], keepNext: true },
      { cells: [L('성    명'), C(v(vi.name)), L('성    명'), C([v(wr.name, 10), '   (서명)'])], minH: 24 },
      { cells: [L('생년월일'), C(ymdK(vi.birth)), L('작성일자'), C(ymdK(wr.date))], minH: 24 },
      { cells: [L('재해일자'), C(ymdK(vi.injuryDate)), L('연 락 처'), C('(휴대폰) ' + v(wr.mobile, 4) + '\n(기타) ' + v(wr.otherPhone, 4), { size: SMALL })], minH: 28 },
      { cells: [L('사업장명'), C(v(vi.company)), L('관    계'), C(relTokens, { size: SMALL })] }
    ], { after: 10 });

    E.para('위 작성자는 재해자(신청인이 작성할 경우 ‘신청인’) ' + (vi.name ? vi.name + '이(가)' : '○○○이') + ' 귀 공단 ' + ((d.branch || '').trim() || '○○지사') +
      '에 제출한 요양(유족)급여신청서와 관련하여 산업재해보상보험법상 ‘업무상재해 판단에 관한 사항’에 대한 확인을 요청하여 질문 사항에 임의 기재합니다.', { size: 10, after: 10, hang: false });

    E.table([1], [{ cells: [C(['<업무처리절차>\n\n', '① 요양급여신청서 접수\n', { t: '② 사실관계 및 업무내용 확인 등 기본조사 ( ▶ 현재 진행 단계 )', bold: true }, '\n',
      { t: '③ 신체부담요인 조사 ( ▶ 현재 진행 단계 )', bold: true }, '\n', '④ 재해조사서 작성\n', '⑤ 업무상질병판정위원회 심의\n', '⑥ 최종 결정'], { size: SMALL, v: 'top', hang: false })] }], { after: 10, keep: true });

    E.table([1], [{ cells: [C('(작성방법) 물음 중 해당사항이 없는 경우 기재하지 않아도 무방하나, 관련 있는 부분은 구체적으로 작성해 주시기 바랍니다. 기재 사항이 많을 경우 별지 사용 가능함을 알려드리며, 작성 시 어려운 부분이 있을 경우 아래의 담당자에게 연락주시면 자세하게 설명해드리도록 하겠습니다.\n' +
      '▶ 아울러, 이 사실관계 확인서는 기본사항 확인을 위한 것이므로 향후 추가 조사나 자료 제출 등이 필요할 수 있음을 알려드립니다.\n' +
      '담당자 :                    , 전화번호 :                    , 팩스번호 :                    ', { fill: LIGHT, size: SMALL, hang: false })] }], { after: 12, keep: true });

    // ── 1. 근무사업장 정보 ──
    E.ensure(120); E.para({ t: '1. 근무사업장 정보', bold: true }, { size: 11, after: 4 });
    E.table([16, 34, 16, 34], [
      { cells: [L('사업장명\n(공사명)'), C(v(st.name)), L('현장주소지'), C(v(st.address))], minH: 26 },
      { cells: [L('채용일자'), C(ymdK(st.hireDate)), L('퇴사일자'), C(st.employed ? '재직 중' : ymdK(st.leaveDate))], minH: 22 },
      { cells: [L('종사상지위'), C(opts(st.status, ['상용', '임시', '일용', '근로자아님'])), L('고용형태'), C(opts(st.empType, ['정규직', '비정규직']))], minH: 22 },
      { cells: [L('직    종'), C(v(st.job)), L('일당'), C((num(st.wage) || '              ') + ' 원', { align: 'right' })], minH: 22 }
    ]);

    // ── 2. 검사 등 기초확인사항 ──
    E.ensure(160); E.para({ t: '2. 검사 등 기초확인사항', bold: true }, { size: 11, after: 4 });
    var YN = ['유', '무'];
    function yn(label, val){ return [label + '('].concat(opts(val, YN, ' '), [')   ']); }
    E.table([15, 85], [
      { cells: [L('기초\n질환'), C([].concat(yn('고혈압', bs.hypertension), ['혈압치료('], opts(bs.bpTreat, ['미복용', '부정기복용', '정기복용'], ' '), [')\n'],
        yn('고지혈증', bs.lipid), yn('당뇨', bs.diabetes), ['당뇨치료('], opts(bs.dmTreat, ['미복용', '약물복용', '인슐린'], ' '), [')\n'],
        yn('결핵', bs.tb), yn('간염', bs.hepatitis), yn('상병관련가족력', bs.family), ['\n기타·특이사항(과거병력, 사고이력 등): ' + v(bs.etc, 10)]), { v: 'top' })] },
      { cells: [L('신체'), C(['신장( ' + v(bs.height, 4) + ' cm)   체중( ' + v(bs.weight, 4) + ' kg)   비만도( '].concat(opts(bs.obesity, ['정상', '경도', '중등도', '고도'], ' '), [')']))], minH: 22 },
      { cells: [L('흡연\n음주'), C([].concat(['현재흡연('], opts(bs.smoke, YN, ' '), [') (1일 ' + v(bs.packs, 3) + ' 갑) (흡연기간 ' + v(bs.smokeYears, 3) + ' 년)   과거흡연( ' + v(bs.quitYear, 4) + ' 년도 이후 금연)\n음주('],
        opts(bs.drink, YN, ' '), [') (1주 ' + v(bs.drinkPerWeek, 3) + ' 회) (음주기간 ' + v(bs.drinkYears, 3) + ' 년) (1회 소주기준 ' + v(bs.soju, 3) + ' 병) (1회 맥주기준 ' + v(bs.beer, 3) + ' 병)']), { v: 'top' })] },
      { cells: [L('사고이력'), C('교통사고: ( ' + v(bs.traffic, 6) + ' 년도), 산업재해: ( ' + v(bs.industrial, 6) + ' 년도)\n기타종류: ( ' + v(bs.accidentEtc, 14) + ' ) 사고발생년도: ( ' + v(bs.accidentYear, 6) + ' 년도)')] },
      { cells: [L('운동 및\n취미생활'), C(['구기종목: ' + v(bs.ballSports, 10) + '\n기타종목: ' + v(bs.otherSports, 10) + '\n우세(dominant)손: '].concat(opts(bs.hand, ['좌', '우'], '  ')))] }
    ]);

    // ── 3. 재해유형별 업무 내용 ──
    E.ensure(140); E.para({ t: '3. 재해유형별 업무 내용', bold: true }, { size: 11, after: 2 });
    E.para({ t: '가. 근로내용', bold: true }, { size: 10, after: 4 });
    var shiftSub = ['12시간 교대근무', '24시간 교대근무', '규칙적교대근무', '불규칙적 교대근무'];
    E.table([15, 85], [
      { cells: [L('통상근무시간'), C('1일평균( ' + v(wk.hoursDay, 3) + ' )시간, 1주평균( ' + v(wk.daysWeek, 3) + ' )일, 1주평균( ' + v(wk.hoursWeek, 3) + ' )시간,\n기타: ( ' + v(wk.hoursEtc, 30) + ' )')] },
      { cells: [L('휴게시간'), C('점심시간( ' + v(wk.lunch, 3) + ' )분, /저녁시간( ' + v(wk.dinner, 3) + ' )분/휴식시간: 1일( ' + v(wk.restCount, 2) + ' )회, 1회( ' + v(wk.restMin, 3) + ' )분')], minH: 22 },
      { cells: [L('근무내용'), C([String(wk.desc == null ? job.referenceJobDescription : wk.desc), '\n\n근무내용 동의 ', box(wk.agree === '동의'), ' / 미동의 ', box(wk.agree === '미동의'),
        ' _미동의시 업무내용 작성: ' + (wk.agree === '미동의' ? (wk.disagreeText || '') : '')], { v: 'top' })], minH: 60 },
      { cells: [L('근로형태'), C([box(wk.shift === '고정주간근무'), ' 고정주간근무   ', box(wk.shift === '고정저녁/야간근무'), ' 고정저녁/야간근무\n',
        box(wk.shift === '교대근무'), ' 교대근무('].concat(opts(wk.shift === '교대근무' ? (wk.shiftKinds || []) : [], shiftSub, ' '), [')']))] },
      { cells: [L('하루 휴식'), C([box(!!wk.meal), ' 식사시간(충분한 식사와 휴식이 ', box(wk.meal === '가능'), ' 가능 / ', box(wk.meal === '불가능'), ' 불가능)\n',
        box(!!wk.breakSet), ' 정해진 휴게시간( ', box(wk.breakSet === '있음'), ' 있음( ' + v(wk.breakSet === '있음' ? wk.breakMin : '', 3) + ' 분) / ', box(wk.breakSet === '없음'), ' 없음)\n',
        box(!!wk.breakKeep), ' 휴게시간(정해진 시간을 ', box(wk.breakKeep === '준수'), ' 준수 / ', box(wk.breakKeep === '미준수'), ' 미준수)'])] },
      { cells: [L('직무\n자율성'), C(AUTONOMY.reduce(function(a, o, i){ return a.concat([box((wk.autonomy || []).indexOf(o) >= 0), ' ' + o + (i < AUTONOMY.length - 1 ? '\n' : '')]); }, []))] }
    ]);

    // 나. 직력
    E.ensure(120); E.para({ t: '나. 4대보험 등 공적자료상 확인되는 직력', bold: true }, { size: 10, after: 4 });
    var car = d.career || {};
    function careerTable(head, list, keys, min){
      var rows = [{ cells: head.map(function(h){ return L(h, { size: SMALL }); }), keepNext: true }];
      var n = Math.max(min, list.length);
      for (var i = 0; i < n; i++) {
        var r = list[i] || {};
        rows.push({ cells: [C(String(i + 1), { align: 'center', size: SMALL })].concat(keys.map(function(k){
          var val = r[k] == null ? '' : String(r[k]);
          if (/date$/i.test(k)) val = val.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1-$2-$3');
          return C(val, { size: SMALL, align: k === 'duty' || k === 'company' ? 'left' : 'center' });
        })), minH: 19 });
      }
      E.table([7, 13, 26, 15, 15, 24], rows);
    }
    E.para('① 상용직(노동보험 취업및영업확인 다운로드 자료 입력 후 송부)', { size: SMALL, after: 3 });
    careerTable(['연번', '구분', '사업장명', '취득일자', '상실일자', '담당업무(작성)'], car.regular || [], ['kind', 'company', 'fromDate', 'toDate', 'duty'], 4);
    E.para('② 일용직(노동보험 취업및영업확인 다운로드 자료 입력 후 송부)', { size: SMALL, after: 3 });
    careerTable(['순번', '구분', '사업장명', '근로연월', '근무일수', '담당업무(작성)'], car.daily || [], ['kind', 'company', 'month', 'days', 'duty'], 6);
    E.para('③ 상기 내용 외 근무 이력이 있다면 아래 칸에 작성', { size: SMALL, after: 3 });
    careerTable(['순번', '구분', '사업장명', '근로시작년월일', '근무종료년월일', '담당업무(작성)'], car.other || [], ['kind', 'company', 'fromDate', 'toDate', 'duty'], 6);

    // ── 4. 작업내용 조사 ──
    E.ensure(200); E.para({ t: '4. 작업내용 조사', bold: true }, { size: 11, after: 2 });
    E.para({ t: '가. 작업 공정별 작업내용', bold: true }, { size: 10, after: 4 });
    for (var ti = 0; ti < job.tasks.length; ti++) {
      var t = job.tasks[ti], ts = (d.tasks || {})[t.id] || {}, on = ts.performed !== false;
      var imgs = [];
      for (var pi = 0; pi < t.photos.length; pi++) {
        var p = t.photos[pi];
        imgs.push({ img: await doc.embedJpg(await photo(p.file)), w: p.w, h: p.h });
      }
      var freq = ts.frequency || 'regular';
      E.table([17, 41.5, 41.5], [
        { cells: [L('작 업 명'), C('작업 ' + t.order + ' : ( ' + t.name + ' ) 작업', { span: 2 })], minH: 24, keepNext: true },
        { cells: [L('작업사진'), C({ photos: imgs }, { span: 2, minH: imgs.length ? 128 : 30 })] },
        { cells: [L('작업설명'), C('(작업설명)\n' + t.referenceDescription, { span: 2, v: 'top' })], minH: 60 },
        { cells: [L('작업내용\n확인\n(신청인 작성)'), C(['1. 상기 작업 수행 여부: ', box(on), '수행 / ', box(!on), '미수행\n2. 수행하였으나 작업내용 다른 경우 작성: ' + (ts.diff || '')], { span: 2, v: 'top' })], minH: 64 },
        { cells: [L('작업빈도\n(신청인 작성)'), C([box(on && freq === 'regular'), ' 상시 작업\n', box(on && freq === 'intermittent'), ' 간헐 작업 [1주 ( ' + v(on && freq === 'intermittent' ? ts.perWeek : '', 3) + ' )회 정도 수행]'], { span: 2 })], minH: 34 },
        { cells: [L('작업시간\n(신청인 작성)'), C('1일중 해당 작업 수행 시간\n( ' + v(on ? ts.hours : '', 4) + ' )시간', { align: 'center' }), C('1일중 전체 작업 시간에서 차지하는 비율\n( ' + v(on ? ts.ratio : '', 4) + ' )%', { align: 'center' })], minH: 34 }
      ], { keep: true, after: 12 });
    }

    // 나. 추가 확인 사항 — 원본 질문·선택지를 그대로(답은 입력한 것만)
    var aq = d.extra || {};
    var qTokens = [];
    String(job.additionalQuestionsReference || '').split('\n').forEach(function(line, li){
      var parts = line.split('□');
      parts.forEach(function(seg, k){
        if (k > 0) qTokens.push(box(((aq.boxes || {})[li] || {})[k - 1]));
        qTokens.push(seg);
      });
      var ans = ((aq.answers || {})[li] || '').trim();
      if (ans) qTokens.push(/[:：]\s*$/.test(line) ? ' ' + ans : '\n   ' + ans);
      qTokens.push('\n');
    });
    E.ensure(80); E.para({ t: '나. 추가 확인 사항', bold: true }, { size: 10, after: 4 });
    E.table([1], [{ cells: [C(qTokens, { v: 'top' })], minH: 60 }]);

    // ── 5. 작성내용 확인 ──
    var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(wr.date || '');
    E.ensure(150); E.para({ t: '5. 작성내용 확인', bold: true }, { size: 11, after: 4 });
    E.table([1], [{ cells: [C('신청인(작성자)는 상기 작업내용 및 작업사진을 확인하고\n본인(신청인)이 수행한 업무내용과 비교하여 동일(유사) 등 상세 내용을 작성하였으므로\n현장조사를 대신하여 상기내용 및 사진으로 진행하는 것에 대해 동의합니다.\n\n' +
      (dm ? dm[1] + ' 년   ' + (+dm[2]) + ' 월   ' + (+dm[3]) + ' 일' : '        년        월        일') + '\n\n' +
      '작성자  성명  ' + v(wr.name, 14) + '   ( 인 )', { align: 'center', size: 10, hang: false })], minH: 130 }], { keep: true });

    // ── 별지(선택): 신청 상병·부위 ──
    if (d.annex && d.annex.print && (d.regions || d.diagnosis)) {
      E.newPage();
      E.para({ t: '별지  신청 상병 및 신체 부위 (작성 참고)', bold: true }, { size: 12, after: 6 });
      E.para('※ 노무법인 태 작성 참고자료로, 근로복지공단 서식의 일부가 아니며 업무관련성 판단 결과가 아닙니다. 신체 부위는 「근골격계질병 업무상 질병 조사 및 판정 지침」(2021. 1. 13. 개정) 재해조사시트의 신체부담 요인 부위 구분을 참고했습니다.', { size: SMALL, after: 8 });
      var regRows = (d.regionList || []).map(function(r){ return { cells: [L(r.label), C(r.side || ' ')], minH: 20 }; });
      E.table([25, 75], [{ cells: [L('상병명'), C(v(d.diagnosis, 10))], minH: 22 }].concat(regRows.length ? regRows : [{ cells: [L('신체 부위'), C('선택 안 함')] }]));
      if (d.annex.draft) {
        E.para({ t: '선택 부위 관련 업무내용 (직원 검토·승인한 초안 — 원본 작업설명에서 옮긴 문장)', bold: true }, { size: 10, after: 4 });
        E.table([1], [{ cells: [C(d.annex.draft, { v: 'top', size: SMALL })], minH: 40 }]);
      }
    }

    // 검토용 표시(최종 확인 전)
    if (options.draft) {
      E.pages.forEach(function(page){
        page.drawText('검토용', { x: PW / 2 - 150, y: PH / 2 - 120, size: 110, font: font, color: PDFLib.rgb(0.6, 0.6, 0.6), opacity: 0.18, rotate: PDFLib.degrees(35) });
        var s = '검토용 초안 — 최종 확인 전 (제출용 아님)', w = E.tw(s, 8);
        page.drawRectangle({ x: PW - MR - w - 8, y: PH - 30, width: w + 8, height: 14, borderColor: PDFLib.rgb(0, 0, 0), borderWidth: 0.6, color: PDFLib.rgb(1, 1, 1) });
        page.drawText(s, { x: PW - MR - w - 4, y: PH - 26, size: 8, font: font, color: PDFLib.rgb(0, 0, 0) });
      });
    }
    var bytes = await doc.save();
    var warnings = [];
    var miss = Object.keys(E.missing);
    if (miss.length) warnings.push('글꼴에 없는 글자 ' + miss.length + '개를 ?로 바꿨어요: ' + miss.join(' '));
    return { bytes: bytes, pages: E.pages.length, warnings: warnings };
  }
  var AUTONOMY = ['일시적으로 특정기간동안 수행하는 작업', '간헐적으로 이루어지는 작업', '작업속도와 휴식 등 여유시간 스스로 조절 가능',
    '라인작업은 아니나 정해진 휴식시간 외에는 작업을 해야함', '라인작업이며 정해진 작업속도에 맞추어야 함'];

  function fileName(job, date){
    var nm = String(job.name || '').replace(/\(.*$/, '').replace(/[\\/:*?"<>|\s]/g, '');
    return '사실관계확인서_' + nm + '_' + String(date || '').replace(/-/g, '') + '.pdf';
  }

  window.TaeFactsheetPdf = { build: build, load: load, fileName: fileName, AUTONOMY: AUTONOMY };
})();
