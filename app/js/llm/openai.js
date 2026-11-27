// OpenAI 호출(Chat Completions). 선택 기능이고, 브라우저에서 사용자가 넣은 키로 바로 부른다. 키는 저장하지 않는다.
const ENDPOINT = 'https://api.openai.com/v1/chat/completions';

export const OPENAI = {
  id: 'openai', name: 'OpenAI', keyHint: 'sk-…', defaultModel: 'gpt-5.4-mini',
  // 모델 이름은 자주 바뀐다. 목록은 제안일 뿐이고 입력란에 다른 이름을 적어도 된다.
  models: ['gpt-5.4-mini', 'gpt-5.4', 'gpt-6.1-terra', 'gpt-6.2-astra'],
};

class OpenAiError extends Error {
  constructor(code, message) { super(message); this.name = 'LlmError'; this.code = code; }
}

/** system·user 글을 보내고 JSON 객체를 돌려받는다(response_format: json_object). */
export async function openaiJson({ apiKey, model, system, user, signal }) {
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new OpenAiError('aborted', '생성을 멈췄습니다.');
    throw new OpenAiError('network', 'OpenAI API에 연결하지 못했습니다. 네트워크나 브라우저 확장 프로그램의 차단을 확인해 주세요.');
  }
  let body = null;
  try { body = await response.json(); } catch { /* 본문이 JSON이 아니면 아래에서 상태 코드로 알린다 */ }
  if (!response.ok) {
    const detail = body?.error?.message ?? '';
    if (response.status === 401) throw new OpenAiError('auth', 'API 키가 맞지 않습니다(401).');
    if (response.status === 404) throw new OpenAiError('model', `모델 이름을 확인해 주세요: ${model} (404).`);
    if (response.status === 429) throw new OpenAiError('rate', '요청 한도나 잔액을 확인해 주세요(429).');
    throw new OpenAiError('api', `OpenAI API 오류(${response.status})${detail ? ': ' + detail : ''}`);
  }
  const choice = body?.choices?.[0];
  if (choice?.message?.refusal) throw new OpenAiError('refusal', '모델이 이 요청에 답하지 않았습니다.');
  if (choice?.finish_reason === 'length') throw new OpenAiError('truncated', '응답이 길이 제한에서 끊겼습니다.');
  let data;
  try { data = JSON.parse(choice?.message?.content ?? ''); } catch { throw new OpenAiError('format', '모델 응답을 JSON으로 읽지 못했습니다.'); }
  return { data, model: body?.model ?? model, usage: { input: body?.usage?.prompt_tokens ?? null, output: body?.usage?.completion_tokens ?? null } };
}
