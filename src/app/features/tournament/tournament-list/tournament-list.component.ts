import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { TournamentService } from '../tournament.service';
import { AuthService } from '../../../core/services/auth.service';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state.component';
import {
  TOURNAMENT_STATUS_LABELS,
  TOURNAMENT_TYPE_LABELS,
  TournamentStatus,
} from '../../../models/tournament.model';

type FilterTab = 'all' | TournamentStatus;

@Component({
  selector: 'app-tournament-list',
  standalone: true,
  imports: [CommonModule, RouterLink, EmptyStateComponent, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-content-area px-4 pt-4 max-w-3xl mx-auto">
      <div class="flex items-center justify-between mb-4">
        <h1 class="text-xl font-semibold">{{ 'NAV.TOURNAMENTS' | translate }}</h1>
        @if (auth.isAdmin()) {
          <a routerLink="/tournaments/create" class="btn-create">
            <span class="btn-create-icon"><span class="material-icons text-[20px]">add</span></span>
            {{ 'TOURNAMENT_LIST.CREATE_TOURNAMENT' | translate }}
          </a>
        }
      </div>

      <div class="flex gap-2 overflow-x-auto pb-3 -mx-4 px-4">
        @for (tab of tabs; track tab.value) {
          <button
            class="px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap"
            [class]="activeTab() === tab.value ? 'bg-primary-500 text-white' : 'bg-white border border-gray-200 text-gray-600'"
            (click)="pickedTab.set(tab.value)"
          >
            {{ tab.label | translate }}
          </button>
        }
      </div>

      @if (!loaded()) {
        <div class="flex flex-col gap-3 mt-2" aria-busy="true">
          @for (i of [1, 2, 3]; track i) {
            <div class="card flex gap-3 animate-pulse">
              <div class="w-16 h-16 rounded-xl bg-surface-muted shrink-0"></div>
              <div class="flex-1 flex flex-col gap-2 py-1">
                <div class="h-4 w-3/4 rounded bg-surface-muted"></div>
                <div class="h-3 w-1/3 rounded bg-surface-muted"></div>
                <div class="h-5 w-1/2 rounded-full bg-surface-muted"></div>
              </div>
            </div>
          }
        </div>
      } @else if (filtered().length === 0) {
        <app-empty-state icon="emoji_events" [title]="'TOURNAMENT_LIST.EMPTY_TITLE' | translate" [subtitle]="'TOURNAMENT_LIST.EMPTY_SUBTITLE' | translate" />
      } @else {
        <div class="flex flex-col gap-3 mt-2">
          @for (t of filtered(); track t.id) {
            <a
              [routerLink]="['/tournaments', t.id]"
              class="card flex gap-3 no-underline text-inherit border-l-4"
              [class]="t.status === 'completed' ? 'border-accent-red ring-1 ring-accent-red/30' : 'border-accent-amber'"
              [style.background-color]="t.status === 'completed' ? 'rgba(229, 72, 77, 0.12)' : 'rgba(245, 166, 35, 0.12)'"
            >
              <div class="w-16 h-16 rounded-xl bg-primary-50 flex items-center justify-center overflow-hidden shrink-0">
                @if (t.image) {
                  <img [src]="t.image" [alt]="t.name" class="w-full h-full object-cover" width="64" height="64" />
                } @else {
                  <span class="material-icons text-primary-400 text-2xl">emoji_events</span>
                }
              </div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold truncate">{{ t.name }}</div>
                <div class="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
                  <span class="material-icons text-[14px]">place</span>{{ t.location }}
                </div>
                <div class="flex flex-wrap items-center gap-1.5 mt-1.5 w-full">
                  <span class="badge inline-flex items-center gap-1 whitespace-nowrap" [class]="statusClasses(t.status)">
                    @if (t.status === 'completed') { <span class="material-icons text-[12px]">flag</span> }
                    {{ statusLabels[t.status] | translate }}
                  </span>
                  <span
                    class="badge text-white font-semibold max-w-full truncate"
                    style="background-color: #3b82f6"
                  >{{ 'TOURNAMENT_LIST.FORMAT_LABEL' | translate }}: {{ typeLabels[t.type] | translate }}</span>
                </div>
              </div>
            </a>
          }
        </div>
      }
    </div>
  `,
})
export class TournamentListComponent {
  private tournamentService = inject(TournamentService);
  auth = inject(AuthService);
  typeLabels = TOURNAMENT_TYPE_LABELS;
  statusLabels = TOURNAMENT_STATUS_LABELS;

  /** null until the user picks a tab themselves. */
  pickedTab = signal<FilterTab | null>(null);

  /** Defaults to the ongoing tournaments — what people open this page for — falling back to all
   *  of them when nothing is in progress, rather than greeting everyone with an empty list. */
  activeTab = computed<FilterTab>(() => {
    const picked = this.pickedTab();
    if (picked) return picked;
    return this.tournaments().some((t) => t.status === 'in_progress') || !this.loaded() ? 'in_progress' : 'all';
  });
  tabs: { label: string; value: FilterTab }[] = [
    { label: 'TOURNAMENT_LIST.TAB_ALL', value: 'all' },
    { label: 'TOURNAMENT_STATUS.IN_PROGRESS', value: 'in_progress' },
    { label: 'TOURNAMENT_STATUS.COMPLETED', value: 'completed' },
  ];

  tournaments = this.tournamentService.all;
  loaded = this.tournamentService.loaded;

  filtered = computed(() => {
    const tab = this.activeTab();
    const list = this.tournaments();
    return tab === 'all' ? list : list.filter((t) => t.status === tab);
  });

  statusClasses(status: TournamentStatus): string {
    return status === 'completed'
      ? 'bg-accent-red text-white'
      : 'bg-accent-amber text-white';
  }
}
