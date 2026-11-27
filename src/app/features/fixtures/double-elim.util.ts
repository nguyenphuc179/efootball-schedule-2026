import { Match, matchWinner } from '../../models/match.model';

/**
 * Double elimination ("nhánh thắng / nhánh thua") — pure bracket maths, no Angular, no Firestore.
 *
 * Shape: a standard single-elimination winners bracket (WB) of the next power of two, top seeds
 * getting the byes; everyone who loses in the WB drops into the losers bracket (LB); a second loss
 * eliminates. The LB alternates "drop-in" rounds (LB survivors vs. the WB round's losers) with
 * internal rounds that halve the field. The WB champion meets the LB champion in the grand final
 * (GF); if the LB champion wins it, both have one loss and a reset match (GFR) decides the title.
 *
 * Every match's `round` is a code carrying its play-order number, e.g. `WB1 #2`, `LB3 #9`,
 * `WBF #16`, `GF #18` — the number is what placeholders and the UI show ("Thắng #2"). A slot fed by
 * another match stores where from in `homeSource`/`awaySource` ("W:WB1 #2" = winner of #2,
 * "L:WB2 #5" = loser of #5), so the bracket can be re-resolved even after a result is corrected.
 * The GF reset is not generated up front: `planDoubleElimSync` asks for it only once needed.
 */

export interface DeSlot {
  id: string;
  name: string;
  logo: string | null;
}

export interface DePlannedMatch {
  round: string;
  home: DeSlot;
  away: DeSlot;
  homeSource: string | null;
  awaySource: string | null;
}

export type DeSection = 'WB' | 'LB' | 'GF';

const BASES = '(WB\\d+|WBSF|WBF|LB\\d+|LBF|GF|GFR)';
const CODE_RE = new RegExp(`^${BASES} #(\\d+)$`);
const BASE_RE = new RegExp(`^${BASES}$`);
const SOURCE_RE = /^([WL]):(.+)$/;

export function isDoubleElimRound(round: string): boolean {
  return CODE_RE.test(round);
}

/** True for a round code without its number ("WB2", "LBF", "GF"). */
export function isDoubleElimBase(base: string): boolean {
  return BASE_RE.test(base);
}

/** "WB2 #5" → "WB2". */
export function deRoundBase(round: string): string {
  return round.replace(/ #\d+$/, '');
}

/** "WB2 #5" → 5 (the play-order number); 0 for anything that isn't a double-elim code. */
export function deMatchNo(round: string): number {
  return Number(CODE_RE.exec(round)?.[2] ?? 0);
}

export function deSection(round: string): DeSection {
  const base = deRoundBase(round);
  return base.startsWith('WB') ? 'WB' : base.startsWith('LB') ? 'LB' : 'GF';
}

/** "W:WB1 #2" → { kind: 'W', round: 'WB1 #2' }. */
export function parseDeSource(source: string | null | undefined): { kind: 'W' | 'L'; round: string } | null {
  const m = SOURCE_RE.exec(source ?? '');
  return m ? { kind: m[1] as 'W' | 'L', round: m[2] } : null;
}

/** The match number a "Winner WB1 #2" / "Loser WB1 #2" placeholder name refers to, or null. */
export function dePlaceholderRef(name: string | null | undefined): { kind: 'W' | 'L'; no: number } | null {
  const m = /^(Winner|Loser) (.+)$/.exec(name ?? '');
  if (!m || !isDoubleElimRound(m[2])) return null;
  return { kind: m[1] === 'Winner' ? 'W' : 'L', no: deMatchNo(m[2]) };
}

function placeholder(kind: 'W' | 'L', round: string): DeSlot {
  return { id: '', name: `${kind === 'W' ? 'Winner' : 'Loser'} ${round}`, logo: null };
}

/** Matches in a full double-elim bracket for `n` entrants, not counting a possible reset. */
export function doubleElimMatchCount(n: number): number {
  return n >= 2 ? 2 * n - 2 : 0;
}

/** Entrants who skip winners round 1 (the bracket is padded to the next power of two). */
export function doubleElimByes(n: number): number {
  return n >= 2 ? nextPow2(n) - n : 0;
}

// --- building ------------------------------------------------------------------------------

type Ref = { kind: 'W' | 'L'; key: string };
type Feed = { slot: DeSlot } | { ref: Ref } | null;

interface Node {
  key: string;
  section: DeSection;
  /** WB round k, raw LB round (may be renumbered once empty rounds are dropped), 1 for the GF. */
  round: number;
  home: Exclude<Feed, null>;
  away: Exclude<Feed, null>;
}

/**
 * Plans every match of the bracket for `seeds` in seed order (seed 1 first). The returned list is
 * in play order — the `#n` in each round code.
 */
export function buildDoubleElim(seeds: DeSlot[]): DePlannedMatch[] {
  const n = seeds.length;
  if (n < 2) return [];

  const size = nextPow2(n);
  const rounds = Math.log2(size);
  const nodes = new Map<string, Node>();

  const play = (section: DeSection, round: number, index: number, a: Feed, b: Feed): Feed => {
    if (!a && !b) return null;
    if (!a || !b) return a ?? b; // bye: the one entrant goes straight through
    const key = `${section}${round}-${index}`;
    nodes.set(key, { key, section, round, home: a, away: b });
    return { ref: { kind: 'W', key } };
  };
  const loserOf = (f: Feed): Feed => (f && 'ref' in f && f.ref.kind === 'W' ? { ref: { kind: 'L', key: f.ref.key } } : null);

  // Winners bracket — the same seeding (and byes) as the single-elimination bracket.
  let wb: Feed[] = seedOrder(size).map((v) => (v <= n ? { slot: seeds[v - 1] } : null));
  const wbLosers: Feed[][] = [];
  for (let k = 1; k <= rounds; k++) {
    const next: Feed[] = [];
    const losers: Feed[] = [];
    for (let i = 0; i < wb.length / 2; i++) {
      const out = play('WB', k, i, wb[2 * i], wb[2 * i + 1]);
      next.push(out);
      losers.push(wb[2 * i] && wb[2 * i + 1] ? loserOf(out) : null);
    }
    wbLosers[k] = losers;
    wb = next;
  }
  const wbChampion = wb[0];

  // Losers bracket.
  const pairUp = (feeds: Feed[], round: number): Feed[] =>
    Array.from({ length: feeds.length / 2 }, (_, i) => play('LB', round, i, feeds[2 * i], feeds[2 * i + 1]));

  let lb: Feed[];
  if (rounds === 1) {
    lb = wbLosers[1]; // two entrants: the WB final's loser is the LB champion without playing
  } else {
    let lbRound = 1;
    lb = pairUp(wbLosers[1], lbRound);
    for (let k = 2; k <= rounds; k++) {
      const drops = bestDropOrder(lb, wbLosers[k], nodes);
      lbRound++;
      lb = lb.map((f, i) => play('LB', lbRound, i, f, drops[i]));
      if (k < rounds) {
        lbRound++;
        lb = pairUp(lb, lbRound);
      }
    }
  }
  const lbChampion = lb[0];
  play('GF', 1, 0, wbChampion, lbChampion);

  // Play order: WB1, LB1, then each WB round followed by the LB rounds its losers unlock.
  const order: [DeSection, number][] = [['WB', 1], ['LB', 1]];
  for (let k = 2; k <= rounds; k++) {
    order.push(['WB', k], ['LB', 2 * k - 2]);
    if (k < rounds) order.push(['LB', 2 * k - 1]);
  }
  order.push(['GF', 1]);

  // LB rounds with no actual match (everyone had a bye) are dropped from the numbering.
  const lbRounds = [...new Set([...nodes.values()].filter((x) => x.section === 'LB').map((x) => x.round))].sort((a, b) => a - b);
  const baseOf = (x: Node): string => {
    if (x.section === 'GF') return 'GF';
    if (x.section === 'WB') return x.round === rounds ? 'WBF' : x.round === rounds - 1 && x.round >= 2 ? 'WBSF' : `WB${x.round}`;
    const j = lbRounds.indexOf(x.round) + 1;
    return j === lbRounds.length ? 'LBF' : `LB${j}`;
  };

  const codeOf = new Map<string, string>();
  const ordered: Node[] = [];
  for (const [section, round] of order) {
    const inRound = [...nodes.values()]
      .filter((x) => x.section === section && x.round === round)
      .sort((a, b) => indexOf(a.key) - indexOf(b.key));
    for (const x of inRound) {
      ordered.push(x);
      codeOf.set(x.key, `${baseOf(x)} #${ordered.length}`);
    }
  }

  const side = (f: Exclude<Feed, null>): { slot: DeSlot; source: string | null } => {
    if ('slot' in f) return { slot: f.slot, source: null };
    const round = codeOf.get(f.ref.key)!;
    return { slot: placeholder(f.ref.kind, round), source: `${f.ref.kind}:${round}` };
  };

  return ordered.map((x) => {
    const home = side(x.home);
    const away = side(x.away);
    return {
      round: codeOf.get(x.key)!,
      home: home.slot,
      away: away.slot,
      homeSource: home.source,
      awaySource: away.source,
    };
  });
}

/**
 * Orders the WB round's losers as they drop into the LB, picking whichever standard arrangement
 * (reversed, as-is, halves swapped, both) least often pairs a player with someone who may have
 * just knocked them down — i.e. an LB player whose WB loss came from inside the dropping
 * player's own part of the winners bracket. Later WB rounds weigh more: a recent opponent is the
 * likelier rematch.
 */
function bestDropOrder(lb: Feed[], drops: Feed[], nodes: Map<string, Node>): Feed[] {
  const subtree = (key: string): Set<string> => {
    const out = new Set<string>([key]);
    const node = nodes.get(key);
    for (const f of node ? [node.home, node.away] : []) {
      if ('ref' in f && f.ref.kind === 'W' && nodes.get(f.ref.key)?.section === 'WB') {
        for (const k of subtree(f.ref.key)) out.add(k);
      }
    }
    return out;
  };
  const origins = (f: Feed): string[] => {
    if (!f || !('ref' in f)) return [];
    const node = nodes.get(f.ref.key);
    if (!node) return [];
    if (f.ref.kind === 'L') return node.section === 'WB' ? [f.ref.key] : [];
    if (node.section !== 'LB') return [];
    return [...origins(node.home), ...origins(node.away)];
  };
  const cost = (a: Feed, b: Feed): number => {
    if (!a || !b || !('ref' in b)) return 0;
    const sub = subtree(b.ref.key);
    return origins(a)
      .filter((k) => sub.has(k))
      .reduce((sum, k) => sum + 2 ** (nodes.get(k)?.round ?? 0), 0);
  };

  const half = drops.length / 2;
  const reversed = [...drops].reverse();
  const candidates =
    drops.length < 2
      ? [drops]
      : [reversed, drops, [...drops.slice(half), ...drops.slice(0, half)], [...reversed.slice(half), ...reversed.slice(0, half)]];

  let best = candidates[0];
  let bestCost = Infinity;
  for (const c of candidates) {
    const total = lb.reduce((sum, f, i) => sum + cost(f, c[i]), 0);
    if (total < bestCost) {
      best = c;
      bestCost = total;
    }
  }
  return best;
}

function indexOf(key: string): number {
  return Number(key.split('-')[1]);
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Standard single-elimination seed order for a bracket of `n` (power of two) positions. */
function seedOrder(n: number): number[] {
  let seeds = [1, 2];
  while (seeds.length < n) {
    const sum = seeds.length * 2 + 1;
    const next: number[] = [];
    for (const s of seeds) next.push(s, sum - s);
    seeds = next;
  }
  return seeds.slice(0, n);
}

// --- reading / keeping in sync -------------------------------------------------------------

function slotOf(m: Match, side: 'home' | 'away'): DeSlot {
  return side === 'home'
    ? { id: m.homeTeamId, name: m.homeTeamName ?? '', logo: m.homeTeamLogo ?? null }
    : { id: m.awayTeamId, name: m.awayTeamName ?? '', logo: m.awayTeamLogo ?? null };
}

function outcome(m: Match | undefined): { winner: DeSlot; loser: DeSlot } | null {
  if (!m || m.status !== 'completed' || !m.homeTeamId || !m.awayTeamId) return null;
  const w = matchWinner(m);
  if (!w) return null;
  return w === 'home'
    ? { winner: slotOf(m, 'home'), loser: slotOf(m, 'away') }
    : { winner: slotOf(m, 'away'), loser: slotOf(m, 'home') };
}

/** The tournament's champion once decided (GF won by the WB side, or the reset played). */
export function deChampion(matches: Match[]): DeSlot | null {
  const gf = matches.find((m) => isDoubleElimRound(m.round) && deRoundBase(m.round) === 'GF');
  const gfResult = outcome(gf);
  if (!gf || !gfResult) return null;
  if (matchWinner(gf) === 'home') return gfResult.winner;
  const reset = matches.find((m) => isDoubleElimRound(m.round) && deRoundBase(m.round) === 'GFR');
  return outcome(reset)?.winner ?? null;
}

export interface DeSyncPlan {
  /** Slots whose entrant changed: a decided source match filled in, or a corrected result. */
  patches: { id: string; patch: Partial<Match> }[];
  /** The GF reset to create — the LB champion just won the grand final. */
  createReset: DePlannedMatch | null;
  /** Unplayed resets to remove: no longer needed (the GF result now says the WB side won), or a
   *  duplicate left by two admins syncing at the same moment. */
  deleteIds: string[];
}

/**
 * What has to change for every unplayed match to show the entrants its sources now decide.
 * Played matches are never touched. Idempotent: applying the plan and re-planning gives nothing.
 */
export function planDoubleElimSync(matches: Match[]): DeSyncPlan {
  const de = matches.filter((m) => isDoubleElimRound(m.round));
  const byRound = new Map(de.map((m) => [m.round, m]));
  const patches: DeSyncPlan['patches'] = [];

  for (const m of de) {
    if (m.status === 'completed') continue;
    const patch: Partial<Match> = {};
    for (const side of ['home', 'away'] as const) {
      const src = parseDeSource(m[`${side}Source`]);
      if (!src) continue;
      const o = outcome(byRound.get(src.round));
      const want = o ? (src.kind === 'W' ? o.winner : o.loser) : placeholder(src.kind, src.round);
      const have = slotOf(m, side);
      if (have.id !== want.id || have.name !== want.name || have.logo !== want.logo) {
        patch[`${side}TeamId`] = want.id;
        patch[`${side}TeamName`] = want.name;
        patch[`${side}TeamLogo`] = want.logo;
      }
    }
    if (Object.keys(patch).length) patches.push({ id: m.id, patch });
  }

  const gf = de.find((m) => deRoundBase(m.round) === 'GF');
  const needReset = !!gf && !!outcome(gf) && matchWinner(gf) === 'away';
  // A played reset is kept first, so a duplicate never wins over the one with the result.
  const resets = de
    .filter((m) => deRoundBase(m.round) === 'GFR')
    .sort((a, b) => Number(b.status === 'completed') - Number(a.status === 'completed') || a.id.localeCompare(b.id));
  const deleteIds = (needReset ? resets.slice(1) : resets).filter((m) => m.status !== 'completed').map((m) => m.id);

  let createReset: DePlannedMatch | null = null;
  if (gf && needReset && resets.length === 0) {
    createReset = {
      round: `GFR #${deMatchNo(gf.round) + 1}`,
      home: slotOf(gf, 'home'),
      away: slotOf(gf, 'away'),
      homeSource: gf.homeSource ?? null,
      awaySource: gf.awaySource ?? null,
    };
  }

  return { patches: patches.filter((p) => !deleteIds.includes(p.id)), createReset, deleteIds };
}

export function deSyncNeeded(plan: DeSyncPlan): boolean {
  return plan.patches.length > 0 || !!plan.createReset || plan.deleteIds.length > 0;
}
