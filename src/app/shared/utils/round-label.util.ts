import { TranslateService } from '@ngx-translate/core';
import {
  deMatchNo,
  dePlaceholderRef,
  deRoundBase,
  isDoubleElimBase,
  isDoubleElimRound,
} from '../../features/fixtures/double-elim.util';

/**
 * Localised label for a stored (English) round string:
 * "Group A - Round 1" -> "Round 1" (group prefix stripped), "Round 3" -> "Round 3",
 * "Quarter Final 2" -> "Quarter-final #2", "Final" -> "Final",
 * double elimination "WB2 #5" -> "Winners · Round 2 #5", "LBF #17" -> "Losers final #17".
 */
export function roundLabel(round: string, translate: TranslateService): string {
  if (isDoubleElimRound(round) || isDoubleElimBase(round)) {
    const name = deRoundName(deRoundBase(round), translate);
    const no = deMatchNo(round);
    return no ? `${name} #${no}` : name;
  }

  const i = round.lastIndexOf(' - ');
  const tail = i >= 0 ? round.slice(i + 3) : round;
  const n = /^Round (\d+)$/.exec(tail)?.[1];
  if (n) return translate.instant('MATCH.ROUND_N', { n });
  if (i >= 0) return tail;

  const base = round.replace(/ \d+$/, '');
  const num = /(\d+)$/.exec(round)?.[1];
  const roundOf = /^Round of (\d+)$/.exec(base);
  const name =
    base === 'Quarter Final'
      ? translate.instant('MATCH.QUARTER_FINAL')
      : base === 'Semi Final'
        ? translate.instant('MATCH.SEMI_FINAL')
        : base === 'Third Place'
          ? translate.instant('MATCH.THIRD_PLACE')
          : base === 'Final'
            ? translate.instant('MATCH.FINAL')
            : roundOf
              ? translate.instant('MATCH.ROUND_OF', { n: roundOf[1] })
              : base;
  return num && base !== 'Final' ? `${name} #${num}` : name;
}

/**
 * Name of a double-elimination round base ("WB2", "LBF", "GF"). `short` drops the bracket name —
 * for column headers that already sit under a "Winners bracket" / "Losers bracket" title.
 */
export function deRoundName(base: string, translate: TranslateService, short = false): string {
  const wb = /^WB(\d+)$/.exec(base)?.[1];
  if (wb) return translate.instant(short ? 'MATCH.ROUND_N' : 'DOUBLE_ELIM.WB_ROUND', { n: wb });
  const lb = /^LB(\d+)$/.exec(base)?.[1];
  if (lb) return translate.instant(short ? 'MATCH.ROUND_N' : 'DOUBLE_ELIM.LB_ROUND', { n: lb });
  switch (base) {
    case 'WBSF':
      return translate.instant(short ? 'MATCH.SEMI_FINAL' : 'DOUBLE_ELIM.WB_SEMI');
    case 'WBF':
      return translate.instant(short ? 'MATCH.FINAL' : 'DOUBLE_ELIM.WB_FINAL');
    case 'LBF':
      return translate.instant(short ? 'MATCH.FINAL' : 'DOUBLE_ELIM.LB_FINAL');
    case 'GF':
      return translate.instant('DOUBLE_ELIM.GRAND_FINAL');
    case 'GFR':
      return translate.instant(short ? 'DOUBLE_ELIM.RESET_SHORT' : 'DOUBLE_ELIM.GRAND_FINAL_RESET');
  }
  return base;
}

/** "Winner WB1 #2" -> "Winner of #2" for a double-elimination slot; null for anything else. */
export function dePlaceholderLabel(name: string | null | undefined, translate: TranslateService): string | null {
  const ref = dePlaceholderRef(name);
  if (!ref) return null;
  return translate.instant(ref.kind === 'W' ? 'DOUBLE_ELIM.WINNER_OF' : 'DOUBLE_ELIM.LOSER_OF', { n: ref.no });
}
