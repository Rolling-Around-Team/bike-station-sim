// 선택 기능: 협상 대화의 문장을 LLM이 새로 쓴다(하이브리드).
// 입지 선정과 수치는 규칙 엔진(engine/negotiation.js)이 이미 정했고, LLM은 그 사실을 바탕으로 말투만 입힌다.
// 키가 없으면 이 파일의 호출부는 실행되지 않고, 화면은 규칙 엔진 문장으로 그대로 동작한다.
import { ANTHROPIC, anthropicJson } from './anthropic.js';
import { OPENAI, openaiJson } from './openai.js';

export const PROVIDERS = { anthropic: ANTHROPIC, openai: OPENAI };

// 설정은 이 탭의 메모리에만 둔다(저장소·주소·쿠키에 쓰지 않는다)
export const llmConfig = { provider: 'none', apiKey: '', model: '' };
export const llmReady = () => llmConfig.provider !== 'none' && llmConfig.apiKey.trim().length > 0;

const SCHEMA = {
  type: 'object',
  properties: {
    messages: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'], additionalProperties: false },
    },
  },
  required: ['messages'],
  additionalProperties: false,
};

const SYSTEM = `당신은 공공자전거 대여소 입지를 정하는 정책 회의의 발언을 다듬는 작가입니다.

회의 참석자는 넷입니다. 탄소감축, 교통복지, 예산효율 담당이 각자의 잣대로 주장하고, 정책조정 담당이 중재합니다. 어디에 놓을지와 모든 수치는 수식 모형과 규칙 엔진이 이미 계산해 정했습니다. 당신이 할 일은 각 발언을 그 참석자가 회의에서 실제로 말하듯 자연스러운 한국어로 다시 쓰는 것입니다.

화면의 지도·차트와 대화가 서로 맞아야 하므로 다음을 지켜 주세요.
- 수치와 후보지 이름은 base_text와 facts에 있는 것만, 적힌 표기 그대로 씁니다. 새 수치를 만들거나 반올림을 바꾸지 않습니다.
- 발언의 결론(누가 무엇을 제안·반박·양보·수용·기각했는지)은 바꾸지 않습니다.
- 발언마다 1~3문장으로 씁니다. 참석자의 관점이 드러나되 과장하지 않습니다.
- 주민 개개인의 수단 선택은 수식 모형의 계산 결과입니다. 참석자가 직접 예측한 것처럼 쓰지 않습니다.

입력에 있는 모든 발언에 대해 같은 id로 한 건씩 돌려주세요. 출력은 {"messages":[{"id":"…","text":"…"}]} 형태의 JSON입니다.`;

// 수치 지킴이: LLM 문장에 나온 수가 규칙 엔진 문장에 없던 수라면 그 발언은 원문을 그대로 쓴다.
const numbersIn = text => (String(text).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(t => t.replace(/,/g, ''));
export function keepsNumbers(baseText, newText) {
  const allowed = new Set(numbersIn(baseText));
  return numbersIn(newText).every(t => allowed.has(t) || (/^\d+$/.test(t) && Number(t) <= 10));
}

/**
 * 한 라운드의 발언을 LLM으로 다시 쓴다.
 * @returns {texts: Map(발언 id → 새 문장), rejected: 수치가 달라 원문을 유지한 건수, model, usage}
 */
export async function rewriteRound({ round, negotiation, districtName, signal }) {
  const provider = PROVIDERS[llmConfig.provider];
  if (!provider || !llmReady()) throw new Error('LLM 설정이 없습니다');
  const agents = negotiation.agents;
  const user = JSON.stringify({
    district: districtName,
    sites_to_choose: negotiation.n,
    participants: Object.values(agents).map(a => ({ name: a.name, stance: a.goal })),
    round: round.title,
    messages: round.messages.map(m => ({ id: m.id, speaker: agents[m.agent].name, kind: m.kind, to: m.to ? agents[m.to].name : null, base_text: m.text, facts: m.facts })),
  });
  const request = { apiKey: llmConfig.apiKey.trim(), model: llmConfig.model.trim() || provider.defaultModel, system: SYSTEM, user, schema: SCHEMA, signal };
  const { data, model, usage } = provider.id === 'anthropic' ? await anthropicJson(request) : await openaiJson(request);
  const byId = new Map(round.messages.map(m => [m.id, m]));
  const texts = new Map();
  let rejected = 0;
  for (const item of Array.isArray(data?.messages) ? data.messages : []) {
    const base = byId.get(item?.id);
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    if (!base || !text) continue;
    if (keepsNumbers(base.text, text)) texts.set(base.id, text); else rejected += 1;
  }
  return { texts, rejected, model, usage };
}
