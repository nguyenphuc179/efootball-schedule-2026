import { Injectable, inject } from '@angular/core';
import { MatchService } from './match.service';
import { StandingsService } from '../standings/standings.service';
import { TournamentService } from '../tournament/tournament.service';
import { ActivityLogService } from '../../core/services/activity-log.service';
import { Match, MatchDraft } from '../../models/match.model';
import { DePlannedMatch, DeSlot, buildDoubleElim, deRoundBase, isDoubleElimRound, planDoubleElimSync } from './double-elim.util';

/**
 * Persists a `double_elim` tournament's bracket (the maths lives in double-elim.util.ts).
 *
 * `generate()` wipes the tournament's matches and writes the whole bracket in play order;
 * `sync()` fills "Winner/Loser of #n" slots from played matches, re-resolves them after a
 * corrected result, and adds/removes the grand-final reset. Both need admin rights on `matches`
 * (firestore.rules) — when a team manager saves a result, the sync after it fails quietly and the
 * double-elim tab re-runs it the next time an admin opens it.
 */
@Injectable({ providedIn: 'root' })
export class DoubleElimService {
  private matchService = inject(MatchService);
  private standingsService = inject(StandingsService);
  private tournamentService = inject(TournamentService);
  private activityLog = inject(ActivityLogService);

  hasBracket(matches: Match[]): boolean {
    return matches.some((m) => isDoubleElimRound(m.round));
  }

  /** (Re)builds the bracket with `seeds` in seed order — every existing match and result is deleted. */
  async generate(tournamentId: string, seeds: DeSlot[]): Promise<number> {
    const tournament = await this.tournamentService.getOnce(tournamentId);
    if (!tournament) throw new Error('FINAL_STAGE_ERROR.TOURNAMENT_NOT_FOUND');
    if (seeds.length < 2) throw new Error('FINAL_STAGE.NOT_ENOUGH_TEAMS_SUBTITLE');

    const drafts = buildDoubleElim(seeds).map((p) => this.draft(tournamentId, p, tournament.startDate, tournament.location));
    await this.matchService.clearForTournament(tournamentId);
    await this.matchService.bulkCreate(drafts);
    await this.standingsService.recalculate(tournamentId);
    await this.activityLog.log('final_stage_generate', `Đã tạo nhánh thắng / nhánh thua (${drafts.length} trận)`, tournamentId);
    return drafts.length;
  }

  /** Brings every unplayed match in line with the results so far. Idempotent. */
  async sync(tournamentId: string): Promise<void> {
    const matches = await this.matchService.getByTournamentOnce(tournamentId);
    const plan = planDoubleElimSync(matches);

    for (const { id, patch } of plan.patches) {
      await this.matchService.update(id, patch);
    }
    if (plan.deleteIds.length) {
      await this.matchService.clearMatches(plan.deleteIds);
    }
    if (plan.createReset) {
      const gf = matches.find((m) => isDoubleElimRound(m.round) && deRoundBase(m.round) === 'GF');
      await this.matchService.bulkCreate([
        this.draft(tournamentId, plan.createReset, gf?.matchDate ?? Date.now(), gf?.location ?? ''),
      ]);
    }
  }

  private draft(tournamentId: string, p: DePlannedMatch, matchDate: number, location: string): MatchDraft {
    return {
      tournamentId,
      round: p.round,
      groupName: null,
      homeTeamId: p.home.id,
      awayTeamId: p.away.id,
      homeTeamName: p.home.name,
      awayTeamName: p.away.name,
      homeTeamLogo: p.home.logo,
      awayTeamLogo: p.away.logo,
      homeSource: p.homeSource,
      awaySource: p.awaySource,
      matchDate,
      matchTime: '15:00',
      location,
    };
  }
}
