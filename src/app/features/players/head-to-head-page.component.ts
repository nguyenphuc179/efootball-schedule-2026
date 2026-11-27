import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { RankingService, ManagerRank, PlayerMatch, headToHead, playerKeyOf, playerScoreText } from '../ranking/ranking.service';
import { ManagerImageService } from '../ranking/manager-image.service';
import { TournamentService } from '../tournament/tournament.service';
import { AppSelectComponent, AppSelectOption } from '../../shared/components/app-select/app-select.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { initialsAvatar } from '../../shared/utils/avatar.util';
import { H2HExport, H2HSide, downloadBlob, renderHeadToHeadPng, shareImage } from '../tournament/team-match/team-match-export.util';

/** Left player's accent, right player's accent, and the gold both of them are playing for. */
const SIDE_A = '#38bdf8';
const SIDE_B = '#fb7185';
const GOLD = '#f5a623';

/**
 * `/head-to-head?a=<key>&b=<key>` — two players' all-time record against each other across every
 * tournament. The pick lives in the URL so a comparison can be shared as a link.
 *
 * The match-up card is a self-contained dark "arena" (its own background in either theme) so it
 * reads as a poster rather than another white panel — and so it matches the shared PNG.
 */
@Component({
  selector: 'app-head-to-head-page',
  standalone: true,
  imports: [RouterLink, TranslatePipe, AppSelectComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-content-area px-4 pt-4 max-w-2xl mx-auto">
      <div class="flex items-center justify-between gap-3 mb-4">
        <h1 class="text-xl font-semibold">{{ 'H2H.TITLE' | translate }}</h1>
        @if (canExport()) {
          <div class="flex items-center gap-2 shrink-0">
            <button data-export="h2h" class="btn-secondary flex items-center gap-1.5 !py-2 !px-3 text-sm" (click)="download()">
              <span class="material-icons text-[18px]">download</span>{{ 'TEAM_MATCH.DOWNLOAD' | translate }}
            </button>
            <button class="btn-secondary flex items-center gap-1.5 !py-2 !px-3 text-sm" (click)="share()">
              <span class="material-icons text-[18px]">share</span>{{ 'TEAM_MATCH.SHARE' | translate }}
            </button>
          </div>
        }
      </div>
      @if (shareMessage(); as msg) {
        <p class="text-xs text-primary-700 text-right -mt-2 mb-3">{{ msg }}</p>
      }

      <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 mb-4">
        <app-select class="min-w-0" [value]="a() ?? ''" [options]="optionsFor('a')" [placeholder]="'H2H.PICK_PLAYER' | translate" (valueChange)="pick('a', $event)" />
        <span class="w-8 h-8 rounded-full bg-gray-100 text-gray-500 text-[11px] font-semibold flex items-center justify-center shrink-0">VS</span>
        <app-select class="min-w-0" [value]="b() ?? ''" [options]="optionsFor('b')" [placeholder]="'H2H.PICK_PLAYER' | translate" (valueChange)="pick('b', $event)" />
      </div>

      @if (playerA() && playerB()) {
        @let s = summary();

        <!-- The arena: both faces, the running score, and who is on top -->
        <div
          class="relative overflow-hidden rounded-2xl mb-5 ring-1 ring-white/10 shadow-[0_20px_45px_-24px_rgba(8,14,22,0.9)]"
          style="background-image:
            radial-gradient(115% 80% at 0% 0%, rgba(56,189,248,0.30) 0%, rgba(56,189,248,0) 55%),
            radial-gradient(115% 80% at 100% 100%, rgba(251,113,133,0.30) 0%, rgba(251,113,133,0) 55%),
            linear-gradient(135deg, #18232f 0%, #0e1620 100%)"
        >
          <!-- the line the two sides meet on -->
          <div class="absolute inset-y-0 left-1/2 w-px bg-white/10 -skew-x-[14deg]"></div>

          <div class="relative px-3 sm:px-5 pt-5 pb-4">
            <div class="grid grid-cols-[1fr_auto_1fr] items-start gap-1 sm:gap-4">
              @for (side of sides; track side) {
                @if (side === 'mid') {
                  <div class="flex flex-col items-center gap-1.5 shrink-0 pt-3">
                    <span class="text-[10px] font-semibold tracking-[0.25em] text-white/35 leading-none">VS</span>
                    <span class="text-4xl sm:text-5xl font-semibold tabular-nums whitespace-nowrap leading-none">
                      <span [style.color]="s.aWins > s.bWins ? gold : '#ffffff'">{{ s.aWins }}</span>
                      <span class="text-white/25 mx-1">-</span>
                      <span [style.color]="s.bWins > s.aWins ? gold : '#ffffff'">{{ s.bWins }}</span>
                    </span>
                    <span class="text-[10px] font-semibold text-white/40 text-center leading-tight">{{ 'H2H.WINS' | translate }}</span>
                  </div>
                } @else {
                  @let p = side === 'a' ? playerA()! : playerB()!;
                  @let lead = leads(side);
                  <a [routerLink]="['/players', keyOf(p)]" class="flex flex-col items-center gap-2 text-center no-underline text-inherit min-w-0">
                    <span class="relative shrink-0">
                      @if (lead) {
                        <span class="material-icons absolute -top-2.5 left-1/2 -translate-x-1/2 text-[20px] z-10" [style.color]="gold">emoji_events</span>
                      }
                      <span
                        class="w-[72px] h-[72px] sm:w-24 sm:h-24 rounded-full overflow-hidden flex items-center justify-center text-xl sm:text-2xl font-semibold border-[3px]"
                        [style.background-color]="avatar(p).bg"
                        [style.color]="avatar(p).fg"
                        [style.border-color]="lead ? gold : accent(side)"
                        [style.box-shadow]="'0 12px 32px -14px ' + (lead ? gold : accent(side))"
                      >
                        @if (portrait(p); as url) {
                          <img [src]="url" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" />
                        } @else {
                          {{ avatar(p).initials }}
                        }
                      </span>
                    </span>
                    <span class="text-sm sm:text-base font-semibold text-white truncate max-w-full">{{ p.manager }}</span>
                    @if (s.played) {
                      <span class="text-[11px] font-semibold tabular-nums" [style.color]="accent(side)">
                        {{ winRate(side === 'a' ? s.aWins : s.bWins) }}%
                      </span>
                    }
                  </a>
                }
              }
            </div>

            @if (s.played) {
              <!-- who has owned this match-up: wins | draws | wins -->
              <div class="mt-5 flex h-2.5 rounded-full overflow-hidden bg-white/10">
                <span class="h-full" [style.width.%]="slice(s.aWins)" [style.background-image]="'linear-gradient(90deg, #0ea5e9, ' + sideA + ')'"></span>
                <span class="h-full bg-white/25" [style.width.%]="slice(s.draws)"></span>
                <span class="h-full" [style.width.%]="slice(s.bWins)" [style.background-image]="'linear-gradient(90deg, ' + sideB + ', #f43f5e)'"></span>
              </div>
              <div class="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-white/45">
                <span>{{ s.aWins }}</span>
                <span>{{ 'H2H.DRAWS' | translate: { count: s.draws } }}</span>
                <span>{{ s.bWins }}</span>
              </div>

              <div class="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-white/10 text-center">
                <div>
                  <div class="text-lg font-semibold text-white tabular-nums">{{ s.played }}</div>
                  <div class="text-[10px] font-semibold text-white/40">{{ 'MY_OVERVIEW.PLAYED' | translate }}</div>
                </div>
                <div>
                  <div class="text-lg font-semibold text-white tabular-nums">{{ s.aGoals }} - {{ s.bGoals }}</div>
                  <div class="text-[10px] font-semibold text-white/40">{{ 'H2H.GOALS' | translate }}</div>
                </div>
                <div>
                  <div class="flex items-center justify-center gap-1 h-7">
                    @for (pm of form(); track pm.match.id) {
                      <span class="w-5 h-5 rounded text-[10px] font-semibold flex items-center justify-center" [class]="outcomeClass(pm)">{{ 'MY_OVERVIEW.OUTCOME_' + pm.result | translate }}</span>
                    }
                  </div>
                  <div class="text-[10px] font-semibold text-white/40">{{ 'STANDINGS_VIEW.FORM' | translate }}</div>
                </div>
              </div>
            }
          </div>
        </div>

        @if (s.played) {
          <h2 class="text-sm font-semibold text-gray-500 mb-2">{{ 'H2H.MEETINGS' | translate }}</h2>
          <div class="flex flex-col gap-2">
            @for (pm of s.matches; track pm.match.id) {
              <a [routerLink]="['/tournaments', pm.match.tournamentId]" class="card !p-0 overflow-hidden flex items-stretch no-underline text-inherit">
                <span class="w-1.5 shrink-0" [class]="outcomeBar(pm)"></span>
                <span class="flex flex-1 items-center gap-3 min-w-0 pl-3 pr-3 py-2.5">
                  <span class="w-7 h-7 rounded-lg text-[11px] font-semibold flex items-center justify-center shrink-0" [class]="outcomeClass(pm)">{{ 'MY_OVERVIEW.OUTCOME_' + pm.result | translate }}</span>
                  <span class="flex-1 min-w-0 leading-tight">
                    <span class="block text-sm font-semibold truncate">{{ tournamentName(pm.match.tournamentId) }}</span>
                    @if (pm.club || pm.opponentClub) {
                      <span class="block text-[11px] text-gray-400 truncate">{{ pm.club || '?' }} <span class="text-gray-300">vs</span> {{ pm.opponentClub || '?' }}</span>
                    }
                  </span>
                  <span class="shrink-0 rounded-lg bg-gray-100 px-2.5 py-1 text-sm font-semibold tabular-nums whitespace-nowrap">{{ score(pm) }}</span>
                </span>
              </a>
            }
          </div>
          <p class="text-[11px] text-gray-400 mt-2">{{ 'H2H.SCORE_HINT' | translate: { name: playerA()!.manager } }}</p>
        } @else {
          <!-- data-h2h-empty: tells the Telegram capture tool there is no image to wait for -->
          <app-empty-state data-h2h-empty icon="sports_kabaddi" [title]="'H2H.NEVER_MET' | translate" />
        }
      } @else {
        <app-empty-state icon="compare_arrows" [title]="'H2H.PICK_TWO_TITLE' | translate" [subtitle]="'H2H.PICK_TWO_SUBTITLE' | translate" />
      }
    </div>
  `,
})
export class HeadToHeadPageComponent {
  /** Query params (`withComponentInputBinding`). */
  readonly a = input<string>();
  readonly b = input<string>();

  private ranking = inject(RankingService);
  private images = inject(ManagerImageService);
  private tournaments = inject(TournamentService);
  private router = inject(Router);
  private translate = inject(TranslateService);

  readonly sides = ['a', 'mid', 'b'] as const;
  readonly sideA = SIDE_A;
  readonly sideB = SIDE_B;
  readonly gold = GOLD;

  playerA = computed(() => (this.a() ? this.ranking.byKey(this.a()!) : undefined));
  playerB = computed(() => (this.b() ? this.ranking.byKey(this.b()!) : undefined));

  summary = computed(() => headToHead(this.ranking.matchesByPlayer().get(this.a() ?? '') ?? [], this.b() ?? ''));
  winRate(wins: number): number {
    const played = this.summary().played;
    return played ? Math.round((wins / played) * 100) : 0;
  }

  accent(side: 'a' | 'b'): string {
    return side === 'a' ? SIDE_A : SIDE_B;
  }

  /** Whoever is ahead on wins wears the crown; level means nobody does. */
  leads(side: 'a' | 'b'): boolean {
    const s = this.summary();
    return side === 'a' ? s.aWins > s.bWins : s.bWins > s.aWins;
  }

  /** A slice of the dominance bar, as a percentage of every meeting. */
  slice(count: number): number {
    const played = this.summary().played;
    return played ? (count / played) * 100 : 0;
  }

  /** The last five meetings, oldest first, for the form strip. */
  form = computed(() => this.summary().matches.slice(0, 5).reverse());

  /** Everyone on the leaderboard except whoever is already picked on the other side. */
  optionsFor(side: 'a' | 'b'): AppSelectOption[] {
    const other = side === 'a' ? this.b() : this.a();
    return this.ranking
      .ranking()
      .filter((r) => playerKeyOf(r) !== other)
      .map((r) => ({ value: playerKeyOf(r), label: r.manager }));
  }

  pick(side: 'a' | 'b', key: string): void {
    this.router.navigate([], { queryParams: { [side]: key || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  canExport = computed(() => !!this.playerA() && !!this.playerB() && this.summary().played > 0);

  shareMessage = signal<string | null>(null);
  private shareTimer?: ReturnType<typeof setTimeout>;

  /** Result colours for the canvas, which can't reach the Tailwind classes the page uses. */
  private outcomeColor(result: PlayerMatch['result']): string {
    return result === 'W' ? '#0fa863' : result === 'L' ? '#e5484d' : '#55637a';
  }

  /** The same arena as on screen, laid out for the downloaded / shared image. */
  private exportData(): H2HExport {
    const s = this.summary();
    const side = (p: ManagerRank, which: 'a' | 'b'): H2HSide => ({
      name: p.manager,
      winRate: this.winRate(which === 'a' ? s.aWins : s.bWins) + '%',
      leader: this.leads(which),
      avatar: { ...initialsAvatar(p.manager), src: this.portrait(p) ?? null },
    });
    return {
      left: side(this.playerA()!, 'a'),
      right: side(this.playerB()!, 'b'),
      leftWins: s.aWins,
      rightWins: s.bWins,
      draws: s.draws,
      winsLabel: this.translate.instant('H2H.WINS'),
      drawsLabel: this.translate.instant('H2H.DRAWS', { count: s.draws }),
      stats: [
        { value: String(s.played), label: this.translate.instant('MY_OVERVIEW.PLAYED') },
        { value: s.aGoals + ' - ' + s.bGoals, label: this.translate.instant('H2H.GOALS') },
      ],
      form: this.form().map((pm) => ({
        outcome: this.translate.instant('MY_OVERVIEW.OUTCOME_' + pm.result),
        color: this.outcomeColor(pm.result),
      })),
      formLabel: this.translate.instant('STANDINGS_VIEW.FORM'),
      meetingsTitle: this.translate.instant('H2H.MEETINGS'),
      meetings: s.matches.map((pm) => ({
        outcome: this.translate.instant('MY_OVERVIEW.OUTCOME_' + pm.result),
        color: this.outcomeColor(pm.result),
        title: this.tournamentName(pm.match.tournamentId),
        sub: pm.club || pm.opponentClub ? (pm.club || '?') + ' vs ' + (pm.opponentClub || '?') : '',
        score: playerScoreText(pm),
      })),
      hint: this.translate.instant('H2H.SCORE_HINT', { name: this.playerA()!.manager }),
    };
  }

  private exportTitle(): string {
    return this.playerA()!.manager + ' vs ' + this.playerB()!.manager;
  }

  private image(): Promise<Blob> {
    const title = this.translate.instant('H2H.TITLE') + ' · ' + this.exportTitle();
    return renderHeadToHeadPng(title, this.exportData()).then((b) => {
      if (!b) throw new Error('no image');
      return b;
    });
  }

  async download(): Promise<void> {
    const blob = await this.image().catch(() => null);
    if (blob) downloadBlob(blob, this.exportTitle() + '.png');
  }

  /** These two may have met across several tournaments — paste into the newest one that has a group. */
  private groupUrl(): string | null {
    for (const pm of this.summary().matches) {
      const url = this.tournamentById().get(pm.match.tournamentId)?.facebookGroupUrl;
      if (url) return url;
    }
    return null;
  }

  async share(): Promise<void> {
    const result = await shareImage(this.image(), this.exportTitle(), this.groupUrl());
    const key = { copied: 'TEAM_MATCH.SHARE_COPIED', 'copied-no-group': 'TEAM_MATCH.SHARE_NO_GROUP', failed: 'TEAM_MATCH.SHARE_FAILED' }[result as string];
    if (!key) return;
    this.shareMessage.set(this.translate.instant(key));
    clearTimeout(this.shareTimer);
    this.shareTimer = setTimeout(() => this.shareMessage.set(null), 9000);
  }

  keyOf(p: ManagerRank): string {
    return playerKeyOf(p);
  }

  avatar(p: ManagerRank) {
    return initialsAvatar(p.manager);
  }

  portrait(p: ManagerRank): string | undefined {
    return this.images.byManager().get(p.manager);
  }

  private tournamentById = computed(() => new Map(this.tournaments.all().map((t) => [t.id, t] as const)));
  tournamentName(id: string): string {
    return this.tournamentById().get(id)?.name ?? '';
  }

  score(pm: PlayerMatch): string {
    return playerScoreText(pm);
  }

  outcomeClass(pm: PlayerMatch): string {
    return pm.result === 'W' ? 'bg-primary-500 text-white' : pm.result === 'L' ? 'bg-accent-red text-white' : 'bg-gray-300 text-gray-700';
  }

  /** The stripe down the left edge of a meeting row, by result. */
  outcomeBar(pm: PlayerMatch): string {
    return pm.result === 'W' ? 'bg-primary-500' : pm.result === 'L' ? 'bg-accent-red' : 'bg-gray-300';
  }
}
