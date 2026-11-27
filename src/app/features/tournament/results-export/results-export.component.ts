import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { TelegramSendButtonComponent } from '../../telegram/telegram-send-button.component';
import { MatchService } from '../../fixtures/match.service';
import { TeamService } from '../../teams/team.service';
import { TournamentService } from '../tournament.service';
import { roundSortKey } from '../../fixtures/final-stage.service';
import { Match, matchWinner } from '../../../models/match.model';
import { Team } from '../../../models/team.model';
import { Tournament } from '../../../models/tournament.model';
import { roundLabel } from '../../../shared/utils/round-label.util';
import { deMatchNo, deRoundBase, isDoubleElimRound } from '../../fixtures/double-elim.util';
import { ResultRow, ResultSection, downloadBlob, renderResultSectionsPng, shareImage } from '../team-match/team-match-export.util';

/**
 * "Download" + "Share" buttons for the finished matches of an individual tournament
 * (round_robin / knockout / group_knockout) — the list becomes one PNG, one heading per round.
 *
 * `stage` picks which matches: `all` for the round-robin Results tab, `group` for the group
 * stage (matches with a `groupName`), `knockout` for the bracket (matches without one).
 * Renders nothing until at least one of those matches has a result.
 */
@Component({
  selector: 'app-results-export',
  standalone: true,
  imports: [CommonModule, TranslatePipe, TelegramSendButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sections().length > 0) {
      <div class="flex flex-col items-end gap-1">
        <div class="flex items-center justify-end gap-2 flex-wrap">
          <button data-export="results" class="btn-secondary flex items-center gap-1.5 !py-2 !px-4 text-sm" (click)="download()">
            <span class="material-icons text-[18px]">download</span>{{ 'TEAM_MATCH.DOWNLOAD' | translate }}
          </button>
          <button class="btn-secondary flex items-center gap-1.5 !py-2 !px-4 text-sm" (click)="share()">
            <span class="material-icons text-[18px]">share</span>{{ 'TEAM_MATCH.SHARE' | translate }}
          </button>
          <app-telegram-send-button [render]="imageFn" [caption]="title()" [filename]="title() + '.png'" />
        </div>
        @if (message(); as msg) {
          <p class="text-xs text-primary-700 text-right max-w-md">{{ msg }}</p>
        }
      </div>
    }
  `,
})
export class ResultsExportComponent {
  readonly tournamentId = input.required<string>();
  readonly stage = input<'all' | 'group' | 'knockout'>('all');

  private matchService = inject(MatchService);
  private teamService = inject(TeamService);
  private tournamentService = inject(TournamentService);
  private translate = inject(TranslateService);

  message = signal<string | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  private matches = toSignal(
    toObservable(this.tournamentId).pipe(switchMap((id) => this.matchService.streamByTournament(id))),
    { initialValue: [] as Match[] }
  );
  private teams = toSignal(
    toObservable(this.tournamentId).pipe(switchMap((id) => this.teamService.streamByTournament(id))),
    { initialValue: [] as Team[] }
  );
  private tournament = toSignal(
    toObservable(this.tournamentId).pipe(switchMap((id) => this.tournamentService.streamOne(id))),
    { initialValue: undefined as Tournament | undefined }
  );

  private row(m: Match, byId: Map<string, Team>): ResultRow {
    const home = byId.get(m.homeTeamId);
    const away = byId.get(m.awayTeamId);
    const pens = m.homeScore === m.awayScore && m.penaltyHome != null && m.penaltyAway != null;
    return {
      home: home?.teamName ?? m.homeTeamName ?? '?',
      homeSub: home?.manager ?? '',
      away: away?.teamName ?? m.awayTeamName ?? '?',
      awaySub: away?.manager ?? '',
      score: m.homeScore + ' - ' + m.awayScore,
      scoreSub: pens ? '(' + m.penaltyHome + '-' + m.penaltyAway + ' pen)' : '',
      winner: matchWinner(m),
    };
  }

  /** Finished matches of this stage, grouped the way the tab lists them. */
  sections = computed((): ResultSection[] => {
    this.translate.currentLang();
    const stage = this.stage();
    const done = this.matches().filter(
      (m) =>
        m.status === 'completed' &&
        m.homeScore != null &&
        m.awayScore != null &&
        (stage === 'all' || (stage === 'group' ? !!m.groupName : !m.groupName))
    );
    if (done.length === 0) return [];

    const roundNo = (r: string) => Number(/Round (\d+)$/.exec(r)?.[1] ?? 0);
    // Double elimination: "WB2 #5" → one heading per round, in play order; the reset sits under
    // the grand final's heading.
    const isDe = done.some((m) => isDoubleElimRound(m.round));
    const knockoutBase = (r: string) =>
      isDe ? (deRoundBase(r) === 'GFR' ? 'GF' : deRoundBase(r)) : r.replace(/ \d+$/, '');
    const sorted = [...done].sort((a, b) => {
      if (isDe) return deMatchNo(a.round) - deMatchNo(b.round);
      if (stage === 'knockout') return roundSortKey(a.round) - roundSortKey(b.round) || a.matchDate - b.matchDate;
      if (stage === 'group') {
        const g = (a.groupName ?? '').localeCompare(b.groupName ?? '');
        if (g) return g;
      }
      return roundNo(a.round) - roundNo(b.round) || a.matchDate - b.matchDate;
    });

    const byId = new Map(this.teams().map((t) => [t.id, t] as const));
    const sections: ResultSection[] = [];
    let lastKey: string | null = null;
    for (const m of sorted) {
      // Semi Final 1 / Semi Final 2 share one "Semi-final" heading.
      const key = stage === 'knockout' || isDe ? knockoutBase(m.round) : (m.groupName ?? '') + '|' + m.round;
      if (key !== lastKey) {
        const title =
          stage === 'knockout' || isDe
            ? roundLabel(key, this.translate)
            : stage === 'group' && m.groupName
              ? m.groupName + ' · ' + roundLabel(m.round, this.translate)
              : roundLabel(m.round, this.translate);
        sections.push({ title, rows: [] });
        lastKey = key;
      }
      sections[sections.length - 1].rows.push(this.row(m, byId));
    }
    return sections;
  });

  /** Bound to the Telegram button so it sends the same image as Download. */
  imageFn = () => this.image();

  title(): string {
    const name = this.tournament()?.name ?? '';
    const stage = this.stage();
    const key =
      stage === 'group'
        ? 'TOURNAMENT_DETAIL.TAB_GROUP_STAGE'
        : stage === 'knockout'
          ? this.tournament()?.type === 'knockout' || this.tournament()?.type === 'double_elim'
            ? 'TOURNAMENT_DETAIL.TAB_RESULTS'
            : 'TOURNAMENT_DETAIL.TAB_FINAL_STAGE'
          : 'TOURNAMENT_DETAIL.TAB_RESULTS';
    return (name ? name + ' - ' : '') + this.translate.instant(key);
  }

  private image(): Promise<Blob> {
    return renderResultSectionsPng(this.title(), this.sections()).then((b) => {
      if (!b) throw new Error('no image');
      return b;
    });
  }

  async download(): Promise<void> {
    const blob = await this.image().catch(() => null);
    if (blob) downloadBlob(blob, this.title() + '.png');
  }

  async share(): Promise<void> {
    const result = await shareImage(this.image(), this.title(), this.tournament()?.facebookGroupUrl);
    const key = { copied: 'TEAM_MATCH.SHARE_COPIED', 'copied-no-group': 'TEAM_MATCH.SHARE_NO_GROUP', failed: 'TEAM_MATCH.SHARE_FAILED' }[result as string];
    if (!key) return;
    this.message.set(this.translate.instant(key));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.message.set(null), 9000);
  }
}
