import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ToastService } from '../../core/services/toast.service';
import { TelegramChat, TelegramService } from './telegram.service';

/** `/telegram` (admin) — the bot token + group chat that result images are posted to. */
@Component({
  selector: 'app-telegram-settings',
  standalone: true,
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-content-area px-4 pt-4 pb-8 max-w-2xl mx-auto flex flex-col gap-4">
      <div class="flex items-center gap-2">
        <a routerLink="/profile" class="w-9 h-9 flex items-center justify-center text-gray-500" [attr.aria-label]="'COMMON.BACK' | translate">
          <span class="material-icons">arrow_back</span>
        </a>
        <h1 class="text-xl font-semibold">{{ 'TELEGRAM.TITLE' | translate }}</h1>
      </div>

      <div class="card flex flex-col gap-2 text-sm text-gray-600">
        <p class="font-semibold text-gray-800">{{ 'TELEGRAM.HOW_TITLE' | translate }}</p>
        <ol class="list-decimal pl-5 flex flex-col gap-1">
          <li>{{ 'TELEGRAM.STEP_1' | translate }}</li>
          <li>{{ 'TELEGRAM.STEP_2' | translate }}</li>
          <li>{{ 'TELEGRAM.STEP_3' | translate }}</li>
          <li>{{ 'TELEGRAM.STEP_4' | translate }}</li>
        </ol>
        <p class="text-xs text-gray-400">{{ 'TELEGRAM.SECURITY_NOTE' | translate }}</p>
      </div>

      @if (loading()) {
        <p class="text-sm text-gray-500">{{ 'COMMON.LOADING' | translate }}</p>
      } @else {
        <div class="card flex flex-col gap-4">
          <label class="flex flex-col gap-1">
            <span class="text-sm font-semibold">{{ 'TELEGRAM.TOKEN' | translate }}</span>
            <div class="flex items-center gap-2">
              <input
                class="input-field flex-1 font-mono text-xs"
                [type]="showToken() ? 'text' : 'password'"
                autocomplete="off"
                placeholder="123456789:AA..."
                [value]="token()"
                (input)="token.set($any($event.target).value)"
              />
              <button
                type="button"
                class="w-9 h-9 flex items-center justify-center text-gray-500 shrink-0"
                (click)="showToken.set(!showToken())"
                [attr.aria-label]="(showToken() ? 'TELEGRAM.HIDE' : 'TELEGRAM.SHOW') | translate"
              >
                <span class="material-icons text-[20px]">{{ showToken() ? 'visibility_off' : 'visibility' }}</span>
              </button>
            </div>
          </label>

          <div class="flex flex-col gap-1">
            <label class="text-sm font-semibold" for="tg-chat">{{ 'TELEGRAM.CHAT_ID' | translate }}</label>
            <div class="flex items-center gap-2">
              <input
                id="tg-chat"
                class="input-field flex-1 font-mono text-xs"
                placeholder="123456789"
                [value]="chatId()"
                (input)="chatId.set($any($event.target).value)"
              />
              <button
                type="button"
                class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1 shrink-0"
                [disabled]="!token().trim() || finding()"
                (click)="findChats()"
              >
                <span class="material-icons text-[18px]">{{ finding() ? 'hourglass_top' : 'search' }}</span>
                {{ 'TELEGRAM.FIND_CHATS' | translate }}
              </button>
            </div>
            <p class="text-xs text-gray-400">{{ 'TELEGRAM.CHAT_ID_HINT' | translate }}</p>
            @if (chats(); as list) {
              @if (list.length === 0) {
                <p class="text-xs text-accent-red">{{ 'TELEGRAM.NO_CHATS' | translate }}</p>
              } @else {
                <div class="flex flex-col gap-1 mt-1">
                  @for (c of list; track c.id) {
                    <button
                      type="button"
                      class="flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-sm"
                      [class]="c.id === chatId() ? 'border-primary-500 bg-primary-50' : 'border-gray-100'"
                      (click)="chatId.set(c.id)"
                    >
                      <span class="material-icons text-[18px] text-gray-500">{{ c.type === 'private' ? 'person' : 'groups' }}</span>
                      <span class="flex-1 truncate font-semibold">{{ c.title }}</span>
                      <span class="font-mono text-xs text-gray-400">{{ c.id }}</span>
                    </button>
                  }
                </div>
              }
            }
          </div>

          <label class="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              class="mt-0.5 w-4 h-4 accent-primary-500"
              [checked]="autoSend()"
              (change)="autoSend.set($any($event.target).checked)"
            />
            <span class="flex flex-col">
              <span class="text-sm font-semibold">{{ 'TELEGRAM.AUTO_SEND' | translate }}</span>
              <span class="text-xs text-gray-400">{{ 'TELEGRAM.AUTO_SEND_HINT' | translate }}</span>
            </span>
          </label>

          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" class="btn-primary !py-2 !px-4 text-sm" [disabled]="saving()" (click)="save()">
              {{ (saving() ? 'COMMON.SAVING' : 'COMMON.SAVE') | translate }}
            </button>
            <button
              type="button"
              class="btn-secondary !py-2 !px-4 text-sm flex items-center gap-1.5"
              [disabled]="testing() || !token().trim() || !chatId().trim()"
              (click)="test()"
            >
              <span class="material-icons text-[18px]">{{ testing() ? 'hourglass_top' : 'send' }}</span>
              {{ 'TELEGRAM.TEST' | translate }}
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class TelegramSettingsComponent {
  private telegram = inject(TelegramService);
  private toast = inject(ToastService);
  private translate = inject(TranslateService);

  loading = signal(true);
  token = signal('');
  chatId = signal('');
  autoSend = signal(true);
  showToken = signal(false);
  saving = signal(false);
  testing = signal(false);
  finding = signal(false);
  chats = signal<TelegramChat[] | null>(null);

  constructor() {
    void this.telegram.getConfig().then((cfg) => {
      if (cfg) {
        this.token.set(cfg.botToken);
        this.chatId.set(cfg.chatId);
        this.autoSend.set(cfg.autoSendResults);
      }
      this.loading.set(false);
    });
  }

  private current() {
    return { botToken: this.token().trim(), chatId: this.chatId().trim(), autoSendResults: this.autoSend() };
  }

  async save(): Promise<void> {
    this.saving.set(true);
    try {
      await this.telegram.saveConfig(this.current());
      this.toast.show(this.translate.instant('TELEGRAM.SAVED'), 'success');
    } catch (err) {
      this.toast.show(String((err as Error)?.message ?? err), 'error');
    } finally {
      this.saving.set(false);
    }
  }

  /** Sends a message with what's typed (saved or not), so the admin can check before saving. */
  async test(): Promise<void> {
    this.testing.set(true);
    try {
      await this.telegram.sendText(this.translate.instant('TELEGRAM.TEST_MESSAGE', { host: location.host }), this.current());
      this.toast.show(this.translate.instant('TELEGRAM.TEST_OK'), 'success');
    } catch (err) {
      this.toast.show(this.translate.instant('TELEGRAM.SEND_FAILED', { error: (err as Error)?.message || '?' }), 'error');
    } finally {
      this.testing.set(false);
    }
  }

  async findChats(): Promise<void> {
    this.finding.set(true);
    try {
      const list = await this.telegram.findChats(this.token());
      this.chats.set(list);
      if (list.length === 1 && !this.chatId().trim()) this.chatId.set(list[0].id);
    } catch (err) {
      this.chats.set(null);
      this.toast.show(this.translate.instant('TELEGRAM.SEND_FAILED', { error: (err as Error)?.message || '?' }), 'error');
    } finally {
      this.finding.set(false);
    }
  }
}
