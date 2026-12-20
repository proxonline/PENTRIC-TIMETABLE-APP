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
  clonedEl.style.setProperty('width', `${targetWidth}px`, 'important');
  clonedEl.style.setProperty('background-color', bgColor, 'important');

  // Remove interactive/manual lock indicators marked for clean export
  clonedEl.querySelectorAll('[data-export-hide="true"]').forEach((node) => node.remove());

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
    if (el.tagName === 'TABLE') {
      el.style.setProperty('width', '100%', 'important');
      el.style.setProperty('min-width', `${Math.max(960, targetWidth - 32)}px`, 'important');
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

/**
 * Pure Canvas2D timetable renderer used as a guaranteed fallback whenever
 * DOM screenshot capture fails on a device/browser/WebView.
 */
function renderTableToCanvasFallback(
  rootEl: HTMLElement,
  opts: { title?: string; subtitle?: string; isDark?: boolean }
): HTMLCanvasElement {
  const table = rootEl.querySelector('table');
  const isDark = Boolean(opts.isDark);
  const bg = isDark ? '#0f172a' : '#ffffff';
  const headerBg = isDark ? '#1e293b' : '#0f172a';
  const headerText = '#ffffff';
  const subHeaderText = isDark ? '#94a3b8' : '#cbd5e1';
  const border = isDark ? '#334155' : '#cbd5e1';
  const cellBg = isDark ? '#1e293b' : '#f8fafc';
  const breakBg = isDark ? '#451a03' : '#fef3c7';
  const breakText = isDark ? '#fcd34d' : '#92400e';
  const dayBg = isDark ? '#1e293b' : '#f1f5f9';
  const textPrimary = isDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isDark ? '#cbd5e1' : '#475569';

  const headerCells = table
    ? Array.from(table.querySelectorAll('thead tr th')).map((th) =>
        (th.textContent || '').replace(/\s+/g, ' ').trim()
      )
    : [];
  const bodyRows = table
    ? Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.querySelectorAll('td')).map((td) => {
          const clone = td.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('[data-export-hide="true"]').forEach((n) => n.remove());
          return (clone.innerText || clone.textContent || '')
            .split('\n')
            .map((line) => line.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        })
      )
    : [];

  const colCount = Math.max(headerCells.length, bodyRows[0]?.length || 1, 1);
  const padding = 28;
  const titleBarH = 74;
  const colHeaderH = 54;
  const rowH = 82;
  const dayColW = 104;
  const dataColW = Math.max(122, Math.min(160, Math.floor(1240 / Math.max(1, colCount - 1))));
  const totalW = padding * 2 + dayColW + dataColW * Math.max(0, colCount - 1);
  const totalH = padding * 2 + titleBarH + colHeaderH + Math.max(1, bodyRows.length) * rowH + 28;

  const canvas = document.createElement('canvas');
  const scale = getSafeScale(totalW, totalH, 2);
  canvas.width = Math.round(totalW * scale);
  canvas.height = Math.round(totalH * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, totalW, totalH);

  // Header bar
  const title =
    opts.title ||
    rootEl.querySelector('h1, h2, h3')?.textContent?.trim() ||
    'Timetable Schedule';
  const subtitle =
    opts.subtitle ||
    rootEl.querySelector('p')?.textContent?.trim() ||
    `Saved on ${new Date().toLocaleDateString()}`;

  ctx.fillStyle = headerBg;
  ctx.fillRect(padding, padding, totalW - padding * 2, titleBarH);
  ctx.fillStyle = headerText;
  ctx.font = 'bold 22px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(title, padding + 20, padding + 27);
  ctx.fillStyle = subHeaderText;
  ctx.font = '500 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(subtitle, padding + 20, padding + 53);

  const tableTop = padding + titleBarH;

  // Column headers
  let x = padding;
  for (let c = 0; c < colCount; c++) {
    const w = c === 0 ? dayColW : dataColW;
    const label = headerCells[c] || (c === 0 ? 'DAY' : `P${c}`);
    const isBreak = /break|lunch/i.test(label);
    ctx.fillStyle = isBreak ? breakBg : isDark ? '#0f172a' : '#e2e8f0';
    ctx.fillRect(x, tableTop, w, colHeaderH);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, tableTop, w, colHeaderH);

    ctx.fillStyle = isBreak ? breakText : textPrimary;
    ctx.font = 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    const lines = wrapCanvasText(ctx, label, w - 12, 2);
    lines.forEach((line, i) => {
      const y = tableTop + colHeaderH / 2 + (i - (lines.length - 1) / 2) * 14;
      ctx.fillText(line, x + w / 2, y);
    });
    x += w;
  }

  // Body rows
  let y = tableTop + colHeaderH;
  for (const row of bodyRows) {
    x = padding;
    for (let c = 0; c < colCount; c++) {
      const w = c === 0 ? dayColW : dataColW;
      const headerLabel = headerCells[c] || '';
      const isBreak = /break|lunch/i.test(headerLabel);
      const cellLines = row[c] || [];

      ctx.fillStyle = c === 0 ? dayBg : isBreak ? breakBg : cellBg;
      ctx.fillRect(x, y, w, rowH);
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, w, rowH);

      if (c === 0) {
        ctx.fillStyle = textPrimary;
        ctx.font = 'bold 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText((cellLines[0] || '').toUpperCase(), x + w / 2, y + rowH / 2);
      } else if (isBreak) {
        ctx.fillStyle = breakText;
        ctx.font = 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        const label = cellLines.join(' ') || headerLabel || 'BREAK';
        const lines = wrapCanvasText(ctx, label, w - 12, 2);
        lines.forEach((line, i) => {
          const ly = y + rowH / 2 + (i - (lines.length - 1) / 2) * 14;
          ctx.fillText(line, x + w / 2, ly);
        });
      } else if (cellLines.length === 0 || (cellLines.length === 1 && cellLines[0] === '-')) {
        ctx.fillStyle = isDark ? '#475569' : '#94a3b8';
        ctx.font = '500 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('-', x + w / 2, y + rowH / 2);
      } else {
        const primary = cellLines[0];
        const secondary = cellLines.slice(1).join(' • ');
        ctx.fillStyle = textPrimary;
        ctx.font = 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        const pLines = wrapCanvasText(ctx, primary, w - 14, 2);
        const sLines = secondary ? wrapCanvasText(ctx, secondary, w - 14, 2) : [];
        const allCount = pLines.length + sLines.length;
        let lineIdx = 0;
        for (const pl of pLines) {
          const ly = y + rowH / 2 + (lineIdx - (allCount - 1) / 2) * 14;
          ctx.fillText(pl, x + w / 2, ly);
          lineIdx += 1;
        }
        ctx.fillStyle = textSecondary;
        ctx.font = '500 10px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        for (const sl of sLines) {
          const ly = y + rowH / 2 + (lineIdx - (allCount - 1) / 2) * 13;
          ctx.fillText(sl, x + w / 2, ly);
          lineIdx += 1;
        }
      }
      x += w;
    }
    y += rowH;
  }

  // Footer
  ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
  ctx.font = '500 10px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Generated on ${new Date().toLocaleDateString()}`, padding, totalH - 12);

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
