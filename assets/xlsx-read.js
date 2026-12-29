/**
 * 엑셀(.xlsx)·CSV 읽기 — 브라우저 안에서만 처리(파일을 서버나 외부로 보내지 않음)
 *   TaeXlsxRead.read(arrayBuffer) → [{ name: 시트이름, values: [[문자열…]…] }]
 *   TaeXlsxRead.csv(arrayBuffer)  → [{ name: 'CSV', values }]  (UTF-8 아니면 EUC-KR 로 읽음)
 * 날짜 서식 칸은 YYYY-MM-DD, 백분율 서식은 10% 처럼 화면에 보이던 모양으로 바꿉니다.
 * 예전 .xls(97-2003) 형식은 읽지 못해요 → 엑셀에서 「다른 이름으로 저장 → .xlsx」 후 올려 주세요.
 */
(function(){
  'use strict';
  var MAX_ROWS = 20030, MAX_COLS = 80;

  function u16(b, o){ return b[o] | (b[o + 1] << 8); }
  function u32(b, o){ return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  async function inflate(bytes){
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 엑셀 압축 풀기를 지원하지 않아요. 크롬·엣지 최신 버전을 써 주세요.');
    var ds = new DecompressionStream('deflate-raw');
    var out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }
  /** zip 목록(중앙 디렉터리) → { 이름: () => Promise<Uint8Array> } */
  function unzip(buf){
    var b = new Uint8Array(buf), eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 70000); i--) { if (u32(b, i) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error('엑셀(.xlsx) 파일이 아니에요. 예전 .xls 파일이면 엑셀에서 .xlsx 로 다시 저장해 주세요.');
    var n = u16(b, eocd + 10), off = u32(b, eocd + 16), files = {};
    for (var k = 0; k < n; k++) {
      if (u32(b, off) !== 0x02014b50) break;
      var method = u16(b, off + 10), csize = u32(b, off + 20), nlen = u16(b, off + 28), elen = u16(b, off + 30), clen = u16(b, off + 32), loc = u32(b, off + 42);
      var name = new TextDecoder().decode(b.subarray(off + 46, off + 46 + nlen));
      (function(method, csize, loc){
        files[name] = function(){
          var start = loc + 30 + u16(b, loc + 26) + u16(b, loc + 28), data = b.subarray(start, start + csize);
          return method === 0 ? Promise.resolve(data) : method === 8 ? inflate(data) : Promise.reject(new Error('지원하지 않는 압축 형식'));
        };
      })(method, csize, loc);
      off += 46 + nlen + elen + clen;
    }
    return files;
  }
  async function xml(files, name){
    var f = files[name] || files[name.replace(/^\//, '')];
    if (!f) return null;
    var text = new TextDecoder('utf-8').decode(await f());
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('엑셀 파일 내용을 읽지 못했어요(' + name + ').');
    return doc;
  }
  function tags(el, name){ return el ? el.getElementsByTagNameNS('*', name) : []; }
  function attr(el, name){ return el.getAttribute(name) || ''; }
  function relAttr(el){
    for (var i = 0; i < el.attributes.length; i++) { var a = el.attributes[i]; if (a.localName === 'id' && a.prefix) return a.value; }
    return el.getAttribute('r:id') || '';
  }
  function textOf(si){
    // 윗주(rPh) 안의 글자는 빼고 이어 붙임
    var out = '', ts = tags(si, 't');
    for (var i = 0; i < ts.length; i++) { var p = ts[i].parentNode; if (p && p.localName === 'rPh') continue; out += ts[i].textContent; }
    return out;
  }
  var DATE_IDS = { 14:1, 15:1, 16:1, 17:1, 18:2, 19:2, 20:2, 21:2, 22:1, 27:1, 28:1, 29:1, 30:1, 31:1, 32:2, 33:2, 34:2, 35:2, 36:1, 45:2, 46:2, 47:2, 50:1, 51:1, 52:1, 53:1, 54:1, 55:1, 56:1, 57:1, 58:1 };
  function fmtKind(code){
    var c = String(code || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if (/%/.test(c)) return 'pct';
    if (/[yd]/i.test(c)) return 'date';
    if (/h|s/i.test(c) && !/[#0]/.test(c)) return 'time';
    return '';
  }
  function serialDate(v, d1904){
    var ms = Math.round((v - (d1904 ? -1462 : 0) - 25569) * 86400000);
    var d = new Date(ms);
    if (isNaN(d)) return String(v);
    var p = function(n){ return (n < 10 ? '0' : '') + n; };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }
  function num(v){ var n = Number(v); if (!isFinite(n)) return String(v); return String(Math.abs(n) < 1e15 ? Number(n.toPrecision(12)) : n); }
  function colIndex(ref){ var m = /^([A-Z]+)/.exec(ref || ''), n = 0; if (!m) return -1; for (var i = 0; i < m[1].length; i++) n = n * 26 + m[1].charCodeAt(i) - 64; return n - 1; }

  async function read(buf){
    var files = unzip(buf);
    var wb = await xml(files, 'xl/workbook.xml');
    if (!wb) throw new Error('엑셀(.xlsx) 파일이 아니에요.');
    var rels = await xml(files, 'xl/_rels/workbook.xml.rels'), target = {};
    Array.prototype.forEach.call(tags(rels, 'Relationship'), function(r){ target[attr(r, 'Id')] = attr(r, 'Target'); });
    var d1904 = Array.prototype.some.call(tags(wb, 'workbookPr'), function(p){ return /^(1|true)$/.test(attr(p, 'date1904')); });
    var sst = [], ssd = await xml(files, 'xl/sharedStrings.xml');
    Array.prototype.forEach.call(tags(ssd, 'si'), function(si){ sst.push(textOf(si)); });
    var styles = await xml(files, 'xl/styles.xml'), custom = {}, xfKind = [];
    Array.prototype.forEach.call(tags(styles, 'numFmt'), function(f){ custom[attr(f, 'numFmtId')] = attr(f, 'formatCode'); });
    var cellXfs = tags(styles, 'cellXfs')[0];
    if (cellXfs) Array.prototype.forEach.call(cellXfs.childNodes, function(x){
      if (x.localName !== 'xf') return;
      var id = Number(attr(x, 'numFmtId'));
      xfKind.push(custom[id] !== undefined ? fmtKind(custom[id]) : DATE_IDS[id] ? (DATE_IDS[id] === 2 ? 'time' : 'date') : (id === 9 || id === 10) ? 'pct' : '');
    });
    var out = [];
    var sheetEls = tags(wb, 'sheet');
    for (var s = 0; s < sheetEls.length; s++) {
      var el = sheetEls[s], t = target[relAttr(el)] || '';
      var path = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      var doc = await xml(files, path);
      var values = [];
      if (doc) {
        var rows = tags(doc, 'row');
        for (var r = 0; r < rows.length && values.length < MAX_ROWS; r++) {
          var ri = Number(attr(rows[r], 'r')) - 1; if (!(ri >= 0)) ri = values.length;
          if (ri >= MAX_ROWS) break;
          var line = [];
          var cells = rows[r].childNodes;
          for (var c = 0; c < cells.length; c++) {
            var ce = cells[c]; if (ce.localName !== 'c') continue;
            var ci = colIndex(attr(ce, 'r')); if (ci < 0) ci = line.length; if (ci >= MAX_COLS) continue;
            var type = attr(ce, 't'), vEl = tags(ce, 'v')[0], v = vEl ? vEl.textContent : '', text = '';
            if (type === 's') text = sst[Number(v)] || '';
            else if (type === 'inlineStr') text = textOf(tags(ce, 'is')[0] || ce);
            else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
            else if (type === 'str' || type === 'e') text = v;
            else if (v !== '') {
              var kind = xfKind[Number(attr(ce, 's')) || 0] || '';
              text = kind === 'date' ? serialDate(Number(v), d1904) : kind === 'pct' ? num(Number(v) * 100) + '%' : num(v);
            }
            while (line.length < ci) line.push('');
            line[ci] = text;
          }
          while (values.length < ri) values.push([]);
          values[ri] = line;
        }
      }
      var w = values.reduce(function(m, l){ return Math.max(m, l.length); }, 0);
      values = values.map(function(l){ while (l.length < w) l.push(''); return l; });
      out.push({ name: attr(el, 'name'), hidden: attr(el, 'state') === 'hidden', values: values });
    }
    return out;
  }

  function decode(buf){
    var b = new Uint8Array(buf);
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) b = b.subarray(3);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
    catch (e) { return new TextDecoder('euc-kr').decode(b); }
  }
  function parseCsv(text){
    var rows = [], row = [], cell = '', q = false, i = 0, sep = ',';
    var first = text.split(/\r?\n/, 1)[0];
    if ((first.match(/\t/g) || []).length > (first.match(/,/g) || []).length) sep = '\t';
    for (; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text.charAt(i + 1) === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length >= MAX_ROWS) break; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    var w = rows.reduce(function(m, l){ return Math.max(m, l.length); }, 0);
    return rows.map(function(l){ l = l.slice(0, MAX_COLS); while (l.length < Math.min(w, MAX_COLS)) l.push(''); return l; });
  }
  function csv(buf){ return [{ name: 'CSV', values: parseCsv(decode(buf)) }]; }
  function b64ToBuf(s){ var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }

  window.TaeXlsxRead = { read: read, csv: csv, parseCsv: parseCsv, b64ToBuf: b64ToBuf };
})();
