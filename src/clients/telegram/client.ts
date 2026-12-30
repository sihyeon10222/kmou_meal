/** Web-standard code only: the bot runs it inside a Supabase Edge Function, the workflows inside Node.js. */
const API_URL = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 30_000;
/** Telegram's limits for one message and for the caption of a picture. */
export const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;

/** `data` comes back when the button is pressed (64 bytes at most); `url` opens a page instead. */
export type Button = { text: string; data: string } | { text: string; url: string };
export interface Screen { text: string; buttons: Button[][] }
export interface Attachment { name: string; bytes: Uint8Array<ArrayBuffer> }

const keyboard = (buttons: Button[][]) => ({
  inline_keyboard: buttons.map(row => row.map(button => 'url' in button ? { text: button.text, url: button.url } : { text: button.text, callback_data: button.data })),
});
export const clip = (text: string, limit: number) => text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

export class TelegramClient {
  constructor(private readonly token: string, private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  /** The request URL holds the token, so no error ever repeats it. */
  async call<T = unknown>(method: string, payload: Record<string, unknown> | FormData): Promise<T> {
    const form = payload instanceof FormData;
    let response: Response;
    try {
      response = await this.request(`${API_URL}/bot${this.token}/${method}`, {
        method: 'POST', body: form ? payload : JSON.stringify(payload),
        ...(form ? {} : { headers: { 'Content-Type': 'application/json' } }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error(`Telegram ${method} 실패: 연결 오류 또는 시간 초과`);
    }
    const body = await response.json().catch(() => undefined) as { ok?: boolean; result?: T; description?: string } | undefined;
    if (!body?.ok) throw new Error(`Telegram ${method} 실패: HTTP ${response.status}${body?.description ? ` ${body.description}` : ''}`);
    return body.result as T;
  }

  /** A `silent` message arrives without a sound, for news that needs nothing done. */
  async send(chat: number, text: string, buttons: Button[][] = [], silent = false): Promise<void> {
    await this.call('sendMessage', { chat_id: chat, text: clip(text, MAX_TEXT), link_preview_options: { is_disabled: true }, ...(buttons.length ? { reply_markup: keyboard(buttons) } : {}), ...(silent ? { disable_notification: true } : {}) });
  }

  /** Asks for an answer: the reader's app opens a reply to this very message. */
  async ask(chat: number, text: string, placeholder: string): Promise<void> {
    await this.call('sendMessage', { chat_id: chat, text, reply_markup: { force_reply: true, input_field_placeholder: placeholder } });
  }

  /** Replaces a message the bot sent. Pressing the same button twice leaves it as it is, which is not an error. */
  async edit(chat: number, message: number, { text, buttons }: Screen): Promise<void> {
    try {
      await this.call('editMessageText', { chat_id: chat, message_id: message, text: clip(text, MAX_TEXT), link_preview_options: { is_disabled: true }, reply_markup: keyboard(buttons) });
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('message is not modified'))) throw error;
    }
  }

  async answer(callback: string, text?: string, alert = false): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: callback, ...(text ? { text: clip(text, 200), show_alert: alert } : {}) });
  }

  /** Shows one picture in the chat, from an address Telegram fetches it from or as bytes. */
  async sendPhoto(chat: number, photo: string | Attachment, caption: string, buttons: Button[][] = []): Promise<void> {
    if (typeof photo === 'string') {
      await this.call('sendPhoto', { chat_id: chat, photo, caption: clip(caption, MAX_CAPTION), reply_markup: keyboard(buttons) });
      return;
    }
    const form = new FormData();
    form.set('chat_id', String(chat));
    form.set('photo', new Blob([photo.bytes]), photo.name);
    form.set('caption', clip(caption, MAX_CAPTION));
    form.set('reply_markup', JSON.stringify(keyboard(buttons)));
    await this.call('sendPhoto', form);
  }

  /**
   * Sends images as files, which Telegram keeps at their original quality. An album takes no buttons and shows a text
   * between its files, so what there is to say follows in a message of its own, and only that one makes a sound.
   */
  async sendFiles(chat: number, files: readonly Attachment[]): Promise<void> {
    for (let start = 0; start < files.length; start += 10) {
      const group = files.slice(start, start + 10), form = new FormData();
      form.set('chat_id', String(chat));
      form.set('disable_notification', 'true');
      const blob = (file: Attachment) => new Blob([file.bytes], { type: 'image/jpeg' });
      if (group.length === 1) {
        form.set('document', blob(group[0]!), group[0]!.name);
        await this.call('sendDocument', form);
        continue;
      }
      form.set('media', JSON.stringify(group.map((_, index) => ({ type: 'document', media: `attach://file${index}` }))));
      group.forEach((file, index) => form.set(`file${index}`, blob(file), file.name));
      await this.call('sendMediaGroup', form);
    }
  }
}
