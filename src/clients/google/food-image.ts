import { DEFAULT_PICTURE_MODEL, picturePrice, type PictureRates } from '../../domain/picture-model.js';
import { safeError } from '../../utils/safe-error.js';

/**
 * The API reports tokens, not money, so the cost of a picture is computed from the rates. `answered` is the model the
 * answer names: Google lets another one answer for a model it retired, at the other one's price.
 */
export interface GeminiModel { id: string; rates(answered?: string): Promise<PictureRates> }
/** Without a `model`, the default one at its known price. */
export interface GeminiConfig { apiKey: string; model?: GeminiModel }
export interface GeminiUsage { inputTokens: number; textTokens: number; imageTokens: number }
export interface GeminiPicture { image: Buffer; mimeType: string; usage: GeminiUsage; cost: number }
export interface FoodImageClient { draw(prompt: string): Promise<GeminiPicture> }

/** The project's monthly spend cap in AI Studio is reached: nothing more can be drawn this month. */
export class GeminiSpendCapError extends Error {
  constructor(message: string) { super(message); this.name = 'GeminiSpendCapError'; }
}
/** The prepaid credit is used up: nothing can be drawn until it is topped up. */
export class GeminiCreditError extends Error {
  constructor(message: string) { super(message); this.name = 'GeminiCreditError'; }
}
export class GeminiImageError extends Error {
  /** `cost`: the USD Google still charges for an answer without a picture. */
  constructor(message: string, readonly status: number, readonly cost = 0) { super(message); this.name = 'GeminiImageError'; }
}

export function geminiConfig(env: NodeJS.ProcessEnv = process.env): GeminiConfig | undefined {
  const apiKey = env.GEMINI_API_KEY?.trim();
  return apiKey ? { apiKey } : undefined;
}

/** The HTTP status the API gives for the model's description, which costs nothing: 200 when the key and the model are good. */
export async function geminiModelAnswers(apiKey: string, model: string, request: typeof fetch = fetch): Promise<number> {
  const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${model}`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(20_000) });
  await response.body?.cancel().catch(() => undefined);
  return response.status;
}

export function usageCost(usage: GeminiUsage, rates: PictureRates = picturePrice(DEFAULT_PICTURE_MODEL).rates): number {
  return (usage.inputTokens * rates.input + usage.textTokens * rates.text + usage.imageTokens * rates.image) / 1_000_000;
}

interface Part { text?: string; thought?: boolean; inlineData?: { mimeType?: string; data?: string } }
interface Response {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  usageMetadata?: {
    promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number;
    candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
  };
  modelVersion?: string;
  error?: { message?: string; status?: string };
}

export function createGeminiFoodImage(config: GeminiConfig, request: typeof fetch = fetch): FoodImageClient {
  const model = config.model ?? { id: DEFAULT_PICTURE_MODEL, rates: async () => picturePrice(DEFAULT_PICTURE_MODEL).rates };
  const call = async (prompt: string, thinking: boolean) => {
    const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          // The cheapest size: a 512 px picture costs as many tokens.
          imageConfig: { imageSize: '1K', aspectRatio: '1:1' },
          // Thinking tokens are billed as text; a single plated dish needs the least of it.
          ...(thinking ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}),
        },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    let payload: Response | undefined;
    try { payload = JSON.parse(text) as Response; } catch { /* reported below */ }
    return { status: response.status, ok: response.ok, payload, text };
  };
  return {
    async draw(prompt) {
      let result = await call(prompt, true);
      // A rejected request is not billed, so an unsupported thinking setting is simply dropped once.
      if (result.status === 400 && /thinking/i.test(result.payload?.error?.message ?? result.text)) result = await call(prompt, false);
      const message = (result.payload?.error?.message ?? result.text).replaceAll(config.apiKey, '[REDACTED]').slice(0, 400);
      if (!result.ok) {
        // Documented as 402; a 429 has also been seen, which only its message tells from the usual rate limit.
        if (result.status === 402 || (result.status === 429 && /prepay(ment)? credits?|credits? (is|are) depleted/i.test(message))) throw new GeminiCreditError(`Gemini 선불 잔고가 없습니다: ${message}`);
        if (result.status === 429 && /spend(ing)? cap/i.test(message)) throw new GeminiSpendCapError(`Gemini 월 지출 상한에 도달했습니다: ${message}`);
        throw new GeminiImageError(`Gemini 그림 요청 실패 (HTTP ${result.status}, ${model.id}): ${safeError(new Error(message))}`, result.status);
      }
      const parts = result.payload?.candidates?.[0]?.content?.parts ?? [];
      const image = parts.find(part => !part.thought && part.inlineData?.data)?.inlineData;
      const meta = result.payload?.usageMetadata ?? {};
      const imageTokens = meta.candidatesTokensDetails?.filter(detail => detail.modality === 'IMAGE').reduce((sum, detail) => sum + (detail.tokenCount ?? 0), 0) ?? 0;
      const usage: GeminiUsage = {
        inputTokens: meta.promptTokenCount ?? 0, imageTokens,
        textTokens: Math.max(0, (meta.candidatesTokenCount ?? 0) - imageTokens) + (meta.thoughtsTokenCount ?? 0),
      };
      const cost = usageCost(usage, await model.rates(result.payload?.modelVersion));
      // A blocked or empty answer is still billed for what it used, so its cost is reported with the error.
      if (!image?.data) throw new GeminiImageError(`Gemini가 그림을 돌려주지 않았습니다 (${result.payload?.candidates?.[0]?.finishReason ?? '이유 없음'}, $${cost.toFixed(4)})`, 200, cost);
      return { image: Buffer.from(image.data, 'base64'), mimeType: image.mimeType ?? 'image/png', usage, cost };
    },
  };
}
