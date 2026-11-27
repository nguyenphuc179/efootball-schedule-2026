import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TeamListComponent } from '../../teams/team-list/team-list.component';
import { LineupViewComponent } from '../../lineups/lineup-view.component';
import { FixturesListComponent } from '../../fixtures/fixtures-list/fixtures-list.component';
import { GroupStageComponent } from '../group-stage/group-stage.component';
import { FinalStageComponent } from '../final-stage/final-stage.component';
import { DoubleElimComponent } from '../double-elim/double-elim.component';
import { StandingsViewComponent } from '../../standings/standings-view/standings-view.component';
import { StatisticsComponent } from '../../statistics/statistics.component';
import { TournamentPermissionsComponent } from '../tournament-permissions/tournament-permissions.component';
import { TeamMatchComponent } from '../team-match/team-match.component';
import { GroupStandingsComponent } from '../team-match/group-standings.component';
import { FootballClubStatsComponent } from '../team-match/football-club-stats.component';
import { HeadToHeadComponent } from '../team-match/head-to-head.component';
import { StandingsExportComponent } from '../team-match/standings-export.component';
import { ResultsExportComponent } from '../results-export/results-export.component';
import { TournamentOverviewComponent } from '../tournament-overview/tournament-overview.component';
import { Tournament } from '../../../models/tournament.model';
import { Match } from '../../../models/match.model';

export type TabKey =
  | 'overview'
  | 'teams'
  | 'lineup'
  | 'fixtures'
  | 'results'
  | 'groupStage'
  | 'finalStage'
  | 'doubleElim'
  | 'teamMatch'
  | 'standings'
  | 'statistics'
  | 'permissions';

/**
 * The body of one tournament-detail tab. Shared by the old (v1) and new (v2) detail pages so the
 * two only differ in their header and tab bar — a tab's content is added or changed in one place.
 */
@Component({
  selector: 'app-tournament-tab-panel',
  standalone: true,
  imports: [
    TeamListComponent,
    LineupViewComponent,
    FixturesListComponent,
    GroupStageComponent,
    FinalStageComponent,
    DoubleElimComponent,
    TeamMatchComponent,
    GroupStandingsComponent,
    FootballClubStatsComponent,
    HeadToHeadComponent,
    StandingsExportComponent,
    ResultsExportComponent,
    StandingsViewComponent,
    StatisticsComponent,
    TournamentPermissionsComponent,
    TournamentOverviewComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (tab()) {
      @case ('overview') {
        <app-tournament-overview [tournament]="tournament()" [matches]="matches()" (goToTab)="goToTab.emit($event)" />
      }
      @case ('teams') {
        <app-team-list [tournamentId]="tournament().id" [maxTeams]="tournament().numberOfTeams" [tournamentType]="tournament().type" />
      }
      @case ('lineup') {
        <app-lineup-view [tournamentId]="tournament().id" />
      }
      @case ('fixtures') {
        <app-fixtures-list [tournamentId]="tournament().id" filter="upcoming" [canGenerate]="canGenerate()" />
      }
      @case ('results') {
        <div class="flex flex-col gap-3">
          <app-results-export [tournamentId]="tournament().id" stage="all" />
          <app-fixtures-list [tournamentId]="tournament().id" filter="completed" [canGenerate]="canGenerate()" />
        </div>
      }
      @case ('groupStage') {
        <app-results-export class="block mb-3" [tournamentId]="tournament().id" stage="group" />
        <app-group-stage
          [tournamentId]="tournament().id"
          [locked]="tournament().status === 'completed'"
          [canGenerate]="canGenerate()"
        />
      }
      @case ('finalStage') {
        <app-results-export class="block mb-3" [tournamentId]="tournament().id" stage="knockout" />
        <app-final-stage
          [tournamentId]="tournament().id"
          [tournamentType]="tournament().type"
          [locked]="tournament().status === 'completed'"
          [canGenerate]="canGenerate()"
        />
      }
      @case ('doubleElim') {
        <app-double-elim
          [tournamentId]="tournament().id"
          [tournamentName]="tournament().name"
          [groupUrl]="tournament().facebookGroupUrl ?? null"
          [locked]="tournament().status === 'completed'"
          [canGenerate]="canGenerate()"
        />
      }
      @case ('teamMatch') {
        <app-team-match
          [tournamentId]="tournament().id"
          [locked]="tournament().status === 'completed'"
          [canGenerate]="canGenerate()"
        />
      }
      @case ('standings') {
        @if (tournament().type === 'team_match') {
          <div class="flex flex-col gap-4">
            <app-standings-export [tournamentId]="tournament().id" />
            <app-group-standings [tournamentId]="tournament().id" />
            <app-standings-view [tournamentId]="tournament().id" />
            <app-standings-view [tournamentId]="tournament().id" club="A" />
            <app-standings-view [tournamentId]="tournament().id" club="B" />
          </div>
        } @else {
          <div class="flex flex-col gap-4">
            <app-standings-export [tournamentId]="tournament().id" />
            <app-standings-view [tournamentId]="tournament().id" />
          </div>
        }
      }
      @case ('statistics') {
        @if (tournament().type === 'team_match') {
          <app-head-to-head [tournamentId]="tournament().id" />
          <app-football-club-stats [tournamentId]="tournament().id" />
        }
        <app-statistics [tournamentId]="tournament().id" />
      }
      @case ('permissions') {
        <app-tournament-permissions [tournamentId]="tournament().id" />
      }
    }
  `,
})
export class TournamentTabPanelComponent {
  readonly tournament = input.required<Tournament>();
  readonly tab = input.required<TabKey>();
  readonly matches = input<Match[]>([]);
  /** Admin, or the manager designated to press the fixture/bracket Generate buttons. */
  readonly canGenerate = input(false);
  /** A child asked to jump to another tab (e.g. Overview's "See standings"). */
  readonly goToTab = output<string>();
}
