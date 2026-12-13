"""정보공개 청구 빈 양식 만들기 — 원본 4개(FAX 표지, 정보공개 청구서, 위임장, 정보공개 위임장)에서
변경 대상 글자와 개인 서명·인장을 PDF 안에서 완전히 지우고, 칸 좌표를 assets/foi/specs.json 으로 내보냄.

    python tools/build_foi_templates.py <원본폴더> assets/foi
      원본폴더: 1_fax.pdf 2_claim.pdf 3_poa.pdf 4_foipoa.pdf  (실제 개인정보가 있으니 저장소에 넣지 마세요)

지우는 방법
  - 글자: 실제 '지우기(redaction)'로 내용 스트림에서 글자를 없앰(흰 상자로 가리지 않음).
          표 선·테두리·이미지는 건드리지 않도록 설정.
  - 인장 이미지: 이미지 자체를 삭제하고, 저장할 때 쓰지 않는 객체를 모두 정리(garbage=4).
  - 글꼴: 남은 글자에 쓰는 글리프만 남기도록 다시 줄임(지운 이름·번호의 글리프가 남지 않게).
  - 메타데이터(작성자 등)와 XMP 메타데이터 삭제.
이 파일에는 개인정보를 적지 않습니다. 지울 곳은 칸 이름(예: '○ 수    신 :')과 위치로 찾습니다.
"""
import json, os, re, sys, hashlib
import pymupdf

SRC, OUT = sys.argv[1], sys.argv[2]
FILES = {'fax_cover': '1_fax.pdf', 'claim': '2_claim.pdf', 'poa': '3_poa.pdf', 'foi_poa': '4_foipoa.pdf'}
OUT_NAMES = {'fax_cover': 'foi_fax_cover.pdf', 'claim': 'foi_claim.pdf', 'poa': 'foi_poa.pdf', 'foi_poa': 'foi_disclosure_poa.pdf'}
TITLES = {'fax_cover': 'FAX 표지', 'claim': '정보공개 청구서', 'poa': '위임장', 'foi_poa': '정보공개 위임장'}

r1 = lambda v: round(v, 2)


def spans(page):
    out = []
    for b in page.get_text('rawdict')['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            for s in l['spans']:
                chars = s['chars']
                text = ''.join(c['c'] for c in chars)
                out.append({'text': text, 'chars': chars, 'bbox': s['bbox'], 'size': s['size'], 'font': s['font'],
                            'origin': s['origin']})
    return out


def find(sp, pred, what):
    hit = [s for s in sp if pred(s)]
    if len(hit) != 1:
        raise SystemExit('찾지 못함(%d): %s' % (len(hit), what))
    return hit[0]


class Form:
    def __init__(self, key):
        self.key = key
        self.doc = pymupdf.open(os.path.join(SRC, FILES[key]))
        self.page = self.doc[0]
        self.sp = spans(self.page)
        self.cut = []          # 지울 글자 상자
        self.fields = {}
        self.checks = {}
        self.seals = {}

    # 글자 단위로 지울 곳 등록
    def cut_chars(self, chars):
        for c in chars:
            if c['c'].strip():
                x0, y0, x1, y1 = c['bbox']
                self.cut.append(pymupdf.Rect(x0 + 0.2, y0 + 0.5, x1 - 0.2, y1 - 0.5))

    def cut_span(self, s):
        self.cut_chars(s['chars'])

    def after(self, s, sep):
        """span 안에서 sep 다음 글자들(값) — 값의 시작 x 와 글자 목록"""
        t = s['text']
        i = t.index(sep) + len(sep)
        return s['chars'][i:]

    def field(self, name, rect, s, font, align='left', **kw):
        f = {'rect': [r1(v) for v in rect], 'size': r1(s['size']), 'baseline': r1(s['origin'][1]), 'font': font, 'align': align}
        f.update(kw)
        self.fields[name] = f

    def apply(self):
        for r in self.cut:
            self.page.add_redact_annot(r, fill=False)
        self.page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                                   text=pymupdf.PDF_REDACT_TEXT_REMOVE)
        for r in getattr(self, 'lines', []):
            n = len(self.page.get_drawings())
            self.page.add_redact_annot(r, fill=False)
            self.page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
                                       text=pymupdf.PDF_REDACT_TEXT_NONE)
            if len(self.page.get_drawings()) != n - 1:
                raise SystemExit('밑줄 지우기 확인 실패')


def value_field(F, label_pred, what, name, x1, font, cut=True, **kw):
    s = find(F.sp, label_pred, what)
    val = F.after(s, ': ') if ' : ' in s['text'] or ': ' in s['text'] else None
    if val is None:
        raise SystemExit('값 위치 없음: ' + what)
    if cut:
        F.cut_chars(val)
    x0 = val[0]['bbox'][0] if val else s['bbox'][2]
    F.field(name, [x0, s['bbox'][1], x1, s['bbox'][3]], s, font, **kw)
    return s


def date_fields(F, s, prefix, font, **kw):
    """'2026 년 12 월 8 일' 의 숫자만 지우고, 년·월·일 글자 앞에 오른쪽 맞춤 칸을 만듦"""
    chars = s['chars']
    F.cut_chars([c for c in chars if c['c'].isdigit()])
    units = [c for c in chars if c['c'] in '년월일']
    if [u['c'] for u in units] != ['년', '월', '일']:
        raise SystemExit('날짜 형식 확인 실패: ' + F.key)
    left = s['bbox'][0]
    for u, k in zip(units, ['y', 'm', 'd']):
        # 숫자 칸 끝이 단위 글자와 살짝 겹치는 경우(예: 342.8 > 342.7)도 포함하도록 왼쪽 끝으로 판단
        digits = [c for c in chars if c['c'].isdigit() and c['bbox'][0] < u['bbox'][0] and c['bbox'][0] >= left]
        gap = max(0.0, u['bbox'][0] - digits[-1]['bbox'][2]) if digits else 2.5
        F.field(prefix + k, [left, s['bbox'][1], u['bbox'][0] - gap, s['bbox'][3]], s, font, align='right', **kw)
        left = u['bbox'][2]


# 막도장 크기·비율 = 4대보험 청구시스템의 '(서명 또는 인)' 날인칸과 같음(assets/forms/specs.json seal_slots.size, forms.js STAMP.widthRatio)
STAMP_SIZE, STAMP_RATIO = 40.82, 0.75


def seal_from_image(F, name, signer, xref_pred, mark, right=None, bottom=None):
    """샘플의 인장 이미지는 지우고, 막도장 자리는 '(서명 또는 인)'·'(인)' 의 '인' 글자 가운데로 정함
    (4대보험과 같은 방식). right/bottom: 표 선·다른 칸에 닿지 않게 도장 가장자리 한계."""
    infos = F.page.get_image_info(xrefs=True)
    hit = [i for i in infos if xref_pred(i)]
    if len(hit) != 1:
        raise SystemExit('인장 이미지 확인 실패: ' + F.key)
    ms = find(F.sp, lambda s: s['text'].strip() == mark and hit[0]['bbox'][1] - 30 < s['bbox'][1] < hit[0]['bbox'][3] + 30, mark)
    ch = [c for c in ms['chars'] if c['c'] == '인'][-1]['bbox']
    cx, cy = (ch[0] + ch[2]) / 2, (ch[1] + ch[3]) / 2
    if right is not None:
        cx = min(cx, right - STAMP_SIZE * STAMP_RATIO / 2)
    if bottom is not None:
        cy = min(cy, bottom - STAMP_SIZE / 2)
    F.seals[name] = {'signer': signer, 'center': [r1(cx), r1(cy)], 'size': STAMP_SIZE, 'mark': [r1(v) for v in ms['bbox']]}
    xref = hit[0]['xref']
    smask = F.doc.xref_get_key(xref, 'SMask')
    F.page.delete_image(xref)
    return xref, smask


def content_block(F, x0, x1, top, bottom):
    """청구 내용 칸: 안의 글자를 모두 지우고 원본 배치(머리줄·목록·맺음말)를 기록"""
    inside = [s for s in F.sp if s['bbox'][1] >= top and s['bbox'][3] <= bottom and s['bbox'][0] >= x0 - 2 and s['bbox'][0] < x1]
    for s in inside:
        F.cut_span(s)
    head = [s for s in inside if s['text'].strip() and abs(s['size'] - 10) < 0.3 and s['bbox'][1] < top + 20]
    body = [s for s in inside if abs(s['size'] - 11) < 0.3]
    tail = [s for s in inside if abs(s['size'] - 10) < 0.3 and s['bbox'][1] > top + 120]
    if not head or len(body) < 2 or len(tail) != 1:
        raise SystemExit('청구 내용 칸 확인 실패: ' + F.key)
    body.sort(key=lambda s: s['origin'][1])
    F.fields['content'] = {
        'rect': [r1(x0), r1(top), r1(x1), r1(bottom)],
        'head': {'x': r1(head[0]['bbox'][0]), 'baseline': r1(head[0]['origin'][1]), 'size': 10.0},
        'body': {'x': r1(body[0]['bbox'][0]), 'baseline': r1(body[0]['origin'][1]), 'size': 11.0,
                 'pitch': r1((body[-1]['origin'][1] - body[0]['origin'][1]) / (len(body) - 1))},
        'tail': {'x': r1(tail[0]['bbox'][0]), 'gap': r1(tail[0]['origin'][1] - body[-1]['origin'][1]), 'size': 10.0},
        'font': 'sans'}


def build():
    os.makedirs(OUT, exist_ok=True)
    specs = {'version': 1, 'page': [595, 841], 'forms': {}, 'order': ['fax_cover', 'claim', 'poa', 'foi_poa']}

    # ===== 1. FAX 표지 =====
    F = Form('fax_cover')
    tel = find(F.sp, lambda s: s['text'].strip().startswith('TEL'), 'TEL')
    fax = find(F.sp, lambda s: s['text'].strip().startswith('FAX'), 'FAX')
    for s, name in ((tel, 'tel'), (fax, 'sender_fax')):
        F.cut_span(s)
        F.field(name, [89, s['bbox'][1], 506, s['bbox'][3]], s, 'sans', align='center', center=r1((s['bbox'][0] + s['bbox'][2]) / 2))
    for lab, name in (('수    신', 'to'), ('팩    스', 'to_fax'), ('일    자', 'date'), ('제    목', 'subject')):
        value_field(F, lambda s, lab=lab: lab in s['text'] and '○' in s['text'], lab, name, 505, 'serif')
    who = find(F.sp, lambda s: s['text'].strip().startswith('담당'), '담당')
    F.cut_span(who)
    F.field('contact', [89, who['bbox'][1], 506, who['bbox'][3]], who, 'serif', align='center', center=297.5)
    F.apply()
    yield F

    # ===== 2. 정보공개 청구서 =====
    F = Form('claim')
    lab = find(F.sp, lambda s: s['text'].startswith('성명(법인'), '청구인 성명 칸')
    nm = find(F.sp, lambda s: abs(s['bbox'][0] - lab['bbox'][0]) < 1 and 0 < s['bbox'][1] - lab['bbox'][1] < 16, '청구인 성명 값')
    F.cut_span(nm); F.field('applicant_name', [nm['bbox'][0], nm['bbox'][1], 366, nm['bbox'][3]], nm, 'sans')
    lab = find(F.sp, lambda s: s['text'].startswith('주민등록(여권'), '주민번호 칸')
    rr = find(F.sp, lambda s: abs(s['bbox'][0] - lab['bbox'][0]) < 1 and 0 < s['bbox'][1] - lab['bbox'][1] < 16, '주민번호 값')
    F.cut_span(rr); F.field('applicant_rrn', [rr['bbox'][0], rr['bbox'][1], 533, rr['bbox'][3]], rr, 'sans')
    lab = find(F.sp, lambda s: s['text'].startswith('주소(소재지)'), '주소 칸')
    ad = sorted([s for s in F.sp if abs(s['bbox'][0] - lab['bbox'][0]) < 1 and 0 < s['bbox'][1] - lab['bbox'][1] < 32], key=lambda s: s['bbox'][1])
    if len(ad) != 2:
        raise SystemExit('청구인 주소 2줄 확인 실패')
    for s in ad:
        F.cut_span(s)
    F.field('applicant_address', [ad[0]['bbox'][0], ad[0]['bbox'][1], 366, ad[1]['bbox'][3]], ad[0], 'sans',
            maxLines=2, pitch=r1(ad[1]['origin'][1] - ad[0]['origin'][1]))
    for lab_t, name, x1 in (('전화번호 ', 'applicant_phone', 245), ('팩스번호 ', 'applicant_fax', 366)):
        s = find(F.sp, lambda s, t=lab_t: s['text'].startswith(t), lab_t)
        val = s['chars'][len(lab_t):]
        F.cut_chars(val)
        F.field(name, [val[0]['bbox'][0], s['bbox'][1], x1, s['bbox'][3]], s, 'sans', minSize=6)
    lab = find(F.sp, lambda s: s['text'].startswith('전자우편주소'), '전자우편 칸')
    em = find(F.sp, lambda s: abs(s['bbox'][1] - lab['bbox'][1]) < 1 and s['bbox'][0] > lab['bbox'][0] + 20, '전자우편 값')
    F.cut_span(em); F.field('applicant_email', [em['bbox'][0], em['bbox'][1], 534, em['bbox'][3]], em, 'sans', minSize=5.5)
    # 원래 전자우편 주소에 붙어 있던 밑줄(그 주소 폭과 같은 선)도 지움 — 표 선은 상자에 다 들어가지 않으므로 그대로 남음
    F.lines = [pymupdf.Rect(em['bbox'][0] - 1, em['bbox'][3] - 1, em['bbox'][2] + 1, em['bbox'][3] + 1.5)]
    cl = find(F.sp, lambda s: s['text'].strip() == '청구 내용', '청구 내용 칸')
    pub = find(F.sp, lambda s: s['text'].strip() == '공개 방법', '공개 방법 칸')
    content_block(F, 122, 534, 178, pub['bbox'][1] - 3)
    # 체크 칸 [ ] — √ 를 지우고 칸 가운데 좌표를 기록
    groups = {'공개 방법': 'open', '수령 방법': 'receive'}
    for lab_t, g in groups.items():
        row = find(F.sp, lambda s, t=lab_t: s['text'].strip() == t, lab_t)
        opts = sorted([s for s in F.sp if s['text'].startswith('[') and abs(s['bbox'][1] - row['bbox'][1]) < 3], key=lambda s: s['bbox'][0])
        F.checks[g] = []
        for s in opts:
            ch = s['chars']; close = s['text'].index(']')
            F.cut_chars([c for c in ch[:close] if c['c'] == '√'])
            label = s['text'][close + 1:].strip()
            F.checks[g].append({'label': label, 'center': [r1((ch[0]['bbox'][2] + ch[close]['bbox'][0]) / 2), r1(s['origin'][1] - s['size'] * 0.36)],
                                'size': r1(s['size'])})
        paren = find(F.sp, lambda s: s['text'].startswith('(') and abs(s['bbox'][1] - row['bbox'][1]) < 3, lab_t + ' 기타 괄호')
        F.field(g + '_etc', [paren['chars'][0]['bbox'][2] + 1, paren['bbox'][1], paren['chars'][-1]['bbox'][0] - 1, paren['bbox'][3]], paren, 'sans', align='center', minSize=5)
    fee = sorted([s for s in F.sp if s['text'].startswith('[') and ('감면 대상' in s['text'])], key=lambda s: s['bbox'][0])
    F.checks['fee'] = []
    for s in fee:
        ch = s['chars']; close = s['text'].index(']')
        F.cut_chars([c for c in ch[:close] if c['c'] == '√'])
        F.checks['fee'].append({'label': s['text'][close + 1:].strip(), 'center': [r1((ch[0]['bbox'][2] + ch[close]['bbox'][0]) / 2), r1(s['origin'][1] - s['size'] * 0.36)], 'size': r1(s['size'])})
    value_field(F, lambda s: s['text'].startswith('감면 사유 :'), '감면 사유', 'fee_reason', 533, 'sans')
    dt = find(F.sp, lambda s: '년' in s['text'] and '월' in s['text'] and s['bbox'][1] > 480 and s['bbox'][1] < 520, '작성일')
    date_fields(F, dt, 'date_', 'sans')
    sg = find(F.sp, lambda s: s['text'].startswith('공인노무사'), '청구인 서명')
    val = sg['chars'][len('공인노무사 '):]
    F.cut_chars(val)
    F.field('sign_name', [val[0]['bbox'][0], sg['bbox'][1], 478, sg['bbox'][3]], sg, 'sans', spaced=True)
    seal_from_image(F, 'agent_seal', 'delegatee', lambda i: i['bbox'][1] > 480 and i['bbox'][1] < 560, '(서명 또는 인)', right=535, bottom=559)   # 표 오른쪽 선·제출기관 줄 위
    gw = find(F.sp, lambda s: s['text'].strip() == '귀하' and s['bbox'][1] > 540 and s['bbox'][1] < 580, '귀하')
    hd = find(F.sp, lambda s: abs(s['bbox'][1] - gw['bbox'][1]) < 4 and s['bbox'][2] <= gw['bbox'][0] + 1 and s['size'] > 12, '제출기관장')
    F.cut_span(hd); F.cut_span(gw)
    F.field('head', [hd['bbox'][0], hd['bbox'][1], 533, hd['bbox'][3]], hd, 'sans', minSize=8,
            suffix={'text': '귀하', 'size': r1(gw['size']), 'gap': r1(gw['bbox'][0] - hd['chars'][-2]['bbox'][2]) if len(hd['chars']) > 1 else 2})
    F.apply()
    yield F

    # ===== 3. 위임장 =====
    F = Form('poa')
    dt = find(F.sp, lambda s: '년' in s['text'] and '월' in s['text'] and '일' in s['text'] and s['bbox'][1] > 590, '작성일')
    date_fields(F, dt, 'date_', 'serif', bold=True)
    s = value_field(F, lambda s: s['text'].strip().startswith('-성'), '성명', 'dg_name', 355, 'serif', bold=True, spaced=True)
    value_field(F, lambda s: s['text'].strip().startswith('-주민번호'), '주민번호', 'dg_rrn', 520, 'serif', bold=True, minSize=8)
    value_field(F, lambda s: s['text'].strip().startswith('-주    소'), '주소', 'dg_address', 522, 'serif', bold=True, minSize=7)
    value_field(F, lambda s: s['text'].strip().startswith('-연 락 처'), '연락처', 'dg_phone', 520, 'serif', bold=True, minSize=8)
    seal_from_image(F, 'client_seal', 'delegator', lambda i: i['bbox'][1] > 640, '(인)')
    F.apply()
    yield F

    # ===== 4. 정보공개 위임장 =====
    F = Form('foi_poa')
    def below(label_pred, what, dy=22):
        lab = find(F.sp, label_pred, what)
        return find(F.sp, lambda s: abs(s['bbox'][0] - lab['bbox'][0]) < 1 and 0 < s['bbox'][1] - lab['bbox'][1] < dy and abs(s['size'] - 9) < 0.3, what + ' 값')
    names = sorted([s for s in F.sp if s['text'] == '성명' or s['text'].startswith('성명')], key=lambda s: s['bbox'][1])
    rrns = sorted([s for s in F.sp if s['text'].startswith('주민등록번호')], key=lambda s: s['bbox'][1])
    addrs = sorted([s for s in F.sp if s['text'] == '주소'], key=lambda s: s['bbox'][1])
    if len(names) != 2 or len(rrns) != 2 or len(addrs) != 2:
        raise SystemExit('정보공개 위임장 칸 확인 실패')
    for who, i in (('dg', 0), ('de', 1)):
        for lab, name, x1 in ((names[i], who + '_name', 350), (rrns[i], who + '_rrn', 533), (addrs[i], who + '_address', 533)):
            v = find(F.sp, lambda s, lab=lab: abs(s['bbox'][0] - lab['bbox'][0]) < 1 and 0 < s['bbox'][1] - lab['bbox'][1] < 22 and abs(s['size'] - 9) < 0.3, name)
            F.cut_span(v); F.field(name, [v['bbox'][0], v['bbox'][1], x1, v['bbox'][3]], v, 'sans', minSize=5.5)
    rel = below(lambda s: s['text'].startswith('위임인과의 관계'), '관계')
    F.cut_span(rel); F.field('relation', [rel['bbox'][0], rel['bbox'][1], 533, rel['bbox'][3]], rel, 'sans', minSize=6)
    info = find(F.sp, lambda s: s['text'].strip() == '정보 내용', '정보 내용 칸')
    law = find(F.sp, lambda s: '시행령' in s['text'] and s['bbox'][1] > 440, '맺음 문구')
    content_block(F, 123, 534, 280, law['bbox'][1] - 18)
    dt = find(F.sp, lambda s: '년' in s['text'] and '월' in s['text'] and '일' in s['text'] and s['bbox'][1] > 520, '작성일')
    date_fields(F, dt, 'date_', 'sans')
    sg = find(F.sp, lambda s: s['text'].startswith('위임인') and s['bbox'][1] > 560, '위임인 서명')
    val = [c for c in sg['chars'][3:] if c['c'].strip()]
    F.cut_chars(val)
    F.field('dg_sign_name', [val[0]['bbox'][0], sg['bbox'][1], 445, sg['bbox'][3]], sg, 'sans', spaced=True)
    seal_from_image(F, 'client_seal', 'delegator', lambda i: i['bbox'][1] > 540, '(서명 또는 인)', right=511)   # 아래 표 선 오른쪽 끝
    F.apply()
    yield F


def scrub_fonts(doc):
    """남은 글자에 쓰는 글리프만 남김: 내장 글꼴(FontFile2)과 글자 대응표(ToUnicode)를 함께 줄임.
    (지운 이름·번호의 글자 모양과 유니코드 대응이 PDF 안에 남지 않게)"""
    import io, re
    from fontTools.ttLib import TTFont
    from fontTools import subset
    page = doc[0]
    used = {}
    for sp in page.get_texttrace():
        used.setdefault(sp['font'], set()).update(c[1] for c in sp['chars'])
    for f in page.get_fonts(full=True):
        xref, ext, typ, base = f[0], f[1], f[2], f[3]
        if typ != 'Type0':
            continue
        name = base.split('+')[-1]
        gids = set(used.get(name, set())) | {0}
        desc = int(doc.xref_get_key(xref, 'DescendantFonts')[1].strip('[] ').split()[0])
        if doc.xref_get_key(desc, 'CIDToGIDMap')[1] not in ('null', '/Identity'):
            raise SystemExit('CIDToGIDMap 확인 필요: ' + base)
        fd = int(doc.xref_get_key(desc, 'FontDescriptor')[1].split()[0])
        ff = int(doc.xref_get_key(fd, 'FontFile2')[1].split()[0])
        tt = TTFont(io.BytesIO(doc.xref_stream(ff)))
        order = tt.getGlyphOrder()
        opt = subset.Options(); opt.retain_gids = True; opt.notdef_outline = True; opt.name_IDs = []; opt.layout_features = []
        opt.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'cmap', 'post', 'name']
        sub = subset.Subsetter(opt); sub.populate(glyphs=[order[g] for g in sorted(gids) if g < len(order)]); sub.subset(tt)
        out = io.BytesIO(); tt.save(out); doc.update_stream(ff, out.getvalue())
        tu = doc.xref_get_key(xref, 'ToUnicode')
        if tu[0] == 'xref':
            tux = int(tu[1].split()[0]); cmap = doc.xref_stream(tux).decode('latin-1')
            keep = {}
            for blk in re.findall(r'beginbfchar(.*?)endbfchar', cmap, re.S):
                for a, b in re.findall(r'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>', blk):
                    if int(a, 16) in gids:
                        keep[int(a, 16)] = b
            for blk in re.findall(r'beginbfrange(.*?)endbfrange', cmap, re.S):
                for a, z, rest in re.findall(r'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]+>)', blk):
                    lo, hi = int(a, 16), int(z, 16)
                    dsts = re.findall(r'<([0-9A-Fa-f]+)>', rest)
                    for k in range(lo, hi + 1):
                        if k not in gids:
                            continue
                        if rest.startswith('['):
                            keep[k] = dsts[k - lo]
                        else:
                            v = int(dsts[0], 16) + k - lo
                            keep[k] = ('%0' + str(len(dsts[0])) + 'X') % v
            keep = sorted(('%04X' % k, v) for k, v in keep.items())
            head = cmap.split('begincodespacerange')[0] + 'begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
            body = ''.join('%d beginbfchar\n%s\nendbfchar\n' % (len(keep[i:i + 100]), '\n'.join('<%s> <%s>' % kv for kv in keep[i:i + 100])) for i in range(0, len(keep), 100))
            doc.update_stream(tux, (head + body + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n').encode('latin-1'))


def finish(F, specs):
    doc = F.doc
    doc.set_metadata({})
    doc.del_xml_metadata()
    scrub_fonts(doc)
    path = os.path.join(OUT, OUT_NAMES[F.key])
    doc.save(path, garbage=4, deflate=True, clean=True, no_new_id=True)
    data = open(path, 'rb').read()
    specs['forms'][F.key] = {'file': OUT_NAMES[F.key], 'title': TITLES[F.key], 'sha256': hashlib.sha256(data).hexdigest(),
                             'fields': F.fields, 'checks': F.checks, 'seals': F.seals}


if __name__ == '__main__':
    specs = {'version': 1, 'page': [595, 841], 'order': ['fax_cover', 'claim', 'poa', 'foi_poa'], 'forms': {}}
    for F in build():
        finish(F, specs)
    json.dump(specs, open(os.path.join(OUT, 'specs.json'), 'w'), ensure_ascii=False, indent=1)
    print('ok', list(specs['forms']))
