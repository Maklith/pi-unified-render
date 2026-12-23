import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { stripVTControlCharacters } from 'node:util';
import { convertToPng, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { allocateImageId, deleteKittyImage, getCapabilities, getCellDimensions, matchesKey, renderImage, truncateToWidth, visibleWidth, type OverlayHandle } from '@earendil-works/pi-tui';
import { buttons, hitTest, type Hit } from './render.ts';
import type { Settings } from './files.ts';
import { systemMessages } from './i18n.ts';

const requireLocal = createRequire(import.meta.url);
const maxBytes = 24 * 1024 * 1024;
const maxPixels = 36_000_000;
export type Attachment = { data: string; mimeType: string; width: number; height: number; bytes: number };
export async function loadFile(file: string, ui = systemMessages) {
  const fh = await open(file, 'r');
  try {
    const stat = await fh.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw Error(ui.localImage);
    return await fh.readFile();
  } finally { await fh.close(); }
}
// Pi's Windows clipboard wraps the DIB in a BMP header. The bundled sharp
// build cannot decode BMP; bound its dimensions before invoking Pi's codec.
async function normalizeRaster(data: Buffer, ui: Settings['ui']): Promise<Buffer> {
  if (!data.length || data.length > maxBytes) throw Error(ui.imageSize);
  if (data[0] !== 0x42 || data[1] !== 0x4d) return data;
  if (data.length < 26) throw Error(ui.bmpShort);
  const header = data.readUInt32LE(14);
  const offset = data.readUInt32LE(10);
  if (![12, 40, 52, 56, 108, 124].includes(header) || offset < 14 + header || offset >= data.length) {
    throw Error(ui.bmpHeader);
  }
  const width = header === 12 ? data.readUInt16LE(18) : data.readInt32LE(18);
  const height = header === 12 ? data.readUInt16LE(20) : Math.abs(data.readInt32LE(22));
  if (width < 1 || !height || width * height > maxPixels) throw Error(ui.bmpSize);
  const png = await convertToPng(data.toString('base64'), 'image/bmp');
  if (!png) throw Error(ui.bmpDecode);
  return Buffer.from(png.data, 'base64');
}
function decode(data: Buffer, ui: Settings['ui']) {
  // Only raster formats. In particular, never load SVG external resources.
  if (!/^(?:89504e470d0a1a0a|ffd8ff|47494638|52494646|49492a00|4d4d002a|000000..66747970)/.test(data.subarray(0, 8).toString('hex'))) throw Error(ui.unsupported);
  const sharp: typeof import('sharp', { with: { 'resolution-mode': 'require' } }) = requireLocal('sharp');
  return sharp(data, { limitInputPixels: maxPixels, pages: 1, failOn: 'error' }).rotate();
}
export async function attachment(bytes: Buffer, ui = systemMessages): Promise<Attachment> {
  const image = decode(await normalizeRaster(bytes, ui), ui).resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true });
  let out = await image.clone().png().toBuffer({ resolveWithObject: true });
  if (out.data.length > 5 * 1024 * 1024) out = await image.flatten({ background: '#fff' }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
  if (out.data.length > 6 * 1024 * 1024) throw Error(ui.compressedSize);
  return { data: out.data.toString('base64'), mimeType: `image/${out.info.format}`, width: out.info.width, height: out.info.height, bytes: out.data.length };
}

// Encode six vertical pixels in one character. Sharp has already quantized the
// raster, so each band needs only the colors actually used in those six rows.
export function sixel(rgb: Buffer, w: number, h: number, ui = systemMessages) {
  if (w * h * 3 !== rgb.length || w < 1 || h < 1) throw Error(ui.rgb);
  const palette = new Map<number, number>();
  let header = `\x1bP0;0;0q"1;1;${w};${h}`;
  const chunks: string[] = [];
  const pct = (v: number) => Math.round(v * 100 / 255);
  for (let y = 0; y < h; y += 6) {
    const strips = new Map<number, Uint8Array>();
    for (let dy = 0; dy < 6 && y + dy < h; dy++) {
      for (let x = 0; x < w; x++) {
        const i = ((y + dy) * w + x) * 3, color = rgb.readUIntBE(i, 3);
        let id = palette.get(color);
        if (id === undefined) {
          id = palette.size;
          if (id > 255) throw Error(ui.palette);
          palette.set(color, id);
          header += `#${id};2;${pct(rgb[i])};${pct(rgb[i+1])};${pct(rgb[i+2])}`;
        }
        let strip = strips.get(id);
        if (!strip) { strip = new Uint8Array(w); strips.set(id, strip); }
        strip[x] |= 1 << dy;
      }
    }
    if (y) chunks.push('-');
    let first = true;
    for (const [id, strip] of strips) {
      let end = w;
      while (end && !strip[end-1]) end--;
      let row = (first ? '' : '$') + '#' + id;
      first = false;
      for (let x = 0; x < end;) {
        let j = x + 1;
        while (j < end && strip[j] === strip[x] && j - x < 255) j++;
        const ch = String.fromCharCode(strip[x] + 63);
        row += j - x > 3 ? `!${j-x}${ch}` : ch.repeat(j-x);
        x = j;
      }
      chunks.push(row);
    }
  }
  return header + chunks.join('') + '\x1b\\';
}
export function blocks(rgb: Buffer, w: number, h: number) {
  const lines: string[] = [];
  const color = (i: number) => `${rgb[i]};${rgb[i+1]};${rgb[i+2]}`;
  for (let y = 0; y < h; y += 2) {
    let row = '';
    for (let x = 0; x < w; x++) {
      const i = 3 * (y * w + x);
      row += `\x1b[38;2;${color(i)};48;2;${color(y + 1 < h ? i + w*3 : i)}m▀`;
    }
    lines.push(row + '\x1b[0m');
  }
  return lines;
}
type Protocol = 'kitty' | 'iterm2' | 'sixel' | 'blocks';
export function protocol(mode: Settings['preview']): Protocol {
  if (mode !== 'auto') return mode;
  return getCapabilities().images || (process.env.WT_SESSION && !process.env.TMUX && !process.env.SSH_CONNECTION ? 'sixel' : 'blocks');
}
type Frame = { lines: string[]; sequence?: string; id?: number };
export async function frame(data: Buffer, cols: number, rows: number, kind: Protocol, ui = systemMessages): Promise<Frame> {
  const cell = getCellDimensions();
  const raster = decode(data, ui).flatten({ background: '#191c22' }).toColourspace('srgb');
  if (kind === 'blocks') {
    const scale = Math.max(1, Math.min(4, cell.heightPx / cell.widthPx));
    const meta = await raster.metadata();
    const aspect = (meta.autoOrient?.width ?? meta.width) / (meta.autoOrient?.height ?? meta.height);
    const w = Math.max(1, Math.min(cols, Math.round(rows * aspect * scale)));
    const h = Math.max(1, Math.min(rows * 2, Math.round(w * 2 / (aspect * scale))));
    const rgb = await raster.resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    return { lines: blocks(rgb, w, h) };
  }
  const image = raster.resize({ width: Math.max(1, Math.min(1024, Math.floor(cols * cell.widthPx))), height: Math.max(1, Math.min(720, Math.floor(rows * cell.heightPx))), fit: 'inside', withoutEnlargement: true });
  if (kind === 'sixel') {
    const png = await image.png({ palette: true, colours: 128, dither: 0.25, effort: 1 }).toBuffer();
    const { data: rgb, info } = await decode(png, ui).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject: true});
    return { lines: Array(Math.ceil(info.height / cell.heightPx)).fill(''), sequence: sixel(rgb, info.width, info.height, ui) };
  }
  const png = await image.png().toBuffer({ resolveWithObject: true });
  const id = kind === 'kitty' ? allocateImageId() : undefined;
  const placed = renderImage(png.data.toString('base64'), { widthPx: png.info.width, heightPx: png.info.height }, { maxWidthCells: cols, maxHeightCells: rows, imageId: id, moveCursor: false });
  if (!placed) return frame(data, cols, rows, 'blocks', ui);
  return { lines: Array(placed.rows).fill(''), sequence: placed.sequence, id };
}

// DCS/Sixel isn't a pi-tui line type. Reserve an opaque overlay first, then
// paint once at its committed bounds. Never put raster bytes in the transcript.
export async function preview(ctx: ExtensionContext, name: string, data: Buffer, mode: Settings['preview'], openOriginal?: () => Promise<void>, ui = systemMessages) {
  const originalSize = data.length;
  data = await normalizeRaster(data, ui);
  const meta = await decode(data, ui).metadata();
  let handle: OverlayHandle | undefined;
  let kind = protocol(mode), closed = false, redraw: (() => void) | undefined;
  let current: Frame | undefined, key = '', painted = '', message = '';
  const title = `${stripVTControlCharacters(name).replace(/[\x00-\x1f\x7f-\x9f]/g,' ')} · ${meta.width}×${meta.height} · ${Math.ceil(originalSize/1024)} KB`;
  const openFile = await ctx.ui.custom<boolean>((tui, theme, _keys, done) => {
    const hits: Hit[] = [];
    const clear = () => {
      if (current?.id) tui.terminal.write(deleteKittyImage(current.id));
      current = undefined; painted = ''; key = '';
    };
    const close = (original = false) => { if (!closed) { closed = true; clear(); done(original); } };
    const toggle = () => { clear(); kind = kind === 'blocks' ? protocol('auto') : 'blocks'; tui.requestRender(true); };
    redraw = () => tui.requestRender(true);
    return {
      invalidate() { painted = ''; },
      dispose() { closed = true; clear(); },
      handleInput(input: string) {
        if (matchesKey(input, 'escape') || matchesKey(input, 'enter') || input === 'q') close();
        else if (input === 'b' || input === 'B') toggle();
        else if (openOriginal && (input === 'o' || input === 'O')) close(true);
      },
      handleMouse(e) {
        if (e.type === 'press' && e.button === 'left') return { handled: true };
        return hitTest(hits, e, () => close());
      },
      render(w: number) {
        const rows = Math.max(1, Math.min(42, tui.terminal.rows - 6)), cols = Math.max(1, w - 4);
        const cacheKey = `${cols}/${rows}/${kind}`;
        if (!closed && cacheKey !== key) {
          clear(); key = cacheKey; message = ui.decoding;
          void frame(data, cols, rows, kind, ui).then(result => {
            if (!closed && key === cacheKey) { current = result; tui.requestRender(); }
          }).catch(err => {
            if (closed || key !== cacheKey) return;
            if (kind !== 'blocks') { kind = 'blocks'; key = ''; }
            else message = ui.previewError(String(err));
            tui.requestRender();
          });
        }
        const frameNow = current;
        if (frameNow?.sequence) queueMicrotask(() => {
          if (closed || current !== frameNow || !handle?.isFocused()) return;
          const b = handle.getBounds();
          if (!b || b.height < frameNow.lines.length + 2) return;
          const pos = `${key}/${b.row}/${b.col}`;
          if (painted === pos) return;
          painted = pos;
          tui.terminal.write(`\x1b7\x1b[${b.row+2};${b.col+3}H${frameNow.sequence}\x1b8`);
        });
        hits.length = 0;
        const actions = [ ...(openOriginal ? [{ label: ui.openOriginal, run: () => close(true) }] : []), { label: ui.toggle, run: toggle }, { label: ui.close, run: () => close() } ];
        const body = current?.lines ?? [message];
        const lines = [theme.fg('accent', `  ${title}`), ...body.map(row => '  ' + row), buttons(hits, body.length + 1, w, `  ${kind}`, actions, theme)];
        return lines.map(line => {
          const clipped = truncateToWidth(line, w);
          return theme.bg('customMessageBg', clipped + ' '.repeat(Math.max(0, w - visibleWidth(clipped))));
        });
      },
    };
  }, { overlay: true, overlayOptions: { width: '92%', anchor: 'center', margin: 1 }, onHandle: h => { handle = h; } });
  closed = true; redraw?.();
  if (openFile && openOriginal) await openOriginal();
}
