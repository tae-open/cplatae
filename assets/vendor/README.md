# 외부 라이브러리 사본 (assets/vendor)

외부 CDN에서 불러오던 프로그램을 이 사이트 안에 두었어요. CDN이 공격받거나 바뀌어도 주민번호가 보이는 화면에 다른 코드가 끼어들 수 없게 하기 위해서예요.
모두 npm 공식 패키지(registry.npmjs.org)에서 받은 원본 그대로이고, 고치지 않았어요.

| 파일 | 패키지 | 라이선스 | SHA-256 |
|---|---|---|---|
| pdf.min.js | pdfjs-dist@3.11.174 | Apache-2.0 | `5b5799e6f8c680663207ac5b42ee14eed2a406fa7af48f50c154f0c0b1566946` |
| pdf.worker.min.js | pdfjs-dist@3.11.174 | Apache-2.0 | `feabdf309770ed24bba31a5467836cdc8cf639c705af27d52b585b041bb8527b` |
| pdf-lib.min.js | pdf-lib@1.17.1 | MIT | `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f` |
| fontkit.umd.min.js | @pdf-lib/fontkit@1.1.1 | MIT | `d8df561b9fba98e24f2e5130e40948809281bbbc55a20c412359f1a0a5eb35a6` |
| tesseract.min.js | tesseract.js@5.1.1 | Apache-2.0 | `a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8` |
| tesseract-worker.min.js | tesseract.js@5.1.1 (dist/worker.min.js) | Apache-2.0 | `aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc` |
| tesseract-core/tesseract-core-lstm.wasm.js | tesseract.js-core@5.1.1 | Apache-2.0 | `8f04aa0cc81e7bde33f80e92fa01a7a665f0b4884d098acf5de9c7104a11dfaa` |
| tesseract-core/tesseract-core-simd-lstm.wasm.js | tesseract.js-core@5.1.1 | Apache-2.0 | `ce20eda9533cbed1e6c2b4276fbae1e0adc61b6754b5513084be601787b457cf` |
| tesseract-lang/kor.traineddata.gz | @tesseract.js-data/kor@1.0.0 (4.0.0_best_int) | MIT | `78c21276ab14c9bb734d83be1055d9fe5469a4e7e977c51ad385be5737e61126` |

라이선스 원문: licenses/ 폴더. 버전을 올릴 때는 npm에서 같은 경로의 파일을 받아 바꾸고 위 표의 해시를 다시 적어 주세요.
