import { Match } from '../../../models/match.model';
import {
  DeSection,
  deMatchNo,
  deRoundBase,
  deSection,
  isDoubleElimRound,
  parseDeSource,
} from '../../fixtures/double-elim.util';

/** Box geometry shared by the on-screen chart and its downloadable PNG, so both line up. */
export const DE_BOX = {
  W: 168,
  COL_W: 224,
  SLOT_H: 26,
  H: 52,
  LABEL_H: 15, // the "#n" tag above each box
  ROW_H: 15 + 52 + 18,
  TOP_PAD: 24, // room for the round headers
} as const;

export interface DeLayoutNode {
  match: Match;
  no: number;
  x: number;
  y: number; // top of the box (its "#n" tag sits above)
}

export interface DeLayoutEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DeLayoutSection {
  key: DeSection;
  nodes: DeLayoutNode[];
  edges: DeLayoutEdge[];
  /** Round bases ("WB1", "WBSF", "LBF", …) with their column x. */
  columns: { base: string; x: number }[];
  width: number;
  height: number;
}

/**
 * Lays out the winners bracket, losers bracket and grand final as separate trees. Columns are
 * rounds; rows come from a tidy-tree pass: walking back from a section's last match through its
 * "winner of" feeders, a match with no feeder in this section takes the next free row and every
 * other match is centred on its feeders — so boxes never overlap.
 */
export function layoutDoubleElim(matches: Match[]): DeLayoutSection[] {
  const de = matches
    .filter((m) => isDoubleElimRound(m.round))
    .sort((a, b) => deMatchNo(a.round) - deMatchNo(b.round));
  return (['WB', 'LB', 'GF'] as DeSection[])
    .map((key) => ({ key, list: de.filter((m) => deSection(m.round) === key) }))
    .filter((s) => s.list.length > 0)
    .map((s) => layoutSection(s.key, s.list));
}

function layoutSection(key: DeSection, list: Match[]): DeLayoutSection {
  const byRound = new Map(list.map((m) => [m.round, m]));
  const bases: string[] = [];
  for (const m of list) {
    const base = deRoundBase(m.round);
    if (!bases.includes(base)) bases.push(base);
  }

  const feeders = (m: Match): Match[] => {
    // The reset is the grand final played again: draw it as following on from the GF.
    if (deRoundBase(m.round) === 'GFR') return list.filter((x) => deRoundBase(x.round) === 'GF');
    return [m.homeSource, m.awaySource]
      .map(parseDeSource)
      .filter((s) => s?.kind === 'W')
      .map((s) => byRound.get(s!.round))
      .filter((x): x is Match => !!x);
  };
  const fed = new Set(list.flatMap((m) => feeders(m).map((f) => f.round)));
  const roots = list.filter((m) => !fed.has(m.round));

  const row = new Map<string, number>();
  let nextRow = 0;
  const place = (m: Match): number => {
    const known = row.get(m.round);
    if (known != null) return known;
    const kids = feeders(m);
    const r = kids.length ? kids.map(place).reduce((a, b) => a + b, 0) / kids.length : nextRow++;
    row.set(m.round, r);
    return r;
  };
  roots.forEach(place);

  const nodes: DeLayoutNode[] = list.map((m) => ({
    match: m,
    no: deMatchNo(m.round),
    x: bases.indexOf(deRoundBase(m.round)) * DE_BOX.COL_W,
    y: DE_BOX.TOP_PAD + DE_BOX.LABEL_H + (row.get(m.round) ?? 0) * DE_BOX.ROW_H,
  }));
  const nodeByRound = new Map(nodes.map((n) => [n.match.round, n]));

  const edges: DeLayoutEdge[] = [];
  for (const to of nodes) {
    for (const f of feeders(to.match)) {
      const from = nodeByRound.get(f.round);
      if (!from) continue;
      edges.push({ x1: from.x + DE_BOX.W, y1: from.y + DE_BOX.H / 2, x2: to.x, y2: to.y + DE_BOX.H / 2 });
    }
  }

  return {
    key,
    nodes,
    edges,
    columns: bases.map((base, i) => ({ base, x: i * DE_BOX.COL_W })),
    width: (bases.length - 1) * DE_BOX.COL_W + DE_BOX.W + 8,
    height: DE_BOX.TOP_PAD + Math.max(1, nextRow) * DE_BOX.ROW_H,
  };
}
