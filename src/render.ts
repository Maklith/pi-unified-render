import { randomBytes } from 'node:crypto';
import { stripVTControlCharacters as plain } from 'node:util';
import path from 'node:path';
import { highlightCode, ToolExecutionComponent, BashExecutionComponent, InteractiveMode, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI, Theme } from '@earendil-works/pi-coding-agent';
import { Markdown, TuiAltScreen, getImageDimensions, visibleWidth as width, truncateToWidth as clip, wrapTextWithAnsi as wrap, hyperlink } from '@earendil-works/pi-tui';
import type { TuiMouseEvent } from '@earendil-works/pi-tui';
import { parseTarget, href, looksLikeFile, picture, scan, type Target, type Settings } from './files.ts';

export type Action = { label: string; run: () => unknown };
export type Hit = Action & { x: number; end: number; y: number; target?: Target };
export type View = {
  cwd: string; theme: Theme; cfg: Settings; fullscreen: boolean;
  file: (target: Target, menu?: boolean) => unknown;
  copy: (source: string) => unknown;
  image: (name: string, data: string, file?: string) => unknown;
  historyMessage: (id: string) => unknown;
  error: (err: unknown) => void;
  redraw: () => void;
  latest?: string;
  recent: Map<string, Target>;
  cards: Map<string, WeakRef<Card>>;
};
export function invoke(action: Action, error: View['error']) {
  void Promise.resolve().then(action.run).catch(error);
}
export function hitTest(hits: Hit[], e: TuiMouseEvent, error: View['error']) {
  if (e.type !== 'click' || e.button !== 'left') return;
  const hit = hits.find(h => e.y === h.y && e.x >= h.x && e.x < h.end);
  if (hit && (e.clickCount ?? 1) > 1) return { handled: true };
  if (hit) { invoke(hit, error); return { handled: true, render: true }; }
}
export function buttons(hits: Hit[], y: number, w: number, title: string, actions: Action[], theme: Theme) {
  const chosen: Action[] = [];
  let remaining = w;
  for (const action of actions) {
    const n = width(action.label) + 2 + (chosen.length ? 1 : 0);
    if (n <= remaining) { chosen.push(action); remaining -= n; }
  }
  const prefix = clip(title, Math.max(0, remaining - 1), '');
  let line = prefix + ' '.repeat(Math.max(0, remaining - width(prefix)));
  chosen.forEach((action, i) => {
    if (i) line += ' ';
    const label = `[${action.label}]`, x = width(line);
    hits.push({ ...action, x, end: x + width(label), y });
    line += theme.fg('accent', label);
  });
  return line;
}
const safe = (s: string) => plain(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
export type Card = { source: string; lang: string; expanded: boolean; raw: boolean; change: () => void; hits: Hit[] };
export function cardActions(card: Card, view: View): Action[] {
  const { ui } = view.cfg;
  const actions: Action[] = [
    { label: ui.copy, run: () => view.copy(card.source) },
    { label: card.raw ? ui.card : ui.raw, run: () => { card.raw = !card.raw; card.change(); } },
  ];
  if (!card.raw && card.source.split('\n').length > view.cfg.fold) {
    actions.push({ label: card.expanded ? ui.collapse : ui.expand, run: () => { card.expanded = !card.expanded; card.change(); } });
  }
  return actions;
}
// A directory listing is data, not source. Resolve its branches against the
// displayed root, not Pi's cwd. Never link arbitrary substrings in source.
function listingTargets(rows: string[], lang: string, cwd: string) {
  const links = new Map<number, Target>();
  if (!/^(?:text|plaintext|tree|directory|txt)$/i.test(lang)) return links;
  const root = rows[0]?.trim();
  if (!root || !looksLikeFile(root, cwd, true)) return links;
  const branch = /^((?:(?:│| ) {3})*)[├└]── +(.+?)\s*$/;
  if (rows.length === 1 && !/^(?:[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/])/.test(root.toLowerCase())) return links;
  if (rows.length > 1 && !branch.test(rows[1])) return links;
  const target = parseTarget(root, cwd);
  if (!target) return links;
  links.set(0, target);
  const parents = [target.file];
  rows.slice(1).forEach((row, i) => {
    const match = row.match(branch);
    if (!match) return;
    const depth = match[1].length / 4;
    const name = match[2].replace(/\s{2,}#.*$/, '').trim();
    parents.length = Math.min(parents.length, depth + 1);
    if (!parents[depth] || /^[\\/]|^[a-z]:|^\.\.(?:[\\/]|$)/i.test(name)) return;
    const child = parseTarget(name, parents[depth]);
    if (child) { links.set(i + 1, child); parents.push(child.file); }
  });
  return links;
}
export function renderCard(card: Card, w: number, view: View) {
  const { theme, cfg } = view;
  const code = safe(card.source).replace(/\t/g, '   '), rows = code.split('\n');
  const lang = safe(card.lang).trim().split(/\s+/)[0] || 'text';
  const dim = (s: string) => theme.fg('dim', s);
  card.hits = [];
  const lines = [buttons(card.hits, 0, w, dim('╭─ ') + theme.fg('accent', lang) + dim(` · ${cfg.ui.lines(rows.length)}`), cardActions(card, view), theme)];
  if (card.raw) {
    for (const row of ['```' + safe(card.lang), ...rows, '```']) lines.push(...wrap(row, w));
    return lines;
  }
  const fold = !card.expanded && rows.length > cfg.fold;
  const shown = fold ? rows.slice(0, cfg.fold) : rows;
  const n = cfg.lineNumbers && w >= 16 ? String(rows.length).length : 0;
  const gutter = w >= 8 ? 2 + (n ? n + 2 : 0) : 0;
  const inner = Math.max(1, w - gutter);
  let styled = shown;
  try {
    if (code.length < 250000) styled = highlightCode(shown.join('\n'), lang);
  } catch { /* Unknown languages remain readable. */ }
  const listing = listingTargets(shown, lang, view.cwd);
  for (let i = 0; i < shown.length; i++) {
    const target = listing.get(i);
    const chunks = wrap(target ? hyperlink(shown[i], href(target)) : styled[i] ?? shown[i], inner);
    if (!chunks.length) chunks.push('');
    chunks.forEach((chunk, j) => {
      const prefix = gutter ? dim('│ ' + (n ? (j ? '' : String(i + 1)).padStart(n) + '  ' : '')) : '';
      lines.push(prefix + clip(chunk, inner, ''));
    });
  }
  if (fold) lines.push(dim(clip(`│ … ${cfg.ui.remaining(rows.length - shown.length)}`, w)));
  lines.push(dim('╰' + '─'.repeat(Math.max(0, w - 1))));
  return lines;
}

// pi-tui expands tabs before lexing. Recover the exact fenced source when it
// matches the parsed block, without treating inline/backtick prose as code.
function recoverTabs(markdown: string, token: any) {
  if (!markdown.includes('\t')) return token.text;
  for (const match of markdown.matchAll(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n {0,3}\1[~`]*[ \t]*$/gm)) {
    if (match[2].replace(/\t/g, '   ') === token.text) return match[2];
  }
  return token.text;
}
function remember<K,V>(map: Map<K,V>, key: K, value: V) {
  map.delete(key); map.set(key, value);
  if (map.size > 80) map.delete(map.keys().next().value!);
}
const osc8 = /\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
// Pi's fullscreen URL dispatcher takes priority over component clicks. Keep
// external URLs intact, but handle local links ourselves (including :line).
export function decorate(row: string, y: number, hits: Hit[], view: View, cwd: string, scanText = true) {
  if (!/[.\\/]/.test(row) || row.includes('\x1b_G') || row.includes('\x1b]1337;')) return row;
  const ranges: { start: number; end: number; target?: Target }[] = [];
  let active: { start: number; end: number; target?: Target } | undefined;
  let local = false;
  let line = row.replace(osc8, (seq, url: string, index: number) => {
    const at = width(row.slice(0, index));
    if (active) { active.end = at; ranges.push(active); active = undefined; }
    const closeLocal = local;
    local = /^file:/i.test(url);
    if (url) active = { start: at, end: at, target: local ? parseTarget(url, cwd) : undefined };
    return view.fullscreen && (local || (!url && closeLocal)) ? '' : seq;
  });
  const text = plain(line);
  if (active) { active.end = width(text); ranges.push(active); }
  for (const m of scanText ? scan(text, cwd) : []) {
    const start = width(text.slice(0, m.start)), end = start + width(text.slice(m.start, m.end));
    if (!ranges.some(r => r.start < end && start < r.end)) ranges.push({ start, end, target: m.target });
  }
  const targets = ranges.filter(r => r.target && r.end > r.start);
  if (!targets.length) return line;
  for (const r of targets) {
    const t = r.target!;
    remember(view.recent, href(t), t);
    hits.push({ x: r.start, end: r.end, y, label: t.file, target: t, run: () => view.file(t) });
  }
  return view.fullscreen ? underline(line, targets) : line;
}
// Keep a standard, zero-width SGR in component caches: Node's stripVTControlCharacters
// leaves ':4m' in copied text for SGR 4:4. Convert only on the final screen.
const marker = '\x1b[4;4;4m', dotted = '\x1b[4:4m', solid = '\x1b[4m', endUnderline = '\x1b[24m';
function paintLinks(line: string, x?: number) {
  if (!line.includes(marker)) return line;
  if (x === undefined) return line.replaceAll(marker, dotted);
  return line.replaceAll(marker, (_, offset: number) => {
    const end = line.indexOf(endUnderline, offset);
    return end !== -1 && width(line.slice(0, offset)) <= x && x < width(line.slice(0, end)) ? solid : dotted;
  });
}
function underline(line: string, targets: {start: number; end: number}[]) {
  const marks = new Map<number,string>();
  for (const r of targets) {
    marks.set(r.start, (marks.get(r.start) ?? '') + marker);
    marks.set(r.end, (marks.get(r.end) ?? '') + '\x1b[24m');
  }
  let col = 0;
  const styled = line.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|[\]_][^\x07\x1b]*(?:\x07|\x1b\\))|[^\x1b]+/g, part => {
    if (part.startsWith('\x1b')) return part;
    let out = '';
    for (const {segment} of segmenter.segment(part)) {
      out += (marks.get(col) ?? '') + segment;
      marks.delete(col); col += width(segment);
    }
    return out;
  });
  return styled + '\x1b[24m';
}
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

type SentImage = { type: 'image'; mimeType: string; data: string };
function sentImages(message: any): SentImage[] {
  if (message?.role !== 'user' || !Array.isArray(message.content)) return [];
  return message.content.filter((c: any) => c?.type === 'image' && typeof c.data === 'string' && c.data.length && typeof c.mimeType === 'string');
}
function sentPanel(images: SentImage[], view: View) {
  const rows = images.map(({ data, mimeType }, i) => {
    // Bound header reads even on long histories. Decode pixels only on click.
    const size = getImageDimensions(data.slice(0, mimeType === 'image/jpeg' ? 65536 : 128), mimeType);
    const { ui } = view.cfg;
    const number = `${i+1}/${images.length}`;
    const title = ` ${ui.sent} ${number}` + (size ? ` · ${size.widthPx}×${size.heightPx}` : '');
    return { title, action: { label: ui.preview, run: () => view.image(`${ui.image} ${number}`, data) } };
  });
  const hits: Hit[] = [];
  return {
    invalidate() {},
    handleMouse(e: TuiMouseEvent) { return hitTest(hits, e, view.error); },
    render(w: number) {
      hits.length = 0;
      return rows.map(({title, action}, y) => view.theme.bg('userMessageBg',
        buttons(hits, y, w, view.theme.fg('accent', title), [action], view.theme)));
    },
  };
}

// Only one Markdown surface is eligible: a render in which Pi actually ran
// our assistant transformer. User messages, thinking and unrelated widgets
// never opt in. Use private, per-render markers only inside the line cache.
export function renderer(pi: ExtensionAPI) {
  type State = { assistant: boolean; source?: string[]; result?: string[]; hits: Hit[]; cards: Map<string, Card>; bySource: Map<string,string> };
  const states = new WeakMap<object, State>();
  const state = (node: object) => {
    if (!states.has(node)) states.set(node, { assistant: false, hits: [], cards: new Map(), bySource: new Map() });
    return states.get(node)!;
  };
  let rendering: State | undefined;
  pi.registerMarkdownTransformer((text, context) => {
    if (rendering && context.messageType === 'assistant') rendering.assistant = true;
    return text;
  }, { messageTypes: ['assistant'] });
  return (view: View) => {
    const { ui } = view.cfg;
    const restore: (() => void)[] = [];
    let enabled = true, counter = 0;
    const prefix = `\x1b]777;pur-${randomBytes(6).toString('hex')};`;
    function patch(proto: any, method: string, handler: (this: any, original: any, ...args: any[]) => any) {
      const prev = proto[method], owned = Object.hasOwn(proto, method);
      function next(this: any, ...args: any[]) {
        if (!enabled) return prev?.apply(this, args);
        return handler.call(this, prev, ...args);
      }
      proto[method] = next;
      restore.push(() => { if (proto[method] === next) { if (owned) proto[method] = prev; else delete proto[method]; } });
    }
    // Paint after scrolling, clipping and overlays so the hit test uses the
    // actual screen column. No Markdown reparse or full-history invalidation.
    const screen = TuiAltScreen.prototype as any;
    const pointers = new WeakMap<object, {x: number; y: number}>();
    if (typeof screen.applyLineResets === 'function' && typeof screen.handleViewportInput === 'function') {
      patch(screen, 'handleViewportInput', function(original, data: string) {
        const point = /^\x1b\[<(\d+);(\d+);(\d+)[Mm]$/.exec(data);
        if (point || data === '\x1b[O') {
          const prev = pointers.get(this);
          const moving = point && (+point[1] & 99) === 35;
          const y = point ? +point[3] - 1 : -1;
          const next = moving && (prev?.y === y || this.previousScreen?.[y]?.includes(dotted))
            ? { x: +point[2] - 1, y } : undefined;
          if (next) pointers.set(this, next); else pointers.delete(this);
          if (prev?.x !== next?.x || prev?.y !== next?.y) this.requestViewRender?.();
        }
        return original.call(this, data);
      });
      patch(screen, 'applyLineResets', function(original, lines: string[]) {
        const point = pointers.get(this);
        const output: string[] = original.call(this, lines);
        return output.map((row, y) => paintLinks(row, y === point?.y ? point.x : undefined));
      });
    }
    const md = Markdown.prototype as any;
    if (typeof md.renderToken !== 'function' || typeof md.renderInlineTokens !== 'function') throw Error(ui.markdownError);
    patch(md, 'renderToken', function(original, token, w, next, style) {
      if (!rendering?.assistant || token.type !== 'code' || w < 4) return original.call(this, token, w, next, style);
      const s = rendering;
      let id = s.bySource.get(token.raw);
      if (!id) {
        id = String(++counter);
        const node = this;
        const card = { source: recoverTabs(node.text, token), lang: token.lang ?? '', raw: false, expanded: false, hits: [],
          change() { node.invalidate(); view.redraw(); } };
        s.bySource.set(token.raw, id); s.cards.set(id, card);
      }
      const lines = renderCard(s.cards.get(id)!, w, view);
      lines[0] = prefix + id + '\x07' + lines[0];
      lines[lines.length - 1] += prefix + 'end\x07';
      if (next && next !== 'space') lines.push('');
      return lines;
    });
    patch(md, 'renderInlineTokens', function(original, tokens, ...args) {
      if (!rendering?.assistant) return original.call(this, tokens, ...args);
      const mapped = tokens.map((t: any) => {
        // Link prose before wrapping so every visual fragment retains the
        // complete target. Never rescan an inline expression as plain text.
        if (t.type === 'text' && !t.tokens?.length && /[.\\/]/.test(t.text) && !t.text.includes('\x1b]8;')) {
          const matches = scan(t.text, view.cwd);
          if (!matches.length) return t;
          let text = '', cursor = 0;
          for (const m of matches) {
            text += t.text.slice(cursor, m.start) + hyperlink(t.text.slice(m.start, m.end), href(m.target));
            cursor = m.end;
          }
          return { ...t, text: text + t.text.slice(cursor) };
        }
        if (!['link','codespan','image'].includes(t.type)) return t;
        let raw = t.href ?? t.text;
        if (!raw || /^(https?:|mailto:|data:|#)/i.test(raw)) return t;
        if (t.type === 'codespan' && !looksLikeFile(raw, view.cwd, true)) return t;
        if (t.href && !/^file:/i.test(raw)) try { raw = decodeURIComponent(raw); } catch { return t; }
        const target = parseTarget(raw, view.cwd);
        if (!target) return { type: 'text', raw: t.raw, text: t.text || raw };
        const label = t.type === 'image' ? `${ui.image} · ${path.basename(target.file)} [${ui.preview}]` : (t.text || raw);
        return { type: 'text', raw: t.raw, text: hyperlink(view.theme.fg('accent', safe(label)), href(target)) };
      });
      return original.call(this, mapped, ...args);
    });
    patch(md, 'render', function(original, w) {
      const s = state(this), previous = rendering;
      rendering = s;
      let base: string[];
      try { base = original.call(this, w); } finally { rendering = previous; }
      if (!s.assistant) return base;
      if (base === s.source) return s.result;
      const hits: Hit[] = [], used = new Set<string>();
      const result = base.map((line, y) => {
        const i = line.indexOf(prefix);
        if (i < 0) return line.includes('\x1b]8;') ? decorate(line, y, hits, view, view.cwd, false) : line;
        const stop = line.indexOf('\x07', i), id = line.slice(i + prefix.length, stop);
        const card = s.cards.get(id);
        if (card) {
          used.add(id); view.latest = card.source;
          remember(view.cards, id, new WeakRef(card));
          const pad = width(line.slice(0, i));
          for (const h of card.hits) hits.push({ ...h, y, x: h.x + pad, end: h.end + pad });
        }
        return line.slice(0, i) + line.slice(stop + 1);
      });
      for (const [raw, id] of s.bySource) if (!used.has(id)) { s.bySource.delete(raw); s.cards.delete(id); view.cards.delete(id); }
      s.source = base; s.result = result; s.hits = hits;
      return result;
    });
    // Live user components have no entry id. Bind to the component Pi just
    // appended, never to the text (different messages can have identical text).
    const sent = new WeakMap<UserMessageComponent, ReturnType<typeof sentPanel> | null>();
    const mode = InteractiveMode.prototype as any;
    if (typeof mode.addMessageToChat === 'function') {
      patch(mode, 'addMessageToChat', function(original, message, options) {
        const images = sentImages(message);
        if (!images.length) return original.call(this, message, options);
        const before = this.chatContainer.children.length;
        const result = original.call(this, message, options);
        let node = this.chatContainer.children.at(-1);
        if (this.chatContainer.children.length === before || !(node instanceof UserMessageComponent)) {
          // Pi creates no text component for an image-only input.
          node = new UserMessageComponent(ui.attached);
          this.chatContainer.addChild(node);
        }
        sent.set(node, sentPanel(images, view));
        return result;
      });
    }
    // /reload can rebuild the transcript before session_start. Recover these
    // components by exact entry id. Keep the panel inside Pi's message zone,
    // including after a padding change rebuilds its Markdown child.
    patch(UserMessageComponent.prototype, 'render', function(original, w) {
      if (!sent.has(this)) {
        const images = this.messageId ? sentImages(view.historyMessage(this.messageId)) : [];
        sent.set(this, images.length ? sentPanel(images, view) : null);
      }
      const panel = sent.get(this);
      if (!panel) return original.call(this, w);
      this.addChild(panel);
      try { return original.call(this, w); } finally { this.removeChild(panel); }
    });
    // Decorate the final tool rows, not the tool definitions: pi-cc-extensions
    // supplies its own renderers and can bypass registerToolRenderer entirely.
    const toolProto = ToolExecutionComponent.prototype;
    // pi-cc reinstalls its prototype click guard on session_compact. Give only
    // interactive tool instances first refusal and resolve the current prototype
    // dynamically for the rest, so we never capture or stack stale guards.
    const toolBindings = new Set<WeakRef<any>>();
    function toolMouse(this: any, e: TuiMouseEvent) {
      return (enabled && dispatchHit(this, e)) || Object.getPrototypeOf(this).handleMouse?.call(this, e);
    }
    function bindToolMouse(component: any) {
      if (Object.hasOwn(component, 'handleMouse')) return;
      Object.defineProperty(component, 'handleMouse', { configurable: true, writable: true, value: toolMouse });
      toolBindings.add(new WeakRef(component));
    }
    restore.push(() => {
      for (const ref of toolBindings) {
        const component = ref.deref();
        if (component?.handleMouse === toolMouse) delete component.handleMouse;
      }
      toolBindings.clear();
    });
    // Native Pi image-capable terminals normally render every tool image as it
    // arrives. Keep tool images opt-in, the same as on Windows Terminal.
    patch(toolProto, 'updateDisplay', function(original, ...args) {
      if (this.toolName !== 'read' || !this.result?.content?.some((c: any) => c.type === 'image')) return original.apply(this, args);
      const show = this.showImages;
      this.showImages = false;
      try { return original.apply(this, args); } finally { this.showImages = show; }
    });
    for (const proto of [toolProto, BashExecutionComponent.prototype]) {
      patch(proto, 'render', function(original, w) {
        const base: string[] = original.call(this, w);
        if (this.toolName && !/^(read|write|edit|bash|grep|rg|find|ls|search|glob|codemode)$/i.test(this.toolName)) return base;
        const s = state(this);
        if (base === s.source) return s.result;
        const hits: Hit[] = [], cwd = this.cwd || view.cwd;
        const file = this.args?.path && typeof this.args.path === 'string' ? parseTarget(this.args.path, cwd) : undefined;
        // Source/diff rows are not prose. Only make the tool's actual file
        // header and explicit links clickable; never guess paths in its code.
        const sourceTool = /^(read|write|edit|codemode)$/i.test(this.toolName);
        const result = base.map((line, y) => {
          if (sourceTool && file && y < 3) {
            const text = plain(line);
            const name = [this.args.path, file.file, path.basename(file.file)].find(n => n && text.includes(n));
            if (name && !hits.some(h => h.target?.file === file.file) && !line.includes('\x1b]8;')) {
              const x = width(text.slice(0, text.indexOf(name)));
              hits.push({ x, end: x + width(name), y, label: file.file, target: file, run: () => view.file(file) });
              return view.fullscreen ? underline(line, [{start:x, end:x + width(name)}]) : line;
            }
          }
          return decorate(line, y, hits, view, cwd, !sourceTool);
        });
        const images = (this.result?.content ?? []).filter((c: any) => c.type === 'image' && c.data);
        if (file && base.length) {
          const title = view.theme.fg('dim', '  ' + safe(path.basename(file.file)));
          const preview = picture(file.file);
          const actions = [
            { label: preview ? ui.preview : ui.open, run: () => preview && images.length ? view.image(path.basename(file.file), images[0].data, file.file) : view.file(file) },
            { label: ui.more, run: () => view.file(file, true) },
          ];
          remember(view.recent, href(file), file);
          if (!hits.some(h => h.label === file.file) || preview) result.push(buttons(hits, result.length, w, title, actions, view.theme));
        }
        for (const image of images.slice(file && picture(file.file) && base.length ? 1 : 0)) {
          const name = image.mimeType ?? 'image';
          result.push(buttons(hits, result.length, w, view.theme.fg('dim', `  ${safe(name)}`), [{ label: ui.preview, run: () => view.image(name, image.data) }], view.theme));
        }
        if (hits.length) bindToolMouse(this);
        // A zero-width OSC8 terminator makes the row an interactive link row
        // for pi-cc's expanded-card guard, without exposing a launchable URL.
        if (view.fullscreen) for (const y of new Set(hits.map(h => h.y))) result[y] += '\x1b]8;;\x07';
        s.source = base; s.result = result; s.hits = hits;
        return result;
      });
    }
    function dispatchHit(component: object, e: TuiMouseEvent) {
      if (e.type !== 'click' || e.button !== 'left') return;
      const hit = states.get(component)?.hits.find(h => h.y === e.y && e.x >= h.x && e.x < h.end);
      if (!hit) return;
      if ((e.clickCount ?? 1) > 1) return { handled: true };
      if (e.alt && hit.target) invoke({ ...hit, run: () => view.file(hit.target!, true) }, view.error);
      else invoke(hit, view.error);
      return { handled: true, render: true };
    }
    function installMouse(proto: any) {
      patch(proto, 'handleMouse', function(original, e: TuiMouseEvent) {
        return dispatchHit(this, e) ?? original?.call(this, e);
      });
    }
    installMouse(md);
    return () => { enabled = false; for (const undo of restore.reverse()) undo(); };
  };
}
