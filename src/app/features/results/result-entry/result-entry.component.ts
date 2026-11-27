import { ActivatedRoute, Router } from "@angular/router";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from "@angular/core";

import { CommonModule } from "@angular/common";
import { AuthService } from "../../../core/services/auth.service";
import { EmptyStateComponent } from "../../../shared/components/empty-state/empty-state.component";
import { LoadingSpinnerComponent } from "../../../shared/components/loading-spinner/loading-spinner.component";
import { Match } from "../../../models/match.model";
import { MatchService } from "../../fixtures/match.service";
import { ResultConflictError, ResultService } from "../result.service";
import { Team, teamGroup } from "../../../models/team.model";
import { ClubBlockReason, clubBlockReasons } from "../../tournament/team-match/club-rules.util";
import { TeamAvatarService } from "../../teams/team-avatar.service";
import { TeamService } from "../../teams/team.service";
import { TournamentService } from "../../tournament/tournament.service";
import { DEFAULT_TEAM_MATCH_RULES, TeamMatchRules, Tournament, TournamentType, resolveTeamMatchRules } from "../../../models/tournament.model";
import { toSignal } from "@angular/core/rxjs-interop";
import { TranslatePipe, TranslateService } from "@ngx-translate/core";
import { AppSelectComponent, AppSelectOption } from "../../../shared/components/app-select/app-select.component";
import { roundLabel } from "../../../shared/utils/round-label.util";
import { ToastService } from "../../../core/services/toast.service";
import { MatDialog } from "@angular/material/dialog";
import { firstValueFrom } from "rxjs";
import { ConfirmDialogComponent } from "../../../shared/components/confirm-dialog/confirm-dialog.component";
import { timeAgoKey } from "../../../shared/utils/time-ago.util";
import { ResultCardSide, renderResultCard } from "../match-result-image.util";
import { downloadBlob, shareImage } from "../../tournament/team-match/team-match-export.util";
import { TelegramService } from "../../telegram/telegram.service";
import { TelegramSendButtonComponent } from "../../telegram/telegram-send-button.component";

/**
 * One-handed result entry: large +/- steppers (no keyboard), thumb-reachable Save button.
 * Matches the spec's mockup exactly: Team A [ score ] VS [ score ] Team B, then Save Result.
 */
@Component({
  selector: "app-result-entry",
  standalone: true,
  imports: [CommonModule, EmptyStateComponent, LoadingSpinnerComponent, AppSelectComponent, TranslatePipe, TelegramSendButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-dvh flex flex-col bg-white">
      <div class="flex items-center h-14 px-4 border-b border-gray-100">
        <button class="w-9 h-9 flex items-center justify-center" (click)="goBack()">
          <span class="material-icons">arrow_back</span>
        </button>
        <h1 class="font-semibold ml-1">{{ 'RESULT_ENTRY.TITLE' | translate }}</h1>
        @if (!saved() && match()?.status === 'completed') {
          <button
            type="button"
            class="ml-auto w-9 h-9 flex items-center justify-center text-gray-500 disabled:opacity-40"
            [disabled]="sharing()"
            (click)="shareResult()"
            [attr.aria-label]="'RESULT_ENTRY.SHARE_IMAGE' | translate"
            [title]="'RESULT_ENTRY.SHARE_IMAGE' | translate"
          >
            <span class="material-icons text-[20px]">{{ sharing() ? 'hourglass_top' : 'ios_share' }}</span>
          </button>
        }
      </div>

      @if (accessDenied()) {
        <app-empty-state
          icon="block"
          [title]="'RESULT_ENTRY.ACCESS_DENIED_TITLE' | translate"
          [subtitle]="'RESULT_ENTRY.ACCESS_DENIED_SUBTITLE' | translate"
        />
      } @else if (!match()) {
        <app-loading-spinner [label]="'RESULT_ENTRY.LOADING' | translate" />
      } @else if (saved()) {
        <div class="flex-1 flex flex-col items-center px-4 py-8 gap-5 text-center max-w-xl mx-auto w-full">
          <span class="w-14 h-14 rounded-full bg-primary-500 text-white flex items-center justify-center shadow-lg">
            <span class="material-icons text-[32px]">check</span>
          </span>
          <h2 class="text-xl font-semibold">{{ 'RESULT_ENTRY.SAVED_TITLE' | translate }}</h2>
          @if (previewUrl(); as url) {
            <img [src]="url" alt="" class="w-full rounded-xl shadow-xl border border-gray-100" />
          } @else {
            <div class="w-full aspect-video rounded-xl bg-surface-muted animate-pulse"></div>
          }
          <div class="w-full flex flex-col gap-2.5">
            <button type="button" class="btn-primary w-full flex items-center justify-center gap-2" [disabled]="sharing()" (click)="shareResult()">
              <span class="material-icons text-[20px]">{{ sharing() ? 'hourglass_top' : 'ios_share' }}</span>{{ 'RESULT_ENTRY.SHARE_IMAGE' | translate }}
            </button>
            <button type="button" class="btn-secondary w-full flex items-center justify-center gap-2" (click)="downloadResult()">
              <span class="material-icons text-[20px]">download</span>{{ 'RESULT_ENTRY.DOWNLOAD_IMAGE' | translate }}
            </button>
            @if (telegramAutoSent()) {
              @if (auth.isAdmin()) {
                <p class="text-xs text-primary-700 flex items-center justify-center gap-1">
                  <span class="material-icons text-[16px]">check_circle</span>{{ 'TELEGRAM.AUTO_SENT' | translate }}
                </p>
              }
            } @else {
              <app-telegram-send-button [full]="true" [render]="imageFn" [caption]="telegramCaption()" [filename]="imageTitle() + '.png'" />
            }
            <button type="button" class="btn-primary !bg-accent-red w-full flex items-center justify-center gap-2" (click)="goBack()">
              <span class="material-icons text-[20px]">format_list_bulleted</span>{{ 'RESULT_ENTRY.BACK_TO_LIST' | translate }}
            </button>
          </div>
        </div>
      } @else {
        <div class="flex-1 px-3 sm:px-4 py-6 sm:py-10 flex flex-col items-center gap-6">
          @if (roundText()) {
            <div class="text-xs sm:text-sm font-semibold text-gray-400">{{ roundText() }}</div>
          }

          <div class="w-full max-w-3xl grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-6">
          <!-- Home -->
          <div
            class="card !p-3 sm:!p-6 flex flex-col items-center gap-2.5 sm:gap-3 min-w-0"
            [style.background-image]="panelBg('home')"
          >
            @if (isTeamMatch() && teamGroup(homeTeam())) {
              <span class="rounded-full px-3 py-0.5 text-[11px] font-semibold text-white" [style.background-color]="sideColor('home')">
                {{ (teamGroup(homeTeam()) === 'A' ? 'TEAM_MATCH.GROUP_A' : 'TEAM_MATCH.GROUP_B') | translate }}
              </span>
            }
            <div
              class="w-16 h-16 sm:w-24 sm:h-24 rounded-full flex items-center justify-center overflow-hidden text-xl font-semibold"
              [style.background-color]="homeAvatar().bg"
              [style.color]="homeAvatar().fg"
              [style.box-shadow]="'0 0 0 4px ' + sideColor('home')"
            >
              @if (homeAvatar().src; as src) {
                <img [src]="src" class="w-full h-full object-cover" referrerpolicy="no-referrer" />
              } @else {
                {{ homeAvatar().initials }}
              }
            </div>
            <div class="text-center leading-tight">
              <div class="font-semibold text-base sm:text-xl">{{ match()!.homeTeamName ?? homeTeam()?.teamName }}</div>
              @if (homeTeam()?.manager; as mgr) {
                <div class="text-xs sm:text-sm text-gray-400 mt-0.5">{{ mgr }}</div>
              }
            </div>

            @if (isTeamMatch()) {
              <div class="w-full min-h-[4.5rem] flex flex-col items-center justify-start">
                @if ((homeTeam()?.allowedClubs?.length ?? 0) > 0) {
                  <app-select class="w-full" centered [value]="homeClub()" [options]="clubOptions('home')" (valueChange)="homeClub.set($event)" [ariaLabel]="'RESULT_ENTRY.PLAYED_CLUB' | translate" />
                  @if (showClubError('home')) {
                    <div class="text-[11px] text-red-500 text-center mt-1">{{ 'RESULT_ENTRY.CLUB_REQUIRED' | translate }}</div>
                  }
                } @else {
                  <div class="text-[11px] text-gray-400 text-center">{{ 'RESULT_ENTRY.NO_ALLOWED_CLUBS' | translate }}</div>
                }
              </div>
            }

            <div class="flex flex-col items-center gap-1.5 mt-1">
              <button
                class="w-12 h-12 sm:w-14 sm:h-14 rounded-full text-white flex items-center justify-center shadow active:scale-95"
                [style.background-color]="sideColor('home')"
                (click)="inc('home')"
              >
                <span class="material-icons text-[26px]">add</span>
              </button>
              <div class="text-6xl sm:text-8xl font-semibold w-24 text-center tabular-nums leading-none py-1" [style.color]="scoreColor('home')">
                {{ homeScore() }}
              </div>
              <button
                class="w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 flex items-center justify-center active:scale-95"
                [style.border-color]="sideColor('home')"
                [style.color]="sideColor('home')"
                [style.background-color]="sideColor('home') + '1a'"
                (click)="dec('home')"
              >
                <span class="material-icons text-[26px]">remove</span>
              </button>
            </div>
          </div>

          <div class="flex flex-col items-center gap-2">
            <span class="w-11 h-11 sm:w-14 sm:h-14 rounded-full bg-surface-muted text-gray-400 flex items-center justify-center text-sm sm:text-base font-semibold tracking-wider">VS</span>
          </div>

          <!-- Away -->
          <div
            class="card !p-3 sm:!p-6 flex flex-col items-center gap-2.5 sm:gap-3 min-w-0"
            [style.background-image]="panelBg('away')"
          >
            @if (isTeamMatch() && teamGroup(awayTeam())) {
              <span class="rounded-full px-3 py-0.5 text-[11px] font-semibold text-white" [style.background-color]="sideColor('away')">
                {{ (teamGroup(awayTeam()) === 'A' ? 'TEAM_MATCH.GROUP_A' : 'TEAM_MATCH.GROUP_B') | translate }}
              </span>
            }
            <div
              class="w-16 h-16 sm:w-24 sm:h-24 rounded-full flex items-center justify-center overflow-hidden text-xl font-semibold"
              [style.background-color]="awayAvatar().bg"
              [style.color]="awayAvatar().fg"
              [style.box-shadow]="'0 0 0 4px ' + sideColor('away')"
            >
              @if (awayAvatar().src; as src) {
                <img [src]="src" class="w-full h-full object-cover" referrerpolicy="no-referrer" />
              } @else {
                {{ awayAvatar().initials }}
              }
            </div>
            <div class="text-center leading-tight">
              <div class="font-semibold text-base sm:text-xl">{{ match()!.awayTeamName ?? awayTeam()?.teamName }}</div>
              @if (awayTeam()?.manager; as mgr) {
                <div class="text-xs sm:text-sm text-gray-400 mt-0.5">{{ mgr }}</div>
              }
            </div>

            @if (isTeamMatch()) {
              <div class="w-full min-h-[4.5rem] flex flex-col items-center justify-start">
                @if ((awayTeam()?.allowedClubs?.length ?? 0) > 0) {
                  <app-select class="w-full" centered [value]="awayClub()" [options]="clubOptions('away')" (valueChange)="awayClub.set($event)" [ariaLabel]="'RESULT_ENTRY.PLAYED_CLUB' | translate" />
                  @if (showClubError('away')) {
                    <div class="text-[11px] text-red-500 text-center mt-1">{{ 'RESULT_ENTRY.CLUB_REQUIRED' | translate }}</div>
                  }
                } @else {
                  <div class="text-[11px] text-gray-400 text-center">{{ 'RESULT_ENTRY.NO_ALLOWED_CLUBS' | translate }}</div>
                }
              </div>
            }

            <div class="flex flex-col items-center gap-1.5 mt-1">
              <button
                class="w-12 h-12 sm:w-14 sm:h-14 rounded-full text-white flex items-center justify-center shadow active:scale-95"
                [style.background-color]="sideColor('away')"
                (click)="inc('away')"
              >
                <span class="material-icons text-[26px]">add</span>
              </button>
              <div class="text-6xl sm:text-8xl font-semibold w-24 text-center tabular-nums leading-none py-1" [style.color]="scoreColor('away')">
                {{ awayScore() }}
              </div>
              <button
                class="w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 flex items-center justify-center active:scale-95"
                [style.border-color]="sideColor('away')"
                [style.color]="sideColor('away')"
                [style.background-color]="sideColor('away') + '1a'"
                (click)="dec('away')"
              >
                <span class="material-icons text-[26px]">remove</span>
              </button>
            </div>
          </div>
          </div>

          @if (showPenalties()) {
            <div class="card !p-4 flex flex-col items-center gap-3 w-full max-w-sm">
              <div class="text-xs font-semibold text-gray-400">{{ 'RESULT_ENTRY.PENALTY_SHOOTOUT' | translate }}</div>
              <div class="flex items-center justify-center gap-8 w-full">
              <div class="flex flex-col items-center gap-1.5">
                <button class="w-9 h-9 rounded-full bg-surface-muted flex items-center justify-center active:bg-gray-200" (click)="incPen('home')">
                  <span class="material-icons text-[18px]">expand_less</span>
                </button>
                <div class="text-3xl font-semibold w-12 text-center tabular-nums">{{ penHome() }}</div>
                <button class="w-9 h-9 rounded-full bg-surface-muted flex items-center justify-center active:bg-gray-200" (click)="decPen('home')">
                  <span class="material-icons text-[18px]">expand_more</span>
                </button>
              </div>
                <div class="text-sm font-semibold text-gray-300">{{ 'RESULT_ENTRY.PEN' | translate }}</div>
              <div class="flex flex-col items-center gap-1.5">
                <button class="w-9 h-9 rounded-full bg-surface-muted flex items-center justify-center active:bg-gray-200" (click)="incPen('away')">
                  <span class="material-icons text-[18px]">expand_less</span>
                </button>
                <div class="text-3xl font-semibold w-12 text-center tabular-nums">{{ penAway() }}</div>
                <button class="w-9 h-9 rounded-full bg-surface-muted flex items-center justify-center active:bg-gray-200" (click)="decPen('away')">
                  <span class="material-icons text-[18px]">expand_more</span>
                </button>
              </div>
              </div>
            </div>
          }
        </div>

        <div class="sticky bottom-0 p-4 border-t border-gray-100 bg-white/95 backdrop-blur">
          <button
            class="btn-primary w-full max-w-3xl mx-auto block"
            [disabled]="isSaving() || (showPenalties() && penHome() === penAway())"
            (click)="save()"
          >
            {{ (isSaving() ? 'COMMON.SAVING' : 'RESULT_ENTRY.SAVE_RESULT') | translate }}
          </button>
        </div>
      }
    </div>
  `,
})
export class ResultEntryComponent {
  readonly teamGroup = teamGroup;

  /** Panel / ring colour: Team A blue, Team B pink in a team battle; otherwise green (home) vs blue (away). */
  sideColor(side: "home" | "away"): string {
    const group = this.isTeamMatch() ? teamGroup(side === "home" ? this.homeTeam() : this.awayTeam()) : null;
    if (group === "A") return "#3b82f6";
    if (group === "B") return "#ec4899";
    return side === "home" ? "#0fa863" : "#3b82f6";
  }

  panelBg(side: "home" | "away"): string {
    return "linear-gradient(180deg, " + this.sideColor(side) + "26 0%, transparent 55%)";
  }

  /** The leading side's score takes its colour; level or trailing stays neutral. */
  scoreColor(side: "home" | "away"): string | null {
    const mine = side === "home" ? this.homeScore() : this.awayScore();
    const other = side === "home" ? this.awayScore() : this.homeScore();
    return mine > other ? this.sideColor(side) : null;
  }

  private route = inject(ActivatedRoute);
  router = inject(Router);
  private matchService = inject(MatchService);
  private teamService = inject(TeamService);
  private teamAvatars = inject(TeamAvatarService);
  private tournamentService = inject(TournamentService);
  private resultService = inject(ResultService);
  auth = inject(AuthService);
  private translate = inject(TranslateService);

  private matchId = this.route.snapshot.paramMap.get("id")!;
  match = signal<Match | undefined>(undefined);

  /** Team-match fixtures store the home team's name in `round` — that's no round label, so skip it. */
  roundText(): string {
    this.translate.currentLang();
    const m = this.match();
    if (!m || m.round === m.homeTeamName || m.round === m.awayTeamName) return '';
    return roundLabel(m.round, this.translate);
  }
  /** True once `load()` has resolved the match's two teams and found the signed-in user is
   *  neither an admin nor the manager of either one — the route itself only requires being
   *  signed in (see app.routes.ts), so this is what actually keeps the edit form away from
   *  someone who has no business touching this match. The real enforcement is
   *  firestore.rules' `matches` update rule; this is just the UI reflecting it early. */
  accessDenied = signal(false);
  homeTeam = signal<Team | undefined>(undefined);
  awayTeam = signal<Team | undefined>(undefined);
  homeAvatar = computed(() => this.teamAvatars.resolve(this.homeTeam()));
  awayAvatar = computed(() => this.teamAvatars.resolve(this.awayTeam()));
  private tournamentType = signal<TournamentType | undefined>(undefined);
  /** Every match of the tournament — used to hide clubs a player already used in another match. */
  private tournamentMatches = signal<Match[]>([]);
  private allTeams = signal<Team[]>([]);
  private rules = signal<TeamMatchRules>(DEFAULT_TEAM_MATCH_RULES);

  homeScore = signal(0);
  awayScore = signal(0);
  penHome = signal(0);
  penAway = signal(0);
  homeClub = signal('');
  awayClub = signal('');
  isSaving = signal(false);
  submitted = signal(false);

  isTeamMatch = computed(() => this.tournamentType() === "team_match");

  /** Only the clubs the admin assigned to that player; rule-blocked ones are greyed out with the reason. */
  clubOptions(side: "home" | "away"): AppSelectOption[] {
    this.translate.currentLang();
    const team = side === "home" ? this.homeTeam() : this.awayTeam();
    const current = side === "home" ? this.homeClub() : this.awayClub();
    const blocked = this.blockedClubs(side);
    const clubs = [...(team?.allowedClubs ?? [])];
    // A club saved earlier that admin has since removed from the list stays selectable as-is.
    if (current && !clubs.includes(current)) clubs.unshift(current);
    const noteKey: Record<ClubBlockReason, string> = {
      self: "RESULT_ENTRY.CLUB_TAKEN_SELF",
      opponent: "RESULT_ENTRY.CLUB_TAKEN_OPPONENT",
      teammate: "RESULT_ENTRY.CLUB_TAKEN_TEAMMATE",
    };
    return [
      { value: "", label: this.translate.instant("RESULT_ENTRY.NO_CLUB_SELECTED") },
      ...clubs.map((c) => {
        const reason = blocked.get(c);
        return reason && c !== current
          ? { value: c, label: c, disabled: true, note: this.translate.instant(noteKey[reason]) }
          : { value: c, label: c };
      }),
    ];
  }

  /** team_match: a side whose player has assigned clubs must pick one; sides with none are free. */
  private clubMissing(side: "home" | "away"): boolean {
    if (!this.isTeamMatch()) return false;
    const team = side === "home" ? this.homeTeam() : this.awayTeam();
    const picked = side === "home" ? this.homeClub() : this.awayClub();
    return this.rules().requireClub && (team?.allowedClubs?.length ?? 0) > 0 && !picked;
  }

  showClubError(side: "home" | "away"): boolean {
    return this.submitted() && this.clubMissing(side);
  }

  /** Show the shootout entry: a knockout match (no group) that's currently level. */
  showPenalties = computed(() => {
    const m = this.match();
    const type = this.tournamentType();
    if (!m || m.groupName) return false;
    if (type !== "knockout" && type !== "group_knockout" && type !== "double_elim") return false;
    return this.homeScore() === this.awayScore();
  });

  constructor() {
    this.load();
  }

  private async load(): Promise<void> {
    const found = await this.matchService.getById(this.matchId);
    if (!found) return;

    const [teams, tournament] = await Promise.all([
      this.teamService.getByTournamentOnce(found.tournamentId),
      this.tournamentService.getOnce(found.tournamentId),
    ]);
    const homeTeam = teams.find((t) => t.id === found.homeTeamId);
    const awayTeam = teams.find((t) => t.id === found.awayTeamId);

    const uid = this.auth.firebaseUser()?.uid;
    const allowed =
      this.auth.isAdmin() || (!!uid && (homeTeam?.managerUid === uid || awayTeam?.managerUid === uid));
    if (!allowed) {
      this.accessDenied.set(true);
      return;
    }

    this.applyMatch(found);
    this.homeTeam.set(homeTeam);
    this.awayTeam.set(awayTeam);
    this.tournamentType.set(tournament?.type);
    this.tournament.set(tournament ?? undefined);
    this.rules.set(resolveTeamMatchRules(tournament));
    this.allTeams.set(teams);
    if (tournament?.type === "team_match") {
      this.tournamentMatches.set(await this.matchService.getByTournamentOnce(found.tournamentId));
    }
  }

  /** The `version` of the copy on screen — a save only goes through if the stored match still has it. */
  private loadedVersion = 0;

  /** Puts a match (freshly loaded, or the newer copy after a conflict) on screen. */
  private applyMatch(m: Match): void {
    this.match.set(m);
    this.loadedVersion = m.version ?? 0;
    this.homeScore.set(m.homeScore ?? 0);
    this.awayScore.set(m.awayScore ?? 0);
    this.penHome.set(m.penaltyHome ?? 0);
    this.penAway.set(m.penaltyAway ?? 0);
    this.homeClub.set(m.homeClub ?? "");
    this.awayClub.set(m.awayClub ?? "");
  }

  /** Clubs this side may NOT pick in this match, with the reason (see club-rules.util). */
  private blockedClubs(side: "home" | "away"): Map<string, ClubBlockReason> {
    const team = side === "home" ? this.homeTeam() : this.awayTeam();
    return clubBlockReasons({
      matches: this.tournamentMatches(),
      teams: this.allTeams(),
      rules: this.rules(),
      matchId: this.matchId,
      teamId: team?.id ?? "",
      opponentClub: side === "home" ? this.awayClub() : this.homeClub(),
    });
  }

  /** The detail-page tab this match lives under, so we return the user right where they were. */
  private originTab(m: Match): string {
    if (m.groupName) return "groupStage";
    const type = this.tournamentType();
    if (type === "group_knockout" || type === "knockout") return "finalStage";
    if (type === "double_elim") return "doubleElim";
    if (type === "team_match") return "teamMatch";
    return "results";
  }

  goBack(): void {
    const m = this.match();
    if (m) {
      this.router.navigate(["/tournaments", m.tournamentId], {
        queryParams: { tab: this.originTab(m) },
      });
    } else {
      this.router.navigate(["/tournaments"]);
    }
  }

  inc(side: "home" | "away"): void {
    if (side === "home") this.homeScore.update((v) => v + 1);
    else this.awayScore.update((v) => v + 1);
  }

  dec(side: "home" | "away"): void {
    if (side === "home") this.homeScore.update((v) => Math.max(0, v - 1));
    else this.awayScore.update((v) => Math.max(0, v - 1));
  }

  incPen(side: "home" | "away"): void {
    if (side === "home") this.penHome.update((v) => v + 1);
    else this.penAway.update((v) => v + 1);
  }

  decPen(side: "home" | "away"): void {
    if (side === "home") this.penHome.update((v) => Math.max(0, v - 1));
    else this.penAway.update((v) => Math.max(0, v - 1));
  }

  async save(): Promise<void> {
    const m = this.match();
    if (!m || (this.showPenalties() && this.penHome() === this.penAway()))
      return;
    this.submitted.set(true);
    if (this.clubMissing("home") || this.clubMissing("away")) return;
    this.isSaving.set(true);
    try {
      const penalties = this.showPenalties()
        ? { home: this.penHome(), away: this.penAway() }
        : null;
      const clubs = this.isTeamMatch()
        ? { home: this.homeClub() || null, away: this.awayClub() || null }
        : null;

      // Someone else may have saved this match since it was opened: then ask, and either take
      // their result or overwrite it (asking again if yet another save lands meanwhile).
      for (;;) {
        try {
          await this.resultService.saveResult(m, this.loadedVersion, this.homeScore(), this.awayScore(), penalties, clubs);
          break;
        } catch (err) {
          if (!(err instanceof ResultConflictError)) throw err;
          const current = err.current;
          if (this.sameResultAs(current)) {
            this.match.set(current);
            this.loadedVersion = current.version ?? 0;
            break;
          }
          if (!(await this.confirmOverwrite(current))) {
            this.applyMatch(current);
            this.toast.show(this.translate.instant("RESULT_ENTRY.CONFLICT_RELOADED"), "info");
            return;
          }
          this.loadedVersion = current.version ?? 0;
        }
      }
      // Stay here with a share-ready result card instead of leaving straight away; "Done" goes back.
      this.imageCache = null;
      this.saved.set(true);
      void this.resultImage().then((b) => this.previewUrl.set(URL.createObjectURL(b))).catch(() => undefined);
      // Post the card to the Telegram group when the admin turned that on; never blocks the save.
      this.telegramAutoSent.set(false);
      void this.telegram
        .autoSendResult(this.resultImage(), this.telegramCaption(), this.imageTitle() + ".png")
        .then((sent) => this.telegramAutoSent.set(sent));
    } finally {
      this.isSaving.set(false);
    }
  }

  // ---- Save conflicts ----------------------------------------------------------------------

  private dialog = inject(MatDialog);

  /** The newer stored result is exactly what's on screen (both people entered the same thing). */
  private sameResultAs(current: Match): boolean {
    const pens = this.showPenalties();
    return (
      current.status === "completed" &&
      current.homeScore === this.homeScore() &&
      current.awayScore === this.awayScore() &&
      (current.penaltyHome ?? null) === (pens ? this.penHome() : null) &&
      (current.penaltyAway ?? null) === (pens ? this.penAway() : null) &&
      (!this.isTeamMatch() ||
        ((current.homeClub ?? "") === this.homeClub() && (current.awayClub ?? "") === this.awayClub()))
    );
  }

  private scoreText(home: number | null | undefined, away: number | null | undefined, penHome?: number | null, penAway?: number | null): string {
    const base = `${home ?? 0} - ${away ?? 0}`;
    return penHome != null && penAway != null ? `${base} (${penHome}-${penAway} pen)` : base;
  }

  /** true = overwrite with what's on screen, false = take the newer stored result. */
  private async confirmOverwrite(current: Match): Promise<boolean> {
    this.translate.currentLang();
    const when = current.resultAt ? timeAgoKey(current.resultAt) : null;
    const pens = this.showPenalties();
    const ref = this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: this.translate.instant("RESULT_ENTRY.CONFLICT_TITLE"),
        message: this.translate.instant("RESULT_ENTRY.CONFLICT_MESSAGE", {
          name: current.resultByName || this.translate.instant("RESULT_ENTRY.CONFLICT_SOMEONE"),
          when: when ? ` (${this.translate.instant(when.key, when.params)})` : "",
          theirs: current.status === "completed"
            ? this.scoreText(current.homeScore, current.awayScore, current.penaltyHome, current.penaltyAway)
            : this.translate.instant("RESULT_ENTRY.CONFLICT_CLEARED"),
          mine: this.scoreText(this.homeScore(), this.awayScore(), pens ? this.penHome() : null, pens ? this.penAway() : null),
        }),
        confirmLabel: this.translate.instant("RESULT_ENTRY.CONFLICT_OVERWRITE"),
        cancelLabel: this.translate.instant("RESULT_ENTRY.CONFLICT_RELOAD"),
        destructive: true,
      },
      width: "90vw",
      maxWidth: "420px",
      disableClose: true,
    });
    return !!(await firstValueFrom(ref.afterClosed()));
  }

  // ---- Result card image -------------------------------------------------------------------

  saved = signal(false);
  sharing = signal(false);
  previewUrl = signal<string | null>(null);
  private tournament = signal<Tournament | undefined>(undefined);
  private toast = inject(ToastService);
  /** Rendered once per saved state; reset whenever the score changes before another save. */
  private imageCache: Promise<Blob> | null = null;

  private winnerSide(): "home" | "away" | null {
    const h = this.homeScore();
    const a = this.awayScore();
    if (h !== a) return h > a ? "home" : "away";
    if (this.showPenalties() && this.penHome() !== this.penAway()) return this.penHome() > this.penAway() ? "home" : "away";
    return null;
  }

  private cardSide(side: "home" | "away"): ResultCardSide {
    const m = this.match()!;
    const team = side === "home" ? this.homeTeam() : this.awayTeam();
    const avatar = side === "home" ? this.homeAvatar() : this.awayAvatar();
    return {
      name: (side === "home" ? m.homeTeamName : m.awayTeamName) ?? team?.teamName ?? "?",
      sub: team?.manager ?? null,
      club: this.isTeamMatch() ? (side === "home" ? this.homeClub() : this.awayClub()) || null : null,
      avatar,
      color: this.sideColor(side),
      won: this.winnerSide() === side,
    };
  }

  private resultImage(): Promise<Blob> {
    if (!this.imageCache) {
      const pens = this.showPenalties() ? `(${this.penHome()}-${this.penAway()} pen)` : null;
      this.imageCache = renderResultCard({
        tournament: this.tournament()?.name ?? "",
        round: this.roundText(),
        home: this.cardSide("home"),
        away: this.cardSide("away"),
        score: `${this.homeScore()} - ${this.awayScore()}`,
        penalties: pens,
        footer: location.host,
      }).then((b) => {
        if (!b) throw new Error("no image");
        return b;
      });
    }
    return this.imageCache;
  }

  private telegram = inject(TelegramService);
  telegramAutoSent = signal(false);
  /** Bound to the Telegram button so it sends the same card as Download. */
  imageFn = () => this.resultImage();

  /** "Pession Cup Mini SS2 · Vòng 1\nTeam 3 4-0 Team 6" */
  telegramCaption(): string {
    const head = [this.tournament()?.name, this.roundText()].filter(Boolean).join(" · ");
    return (head ? head + "\n" : "") + this.imageTitle();
  }

  imageTitle(): string {
    const m = this.match();
    return `${m?.homeTeamName ?? ""} ${this.homeScore()}-${this.awayScore()} ${m?.awayTeamName ?? ""}`.trim();
  }

  async shareResult(): Promise<void> {
    if (this.sharing()) return;
    this.sharing.set(true);
    try {
      const result = await shareImage(this.resultImage(), this.imageTitle(), this.tournament()?.facebookGroupUrl);
      const key = {
        copied: "TEAM_MATCH.SHARE_COPIED",
        "copied-no-group": "TEAM_MATCH.SHARE_NO_GROUP",
        failed: "TEAM_MATCH.SHARE_FAILED",
      }[result as string];
      if (key) this.toast.show(this.translate.instant(key), result === "failed" ? "info" : "success");
    } finally {
      this.sharing.set(false);
    }
  }

  async downloadResult(): Promise<void> {
    downloadBlob(await this.resultImage(), this.imageTitle() + ".png");
  }

  private revokePreview = inject(DestroyRef).onDestroy(() => {
    const url = this.previewUrl();
    if (url) URL.revokeObjectURL(url);
  });
}
