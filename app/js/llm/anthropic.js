// Claude(Anthropic) 호출. 공식 SDK(@anthropic-ai/sdk)의 브라우저용 묶음을 쓰고, LLM 방식을 켰을 때만 불러온다.
// 브라우저에서 바로 부르므로 키는 사용자가 자기 것을 넣는다(dangerouslyAllowBrowser). 키는 저장하지 않는다.
const SDK_URL = new URL('../../vendor/anthropic/anthropic-sdk.mjs', import.meta.url).href;

export const ANTHROPIC = {
  id: 'anthropic', name: 'Anthropic Claude', keyHint: 'sk-ant-…', defaultModel: 'claude-opus-5-5',
  models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
};
// 거절된 요청을 서버가 다른 모델로 다시 돌려 주는 폴백을 지원하지 않는 모델(이 모델에는 fallbacks를 보내지 않는다)
const NO_SERVER_FALLBACK = new Set(['claude-haiku-5-5']);

let sdk = null;
const loadSdk = () => (sdk ??= import(SDK_URL).then(m => m.default));

export class LlmError extends Error {
  constructor(code, message) { super(message); this.name = 'LlmError'; this.code = code; }
}

/** system·user 글과 JSON 스키마를 보내고, 스키마에 맞는 JSON을 돌려받는다. */
export async function anthropicJson({ apiKey, model, system, user, schema, signal }) {
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1 });
  const params = {
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content: user }],
    // 생각(thinking)은 모델 기본값(적응형)에 맡기고 깊이만 낮춘다. 짧은 글을 고쳐 쓰는 일이라 low로 충분하다.
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
  };
  let response;
  try {
    response = NO_SERVER_FALLBACK.has(model)
      ? await client.messages.create(params, { signal })
      // 안전 분류기가 요청을 거절하면 Anthropic이 권장하는 모델로 서버에서 한 번 더 돌린다(거절 폴백, 베타).
      : await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal });
  } catch (error) {
    if (error instanceof Anthropic.APIUserAbortError) throw new LlmError('aborted', '생성을 멈췄습니다.');
    if (error instanceof Anthropic.AuthenticationError) throw new LlmError('auth', 'API 키가 맞지 않습니다(401).');
    if (error instanceof Anthropic.PermissionDeniedError) throw new LlmError('permission', '이 키로는 이 모델을 쓸 수 없습니다(403).');
    if (error instanceof Anthropic.NotFoundError) throw new LlmError('model', `모델 이름을 확인해 주세요: ${model} (404).`);
    if (error instanceof Anthropic.RateLimitError) throw new LlmError('rate', '요청 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요(429).');
    if (error instanceof Anthropic.BadRequestError) throw new LlmError('request', `요청이 거부됐습니다(400): ${error.message}`);
    if (error instanceof Anthropic.APIConnectionError) throw new LlmError('network', 'Anthropic API에 연결하지 못했습니다. 네트워크나 브라우저 확장 프로그램의 차단을 확인해 주세요.');
    if (error instanceof Anthropic.APIError) throw new LlmError('api', `Anthropic API 오류(${error.status ?? '알 수 없음'}): ${error.message}`);
    throw error;
  }
  // 거절은 HTTP 200으로 오므로 내용을 읽기 전에 먼저 본다
  if (response.stop_reason === 'refusal') throw new LlmError('refusal', '모델이 이 요청에 답하지 않았습니다.');
  if (response.stop_reason === 'max_tokens') throw new LlmError('truncated', '응답이 길이 제한에서 끊겼습니다.');
  const text = response.content.filter(block => block.type === 'text').map(block => block.text).join('');
  let data;
  try { data = JSON.parse(text); } catch { throw new LlmError('format', '모델 응답을 JSON으로 읽지 못했습니다.'); }
  return { data, model: response.model, usage: { input: response.usage?.input_tokens ?? null, output: response.usage?.output_tokens ?? null } };
}
