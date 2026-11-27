import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { switchMap } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmDialogComponent } from '../../../shared/components/confirm-dialog/confirm-dialog.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state.component';
import { MatchRowComponent } from '../../../shared/components/match-row/match-row.component';
import { deRoundName } from '../../../shared/utils/round-label.util';
import { playerLabel } from '../../../shared/utils/player-label.util';
import { Match } from '../../../models/match.model';
import { Team } from '../../../models/team.model';
import { MatchService } from '../../fixtures/match.service';
import { TeamService } from '../../teams/team.service';
import { TeamAvatarService } from '../../teams/team-avatar.service';
import { DoubleElimService } from '../../fixtures/double-elim.service';
import {
  DeSection,
  deChampion,
  deMatchNo,
  deRoundBase,
  deSection,
  deSyncNeeded,
  doubleElimByes,
  doubleElimMatchCount,
  isDoubleElimRound,
  planDoubleElimSync,
} from '../../fixtures/double-elim.util';
import { FinalStageSeedDialogComponent } from '../../fixtures/final-stage-seed-dialog.component';
import { DE_SECTION_TITLES, DoubleElimBracketComponent, deSlotLabel, deSlotScore } from './double-elim-bracket.component';
import { DE_BOX, layoutDoubleElim } from './double-elim-layout';
import { DeExportSlot, renderDoubleElimChartPng, renderDoubleElimListPng } from './double-elim-export.util';
import { TelegramSendButtonComponent } from '../../telegram/telegram-send-button.component';
import { downloadBlob, shareImage } from '../team-match/team-match-export.util';
import { matchWinner } from '../../../models/match.model';

type Filter = 'all' | DeSection;

/**
 * The bracket tab of a `double_elim` ("nhánh thắng / nhánh thua") tournament: draws the bracket
 * from the entered players (random wheel or manual order, via the shared seed dialog), then lists
 * every match by round — or charts the winners bracket, losers bracket and grand final.
 *
 * Slots fill in from results through `DoubleElimService.sync()` — run after each saved result and,
 * because a team manager's save can't update other matches (firestore.rules), again here whenever
 * an admin has the tab open and something is waiting to be filled.
 */
@Component({
  selector: 'app-double-elim',
  standalone: true,
  imports: [
    CommonModule,
    MatchRowComponent,
    DoubleElimBracketComponent,
    EmptyStateComponent,
    TelegramSendButtonComponent,
    TranslatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-4">
      @if (!hasBracket()) {
        @if ((auth.isAdmin() || canGenerate()) && !locked()) {
          @if (teamCount() >= 2) {
            <div class="flex flex-col gap-1">
              <p class="text-sm text-gray-600">
                {{ 'DOUBLE_ELIM.TEAMS_ENTERED' | translate: { count: teamCount(), matches: matchCount() } }}
              </p>
              @if (byes() > 0) {
                <p class="text-xs text-gray-400">{{ 'DOUBLE_ELIM.BYES_HINT' | translate: { count: byes() } }}</p>
              }
              <p class="text-xs text-gray-400">{{ 'DOUBLE_ELIM.RULES_HINT' | translate }}</p>
            </div>
            <button class="btn-primary self-start flex items-center gap-1 !py-2 !px-4 text-sm" (click)="openSeedDialog()">
              <span class="material-icons text-[18px]">account_tree</span>
              {{ 'DOUBLE_ELIM.GENERATE' | translate }}
            </button>
          } @else {
            <app-empty-state
              icon="groups"
              [title]="'FINAL_STAGE.NOT_ENOUGH_TEAMS_TITLE' | translate"
              [subtitle]="'FINAL_STAGE.NOT_ENOUGH_TEAMS_SUBTITLE' | translate"
            />
          }
        } @else {
          <app-empty-state
            icon="account_tree"
            [title]="'FINAL_STAGE.NOT_SET_UP_TITLE' | translate"
            [subtitle]="'FINAL_STAGE.NOT_SET_UP_SUBTITLE' | translate"
          />
        }
      } @else {
        @if (championLabel(); as champ) {
          <div
            class="card !py-3 flex items-center gap-3 border bg-amber-50 border-amber-200"
          >
            <span class="w-9 h-9 rounded-full bg-accent-amber text-white flex items-center justify-center shrink-0">
              <span class="material-icons text-[20px]">emoji_events</span>
            </span>
            <div class="min-w-0">
              <div class="text-[11px] font-semibold text-amber-600">{{ 'TOURNAMENT_OVERVIEW.CHAMPION' | translate }}</div>
              <div class="font-semibold truncate">{{ champ }}</div>
            </div>
          </div>
        }

        <div class="flex flex-wrap items-center gap-2">
          @if (view() === 'list') {
            @for (f of filters; track f.value) {
              <button
                class="px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
                [class]="activeFilter() === f.value ? 'bg-primary-500 text-white' : 'bg-white border border-gray-200 text-gray-600'"
                (click)="activeFilter.set(f.value)"
              >
                {{ f.label | translate }}
              </button>
            }
          }

          @if (auth.isAdmin() && !locked()) {
            <button
              class="btn-primary shrink-0 flex items-center gap-1 !py-2 !px-2.5 sm:!px-3 text-sm"
              (click)="onReseedClick()"
              [attr.aria-label]="'DOUBLE_ELIM.RESEED' | translate"
              [title]="'DOUBLE_ELIM.RESEED' | translate"
            >
              <span class="material-icons text-[18px]">auto_fix_high</span>
              <span class="hidden sm:inline">{{ 'DOUBLE_ELIM.RESEED' | translate }}</span>
            </button>
          }

          <div class="flex rounded-lg bg-gray-100 p-1 text-xs font-semibold shrink-0 ml-auto">
            @for (v of views; track v) {
              <button
                class="px-2.5 sm:px-3 py-1 rounded-md flex items-center"
                [class]="view() === v ? 'bg-white shadow-sm text-primary-700' : 'text-gray-500'"
                (click)="view.set(v)"
                [attr.aria-label]="(v === 'chart' ? 'FINAL_STAGE.CHART' : 'FINAL_STAGE.LIST') | translate"
              >
                <span class="material-icons text-[16px] sm:hidden">{{ v === 'chart' ? 'account_tree' : 'view_list' }}</span>
                <span class="hidden sm:inline">{{ (v === 'chart' ? 'FINAL_STAGE.CHART' : 'FINAL_STAGE.LIST') | translate }}</span>
              </button>
            }
          </div>
        </div>

        <p class="text-xs text-gray-400">{{ 'DOUBLE_ELIM.RULES_HINT' | translate }}</p>

        <!-- Image of whichever view is showing (chart, or the list with its current filter). -->
        <div class="flex flex-col items-end gap-1">
          <div class="flex items-center justify-end gap-2 flex-wrap">
            <button class="btn-secondary flex items-center gap-1.5 !py-2 !px-4 text-sm" (click)="download()">
              <span class="material-icons text-[18px]">download</span>{{ 'TEAM_MATCH.DOWNLOAD' | translate }}
            </button>
            <button class="btn-secondary flex items-center gap-1.5 !py-2 !px-4 text-sm" (click)="share()">
              <span class="material-icons text-[18px]">share</span>{{ 'TEAM_MATCH.SHARE' | translate }}
            </button>
            <app-telegram-send-button [render]="imageFn" [caption]="imageTitle()" [filename]="imageTitle() + '.png'" />
          </div>
          @if (shareMessage()) {
            <p class="text-xs text-gray-500 text-right">{{ shareMessage() }}</p>
          }
        </div>

        @if (view() === 'chart') {
          <app-double-elim-bracket [matches]="deMatches()" [managers]="managerByTeam()" />
        } @else {
          @for (grp of matchGroups(); track grp.base) {
            <div class="flex flex-col gap-2">
              <h3 class="text-xs font-semibold text-gray-400">{{ grp.label }}</h3>
              @if (grp.base === 'GF' && showResetHint()) {
                <p class="text-xs text-gray-400 -mt-1">{{ 'DOUBLE_ELIM.RESET_HINT' | translate }}</p>
              }
              @for (mt of grp.matches; track mt.id) {
                <div class="flex items-center gap-2">
                  <span class="w-8 shrink-0 text-right text-xs font-semibold text-gray-400 tabular-nums">#{{ matchNo(mt) }}</span>
                  <app-match-row
                    class="flex-1 min-w-0"
                    [match]="mt"
                    [managers]="managerByTeam()"
                    [avatars]="avatarsByTeam()"
                    [showRound]="false"
                    [showResultLink]="canEditResult(mt) && !!mt.homeTeamId && !!mt.awayTeamId"
                  />
                </div>
              }
            </div>
          } @empty {
            <p class="text-sm text-gray-400 py-4 text-center">{{ 'FINAL_STAGE.NO_MATCHES' | translate }}</p>
          }
        }
      }

      @if (errorMsg()) {
        <p class="text-sm text-accent-red">{{ errorMsg() }}</p>
      }
    </div>
  `,
})
export class DoubleElimComponent {
  readonly tournamentId = input.required<string>();
  /** When the tournament is completed, hide the draw controls (and stop auto-syncing). */
  readonly locked = input(false);
  /** True for admin OR the manager designated to press Generate (see "Phân quyền" tab). */
  readonly canGenerate = input(false);
  /** Heads the downloaded / shared image. */
  readonly tournamentName = input('');
  /** Facebook group the Share button opens after copying the image (see `shareImage`). */
  readonly groupUrl = input<string | null>(null);

  private matchService = inject(MatchService);
  private teamService = inject(TeamService);
  private teamAvatars = inject(TeamAvatarService);
  private doubleElim = inject(DoubleElimService);
  private dialog = inject(MatDialog);
  private breakpoints = inject(BreakpointObserver);
  private translate = inject(TranslateService);
  auth = inject(AuthService);

  readonly views = ['list', 'chart'] as const;
  readonly filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'FINAL_STAGE.FILTER_ALL' },
    { value: 'WB', label: 'DOUBLE_ELIM.WINNERS_BRACKET' },
    { value: 'LB', label: 'DOUBLE_ELIM.LOSERS_BRACKET' },
    { value: 'GF', label: 'DOUBLE_ELIM.FINALS' },
  ];

  view = signal<'list' | 'chart'>('list');
  activeFilter = signal<Filter>('all');
  errorMsg = signal<string | null>(null);

  private matches = toSignal(
    toObservable(this.tournamentId).pipe(switchMap((id) => this.matchService.streamByTournament(id))),
    { initialValue: [] as Match[] }
  );

  private teams = toSignal(
    toObservable(this.tournamentId).pipe(switchMap((id) => this.teamService.streamByTournament(id))),
    { initialValue: [] as Team[] }
  );

  deMatches = computed(() =>
    this.matches()
      .filter((m) => isDoubleElimRound(m.round))
      .sort((a, b) => deMatchNo(a.round) - deMatchNo(b.round))
  );
  hasBracket = computed(() => this.deMatches().length > 0);

  teamCount = computed(() => this.teams().length);
  matchCount = computed(() => doubleElimMatchCount(this.teamCount()));
  byes = computed(() => doubleElimByes(this.teamCount()));

  managerByTeam = computed(() =>
    Object.fromEntries(this.teams().filter((t) => t.manager).map((t) => [t.id, t.manager]))
  );
  avatarsByTeam = computed(() => this.teamAvatars.byId(this.teams()));

  private myTeamIds = computed(() => {
    const uid = this.auth.firebaseUser()?.uid;
    return new Set(uid ? this.teams().filter((t) => t.managerUid === uid).map((t) => t.id) : []);
  });

  /** Admin edits any result; a manager only their own team's matches (enforced by firestore.rules). */
  canEditResult(match: Match): boolean {
    return this.auth.isAdmin() || this.myTeamIds().has(match.homeTeamId) || this.myTeamIds().has(match.awayTeamId);
  }

  championLabel = computed(() => {
    const champ = deChampion(this.deMatches());
    return champ ? playerLabel(champ.name, this.managerByTeam()[champ.id]) : null;
  });

  /** The grand final is still to play and no reset exists yet — explain when one gets added. */
  showResetHint = computed(() => {
    const de = this.deMatches();
    const gf = de.find((m) => deRoundBase(m.round) === 'GF');
    return !!gf && gf.status !== 'completed' && !de.some((m) => deRoundBase(m.round) === 'GFR');
  });

  /** One heading per round ("Nhánh thắng · Vòng 1", "Chung kết tổng", …), in play order. */
  matchGroups = computed(() => {
    this.translate.currentLang();
    const filter = this.activeFilter();
    const groups: { base: string; label: string; matches: Match[] }[] = [];
    for (const m of this.deMatches()) {
      if (filter !== 'all' && deSection(m.round) !== filter) continue;
      // The reset sits under the grand final's heading.
      const base = deRoundBase(m.round) === 'GFR' ? 'GF' : deRoundBase(m.round);
      let g = groups.find((x) => x.base === base);
      if (!g) {
        g = { base, label: deRoundName(base, this.translate), matches: [] };
        groups.push(g);
      }
      g.matches.push(m);
    }
    return groups;
  });

  matchNo(m: Match): number {
    return deMatchNo(m.round);
  }

  // --- Tải xuống / Chia sẻ ----------------------------------------------------------------

  shareMessage = signal<string | null>(null);
  private shareTimer: ReturnType<typeof setTimeout> | undefined;

  /** "<Giải> - Các trận đấu · Sơ đồ" / "… · Danh sách" (+ the list filter when one is picked). */
  imageTitle = computed(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const parts = [t('TOURNAMENT_DETAIL.TAB_BRACKET'), t(this.view() === 'chart' ? 'FINAL_STAGE.CHART' : 'FINAL_STAGE.LIST')];
    const filter = this.filters.find((f) => f.value === this.activeFilter());
    if (this.view() === 'list' && filter && filter.value !== 'all') parts.push(t(filter.label));
    const name = this.tournamentName();
    return (name ? name + ' - ' : '') + parts.join(' · ');
  });

  /** Bound to the Telegram button so it sends the same image as Download. */
  imageFn = () => this.image();

  private exportSlot(m: Match, side: 'home' | 'away'): DeExportSlot {
    const id = side === 'home' ? m.homeTeamId : m.awayTeamId;
    return {
      label: deSlotLabel(m, side, this.translate, this.managerByTeam()),
      score: deSlotScore(m, side),
      won: m.status === 'completed' && matchWinner(m) === side,
      muted: !id,
    };
  }

  private image(): Promise<Blob> {
    const champion = this.championLabel();
    const championLine = champion ? `${this.translate.instant('TOURNAMENT_OVERVIEW.CHAMPION')}: ${champion}` : null;
    const png =
      this.view() === 'chart'
        ? renderDoubleElimChartPng(
            this.imageTitle(),
            championLine,
            layoutDoubleElim(this.deMatches()).map((s) => ({
              title: this.translate.instant(DE_SECTION_TITLES[s.key]),
              columns: s.columns.map((c) => ({ label: deRoundName(c.base, this.translate, true), x: c.x })),
              boxes: s.nodes.map((n) => ({
                x: n.x,
                y: n.y,
                no: n.no,
                home: this.exportSlot(n.match, 'home'),
                away: this.exportSlot(n.match, 'away'),
              })),
              edges: s.edges,
              width: s.width,
              height: s.height,
            })),
            { boxW: DE_BOX.W, boxH: DE_BOX.H, slotH: DE_BOX.SLOT_H, labelH: DE_BOX.LABEL_H }
          )
        : renderDoubleElimListPng(
            this.imageTitle(),
            championLine,
            this.matchGroups().map((g) => ({
              title: g.label,
              hint: g.base === 'GF' && this.showResetHint() ? this.translate.instant('DOUBLE_ELIM.RESET_HINT') : undefined,
              rows: g.matches.map((m) => ({
                no: deMatchNo(m.round),
                home: this.exportSlot(m, 'home'),
                away: this.exportSlot(m, 'away'),
              })),
            }))
          );
    return png.then((b) => {
      if (!b) throw new Error('no image');
      return b;
    });
  }

  async download(): Promise<void> {
    const blob = await this.image().catch(() => null);
    if (blob) downloadBlob(blob, this.imageTitle() + '.png');
  }

  async share(): Promise<void> {
    const result = await shareImage(this.image(), this.imageTitle(), this.groupUrl());
    const key = { copied: 'TEAM_MATCH.SHARE_COPIED', 'copied-no-group': 'TEAM_MATCH.SHARE_NO_GROUP', failed: 'TEAM_MATCH.SHARE_FAILED' }[
      result as string
    ];
    if (!key) return;
    this.shareMessage.set(this.translate.instant(key));
    clearTimeout(this.shareTimer);
    this.shareTimer = setTimeout(() => this.shareMessage.set(null), 9000);
  }

  private syncing = false;

  constructor() {
    // Self-heal: fill any slot a result has decided but that couldn't be written at save time.
    effect(() => {
      const matches = this.deMatches();
      if (!this.auth.isAdmin() || this.locked() || this.syncing || matches.length === 0) return;
      if (!deSyncNeeded(planDoubleElimSync(matches))) return;
      this.syncing = true;
      this.doubleElim
        .sync(this.tournamentId())
        .catch(() => undefined)
        .finally(() => (this.syncing = false));
    });
  }

  /** Opens the seed dialog (wheel draw or drag order) with every entered player. */
  async openSeedDialog(): Promise<void> {
    this.errorMsg.set(null);
    const seeds = this.teams().map((t) => ({ id: t.id, name: t.teamName, logo: t.logo }));
    if (seeds.length < 2) {
      this.errorMsg.set(this.translate.instant('FINAL_STAGE.NOT_ENOUGH_TEAMS_SUBTITLE'));
      return;
    }
    const isMobile = this.breakpoints.isMatched('(max-width: 767px)');
    this.dialog.open(FinalStageSeedDialogComponent, {
      data: { tournamentId: this.tournamentId(), qualifiersPerGroup: 0, seeds, mode: 'double' },
      width: isMobile ? '100vw' : '520px',
      height: isMobile ? '100dvh' : 'auto',
      maxHeight: isMobile ? '100dvh' : '85vh',
      maxWidth: '100vw',
      panelClass: isMobile ? 'fullscreen-dialog' : undefined,
    });
  }

  /** Re-drawing rebuilds the whole bracket — confirm first if any result would be lost. */
  async onReseedClick(): Promise<void> {
    const played = this.deMatches().filter((m) => m.status === 'completed').length;
    if (played > 0) {
      const ref = this.dialog.open(ConfirmDialogComponent, {
        data: {
          title: this.translate.instant('FINAL_STAGE.RESEED_CONFIRM_TITLE'),
          message: this.translate.instant('DOUBLE_ELIM.RESEED_CONFIRM_MESSAGE', { played }),
          destructive: true,
          confirmLabel: this.translate.instant('FINAL_STAGE.RESEED'),
        },
        width: '90vw',
        maxWidth: '400px',
      });
      if (!(await ref.afterClosed().toPromise())) return;
    }
    await this.openSeedDialog();
  }
}
