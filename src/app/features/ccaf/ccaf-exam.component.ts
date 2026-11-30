import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom, map, switchMap } from 'rxjs';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { CCAF_QUESTIONS, CcafQuestion } from './ccaf-questions.data';
import { CCAF_QUESTIONS_2 } from './ccaf-questions-2.data';
import { CcafBank, CcafKeywordService } from './ccaf-keyword.service';

/**
 * Mock-exam mode for the CCAF practice page: /ccaf/thi (bank 1) and /ccaf/2/thi (bank 2, route
 * data `bank: 2`). A random draw of N questions, 2 minutes each (the real exam is 60 questions in
 * 120 minutes), with a countdown that auto-submits at zero. Nothing is graded until submit.
 *
 * The attempt in progress is a draft in localStorage (per bank) and its clock is wall time —
 * leaving the page does not pause it, like the real exam. Admin-only, UI copy hard-coded
 * Vietnamese on purpose (no i18n here, as on the rest of /ccaf).
 */

type Phase = 'setup' | 'exam' | 'result';
type Preset = 'quick' | 'real' | 'all' | 'custom';
type ReviewFilter = 'all' | 'wrong' | 'blank' | 'flag';

interface ExamDraft {
  v: 1;
  bank: CcafBank;
  /** Question numbers in exam order. */
  ids: number[];
  /** Question number → shown order of its option indices; null = A–D as in the source. */
  opt: Record<number, number[]> | null;
  /** Question number → picked option, by its ORIGINAL letter. */
  answers: Record<number, string>;
  flags: number[];
  cur: number;
  startedAt: number;
  deadline: number;
}

interface ExamResult {
  draft: ExamDraft;
  submittedAt: number;
  timeout: boolean;
}

interface HistoryEntry {
  at: number;
  bank: CcafBank;
  total: number;
  ok: number;
  answered: number;
  usedSec: number;
  limitSec: number;
  timeout: boolean;
  /** The submitted attempt, so it can be reviewed question by question later. Absent on
   *  entries saved before review-from-history existed. */
  draft?: ExamDraft;
}

const SEC_PER_QUESTION = 120;
/** Reference pass mark shown on the result (the real exam reports 720 on a 1000 scale). */
const PASS_PCT = 72;
const LS_DRAFT = 'ccaf.exam.draft';
const LS_HISTORY = 'ccaf.exam.history';
const LS_SHUFFLE = 'ccaf.exam.shuffleOptions';
const LS_SKIP_EXCLUDED = 'ccaf.exam.skipExcluded';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const BANKS: Record<CcafBank, CcafQuestion[]> = { 1: CCAF_QUESTIONS, 2: CCAF_QUESTIONS_2 };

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
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota — the draft just won't survive a refresh */
  }
}

function shuffled<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 7265 → "2:01:05", 754 → "12:34". */
function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

@Component({
  selector: 'app-ccaf-exam',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app-content-area px-4 pt-6 max-w-6xl mx-auto">
      @switch (phase()) {
        <!-- ------------------------------------------------------------ setup -->
        @case ('setup') {
          <div class="flex flex-wrap items-center gap-3 mb-4">
            <a
              [routerLink]="studyLink"
              class="inline-flex items-center gap-1 text-sm font-semibold text-gray-600 hover:text-gray-900"
            >
              <span class="material-icons text-[18px]">arrow_back</span> Quay lại ôn
            </a>
            <nav class="ml-auto inline-flex rounded-lg border border-gray-200 p-0.5 text-sm" aria-label="Bộ đề">
              @for (b of bankLinks; track b.id) {
                <a
                  class="rounded-md px-3 py-1 font-semibold"
                  [class]="b.id === bank ? 'bg-primary-50 text-primary-700' : 'text-gray-500 hover:bg-gray-100'"
                  [routerLink]="b.link"
                  [attr.aria-current]="b.id === bank ? 'page' : null"
                >Bộ {{ b.id }} · {{ b.count }}</a>
              }
            </nav>
          </div>

          <section class="card !p-5 sm:!p-6">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p class="text-xs font-semibold text-gray-500">Thi thử · Bộ {{ bank }}</p>
                <h1 class="text-2xl font-bold mt-0.5">Chọn số câu hỏi</h1>
                <p class="text-sm text-gray-500 mt-1">
                  Câu hỏi được chọn ngẫu nhiên từ bộ đề. Mỗi câu 2 phút, hết giờ bài tự nộp.
                  Bài thi thật: 60 câu trong 120 phút.
                </p>
              </div>
              <span class="text-sm font-semibold text-primary-700">{{ available().length }} câu trong bộ</span>
            </div>

            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
              @for (p of presets(); track p.key) {
                <button
                  type="button"
                  class="text-left rounded-xl border px-4 py-3.5 transition-colors"
                  [class]="preset() === p.key ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:bg-gray-50'"
                  [attr.aria-pressed]="preset() === p.key"
                  (click)="preset.set(p.key)"
                >
                  <span class="block text-xl font-bold" [class]="preset() === p.key ? 'text-primary-700' : ''">
                    {{ p.title }}
                  </span>
                  <span class="block text-xs text-gray-500 mt-0.5">{{ p.sub }}</span>
                </button>
              }
            </div>

            @if (preset() === 'custom') {
              <label class="flex flex-wrap items-center gap-2 mt-4 text-sm">
                Số câu:
                <input
                  type="number"
                  inputmode="numeric"
                  min="1"
                  [max]="available().length"
                  class="input-field !py-2 !text-sm !w-28"
                  [value]="customCount()"
                  (input)="customCount.set(+$any($event.target).value)"
                />
                <span class="text-gray-500">(1–{{ available().length }})</span>
              </label>
            }

            <label class="flex items-center gap-2 mt-4 text-sm cursor-pointer w-fit">
              <input
                type="checkbox"
                class="w-4 h-4 accent-primary-500"
                [checked]="shuffleOptions()"
                (change)="shuffleOptions.set($any($event.target).checked)"
              />
              Xáo thứ tự đáp án trong mỗi câu
            </label>

            @if (excludedCount()) {
              <label class="flex items-center gap-2 mt-2 text-sm cursor-pointer w-fit">
                <input
                  type="checkbox"
                  class="w-4 h-4 accent-primary-500"
                  [checked]="skipExcluded()"
                  (change)="skipExcluded.set($any($event.target).checked)"
                />
                Bỏ qua {{ excludedCount() }} câu đã loại bỏ ở trang ôn tập
              </label>
            }

            <div class="border-t border-gray-200 mt-5 pt-5 flex flex-wrap items-center gap-3">
              <p class="text-sm flex-1 min-w-[12rem]">
                @if (count()) {
                  <b>{{ count() }} câu</b> ngẫu nhiên · <b>{{ count() * 2 }} phút</b>
                } @else {
                  <span class="text-accent-red">Nhập số câu từ 1 đến {{ available().length }}.</span>
                }
              </p>
              <button
                type="button"
                class="btn-primary !py-2.5 !px-5 flex items-center gap-1.5"
                [disabled]="!count()"
                (click)="start()"
              >
                <span class="material-icons text-[20px]">timer</span> Bắt đầu thi
              </button>
            </div>

            @if (draft(); as d) {
              <div class="mt-5 rounded-xl border border-gray-200 px-4 py-3 flex flex-wrap items-center gap-3">
                <div class="flex-1 min-w-[14rem]">
                  <p class="text-xs text-gray-500">Bài đang làm dở</p>
                  <p class="font-semibold">Tiếp tục bài thi trước</p>
                  <p class="text-xs text-gray-500 mt-0.5">
                    {{ d.ids.length }} câu · đã trả lời {{ answeredOf(d) }} ·
                    @if (draftLeft() > 0) {
                      còn {{ clock(draftLeft()) }}
                    } @else {
                      <span class="text-accent-red font-semibold">đã hết giờ — mở để xem kết quả</span>
                    }
                  </p>
                </div>
                <button type="button" class="btn-secondary !py-2 !px-3 text-sm" (click)="discard()">Bỏ bài</button>
                <button type="button" class="btn-primary !py-2 !px-4 text-sm flex items-center gap-1" (click)="resume()">
                  <span class="material-icons text-[18px]">arrow_forward</span>
                  {{ draftLeft() > 0 ? 'Tiếp tục' : 'Xem kết quả' }}
                </button>
              </div>
            }
          </section>

          @if (bankHistory().length) {
            <section class="card !p-5 mt-4">
              <div class="flex items-center gap-2 mb-2">
                <h2 class="font-bold">Lịch sử thi thử · Bộ {{ bank }}</h2>
                <span class="text-xs text-gray-500">({{ bankHistory().length }})</span>
                <button
                  type="button"
                  class="ml-auto text-xs font-semibold text-accent-red flex items-center gap-0.5 rounded px-1.5 py-1 hover:bg-red-50"
                  (click)="clearHistory()"
                >
                  <span class="material-icons text-[16px]">delete_sweep</span> Xoá tất cả
                </button>
              </div>
              <div class="flex flex-col divide-y divide-gray-100">
                @for (h of bankHistory(); track h.at) {
                  <div class="flex items-center gap-1">
                  <button
                    type="button"
                    class="flex-1 min-w-0 flex flex-wrap items-center gap-x-4 gap-y-1 py-2 px-2 -ml-2 rounded-lg text-sm text-left enabled:hover:bg-gray-50 disabled:cursor-default"
                    [disabled]="!h.draft"
                    [title]="h.draft ? 'Xem lại các câu của bài này' : 'Bài cũ, không lưu chi tiết từng câu'"
                    (click)="openHistory(h)"
                  >
                    <span class="text-gray-500 w-36 tabular-nums">{{ dateLabel(h.at) }}</span>
                    <span class="font-semibold w-24 tabular-nums">{{ h.ok }}/{{ h.total }} câu</span>
                    <span
                      class="text-xs font-semibold rounded px-1.5 py-0.5 tabular-nums"
                      [class]="pct(h.ok, h.total) >= passPct ? 'bg-primary-50 text-primary-700' : 'bg-red-50 text-accent-red'"
                    >{{ pct(h.ok, h.total) }}%</span>
                    <span class="text-gray-500 tabular-nums">
                      {{ clock(h.usedSec) }} / {{ clock(h.limitSec) }}
                      @if (h.timeout) { · hết giờ }
                    </span>
                    @if (h.draft) {
                      <span class="ml-auto inline-flex items-center gap-0.5 text-xs font-semibold text-primary-700">
                        Xem lại <span class="material-icons text-[16px]">chevron_right</span>
                      </span>
                    }
                  </button>
                  <button
                    type="button"
                    class="shrink-0 w-8 h-8 flex items-center justify-center rounded-full text-gray-400 hover:bg-red-50 hover:text-accent-red"
                    aria-label="Xoá bài này khỏi lịch sử"
                    title="Xoá bài này khỏi lịch sử"
                    (click)="deleteHistory(h)"
                  >
                    <span class="material-icons text-[18px]">delete</span>
                  </button>
                  </div>
                }
              </div>
            </section>
          }
        }

        <!-- ------------------------------------------------------------- exam -->
        @case ('exam') {
          @if (draft(); as d) {
            @let q = current();
            <div class="sticky-tabs bg-white border-b border-gray-200 -mx-4 px-4 py-2 mb-4">
              <div class="flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-sm font-semibold text-gray-600 hover:text-gray-900 px-1"
                  (click)="exit()"
                >
                  <span class="material-icons text-[18px]">arrow_back</span>
                  <span class="hidden sm:inline">Thoát</span>
                </button>
                <div class="flex-1 text-center">
                  <b>Thi thử</b>
                  <span class="text-sm text-gray-500 tabular-nums ml-1">{{ d.cur + 1 }} / {{ d.ids.length }}</span>
                </div>
                <span
                  class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-bold tabular-nums"
                  [class]="left() <= 300 ? 'bg-red-50 text-accent-red' : left() <= 900 ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-700'"
                  [title]="'Còn ' + clock(left()) + ' (tổng ' + clock(limitOf(d)) + ')'"
                  role="timer"
                >
                  <span class="material-icons text-[18px]">timer</span>{{ clock(left()) }}
                </span>
                <button type="button" class="btn-primary !py-1.5 !px-3 text-sm flex items-center gap-1" (click)="submit()">
                  Nộp bài <span class="material-icons text-[18px]">check</span>
                </button>
              </div>
              <div class="mt-2 h-1 rounded-full bg-gray-100 overflow-hidden" aria-hidden="true">
                <div class="h-full bg-primary-500 transition-all" [style.width.%]="timePct()"></div>
              </div>
            </div>

            <div class="grid lg:grid-cols-[17rem_minmax(0,1fr)] gap-4 items-start">
              <!-- progress + jump grid -->
              <aside class="card !p-4 order-2 lg:order-1 lg:sticky lg:top-36">
                <p class="text-xs text-gray-500">Tiến độ bài làm</p>
                <p class="font-bold">{{ stats().answered }} / {{ d.ids.length }} câu đã chọn đáp án</p>
                <p class="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                  <span class="material-icons text-[14px]">save</span> Bài làm tự lưu trên thiết bị
                </p>

                <div class="grid grid-cols-3 gap-2 mt-3">
                  <div class="rounded-lg border border-gray-200 px-2.5 py-2">
                    <b class="block text-lg tabular-nums">{{ stats().answered }}</b>
                    <span class="text-[11px] text-gray-500">Đã chọn</span>
                  </div>
                  <div class="rounded-lg border border-gray-200 px-2.5 py-2">
                    <b class="block text-lg tabular-nums">{{ stats().blank }}</b>
                    <span class="text-[11px] text-gray-500">Chưa làm</span>
                  </div>
                  <div class="rounded-lg border border-gray-200 px-2.5 py-2">
                    <b class="block text-lg tabular-nums text-amber-700">{{ d.flags.length }}</b>
                    <span class="text-[11px] text-gray-500">Làm sau</span>
                  </div>
                </div>

                <div class="border-t border-gray-200 mt-4 pt-3">
                  <div class="flex items-center justify-between gap-2 mb-2">
                    <span class="text-sm font-semibold">Chuyển nhanh</span>
                    <button
                      type="button"
                      class="text-xs font-semibold text-primary-700 flex items-center disabled:opacity-40"
                      [disabled]="!stats().blank"
                      (click)="nextBlank()"
                    >
                      Tới câu chưa làm <span class="material-icons text-[16px]">arrow_forward</span>
                    </button>
                  </div>
                  <div class="grid grid-cols-6 gap-1.5">
                    @for (n of d.ids; track n; let i = $index) {
                      <button
                        type="button"
                        class="relative h-9 rounded-lg border text-xs font-semibold tabular-nums"
                        [class]="cellClass(d, i)"
                        [attr.aria-label]="'Câu ' + (i + 1)"
                        [attr.aria-current]="i === d.cur ? 'step' : null"
                        (click)="go(i)"
                      >
                        {{ i + 1 }}
                        @if (d.flags.includes(n)) {
                          <span class="absolute -top-1.5 -right-1 material-icons text-[13px] text-amber-700">flag</span>
                        }
                      </button>
                    }
                  </div>
                  <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500 mt-2">
                    <span class="flex items-center gap-1"><i class="w-3 h-3 rounded bg-primary-50 border border-primary-500"></i>Đã chọn</span>
                    <span class="flex items-center gap-1"><i class="w-3 h-3 rounded border border-gray-200"></i>Chưa làm</span>
                    <span class="flex items-center gap-1"><span class="material-icons text-[13px] text-amber-700">flag</span>Làm sau</span>
                  </div>
                </div>
              </aside>

              <!-- the question -->
              <div class="order-1 lg:order-2 min-w-0">
                @if (q) {
                  <article class="card !p-4 sm:!p-5">
                    <div class="flex items-start gap-3 border-b border-gray-200 pb-3 mb-3">
                      <div>
                        <b class="text-lg">Câu {{ d.cur + 1 }} / {{ d.ids.length }}</b>
                        @let shown = origShown().has(q.n);
                        <button
                          type="button"
                          class="inline-flex items-center gap-1 text-xs text-gray-500 rounded px-1 -mx-1 py-0.5 hover:bg-gray-100"
                          [attr.aria-label]="shown ? 'Ẩn số câu gốc' : 'Hiện số câu gốc'"
                          [title]="shown ? 'Ẩn số câu gốc' : 'Hiện số câu gốc'"
                          (click)="toggleOrig(q.n)"
                        >
                          <span class="tabular-nums">Bộ {{ bank }} · câu gốc {{ shown ? q.n : '•••' }}</span>
                          <span class="material-icons text-[14px]">{{ shown ? 'visibility_off' : 'visibility' }}</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        class="ml-auto btn-secondary !py-1.5 !px-3 text-sm flex items-center gap-1"
                        [class]="d.flags.includes(q.n) ? '!bg-amber-100 !text-amber-700' : ''"
                        [attr.aria-pressed]="d.flags.includes(q.n)"
                        (click)="toggleFlag(q.n)"
                      >
                        <span class="material-icons text-[18px]">{{ d.flags.includes(q.n) ? 'flag' : 'outlined_flag' }}</span>
                        {{ d.flags.includes(q.n) ? 'Bỏ làm sau' : 'Đánh dấu làm sau' }}
                      </button>
                    </div>

                    <p class="whitespace-pre-line leading-relaxed mb-4">{{ q.p }}</p>

                    <div class="flex flex-col gap-2">
                      @for (o of optionsOf(d, q); track o.l) {
                        @let chosen = d.answers[q.n] === o.l;
                        <button
                          type="button"
                          class="w-full flex gap-3 items-start text-left text-sm rounded-xl border px-3 py-3 transition-colors"
                          [class]="chosen ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:bg-gray-50'"
                          [attr.aria-pressed]="chosen"
                          (click)="answer(q.n, o.l)"
                        >
                          <span
                            class="shrink-0 w-6 h-6 rounded-md border flex items-center justify-center text-xs font-bold"
                            [class]="chosen ? 'border-primary-500 bg-primary-500 text-white' : 'border-gray-300'"
                          >{{ o.dl }}</span>
                          <span class="leading-snug pt-0.5">{{ o.t }}</span>
                        </button>
                      }
                    </div>
                    @if (d.answers[q.n]) {
                      <button type="button" class="mt-2 text-xs text-gray-500 underline" (click)="clearAnswer(q.n)">
                        Bỏ chọn
                      </button>
                    }
                  </article>

                  <div class="flex items-center gap-2 mt-3">
                    <button
                      type="button"
                      class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1 disabled:opacity-40"
                      [disabled]="d.cur === 0"
                      (click)="go(d.cur - 1)"
                    >
                      <span class="material-icons text-[18px]">arrow_back</span> Câu trước
                    </button>
                    <span class="flex-1 text-center text-xs text-gray-500 tabular-nums">
                      {{ stats().answered }} / {{ d.ids.length }} đã trả lời
                    </span>
                    @if (d.cur < d.ids.length - 1) {
                      <button type="button" class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1" (click)="go(d.cur + 1)">
                        Câu tiếp <span class="material-icons text-[18px]">arrow_forward</span>
                      </button>
                    } @else {
                      <button type="button" class="btn-primary !py-2 !px-4 text-sm flex items-center gap-1" (click)="submit()">
                        Nộp bài <span class="material-icons text-[18px]">check</span>
                      </button>
                    }
                  </div>
                  <p class="hidden md:block text-[11px] text-gray-400 mt-2 text-center">
                    Phím tắt: 1–4 hoặc A–D chọn đáp án · ← → chuyển câu · F đánh dấu làm sau
                  </p>
                }
              </div>
            </div>
          }
        }

        <!-- ----------------------------------------------------------- result -->
        @case ('result') {
          @if (result(); as r) {
            @let s = resultStats();
            <button
              type="button"
              class="inline-flex items-center gap-1 text-sm font-semibold text-gray-600 hover:text-gray-900 mb-4"
              (click)="newExam()"
            >
              <span class="material-icons text-[18px]">arrow_back</span> Quay lại
            </button>
            <section class="card !p-5 sm:!p-6">
              <p class="text-xs font-semibold text-gray-500">
                Kết quả thi thử · Bộ {{ bank }} · {{ dateLabel(r.submittedAt) }}
              </p>
              <div class="flex flex-wrap items-end gap-x-6 gap-y-3 mt-2">
                <div>
                  <span class="text-4xl font-bold tabular-nums">{{ s.ok }}</span>
                  <span class="text-xl text-gray-500 tabular-nums">/ {{ s.total }}</span>
                  <span class="ml-1 text-sm text-gray-500">câu đúng</span>
                </div>
                <span
                  class="text-sm font-bold rounded-lg px-2.5 py-1 tabular-nums"
                  [class]="s.pct >= passPct ? 'bg-primary-50 text-primary-700' : 'bg-red-50 text-accent-red'"
                >
                  {{ s.pct }}% · {{ s.pct >= passPct ? 'Đạt' : 'Chưa đạt' }}
                </span>
                <span class="text-xs text-gray-500">mốc tham khảo {{ passPct }}%</span>
              </div>
              @if (r.timeout) {
                <p class="text-sm text-accent-red font-semibold mt-2">Hết giờ — bài được tự nộp.</p>
              }

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                <div class="rounded-lg border border-gray-200 px-3 py-2">
                  <b class="block text-lg tabular-nums text-primary-700">{{ s.ok }}</b>
                  <span class="text-xs text-gray-500">Đúng</span>
                </div>
                <div class="rounded-lg border border-gray-200 px-3 py-2">
                  <b class="block text-lg tabular-nums text-accent-red">{{ s.wrong }}</b>
                  <span class="text-xs text-gray-500">Sai</span>
                </div>
                <div class="rounded-lg border border-gray-200 px-3 py-2">
                  <b class="block text-lg tabular-nums">{{ s.blank }}</b>
                  <span class="text-xs text-gray-500">Bỏ trống</span>
                </div>
                <div class="rounded-lg border border-gray-200 px-3 py-2">
                  <b class="block text-lg tabular-nums">{{ clock(s.usedSec) }}</b>
                  <span class="text-xs text-gray-500">Thời gian / {{ clock(s.limitSec) }}</span>
                </div>
              </div>

              <div class="flex flex-wrap gap-2 mt-5">
                <button type="button" class="btn-primary !py-2 !px-4 text-sm flex items-center gap-1" (click)="newExam()">
                  <span class="material-icons text-[18px]">replay</span> Thi bài mới
                </button>
                @if (s.wrong + s.blank) {
                  <button
                    type="button"
                    class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1"
                    title="Thêm các câu sai và bỏ trống vào danh sách ★ của trang ôn"
                    (click)="starMissed()"
                  >
                    <span class="material-icons text-[18px] text-accent-amber">star</span>
                    Đánh dấu ★ {{ s.wrong + s.blank }} câu sai / bỏ trống
                  </button>
                }
                <a [routerLink]="studyLink" class="btn-secondary !py-2 !px-3 text-sm flex items-center gap-1">
                  <span class="material-icons text-[18px]">menu_book</span> Về trang ôn
                </a>
              </div>
            </section>

            <div class="flex flex-wrap items-center gap-2 mt-5 mb-3">
              <h2 class="font-bold mr-2">Xem lại bài</h2>
              @for (f of reviewFilters; track f.key) {
                <button
                  type="button"
                  class="text-sm rounded-full border px-3 py-1"
                  [class]="reviewFilter() === f.key ? 'border-primary-500 bg-primary-50 text-primary-700 font-semibold' : 'border-gray-200 text-gray-600'"
                  (click)="reviewFilter.set(f.key)"
                >
                  {{ f.label }} ({{ reviewCount(f.key) }})
                </button>
              }
            </div>

            <div class="flex flex-col gap-3 pb-4">
              @for (row of reviewRows(); track row.q.n) {
                <article class="card !p-4">
                  <div class="flex flex-wrap items-center gap-2 mb-2">
                    <b>Câu {{ row.i + 1 }}</b>
                    <span class="text-xs text-gray-500">Bộ {{ bank }} · câu gốc {{ row.q.n }}</span>
                    @if (row.flag) {
                      <span class="material-icons text-[16px] text-amber-700" title="Đã đánh dấu làm sau">flag</span>
                    }
                    <span
                      class="ml-auto text-xs font-semibold rounded px-1.5 py-0.5"
                      [class]="!row.picked ? 'bg-gray-100 text-gray-600' : row.ok ? 'bg-primary-50 text-primary-700' : 'bg-red-50 text-accent-red'"
                    >{{ !row.picked ? 'Bỏ trống' : row.ok ? '✓ Đúng' : '✗ Sai' }}</span>
                  </div>
                  <p class="whitespace-pre-line text-sm leading-relaxed mb-3">{{ row.q.p }}</p>
                  <div class="flex flex-col gap-1.5">
                    @for (o of optionsOf(r.draft, row.q); track o.l) {
                      @let isAnswer = o.l === row.q.a;
                      @let isPicked = o.l === row.picked;
                      <div
                        class="flex gap-2.5 items-start text-sm rounded-xl border px-3 py-2"
                        [class]="isAnswer ? 'border-primary-500 bg-primary-50' : isPicked ? 'border-accent-red bg-red-50' : 'border-gray-200'"
                      >
                        <span
                          class="shrink-0 w-6 h-6 rounded-md border flex items-center justify-center text-xs font-bold"
                          [class]="isAnswer ? 'border-primary-500 text-primary-700' : isPicked ? 'border-accent-red text-accent-red' : 'border-gray-300'"
                        >{{ o.dl }}</span>
                        <span class="leading-snug pt-0.5 flex-1">{{ o.t }}</span>
                        @if (isAnswer) {
                          <span class="shrink-0 text-xs font-semibold text-primary-700 pt-0.5">đáp án đúng</span>
                        } @else if (isPicked) {
                          <span class="shrink-0 text-xs font-semibold text-accent-red pt-0.5">bạn chọn</span>
                        }
                      </div>
                    }
                  </div>
                </article>
              } @empty {
                <p class="text-center text-gray-400 py-8">Không có câu nào trong mục này.</p>
              }
            </div>
          }
        }
      }
    </div>
  `,
})
export class CcafExamComponent {
  private dialog = inject(MatDialog);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  private keywordService = inject(CcafKeywordService);

  readonly bank: CcafBank = inject(ActivatedRoute).snapshot.data['bank'] === 2 ? 2 : 1;
  readonly pool = BANKS[this.bank];
  private readonly byN = new Map(this.pool.map((q) => [q.n, q]));
  private readonly lsDraft = `${LS_DRAFT}.${this.bank}`;
  readonly studyLink = this.bank === 1 ? '/ccaf' : '/ccaf/2';
  readonly bankLinks = [
    { id: 1 as CcafBank, link: '/ccaf/thi', count: BANKS[1].length },
    { id: 2 as CcafBank, link: '/ccaf/2/thi', count: BANKS[2].length },
  ];
  readonly passPct = PASS_PCT;
  readonly clock = clock;

  /** Questions removed on the practice page (`excluded` in ccafKeywords/{uid}, per bank). */
  private excluded = toSignal(
    toObservable(computed(() => this.auth.firebaseUser()?.uid ?? null)).pipe(
      switchMap((uid) => this.keywordService.stream(uid, this.bank)),
      map((s) => new Set(s.excluded.filter((n) => this.byN.has(n))))
    ),
    { initialValue: new Set<number>() }
  );
  excludedCount = computed(() => this.excluded().size);
  /** Leave the removed questions out of the draw. Remembered; on by default. */
  skipExcluded = signal<boolean>(readJson(LS_SKIP_EXCLUDED, true));
  /** The questions a new exam draws from. */
  available = computed(() => {
    const ex = this.excluded();
    return this.skipExcluded() && ex.size ? this.pool.filter((q) => !ex.has(q.n)) : this.pool;
  });

  presets = computed<{ key: Preset; title: string; sub: string }[]>(() => {
    const n = this.available().length;
    return [
      { key: 'quick', title: '20', sub: 'câu nhanh · 40 phút' },
      { key: 'real', title: '60', sub: 'như thi thật · 120 phút' },
      { key: 'all', title: 'Toàn bộ', sub: `${n} câu · ${n * 2} phút` },
      { key: 'custom', title: 'Tuỳ chọn', sub: 'tự nhập số câu' },
    ];
  });
  readonly reviewFilters: { key: ReviewFilter; label: string }[] = [
    { key: 'all', label: 'Tất cả' },
    { key: 'wrong', label: 'Sai' },
    { key: 'blank', label: 'Bỏ trống' },
    { key: 'flag', label: 'Đã đánh dấu' },
  ];

  phase = signal<Phase>('setup');
  preset = signal<Preset>('real');
  customCount = signal(30);
  shuffleOptions = signal<boolean>(readJson(LS_SHUFFLE, true));
  draft = signal<ExamDraft | null>(this.loadDraft());
  result = signal<ExamResult | null>(null);
  reviewFilter = signal<ReviewFilter>('all');
  private history = signal<HistoryEntry[]>(readJson<HistoryEntry[]>(LS_HISTORY, []));
  bankHistory = computed(() => this.history().filter((h) => h.bank === this.bank));

  /** Ticks every second; drives the countdown. */
  private now = signal(Date.now());

  count = computed(() => {
    const n = this.available().length;
    switch (this.preset()) {
      case 'quick':
        return Math.min(20, n);
      case 'real':
        return Math.min(60, n);
      case 'all':
        return n;
      default: {
        const c = Math.trunc(this.customCount());
        return c >= 1 && c <= n ? c : 0;
      }
    }
  });

  current = computed(() => {
    const d = this.draft();
    return d ? (this.byN.get(d.ids[d.cur]) ?? null) : null;
  });

  left = computed(() => {
    const d = this.draft();
    return d ? Math.max(0, (d.deadline - this.now()) / 1000) : 0;
  });
  draftLeft = this.left;

  /** Share of the time limit still left, for the thin bar under the top bar. */
  timePct = computed(() => {
    const d = this.draft();
    return d ? Math.min(100, (this.left() / this.limitOf(d)) * 100) : 0;
  });

  stats = computed(() => {
    const d = this.draft();
    const answered = d ? d.ids.filter((n) => d.answers[n]).length : 0;
    return { answered, blank: (d?.ids.length ?? 0) - answered };
  });

  resultStats = computed(() => {
    const r = this.result();
    if (!r) return { total: 0, ok: 0, wrong: 0, blank: 0, pct: 0, usedSec: 0, limitSec: 0 };
    const d = r.draft;
    let ok = 0;
    let blank = 0;
    for (const n of d.ids) {
      const picked = d.answers[n];
      if (!picked) blank++;
      else if (picked === this.byN.get(n)?.a) ok++;
    }
    const total = d.ids.length;
    const limitSec = this.limitOf(d);
    const usedSec = Math.min(limitSec, Math.round((r.submittedAt - d.startedAt) / 1000));
    return { total, ok, wrong: total - ok - blank, blank, pct: this.pct(ok, total), usedSec, limitSec };
  });

  private reviewAll = computed(() => {
    const r = this.result();
    if (!r) return [];
    const d = r.draft;
    return d.ids.flatMap((n, i) => {
      const q = this.byN.get(n);
      if (!q) return [];
      const picked = d.answers[n] ?? '';
      return [{ i, q, picked, ok: picked === q.a, flag: d.flags.includes(n) }];
    });
  });

  reviewRows = computed(() => {
    const f = this.reviewFilter();
    return this.reviewAll().filter((row) => this.inFilter(row, f));
  });

  constructor() {
    effect(() => writeJson(this.lsDraft, this.draft()));
    effect(() => writeJson(LS_SHUFFLE, this.shuffleOptions()));
    effect(() => writeJson(LS_SKIP_EXCLUDED, this.skipExcluded()));
    effect(() => writeJson(LS_HISTORY, this.history()));

    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (this.phase() === 'exam' && this.left() <= 0) this.finish(true);
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // ------------------------------------------------------------------ helpers

  pct(ok: number, total: number): number {
    return total ? Math.round((ok / total) * 100) : 0;
  }

  limitOf(d: ExamDraft): number {
    return d.ids.length * SEC_PER_QUESTION;
  }

  answeredOf(d: ExamDraft): number {
    return d.ids.filter((n) => d.answers[n]).length;
  }

  dateLabel(at: number): string {
    return new Date(at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  }

  /** Options in shown order with their shown letter (`dl`); picks stay keyed by the original. */
  optionsOf(d: ExamDraft, q: CcafQuestion): { l: string; t: string; dl: string }[] {
    const idx = d.opt?.[q.n] ?? q.o.map((_, i) => i);
    return idx.map((i, pos) => ({ ...q.o[i], dl: LETTERS[pos] }));
  }

  cellClass(d: ExamDraft, i: number): string {
    const answered = !!d.answers[d.ids[i]];
    const base = answered ? 'bg-primary-50 border-primary-500 text-primary-700' : 'border-gray-200 text-gray-600';
    return i === d.cur ? `${base} ring-2 ring-primary-500 ring-offset-1` : base;
  }

  private inFilter(row: { picked: string; ok: boolean; flag: boolean }, f: ReviewFilter): boolean {
    if (f === 'wrong') return !!row.picked && !row.ok;
    if (f === 'blank') return !row.picked;
    if (f === 'flag') return row.flag;
    return true;
  }

  reviewCount(f: ReviewFilter): number {
    return this.reviewAll().filter((row) => this.inFilter(row, f)).length;
  }

  private loadDraft(): ExamDraft | null {
    const d = readJson<ExamDraft | null>(`${LS_DRAFT}.${this.bank}`, null);
    // Drop drafts that no longer fit this bank (shape change, question removed).
    if (!d || d.v !== 1 || !Array.isArray(d.ids) || !d.ids.length) return null;
    return d.ids.every((n) => this.byN.has(n)) ? d : null;
  }

  private confirm(title: string, message: string, confirmLabel: string, destructive = false) {
    return this.dialog
      .open(ConfirmDialogComponent, {
        data: { title, message, confirmLabel, cancelLabel: 'Huỷ', destructive },
        width: '90vw',
        maxWidth: '420px',
      })
      .afterClosed();
  }

  private top(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ------------------------------------------------------------------ setup

  start(): void {
    const n = this.count();
    if (!n) return;
    const begin = () => {
      const ids = shuffled(this.available().map((q) => q.n)).slice(0, n);
      const opt = this.shuffleOptions()
        ? Object.fromEntries(ids.map((id) => [id, shuffled(this.byN.get(id)!.o.map((_, i) => i))]))
        : null;
      const startedAt = Date.now();
      this.now.set(startedAt);
      this.draft.set({
        v: 1,
        bank: this.bank,
        ids,
        opt,
        answers: {},
        flags: [],
        cur: 0,
        startedAt,
        deadline: startedAt + n * SEC_PER_QUESTION * 1000,
      });
      this.phase.set('exam');
      this.top();
    };
    if (!this.draft()) return begin();
    this.confirm(
      'Bắt đầu bài mới?',
      'Bài thi đang làm dở sẽ bị bỏ, không tính vào lịch sử.',
      'Bắt đầu bài mới',
      true
    ).subscribe((ok) => ok && begin());
  }

  resume(): void {
    const d = this.draft();
    if (!d) return;
    this.now.set(Date.now());
    if (this.left() <= 0) {
      this.finish(true);
      return;
    }
    this.phase.set('exam');
    this.top();
  }

  discard(): void {
    this.confirm('Bỏ bài đang làm?', 'Bài làm dở sẽ bị xoá, không tính vào lịch sử.', 'Bỏ bài', true).subscribe(
      (ok) => ok && this.draft.set(null)
    );
  }

  // ------------------------------------------------------------------ exam

  private patch(fn: (d: ExamDraft) => Partial<ExamDraft>): void {
    this.draft.update((d) => (d ? { ...d, ...fn(d) } : d));
  }

  answer(n: number, letter: string): void {
    this.patch((d) => ({ answers: { ...d.answers, [n]: letter } }));
  }

  clearAnswer(n: number): void {
    this.patch((d) => {
      const answers = { ...d.answers };
      delete answers[n];
      return { answers };
    });
  }

  /** Questions whose original number is revealed during the exam — hidden by default so it
   *  can't hint at the answer from memory. Memory only. */
  origShown = signal<Set<number>>(new Set());

  toggleOrig(n: number): void {
    this.origShown.update((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }

  toggleFlag(n: number): void {
    this.patch((d) => ({ flags: d.flags.includes(n) ? d.flags.filter((x) => x !== n) : [...d.flags, n] }));
  }

  go(i: number): void {
    const d = this.draft();
    if (!d || i < 0 || i >= d.ids.length) return;
    this.patch(() => ({ cur: i }));
    this.top();
  }

  /** Next unanswered question after the current one, wrapping round. */
  nextBlank(): void {
    const d = this.draft();
    if (!d) return;
    for (let k = 1; k <= d.ids.length; k++) {
      const i = (d.cur + k) % d.ids.length;
      if (!d.answers[d.ids[i]]) return this.go(i);
    }
  }

  /** Back to the setup screen; the draft and its clock keep going. */
  exit(): void {
    this.phase.set('setup');
    this.toast.show('Đã lưu bài làm. Đồng hồ vẫn chạy — bấm "Tiếp tục" để làm tiếp.');
  }

  submit(): void {
    const s = this.stats();
    const flags = this.draft()?.flags.length ?? 0;
    const notes = [
      s.blank ? `${s.blank} câu chưa làm` : '',
      flags ? `${flags} câu đánh dấu làm sau` : '',
    ].filter(Boolean);
    this.confirm(
      'Nộp bài?',
      notes.length ? `Bạn còn ${notes.join(' và ')}. Nộp bài sẽ chấm điểm ngay.` : 'Bạn đã trả lời hết. Nộp bài để chấm điểm.',
      'Nộp bài'
    ).subscribe((ok) => ok && this.finish(false));
  }

  private finish(timeout: boolean): void {
    const d = this.draft();
    if (!d) return;
    const submittedAt = timeout ? Math.min(Date.now(), d.deadline) : Date.now();
    const r: ExamResult = { draft: d, submittedAt, timeout };
    this.result.set(r);
    this.draft.set(null);
    this.reviewFilter.set('all');
    this.phase.set('result');
    const s = this.resultStats();
    this.history.update((h) =>
      [
        {
          at: submittedAt,
          bank: this.bank,
          total: s.total,
          ok: s.ok,
          answered: s.total - s.blank,
          usedSec: s.usedSec,
          limitSec: s.limitSec,
          timeout,
          draft: d,
        },
        ...h,
      ].slice(0, 50)
    );
    this.dialog.closeAll();
    this.top();
  }

  // ------------------------------------------------------------------ result

  /** Reopen a past attempt on the result screen. */
  openHistory(h: HistoryEntry): void {
    if (!h.draft) return;
    this.result.set({ draft: h.draft, submittedAt: h.at, timeout: h.timeout });
    this.reviewFilter.set('all');
    this.phase.set('result');
    this.top();
  }

  deleteHistory(h: HistoryEntry): void {
    this.confirm(
      'Xoá bài thi này?',
      `Xoá bài ${this.dateLabel(h.at)} (${h.ok}/${h.total} câu) khỏi lịch sử. Không hoàn tác được.`,
      'Xoá',
      true
    ).subscribe((ok) => ok && this.history.update((all) => all.filter((x) => x !== h)));
  }

  /** Clears this bank's history only; the other bank's stays. */
  clearHistory(): void {
    const n = this.bankHistory().length;
    this.confirm(
      `Xoá toàn bộ lịch sử Bộ ${this.bank}?`,
      `Xoá ${n} bài thi của Bộ ${this.bank}. Lịch sử bộ kia giữ nguyên. Không hoàn tác được.`,
      'Xoá tất cả',
      true
    ).subscribe((ok) => ok && this.history.update((all) => all.filter((x) => x.bank !== this.bank)));
  }

  newExam(): void {
    this.result.set(null);
    this.phase.set('setup');
    this.top();
  }

  /** Add the missed questions to the study page's ★ list for this bank. */
  async starMissed(): Promise<void> {
    const uid = this.auth.firebaseUser()?.uid;
    if (!uid) return;
    const missed = this.reviewAll()
      .filter((row) => !row.ok)
      .map((row) => row.q.n);
    try {
      const state = await firstValueFrom(this.keywordService.stream(uid, this.bank));
      const next = [...new Set([...state.favorites, ...missed])];
      await this.keywordService.saveFavorites(uid, next, this.bank);
      this.toast.show(`Đã đánh dấu ★ ${missed.length} câu — lọc "★ Câu đã đánh dấu" ở trang ôn để xem.`);
    } catch (e) {
      this.toast.error('Không lưu được đánh dấu: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  // ------------------------------------------------------------------ keyboard

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (this.phase() !== 'exam' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (document.querySelector('.mat-mdc-dialog-container')) return;
    const d = this.draft();
    const q = this.current();
    if (!d || !q) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft') this.go(d.cur - 1);
    else if (k === 'arrowright') this.go(d.cur + 1);
    else if (k === 'f') this.toggleFlag(q.n);
    else {
      const pos = '1234'.includes(k) && k ? +k - 1 : 'abcd'.includes(k) && k ? k.charCodeAt(0) - 97 : -1;
      const o = pos >= 0 ? this.optionsOf(d, q)[pos] : undefined;
      if (!o) return;
      this.answer(q.n, o.l);
    }
    e.preventDefault();
  }
}
