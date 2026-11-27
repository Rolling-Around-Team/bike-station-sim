# @anthropic-ai/sdk (브라우저용 단일 파일)

- 원본: npm `@anthropic-ai/sdk` 1.14.0 (Apache-2.0, 같은 폴더의 LICENSE)
- `anthropic-sdk.mjs`는 esbuild로 묶은 ES 모듈 한 개다. 내용은 고치지 않았다.
- 화면은 설정 창에서 Anthropic 키를 넣고 "LLM으로 대화 생성"을 눌렀을 때만 이 파일을 불러온다. 키 없이 쓰는 기본 화면은 요청하지 않는다.
- 다시 만들기: `bash scripts/vendor_anthropic_sdk.sh [버전]`
