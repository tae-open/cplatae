# 빈 양식 검증: 원본에만 있던 단어(=지운 값)가 빈 양식의 글자·내부 스트림·메타데이터에 남지 않았는지
import sys, re, pymupdf
pairs=[('1_fax.pdf','foi_fax_cover.pdf'),('2_claim.pdf','foi_claim.pdf'),('3_poa.pdf','foi_poa.pdf'),('4_foipoa.pdf','foi_disclosure_poa.pdf')]
src,out=sys.argv[1],sys.argv[2]; bad=0
for a,b in pairs:
  A=pymupdf.open(src+'/'+a); B=pymupdf.open(out+'/'+b)
  wa=set(re.findall(r'[0-9A-Za-z가-힣@._-]{2,}',A[0].get_text())); tb=B[0].get_text(); wb=set(re.findall(r'[0-9A-Za-z가-힣@._-]{2,}',tb))
  removed=sorted(w for w in wa-wb if w not in tb and not re.fullmatch(r'\d{1,3}\.?', w))   # 1~3자리 숫자는 바이너리에 우연히 나오므로 제외
  raw=b''
  for x in range(1,B.xref_length()):
    try: raw+=B.xref_object(x).encode('utf-8','ignore')
    except Exception: pass
    try:
      st=B.xref_stream(x)
      if st: raw+=st
    except Exception: pass
  hits=[]
  for w in removed:
    for enc in ('utf-8','utf-16-be'):
      if w.encode(enc) in raw: hits.append((w,enc))
  imgs=[(i[0],i[2],i[3]) for i in B.get_page_images(0)]
  meta={k:v for k,v in B.metadata.items() if v and k not in ('format',)}
  print(b,'removed words:',len(removed),'leftover:',len(hits),'images:',imgs,'meta:',meta, 'xmp:',bool(B.get_xml_metadata()))
  bad+=len(hits)
  if hits: print('   ', [(re.sub(r'\d','9',w),e) for w,e in hits])
print('RESULT', 'OK' if bad==0 else 'LEAK')
