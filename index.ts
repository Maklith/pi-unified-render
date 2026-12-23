import path from 'node:path';
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { getNativeClipboard, isKeyRelease, isKeyRepeat, Key, matchesKey, TuiAltScreen, type TUI } from '@earendil-works/pi-tui';
import { settings, openTarget, parseTarget, picture, type Target } from './src/files.ts';
import { buttons, cardActions, hitTest, renderer, type Action, type Hit, type View } from './src/render.ts';
import { attachment, loadFile, preview, protocol, type Attachment } from './src/images.ts';

const WIDGET = 'pi-unified-render.attachments';
// Reuse the existing footer slot so custom footer layouts keep working.
const ACTION_STATUS = 'pi-unified-render.copy';
async function menu(ctx: ExtensionContext, title: string, actions: Action[]) {
  if (!actions.length) { ctx.ui.notify('当前没有可操作的内容', 'info'); return; }
  const labels = actions.map((action, index) => `${index + 1}. ${action.label}`);
  const choice = await ctx.ui.select(title, labels);
  if (choice) await actions[labels.indexOf(choice)]?.run();
}
function start(ctx: ExtensionContext, install: ReturnType<typeof renderer>) {
  let tui: TUI | undefined, live = true;
  const files: Attachment[] = [];
  const cfg = settings(getAgentDir());
  const error = (err: unknown) => { if (live) ctx.ui.notify(err instanceof Error ? err.message : String(err), 'error'); };
  const redraw = () => { if (live) tui?.requestRender(); };
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  const clearStatus = () => {
    if (!statusTimer) return;
    clearTimeout(statusTimer);
    statusTimer = undefined;
    ctx.ui.setStatus(ACTION_STATUS, undefined);
  };
  const flash = (message: string) => {
    if (!live) return;
    clearTimeout(statusTimer);
    ctx.ui.setStatus(ACTION_STATUS, message);
    statusTimer = setTimeout(clearStatus, 1800);
    statusTimer.unref();
  };
  const copy = async (text: string) => {
    const clipboard = getNativeClipboard();
    if (!clipboard?.setText) throw Error('系统剪贴板不可用');
    await clipboard.setText(text);
    flash('已复制');
  };
  const open = async (target: Target, override?: 'choose' | 'code' | 'rider') => {
    const result = await openTarget(target, cfg, override);
    if (result === 'cancelled') flash('已取消选择打开方式');
    else if (result) flash(`打开：${path.basename(target.file)}`);
  };
  const file = async (target: Target, more = false) => {
    const actual = target.file;
    const launch = () => open(target);
    const show = async () => {
      const data = await loadFile(actual);
      if (live) await preview(ctx, path.basename(actual), data, cfg.preview, launch);
    };
    if (!more) return picture(actual) ? show() : launch();
    const actions: Action[] = [
      ...(picture(actual) ? [{label:'预览', run: show}] : []),
      { label: picture(actual) ? '打开原图' : '打开', run: launch },
      ...(process.platform === 'win32' ? [{ label: 'Windows 打开方式…', run: () => open(target, 'choose') }] : []),
      { label: '在资源管理器中定位', run: () => openTarget(target, cfg, 'reveal') },
      { label: '复制路径', run: () => copy(actual) },
      { label: '用 Rider 打开', run: () => open(target, 'rider') },
      { label: '用 VS Code 打开', run: () => open(target, 'code') },
    ];
    await menu(ctx, actual, actions);
  };
  const image = (name: string, data: string, original?: string) => preview(ctx, name, Buffer.from(data, 'base64'), cfg.preview,
    original ? () => open({ file: original }) : undefined);
  const historyMessage = (id: string) => {
    const entry = ctx.sessionManager.getEntry(id);
    return entry?.type === 'message' ? entry.message : undefined;
  };
  const view: View = { cwd: ctx.cwd, cfg, get theme() { return ctx.ui.theme; }, get fullscreen() { return tui instanceof TuiAltScreen; }, copy, error, file, image, historyMessage, redraw, cards: new Map(), recent: new Map() };
  const uninstall = install(view);
  let pending = 0, chain = Promise.resolve(), generation = 0;
  const clear = () => { generation++; files.length = 0; redraw(); };
  const paste = () => {
    if (files.length + pending >= 6) { error('每条消息最多附加 6 张图片'); return; }
    const serial = generation;
    pending++; redraw();
    // Snapshot immediately, then process in paste order. No file is written.
    const snapshot = Promise.resolve().then(() => getNativeClipboard()?.getImage()).then(bytes => ({ bytes }), reason => ({ reason }));
    chain = chain.then(async () => {
      const result = await snapshot;
      if ('reason' in result) throw result.reason;
      if (!result.bytes?.length) throw Error('剪贴板中没有图片，请复制截图后按 Alt+V');
      const item = await attachment(Buffer.from(result.bytes));
      if (!live || generation !== serial) return;
      if (files.reduce((sum, f) => sum + f.bytes, item.bytes) > 18 * 1024 * 1024) throw Error('附件合计超过 18 MiB');
      files.push(item);
    }).catch(error).finally(() => { pending--; redraw(); });
    return chain;
  };
  const actionsFor = (item: Attachment, i: number): Action[] => [
    { label:'预览', run: () => image(`截图 ${i+1}`, item.data) },
    { label:'移除', run: () => { const pos = files.indexOf(item); if (pos !== -1) files.splice(pos, 1); redraw(); } },
  ];
  ctx.ui.setWidget(WIDGET, (ui, theme) => {
    tui = ui;
    const hits: Hit[] = [];
    return {
      invalidate() {},
      handleMouse(event) { return hitTest(hits, event, error); },
      render(w: number) {
        hits.length = 0;
        if (!files.length && !pending) return [];
        const title = `附件 · ${files.length}${pending ? ` · 正在读取 ${pending}` : ''}`;
        return [buttons(hits, 0, w, theme.fg('accent', title), [{label:'清空',run:clear}], theme),
          ...files.map((item, i) => buttons(hits, i+1, w, ` ${i+1}  截图  ${item.width}×${item.height}  ${Math.ceil(item.bytes/1024)} KB`, actionsFor(item, i), theme))];
      },
    };
  });
  // Use the focused editor only, leaving modal key handling and Ctrl+V alone.
  let lastPaste = -Infinity;
  const unsubscribe = ctx.ui.onTerminalInput(data => {
    const copyKey = matchesKey(data, Key.ctrlAlt('c'));
    const pasteKey = matchesKey(data, 'alt+v');
    if (!copyKey && !pasteKey && !matchesKey(data, 'enter')) return;
    const focused = (tui as (TUI & { getFocusedComponent?(): any }) | undefined)?.getFocusedComponent?.();
    if (!focused || typeof focused.onSubmit !== 'function' || typeof focused.getText !== 'function') return;
    // Terminal input listeners run before Pi filters key-up events. matchesKey
    // alone also matches releases and auto-repeat on Kitty keyboards.
    const release = isKeyRelease(data);
    const repeated = release || isKeyRepeat(data);
    if (pasteKey) {
      if (release) lastPaste = -Infinity;
      if (repeated) return { consume: true };
      // Legacy terminals have no event type. Coalesce only immediate echoes,
      // never two explicit key presses or two pastes of the same image by value.
      const now = performance.now();
      const echo = !tui?.terminal.kittyProtocolActive && !data.endsWith(':1u') && now - lastPaste < 70;
      lastPaste = now;
      if (!echo) void paste();
      return { consume: true };
    }
    if (copyKey) {
      // The workflow dock also registers this key. Let it handle the key
      // when no code card is available, without registering a duplicate.
      if (view.latest === undefined) return;
      if (!repeated) void copy(view.latest).catch(error);
      return { consume: true };
    }
    if ((files.length || pending) && !focused.getText().trim() && !focused.isShowingAutocomplete?.()) {
      if (repeated) return { consume: true };
      // InteractiveMode ignores empty submits. Dispatch a visible neutral prompt
      // through the same editor submit path as a typed message.
      void focused.onSubmit('请查看附图。');
      return { consume: true };
    }
  });
  async function command(args: string, current: ExtensionContext) {
    const title = `Unified Render · ${protocol(cfg.preview)} · ${view.fullscreen ? '全屏' : '普通'}`;
    const codes = () => menu(current, '代码块', [...view.cards.values()].reverse().flatMap(ref => {
      const card = ref.deref();
      return card ? [{ label:`${card.lang || 'text'} · ${card.source.split('\n')[0].slice(0,70)}`, run: () => menu(current, '代码操作', cardActions(card, view)) }] : [];
    }));
    const paths = () => menu(current, '最近显示的路径', [...view.recent.values()].reverse().map(t => ({ label: t.file + (t.line ? `:${t.line}` : ''), run: () => file(t, true) })));
    const attachments = () => menu(current, '待发送附件', files.map((item,i) => ({label:`截图 ${i+1} · ${item.width}×${item.height}`, run: () => menu(current,'图片操作', actionsFor(item, i))})));
    if (/^(?:open|preview)\s+/i.test(args)) {
      const target = parseTarget(args.slice(args.indexOf(' ')+1), view.cwd);
      if (!target) throw Error('请输入本地路径');
      return file(target, !args.startsWith('preview '));
    }
    if (args === 'paste') return paste();
    if (args === 'clear') return clear();
    if (args === 'files') return paths();
    if (args === 'code') return codes();
    if (args === 'images') return attachments();
    if (args === 'status') { current.ui.notify(`${title} · ${cfg.fold} 行折叠 · Alt+V 粘贴 · Ctrl+Alt+C 复制`, 'info'); return; }
    return menu(current, title, [ {label:'代码块', run: codes}, {label:'文件路径', run: paths}, {label:'粘贴图片  Alt+V', run: paste}, {label:`待发送附件 (${files.length})`, run: attachments}, {label:'清空附件', run: clear} ]);
  }
  return { view, command,
    async input(event: { source: string; text: string; images?: any[] }, current: ExtensionContext) {
      if (event.source !== 'interactive' || /^\s*[!/]/.test(event.text) || (!pending && !files.length)) return;
      await chain;
      if (!event.text.trim() || !live || !files.length) return;
      if (!current.model?.input?.includes('image')) {
        current.ui.notify('当前模型不支持图片。请切换视觉模型，附件和输入已保留。', 'warning');
        if (!current.ui.getEditorText()) current.ui.setEditorText(event.text);
        return { action: 'handled' as const };
      }
      const images = [...(event.images ?? []), ...files.map(({data, mimeType}) => ({ type:'image' as const, data, mimeType }))];
      files.length = 0; redraw();
      return { action:'transform' as const, text:event.text, images };
    },
    stop() { live = false; clearStatus(); clear(); unsubscribe(); uninstall(); ctx.ui.setWidget(WIDGET, undefined); },
  };
}
export default function unifiedRender(pi: ExtensionAPI) {
  const install = renderer(pi);
  let session: ReturnType<typeof start> | undefined;
  pi.on('session_start', (_event, ctx) => {
    session?.stop(); session = undefined;
    if (!ctx.hasUI || ctx.mode !== 'tui') return;
    try { session = start(ctx, install); } catch (e) { ctx.ui.notify(`pi-unified-render: ${String(e)}`, 'error'); }
  });
  pi.on('session_shutdown', () => { session?.stop(); session = undefined; });
  pi.on('input', (event, ctx) => session?.input(event, ctx));
  pi.registerCommand('render', { description: '代码、路径与图片附件 · status / code / files / open <路径> / preview <图片> / paste / images / clear', handler: async (args, ctx) => {
    if (!session) { ctx.ui.notify('请在 Pi 交互终端使用 /render', 'warning'); return; }
    try { await session.command(args.trim(), ctx); } catch (err) { session.view.error(err); }
  } });
}
