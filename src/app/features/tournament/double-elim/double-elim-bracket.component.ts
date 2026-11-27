import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { Match, matchWinner } from '../../../models/match.model';
import { DeSection } from '../../fixtures/double-elim.util';
import { dePlaceholderLabel, deRoundName } from '../../../shared/utils/round-label.util';
import { playerLabel } from '../../../shared/utils/player-label.util';
import { DE_BOX, DeLayoutNode, layoutDoubleElim } from './double-elim-layout';

export const DE_SECTION_TITLES: Record<DeSection, string> = {
  WB: 'DOUBLE_ELIM.WINNERS_BRACKET',
  LB: 'DOUBLE_ELIM.LOSERS_BRACKET',
  GF: 'DOUBLE_ELIM.FINALS',
};

/**
 * Chart view of a double-elimination bracket: the winners bracket, the losers bracket and the
 * grand final, each drawn as its own tree (positions from `layoutDoubleElim`, which the PNG export
 * uses too). Lines follow the "winner of #n" sources stored on the matches, so they stay put after
 * slots fill in; players dropping from the winners bracket show as "Loser of #n" in their
 * losers-bracket slot instead of a line across sections.
 */
@Component({
  selector: 'app-double-elim-bracket',
  standalone: true,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-5">
      @for (s of sections(); track s.key) {
        <div class="flex flex-col gap-1">
          <h3 class="text-xs font-semibold text-gray-500">{{ s.title }}</h3>
          <div class="overflow-x-auto pb-2">
            <div class="relative" [style.width.px]="s.width" [style.height.px]="s.height">
              <svg class="absolute inset-0 pointer-events-none" [attr.width]="s.width" [attr.height]="s.height">
                @for (d of s.paths; track $index) {
                  <path [attr.d]="d" fill="none" stroke="#cbd5e1" stroke-width="1.5" />
                }
              </svg>

              @for (h of s.headers; track h.x) {
                <div
                  class="absolute text-[11px] font-semibold text-gray-400 text-center truncate"
                  [style.left.px]="h.x"
                  [style.top.px]="0"
                  [style.width.px]="BOX.W"
                >
                  {{ h.label }}
                </div>
              }

              @for (n of s.nodes; track n.match.id) {
                <div class="absolute" [style.left.px]="n.x" [style.top.px]="n.y - BOX.LABEL_H" [style.width.px]="BOX.W">
                  <div class="text-[10px] font-semibold text-gray-400 leading-none" [style.height.px]="BOX.LABEL_H">#{{ n.no }}</div>
                  <div class="rounded-lg border border-gray-200 bg-white shadow-sm overflow-hidden">
                    <ng-container [ngTemplateOutlet]="slot" [ngTemplateOutletContext]="{ m: n.match, side: 'home' }" />
                    <div class="border-t border-gray-100"></div>
                    <ng-container [ngTemplateOutlet]="slot" [ngTemplateOutletContext]="{ m: n.match, side: 'away' }" />
                  </div>
                </div>
              }
            </div>
          </div>
        </div>
      }
    </div>

    <ng-template #slot let-m="m" let-side="side">
      <div
        class="flex items-center gap-1.5 px-2"
        [style.height.px]="BOX.SLOT_H"
        [class.bg-primary-50]="winner(m) === side"
        [class.font-semibold]="winner(m) === side"
      >
        <span class="w-3.5 h-3.5 rounded-sm bg-white/80 overflow-hidden shrink-0">
          @if (logo(m, side)) {
            <img [src]="logo(m, side)" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" />
          }
        </span>
        <span class="flex-1 truncate text-[11px]" [class.text-gray-400]="!teamId(m, side)">{{ label(m, side) }}</span>
        @if (played(m)) {
          <span class="text-[11px] font-semibold text-right shrink-0 tabular-nums">{{ slotScore(m, side) }}</span>
        }
      </div>
    </ng-template>
  `,
})
export class DoubleElimBracketComponent {
  readonly matches = input.required<Match[]>();
  /** teamId -> manager name; when present the label reads "Club_Manager". */
  readonly managers = input<Record<string, string>>({});

  private translate = inject(TranslateService);

  readonly BOX = DE_BOX;

  sections = computed(() => {
    this.translate.currentLang();
    return layoutDoubleElim(this.matches()).map((s) => ({
      key: s.key,
      title: this.translate.instant(DE_SECTION_TITLES[s.key]),
      nodes: s.nodes as DeLayoutNode[],
      paths: s.edges.map(({ x1, y1, x2, y2 }) => {
        const midX = x1 + (x2 - x1) / 2;
        return `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`;
      }),
      headers: s.columns.map((c) => ({ label: deRoundName(c.base, this.translate, true), x: c.x })),
      width: s.width,
      height: s.height,
    }));
  });

  teamId(m: Match, side: 'home' | 'away'): string {
    return deTeamId(m, side);
  }

  logo(m: Match, side: 'home' | 'away'): string | null {
    return (side === 'home' ? m.homeTeamLogo : m.awayTeamLogo) || null;
  }

  label(m: Match, side: 'home' | 'away'): string {
    this.translate.currentLang();
    return deSlotLabel(m, side, this.translate, this.managers());
  }

  played(m: Match): boolean {
    return dePlayed(m);
  }

  winner(m: Match): 'home' | 'away' | null {
    return m.status === 'completed' ? matchWinner(m) : null;
  }

  slotScore(m: Match, side: 'home' | 'away'): string {
    return deSlotScore(m, side);
  }
}

export function deTeamId(m: Match, side: 'home' | 'away'): string {
  return side === 'home' ? m.homeTeamId : m.awayTeamId;
}

/** "Club_Manager", "Winner of #3" for an unfilled slot, or "TBD". */
export function deSlotLabel(
  m: Match,
  side: 'home' | 'away',
  translate: TranslateService,
  managers: Record<string, string>
): string {
  const raw = side === 'home' ? m.homeTeamName : m.awayTeamName;
  if (!raw) return translate.instant('MATCH.TBD');
  return dePlaceholderLabel(raw, translate) ?? playerLabel(raw, managers[deTeamId(m, side)]);
}

export function dePlayed(m: Match): boolean {
  return m.homeScore != null && m.awayScore != null && (m.status === 'completed' || m.status === 'live');
}

/** "1", or "1 (4)" for the pen score when a level match was settled on penalties. */
export function deSlotScore(m: Match, side: 'home' | 'away'): string {
  const goals = side === 'home' ? m.homeScore : m.awayScore;
  if (goals == null) return '';
  const pen = side === 'home' ? m.penaltyHome : m.penaltyAway;
  return m.homeScore === m.awayScore && pen != null ? `${goals} (${pen})` : `${goals}`;
}
