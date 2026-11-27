import { ellipsize, roundRect } from '../team-match/team-match-export.util';

/**
 * Canvas renderers for the double-elimination tab's "Tải xuống / Chia sẻ" images — one for the
 * chart view, one for the list view. Plain data in (already translated, already laid out by
 * `layoutDoubleElim`), PNG out; colours are the dark-mode hexes from styles.scss (see the
 * share-image skill), since a canvas can't see the Tailwind remap.
 */

const FONT = 'Inter, Arial, sans-serif';
const BG = '#0f1720';
const CARD = '#182430';
const BORDER = '#2b3a49';
const DIVIDER = '#283847';
const MUTED = '#94a2ae';
const SUBTLE = '#aab5c0';
const TEXT = '#e8ecef';
const WIN_TINT = 'rgba(15, 168, 99, 0.18)'; // bg-primary-50 in dark mode
const ACCENT = '#63d69a';
const AMBER = '#f5a623';
const LINE = '#cbd5e1'; // same stroke as the on-screen SVG

export interface DeExportSlot {
  label: string;
  /** "" while unplayed. */
  score: string;
  won: boolean;
  /** Unfilled slot ("Winner of #3") — drawn grey, like on screen. */
  muted: boolean;
}

export interface DeChartBox {
  x: number;
  y: number;
  no: number;
  home: DeExportSlot;
  away: DeExportSlot;
}

export interface DeChartSection {
  title: string;
  columns: { label: string; x: number }[];
  boxes: DeChartBox[];
  edges: { x1: number; y1: number; x2: number; y2: number }[];
  width: number;
  height: number;
}

export interface DeChartGeometry {
  boxW: number;
  boxH: number;
  slotH: number;
  labelH: number;
}

export interface DeListRow {
  no: number;
  home: DeExportSlot;
  away: DeExportSlot;
}

export interface DeListGroup {
  title: string;
  hint?: string;
  rows: DeListRow[];
}

function newCanvas(width: number, height: number, zoom: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const scale = 2 * zoom;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  return { canvas, ctx };
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/** Title (22px, centre y=30) and, when decided, a champion line (centre y=58). Returns content top. */
function drawHeader(ctx: CanvasRenderingContext2D, title: string, champion: string | null, width: number, pad: number): number {
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 22px ${FONT}`;
  ctx.fillText(ellipsize(ctx, title, width - pad * 2), pad, 30);
  if (!champion) return 56;
  ctx.fillStyle = AMBER;
  ctx.font = `800 14px ${FONT}`;
  ctx.fillText(ellipsize(ctx, champion, width - pad * 2), pad, 58);
  return 82;
}

/**
 * The chart view: each section's boxes and connector lines at exactly the positions the screen
 * uses, drawn 1.3× larger so the 11px labels stay readable when the image is shared to a phone.
 */
export function renderDoubleElimChartPng(
  title: string,
  champion: string | null,
  sections: DeChartSection[],
  g: DeChartGeometry
): Promise<Blob | null> {
  const pad = 24;
  const sectionTitleH = 26;
  const sectionGap = 18;
  const width = Math.max(480, ...sections.map((s) => s.width)) + pad * 2;
  const top = champion ? 82 : 56;
  const height = top + sections.reduce((h, s) => h + sectionTitleH + s.height + sectionGap, 0) + 8;

  const made = newCanvas(width, height, 1.3);
  if (!made) return Promise.resolve(null);
  const { canvas, ctx } = made;
  let y = drawHeader(ctx, title, champion, width, pad);

  for (const s of sections) {
    ctx.textAlign = 'left';
    ctx.fillStyle = SUBTLE;
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText(ellipsize(ctx, s.title.toUpperCase(), width - pad * 2), pad, y + sectionTitleH / 2);
    y += sectionTitleH;
    const ox = pad;
    const oy = y;

    // Connector lines first, so boxes sit on top of them.
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1.5;
    for (const e of s.edges) {
      const midX = e.x1 + (e.x2 - e.x1) / 2;
      ctx.beginPath();
      ctx.moveTo(ox + e.x1, oy + e.y1);
      ctx.lineTo(ox + midX, oy + e.y1);
      ctx.lineTo(ox + midX, oy + e.y2);
      ctx.lineTo(ox + e.x2, oy + e.y2);
      ctx.stroke();
    }

    // Round headers: 11px, centre y = 8 (the screen's 24px header band).
    ctx.textAlign = 'center';
    ctx.fillStyle = MUTED;
    ctx.font = `800 11px ${FONT}`;
    for (const c of s.columns) {
      ctx.fillText(ellipsize(ctx, c.label.toUpperCase(), g.boxW), ox + c.x + g.boxW / 2, oy + 8);
    }

    for (const b of s.boxes) {
      const bx = ox + b.x;
      const by = oy + b.y;
      // "#n" tag in the label band above the box.
      ctx.textAlign = 'left';
      ctx.fillStyle = MUTED;
      ctx.font = `bold 10px ${FONT}`;
      ctx.fillText('#' + b.no, bx, by - g.labelH / 2);

      ctx.save();
      roundRect(ctx, bx, by, g.boxW, g.boxH, 8);
      ctx.fillStyle = CARD;
      ctx.fill();
      ctx.clip();
      for (const [i, slot] of [b.home, b.away].entries()) {
        const sy = by + i * g.slotH;
        if (slot.won) {
          ctx.fillStyle = WIN_TINT;
          ctx.fillRect(bx, sy, g.boxW, g.slotH);
        }
        const cy = sy + g.slotH / 2;
        ctx.font = `${slot.won ? 'bold' : '500'} 11px ${FONT}`;
        const scoreW = slot.score ? ctx.measureText(slot.score).width + 6 : 0;
        ctx.textAlign = 'left';
        ctx.fillStyle = slot.muted ? MUTED : TEXT;
        ctx.fillText(ellipsize(ctx, slot.label, g.boxW - 18 - scoreW), bx + 9, cy);
        if (slot.score) {
          ctx.textAlign = 'right';
          ctx.fillStyle = TEXT;
          ctx.font = `bold 11px ${FONT}`;
          ctx.fillText(slot.score, bx + g.boxW - 8, cy);
        }
      }
      ctx.fillStyle = DIVIDER;
      ctx.fillRect(bx, by + g.slotH - 0.5, g.boxW, 1);
      ctx.restore();

      roundRect(ctx, bx, by, g.boxW, g.boxH, 8);
      ctx.strokeStyle = BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    y += s.height + sectionGap;
  }

  return toBlob(canvas);
}

/** The list view: one heading per round, a card per match — "#n · home · score · away". */
export function renderDoubleElimListPng(title: string, champion: string | null, groups: DeListGroup[]): Promise<Blob | null> {
  const width = 820;
  const pad = 24;
  const groupTitleH = 34;
  const hintH = 18;
  const cardH = 44;
  const rowH = cardH + 6;
  const top = champion ? 82 : 56;
  const height =
    top + groups.reduce((h, gr) => h + groupTitleH + (gr.hint ? hintH : 0) + gr.rows.length * rowH, 0) + 12;

  const made = newCanvas(width, height, 1);
  if (!made) return Promise.resolve(null);
  const { canvas, ctx } = made;
  let y = drawHeader(ctx, title, champion, width, pad);

  const noW = 40; // "#18" column
  const mid = pad + noW + (width - pad * 2 - noW) / 2;
  const nameGap = 46; // name edge distance from the score's centre line
  const nameMaxW = mid - nameGap - (pad + noW) - 12;

  for (const gr of groups) {
    ctx.textAlign = 'left';
    ctx.fillStyle = SUBTLE;
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText(ellipsize(ctx, gr.title.toUpperCase(), width - pad * 2), pad, y + groupTitleH / 2 + 2);
    y += groupTitleH;
    if (gr.hint) {
      ctx.fillStyle = MUTED;
      ctx.font = `500 11px ${FONT}`;
      ctx.fillText(ellipsize(ctx, gr.hint, width - pad * 2), pad, y + hintH / 2 - 4);
      y += hintH;
    }

    for (const r of gr.rows) {
      const cy = y + cardH / 2;
      roundRect(ctx, pad, y, width - pad * 2, cardH, 10);
      ctx.fillStyle = CARD;
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.fillStyle = MUTED;
      ctx.font = `bold 12px ${FONT}`;
      ctx.fillText('#' + r.no, pad + 12, cy);

      const side = (s: DeExportSlot, x: number, align: CanvasTextAlign) => {
        ctx.textAlign = align;
        ctx.fillStyle = s.muted ? MUTED : s.won ? '#ffffff' : '#c1cad2';
        ctx.font = `${s.won ? '800' : '500'} 15px ${FONT}`;
        ctx.fillText(ellipsize(ctx, s.label, nameMaxW), x, cy);
      };
      side(r.home, mid - nameGap, 'right');
      side(r.away, mid + nameGap, 'left');

      const played = !!r.home.score || !!r.away.score;
      ctx.textAlign = 'center';
      ctx.fillStyle = played ? ACCENT : MUTED;
      ctx.font = `bold ${played ? 17 : 13}px ${FONT}`;
      ctx.fillText(played ? `${r.home.score} - ${r.away.score}` : 'vs', mid, cy);
      y += rowH;
    }
  }

  return toBlob(canvas);
}
