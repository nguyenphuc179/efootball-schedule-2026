import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from "@angular/core";

import { BaseChartDirective } from "ng2-charts";
import { ChartConfiguration } from "chart.js";
import { CommonModule } from "@angular/common";
import { TranslatePipe, TranslateService } from "@ngx-translate/core";
import { Match } from "../../models/match.model";
import { MatchService } from "../fixtures/match.service";
import { TournamentService } from "../tournament/tournament.service";
import { toSignal } from "@angular/core/rxjs-interop";

/**
 * Admin section of the Home page (shown only to admins, below the personal stats): platform KPIs
 * plus the Match Results / Goals-by-Tournament charts. Replaces the old standalone /dashboard route.
 */
@Component({
  selector: "app-admin-overview",
  standalone: true,
  imports: [CommonModule, BaseChartDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="px-4 max-w-4xl mx-auto">
      <div class="flex items-center gap-2.5 mb-4">
        <span
          class="w-8 h-8 rounded-lg bg-gray-100 text-gray-500 flex items-center justify-center"
        >
          <span class="material-icons text-[18px]">admin_panel_settings</span>
        </span>
        <h2 class="text-lg font-semibold tracking-tight">{{ 'ADMIN_OVERVIEW.TITLE' | translate }}</h2>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div class="card text-center">
          <div class="text-2xl font-semibold text-primary-600">
            {{ tournaments().length }}
          </div>
          <div class="text-xs text-gray-500">{{ 'ADMIN_OVERVIEW.TOURNAMENTS' | translate }}</div>
        </div>
        <div class="card text-center">
          <div class="text-2xl font-semibold text-primary-600">
            {{ totalTeams() }}
          </div>
          <div class="text-xs text-gray-500">{{ 'ADMIN_OVERVIEW.TEAMS' | translate }}</div>
        </div>
        <div class="card text-center">
          <div class="text-2xl font-semibold text-primary-600">
            {{ matches().length }}
          </div>
          <div class="text-xs text-gray-500">{{ 'ADMIN_OVERVIEW.MATCHES' | translate }}</div>
        </div>
        <div class="card text-center">
          <div class="text-2xl font-semibold text-primary-600">
            {{ totalGoals() }}
          </div>
          <div class="text-xs text-gray-500">{{ 'ADMIN_OVERVIEW.GOALS_SCORED' | translate }}</div>
        </div>
      </div>

      <div class="grid md:grid-cols-2 gap-4">
        <div class="card">
          <h3 class="font-semibold text-sm mb-3">{{ 'ADMIN_OVERVIEW.MATCH_RESULTS' | translate }}</h3>
          <div class="h-56">
            <canvas
              baseChart
              [data]="resultsChartData()"
              type="pie"
              [options]="pieOptions"
            ></canvas>
          </div>
        </div>
        <div class="card">
          <h3 class="font-semibold text-sm mb-3">
            {{ 'ADMIN_OVERVIEW.GOALS_DISTRIBUTION' | translate }}
          </h3>
          <div class="h-56">
            <canvas
              baseChart
              [data]="goalsChartData()"
              type="bar"
              [options]="barOptions"
            ></canvas>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class AdminOverviewComponent {
  private tournamentService = inject(TournamentService);
  private matchService = inject(MatchService);
  private translate = inject(TranslateService);

  tournaments = this.tournamentService.all;
  totalTeams = computed(() =>
    this.tournaments().reduce((sum, t) => sum + t.numberOfTeams, 0),
  );

  private upcoming = toSignal(this.matchService.streamUpcoming(), {
    initialValue: [] as Match[],
  });
  private completed = toSignal(this.matchService.streamRecentResults(), {
    initialValue: [] as Match[],
  });
  matches = computed(() => [...this.upcoming(), ...this.completed()]);

  totalGoals = computed(() =>
    this.completed().reduce(
      (sum, m) => sum + (m.homeScore ?? 0) + (m.awayScore ?? 0),
      0,
    ),
  );

  pieOptions: ChartConfiguration<"pie">["options"] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: "bottom",
        labels: { boxWidth: 12, font: { size: 11 }, color: "#94a3b8" },
      },
    },
  };

  /** Horizontal bars: tournament names are long, and on a phone they only fit as row labels. */
  barOptions: ChartConfiguration<"bar">["options"] = {
    indexAxis: "y",
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { beginAtZero: true, ticks: { precision: 0, color: "#94a3b8" } },
      y: {
        ticks: {
          color: "#94a3b8",
          // Ellipsis in the middle: names like "Pession Cup Mini SS1/SS2" differ only at the end.
          callback(value) {
            const label = String(this.getLabelForValue(Number(value)));
            return label.length > 22 ? label.slice(0, 11).trimEnd() + "…" + label.slice(-9).trimStart() : label;
          },
        },
      },
    },
  };

  resultsChartData(): ChartConfiguration<"pie">["data"] {
    this.translate.currentLang();
    return {
      labels: [
        this.translate.instant("ADMIN_OVERVIEW.COMPLETED"),
        this.translate.instant("ADMIN_OVERVIEW.SCHEDULED"),
      ],
      datasets: [
        {
          data: [this.completed().length, this.upcoming().length],
          backgroundColor: ["#0fa863", "#64748b"],
          borderWidth: 0,
        },
      ],
    };
  }

  goalsChartData(): ChartConfiguration<"bar">["data"] {
    const goalsByTournament = new Map<string, number>();
    for (const m of this.completed()) {
      goalsByTournament.set(
        m.tournamentId,
        (goalsByTournament.get(m.tournamentId) ?? 0) +
          (m.homeScore ?? 0) +
          (m.awayScore ?? 0),
      );
    }
    const rows = [...goalsByTournament.entries()].sort((a, b) => b[1] - a[1]);
    const labels = rows.map(
      ([id]) =>
        this.tournaments().find((t) => t.id === id)?.name ?? id.slice(0, 6),
    );
    return {
      labels,
      datasets: [
        {
          data: rows.map(([, goals]) => goals),
          backgroundColor: "#3b82f6",
          borderRadius: 6,
        },
      ],
    };
  }
}
