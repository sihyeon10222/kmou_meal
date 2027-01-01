import '../config/env.js';
import { TelegramClient } from '../clients/telegram/client.js';
import { loadSettings } from '../config/settings.js';
import { checkMessage, checkServices } from '../services/service-check.js';
import { safeError } from '../utils/safe-error.js';

// Asked for in the Telegram bot: whether everything the account depends on answers right now. Never posts.
try {
  const { text, buttons } = checkMessage(await checkServices(loadSettings(true)));
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_ID: owner } = process.env;
  console.log(text);
  if (token?.trim() && owner?.trim()) await new TelegramClient(token.trim()).send(Number(owner), text, buttons);
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
