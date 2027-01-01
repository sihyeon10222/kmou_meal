/**
 * The two free Workers AI models that read menu names. `reader` says what an unknown name means and picks the main dish of
 * a meal; `judge` decides whether the name is food and describes the dish for the picture.
 */
export interface ReaderModels { reader: string; judge: string }
export const DEFAULT_READERS: ReaderModels = {
  reader: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  // Knows Korean dishes better, so it writes what the illustrator draws.
  judge: '@cf/openai/gpt-oss-120b',
};
/** Cloudflare's own names for its models; nothing that could lead the request to another address. */
export const isReaderId = (id: string): boolean => id.length <= 100 && /^@(cf|hf)\/[\w-]+(\.[\w-]+)*\/[\w-]+(\.[\w-]+)*$/.test(id);
