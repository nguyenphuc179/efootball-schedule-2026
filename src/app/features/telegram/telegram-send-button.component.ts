import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { TelegramService } from './telegram.service';

/**
 * "Gửi vào Telegram" — posts an already-rendered share image into the configured group.
 * Sits next to the Tải xuống / Chia sẻ buttons and reuses their renderer through `render`.
 * Shown only to admins, once the bot is set up (`config/telegram`).
 */
@Component({
  selector: 'app-telegram-send-button',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (available()) {
      <button
        type="button"
        [class]="
          (full() ? 'btn-secondary w-full justify-center gap-2' : 'btn-secondary gap-1.5 !py-2 !px-4 text-sm') +
          ' flex items-center disabled:opacity-60'
        "
        [disabled]="sending()"
        (click)="send()"
      >
        <span class="material-icons" [class]="full() ? 'text-[20px]' : 'text-[18px]'">{{ sending() ? 'hourglass_top' : 'send' }}</span>
        {{ (sending() ? 'TELEGRAM.SENDING' : 'TELEGRAM.SEND') | translate }}
      </button>
    }
  `,
})
export class TelegramSendButtonComponent {
  /** Renders the PNG to send (the same function the Download button uses). */
  readonly render = input.required<() => Promise<Blob>>();
  readonly caption = input('');
  readonly filename = input('image.png');
  /** Full-width variant for the result-saved screen. */
  readonly full = input(false);

  private telegram = inject(TelegramService);
  private toast = inject(ToastService);
  private translate = inject(TranslateService);
  private auth = inject(AuthService);

  available = signal(false);
  sending = signal(false);

  constructor() {
    // The chat is the admin's own private chat with the bot, so only an admin sends by hand.
    // Re-checked once the profile resolves after a reload (isAdmin() is false until then).
    effect(() => {
      if (!this.auth.isAdmin()) {
        this.available.set(false);
        return;
      }
      void this.telegram.getConfig().then((cfg) => this.available.set(this.telegram.isConfigured(cfg)));
    });
  }

  async send(): Promise<void> {
    if (this.sending()) return;
    this.sending.set(true);
    try {
      const png = await this.render()();
      await this.telegram.sendPhoto(png, this.caption(), this.filename());
      this.toast.show(this.translate.instant('TELEGRAM.SENT'), 'success');
    } catch (err) {
      const msg = (err as Error)?.message;
      this.toast.show(
        msg === 'NOT_CONFIGURED'
          ? this.translate.instant('TELEGRAM.NOT_CONFIGURED')
          : this.translate.instant('TELEGRAM.SEND_FAILED', { error: msg || '?' }),
        'error'
      );
    } finally {
      this.sending.set(false);
    }
  }
}
