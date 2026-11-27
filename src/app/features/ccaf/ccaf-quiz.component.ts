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
import { switchMap } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/services/auth.service';
import { CCAF_QUESTIONS, CcafQuestion } from './ccaf-questions.data';
import { ToastService } from '../../core/services/toast.service';
import {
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
 * UI copy is hard-coded Vietnamese on purpose — the owner asked for no i18n here.
 */

/**
 * mark = quiz, with the answer keywords highlighted directly on the correct option.
 * answer = read-only, only the correct option is shown.
 */
type Mode = 'quiz' | 'study' | 'answer' | 'hint' | 'mark' | 'cards';
type Filter = 'all' | 'todo' | 'wrong' | 'fav' | 'fav_todo' | 'custom';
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
  custom: boolean;
}

const LS_PICKS = 'ccaf.picks';
const LS_KW = 'ccaf.kw';
const LS_MODE = 'ccaf.mode';
const LS_BAR = 'ccaf.barCollapsed';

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

const BASE: Base[] = CCAF_QUESTIONS.map((q) => ({
  q,
  answerText: q.o.find((o) => o.l === q.a)?.t ?? '',
  haystack: (q.p + ' ' + q.o.map((o) => o.t).join(' ')).toLowerCase(),
}));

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
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-content-area px-4 pt-6 max-w-3xl mx-auto">
      <h1 class="text-2xl font-bold">Ôn thi CCAF</h1>
      <p class="text-sm text-gray-500 mb-1">Claude Certified Architect – Foundations · {{ total }} câu</p>
      <p class="text-xs text-gray-400 mb-3">
        Bấm một lựa chọn để trả lời, trang chấm ngay. "Bật từ khoá" tô
        <span class="bg-amber-100 text-amber-700 font-semibold rounded px-1">vàng</span> từ khoá đề và
        <span class="bg-primary-50 text-primary-700 font-semibold rounded px-1">xanh</span> từ khoá đáp án đúng
        (chỉ hiện khi đáp án đã mở). Bí thì bấm "Gợi ý". Bấm
        <span class="material-icons text-[14px] align-[-2px]">edit</span> ở mỗi câu để tự đặt từ khoá.
      </p>

      <div
        #toolbar
        class="sticky-tabs bg-white border-b border-gray-200 -mx-4 px-4 py-2 flex flex-wrap gap-2 items-center"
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
            <option value="wrong">Câu làm sai</option>
            <option value="fav">★ Câu đã đánh dấu ({{ favCount() }})</option>
            <option value="fav_todo">★ Đã đánh dấu, chưa làm</option>
            <option value="custom">Câu đã sửa từ khoá ({{ customCount() }})</option>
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
          <button
            type="button"
            class="btn-secondary !py-2 !px-3 text-sm"
            [class]="kwOn() ? '!bg-amber-100 !text-amber-700' : ''"
            [attr.aria-pressed]="kwOn()"
            (click)="kwOn.set(!kwOn())"
          >
            {{ kwOn() ? 'Tắt từ khoá' : 'Bật từ khoá' }}
          </button>
          <button type="button" class="btn-secondary !py-2 !px-3 text-sm" (click)="reset()">
            {{ favScope() ? 'Làm lại câu ★' : 'Làm lại' }}
          </button>
          <button
            type="button"
            class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1"
            [class]="order() ? '!bg-primary-50 !text-primary-700' : ''"
            [attr.aria-pressed]="!!order()"
            [title]="order() ? 'Về thứ tự gốc 1 → ' + total : 'Xáo trộn thứ tự câu (refresh trang sẽ về thứ tự gốc)'"
            (click)="order() ? order.set(null) : shuffle()"
          >
            <span class="material-icons text-[18px]">shuffle</span> {{ order() ? 'Bỏ xáo trộn' : 'Xáo trộn' }}
          </button>
          @if (order()) {
            <button
              type="button"
              class="btn-secondary !py-2 !px-2 text-sm flex items-center"
              aria-label="Xáo trộn lại"
              title="Xáo trộn lại"
              (click)="shuffle()"
            >
              <span class="material-icons text-[18px]">refresh</span>
            </button>
          }
          <button
            type="button"
            class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1"
            [class]="navOpen() ? '!bg-primary-50 !text-primary-700' : ''"
            [attr.aria-expanded]="navOpen()"
            (click)="navOpen.set(!navOpen())"
          >
            <span class="material-icons text-[18px]">grid_view</span> Đi tới câu
          </button>
        }
        <div class="w-full flex items-center gap-2 min-w-0">
          <span class="text-xs text-gray-500 flex-1 min-w-0 truncate">
            Đã làm {{ score().done }}/{{ total }} · Đúng {{ score().ok }}
            @if (score().done) { ({{ score().pct }}%) }
            @if (barCollapsed()) {
              @if (filterLabel()) { · <span class="text-primary-700">{{ filterLabel() }}</span> }
              @if (order()) { · <span class="text-primary-700">xáo trộn</span> }
            }
          </span>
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
        <p class="text-center text-gray-400 py-10">Không có câu nào khớp.</p>
      }

      <!-- Header row of a question: number, "đã sửa" badge, edit toggle. -->
      <ng-template #head let-v>
        <div class="flex items-center gap-2">
          <b class="text-sm sm:text-base">Câu {{ displayNo().get(v.q.n) ?? v.q.n }}</b>
          @if (order()) {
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
          @if (v.custom) {
            <span class="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-amber-100 text-amber-700">đã sửa từ khoá</span>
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
            [class]="editing() === v.q.n ? 'text-amber-700' : 'text-gray-400'"
            [attr.aria-label]="editing() === v.q.n ? 'Đóng sửa từ khoá' : 'Sửa từ khoá'"
            [title]="editing() === v.q.n ? 'Đóng sửa từ khoá' : 'Sửa từ khoá'"
            (click)="editing() === v.q.n ? cancelEdit() : startEdit(v.q.n)"
          >
            <span class="material-icons text-[18px]">{{ editing() === v.q.n ? 'close' : 'edit' }}</span>
          </button>
        </div>
      </ng-template>

      <!-- Keyword editor for the question being edited (desktop: select text; mobile: type). -->
      <ng-template #editor let-v>
        @if (editing() === v.q.n && draftView(); as d) {
          <div class="mt-3 rounded-xl border border-dashed border-amber-200 bg-amber-50 p-3 flex flex-col gap-3">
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
                  {{ t.key === 'q' ? 'Từ khoá đề' : 'Từ khoá đáp án đúng (' + v.q.a + ')' }}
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

      @if (mode() === 'cards') {
        <div class="flex flex-col gap-2 py-3">
          @for (v of rows(); track v.q.n) {
            <div class="card !p-3" [id]="'ccaf-q' + v.q.n">
              <ng-container [ngTemplateOutlet]="head" [ngTemplateOutletContext]="{ $implicit: v }" />
              <div class="flex flex-wrap gap-1.5 mt-1">
                @for (k of v.qKeywords; track $index) {
                  <span class="text-sm rounded-md px-2 py-0.5 bg-amber-100 text-amber-700">{{ k }}</span>
                }
              </div>
              <div class="flex flex-wrap gap-1.5 items-center mt-1.5">
                <span class="text-gray-400">→</span>
                <span class="font-bold text-primary-700">{{ v.q.a }}</span>
                @for (k of v.aKeywords; track $index) {
                  <span class="text-sm rounded-md px-2 py-0.5 bg-primary-50 text-primary-700 font-semibold">{{ k }}</span>
                }
              </div>
              <ng-container [ngTemplateOutlet]="editor" [ngTemplateOutletContext]="{ $implicit: v }" />
            </div>
          }
        </div>
      } @else {
        <div class="flex flex-col gap-3 py-3">
          @for (v of rows(); track v.q.n) {
            @let picked = picks()[v.q.n];
            @let answerOnly = mode() === 'answer';
            @let revealed = !!picked || mode() === 'study' || answerOnly;
            <article class="card" [id]="'ccaf-q' + v.q.n">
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
                  }
                </div>
              }

              <div class="flex flex-col gap-1.5">
                @for (o of v.q.o; track o.l) {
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
                      >{{ o.l }}</span>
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
                    <span class="text-sm font-semibold text-accent-red">✗ Sai — đáp án đúng: {{ v.q.a }}</span>
                  }
                }
              </div>

              <ng-container [ngTemplateOutlet]="editor" [ngTemplateOutletContext]="{ $implicit: v }" />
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
  readonly total = BASE.length;
  readonly targets: { key: Target }[] = [{ key: 'q' }, { key: 'a' }];

  picks = signal<Record<number, string>>(readJson(LS_PICKS, {}));
  kwOn = signal<boolean>(readJson(LS_KW, false));
  mode = signal<Mode>(readJson<Mode>(LS_MODE, 'quiz'));
  filter = signal<Filter>('all');
  search = signal('');
  hints = signal<Set<number>>(new Set());

  /** Desktop = a fine pointer on a wide screen → select-to-add; otherwise type-to-add. */
  isDesktop = signal(false);

  private uid = computed(() => this.auth.firebaseUser()?.uid ?? null);
  private userState = toSignal(
    toObservable(this.uid).pipe(switchMap((uid) => this.keywordService.stream(uid))),
    { initialValue: { overrides: {}, favorites: [] } as CcafUserState }
  );
  overrides = computed(() => this.userState().overrides);
  favorites = computed(() => new Set(this.userState().favorites));
  customCount = computed(() => Object.keys(this.overrides()).length);
  favCount = computed(() => this.favorites().size);

  // Keyword editing: one question at a time; `draft` holds unsaved ranges.
  editing = signal<number | null>(null);
  draft = signal<KeywordOverride | null>(null);
  editError = signal('');
  saving = signal(false);
  private justSelected = false;

  view = computed<ViewQ[]>(() => {
    const ov = this.overrides();
    return BASE.map((b) => {
      const custom = ov[b.q.n];
      const qk = custom?.qk ?? b.q.qk;
      const ak = custom?.ak ?? b.q.ak;
      return {
        q: b.q,
        pSegs: segments(b.q.p, qk),
        aSegs: segments(b.answerText, ak),
        qKeywords: qk.map(([a, c]) => b.q.p.slice(a, c)),
        aKeywords: ak.map(([a, c]) => b.answerText.slice(a, c)),
        custom: !!custom,
      };
    });
  });

  draftView = computed(() => {
    const n = this.editing();
    const d = this.draft();
    const b = n == null ? undefined : BASE.find((x) => x.q.n === n);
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
      case 'custom':
        return 'đã sửa từ khoá';
      default:
        return '';
    }
  });

  /** Indices into BASE after order + filter (search not applied): the list that gets numbered. */
  listed = computed(() => {
    const f = this.filter();
    const p = this.picks();
    const view = this.view();
    const fav = this.favorites();
    const order = this.order() ?? BASE.map((_, i) => i);
    return order.filter((idx) => {
      const b = BASE[idx];
      const picked = p[b.q.n];
      if (f === 'todo' && picked) return false;
      if (f === 'wrong' && !(picked && picked !== b.q.a)) return false;
      if (f === 'fav' && !fav.has(b.q.n)) return false;
      if (f === 'fav_todo' && (!fav.has(b.q.n) || picked)) return false;
      if (f === 'custom' && !view[idx].custom) return false;
      return true;
    });
  });

  rows = computed(() => {
    const k = this.search().trim().toLowerCase();
    const view = this.view();
    const numbers = this.displayNo();
    return this.listed().flatMap((idx) => {
      const b = BASE[idx];
      const no = numbers.get(b.q.n) ?? b.q.n;
      if (k && String(no) !== k && !b.haystack.includes(k)) return [];
      return [view[idx]];
    });
  });

  score = computed(() => {
    const p = this.picks();
    let done = 0;
    let ok = 0;
    for (const b of BASE) {
      const picked = p[b.q.n];
      if (!picked) continue;
      done++;
      if (picked === b.q.a) ok++;
    }
    return { done, ok, pct: done ? Math.round((ok / done) * 100) : 0 };
  });

  constructor() {
    effect(() => writeJson(LS_PICKS, this.picks()));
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
    if (!targets.length) {
      this.toast.show(scoped ? 'Chưa làm câu đánh dấu nào.' : 'Chưa làm câu nào.');
      return;
    }
    const done = targets.length;
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: scoped ? 'Làm lại các câu đã đánh dấu?' : 'Làm lại từ đầu?',
          message: scoped
            ? `Xoá kết quả của ${done} câu đã đánh dấu để làm lại. Các câu khác giữ nguyên.`
            : `Xoá ${done} câu đã làm và kết quả đúng/sai. Không hoàn tác được.`,
          confirmLabel: 'Làm lại',
          cancelLabel: 'Huỷ',
          destructive: true,
        },
        width: '90vw',
        maxWidth: '400px',
      })
      .afterClosed()
      .subscribe((ok) => {
        if (!ok) return;
        if (!scoped) {
          this.picks.set({});
          this.hints.set(new Set());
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

  /** Shuffled indices into BASE, or null for the original 1 → 175 order. Memory only on purpose:
   *  a page refresh brings back the original order. */
  order = signal<number[] | null>(null);

  /** While shuffled: original question number → 1..N position in the filtered list on screen.
   *  Empty when not shuffled (questions keep their own numbers). */
  displayNo = computed(() => {
    const m = new Map<number, number>();
    if (this.order()) this.listed().forEach((idx, pos) => m.set(BASE[idx].q.n, pos + 1));
    return m;
  });

  shuffle(): void {
    const idx = BASE.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    this.order.set(idx);
    this.origShown.set(new Set());
    this.toTop();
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
    const indices = shuffled ? this.listed() : BASE.map((_, i) => i);
    return indices.map((idx, pos) => {
      const b = BASE[idx];
      const picked = p[b.q.n];
      const cls = !picked
        ? 'bg-gray-100 border-gray-200 text-gray-600'
        : picked === b.q.a
          ? 'bg-primary-50 border-primary-500 text-primary-700'
          : 'bg-red-50 border-accent-red text-accent-red';
      return { n: b.q.n, no: shuffled ? pos + 1 : b.q.n, cls, fav: fav.has(b.q.n) };
    });
  });

  /** Typed numbers are display numbers: the 1..N position in the listed questions while shuffled. */
  jumpTyped(input: HTMLInputElement): void {
    const no = Math.trunc(Number(input.value));
    const listed = this.order() ? this.listed() : null;
    const max = listed ? listed.length : this.total;
    if (!no || no < 1 || no > max) {
      this.toast.show(max ? `Nhập số câu từ 1 đến ${max}.` : 'Không có câu nào trong danh sách.');
      return;
    }
    input.value = '';
    this.jumpTo(listed ? BASE[listed[no - 1]].q.n : no);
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
      await this.keywordService.saveFavorites(uid, [...next]);
    } catch (e) {
      this.toast.error('Không lưu được đánh dấu: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  // ---------------------------------------------------------------- keyword editing

  private base(n: number): Base | undefined {
    return BASE.find((b) => b.q.n === n);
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
      await this.keywordService.saveOverrides(uid, next);
      this.cancelEdit();
    } catch (e) {
      this.editError.set('Lưu thất bại: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      this.saving.set(false);
    }
  }
}
