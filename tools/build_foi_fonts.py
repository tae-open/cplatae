import sys
from fontTools.ttLib import TTFont
from fontTools import subset
src,out,mode=sys.argv[1],sys.argv[2],sys.argv[3]
ks=set()
for a in range(0xB0,0xC9):
  for b in range(0xA1,0xFF):
    try: ks.add(bytes([a,b]).decode('euc-kr'))
    except: pass
chars=set(chr(c) for c in range(0x20,0x7f))|ks|set('·ㆍ~○●□■√※「」『』〈〉《》→↓←↑①②③④⑤⑥⑦⑧⑨⑩…‘’“”')|set(chr(c) for c in range(0x3131,0x3164))
opt=subset.Options(); opt.layout_features=[]; opt.drop_tables+=['BASE','STAT','vhea','vmtx','GSUB','GPOS','GDEF','DSIG']
if 'nohint' in mode: opt.hinting=False
opt.notdef_outline=True; opt.name_IDs=['*']
f=TTFont(src); s=subset.Subsetter(opt); s.populate(text=''.join(chars)); s.subset(f)
if 'flags' in mode:
  g=f['glyf']
  for n in f.getGlyphOrder():
    gl=g[n]
    if gl.numberOfContours>0 and hasattr(gl,'flags'):
      gl.flags=bytearray(fl & ~0x40 for fl in gl.flags)   # OVERLAP_SIMPLE 비트 제거
f['glyf'].padding=4   # pdf-lib(fontkit) 부분 글꼴이 짧은 loca 를 쓰므로 글리프 길이를 짝수(4바이트)로
f.save(out)
