import { Match } from '../../../models/match.model';
import { Team, teamGroup } from '../../../models/team.model';
import { playerLabel } from '../../../shared/utils/player-label.util';

export interface ExportRow {
  round: string;
  home: string;
  homeClub: string;
  score: string;
  awayClub: string;
  away: string;
  status: string;
}

/** "Team 1 (13DTH17)" — the player label used everywhere else in the app. */
function labelOf(team: Team | undefined, fallback: string | undefined): string {
  if (!team) return fallback ?? '?';
  return playerLabel(team.teamName, team.manager);
}

/** One row per match, in schedule order, Group A on the left. */
export function buildExportRows(matches: Match[], teams: Team[]): ExportRow[] {
  const byId = new Map(teams.map((t) => [t.id, t] as const));
  return [...matches]
    .sort((a, b) => a.matchDate - b.matchDate || a.round.localeCompare(b.round))
    .map((m) => {
      const home = byId.get(m.homeTeamId);
      const away = byId.get(m.awayTeamId);
      const played = m.homeScore != null && m.awayScore != null;
      return {
        round: m.round,
        home: labelOf(home, m.homeTeamName),
        homeClub: m.homeClub ?? '',
        score: played ? m.homeScore + ' - ' + m.awayScore : '- : -',
        awayClub: m.awayClub ?? '',
        away: labelOf(away, m.awayTeamName),
        status: m.status,
      };
    });
}

/** The score card shown above the match list (same numbers as the on-screen Team A / Team B card). */
export interface ExportSummary {
  pointsLabel: string; // "Tổng điểm" — the caption above each score
  leftLabel: string; // "TEAM A"
  leftPoints: number;
  leftRecord: string; // "0T 2H 1B · HS -1"
  rightLabel: string;
  rightPoints: number;
  rightRecord: string;
  progress: string; // "3/25"
  verdict: string | null; // "Team B đang dẫn điểm"
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws the results as a dark, chat-friendly PNG, with the score card on top when given. */
export function renderPng(title: string, rows: ExportRow[], summary?: ExportSummary): Promise<Blob | null> {
  const width = 1100;
  const rowH = 44;
  const titleH = 84;
  const cardH = summary ? 182 : 0;
  const headH = titleH + (summary ? cardH + 24 : 0);
  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = width * scale;
  canvas.height = (headH + rows.length * rowH + 24) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.scale(scale, scale);

  ctx.fillStyle = '#1a2431';
  ctx.fillRect(0, 0, width, canvas.height / scale);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Inter, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, 24, 42);

  if (summary) {
    const cy0 = titleH - 14;
    ctx.fillStyle = '#212d3d';
    roundRect(ctx, 24, cy0, width - 48, cardH, 18);
    ctx.fill();

    const colX = [width * 0.2, width / 2, width * 0.8];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const caption = summary.pointsLabel.toUpperCase();
    const side = (x: number, label: string, pts: number, rec: string, color: string) => {
      ctx.font = '800 14px Inter, Arial, sans-serif';
      const pw = ctx.measureText(label).width + 28;
      ctx.fillStyle = color;
      roundRect(ctx, x - pw / 2, cy0 + 14, pw, 26, 13);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x, cy0 + 28);
      ctx.fillStyle = '#8b96a5';
      ctx.font = '700 13px Inter, Arial, sans-serif';
      ctx.fillText(caption, x, cy0 + 54);
      ctx.fillStyle = color === '#3b82f6' ? '#60a5fa' : '#f472b6';
      ctx.font = '900 54px Inter, Arial, sans-serif';
      ctx.fillText(String(pts), x, cy0 + 88);
      ctx.fillStyle = '#9aa7b8';
      ctx.font = '500 15px Inter, Arial, sans-serif';
      ctx.fillText(rec, x, cy0 + 126);
    };
    side(colX[0], summary.leftLabel, summary.leftPoints, summary.leftRecord, '#3b82f6');
    side(colX[2], summary.rightLabel, summary.rightPoints, summary.rightRecord, '#ec4899');

    // centre: ball icon + played/total
    ctx.strokeStyle = '#7b8798';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(colX[1], cy0 + 68, 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#7b8798';
    ctx.beginPath();
    ctx.arc(colX[1], cy0 + 68, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '600 15px Inter, Arial, sans-serif';
    ctx.fillText(summary.progress, colX[1], cy0 + 102);

    if (summary.verdict) {
      ctx.strokeStyle = '#33414f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(48, cy0 + 144);
      ctx.lineTo(width - 48, cy0 + 144);
      ctx.stroke();
      ctx.fillStyle = '#34d27b';
      ctx.font = '700 17px Inter, Arial, sans-serif';
      ctx.fillText('\u{1F3C6} ' + summary.verdict, width / 2, cy0 + 164);
    }
    ctx.textAlign = 'left';
  }

  const mid = width / 2;
  rows.forEach((r, i) => {
    const y = headH + i * rowH;
    if (i % 2 === 0) {
      ctx.fillStyle = '#212d3d';
      ctx.fillRect(12, y, width - 24, rowH - 4);
    }
    const cy = y + (rowH - 4) / 2;
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 17px Inter, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(r.home, mid - 70, cy - (r.homeClub ? 8 : 0));
    ctx.textAlign = 'left';
    ctx.fillText(r.away, mid + 70, cy - (r.awayClub ? 8 : 0));

    ctx.fillStyle = '#9aa7b8';
    ctx.font = '13px Inter, Arial, sans-serif';
    if (r.homeClub) {
      ctx.textAlign = 'right';
      ctx.fillText(r.homeClub, mid - 70, cy + 11);
    }
    if (r.awayClub) {
      ctx.textAlign = 'left';
      ctx.fillText(r.awayClub, mid + 70, cy + 11);
    }

    ctx.fillStyle = '#34d27b';
    ctx.font = 'bold 20px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(r.score, mid, cy);
  });

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export type ShareResult = 'shared' | 'cancelled' | 'copied' | 'copied-no-group' | 'failed';

/**
 * Share a results image to a Facebook group. A web page can't post into Facebook on the user's
 * behalf, so: on a phone, hand the image to the native share sheet; on a desktop, copy it to the
 * clipboard and (if a group link is known) open that group in a new tab for a Ctrl+V paste.
 */
export async function shareImage(png: Promise<Blob>, title: string, groupUrl: string | null | undefined): Promise<ShareResult> {
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (phone && typeof navigator.share === 'function') {
    try {
      const file = new File([await png], title + '.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    }
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } catch {
    const blob = await png.catch(() => null);
    if (blob) downloadBlob(blob, title + '.png');
    return 'failed';
  }

  if (groupUrl) {
    window.open(groupUrl, '_blank', 'noopener');
    return 'copied';
  }
  return 'copied-no-group';
}

export interface StandingsTableRow {
  pos: number;
  name: string;
  played: string;
  wdl: string;
  gd: string;
  points: string;
}

export interface StandingsTable {
  title: string;
  color: string; // accent for the section title
  head: { name: string; played: string; wdl: string; gd: string; points: string };
  rows: StandingsTableRow[];
}

/** Draws the standings tables (Team A vs B, overall, per team) as a dark, chat-friendly PNG. */
export function renderStandingsPng(title: string, tables: StandingsTable[]): Promise<Blob | null> {
  const width = 1100;
  const rowH = 40;
  const headH = 84;
  const sectionTitleH = 46;
  const colHeadH = 36;
  const gap = 22;
  const height = headH + tables.reduce((h, t) => h + sectionTitleH + colHeadH + t.rows.length * rowH + gap, 0) + 10;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.scale(scale, scale);

  ctx.fillStyle = '#1a2431';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Inter, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, 24, 42);

  const colPlayed = 650;
  const colWdl = 770;
  const colGd = 900;
  const colPts = 1030;
  let y = headH - 14;

  for (const t of tables) {
    ctx.textAlign = 'left';
    ctx.fillStyle = t.color;
    ctx.font = '800 19px Inter, Arial, sans-serif';
    ctx.fillText(t.title.toUpperCase(), 28, y + sectionTitleH / 2);
    y += sectionTitleH;

    ctx.fillStyle = '#212d3d';
    roundRect(ctx, 20, y, width - 40, colHeadH + t.rows.length * rowH, 14);
    ctx.fill();

    ctx.fillStyle = '#7b8798';
    ctx.font = '700 13px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('#', 40, y + colHeadH / 2);
    ctx.fillText(t.head.name, 84, y + colHeadH / 2);
    ctx.textAlign = 'center';
    ctx.fillText(t.head.played, colPlayed, y + colHeadH / 2);
    ctx.fillText(t.head.wdl, colWdl, y + colHeadH / 2);
    ctx.fillText(t.head.gd, colGd, y + colHeadH / 2);
    ctx.fillText(t.head.points, colPts, y + colHeadH / 2);
    y += colHeadH;

    t.rows.forEach((r, i) => {
      const cy = y + i * rowH + rowH / 2;
      if (i === 0) {
        ctx.fillStyle = 'rgba(245, 166, 35, 0.14)';
        ctx.fillRect(20, y + i * rowH, width - 40, rowH);
      } else if (i > 0) {
        ctx.fillStyle = '#2b384a';
        ctx.fillRect(40, y + i * rowH, width - 80, 1);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = i === 0 ? '#f5a623' : '#9aa7b8';
      ctx.font = '800 16px Inter, Arial, sans-serif';
      ctx.fillText(String(r.pos), 40, cy);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 17px Inter, Arial, sans-serif';
      ctx.fillText(r.name, 84, cy);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#c1cad2';
      ctx.font = '500 16px Inter, Arial, sans-serif';
      ctx.fillText(r.played, colPlayed, cy);
      ctx.fillText(r.wdl, colWdl, cy);
      ctx.fillText(r.gd, colGd, cy);
      ctx.fillStyle = '#34d27b';
      ctx.font = '800 20px Inter, Arial, sans-serif';
      ctx.fillText(r.points, colPts, cy);
    });
    y += t.rows.length * rowH + gap;
  }

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export interface RosterMember {
  name: string;
  sub: string;
  /** Football clubs assigned to this member (shown as a third line when present). */
  clubs?: string[];
  avatar: { src: string | null; bg: string; fg: string; initials: string };
}

export interface RosterColumn {
  label: string;
  color: string;
  members: RosterMember[];
}

/** Loads an image for the canvas; null when it can't be read cross-origin (the avatar then falls back to initials). */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

/** Draws the roster (Team A | Team B members with their avatars) as a dark, chat-friendly PNG. */
export async function renderRosterPng(title: string, columns: RosterColumn[]): Promise<Blob | null> {
  const width = 1100;
  const hasClubs = columns.some((c) => c.members.some((m) => (m.clubs?.length ?? 0) > 0));
  const rowH = hasClubs ? 92 : 70;
  const headH = 84;
  const colHeadH = 56;
  const pad = 24;
  const gap = 24;
  const colW = (width - pad * 2 - gap * (columns.length - 1)) / columns.length;
  const maxRows = Math.max(1, ...columns.map((c) => c.members.length));
  const height = headH + colHeadH + maxRows * rowH + 36;

  // Load every avatar picture first (in parallel); failures just fall back to initials.
  const images = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    columns
      .flatMap((c) => c.members)
      .map(async (m) => {
        if (m.avatar.src) images.set(m.avatar.src, await loadImage(m.avatar.src));
      })
  );

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);

  ctx.fillStyle = '#1a2431';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Inter, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, pad, 42);

  columns.forEach((col, ci) => {
    const x = pad + ci * (colW + gap);
    const top = headH - 14;

    // column header pill
    ctx.font = '800 20px Inter, Arial, sans-serif';
    const label = col.label.toUpperCase() + '  ' + col.members.length;
    const pw = ctx.measureText(label).width + 36;
    ctx.fillStyle = col.color;
    roundRect(ctx, x, top, pw, 38, 19);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 18, top + 20);

    col.members.forEach((m, i) => {
      const y = top + colHeadH + i * rowH;
      ctx.fillStyle = '#212d3d';
      roundRect(ctx, x, y, colW, rowH - 8, 14);
      ctx.fill();
      ctx.fillStyle = col.color;
      roundRect(ctx, x, y, 6, rowH - 8, 3);
      ctx.fill();

      const cx = x + 44;
      const cy = y + (rowH - 8) / 2;
      const r = 24;
      const img = m.avatar.src ? images.get(m.avatar.src) : null;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      if (img) {
        const s = Math.max((r * 2) / img.width, (r * 2) / img.height);
        const w = img.width * s;
        const h = img.height * s;
        ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      } else {
        ctx.fillStyle = m.avatar.bg;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = m.avatar.fg;
        ctx.font = '700 17px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(m.avatar.initials, cx, cy + 1);
      }
      ctx.restore();
      ctx.strokeStyle = col.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 19px Inter, Arial, sans-serif';
      const hasMemberClubs = (m.clubs?.length ?? 0) > 0;
      const nameY = hasMemberClubs ? cy - 20 : cy - (m.sub ? 10 : 0);
      ctx.fillText(m.name, x + 84, nameY);
      if (m.sub) {
        ctx.fillStyle = '#9aa7b8';
        ctx.font = '500 15px Inter, Arial, sans-serif';
        ctx.fillText(m.sub, x + 84, hasMemberClubs ? cy + 1 : cy + 13);
      }
      if (hasMemberClubs) {
        const maxW = colW - 84 - 16;
        let text = m.clubs!.join(' \u00B7 ');
        ctx.fillStyle = '#34d27b';
        ctx.font = '600 14px Inter, Arial, sans-serif';
        while (text.length > 3 && ctx.measureText(text).width > maxW) text = text.slice(0, -2);
        if (text !== m.clubs!.join(' \u00B7 ')) text = text.trimEnd() + '\u2026';
        ctx.fillText(text, x + 84, cy + 22);
      }
    });
  });

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export interface H2HSide {
  name: string;
  winRate: string; // "100%"
  leader: boolean; // ahead on wins — gets the crown and the gold ring
  avatar: { src: string | null; bg: string; fg: string; initials: string };
}

export interface H2HMeeting {
  outcome: string; // "T" / "H" / "B" — the badge letter
  color: string; // badge background, by result
  title: string; // tournament name
  sub: string; // "Barcelona vs Chelsea", empty when no clubs were recorded
  score: string; // "1 - 3", from the left player's side
}

/** Two players' all-time record against each other (the `/head-to-head` arena as one image). */
export interface H2HExport {
  left: H2HSide;
  right: H2HSide;
  leftWins: number;
  rightWins: number;
  draws: number;
  winsLabel: string; // "Số trận thắng"
  drawsLabel: string; // "1 trận hoà"
  stats: { value: string; label: string }[];
  form: { outcome: string; color: string }[]; // last meetings, oldest first
  formLabel: string; // "Phong độ"
  meetingsTitle: string;
  meetings: H2HMeeting[];
  hint: string;
}

const SIDE_A = '#38bdf8';
const SIDE_B = '#fb7185';
const GOLD = '#f5a623';

/** Circular avatar — the picture when it loaded, otherwise the initials on their tint. */
function drawAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: { bg: string; fg: string; initials: string },
  img: HTMLImageElement | null,
  cx: number,
  cy: number,
  r: number,
  ring: string
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    const s = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const w = img.width * s;
    const h = img.height * s;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = avatar.bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = avatar.fg;
    ctx.font = '700 ' + Math.round(r * 0.7) + 'px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(avatar.initials, cx, cy + 1);
  }
  ctx.restore();
  ctx.strokeStyle = ring;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
  ctx.stroke();
}

/**
 * An elliptical wash from one corner of the arena — the canvas twin of the page's
 * `radial-gradient(115% 80% at <corner>, rgba(..., 0.3) 0%, transparent 55%)`, which fades out
 * well before the far edge. Drawing it as a circle instead washes the whole panel in one colour.
 */
function cornerGlow(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, rgb: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, 'rgba(' + rgb + ', 0.3)');
  g.addColorStop(0.55, 'rgba(' + rgb + ', 0)');
  g.addColorStop(1, 'rgba(' + rgb + ', 0)');
  ctx.fillStyle = g;
  ctx.fillRect(-rx * 2, -rx * 2, rx * 4, rx * 4);
  ctx.restore();
}

/** Trims text to `maxW` at the current font, with an ellipsis when it had to cut. */
export function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/**
 * Draws the head-to-head record of two players as a dark, chat-friendly PNG — the same arena the
 * `/head-to-head` page shows: both faces, the running score, who has owned the match-up, and
 * every meeting underneath.
 *
 * Kept near the page's own width (which is capped at `max-w-2xl`) and painted from the same
 * colours, so the shared image reads as a screenshot of the page rather than a wider cousin of it.
 */
export async function renderHeadToHeadPng(title: string, h2h: H2HExport): Promise<Blob | null> {
  const width = 820;
  const pad = 24;
  const cardTop = 70;
  const cardH = h2h.stats.length > 0 ? 306 : 180;
  const rowH = h2h.meetings.some((m) => m.sub) ? 60 : 50;
  const sectionTitleH = 46;
  const hintH = 34;
  const meetingsH = h2h.meetings.length > 0 ? sectionTitleH + h2h.meetings.length * rowH + hintH : 0;
  const height = cardTop + cardH + 26 + meetingsH + 20;

  // Load both portraits first (in parallel); failures just fall back to initials.
  const sides = [h2h.left, h2h.right];
  const images = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    sides.map(async (p) => {
      if (p.avatar.src) images.set(p.avatar.src, await loadImage(p.avatar.src));
    })
  );

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);

  // the page's own dark ground
  ctx.fillStyle = '#0f1720';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px Inter, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, pad, 42);

  // the arena: a dark panel washed with each player's colour from their own corner
  const cardW = width - pad * 2;
  ctx.save();
  roundRect(ctx, pad, cardTop, cardW, cardH, 18);
  ctx.clip();
  const base = ctx.createLinearGradient(pad, cardTop, pad + cardW, cardTop + cardH);
  base.addColorStop(0, '#18232f');
  base.addColorStop(1, '#0e1620');
  ctx.fillStyle = base;
  ctx.fillRect(pad, cardTop, cardW, cardH);
  cornerGlow(ctx, pad, cardTop, cardW * 1.15, cardH * 0.8, '56, 189, 248');
  cornerGlow(ctx, pad + cardW, cardTop + cardH, cardW * 1.15, cardH * 0.8, '251, 113, 133');
  // the line the two sides meet on
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(width / 2 + 26, cardTop);
  ctx.lineTo(width / 2 - 26, cardTop + cardH);
  ctx.stroke();
  ctx.restore();

  // the two players
  ctx.textAlign = 'center';
  sides.forEach((p, i) => {
    const x = i === 0 ? width * 0.22 : width * 0.78;
    const accent = i === 0 ? SIDE_A : SIDE_B;
    if (p.leader) {
      ctx.font = '22px Inter, Arial, sans-serif';
      ctx.fillText('\u{1F3C6}', x, cardTop + 18);
    }
    drawAvatar(ctx, p.avatar, p.avatar.src ? images.get(p.avatar.src) ?? null : null, x, cardTop + 86, 52, p.leader ? GOLD : accent);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 20px Inter, Arial, sans-serif';
    ctx.fillText(ellipsize(ctx, p.name, width * 0.26), x, cardTop + 156);
    if (h2h.stats.length > 0) {
      ctx.fillStyle = accent;
      ctx.font = '700 14px Inter, Arial, sans-serif';
      ctx.fillText(p.winRate, x, cardTop + 178);
    }
  });

  // centre: VS and the running score, the leader in gold
  const mid = width / 2;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.font = '900 12px Inter, Arial, sans-serif';
  ctx.fillText('V S', mid, cardTop + 40);
  ctx.font = '900 56px Inter, Arial, sans-serif';
  const dash = '  -  ';
  const left = String(h2h.leftWins);
  const right = String(h2h.rightWins);
  const wl = ctx.measureText(left).width;
  const wd = ctx.measureText(dash).width;
  const x0 = mid - (wl + wd + ctx.measureText(right).width) / 2;
  ctx.textAlign = 'left';
  ctx.fillStyle = h2h.leftWins > h2h.rightWins ? GOLD : '#ffffff';
  ctx.fillText(left, x0, cardTop + 88);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.fillText(dash, x0 + wl, cardTop + 88);
  ctx.fillStyle = h2h.rightWins > h2h.leftWins ? GOLD : '#ffffff';
  ctx.fillText(right, x0 + wl + wd, cardTop + 88);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.fillText(h2h.winsLabel.toUpperCase(), mid, cardTop + 130);

  if (h2h.stats.length > 0) {
    // who has owned this match-up: wins | draws | wins
    const played = h2h.leftWins + h2h.draws + h2h.rightWins || 1;
    const barX = pad + 20;
    const barW = cardW - 40;
    const barY = cardTop + 200;
    ctx.save();
    roundRect(ctx, barX, barY, barW, 10, 5);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(barX, barY, barW, 10);
    const wA = (barW * h2h.leftWins) / played;
    const wD = (barW * h2h.draws) / played;
    ctx.fillStyle = SIDE_A;
    ctx.fillRect(barX, barY, wA, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(barX + wA, barY, wD, 10);
    ctx.fillStyle = SIDE_B;
    ctx.fillRect(barX + wA + wD, barY, barW - wA - wD, 10);
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.font = '700 12px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(String(h2h.leftWins), barX, barY + 26);
    ctx.textAlign = 'center';
    ctx.fillText(h2h.drawsLabel, mid, barY + 26);
    ctx.textAlign = 'right';
    ctx.fillText(String(h2h.rightWins), barX + barW, barY + 26);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad + 20, cardTop + 244);
    ctx.lineTo(width - pad - 20, cardTop + 244);
    ctx.stroke();

    // stats, with the form strip as the last column
    const cols = h2h.stats.length + (h2h.form.length > 0 ? 1 : 0);
    ctx.textAlign = 'center';
    h2h.stats.forEach((st, i) => {
      const sx = pad + (cardW * (i + 0.5)) / cols;
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 22px Inter, Arial, sans-serif';
      ctx.fillText(st.value, sx, cardTop + 268);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.font = '700 12px Inter, Arial, sans-serif';
      ctx.fillText(st.label.toUpperCase(), sx, cardTop + 290);
    });
    if (h2h.form.length > 0) {
      const sx = pad + (cardW * (cols - 0.5)) / cols;
      const chip = 24;
      const gap = 6;
      let fx = sx - (h2h.form.length * chip + (h2h.form.length - 1) * gap) / 2;
      for (const f of h2h.form) {
        ctx.fillStyle = f.color;
        roundRect(ctx, fx, cardTop + 266 - chip / 2, chip, chip, 7);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 12px Inter, Arial, sans-serif';
        ctx.fillText(f.outcome, fx + chip / 2, cardTop + 267);
        fx += chip + gap;
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.font = '700 12px Inter, Arial, sans-serif';
      ctx.fillText(h2h.formLabel.toUpperCase(), sx, cardTop + 290);
    }
  }

  if (h2h.meetings.length > 0) {
    let y = cardTop + cardH + 26;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#aab5c0';
    ctx.font = '800 14px Inter, Arial, sans-serif';
    ctx.fillText(h2h.meetingsTitle.toUpperCase(), pad, y + sectionTitleH / 2);
    y += sectionTitleH;

    h2h.meetings.forEach((m, i) => {
      const top = y + i * rowH;
      const cy = top + (rowH - 8) / 2;
      ctx.fillStyle = '#182430';
      roundRect(ctx, pad, top, cardW, rowH - 8, 12);
      ctx.fill();
      // result stripe down the left edge
      ctx.save();
      roundRect(ctx, pad, top, cardW, rowH - 8, 12);
      ctx.clip();
      ctx.fillStyle = m.color;
      ctx.fillRect(pad, top, 6, rowH - 8);
      ctx.restore();

      ctx.fillStyle = m.color;
      roundRect(ctx, pad + 18, cy - 14, 28, 28, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 13px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m.outcome, pad + 32, cy + 1);

      ctx.textAlign = 'right';
      ctx.font = '800 17px Inter, Arial, sans-serif';
      const scoreW = ctx.measureText(m.score).width;
      ctx.fillStyle = '#223040';
      roundRect(ctx, width - pad - 16 - scoreW - 20, cy - 14, scoreW + 20, 28, 9);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(m.score, width - pad - 26, cy + 1);

      ctx.textAlign = 'left';
      const textX = pad + 60;
      const maxW = width - pad - 26 - scoreW - 34 - textX;
      ctx.font = '700 15px Inter, Arial, sans-serif';
      ctx.fillText(ellipsize(ctx, m.title, maxW), textX, m.sub ? cy - 9 : cy);
      if (m.sub) {
        ctx.fillStyle = '#94a2ae';
        ctx.font = '500 12px Inter, Arial, sans-serif';
        ctx.fillText(ellipsize(ctx, m.sub, maxW), textX, cy + 10);
      }
    });
    y += h2h.meetings.length * rowH;

    if (h2h.hint) {
      ctx.fillStyle = '#94a2ae';
      ctx.font = '500 12px Inter, Arial, sans-serif';
      ctx.fillText(h2h.hint, pad, y + 10);
    }
  }

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/** One finished match in an individual (non team_match) tournament's results image. */
export interface ResultRow {
  home: string; // "Team 3"
  homeSub: string; // the manager, "" when unknown
  away: string;
  awaySub: string;
  score: string; // "4 - 0"
  scoreSub: string; // "(4-3 pen)", "" when not decided on penalties
  winner: 'home' | 'away' | null;
}

/** A round heading ("Vòng 1", "Bảng A · Vòng 2", "Bán kết") and its matches. */
export interface ResultSection {
  title: string;
  rows: ResultRow[];
}

/**
 * Draws the Results / Group stage / Bracket list of an individual tournament as a dark PNG:
 * one heading per round, then one card per match — names + managers either side, score in the
 * middle, the winner in bold white like the on-screen row. Colours follow the dark-mode remap.
 */
export function renderResultSectionsPng(title: string, sections: ResultSection[]): Promise<Blob | null> {
  const width = 1100;
  const pad = 24;
  const titleH = 84;
  const sectionTitleH = 40;
  const cardH = 48;
  const rowH = cardH + 8;
  const height = titleH - 14 + sections.reduce((h, s) => h + sectionTitleH + s.rows.length * rowH, 0) + 16;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.scale(scale, scale);

  ctx.fillStyle = '#0f1720';
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Inter, Arial, sans-serif';
  ctx.fillText(ellipsize(ctx, title, width - pad * 2), pad, 42);

  const mid = width / 2;
  const nameGap = 70; // name edge distance from the centre line, leaves room for the score
  const nameMaxW = mid - nameGap - pad - 16;
  let y = titleH - 14;

  for (const s of sections) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#aab5c0';
    ctx.font = '800 15px Inter, Arial, sans-serif';
    ctx.fillText(ellipsize(ctx, s.title.toUpperCase(), width - pad * 2), pad, y + sectionTitleH / 2);
    y += sectionTitleH;

    for (const r of s.rows) {
      const cy = y + cardH / 2;
      ctx.fillStyle = '#182430';
      roundRect(ctx, pad, y, width - pad * 2, cardH, 12);
      ctx.fill();

      const side = (name: string, sub: string, won: boolean, x: number, align: CanvasTextAlign) => {
        ctx.textAlign = align;
        ctx.fillStyle = won ? '#ffffff' : '#c1cad2';
        ctx.font = (won ? '800' : '500') + ' 17px Inter, Arial, sans-serif';
        ctx.fillText(ellipsize(ctx, name, nameMaxW), x, sub ? cy - 9 : cy);
        if (sub) {
          ctx.fillStyle = '#94a2ae';
          ctx.font = '500 13px Inter, Arial, sans-serif';
          ctx.fillText(ellipsize(ctx, sub, nameMaxW), x, cy + 11);
        }
      };
      side(r.home, r.homeSub, r.winner === 'home', mid - nameGap, 'right');
      side(r.away, r.awaySub, r.winner === 'away', mid + nameGap, 'left');

      ctx.textAlign = 'center';
      ctx.fillStyle = '#63d69a';
      ctx.font = 'bold 20px Inter, Arial, sans-serif';
      ctx.fillText(r.score, mid, r.scoreSub ? cy - 7 : cy);
      if (r.scoreSub) {
        ctx.fillStyle = '#94a2ae';
        ctx.font = '600 11px Inter, Arial, sans-serif';
        ctx.fillText(r.scoreSub, mid, cy + 13);
      }
      y += rowH;
    }
  }

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

// Re-exported so callers needing the group of a team don't import the model twice.
export { teamGroup };
