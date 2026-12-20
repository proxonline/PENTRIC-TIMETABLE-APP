const UNSUPPORTED_COLOR_FN_RE = /(?:oklch|oklab|lch|lab|color-mix|color)\s*\(/i;

const COLOR_STYLE_PROPS: Array<{ js: keyof CSSStyleDeclaration; css: string }> = [
  { js: 'color', css: 'color' },
  { js: 'backgroundColor', css: 'background-color' },
  { js: 'borderTopColor', css: 'border-top-color' },
  { js: 'borderRightColor', css: 'border-right-color' },
  { js: 'borderBottomColor', css: 'border-bottom-color' },
  { js: 'borderLeftColor', css: 'border-left-color' },
  { js: 'outlineColor', css: 'outline-color' },
  { js: 'textDecorationColor', css: 'text-decoration-color' },
  { js: 'fill', css: 'fill' },
  { js: 'stroke', css: 'stroke' },
];

const MAX_CANVAS_AREA = 16_000_000;
const MAX_CANVAS_DIMENSION = 8192;

let cachedColorCtx: CanvasRenderingContext2D | null = null;
const colorCache = new Map<string, string>();

function getColorContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (cachedColorCtx) return cachedColorCtx;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    cachedColorCtx = canvas.getContext('2d', { willReadFrequently: true });
    return cachedColorCtx;
  } catch {
    return null;
  }
}

export function resolveCssColorToRgba(rawColor: string, fallback = 'rgba(0, 0, 0, 0)'): string {
  const trimmed = (rawColor || '').trim();
  if (!trimmed) return fallback;
  if (!UNSUPPORTED_COLOR_FN_RE.test(trimmed)) return trimmed;

  const cached = colorCache.get(trimmed);
  if (cached) return cached;

  const ctx = getColorContext();
  if (!ctx) return fallback;

  try {
    // Use sentinel clear + fill so invalid expressions are detected reliably
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = trimmed;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    const alpha = Math.round((data[3] / 255) * 1000) / 1000;
    const resolved =
      alpha >= 1
        ? `rgb(${data[0]}, ${data[1]}, ${data[2]})`
        : `rgba(${data[0]}, ${data[1]}, ${data[2]}, ${alpha})`;
    colorCache.set(trimmed, resolved);
    return resolved;
  } catch {
    return fallback;
  }
}

/**
 * Replaces unsupported CSS Color 4/5 expressions (oklch, oklab, lch, lab, color-mix, color)
 * with html2canvas-safe rgb()/rgba() values using balanced-parenthesis scanning.
 */
export function sanitizeCssTextForHtml2Canvas(cssText: string, fallback = 'rgba(100, 116, 139, 0.2)'): string {
  if (!cssText || !UNSUPPORTED_COLOR_FN_RE.test(cssText)) {
    return cssText;
  }

  let output = '';
  let idx = 0;

  while (idx < cssText.length) {
    const slice = cssText.slice(idx);
    const match = UNSUPPORTED_COLOR_FN_RE.exec(slice);
    if (!match || match.index === undefined) {
      output += slice;
      break;
    }

    const fnStart = idx + match.index;
    output += cssText.slice(idx, fnStart);

    // Walk forward from opening paren to matching closing paren
    let openParenIdx = fnStart + match[0].length - 1;
    let depth = 0;
    let endIdx = openParenIdx;
    while (endIdx < cssText.length) {
      const ch = cssText[endIdx];
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          endIdx += 1;
          break;
        }
      }
      endIdx += 1;
    }

    const expr = cssText.slice(fnStart, endIdx);
    const resolved = resolveCssColorToRgba(expr, fallback);
    output += UNSUPPORTED_COLOR_FN_RE.test(resolved) ? fallback : resolved;
    idx = endIdx;
  }

  // Strip backdrop-filter rules that can cause blank renders in some mobile WebViews
  return output.replace(/(?:-webkit-)?backdrop-filter\s*:[^;{}]+;?/gi, '');
}

function getSafeScale(width: number, height: number, preferredScale = 2): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  let scale = preferredScale;
  if (safeW * scale > MAX_CANVAS_DIMENSION) {
    scale = Math.min(scale, MAX_CANVAS_DIMENSION / safeW);
  }
  if (safeH * scale > MAX_CANVAS_DIMENSION) {
    scale = Math.min(scale, MAX_CANVAS_DIMENSION / safeH);
  }
  if (safeW * safeH * scale * scale > MAX_CANVAS_AREA) {
    scale = Math.min(scale, Math.sqrt(MAX_CANVAS_AREA / (safeW * safeH)));
  }
  return Math.max(1, Math.min(preferredScale, Number(scale.toFixed(2))));
}

function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return true;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const sampleW = Math.min(32, canvas.width);
    const sampleH = Math.min(32, canvas.height);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function inlineSafeComputedStyles(
  clonedView: Window,
  clonedEl: HTMLElement,
  isDark: boolean
): void {
  const fallbackBg = isDark ? 'rgb(15, 23, 42)' : 'rgb(255, 255, 255)';
  const fallbackText = isDark ? 'rgb(241, 245, 249)' : 'rgb(15, 23, 42)';

  const elements: HTMLElement[] = [
    clonedEl,
    ...Array.from(clonedEl.querySelectorAll<HTMLElement>('*')),
  ];

  // Snapshot computed values first so removing/sanitizing stylesheets won't alter them
  const snapshots: Array<{
    el: HTMLElement;
    props: Array<[string, string]>;
    clearBackdrop: boolean;
    unstick: boolean;
  }> = [];

  for (const el of elements) {
    let cs: CSSStyleDeclaration;
    try {
      cs = clonedView.getComputedStyle(el);
    } catch {
      continue;
    }

    const props: Array<[string, string]> = [];
    for (const p of COLOR_STYLE_PROPS) {
      const val = cs.getPropertyValue(p.css);
      if (val && UNSUPPORTED_COLOR_FN_RE.test(val)) {
        const fb = p.css === 'background-color' ? 'rgba(0, 0, 0, 0)' : p.css === 'color' ? fallbackText : 'rgba(148, 163, 184, 0.35)';
        props.push([p.css, resolveCssColorToRgba(val, fb)]);
      }
    }

    const bgImg = cs.getPropertyValue('background-image');
    if (bgImg && bgImg !== 'none' && UNSUPPORTED_COLOR_FN_RE.test(bgImg)) {
      const sanitizedBg = sanitizeCssTextForHtml2Canvas(bgImg, fallbackBg);
      if (UNSUPPORTED_COLOR_FN_RE.test(sanitizedBg)) {
        props.push(['background-image', 'none']);
      } else {
        props.push(['background-image', sanitizedBg]);
      }
    }

    const boxShadow = cs.getPropertyValue('box-shadow');
    if (boxShadow && boxShadow !== 'none' && UNSUPPORTED_COLOR_FN_RE.test(boxShadow)) {
      props.push(['box-shadow', 'none']);
    }

    const clearBackdrop =
      Boolean(cs.getPropertyValue('backdrop-filter') && cs.getPropertyValue('backdrop-filter') !== 'none') ||
      Boolean(cs.getPropertyValue('-webkit-backdrop-filter') && cs.getPropertyValue('-webkit-backdrop-filter') !== 'none');

    const unstick = cs.position === 'sticky';

    if (props.length > 0 || clearBackdrop || unstick) {
      snapshots.push({ el, props, clearBackdrop, unstick });
    }
  }

  for (const snap of snapshots) {
    for (const [cssProp, val] of snap.props) {
      snap.el.style.setProperty(cssProp, val, 'important');
    }
    if (snap.clearBackdrop) {
      snap.el.style.setProperty('backdrop-filter', 'none', 'important');
      snap.el.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
    }
    if (snap.unstick) {
      snap.el.style.setProperty('position', 'static', 'important');
    }
  }
}

function expandScrollableContainers(clonedEl: HTMLElement, targetWidth: number, isDark: boolean): void {
  const bgColor = isDark ? '#0f172a' : '#ffffff';
  clonedEl.style.setProperty('overflow', 'visible', 'important');
  clonedEl.style.setProperty('overflow-x', 'visible', 'important');
  clonedEl.style.setProperty('max-width', 'none', 'important');
  clonedEl.style.setProperty('box-sizing', 'border-box', 'important');
  clonedEl.style.setProperty('width', `${targetWidth}px`, 'important');
  clonedEl.style.setProperty('background-color', bgColor, 'important');

  // Remove interactive/manual lock indicators marked for clean export
  clonedEl.querySelectorAll('[data-export-hide="true"]').forEach((node) => node.remove());

  const view = clonedEl.ownerDocument?.defaultView;
  let horizInset = 64;
  if (view) {
    try {
      const cs = view.getComputedStyle(clonedEl);
      horizInset =
        (parseFloat(cs.paddingLeft) || 0) +
        (parseFloat(cs.paddingRight) || 0) +
        (parseFloat(cs.borderLeftWidth) || 0) +
        (parseFloat(cs.borderRightWidth) || 0);
    } catch {}
  }
  const innerWidth = Math.max(880, targetWidth - Math.ceil(horizInset) - 4);

  const wrappers = Array.from(clonedEl.querySelectorAll<HTMLElement>('*'));
  for (const el of wrappers) {
    const className = typeof el.className === 'string' ? el.className : '';
    if (
      className.includes('overflow-x-auto') ||
      className.includes('overflow-auto') ||
      el.style.overflowX === 'auto'
    ) {
      el.style.setProperty('overflow', 'visible', 'important');
      el.style.setProperty('overflow-x', 'visible', 'important');
      el.style.setProperty('max-width', 'none', 'important');
    }
    if (className.includes('truncate')) {
      el.style.setProperty('overflow', 'visible', 'important');
      el.style.setProperty('text-overflow', 'clip', 'important');
      el.style.setProperty('white-space', 'normal', 'important');
      el.style.setProperty('line-height', '1.35', 'important');
    }
    if (el.tagName === 'TABLE') {
      el.style.setProperty('width', '100%', 'important');
      el.style.setProperty('max-width', `${innerWidth}px`, 'important');
      el.style.setProperty('table-layout', 'fixed', 'important');
    }
  }
}

function sanitizeDocumentStylesheets(clonedDoc: Document): void {
  // Rewrite inline <style> blocks containing unsupported Tailwind v4 color functions
  const styleTags = Array.from(clonedDoc.querySelectorAll('style'));
  for (const styleTag of styleTags) {
    const raw = styleTag.textContent || '';
    if (UNSUPPORTED_COLOR_FN_RE.test(raw) || /backdrop-filter/i.test(raw)) {
      styleTag.textContent = sanitizeCssTextForHtml2Canvas(raw);
    }
  }

  // Copy accessible external stylesheets into sanitized inline <style> tags so html2canvas doesn't parse raw oklch()
  const linkTags = Array.from(clonedDoc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  for (const link of linkTags) {
    try {
      const sheet = link.sheet;
      if (!sheet || !sheet.cssRules) continue;
      let combined = '';
      for (let i = 0; i < sheet.cssRules.length; i++) {
        combined += `${sheet.cssRules[i].cssText}\n`;
      }
      if (UNSUPPORTED_COLOR_FN_RE.test(combined)) {
        const replacement = clonedDoc.createElement('style');
        replacement.textContent = sanitizeCssTextForHtml2Canvas(combined);
        link.parentNode?.insertBefore(replacement, link);
        link.parentNode?.removeChild(link);
      }
    } catch {
      // Cross-origin stylesheet cannot be inspected; html2canvas uses useCORS / skips unreadable rules
    }
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length >= maxLines - 1) {
        current = word;
        break;
      }
      current = word;
    }
  }
  if (current) {
    let tail = current;
    if (ctx.measureText(tail).width > maxWidth) {
      while (tail.length > 1 && ctx.measureText(`${tail}…`).width > maxWidth) {
        tail = tail.slice(0, -1);
      }
      tail = `${tail}…`;
    }
    lines.push(tail);
  }
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function parseColorSafe(raw: string | undefined | null, fallback: string): string {
  if (!raw) return fallback;
  const resolved = resolveCssColorToRgba(raw, fallback);
  if (!resolved || resolved === 'transparent' || /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)/.test(resolved)) {
    return fallback;
  }
  return resolved;
}

interface ParsedCellBadge {
  text: string;
  bg: string;
  color: string;
}

interface ParsedExportCell {
  isBreak: boolean;
  isEmpty: boolean;
  cardBg: string;
  cardBorder: string;
  textColor: string;
  secondaryColor: string;
  badges: ParsedCellBadge[];
  primary: string;
  secondaryLines: string[];
}

interface ParsedHeaderCell {
  title: string;
  sub: string;
  isBreak: boolean;
}

function collectElementTextLines(root: HTMLElement, out: string[] = []): string[] {
  const children = Array.from(root.children) as HTMLElement[];
  if (children.length === 0) {
    const t = (root.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
    return out;
  }
  for (const child of children) {
    const tag = child.tagName;
    if (tag === 'SVG' || tag === 'svg') continue;
    if (child.children.length === 0) {
      const t = (child.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    } else {
      collectElementTextLines(child, out);
    }
  }
  return out;
}

function parseHeaderCell(th: HTMLElement): ParsedHeaderCell {
  const clone = th.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-export-hide="true"]').forEach((n) => n.remove());
  const rawLines = collectElementTextLines(clone);
  const full = rawLines.join(' ');
  const isBreak = /break|lunch/i.test(full);
  if (rawLines.length >= 2) {
    return {
      title: rawLines[0],
      sub: rawLines.slice(1).join(' '),
      isBreak,
    };
  }
  const timeMatch = full.match(/^(.+?)\s+(\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}|\d+\s*MIN)$/i);
  if (timeMatch) {
    return { title: timeMatch[1].trim(), sub: timeMatch[2].trim(), isBreak };
  }
  return { title: full, sub: '', isBreak };
}

function parseBodyCell(
  td: HTMLElement,
  colIdx: number,
  isBreak: boolean,
  isDark: boolean,
  view: Window | null
): ParsedExportCell {
  const defaultCardBg = isDark ? '#141d31' : '#f8fafc';
  const defaultBorder = isDark ? '#334155' : '#e2e8f0';
  const defaultText = isDark ? '#f1f5f9' : '#0f172a';
  const defaultSecondary = isDark ? '#cbd5e1' : '#475569';

  const cardEl = td.querySelector(':scope > div') as HTMLElement | null;
  let cardBg = defaultCardBg;
  let cardBorder = defaultBorder;
  let textColor = defaultText;

  if (view && cardEl) {
    try {
      const cs = view.getComputedStyle(cardEl);
      cardBg = parseColorSafe(cs.backgroundColor, defaultCardBg);
      cardBorder = parseColorSafe(cs.borderTopColor || cs.borderColor, defaultBorder);
      textColor = parseColorSafe(cs.color, defaultText);
    } catch {}
  }

  if (colIdx === 0) {
    return {
      isBreak: false,
      isEmpty: false,
      cardBg: isDark ? '#0f172a' : '#f1f5f9',
      cardBorder: defaultBorder,
      textColor: defaultText,
      secondaryColor: defaultSecondary,
      badges: [],
      primary: ((td.textContent || '').replace(/\s+/g, ' ').trim() || '').toUpperCase(),
      secondaryLines: [],
    };
  }

  if (isBreak) {
    return {
      isBreak: true,
      isEmpty: false,
      cardBg: isDark ? '#271a07' : '#fffbeb',
      cardBorder: defaultBorder,
      textColor: isDark ? '#fcd34d' : '#b45309',
      secondaryColor: defaultSecondary,
      badges: [],
      primary: (td.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase() || 'BREAK',
      secondaryLines: [],
    };
  }

  const clone = (cardEl || td).cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-export-hide="true"]').forEach((n) => n.remove());

  // Extract badge pills (2X, JAMB, JAMB • Shared, View, substitute today, clash tags) from live DOM
  const badges: ParsedCellBadge[] = [];
  const badgeNodes = Array.from(clone.querySelectorAll<HTMLElement>('span, div')).filter((el) => {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!t || el.children.length > 1) return false;
    return /^(2X|JAMB(?:\s*[•·]\s*Shared)?|View|INTERCLASH|EXTRA CLASH|INTER \+ EXTRA|substitute today)$/i.test(t);
  });

  // Match live badge colors from original element when possible
  const origBadgeNodes = cardEl
    ? Array.from(cardEl.querySelectorAll<HTMLElement>('span, div')).filter((el) => {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!t || el.children.length > 1) return false;
        return /^(2X|JAMB(?:\s*[•·]\s*Shared)?|View|INTERCLASH|EXTRA CLASH|INTER \+ EXTRA|substitute today)$/i.test(t);
      })
    : [];

  badgeNodes.forEach((node, idx) => {
    const label = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (!label) return;
    let bg = /jamb/i.test(label) ? '#4f46e5' : /shared/i.test(label) ? '#7c3aed' : /2x/i.test(label) ? '#2563eb' : /sub/i.test(label) ? '#d97706' : '#e11d48';
    let color = '#ffffff';
    if (view && origBadgeNodes[idx]) {
      try {
        const bcs = view.getComputedStyle(origBadgeNodes[idx]);
        bg = parseColorSafe(bcs.backgroundColor, bg);
        color = parseColorSafe(bcs.color, color);
      } catch {}
    }
    badges.push({ text: label, bg, color });
    node.remove();
  });

  // Extract remaining meaningful lines (subject name first, then teacher/class/room/Non-Teaching)
  const rawLines: string[] = [];
  const collectTextLines = (root: HTMLElement) => {
    const children = Array.from(root.children) as HTMLElement[];
    if (children.length === 0) {
      const t = (root.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) rawLines.push(t);
      return;
    }
    for (const child of children) {
      const tag = child.tagName;
      if (tag === 'SVG' || tag === 'svg') continue;
      if (child.children.length === 0) {
        const t = (child.textContent || '').replace(/\s+/g, ' ').trim();
        if (t) rawLines.push(t);
      } else {
        collectTextLines(child);
      }
    }
  };
  collectTextLines(clone);

  const lines = rawLines.filter((l) => l && l !== '—' && l !== '-');
  if (lines.length === 0) {
    return {
      isBreak: false,
      isEmpty: true,
      cardBg: defaultCardBg,
      cardBorder: isDark ? '#334155' : '#e2e8f0',
      textColor: isDark ? '#64748b' : '#94a3b8',
      secondaryColor: defaultSecondary,
      badges: [],
      primary: '—',
      secondaryLines: [],
    };
  }

  return {
    isBreak: false,
    isEmpty: false,
    cardBg,
    cardBorder,
    textColor,
    secondaryColor: parseColorSafe(cardEl && view ? view.getComputedStyle(cardEl).color : undefined, defaultSecondary),
    badges,
    primary: lines[0],
    secondaryLines: lines.slice(1, 4),
  };
}

/**
 * Pure Canvas2D high-DPI timetable renderer that reads the live table structure and
 * computed subject colors directly from the DOM. Produces crisp, unclipped PNGs across
 * desktop, iOS Safari, and Android Chrome with zero html2canvas text-slicing bugs.
 */
function renderTableToCanvasFallback(
  rootEl: HTMLElement,
  opts: { title?: string; subtitle?: string; isDark?: boolean }
): HTMLCanvasElement {
  const table = rootEl.querySelector('table');
  const isDark = Boolean(opts.isDark);
  const view = typeof window !== 'undefined' ? window : null;

  const pageBg = isDark ? '#0f172a' : '#ffffff';
  const outerBorder = isDark ? '#1e293b' : '#e2e8f0';
  const gridLine = isDark ? '#1e293b' : '#e2e8f0';
  const headerRowBg = isDark ? '#0a192c' : '#f8fafc';
  const dayHeaderBg = isDark ? '#0d1f36' : '#f1f5f9';
  const breakHeaderBg = isDark ? '#1f160a' : '#fffbeb';
  const breakHeaderText = isDark ? '#fcd34d' : '#b45309';
  const titleColor = isDark ? '#f8fafc' : '#0f172a';
  const subtitleColor = isDark ? '#94a3b8' : '#64748b';

  const thEls = table ? Array.from(table.querySelectorAll<HTMLElement>('thead tr th')) : [];
  const headers: ParsedHeaderCell[] = thEls.map(parseHeaderCell);
  const trEls = table ? Array.from(table.querySelectorAll<HTMLElement>('tbody tr')) : [];
  const bodyRows: ParsedExportCell[][] = trEls.map((tr) =>
    Array.from(tr.querySelectorAll<HTMLElement>('td')).map((td, cIdx) =>
      parseBodyCell(td, cIdx, Boolean(headers[cIdx]?.isBreak), isDark, view)
    )
  );

  const fontStack = '"Plus Jakarta Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const monoStack = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  const colCount = Math.max(headers.length, bodyRows[0]?.length || 1, 1);
  const outerPad = 32;
  const cardPadX = 28;
  const cardPadY = 26;
  const headerBarH = 66;
  const colHeaderH = 58;
  const dayColW = 78;
  const breakColW = 76;
  const periodColW = 132;

  const colWidths: number[] = [];
  let tableW = 0;
  for (let c = 0; c < colCount; c++) {
    const w = c === 0 ? dayColW : headers[c]?.isBreak ? breakColW : periodColW;
    colWidths.push(w);
    tableW += w;
  }

  // Ensure comfortable width for title header too
  const contentW = Math.max(tableW, 1080);
  if (contentW > tableW && colCount > 1) {
    const extra = contentW - tableW;
    const growCols = colWidths.filter((_, i) => i > 0 && !headers[i]?.isBreak).length || colCount - 1;
    const perCol = Math.floor(extra / growCols);
    let rem = extra - perCol * growCols;
    for (let c = 1; c < colCount; c++) {
      if (!headers[c]?.isBreak || growCols === colCount - 1) {
        colWidths[c] += perCol + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
      }
    }
    tableW = colWidths.reduce((a, b) => a + b, 0);
  }

  // Measurement context for accurate dynamic row heights (prevents any vertical clipping)
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  const cellPadInnerX = 8;
  const cellGapY = 6;
  const minRowH = 90;

  const rowLayouts: Array<{
    rowH: number;
    cells: Array<{
      pLines: string[];
      sLines: string[];
    }>;
  }> = bodyRows.map((row) => {
    let maxNeededH = minRowH;
    const cellLayouts = row.map((cell, c) => {
      if (!mctx || c === 0 || cell.isBreak || cell.isEmpty) {
        return { pLines: [cell.primary], sLines: [] };
      }
      const maxTextW = Math.max(40, colWidths[c] - cellPadInnerX * 2 - 14);
      mctx.font = `700 12px ${fontStack}`;
      const pLines = wrapCanvasText(mctx, cell.primary, maxTextW, 3);
      mctx.font = `600 10.5px ${monoStack}`;
      const sLines: string[] = [];
      for (const sl of cell.secondaryLines) {
        const wrapped = wrapCanvasText(mctx, sl, maxTextW, 2);
        sLines.push(...wrapped);
      }
      const badgeH = cell.badges.length > 0 ? 20 : 0;
      const needed = 18 + badgeH + pLines.length * 16 + (sLines.length > 0 ? 4 + sLines.length * 14 : 0) + 12;
      if (needed > maxNeededH) maxNeededH = needed;
      return { pLines, sLines };
    });
    return { rowH: maxNeededH, cells: cellLayouts };
  });

  const totalTableH = colHeaderH + rowLayouts.reduce((sum, r) => sum + r.rowH, 0);
  const cardW = tableW + cardPadX * 2;
  const cardH = headerBarH + totalTableH + cardPadY * 2;
  const totalW = cardW + outerPad * 2;
  const totalH = cardH + outerPad * 2;

  const canvas = document.createElement('canvas');
  const scale = getSafeScale(totalW, totalH, 2);
  canvas.width = Math.round(totalW * scale);
  canvas.height = Math.round(totalH * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(scale, scale);

  // Outer canvas backdrop
  ctx.fillStyle = isDark ? '#060a15' : '#f1f5f9';
  ctx.fillRect(0, 0, totalW, totalH);

  // Main rounded card
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 18);
  ctx.fillStyle = pageBg;
  ctx.fill();
  ctx.strokeStyle = outerBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header title bar
  const title =
    opts.title ||
    rootEl.querySelector('h1, h2, h3')?.textContent?.trim() ||
    'Timetable Schedule';
  const subtitle =
    opts.subtitle ||
    rootEl.querySelector('p')?.textContent?.trim() ||
    `Saved on ${new Date().toLocaleDateString()}`;

  const contentX = outerPad + cardPadX;
  const headerY = outerPad + cardPadY;

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = titleColor;
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillText(title, contentX, headerY + 2);

  ctx.fillStyle = subtitleColor;
  ctx.font = `600 13px ${fontStack}`;
  ctx.fillText(subtitle, contentX, headerY + 32);

  // Right-aligned date
  ctx.textAlign = 'right';
  ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
  ctx.font = `700 10px ${fontStack}`;
  ctx.fillText('LAST UPDATED', contentX + tableW, headerY + 8);
  ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
  ctx.font = `600 13px ${monoStack}`;
  ctx.fillText(new Date().toLocaleDateString(), contentX + tableW, headerY + 26);

  // Header divider
  const dividerY = headerY + headerBarH - 12;
  ctx.strokeStyle = gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(contentX, dividerY);
  ctx.lineTo(contentX + tableW, dividerY);
  ctx.stroke();

  // Rounded clipped table frame
  const tableTop = headerY + headerBarH;
  ctx.save();
  drawRoundedRect(ctx, contentX, tableTop, tableW, totalTableH, 12);
  ctx.clip();

  // Column header row
  let x = contentX;
  for (let c = 0; c < colCount; c++) {
    const w = colWidths[c];
    const hCell = headers[c] || { title: c === 0 ? 'DAY' : `P${c}`, sub: '', isBreak: false };
    ctx.fillStyle = c === 0 ? dayHeaderBg : hCell.isBreak ? breakHeaderBg : headerRowBg;
    ctx.fillRect(x, tableTop, w, colHeaderH);

    // Header cell border
    ctx.strokeStyle = gridLine;
    ctx.lineWidth = 1;
    if (c < colCount - 1) {
      ctx.beginPath();
      ctx.moveTo(x + w, tableTop);
      ctx.lineTo(x + w, tableTop + colHeaderH);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x, tableTop + colHeaderH);
    ctx.lineTo(x + w, tableTop + colHeaderH);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (hCell.isBreak) {
      ctx.fillStyle = breakHeaderText;
      ctx.font = `800 10px ${fontStack}`;
      const bLines = wrapCanvasText(ctx, hCell.title.toUpperCase(), w - 10, 2);
      const totalLines = bLines.length + (hCell.sub ? 1 : 0);
      let idx = 0;
      for (const bl of bLines) {
        const ly = tableTop + colHeaderH / 2 + (idx - (totalLines - 1) / 2) * 13;
        ctx.fillText(bl, x + w / 2, ly);
        idx += 1;
      }
      if (hCell.sub) {
        ctx.font = `700 9.5px ${monoStack}`;
        ctx.fillText(hCell.sub.toUpperCase(), x + w / 2, tableTop + colHeaderH / 2 + (idx - (totalLines - 1) / 2) * 13);
      }
    } else {
      ctx.fillStyle = titleColor;
      ctx.font = `800 12px ${fontStack}`;
      if (hCell.sub) {
        ctx.fillText(hCell.title.toUpperCase(), x + w / 2, tableTop + colHeaderH / 2 - 9);
        ctx.fillStyle = subtitleColor;
        ctx.font = `600 10px ${monoStack}`;
        ctx.fillText(hCell.sub, x + w / 2, tableTop + colHeaderH / 2 + 10);
      } else {
        ctx.fillText(hCell.title.toUpperCase(), x + w / 2, tableTop + colHeaderH / 2);
      }
    }
    x += w;
  }

  // Body rows
  let y = tableTop + colHeaderH;
  bodyRows.forEach((row, rIdx) => {
    const { rowH, cells } = rowLayouts[rIdx];
    const isLastRow = rIdx === bodyRows.length - 1;
    x = contentX;

    row.forEach((cell, c) => {
      const w = colWidths[c];
      const layout = cells[c];

      // Cell background
      if (c === 0) {
        ctx.fillStyle = isDark ? '#0d1f36' : '#f8fafc';
        ctx.fillRect(x, y, w, rowH);
      } else if (cell.isBreak) {
        ctx.fillStyle = isDark ? '#1a1510' : '#fffbeb';
        ctx.fillRect(x, y, w, rowH);
      } else {
        ctx.fillStyle = pageBg;
        ctx.fillRect(x, y, w, rowH);
      }

      // Cell gridlines
      ctx.strokeStyle = gridLine;
      ctx.lineWidth = 1;
      if (c < colCount - 1) {
        ctx.beginPath();
        ctx.moveTo(x + w, y);
        ctx.lineTo(x + w, y + rowH);
        ctx.stroke();
      }
      if (!isLastRow) {
        ctx.beginPath();
        ctx.moveTo(x, y + rowH);
        ctx.lineTo(x + w, y + rowH);
        ctx.stroke();
      }

      if (c === 0) {
        ctx.fillStyle = titleColor;
        ctx.font = `800 12px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cell.primary, x + w / 2, y + rowH / 2);
      } else if (cell.isBreak) {
        ctx.fillStyle = breakHeaderText;
        ctx.font = `800 10px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cell.primary, x + w / 2, y + rowH / 2);
      } else if (cell.isEmpty) {
        const innerX = x + 6;
        const innerY = y + cellGapY;
        const innerW = w - 12;
        const innerH = rowH - cellGapY * 2;
        drawRoundedRect(ctx, innerX, innerY, innerW, innerH, 8);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.28)' : '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = cell.textColor;
        ctx.font = `600 12px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('—', x + w / 2, y + rowH / 2);
      } else {
        const innerX = x + 6;
        const innerY = y + cellGapY;
        const innerW = w - 12;
        const innerH = rowH - cellGapY * 2;
        drawRoundedRect(ctx, innerX, innerY, innerW, innerH, 8);
        ctx.fillStyle = cell.cardBg;
        ctx.fill();
        ctx.strokeStyle = cell.cardBorder;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Draw badges centered cleanly at the top inside the card
        let contentTop = innerY + 10;
        if (cell.badges.length > 0) {
          ctx.font = `800 8.5px ${fontStack}`;
          const badgeItems = cell.badges.slice(0, 2).map((b) => {
            const label = b.text.toUpperCase();
            const tw = ctx.measureText(label).width;
            return { ...b, label, bw: tw + 10 };
          });
          const gap = 4;
          const totalBW = badgeItems.reduce((acc, b) => acc + b.bw, 0) + gap * (badgeItems.length - 1);
          let bx = x + w / 2 - totalBW / 2;
          for (const b of badgeItems) {
            drawRoundedRect(ctx, bx, contentTop, b.bw, 15, 4);
            ctx.fillStyle = b.bg;
            ctx.fill();
            ctx.fillStyle = b.color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(b.label, bx + b.bw / 2, contentTop + 7.5);
            bx += b.bw + gap;
          }
          contentTop += 19;
        }

        const availBottom = innerY + innerH - 8;
        const pLineH = 16;
        const sLineH = 14;
        const textBlockH =
          layout.pLines.length * pLineH +
          (layout.sLines.length > 0 ? 4 + layout.sLines.length * sLineH : 0);
        let ty = Math.max(contentTop, contentTop + (availBottom - contentTop - textBlockH) / 2);

        // Primary subject title
        ctx.fillStyle = cell.textColor;
        ctx.font = `700 12px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const pl of layout.pLines) {
          ctx.fillText(pl, x + w / 2, ty);
          ty += pLineH;
        }

        // Secondary lines (teacher / class / room / Non-Teaching)
        if (layout.sLines.length > 0) {
          ty += 4;
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = cell.secondaryColor;
          ctx.font = `600 10.5px ${monoStack}`;
          for (const sl of layout.sLines) {
            ctx.fillText(sl, x + w / 2, ty);
            ty += sLineH;
          }
          ctx.globalAlpha = 1;
        }
      }
      x += w;
    });
    y += rowH;
  });

  ctx.restore();

  // Outer border on top of clipped table corners
  drawRoundedRect(ctx, contentX, tableTop, tableW, totalTableH, 12);
  ctx.strokeStyle = outerBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

async function downloadCanvasAsPng(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const safeName = filename.toLowerCase().endsWith('.png') ? filename : `${filename}.png`;

  const triggerHrefDownload = (href: string, revokeAfterMs?: number) => {
    const link = document.createElement('a');
    link.download = safeName;
    link.href = href;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      try {
        if (link.parentNode) link.parentNode.removeChild(link);
      } catch {}
    }, 250);
    if (revokeAfterMs) {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(href);
        } catch {}
      }, revokeAfterMs);
    }
  };

  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((result) => resolve(result), 'image/png');
      } catch {
        resolve(null);
      }
    });
    if (blob && blob.size > 0) {
      const url = URL.createObjectURL(blob);
      triggerHrefDownload(url, 10000);
      return;
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  triggerHrefDownload(dataUrl);
}

export interface ExportTimetableImageOptions {
  element: HTMLElement;
  filename: string;
  html2canvasFn: typeof import('html2canvas').default;
  title?: string;
  subtitle?: string;
  isDark?: boolean;
}

/**
 * Exports a timetable DOM container to a high-DPI PNG across desktop, iOS, and Android.
 * Sanitizes Tailwind v4 oklch()/oklab()/color-mix() colors inside html2canvas's clone,
 * expands horizontally scrolled tables so no periods are cut off, and automatically falls
 * back to native Canvas2D rendering if html2canvas fails on any browser.
 */
export async function exportTimetableElementAsPng(
  options: ExportTimetableImageOptions
): Promise<{ success: true; usedFallback: boolean }> {
  const { element, filename, html2canvasFn, title, subtitle, isDark } = options;
  const resolvedDark =
    typeof isDark === 'boolean'
      ? isDark
      : typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  const tableEl = element.querySelector('table');
  const captureWidth = Math.max(
    element.scrollWidth || 0,
    tableEl?.scrollWidth || 0,
    element.getBoundingClientRect().width || 0,
    1024
  );
  const captureHeight = Math.max(
    element.scrollHeight || 0,
    element.getBoundingClientRect().height || 0,
    360
  );
  const scale = getSafeScale(captureWidth, captureHeight, 2);
  const backgroundColor = resolvedDark ? '#0f172a' : '#ffffff';

  let canvas: HTMLCanvasElement | null = null;
  let usedFallback = false;

  // For timetable <table> views, prefer the native Canvas2D renderer for 100% crisp,
  // unclipped typography, exact subject colors, and full P8 margin on every browser & device.
  if (tableEl) {
    try {
      const rendered = renderTableToCanvasFallback(element, {
        title,
        subtitle,
        isDark: resolvedDark,
      });
      if (!isCanvasBlank(rendered)) {
        canvas = rendered;
        usedFallback = true;
      }
    } catch {
      canvas = null;
    }
  }

  if (!canvas) {
    try {
      canvas = await html2canvasFn(element, {
        scale,
        backgroundColor,
        useCORS: true,
        allowTaint: false,
        logging: false,
        foreignObjectRendering: false,
        width: Math.ceil(captureWidth),
        height: Math.ceil(captureHeight),
        windowWidth: Math.max(Math.ceil(captureWidth) + 80, window.innerWidth || 1280),
        scrollX: 0,
        scrollY: 0,
        onclone: (clonedDoc, clonedEl) => {
          const clonedView = clonedDoc.defaultView || window;
          expandScrollableContainers(clonedEl, Math.ceil(captureWidth), resolvedDark);
          inlineSafeComputedStyles(clonedView, clonedEl, resolvedDark);
          sanitizeDocumentStylesheets(clonedDoc);
        },
      });
      if (isCanvasBlank(canvas)) {
        canvas = null;
      }
    } catch {
      canvas = null;
    }
  }

  if (!canvas) {
    usedFallback = true;
    canvas = renderTableToCanvasFallback(element, {
      title,
      subtitle,
      isDark: resolvedDark,
    });
  }

  await downloadCanvasAsPng(canvas, filename);
  return { success: true, usedFallback };
}
