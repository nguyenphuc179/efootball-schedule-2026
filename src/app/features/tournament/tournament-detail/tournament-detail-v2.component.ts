import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '@ngx-translate/core';
import { LoadingSpinnerComponent } from '../../../shared/components/loading-spinner/loading-spinner.component';
import { OverflowMenuComponent } from '../../../shared/components/overflow-menu/overflow-menu.component';
import { SwipeDirective } from '../../../shared/directives/swipe.directive';
import { TeamService } from '../../teams/team.service';
import { UiVersionService } from '../../../core/services/ui-version.service';
import { TOURNAMENT_STATUS_LABELS } from '../../../models/tournament.model';
import { Team } from '../../../models/team.model';
import { TournamentDetailComponent } from './tournament-detail.component';
import { TournamentTabPanelComponent } from './tournament-tab-panel.component';

/**
 * Tournament detail, new UI (v2) — Hallmark "Refract" theme, styles in src/ui-v2.css.
 *
 * Same behaviour as v1: it extends TournamentDetailComponent, so permissions, end/reopen, reset,
 * delete, share and the tab list are one implementation. A plaster-white head with the name and
 * its facts, sunlight through pool water falling on the far side (or the cover photo there), then
 * the tournament in figures on clear panels (players, played, left to play — the one figure still
 * to settle in the pool blue), then the tab strip. Tab bodies are the shared TournamentTabPanelComponent.
 */
@Component({
  selector: 'app-tournament-detail-v2',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    LoadingSpinnerComponent,
    SwipeDirective,
    OverflowMenuComponent,
    TournamentTabPanelComponent,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!tournament()) {
      <app-loading-spinner [label]="'TOURNAMENT_DETAIL.LOADING' | translate" />
    } @else {
      <div class="app-content-area v2-page">
        <header class="v2-band">
          @if (!tournament()!.image) {
            <!-- The light: sun through pool water, drawn once (static — app screens keep still) -->
            <svg class="v2-light" viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              <defs>
                <filter id="v2-caustics" x="0" y="0" width="100%" height="100%">
                  <feTurbulence type="turbulence" baseFrequency="0.011 0.016" numOctaves="2" seed="11" />
                  <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -2.6 1.25" />
                </filter>
              </defs>
              <rect width="100%" height="100%" filter="url(#v2-caustics)" />
            </svg>
          }

          <div class="v2-container v2-topbar">
            <button class="v2-icon-btn" (click)="router.navigate(['/tournaments'])" [attr.aria-label]="'COMMON.BACK' | translate">
              <span class="material-icons text-[20px]">arrow_back</span>
            </button>
            <div class="ml-auto flex items-center gap-2">
              <button
                class="v2-icon-btn"
                (click)="share()"
                [attr.aria-label]="(shareCopied() ? 'COMMON.LINK_COPIED' : 'COMMON.SHARE') | translate"
                [title]="(shareCopied() ? 'COMMON.LINK_COPIED' : 'COMMON.SHARE') | translate"
              >
                <span class="material-icons text-[18px]">{{ shareCopied() ? 'check' : 'share' }}</span>
              </button>
              @if (auth.isAdmin()) {
                <a
                  [routerLink]="['/tournaments', tournament()!.id, 'edit']"
                  class="v2-icon-btn"
                  [attr.aria-label]="'COMMON.EDIT' | translate"
                  [title]="'COMMON.EDIT' | translate"
                >
                  <span class="material-icons text-[18px]">edit</span>
                </a>
                <app-overflow-menu class="v2-icon-btn" [label]="'COMMON.MORE_ACTIONS' | translate">
                  @if (tournament()!.status === 'completed') {
                    <button type="button" class="overflow-menu-item hover:bg-gray-50" [disabled]="isSavingStatus()" (click)="reopenTournament()">
                      <span class="material-icons text-[18px] text-gray-500">lock_open</span>
                      {{ 'TOURNAMENT_DETAIL.REOPEN_FULL' | translate }}
                    </button>
                  }
                  @if (matches().length > 0) {
                    <button type="button" class="overflow-menu-item hover:bg-gray-50" [disabled]="isResetting()" (click)="resetMatches()">
                      <span class="material-icons text-[18px] text-gray-500">{{ isResetting() ? 'hourglass_top' : 'restart_alt' }}</span>
                      {{ 'TOURNAMENT_DETAIL.RESET' | translate }}
                    </button>
                  }
                  <button
                    type="button"
                    class="overflow-menu-item hover:bg-gray-50 text-accent-red font-semibold"
                    [disabled]="isDeleting()"
                    (click)="deleteTournament()"
                  >
                    <span class="material-icons text-[18px]">delete_outline</span>
                    {{ 'TOURNAMENT_DETAIL.DELETE_TOURNAMENT' | translate }}
                  </button>
                </app-overflow-menu>
              }
            </div>
          </div>

          <div class="v2-container v2-head" [class.v2-head--photo]="!!tournament()!.image">
            @if (tournament()!.image) {
              <figure class="v2-photo-frame"><img [src]="tournament()!.image" alt="" /></figure>
            }
            <div class="v2-head-text">
            <h1 class="v2-title">{{ tournament()!.name }}</h1>
            <dl class="v2-facts">
              <div>
                <dt>{{ 'TOURNAMENT_FORM.TYPE' | translate }}</dt>
                <dd>{{ typeLabels[tournament()!.type] | translate }}</dd>
              </div>
              <div>
                <dt>{{ 'TOURNAMENT_DETAIL.STATUS' | translate }}</dt>
                <dd>{{ statusLabels[tournament()!.status] | translate }}</dd>
              </div>
              @if (tournament()!.location) {
                <div>
                  <dt>{{ 'TOURNAMENT_FORM.LOCATION' | translate }}</dt>
                  <dd>{{ tournament()!.location }}</dd>
                </div>
              }
              <div>
                <dt>{{ 'UI_V2.DATES' | translate }}</dt>
                <dd>{{ dateRange() }}</dd>
              </div>
            </dl>
            </div>
          </div>
        </header>

        <!-- The tournament in figures: the bar rule opens it, hairlines part it -->
        <div class="v2-container">
          <div class="v2-figures">
            <div class="v2-figure">
              <div class="v2-figure-value">{{ teamCount() }}<span class="v2-figure-of">/{{ tournament()!.numberOfTeams }}</span></div>
              <div class="v2-figure-label">{{ 'UI_V2.PLAYERS' | translate }}</div>
            </div>
            <div class="v2-figure">
              <div class="v2-figure-value">{{ playedCount() }}<span class="v2-figure-of">/{{ matches().length }}</span></div>
              <div class="v2-figure-label">{{ 'UI_V2.PLAYED' | translate }}</div>
            </div>
            <div class="v2-figure" [class.v2-figure--volt]="remainingCount() > 0">
              <div class="v2-figure-value">{{ remainingCount() }}</div>
              <div class="v2-figure-label">{{ 'UI_V2.REMAINING' | translate }}</div>
            </div>
          </div>

          @if (auth.isAdmin() && tournament()!.status !== 'completed' && canEndTournament()) {
            <div class="v2-actions">
              <button class="v2-btn v2-btn--primary" [disabled]="isSavingStatus()" (click)="endTournament()">
                <span class="material-icons text-[18px]">emoji_events</span>
                {{ isSavingStatus() ? '…' : ('TOURNAMENT_DETAIL.END' | translate) }}
              </button>
            </div>
          }
        </div>

        @if (shareLinkVisible(); as link) {
          <div class="v2-container pt-4">
            <div class="flex items-center gap-2">
              <input #shareLinkInput readonly class="input-field flex-1 text-xs" [value]="link" (click)="shareLinkInput.select()" />
              <button
                type="button"
                class="w-9 h-9 flex items-center justify-center text-gray-400 shrink-0"
                (click)="shareLinkVisible.set(null)"
                [attr.aria-label]="'COMMON.CLOSE' | translate"
              >
                <span class="material-icons text-[18px]">close</span>
              </button>
            </div>
            <p class="text-xs text-gray-400 mt-1">{{ 'COMMON.SHARE_MANUAL_HINT' | translate }}</p>
          </div>
        }

        <!-- The sheet's index -->
        <div class="sticky-tabs v2-tabs mt-4" role="tablist" [attr.aria-label]="'UI_V2.SECTIONS' | translate">
          <div class="v2-container flex">
            @for (tab of tabs(); track tab.key) {
              <button
                class="v2-tab"
                role="tab"
                [attr.aria-selected]="visibleTab() === tab.key"
                (click)="activeTab.set(tab.key)"
              >
                <span class="sm:hidden">{{ tab.short | translate }}</span>
                <span class="hidden sm:inline">{{ tab.label | translate }}</span>
              </button>
            }
          </div>
        </div>

        <div class="v2-container v2-panel swipe-panel" appSwipe (swipeLeft)="nextTab()" (swipeRight)="prevTab()">
          <app-tournament-tab-panel
            [tournament]="tournament()!"
            [tab]="visibleTab()"
            [matches]="matches()"
            [canGenerate]="canGenerateFixtures()"
            (goToTab)="openTab($event)"
          />
        </div>

        <div class="v2-switch-back">
          <button type="button" class="v2-link" (click)="ui.set('v1')">{{ 'UI_V2.BACK_TO_OLD' | translate }}</button>
        </div>
      </div>
    }
  `,
})
export class TournamentDetailV2Component extends TournamentDetailComponent {
  private teamService = inject(TeamService);
  ui = inject(UiVersionService);
  statusLabels = TOURNAMENT_STATUS_LABELS;

  private teams = toSignal(this.teamService.streamByTournament(this.id), { initialValue: [] as Team[] });
  teamCount = computed(() => this.teams().length);
  playedCount = computed(() => this.matches().filter((m) => m.status === 'completed').length);
  remainingCount = computed(() => this.matches().length - this.playedCount());
}
