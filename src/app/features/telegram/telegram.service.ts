import { Injectable, inject } from '@angular/core';
import { FirestoreBaseService } from '../../core/services/firestore-base.service';

/**
 * `config/telegram` — the bot that posts result images into the group chat.
 *
 * The token lives in Firestore (readable by signed-in members, writable by admins only — see
 * firestore.rules), never in the bundle: `src/environments/` is committed and the site is public,
 * so a token there would be readable by anyone who opens the page.
 */
export interface TelegramConfig {
  botToken: string;
  /** Group / channel / private chat id, e.g. "-1001234567890". */
  chatId: string;
  /** Post the result card automatically every time a result is saved. */
  autoSendResults: boolean;
  updatedAt?: number;
}

/** A chat the bot has seen in `getUpdates` — offered as a pick on the settings page. */
export interface TelegramChat {
  id: string;
  title: string;
  type: string;
}

const API = 'https://api.telegram.org/bot';

/**
 * Talks to the Telegram Bot API straight from the browser (the app has no backend).
 * Every failure is thrown as an `Error` whose message is Telegram's own `description` — the URL is
 * never put in a message or a log, because it contains the token.
 */
@Injectable({ providedIn: 'root' })
export class TelegramService {
  private base = inject(FirestoreBaseService);

  /** The stored config, or null when there is none or the caller may not read it (signed out). */
  async getConfig(): Promise<TelegramConfig | null> {
    try {
      const doc = await this.base.getById<TelegramConfig & { id?: string }>('config/telegram');
      if (!doc) return null;
      return {
        botToken: doc.botToken ?? '',
        chatId: doc.chatId ?? '',
        autoSendResults: doc.autoSendResults ?? false,
        updatedAt: doc.updatedAt,
      };
    } catch {
      return null;
    }
  }

  isConfigured(cfg: TelegramConfig | null): cfg is TelegramConfig {
    return !!cfg && !!cfg.botToken.trim() && !!cfg.chatId.trim();
  }

  async saveConfig(cfg: TelegramConfig): Promise<void> {
    await this.base.set('config', 'telegram', {
      botToken: cfg.botToken.trim(),
      chatId: cfg.chatId.trim(),
      autoSendResults: cfg.autoSendResults,
      updatedAt: Date.now(),
    });
  }

  async sendText(text: string, cfg?: TelegramConfig): Promise<void> {
    const c = cfg ?? (await this.requireConfig());
    await this.call(c.botToken, 'sendMessage', JSON.stringify({ chat_id: c.chatId, text: text.slice(0, 4000) }));
  }

  /**
   * Sends a PNG with a caption. Telegram rejects photos whose width + height exceeds 10000 px —
   * a long results list can — so on a photo-size error it is sent again as a file instead.
   */
  async sendPhoto(png: Blob, caption: string, filename = 'image.png', cfg?: TelegramConfig): Promise<void> {
    const c = cfg ?? (await this.requireConfig());
    const form = (field: 'photo' | 'document') => {
      const f = new FormData();
      f.append('chat_id', c.chatId);
      if (caption) f.append('caption', caption.slice(0, 1000));
      f.append(field, png, safeFilename(filename));
      return f;
    };
    try {
      await this.call(c.botToken, 'sendPhoto', form('photo'));
    } catch (err) {
      if (!/PHOTO|IMAGE_PROCESS|too big/i.test(String((err as Error)?.message))) throw err;
      await this.call(c.botToken, 'sendDocument', form('document'));
    }
  }

  /**
   * After a result is saved: post its card when the admin turned that on. Fire-and-forget — a
   * Telegram problem must never get in the way of saving a result, so it only resolves to whether
   * the image went out.
   */
  async autoSendResult(png: Promise<Blob>, caption: string, filename: string): Promise<boolean> {
    try {
      const cfg = await this.getConfig();
      if (!this.isConfigured(cfg) || !cfg.autoSendResults) return false;
      await this.sendPhoto(await png, caption, filename, cfg);
      return true;
    } catch (err) {
      console.warn('[Telegram] auto-send failed:', (err as Error)?.message);
      return false;
    }
  }

  /** Chats the bot has recently seen (it was added to a group, or someone messaged it). */
  async findChats(botToken: string): Promise<TelegramChat[]> {
    const result = (await this.call(botToken.trim(), 'getUpdates', null)) as unknown[];
    const chats = new Map<string, TelegramChat>();
    for (const u of result ?? []) {
      const upd = u as Record<string, { chat?: { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string } } | undefined>;
      for (const key of ['message', 'channel_post', 'my_chat_member', 'edited_message']) {
        const chat = upd[key]?.chat;
        if (!chat) continue;
        const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
        chats.set(String(chat.id), { id: String(chat.id), title, type: chat.type });
      }
    }
    return [...chats.values()];
  }

  private async requireConfig(): Promise<TelegramConfig> {
    const cfg = await this.getConfig();
    if (!this.isConfigured(cfg)) throw new Error('NOT_CONFIGURED');
    return cfg;
  }

  /** POSTs one Bot API method and returns its `result`; throws Telegram's description on failure. */
  private async call(token: string, method: string, body: string | FormData | null): Promise<unknown> {
    if (!token) throw new Error('NOT_CONFIGURED');
    let res: Response;
    try {
      res = await fetch(API + token + '/' + method, {
        method: 'POST',
        body: body ?? undefined,
        headers: typeof body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
      });
    } catch {
      throw new Error('Network error');
    }
    const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: string } | null;
    if (!res.ok || !json?.ok) throw new Error(json?.description || 'HTTP ' + res.status);
    return json.result;
  }
}

function safeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'image';
  return cleaned.toLowerCase().endsWith('.png') ? cleaned : cleaned + '.png';
}
