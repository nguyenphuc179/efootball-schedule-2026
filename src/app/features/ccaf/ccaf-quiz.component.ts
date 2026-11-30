import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { map, switchMap } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/services/auth.service';
import { CCAF_QUESTIONS, CcafQuestion } from './ccaf-questions.data';
import { CCAF_QUESTIONS_2 } from './ccaf-questions-2.data';
import { ToastService } from '../../core/services/toast.service';
import {
  CcafBank,
  CcafKeywordService,
  CcafUserState,
  KeywordOverride,
  KeywordOverrides,
  Range,
} from './ccaf-keyword.service';

/**
 * Admin-only practice page for the CCAF exam (Claude Certified Architect – Foundations).
 * Ported from the standalone on-tap-175-cau.html. Answer progress is per-browser (localStorage);
 * the admin's own keyword edits are synced through Firestore (`ccafKeywords/{uid}`).
 * Two question banks share this one component: /ccaf (bank 1) and /ccaf/2 (bank 2, picked by
 * route data). Each bank has its own progress, stars and keywords; every question is tagged with
 * its counterpart in the other bank so the two can be compared side by side.
 * UI copy is hard-coded Vietnamese on purpose — the owner asked for no i18n here.
 */

/**
 * mark = quiz, with the answer keywords highlighted directly on the correct option.
 * answer = read-only, only the correct option is shown.
 */
type Mode = 'quiz' | 'study' | 'answer' | 'hint' | 'mark' | 'cards';
/** cmp_* compare against the other bank: only here / reworded there / different correct answer. */
/** excluded = the questions removed from the list; every other filter hides them. */
type Filter =
  | 'all' | 'todo' | 'wrong' | 'fav' | 'fav_todo' | 'cmp_same' | 'cmp_only' | 'cmp_reworded' | 'cmp_diff' | 'retry' | 'excluded';
type Target = 'q' | 'a';
/** A run of text: `o` = its offset in the source string, `i` = index of its keyword range or -1. */
interface Seg { t: string; k: boolean; o: number; i: number }
interface Chip { t: string; i: number }
interface Base { q: CcafQuestion; answerText: string; haystack: string }
interface ViewQ {
  q: CcafQuestion;
  pSegs: Seg[];
  aSegs: Seg[];
  qKeywords: string[];
  aKeywords: string[];
}

const LS_PICKS = 'ccaf.picks';
const LS_KW = 'ccaf.kw';
const LS_MODE = 'ccaf.mode';
const LS_BAR = 'ccaf.barCollapsed';
const LS_RETRY = 'ccaf.retry';
const LS_RESTORE_EXCL = 'ccaf.resetRestoresExcluded';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Split `text` into plain / keyword segments from sorted [start, end) ranges. */
function segments(text: string, ranges: Range[]): Seg[] {
  const out: Seg[] = [];
  let i = 0;
  ranges.forEach(([a, b], idx) => {
    if (a < i || b <= a || b > text.length) return; // stale / invalid range: skip it
    if (a > i) out.push({ t: text.slice(i, a), k: false, o: i, i: -1 });
    out.push({ t: text.slice(a, b), k: true, o: a, i: idx });
    i = b;
  });
  if (i < text.length) out.push({ t: text.slice(i), k: false, o: i, i: -1 });
  return out;
}

/** Sort and merge overlapping / touching ranges. */
function normalize(ranges: Range[]): Range[] {
  const sorted = ranges.map(([a, b]) => [a, b] as Range).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

const sameRanges = (x: Range[], y: Range[]) => JSON.stringify(x) === JSON.stringify(y);

const toBase = (qs: CcafQuestion[]): Base[] =>
  qs.map((q) => ({
    q,
    answerText: q.o.find((o) => o.l === q.a)?.t ?? '',
    haystack: (q.p + ' ' + q.o.map((o) => o.t).join(' ')).toLowerCase(),
  }));

const BANKS: Record<CcafBank, Base[]> = { 1: toBase(CCAF_QUESTIONS), 2: toBase(CCAF_QUESTIONS_2) };

/** The same question in the other bank. `exact` = near-identical text; `diff` = the two banks
 *  mark different options as correct. Built from bank 2's `m` links, in both directions. */
interface Counterpart { bank: CcafBank; q: CcafQuestion; exact: boolean; diff: boolean }
const COUNTERPARTS: Record<CcafBank, Map<number, Counterpart>> = (() => {
  const byN1 = new Map(CCAF_QUESTIONS.map((q) => [q.n, q]));
  const to1 = new Map<number, Counterpart>();
  const to2 = new Map<number, Counterpart>();
  for (const q2 of CCAF_QUESTIONS_2) {
    const q1 = q2.m && byN1.get(q2.m.n);
    if (!q2.m || !q1) continue;
    const exact = q2.m.x === 1;
    const diff = q2.m.d === 1;
    to1.set(q2.n, { bank: 1, q: q1, exact, diff });
    to2.set(q1.n, { bank: 2, q: q2, exact, diff });
  }
  return { 1: to2, 2: to1 };
})();

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota — progress just won't persist */
  }
}

@Component({
  selector: 'app-ccaf-quiz',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #col class="app-content-area px-4 pt-6 max-w-3xl mx-auto">
      <header class="flex items-start gap-3">
        <div class="min-w-0">
          <h1 class="text-2xl font-bold leading-tight">Ôn thi CCAF</h1>
          <p class="text-sm text-gray-500">Claude Certified Architect – Foundations</p>
        </div>
        <a
          [routerLink]="bank === 1 ? '/ccaf/thi' : '/ccaf/2/thi'"
          class="ml-auto shrink-0 btn-primary !min-h-0 !py-2 !px-3.5 text-sm flex items-center gap-1.5"
          title="Thi thử có giờ: chọn ngẫu nhiên câu hỏi, 2 phút mỗi câu, hết giờ tự nộp"
        >
          <span class="material-icons text-[18px]">timer</span> Thi thử
        </a>
      </header>

      <nav class="mt-4 inline-flex rounded-xl bg-gray-100 p-1 text-sm" aria-label="Bộ đề">
        @for (b of banks; track b.id) {
          <a
            class="!min-h-0 rounded-lg px-3.5 py-1.5 font-semibold transition-colors"
            [class]="b.id === bank ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'"
            [routerLink]="b.link"
            [attr.aria-current]="b.id === bank ? 'page' : null"
          >
            Bộ {{ b.id }} <span class="font-normal" [class]="b.id === bank ? 'text-gray-500' : 'text-gray-400'">· {{ b.count }} câu</span>
          </a>
        }
      </nav>

      <!-- Against the other bank: one tile per comparison tag, each a filter (click again = all). -->
      <section class="mt-4 mb-4" aria-label="So sánh với bộ kia">
        <p class="text-xs text-gray-500 mb-1.5">So với Bộ {{ otherBank }} · bấm một ô để lọc</p>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          @for (s of cmpTiles; track s.filter) {
            <button
              type="button"
              class="!min-h-0 text-left rounded-xl border px-3 py-2 transition-colors"
              [class]="filter() === s.filter ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:bg-gray-50'"
              [attr.aria-pressed]="filter() === s.filter"
              [title]="s.hint"
              (click)="filter.set(filter() === s.filter ? 'all' : s.filter)"
            >
              <span class="flex items-baseline gap-1.5">
                <b class="text-lg tabular-nums" [class]="s.filter === 'cmp_diff' && s.count ? 'text-accent-red' : ''">{{ s.count }}</b>
                <span class="text-xs text-gray-500 truncate">{{ s.label }}</span>
              </span>
              <span class="mt-1 inline-block text-[10px] font-semibold rounded px-1.5 py-0.5" [class]="s.tagCls">{{ s.tag }}</span>
            </button>
          }
        </div>
      </section>

      <div
        #toolbar
        class="sticky-tabs bg-white border-b border-gray-200 -mx-4 px-4 py-2.5 flex flex-wrap gap-2 items-center"
      >
        @if (!barCollapsed()) {
          <input
            type="search"
            class="input-field !py-2 !text-sm flex-1 min-w-[12rem]"
            placeholder="Tìm theo số câu hoặc từ khoá…"
            aria-label="Tìm"
            [value]="search()"
            (input)="search.set($any($event.target).value)"
          />
          <select
            class="input-field !py-2 !text-sm !w-auto"
            aria-label="Lọc"
            [value]="filter()"
            (change)="filter.set($any($event.target).value)"
          >
            <option value="all">Tất cả</option>
            <option value="todo">Chưa làm</option>
            <option value="wrong">Câu làm sai ({{ wrongCount() }})</option>
            @if (retry().length) {
              <option value="retry">↻ Đang làm lại câu sai ({{ retry().length }})</option>
            }
            <option value="fav">★ Câu đã đánh dấu ({{ favCount() }})</option>
            <option value="fav_todo">★ Đã đánh dấu, chưa làm</option>
            <option value="excluded">⊘ Câu đã loại bỏ ({{ exclCount() }})</option>
            <option value="cmp_same">Giống hệt Bộ {{ otherBank }} ({{ cmpCounts.same - cmpCounts.reworded }})</option>
            <option value="cmp_only">Không có ở Bộ {{ otherBank }} ({{ cmpCounts.only }})</option>
            <option value="cmp_reworded">Diễn đạt lại so với Bộ {{ otherBank }} ({{ cmpCounts.reworded }})</option>
            <option value="cmp_diff">Đáp án khác Bộ {{ otherBank }} ({{ cmpCounts.diff }})</option>
          </select>
          <select
            class="input-field !py-2 !text-sm !w-auto"
            aria-label="Chế độ"
            [value]="mode()"
            (change)="mode.set($any($event.target).value)"
          >
            <option value="quiz">Làm bài</option>
            <option value="study">Hiện sẵn đáp án</option>
            <option value="answer">Chỉ hiện đáp án đúng</option>
            <option value="hint">Làm bài + gợi ý</option>
            <option value="mark">Làm bài + gợi ý trên đáp án đúng</option>
            <option value="cards">Thẻ từ khoá (học vẹt)</option>
          </select>
          <!-- One row of same-sized tool chips; the "redo" group sits at the right end. -->
          <div class="w-full flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              [class]="tool(kwOn())"
              [attr.aria-pressed]="kwOn()"
              title="Tô từ khoá trong đề và đáp án đúng"
              (click)="kwOn.set(!kwOn())"
            >
              <span class="material-icons text-[17px]">highlight</span> Từ khoá
            </button>
            <span class="inline-flex">
              <button
                type="button"
                [class]="tool(!!order()) + (order() ? ' !rounded-r-none' : '')"
                [attr.aria-pressed]="!!order()"
                [title]="order() ? 'Về thứ tự gốc 1 → ' + activeTotal() : 'Xáo trộn thứ tự câu (refresh trang sẽ về thứ tự gốc)'"
                (click)="order() ? order.set(null) : shuffle()"
              >
                <span class="material-icons text-[17px]">shuffle</span> Xáo câu
              </button>
              @if (order()) {
                <button
                  type="button"
                  [class]="tool(true) + ' !rounded-l-none !border-l-0 !px-2'"
                  aria-label="Xáo trộn lại"
                  title="Xáo trộn lại"
                  (click)="shuffle()"
                >
                  <span class="material-icons text-[17px]">refresh</span>
                </button>
              }
            </span>
            <span class="inline-flex">
              <button
                type="button"
                [class]="tool(!!optOrder()) + (optOrder() ? ' !rounded-r-none' : '')"
                [attr.aria-pressed]="!!optOrder()"
                [title]="optOrder() ? 'Về thứ tự đáp án gốc A–D' : 'Xáo thứ tự đáp án của mọi câu (refresh trang sẽ về thứ tự gốc)'"
                (click)="optOrder() ? optOrder.set(null) : shuffleOptions()"
              >
                <span class="material-icons text-[17px]">swap_vert</span> Xáo đáp án
              </button>
              @if (optOrder()) {
                <button
                  type="button"
                  [class]="tool(true) + ' !rounded-l-none !border-l-0 !px-2'"
                  aria-label="Xáo đáp án lại"
                  title="Xáo đáp án lại"
                  (click)="shuffleOptions()"
                >
                  <span class="material-icons text-[17px]">refresh</span>
                </button>
              }
            </span>
            <button
              type="button"
              [class]="tool(navOpen())"
              [attr.aria-expanded]="navOpen()"
              (click)="navOpen.set(!navOpen())"
            >
              <span class="material-icons text-[17px]">grid_view</span> Đi tới câu
            </button>

            <span class="ml-auto flex items-center gap-1.5">
              @if (syncCandidates().exact.length || syncCandidates().reworded.length) {
                <button
                  type="button"
                  [class]="tool(false)"
                  [title]="'Loại bỏ ở đây các câu giống hệt những câu bạn đã loại ở Bộ ' + otherBank"
                  (click)="syncExcluded()"
                >
                  <span class="material-icons text-[17px]">sync_alt</span>
                  Loại theo Bộ {{ otherBank }} · {{ syncCandidates().exact.length }}
                </button>
              }
              @if (wrongCount()) {
                <button
                  type="button"
                  [class]="tool(false) + ' !text-accent-red'"
                  title="Xoá kết quả các câu làm sai để làm lại, câu đúng giữ nguyên"
                  (click)="resetWrong()"
                >
                  <span class="material-icons text-[17px]">replay</span> Làm lại câu sai · {{ wrongCount() }}
                </button>
              }
              <button
                type="button"
                [class]="tool(false)"
                [title]="favScope() ? 'Xoá kết quả các câu ★ để làm lại' : 'Xoá toàn bộ kết quả để làm lại từ đầu (tuỳ chọn đưa các câu đã loại bỏ trở lại)'"
                (click)="reset()"
              >
                <span class="material-icons text-[17px]">restart_alt</span> {{ favScope() ? 'Làm lại câu ★' : 'Làm lại' }}
              </button>
            </span>
          </div>
        }
        <div class="w-full flex items-center gap-2 min-w-0">
          <div class="flex-1 min-w-0">
            <p class="text-xs text-gray-500 truncate">
              <b class="text-gray-700 tabular-nums">{{ score().done }}</b>/{{ activeTotal() }} đã làm
              · đúng <b class="text-gray-700 tabular-nums">{{ score().ok }}</b>
              @if (score().done) { <span class="tabular-nums">({{ score().pct }}%)</span> }
              @if (exclCount()) {
                · <span class="tabular-nums">đã loại {{ exclCount() }}</span>
              }
              @if (retry().length) {
                · <span class="text-primary-700">làm lại câu sai {{ retryScore().done }}/{{ retry().length }}, đúng {{ retryScore().ok }}</span>
              }
              @if (barCollapsed()) {
                @if (filterLabel()) { · <span class="text-primary-700">{{ filterLabel() }}</span> }
                @if (order()) { · <span class="text-primary-700">xáo câu</span> }
                @if (optOrder()) { · <span class="text-primary-700">xáo đáp án</span> }
              }
            </p>
            <div class="mt-1 h-1 rounded-full bg-gray-100 overflow-hidden" aria-hidden="true">
              <div class="h-full bg-primary-500 transition-all" [style.width.%]="activeTotal() ? (score().done / activeTotal()) * 100 : 0"></div>
            </div>
          </div>
          @if (barCollapsed()) {
            <button
              type="button"
              class="w-8 h-8 shrink-0 flex items-center justify-center rounded-full hover:bg-gray-100"
              [class]="navOpen() ? 'text-primary-700' : 'text-gray-500'"
              aria-label="Đi tới câu"
              title="Đi tới câu"
              [attr.aria-expanded]="navOpen()"
              (click)="navOpen.set(!navOpen())"
            >
              <span class="material-icons text-[20px]">grid_view</span>
            </button>
          }
          <button
            type="button"
            class="w-8 h-8 shrink-0 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500"
            [attr.aria-label]="barCollapsed() ? 'Mở rộng thanh công cụ' : 'Thu gọn thanh công cụ'"
            [title]="barCollapsed() ? 'Mở rộng thanh công cụ' : 'Thu gọn thanh công cụ'"
            [attr.aria-expanded]="!barCollapsed()"
            (click)="barCollapsed.set(!barCollapsed())"
          >
            <span class="material-icons text-[22px]">{{ barCollapsed() ? 'expand_more' : 'expand_less' }}</span>
          </button>
        </div>

        @if (navOpen()) {
          <div class="w-full max-h-[50vh] overflow-y-auto pt-1 pb-2">
            <div class="flex flex-wrap items-center gap-2 mb-2">
              <input
                #jumpInput
                type="number"
                inputmode="numeric"
                min="1"
                [max]="navCells().length"
                class="input-field !py-1.5 !text-sm !w-28"
                placeholder="Số câu…"
                aria-label="Gõ số câu rồi Enter"
                (keydown.enter)="jumpTyped(jumpInput)"
              />
              <button type="button" class="btn-primary !py-1.5 !px-3 text-sm" (click)="jumpTyped(jumpInput)">Đi</button>
              <span class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500">
                <span class="flex items-center gap-1"><i class="w-3 h-3 rounded bg-primary-50 border border-primary-500"></i>Đúng</span>
                <span class="flex items-center gap-1"><i class="w-3 h-3 rounded bg-red-50 border border-accent-red"></i>Sai</span>
                <span class="flex items-center gap-1"><i class="w-3 h-3 rounded bg-gray-100 border border-gray-200"></i>Chưa làm</span>
                <span class="flex items-center gap-1"><span class="text-accent-amber">★</span>Đã đánh dấu</span>
              </span>
            </div>
            <div class="grid gap-1" style="grid-template-columns: repeat(auto-fill, minmax(2.4rem, 1fr))">
              @for (c of navCells(); track c.n) {
                <button
                  type="button"
                  class="relative h-9 rounded-lg border text-xs font-semibold"
                  [class]="c.cls"
                  [attr.aria-label]="'Câu ' + c.no"
                  [title]="'Câu ' + c.no"
                  (click)="jumpTo(c.n)"
                >
                  {{ c.no }}
                  @if (c.fav) {
                    <span class="absolute -top-1 -right-0.5 text-[11px] leading-none text-accent-amber">★</span>
                  }
                </button>
              }
            </div>
          </div>
        }
      </div>

      @if (showTop()) {
        <button
          type="button"
          class="fixed right-4 bottom-24 lg:bottom-6 z-30 w-11 h-11 rounded-full bg-primary-500 text-white shadow-lg flex items-center justify-center"
          aria-label="Lên đầu trang"
          title="Lên đầu trang"
          (click)="toTop()"
        >
          <span class="material-icons">arrow_upward</span>
        </button>
      }

      @if (!rows().length) {
        <p class="text-center text-gray-400 py-10">
          {{ filter() === 'excluded' && !search() ? 'Chưa loại bỏ câu nào.' : 'Không có câu nào khớp.' }}
        </p>
      }

      <!-- Header row of a question: number, other-bank tag, star, edit toggle. -->
      <ng-template #head let-v>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          @let out = excluded().has(v.q.n);
          @if (out) {
            <b class="text-sm sm:text-base text-gray-500">Câu gốc #{{ v.q.n }}</b>
            <span class="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-gray-100 text-gray-500">đã loại bỏ</span>
          } @else {
            <b class="text-sm sm:text-base">Câu {{ displayNo().get(v.q.n) ?? v.q.n }}</b>
          }
          @if (!out && !order() && exclCount()) {
            <!-- renumbered because some questions were removed: keep the source number in sight -->
            <span class="text-[11px] text-gray-400 tabular-nums">gốc #{{ v.q.n }}</span>
          }
          @if (!out && order()) {
            @let shown = origShown().has(v.q.n);
            <button
              type="button"
              class="inline-flex items-center gap-1 text-[11px] text-gray-400 rounded px-1 py-0.5 hover:bg-gray-100"
              [attr.aria-label]="shown ? 'Ẩn số gốc' : 'Hiện số gốc'"
              [title]="shown ? 'Ẩn số gốc' : 'Hiện số gốc'"
              (click)="toggleReveal(v.q.n)"
            >
              <span class="tabular-nums">gốc #{{ shown ? v.q.n : '•••' }}</span>
              <span class="material-icons text-[14px]">{{ shown ? 'visibility_off' : 'visibility' }}</span>
            </button>
          }
          @if (counterpart(v.q.n); as c) {
            <button
              type="button"
              class="inline-flex items-center gap-0.5 text-[11px] font-semibold rounded px-1.5 py-0.5"
              [class]="compareOpen().has(v.q.n) ? 'bg-primary-500 text-white' : c.exact ? 'bg-gray-100 text-gray-600 hover:bg-gray-200' : 'bg-primary-50 text-primary-700'"
              [attr.aria-expanded]="compareOpen().has(v.q.n)"
              [title]="(c.exact ? 'Giống' : 'Diễn đạt lại từ') + ' Bộ ' + c.bank + ' câu ' + c.q.n + ' — bấm để mở ra so'"
              (click)="toggleCompare(v.q.n)"
            >
              {{ c.exact ? '=' : '≈' }} Bộ {{ c.bank }} · câu {{ c.q.n }}
              <span class="material-icons text-[14px]">{{ compareOpen().has(v.q.n) ? 'expand_less' : 'expand_more' }}</span>
            </button>
            @if (c.diff) {
              <span
                class="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-red-50 text-accent-red"
                title="Cùng câu hỏi nhưng hai bộ chọn đáp án đúng khác nhau"
              >đáp án khác Bộ {{ c.bank }}</span>
            }
          } @else {
            <span
              class="text-[10px] font-semibold rounded px-1.5 py-0.5 border border-primary-500 text-primary-700"
              [title]="'Không có câu tương ứng ở Bộ ' + otherBank"
            >chỉ có ở Bộ {{ bank }}</span>
          }
          <button
            type="button"
            class="ml-auto w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100"
            [class]="favorites().has(v.q.n) ? 'text-accent-amber' : 'text-gray-400'"
            [attr.aria-pressed]="favorites().has(v.q.n)"
            [attr.aria-label]="favorites().has(v.q.n) ? 'Bỏ đánh dấu' : 'Đánh dấu câu này'"
            [title]="favorites().has(v.q.n) ? 'Bỏ đánh dấu' : 'Đánh dấu câu này'"
            (click)="toggleFav(v.q.n)"
          >
            <span class="material-icons text-[20px]">{{ favorites().has(v.q.n) ? 'star' : 'star_border' }}</span>
          </button>
          <button
            type="button"
            class="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100"
            [class]="out ? 'text-primary-700' : 'text-gray-400'"
            [attr.aria-label]="out ? 'Đưa câu này trở lại danh sách' : 'Loại bỏ câu này khỏi danh sách'"
            [title]="out ? 'Đưa câu này trở lại danh sách' : 'Loại bỏ câu này khỏi danh sách'"
            (click)="toggleExclude(v.q.n)"
          >
            <span class="material-icons text-[19px]">{{ out ? 'settings_backup_restore' : 'remove_circle_outline' }}</span>
          </button>
          <button
            type="button"
            class="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100"
            [class]="editing() === v.q.n ? 'text-amber-700' : 'text-gray-400'"
            [attr.aria-label]="editing() === v.q.n ? 'Đóng sửa từ khoá' : 'Sửa từ khoá'"
            [title]="editing() === v.q.n ? 'Đóng sửa từ khoá' : 'Sửa từ khoá'"
            (click)="editing() === v.q.n ? cancelEdit() : startEdit(v.q.n)"
          >
            <span class="material-icons text-[18px]">{{ editing() === v.q.n ? 'close' : 'edit' }}</span>
          </button>
        </div>
      </ng-template>

      <!-- The same question in the other bank, unfolded from its tag. Letters are that bank's own.
           side = shown in the side column right of the question (smaller type); else stacked below. -->
      <ng-template #compare let-v let-side="side">
        @if (compareOpen().has(v.q.n) && counterpart(v.q.n); as c) {
          <div
            class="rounded-xl border border-gray-200 bg-gray-50 p-3"
            [class]="side ? 'text-[13px]' : 'mt-3 text-sm'"
          >
            <div class="flex flex-wrap items-center gap-2 mb-2">
              <b>Bộ {{ c.bank }} · câu {{ c.q.n }}</b>
              <span class="text-xs text-gray-500">{{ c.exact ? 'nội dung giống' : 'diễn đạt lại' }}</span>
              <button
                type="button"
                class="ml-auto w-7 h-7 flex items-center justify-center rounded-full hover:bg-gray-200 text-gray-500"
                aria-label="Đóng so sánh"
                (click)="toggleCompare(v.q.n)"
              >
                <span class="material-icons text-[18px]">close</span>
              </button>
            </div>
            @if (c.diff) {
              <p class="text-xs font-semibold text-accent-red mb-2">
                Hai bộ chọn đáp án đúng khác nhau — đối chiếu đáp án được tô ở đây với bộ đang làm.
              </p>
            }
            <p class="whitespace-pre-line border-l-4 border-gray-200 pl-3 mb-2 leading-relaxed">{{ c.q.p }}</p>
            <div class="flex flex-col gap-1">
              @for (o of c.q.o; track o.l) {
                <div
                  class="flex gap-2 items-start rounded-lg border px-2.5 py-1.5"
                  [class]="o.l === c.q.a ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white'"
                >
                  <span class="shrink-0 font-bold" [class]="o.l === c.q.a ? 'text-primary-700' : 'text-gray-400'">{{ o.l }}</span>
                  <span class="leading-snug">{{ o.t }}</span>
                  @if (o.l === c.q.a) {
                    <span class="ml-auto shrink-0 text-xs font-semibold text-primary-700">✓ đúng</span>
                  }
                </div>
              }
            </div>
          </div>
        }
      </ng-template>

      <!-- Keyword editor for the question being edited (desktop: select text; mobile: type). -->
      <ng-template #editor let-v let-side="side">
        @if (editing() === v.q.n && draftView(); as d) {
          <div
            class="rounded-xl border border-dashed border-amber-200 bg-amber-50 p-3 flex flex-col gap-3"
            [class]="side ? '' : 'mt-3'"
          >
            <p class="text-xs text-gray-500">
              @if (isDesktop()) {
                Bôi đen chữ trong đề hoặc đáp án để thêm từ khoá. Bấm vào một từ khoá đang tô (hoặc dấu ×) để bỏ.
              } @else {
                Gõ từ khoá rồi bấm "Thêm", trang tự tìm và tô trong đề / đáp án. Bấm × để bỏ.
              }
            </p>

            @for (t of targets; track t.key) {
              <div>
                <div class="text-xs font-semibold mb-1" [class]="t.key === 'q' ? 'text-amber-700' : 'text-primary-700'">
                  {{ t.key === 'q' ? 'Từ khoá đề' : 'Từ khoá đáp án đúng (' + answerLetter(v.q) + ')' }}
                </div>
                @if (isDesktop()) {
                  <p
                    class="whitespace-pre-line text-sm leading-relaxed bg-white rounded-lg border border-gray-200 p-2 mb-1.5 cursor-text"
                    (mouseup)="onSelect($event, t.key)"
                  >
                    @for (s of t.key === 'q' ? d.pSegs : d.aSegs; track $index) {
                      @if (s.k) {
                        <mark
                          [attr.data-off]="s.o"
                          class="rounded px-0.5 font-semibold cursor-pointer"
                          [class]="t.key === 'q' ? 'bg-amber-100 text-amber-700' : 'bg-primary-50 text-primary-700'"
                          title="Bấm để bỏ từ khoá này"
                          (click)="onMarkClick(t.key, s.i)"
                        >{{ s.t }}</mark>
                      } @else {
                        <span [attr.data-off]="s.o">{{ s.t }}</span>
                      }
                    }
                  </p>
                }
                <div class="flex flex-wrap gap-1.5 items-center">
                  @for (c of t.key === 'q' ? d.qChips : d.aChips; track c.i) {
                    <span
                      class="inline-flex items-center gap-1 text-sm rounded-md pl-2 pr-1 py-0.5"
                      [class]="t.key === 'q' ? 'bg-amber-100 text-amber-700' : 'bg-primary-50 text-primary-700 font-semibold'"
                    >
                      {{ c.t }}
                      <button
                        type="button"
                        class="w-5 h-5 flex items-center justify-center rounded opacity-70 hover:opacity-100"
                        aria-label="Bỏ từ khoá"
                        (click)="removeRange(t.key, c.i)"
                      >
                        <span class="material-icons text-[14px]">close</span>
                      </button>
                    </span>
                  } @empty {
                    <span class="text-xs text-gray-400">Chưa có từ khoá.</span>
                  }
                </div>
                @if (!isDesktop()) {
                  <div class="flex gap-2 mt-1.5">
                    <input
                      #kwInput
                      type="text"
                      class="input-field !py-2 !text-sm flex-1"
                      [placeholder]="t.key === 'q' ? 'Gõ một cụm có trong đề…' : 'Gõ một cụm có trong đáp án…'"
                      autocapitalize="off"
                      (keydown.enter)="addTyped(t.key, kwInput)"
                    />
                    <button type="button" class="btn-secondary !py-2 !px-3 text-sm" (click)="addTyped(t.key, kwInput)">
                      Thêm
                    </button>
                  </div>
                }
              </div>
            }

            @if (editError()) {
              <p class="text-xs text-accent-red">{{ editError() }}</p>
            }

            <div class="flex flex-wrap gap-2 items-center">
              <button type="button" class="text-xs font-semibold text-gray-500 underline" (click)="resetDraft()">
                Khôi phục mặc định
              </button>
              <span class="flex-1"></span>
              <button type="button" class="btn-secondary !py-2 !px-3 text-sm" (click)="cancelEdit()">Huỷ</button>
              <button type="button" class="btn-primary !py-2 !px-4 text-sm" [disabled]="saving()" (click)="saveEdit()">
                {{ saving() ? 'Đang lưu…' : 'Lưu' }}
              </button>
            </div>
          </div>
        }
      </ng-template>

      <!-- A question's extra boxes (comparison, keyword editor). When the empty space right of the
           centred column is wide enough (sideW > 0) they sit there, next to the question, which
           itself stays put; otherwise they stack below it. The card must be position: relative. -->
      <ng-template #panels let-v>
        @let open = compareOpen().has(v.q.n) && !!counterpart(v.q.n);
        @if (open || editing() === v.q.n) {
          @if (sideW()) {
            <div class="absolute top-0 bottom-0 left-full ml-4" [style.width.px]="sideW()">
              <div class="sticky top-40 flex flex-col gap-3 max-h-[calc(100dvh-11rem)] overflow-y-auto">
                <ng-container [ngTemplateOutlet]="compare" [ngTemplateOutletContext]="{ $implicit: v, side: true }" />
                <ng-container [ngTemplateOutlet]="editor" [ngTemplateOutletContext]="{ $implicit: v, side: true }" />
              </div>
            </div>
          } @else {
            <ng-container [ngTemplateOutlet]="compare" [ngTemplateOutletContext]="{ $implicit: v, side: false }" />
            <ng-container [ngTemplateOutlet]="editor" [ngTemplateOutletContext]="{ $implicit: v, side: false }" />
          }
        }
      </ng-template>

      @if (mode() === 'cards') {
        <div class="flex flex-col gap-2 py-3">
          @for (v of rows(); track v.q.n) {
            <div class="card relative !p-3" [id]="'ccaf-q' + v.q.n">
              <ng-container [ngTemplateOutlet]="head" [ngTemplateOutletContext]="{ $implicit: v }" />
              <div class="flex flex-wrap gap-1.5 mt-1">
                @for (k of v.qKeywords; track $index) {
                  <span class="text-sm rounded-md px-2 py-0.5 bg-amber-100 text-amber-700">{{ k }}</span>
                }
              </div>
              <div class="flex flex-wrap gap-1.5 items-center mt-1.5">
                <span class="text-gray-400">→</span>
                <span class="font-bold text-primary-700">{{ answerLetter(v.q) }}</span>
                @for (k of v.aKeywords; track $index) {
                  <span class="text-sm rounded-md px-2 py-0.5 bg-primary-50 text-primary-700 font-semibold">{{ k }}</span>
                }
              </div>
              <ng-container [ngTemplateOutlet]="panels" [ngTemplateOutletContext]="{ $implicit: v }" />
            </div>
          }
        </div>
      } @else {
        <div class="flex flex-col gap-3 py-3">
          @for (v of rows(); track v.q.n) {
            @let picked = picks()[v.q.n];
            @let answerOnly = mode() === 'answer';
            @let revealed = !!picked || mode() === 'study' || answerOnly;
            <article class="card relative" [id]="'ccaf-q' + v.q.n">
              <div class="mb-2">
                <ng-container [ngTemplateOutlet]="head" [ngTemplateOutletContext]="{ $implicit: v }" />
              </div>
              <p class="whitespace-pre-line border-l-4 border-gray-200 pl-3 mb-3 text-sm leading-relaxed">
                @for (s of v.pSegs; track $index) {
                  @if (s.k && kwOn()) {
                    <mark class="bg-amber-100 text-amber-700 font-semibold rounded px-0.5">{{ s.t }}</mark>
                  } @else {
                    <span>{{ s.t }}</span>
                  }
                }
              </p>

              @if (!revealed && (mode() === 'hint' || hints().has(v.q.n))) {
                <div
                  class="mb-2 p-2 rounded-lg border border-dashed border-amber-200 bg-amber-50 flex flex-wrap gap-1.5 items-center"
                >
                  <span class="text-xs text-amber-700 mr-1">Gợi ý đáp án:</span>
                  @for (k of v.aKeywords; track $index) {
                    <span class="text-sm rounded-md px-2 py-0.5 bg-primary-50 text-primary-700 font-semibold">{{ k }}</span>
                  } @empty {
                    <span class="text-xs text-gray-500">Câu này chưa có từ khoá — bấm ✎ để tự đặt.</span>
                  }
                </div>
              }

              <div class="flex flex-col gap-1.5">
                @for (o of optionsOf(v.q); track o.l) {
                  @let isAnswer = o.l === v.q.a;
                  @if (!answerOnly || isAnswer) {
                    <button
                      type="button"
                      class="w-full flex gap-2.5 items-start text-left text-sm rounded-xl border px-3 py-2.5 transition-colors"
                      [class]="optionClass(revealed && isAnswer, picked === o.l && !isAnswer && !answerOnly)"
                      [disabled]="answerOnly"
                      (click)="pick(v.q.n, o.l)"
                    >
                      <span
                        class="shrink-0 w-6 h-6 rounded-md border flex items-center justify-center text-xs font-bold"
                        [class]="revealed && isAnswer ? 'border-primary-500 text-primary-700' : picked === o.l ? 'border-accent-red text-accent-red' : 'border-gray-300'"
                      >{{ o.dl }}</span>
                      <span class="leading-snug">
                        @if (isAnswer && (revealed || mode() === 'mark')) {
                          @for (s of v.aSegs; track $index) {
                            @if (s.k && (kwOn() || mode() === 'mark')) {
                              <mark class="bg-primary-50 text-primary-700 font-bold underline underline-offset-2 rounded px-0.5">{{ s.t }}</mark>
                            } @else {
                              <span>{{ s.t }}</span>
                            }
                          }
                        } @else {
                          {{ o.t }}
                        }
                      </span>
                    </button>
                  }
                }
              </div>

              <div class="flex flex-wrap gap-2 items-center mt-2.5">
                @if (!picked && mode() === 'quiz') {
                  <button
                    type="button"
                    class="text-xs font-semibold rounded-lg border border-amber-200 text-amber-700 px-3 py-1.5"
                    (click)="toggleHint(v.q.n)"
                  >
                    {{ hints().has(v.q.n) ? 'Ẩn gợi ý' : 'Gợi ý' }}
                  </button>
                }
                @if (picked && !answerOnly) {
                  <button
                    type="button"
                    class="text-xs font-semibold rounded-lg border border-gray-200 px-3 py-1.5"
                    (click)="clear(v.q.n)"
                  >
                    Bỏ chọn
                  </button>
                  @if (picked === v.q.a) {
                    <span class="text-sm font-semibold text-primary-700">✓ Chính xác</span>
                  } @else {
                    <span class="text-sm font-semibold text-accent-red">✗ Sai — đáp án đúng: {{ answerLetter(v.q) }}</span>
                  }
                }
              </div>

              <ng-container [ngTemplateOutlet]="panels" [ngTemplateOutletContext]="{ $implicit: v }" />
            </article>
          }
        </div>
      }
    </div>
  `,
})
export class CcafQuizComponent {
  private dialog = inject(MatDialog);
  private auth = inject(AuthService);
  private keywordService = inject(CcafKeywordService);
  private toast = inject(ToastService);

  /** Which bank this route shows (route data `bank: 2` → /ccaf/2). Fixed for the component's life:
   *  switching bank is a route change, which builds a fresh component. */
  readonly bank: CcafBank = inject(ActivatedRoute).snapshot.data['bank'] === 2 ? 2 : 1;
  readonly otherBank: CcafBank = this.bank === 1 ? 2 : 1;
  private readonly BASE = BANKS[this.bank];
  private readonly counterparts = COUNTERPARTS[this.bank];
  /** Bank 1 keeps the original key so existing progress survives. */
  private readonly lsPicks = this.bank === 1 ? LS_PICKS : `${LS_PICKS}.${this.bank}`;
  readonly banks: { id: CcafBank; link: string; count: number }[] = [
    { id: 1, link: '/ccaf', count: BANKS[1].length },
    { id: 2, link: '/ccaf/2', count: BANKS[2].length },
  ];
  readonly total = this.BASE.length;
  readonly targets: { key: Target }[] = [{ key: 'q' }, { key: 'a' }];

  /** Counts for the comparison filters, against the other bank. */
  readonly cmpCounts = (() => {
    let only = 0;
    let reworded = 0;
    const diffPairs: { n: number; other: number }[] = [];
    for (const b of this.BASE) {
      const c = this.counterparts.get(b.q.n);
      if (!c) only++;
      else {
        if (!c.exact) reworded++;
        if (c.diff) diffPairs.push({ n: b.q.n, other: c.q.n });
      }
    }
    return { only, reworded, diff: diffPairs.length, diffPairs, same: this.BASE.length - only };
  })();

  /** The comparison tiles under the header: count, label, a sample of the tag it explains. */
  readonly cmpTiles: { filter: Filter; count: number; label: string; tag: string; tagCls: string; hint: string }[] = [
    {
      filter: 'cmp_same',
      count: this.cmpCounts.same - this.cmpCounts.reworded,
      label: 'giống hệt',
      tag: '= Bộ ' + this.otherBank,
      tagCls: 'bg-gray-100 text-gray-600',
      hint: 'Nội dung giống câu bên Bộ ' + this.otherBank,
    },
    {
      filter: 'cmp_reworded',
      count: this.cmpCounts.reworded,
      label: 'diễn đạt lại',
      tag: '≈ Bộ ' + this.otherBank,
      tagCls: 'bg-primary-50 text-primary-700',
      hint: 'Cùng câu nhưng câu chữ khác Bộ ' + this.otherBank,
    },
    {
      filter: 'cmp_diff',
      count: this.cmpCounts.diff,
      label: 'đáp án khác',
      tag: 'đáp án khác',
      tagCls: 'bg-red-50 text-accent-red',
      hint: this.cmpCounts.diffPairs.length
        ? 'Hai bộ chọn đáp án đúng khác nhau: ' +
          this.cmpCounts.diffPairs.map((d) => `Bộ ${this.bank} câu ${d.n} ↔ Bộ ${this.otherBank} câu ${d.other}`).join(', ')
        : 'Không có câu nào lệch đáp án',
    },
    {
      filter: 'cmp_only',
      count: this.cmpCounts.only,
      label: this.bank === 2 ? 'câu mới' : 'không có ở Bộ ' + this.otherBank,
      tag: 'chỉ có ở Bộ ' + this.bank,
      tagCls: 'border border-primary-500 text-primary-700',
      hint: 'Không có câu tương ứng ở Bộ ' + this.otherBank,
    },
  ];

  /** Classes of a toolbar chip; `on` = toggled/active. */
  tool(on: boolean): string {
    return (
      '!min-h-0 h-9 px-3 rounded-lg border text-sm font-medium inline-flex items-center gap-1.5 transition-colors ' +
      (on ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50')
    );
  }

  counterpart(n: number): Counterpart | undefined {
    return this.counterparts.get(n);
  }

  /** Questions whose other-bank version is unfolded underneath. */
  compareOpen = signal<Set<number>>(new Set());

  toggleCompare(n: number): void {
    this.compareOpen.update((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }

  picks = signal<Record<number, string>>(readJson(this.lsPicks, {}));

  /** Questions cleared by "Làm lại câu sai" — the round being redone, shown by the `retry` filter.
   *  Kept (per bank) until the next full reset or the next "Làm lại câu sai". */
  private readonly lsRetry = this.bank === 1 ? LS_RETRY : `${LS_RETRY}.${this.bank}`;
  retry = signal<number[]>(readJson<number[]>(this.lsRetry, []));

  /** Answered, and not the correct option. */
  wrongCount = computed(() => this.wrongNs().length);

  private wrongNs = computed(() => {
    const p = this.picks();
    return this.active()
      .map((i) => this.BASE[i].q)
      .filter((q) => p[q.n] && p[q.n] !== q.a)
      .map((q) => q.n);
  });

  /** Progress inside the current redo round. */
  retryScore = computed(() => {
    const p = this.picks();
    const byN = new Map(this.BASE.map((b) => [b.q.n, b.q.a]));
    const ex = this.excluded();
    let done = 0;
    let ok = 0;
    for (const n of this.retry()) {
      if (!p[n] || ex.has(n)) continue;
      done++;
      if (p[n] === byN.get(n)) ok++;
    }
    return { done, ok };
  });

  /** Clear only the wrongly answered questions and list just those to redo. */
  resetWrong(): void {
    const wrong = this.wrongNs();
    if (!wrong.length) {
      this.toast.show('Không có câu nào làm sai.');
      return;
    }
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: 'Làm lại các câu sai?',
          message: `Xoá kết quả của ${wrong.length} câu làm sai để làm lại. Câu đã làm đúng giữ nguyên.`,
          confirmLabel: 'Làm lại câu sai',
          cancelLabel: 'Huỷ',
        },
        width: '90vw',
        maxWidth: '400px',
      })
      .afterClosed()
      .subscribe((ok) => {
        if (!ok) return;
        this.picks.update((cur) => {
          const next = { ...cur };
          for (const n of wrong) delete next[n];
          return next;
        });
        this.hints.update((h) => new Set([...h].filter((n) => !wrong.includes(n))));
        this.retry.set(wrong);
        this.search.set('');
        this.filter.set('retry');
        this.toTop();
      });
  }
  kwOn = signal<boolean>(readJson(LS_KW, false));
  mode = signal<Mode>(readJson<Mode>(LS_MODE, 'quiz'));
  filter = signal<Filter>('all');
  search = signal('');
  hints = signal<Set<number>>(new Set());

  /** Desktop = a fine pointer on a wide screen → select-to-add; otherwise type-to-add. */
  isDesktop = signal(false);

  /** Width (px) for the side boxes in the empty space right of the centred column, or 0 when
   *  that space is too narrow and they go below the question instead. Measured, not a
   *  breakpoint, because the sidebar and scrollbar eat into the viewport. */
  sideW = signal(0);
  private col = viewChild<ElementRef<HTMLElement>>('col');

  private measureSide(): void {
    const el = this.col()?.nativeElement;
    if (!el) return;
    const cardRight = el.getBoundingClientRect().right - 16; // the column's px-4
    const free = document.documentElement.clientWidth - cardRight - 16 /* ml-4 */ - 16; /* right margin */
    this.sideW.set(free >= 280 ? Math.min(560, Math.floor(free)) : 0);
  }

  private uid = computed(() => this.auth.firebaseUser()?.uid ?? null);
  private userState = toSignal(
    toObservable(this.uid).pipe(switchMap((uid) => this.keywordService.stream(uid, this.bank))),
    { initialValue: { overrides: {}, favorites: [], excluded: [] } as CcafUserState }
  );
  overrides = computed(() => this.userState().overrides);
  favorites = computed(() => new Set(this.userState().favorites));
  favCount = computed(() => this.favorites().size);

  /** Questions removed from the list: hidden everywhere except the `excluded` filter, left out of
   *  the score, and the rest renumbered 1..N. Only a full "Làm lại" brings them back. */
  excluded = computed(() => new Set(this.userState().excluded));
  exclCount = computed(() => this.excluded().size);
  /** Indices into this.BASE still in the list, in source order. */
  private active = computed(() => {
    const ex = this.excluded();
    return this.BASE.flatMap((b, i) => (ex.has(b.q.n) ? [] : [i]));
  });
  activeTotal = computed(() => this.active().length);

  /** The other bank's removed questions (same Firestore doc, its own field). */
  private otherExcluded = toSignal(
    toObservable(this.uid).pipe(
      switchMap((uid) => this.keywordService.stream(uid, this.otherBank)),
      map((s) => new Set(s.excluded))
    ),
    { initialValue: new Set<number>() }
  );

  /** Questions here, not yet removed, whose counterpart was removed in the other bank — split by
   *  how close the pair is (`exact` = near-identical text, `reworded` = same question reworded). */
  syncCandidates = computed(() => {
    const ex = this.excluded();
    const other = this.otherExcluded();
    const exact: number[] = [];
    const reworded: number[] = [];
    for (const b of this.BASE) {
      const c = this.counterparts.get(b.q.n);
      if (!c || ex.has(b.q.n) || !other.has(c.q.n)) continue;
      (c.exact ? exact : reworded).push(b.q.n);
    }
    return { exact, reworded };
  });

  /** Remove here what was removed in the other bank: the identical ones, optionally the reworded. */
  syncExcluded(): void {
    const { exact, reworded } = this.syncCandidates();
    const checkbox = reworded.length
      ? { label: `Loại luôn ${reworded.length} câu "diễn đạt lại" (cùng câu hỏi, câu chữ khác)`, checked: false }
      : undefined;
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: `Loại theo Bộ ${this.otherBank}?`,
          message: exact.length
            ? `Có ${exact.length} câu giống hệt những câu bạn đã loại ở Bộ ${this.otherBank}. Loại bỏ chúng ở Bộ ${this.bank}?`
            : `Không có câu giống hệt nào cần loại thêm ở Bộ ${this.bank}.`,
          confirmLabel: 'Loại bỏ',
          cancelLabel: 'Huỷ',
          checkbox,
        },
        width: '90vw',
        maxWidth: '420px',
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        const add = checkbox?.checked ? [...exact, ...reworded] : exact;
        if (!add.length) return;
        if (add.includes(this.editing() ?? -1)) this.cancelEdit();
        if (await this.saveExcluded([...this.excluded(), ...add])) {
          this.toast.show(`Đã loại bỏ ${add.length} câu.`);
        }
      });
  }

  // Keyword editing: one question at a time; `draft` holds unsaved ranges.
  editing = signal<number | null>(null);
  draft = signal<KeywordOverride | null>(null);
  editError = signal('');
  saving = signal(false);
  private justSelected = false;

  view = computed<ViewQ[]>(() => {
    const ov = this.overrides();
    return this.BASE.map((b) => {
      const custom = ov[b.q.n];
      const qk = custom?.qk ?? b.q.qk;
      const ak = custom?.ak ?? b.q.ak;
      return {
        q: b.q,
        pSegs: segments(b.q.p, qk),
        aSegs: segments(b.answerText, ak),
        qKeywords: qk.map(([a, c]) => b.q.p.slice(a, c)),
        aKeywords: ak.map(([a, c]) => b.answerText.slice(a, c)),
      };
    });
  });

  draftView = computed(() => {
    const n = this.editing();
    const d = this.draft();
    const b = n == null ? undefined : this.BASE.find((x) => x.q.n === n);
    if (!b || !d) return null;
    const chips = (text: string, r: Range[]): Chip[] => r.map(([a, c], i) => ({ t: text.slice(a, c), i }));
    return {
      pSegs: segments(b.q.p, d.qk),
      aSegs: segments(b.answerText, d.ak),
      qChips: chips(b.q.p, d.qk),
      aChips: chips(b.answerText, d.ak),
    };
  });

  /** Sticky toolbar folded to one line. Remembered; first visit: folded on phones, open on desktop. */
  barCollapsed = signal<boolean>(
    readJson<boolean | null>(LS_BAR, null) ?? !(typeof matchMedia === 'function' && matchMedia('(min-width: 768px)').matches)
  );

  /** Short name of the active filter for the folded toolbar; empty for "Tất cả". */
  filterLabel = computed(() => {
    switch (this.filter()) {
      case 'todo':
        return 'chưa làm';
      case 'wrong':
        return 'câu sai';
      case 'fav':
        return '★ đã đánh dấu';
      case 'fav_todo':
        return '★ chưa làm';
      case 'cmp_same':
        return 'giống hệt Bộ ' + this.otherBank;
      case 'cmp_only':
        return 'không có ở Bộ ' + this.otherBank;
      case 'cmp_reworded':
        return 'diễn đạt lại so với Bộ ' + this.otherBank;
      case 'cmp_diff':
        return 'đáp án khác Bộ ' + this.otherBank;
      case 'retry':
        return 'làm lại câu sai';
      case 'excluded':
        return 'câu đã loại bỏ';
      default:
        return '';
    }
  });

  /** Indices into this.BASE after order + filter (search not applied): the list that gets numbered. */
  listed = computed(() => {
    const f = this.filter();
    const p = this.picks();
    const fav = this.favorites();
    const retry = new Set(this.retry());
    const ex = this.excluded();
    const order = this.order() ?? this.BASE.map((_, i) => i);
    return order.filter((idx) => {
      const b = this.BASE[idx];
      if (ex.has(b.q.n) !== (f === 'excluded')) return false;
      const picked = p[b.q.n];
      if (f === 'todo' && picked) return false;
      if (f === 'wrong' && !(picked && picked !== b.q.a)) return false;
      if (f === 'fav' && !fav.has(b.q.n)) return false;
      if (f === 'fav_todo' && (!fav.has(b.q.n) || picked)) return false;
      if (f === 'retry' && !retry.has(b.q.n)) return false;
      const cp = this.counterparts.get(b.q.n);
      if (f === 'cmp_same' && !cp?.exact) return false;
      if (f === 'cmp_only' && cp) return false;
      if (f === 'cmp_reworded' && (!cp || cp.exact)) return false;
      if (f === 'cmp_diff' && !cp?.diff) return false;
      return true;
    });
  });

  rows = computed(() => {
    const k = this.search().trim().toLowerCase();
    const view = this.view();
    const numbers = this.displayNo();
    return this.listed().flatMap((idx) => {
      const b = this.BASE[idx];
      const no = numbers.get(b.q.n) ?? b.q.n;
      if (k && String(no) !== k && !b.haystack.includes(k)) return [];
      return [view[idx]];
    });
  });

  score = computed(() => {
    const p = this.picks();
    let done = 0;
    let ok = 0;
    for (const i of this.active()) {
      const b = this.BASE[i];
      const picked = p[b.q.n];
      if (!picked) continue;
      done++;
      if (picked === b.q.a) ok++;
    }
    return { done, ok, pct: done ? Math.round((ok / done) * 100) : 0 };
  });

  constructor() {
    effect(() => writeJson(this.lsPicks, this.picks()));
    effect(() => writeJson(this.lsRetry, this.retry()));
    effect(() => writeJson(LS_KW, this.kwOn()));
    effect(() => writeJson(LS_MODE, this.mode()));
    effect(() => writeJson(LS_BAR, this.barCollapsed()));

    // Capture phase catches scrolling of whatever element is the scroller, window included.
    const onScroll = (e: Event) => {
      const t = e.target;
      const y = t instanceof Element ? t.scrollTop : window.scrollY;
      const show = y > 600;
      if (show !== this.showTop()) this.showTop.set(show);
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    inject(DestroyRef).onDestroy(() => window.removeEventListener('scroll', onScroll, { capture: true }));

    if (typeof matchMedia === 'function') {
      const mq = matchMedia('(min-width: 768px) and (pointer: fine)');
      this.isDesktop.set(mq.matches);
      const onChange = (e: MediaQueryListEvent) => this.isDesktop.set(e.matches);
      mq.addEventListener('change', onChange);
      inject(DestroyRef).onDestroy(() => mq.removeEventListener('change', onChange));

    }

    const onResize = () => this.measureSide();
    afterNextRender(onResize);
    window.addEventListener('resize', onResize, { passive: true });
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', onResize));
  }

  optionClass(correct: boolean, wrong: boolean): string {
    if (correct) return 'border-primary-500 bg-primary-50';
    if (wrong) return 'border-accent-red bg-red-50';
    return 'border-gray-200 bg-white hover:bg-gray-50';
  }

  pick(n: number, letter: string): void {
    this.picks.update((p) => ({ ...p, [n]: letter }));
  }

  clear(n: number): void {
    this.picks.update((p) => {
      const next = { ...p };
      delete next[n];
      return next;
    });
  }

  toggleHint(n: number): void {
    this.hints.update((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }

  /** While a "starred" filter is on, "Làm lại" only clears the starred questions. */
  favScope = computed(() => this.filter() === 'fav' || this.filter() === 'fav_todo');

  reset(): void {
    const fav = this.favorites();
    const scoped = this.favScope();
    const targets = Object.keys(this.picks())
      .map(Number)
      .filter((n) => !scoped || fav.has(n));
    const removed = scoped ? 0 : this.exclCount();
    if (!targets.length && !removed) {
      this.toast.show(scoped ? 'Chưa làm câu đánh dấu nào.' : 'Chưa làm câu nào.');
      return;
    }
    const done = targets.length;
    // Whether the removed questions come back is the user's call each time (last choice remembered).
    const checkbox = removed
      ? { label: `Đưa ${removed} câu đã loại bỏ trở lại danh sách`, checked: readJson(LS_RESTORE_EXCL, false) }
      : undefined;
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: scoped ? 'Làm lại các câu đã đánh dấu?' : 'Làm lại từ đầu?',
          message: scoped
            ? `Xoá kết quả của ${done} câu đã đánh dấu để làm lại. Các câu khác giữ nguyên.`
            : done
              ? `Xoá ${done} câu đã làm và kết quả đúng/sai. Không hoàn tác được.`
              : 'Chưa có kết quả nào để xoá.',
          confirmLabel: 'Làm lại',
          cancelLabel: 'Huỷ',
          destructive: true,
          checkbox,
        },
        width: '90vw',
        maxWidth: '400px',
      })
      .afterClosed()
      .subscribe((ok) => {
        if (!ok) return;
        if (!scoped) {
          const restore = !!checkbox?.checked;
          if (checkbox) writeJson(LS_RESTORE_EXCL, restore);
          this.picks.set({});
          this.hints.set(new Set());
          this.retry.set([]);
          if (this.filter() === 'retry' || (restore && this.filter() === 'excluded')) this.filter.set('all');
          if (restore) void this.saveExcluded([]);
          return;
        }
        this.picks.update((p) => {
          const next = { ...p };
          for (const n of targets) delete next[n];
          return next;
        });
      });
  }

  // ---------------------------------------------------------------- shuffle

  /** Shuffled indices into this.BASE, or null for the original 1 → 175 order. Memory only on purpose:
   *  a page refresh brings back the original order. */
  order = signal<number[] | null>(null);

  /** Original question number → the number shown. Shuffled: 1..N position in the filtered list on
   *  screen. Not shuffled but some questions removed: 1..N among the remaining ones in source order
   *  (stable across filters). Otherwise empty — questions keep their own numbers. */
  displayNo = computed(() => {
    const m = new Map<number, number>();
    if (this.order()) this.listed().forEach((idx, pos) => m.set(this.BASE[idx].q.n, pos + 1));
    else if (this.exclCount()) this.active().forEach((idx, pos) => m.set(this.BASE[idx].q.n, pos + 1));
    return m;
  });

  shuffle(): void {
    const idx = this.BASE.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    this.order.set(idx);
    this.origShown.set(new Set());
    this.toTop();
  }

  // ---------------------------------------------------------------- option shuffle

  /** Question number → shuffled option indices, or null for A–D as in the source. Memory only:
   *  a refresh restores the original order. Picks stay keyed by the ORIGINAL letter, so grading,
   *  saved progress and keyword ranges are unaffected; only the shown letter (`dl`) changes. */
  optOrder = signal<Record<number, number[]> | null>(null);

  private optMap = computed(() => {
    const order = this.optOrder();
    const m = new Map<number, { opts: { l: string; t: string; dl: string }[]; answer: string }>();
    for (const b of this.BASE) {
      const idx = order?.[b.q.n] ?? b.q.o.map((_, i) => i);
      const opts = idx.map((i, pos) => ({ ...b.q.o[i], dl: LETTERS[pos] }));
      m.set(b.q.n, { opts, answer: opts.find((o) => o.l === b.q.a)?.dl ?? b.q.a });
    }
    return m;
  });

  optionsOf(q: CcafQuestion) {
    return this.optMap().get(q.n)!.opts;
  }

  /** The correct answer's letter as currently shown. */
  answerLetter(q: CcafQuestion): string {
    return this.optMap().get(q.n)!.answer;
  }

  shuffleOptions(): void {
    const next: Record<number, number[]> = {};
    for (const b of this.BASE) {
      const idx = b.q.o.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [idx[i], idx[j]] = [idx[j], idx[i]];
      }
      next[b.q.n] = idx;
    }
    this.optOrder.set(next);
  }

  /** Questions whose original number is shown while shuffled — hidden by default. */
  origShown = signal<Set<number>>(new Set());

  toggleReveal(n: number): void {
    this.origShown.update((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }

  // ---------------------------------------------------------------- quick navigation

  navOpen = signal(false);
  showTop = signal(false);
  private toolbar = viewChild<ElementRef<HTMLElement>>('toolbar');
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  /**
   * One cell per question for the jump grid, coloured by answer state. Not shuffled: all 175 by
   * their own number (a hidden one clears the filter on jump). Shuffled: only the listed
   * questions, numbered 1..N to match the cards.
   */
  navCells = computed(() => {
    const p = this.picks();
    const fav = this.favorites();
    const shuffled = !!this.order();
    const indices = shuffled ? this.listed() : this.active();
    return indices.map((idx, pos) => {
      const b = this.BASE[idx];
      const picked = p[b.q.n];
      const cls = !picked
        ? 'bg-gray-100 border-gray-200 text-gray-600'
        : picked === b.q.a
          ? 'bg-primary-50 border-primary-500 text-primary-700'
          : 'bg-red-50 border-accent-red text-accent-red';
      const no = shuffled || this.exclCount() ? pos + 1 : b.q.n;
      return { n: b.q.n, no, cls, fav: fav.has(b.q.n) };
    });
  });

  /** Typed numbers are display numbers: the 1..N position in the listed questions while shuffled,
   *  else the position among the questions not removed. */
  jumpTyped(input: HTMLInputElement): void {
    const no = Math.trunc(Number(input.value));
    const list = this.order() ? this.listed() : this.active();
    const max = list.length;
    if (!no || no < 1 || no > max) {
      this.toast.show(max ? `Nhập số câu từ 1 đến ${max}.` : 'Không có câu nào trong danh sách.');
      return;
    }
    input.value = '';
    this.jumpTo(this.BASE[list[no - 1]].q.n);
  }

  /** Scroll to question `n`, clearing search/filter first if they hide it. */
  jumpTo(n: number): void {
    if (!this.rows().some((v) => v.q.n === n)) {
      this.search.set('');
      this.filter.set('all');
    }
    this.navOpen.set(false);
    afterNextRender(
      () => {
        const el = document.getElementById('ccaf-q' + n);
        if (!el) return;
        // Clear the app header (3.5rem) plus the sticky toolbar, which can wrap to several rows.
        const bar = this.toolbar()?.nativeElement.getBoundingClientRect().height ?? 0;
        el.style.scrollMarginTop = `${56 + bar + 8}px`;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.add('ring-2', 'ring-primary-500');
        setTimeout(() => el.classList.remove('ring-2', 'ring-primary-500'), 1600);
      },
      { injector: this.injector }
    );
  }

  toTop(): void {
    this.host.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Firestore's local cache emits the write immediately, so the star flips without waiting. */
  async toggleFav(n: number): Promise<void> {
    const uid = this.uid();
    if (!uid) return;
    const next = new Set(this.favorites());
    if (next.has(n)) next.delete(n);
    else next.add(n);
    try {
      await this.keywordService.saveFavorites(uid, [...next], this.bank);
    } catch (e) {
      this.toast.error('Không lưu được đánh dấu: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  /** Remove a question from the list, or put a removed one back. */
  async toggleExclude(n: number): Promise<void> {
    const next = new Set(this.excluded());
    const removing = !next.has(n);
    if (removing) next.add(n);
    else next.delete(n);
    if (removing && this.editing() === n) this.cancelEdit();
    if (await this.saveExcluded([...next])) {
      this.toast.show(removing ? 'Đã loại bỏ câu khỏi danh sách.' : 'Đã đưa câu trở lại danh sách.');
    }
  }

  private async saveExcluded(list: number[]): Promise<boolean> {
    const uid = this.uid();
    if (!uid) return false;
    try {
      await this.keywordService.saveExcluded(uid, list, this.bank);
      return true;
    } catch (e) {
      this.toast.error('Không lưu được danh sách loại bỏ: ' + (e instanceof Error ? e.message : String(e)));
      return false;
    }
  }

  // ---------------------------------------------------------------- keyword editing

  private base(n: number): Base | undefined {
    return this.BASE.find((b) => b.q.n === n);
  }

  private textOf(target: Target): string {
    const b = this.base(this.editing() ?? -1);
    return !b ? '' : target === 'q' ? b.q.p : b.answerText;
  }

  startEdit(n: number): void {
    const b = this.base(n);
    if (!b) return;
    const current = this.overrides()[n] ?? { qk: b.q.qk, ak: b.q.ak };
    this.draft.set({ qk: current.qk.map((r) => [...r] as Range), ak: current.ak.map((r) => [...r] as Range) });
    this.editError.set('');
    this.editing.set(n);
  }

  cancelEdit(): void {
    this.editing.set(null);
    this.draft.set(null);
    this.editError.set('');
  }

  resetDraft(): void {
    const b = this.base(this.editing() ?? -1);
    if (!b) return;
    this.draft.set({ qk: b.q.qk.map((r) => [...r] as Range), ak: b.q.ak.map((r) => [...r] as Range) });
    this.editError.set('');
  }

  private addRange(target: Target, a: number, b: number): void {
    const key = target === 'q' ? 'qk' : 'ak';
    this.draft.update((d) => (d ? { ...d, [key]: normalize([...d[key], [a, b]]) } : d));
    this.editError.set('');
  }

  removeRange(target: Target, index: number): void {
    const key = target === 'q' ? 'qk' : 'ak';
    this.draft.update((d) => (d ? { ...d, [key]: d[key].filter((_, i) => i !== index) } : d));
  }

  /** A click on a highlighted keyword removes it — unless that click ended a text selection. */
  onMarkClick(target: Target, index: number): void {
    if (this.justSelected) return;
    this.removeRange(target, index);
  }

  /** Mobile: find the typed phrase (case-insensitive) in the text, first occurrence not yet tagged. */
  addTyped(target: Target, input: HTMLInputElement): void {
    const phrase = input.value.trim();
    if (!phrase) return;
    const text = this.textOf(target);
    const hay = text.toLowerCase();
    const needle = phrase.toLowerCase();
    const existing = this.draft()?.[target === 'q' ? 'qk' : 'ak'] ?? [];
    let from = 0;
    let found = -1;
    for (;;) {
      const i = hay.indexOf(needle, from);
      if (i < 0) break;
      const covered = existing.some(([a, b]) => a <= i && i + needle.length <= b);
      if (!covered) {
        found = i;
        break;
      }
      if (found < 0) found = -2; // exists but already tagged everywhere
      from = i + 1;
    }
    if (found === -1) {
      this.editError.set(`Không tìm thấy "${phrase}" trong ${target === 'q' ? 'đề' : 'đáp án đúng'}.`);
      return;
    }
    if (found === -2) {
      this.editError.set(`"${phrase}" đã là từ khoá rồi.`);
      return;
    }
    this.addRange(target, found, found + needle.length);
    input.value = '';
  }

  /** Desktop: turn the current text selection inside the editor block into a keyword range. */
  onSelect(event: MouseEvent, target: Target): void {
    const container = event.currentTarget as HTMLElement;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return;

    const text = this.textOf(target);
    let a = this.posOf(container, range.startContainer, range.startOffset, text.length);
    let b = this.posOf(container, range.endContainer, range.endOffset, text.length);
    if (a == null || b == null) return;
    if (a > b) [a, b] = [b, a];
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (b <= a) return;

    this.addRange(target, a, b);
    sel.removeAllRanges();
    // The click that follows this mouseup must not count as "remove the keyword I clicked".
    this.justSelected = true;
    setTimeout(() => (this.justSelected = false));
  }

  /** Map a DOM (node, offset) inside the editor block to an offset in the source text. */
  private posOf(container: HTMLElement, node: Node, offset: number, textLen: number): number | null {
    if (node.nodeType === Node.TEXT_NODE) {
      const seg = node.parentElement?.closest<HTMLElement>('[data-off]');
      if (!seg || !container.contains(seg)) return null;
      return Number(seg.dataset['off']) + offset;
    }
    const el = node as HTMLElement;
    if (el !== container && el.dataset?.['off'] !== undefined) {
      return Number(el.dataset['off']) + (offset > 0 ? (el.textContent?.length ?? 0) : 0);
    }
    if (el === container) {
      // Offset counts child nodes (Angular leaves comment anchors in there too): use the next
      // segment's start, or the end of the text when the selection runs to the end.
      for (let i = offset; i < container.childNodes.length; i++) {
        const off = (container.childNodes[i] as HTMLElement).dataset?.['off'];
        if (off !== undefined) return Number(off);
      }
      return textLen;
    }
    return null;
  }

  async saveEdit(): Promise<void> {
    const n = this.editing();
    const d = this.draft();
    const uid = this.uid();
    const b = n == null ? undefined : this.base(n);
    if (!b || !d || !uid) return;

    const next: KeywordOverrides = { ...this.overrides() };
    if (sameRanges(d.qk, b.q.qk) && sameRanges(d.ak, b.q.ak)) delete next[b.q.n];
    else next[b.q.n] = d;

    this.saving.set(true);
    try {
      await this.keywordService.saveOverrides(uid, next, this.bank);
      this.cancelEdit();
    } catch (e) {
      this.editError.set('Lưu thất bại: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      this.saving.set(false);
    }
  }
}
