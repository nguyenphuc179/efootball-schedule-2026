import { Injectable, inject } from '@angular/core';
import { Observable, map, of } from 'rxjs';
import { FirestoreBaseService } from '../../core/services/firestore-base.service';

export type Range = [number, number];
export interface KeywordOverride { qk: Range[]; ak: Range[] }
/** Question number → the admin's own keyword ranges, replacing the built-in ones. */
export type KeywordOverrides = Record<number, KeywordOverride>;
export interface CcafUserState { overrides: KeywordOverrides; favorites: number[]; excluded: number[] }

/** Which question bank: 1 = the original 175, 2 = the second set. Each keeps its own fields. */
export type CcafBank = 1 | 2;

/** Firestore cannot store nested arrays, so ranges are flattened: [s1, e1, s2, e2, …]. */
interface StoredOverride { n?: number; qk: number[]; ak: number[] }
type StoredItems = StoredOverride[] | Record<string, StoredOverride>;
interface StoredDoc {
  /** Array (current) or map keyed by question number (first version) — both are read. */
  items?: StoredItems;
  favorites?: number[];
  /** Questions removed from the practice list (they come back only on a full reset). */
  excluded?: number[];
  /** Same, for question bank 2 (its question numbers are a separate series). */
  items2?: StoredItems;
  favorites2?: number[];
  excluded2?: number[];
  updatedAt?: number;
}

const COLLECTION = 'ccafKeywords';
const itemsKey = (bank: CcafBank) => (bank === 2 ? 'items2' : 'items');
const favKey = (bank: CcafBank) => (bank === 2 ? 'favorites2' : 'favorites');
const exclKey = (bank: CcafBank) => (bank === 2 ? 'excluded2' : 'excluded');

const flatten = (r: Range[]): number[] => r.flat();
const unflatten = (f: number[] | undefined): Range[] => {
  const out: Range[] = [];
  for (let i = 0; f && i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
};

/**
 * The admin's own CCAF practice state, one doc per user at `ccafKeywords/{uid}` (admin-only, own
 * doc only — see firestore.rules): custom keyword ranges and starred questions, per question bank
 * (`items`/`favorites` for bank 1, `items2`/`favorites2` for bank 2 — same doc, so no rule change).
 *
 * Both writes are merges that each replace one whole field. Firestore merges maps key by key but
 * replaces arrays wholesale, so `items` is an array: removing a question's override (reset to
 * default) really removes it, and saving keywords never touches `favorites` or vice versa.
 */
@Injectable({ providedIn: 'root' })
export class CcafKeywordService {
  private fs = inject(FirestoreBaseService);

  stream(uid: string | null | undefined, bank: CcafBank = 1): Observable<CcafUserState> {
    if (!uid) return of({ overrides: {}, favorites: [], excluded: [] });
    return this.fs.streamDoc<StoredDoc>(`${COLLECTION}/${uid}`).pipe(
      map((d) => {
        const overrides: KeywordOverrides = {};
        const raw = d?.[itemsKey(bank)];
        const entries: [number, StoredOverride][] = Array.isArray(raw)
          ? raw.filter((v) => typeof v.n === 'number').map((v) => [v.n as number, v])
          : Object.entries(raw ?? {}).map(([n, v]) => [+n, v]);
        for (const [n, v] of entries) overrides[n] = { qk: unflatten(v.qk), ak: unflatten(v.ak) };
        const fav = d?.[favKey(bank)];
        const excl = d?.[exclKey(bank)];
        return { overrides, favorites: Array.isArray(fav) ? fav : [], excluded: Array.isArray(excl) ? excl : [] };
      })
    );
  }

  async saveOverrides(uid: string, all: KeywordOverrides, bank: CcafBank = 1): Promise<void> {
    const items: StoredOverride[] = Object.entries(all)
      .map(([n, v]) => ({ n: +n, qk: flatten(v.qk), ak: flatten(v.ak) }))
      .sort((x, y) => x.n - y.n);
    await this.fs.set(COLLECTION, uid, { [itemsKey(bank)]: items, updatedAt: Date.now() }, true);
  }

  async saveFavorites(uid: string, favorites: number[], bank: CcafBank = 1): Promise<void> {
    await this.fs.set(
      COLLECTION,
      uid,
      { [favKey(bank)]: [...favorites].sort((a, b) => a - b), updatedAt: Date.now() },
      true
    );
  }

  async saveExcluded(uid: string, excluded: number[], bank: CcafBank = 1): Promise<void> {
    await this.fs.set(
      COLLECTION,
      uid,
      { [exclKey(bank)]: [...excluded].sort((a, b) => a - b), updatedAt: Date.now() },
      true
    );
  }
}
