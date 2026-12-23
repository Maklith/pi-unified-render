import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { messages } from './i18n.ts';
import { openByExtension, revealEditorWindow, windowsOpen } from './windows.ts';

export type Target = { file: string; line?: number; col?: number };
export type Editor = 'rider' | 'code' | 'system' | 'reveal';
export type Settings = {
  agentDir: string;
  ui: ReturnType<typeof messages>;
  fold: number; lineNumbers: boolean; preview: 'auto' | 'sixel' | 'blocks';
  editors: Partial<Record<'code' | 'rider', string>>; associations: Record<string, Editor>;
};
export function settings(dir: string): Settings {
  const file = path.join(dir, 'pi-unified-render.json');
  const raw = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
  return {
    agentDir: dir,
    ui: messages(raw.language),
    fold: Number.isInteger(raw.fold) && raw.fold >= 2 ? raw.fold : 24,
    lineNumbers: raw.lineNumbers !== false,
    preview: ['sixel', 'blocks'].includes(raw.preview) ? raw.preview : 'auto',
    editors: raw.editors ?? {}, associations: raw.associations ?? {},
  };
}

export const picture = (file: string) => /\.(png|jpe?g|gif|webp|avif|bmp|tiff?)$/i.test(file);
const source = /\.(tsx?|[cm]?js|jsx|vue|svelte|astro|pyw?|rs|go|c|cpp|h|hpp|java|kt|html?|css|scss|sql|xml|jsonc?|ya?ml|toml|ini|txt|log|mdx?|ps1|bat|cmd|sh|lua|rb|php|swift|dart|env|config|props|targets|diff|patch)$/i;
const dotnet = /\.(cs|csproj|slnx?|slnf|axaml|xaml|fs|fsproj|vb|vbproj|razor|cshtml)$/i;
// System associations may execute files. Only passive document types use them.
const document = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|rtf|csv|mp[34]|wav|flac|mkv|mov)$/i;
const unsafe = /\.(exe|com|scr|pif|lnk|url|msi|msp|mst|msix|appx|reg|dll|cpl|hta|jar|vbs|vbe|wsf|wsh|jse|scf|appref-ms|desktop|application|msc|chm|gadget|inf|ins|sct|diagcab|settingcontent-ms|search-ms|library-ms|shell|command|appinstaller)$/i;
// Never implicitly shell-execute scripts, even after an Open With choice.
const script = /\.(bat|cmd|ps[1-9]|psm1|psd1|[cm]?js|jsx|pyw?|sh|bash|rb|php|pl|lua|ahk|au3|jar|ws|hta|vb|fsx|csx)$/i;
const suffix = /(?::(\d+)(?::(\d+))?|#L(\d+)(?:C(\d+)|-L?\d+)?|\((\d+),(\d+)\))$/i;

export function parseTarget(raw: string, cwd: string): Target | undefined {
  let value = raw.trim().replace(/^(["'`])(.+)\1$/, '$2');
  if (!value || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return;
  const loc = value.match(suffix);
  if (loc) value = value.slice(0, -loc[0].length);
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.host || url.search || url.hash) return;
      value = fileURLToPath(url);
    } catch { return; }
  }
  if (/^~[\\/]/.test(value)) value = path.join(homedir(), value.slice(2));
  if (process.platform === 'win32') value = value.replace(/^\/([a-z])\//i, '$1:/');
  // Never probe UNC shares, devices, ADS or URL schemes from transcript text.
  if (!value || /^[\\/]{2}/.test(value) || /[\x00-\x1f\x7f:*?<>"|]/.test(value.replace(/^[a-z]:(?=[\\/])/i, ''))) return;
  if (process.platform === 'win32' && /(?:^|[\\/])(?:nul|con|aux|prn|com\d|lpt\d)(?:\.|[\\/]|$)/i.test(value)) return;
  const file = path.resolve(cwd, value);
  if (/^[\\/]{2}/.test(file)) return;
  const line = loc && Number(loc[1] || loc[3] || loc[5]);
  const col = loc && Number(loc[2] || loc[4] || loc[6]);
  return { file, line: line && line < 2 ** 31 ? line : undefined, col: col && col < 2 ** 31 ? col : undefined };
}
export function href(t: Target) {
  return pathToFileURL(t.file).href + (t.line ? `#L${t.line}${t.col ? `C${t.col}` : ''}` : '');
}
// A period or slash alone is not evidence of a path: e.g. obj.value, a/b,
// /reload. Resolve ambiguous names only against the local working directory.
const rooted = /^(?:[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|file:\/\/\/|\/[a-z]\/)/i;
export function looksLikeFile(s: string, cwd: string, inline = false) {
  const raw = s.trim().replace(suffix, '');
  if (raw === '.' || raw === '..') return inline;
  if (!raw || /[\r\n]/.test(s)) return false;
  if (rooted.test(raw)) return !/\s(?:=>|&&|\|\||[=+])\s/.test(raw);
  if (/^[\\/]/.test(raw)) return process.platform !== 'win32' && /^\/[^/]+\//.test(raw);
  if (!inline && !/[.\\/]/.test(raw)) return false;
  if (!/^[\p{L}\p{M}\d_@.() +\-\\/]+$/u.test(raw)) return false;
  const target = parseTarget(s, cwd);
  if (!target) return false;
  if (target.line && /[.\\/]/.test(raw)) return true;
  if (/[\\/]/.test(raw) && !/\s/.test(raw) && (source.test(raw) || dotnet.test(raw) || document.test(raw) || picture(raw))) return true;
  return existsSync(target.file);
}

// Keep the location suffix with the path. Never span intervening prose in
// order to reach another filename. Resolve spaces in unquoted absolute paths
// by checking complete local prefixes, longest first.
const candidate = /(?:^|[\s"'`(\[{=<>:：│])((?:[a-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\p{L}\d_.@-]+[\\/]|\/[a-z]\/)[^\s"'`<>|:，。；、【】]*|[\p{L}\d_@.-]+\.[a-z][\w-]{0,11})(?::\d+(?::\d+)?|#L\d+(?:C\d+|-L?\d+)?|\(\d+,\d+\))?(?=$|[\s"'`),;:!?\]}│，。；：、]|\.(?:\s|$))/giu;
export function scan(text: string, cwd: string) {
  const result: { start: number; end: number; target: Target }[] = [];
  for (const m of text.matchAll(candidate)) {
    const start = m.index! + m[0].indexOf(m[1]);
    if (start < (result.at(-1)?.end ?? 0)) continue;
    if (start && text[start - 1] === ':' && /(?:https?|file):$/i.test(text.slice(0, start))) continue;
    let raw = m[0].slice(start - m.index!).replace(/[.,;!?)\]}]+$/, s => /\(\d+,\d+\)$/.test(m[0]) ? s : '');
    if (rooted.test(raw) && !suffix.test(raw) && text[start + raw.length] === ' ') {
      const rest = text.slice(start + raw.length, start + 512).split(/["'`<>|\r\n，。；、【】→]|\s+(?=(?:[a-z]:|~|\.{1,2})?[\\/])/i)[0];
      const words = rest.match(/ +[^\s]+/g)?.slice(0, 8) ?? [];
      for (let n = words.length; n > 0; n--) {
        const longer = (raw + words.slice(0, n).join('')).replace(/[:.,;!?\]}]+$/, '');
        const t = parseTarget(longer, cwd);
        if (t && (existsSync(t.file) || (t.line && /\.[\w-]+$/.test(t.file)))) { raw = longer; break; }
      }
    }
    if (!looksLikeFile(raw, cwd)) continue;
    const target = parseTarget(raw, cwd);
    if (target) result.push({ start, end: start + raw.length, target });
  }
  return result;
}

export function editorFor(file: string, cfg: Settings): Editor {
  if (unsafe.test(file)) return 'reveal';
  const rule = cfg.associations[path.extname(file).toLowerCase()];
  if (rule === 'code' || rule === 'rider' || rule === 'reveal') return rule;
  if (picture(file) || document.test(file)) return 'system';
  if (dotnet.test(file)) return 'rider';
  if (source.test(file) || !path.extname(file)) return 'code';
  return 'reveal';
}
export function executable(kind: 'code' | 'rider', cfg: Settings) {
  const local = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  const programs = process.env.ProgramFiles || 'C:\\Program Files';
  const names = kind === 'code' ? [path.join(programs, 'Microsoft VS Code', 'Code.exe'), path.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe')]
    : [path.join(local, 'Programs', 'Rider', 'bin', 'rider64.exe'), path.join(programs, 'JetBrains', 'Rider', 'bin', 'rider64.exe')];
  return [cfg.editors[kind], ...names].find(s => typeof s === 'string' && path.isAbsolute(s) && existsSync(s));
}
export function editorArgs(kind: 'code' | 'rider', t: Target) {
  if (!t.line) return [t.file];
  if (kind === 'code') return ['--goto', `${t.file}:${t.line}:${t.col || 1}`];
  return ['--line', String(t.line), ...(t.col ? ['--column', String(t.col)] : []), t.file];
}
function launch(ui: Settings['ui'], program: string, args: string[], checkEditor = false) {
  return new Promise<void>((resolve, reject) => {
    const env = { ...process.env };
    if (checkEditor) { delete env.ELECTRON_RUN_AS_NODE; delete env.VSCODE_CLI; }
    const proc = spawn(program, args, { shell: false, windowsHide: false, detached: true, stdio: 'ignore', env });
    proc.once('error', reject);
    proc.once('spawn', () => {
      proc.unref();
      if (!checkEditor) return resolve();
      // Editor launchers often hand off to a running instance and exit 0.
      // Catch an immediate failure without waiting for the editor to close.
      const timer = setTimeout(resolve, 600);
      proc.once('exit', code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(Error(ui.launchFailed(path.basename(program), code)));
      });
    });
  });
}
export async function openTarget(t: Target, cfg: Settings, override?: Editor | 'choose') {
  const { ui } = cfg;
  const file = await realpath(t.file);
  if (/^[\\/]{2}/.test(file)) throw new Error(ui.networkPath);
  const info = await stat(file);
  const win = process.platform === 'win32';
  const system = process.env.SystemRoot || 'C:\\Windows';
  const explorer = path.join(system, 'explorer.exe');
  const reveal = () => win ? launch(ui, explorer, ['/select,', file]) : launch(ui, process.platform === 'darwin' ? 'open' : 'xdg-open', [path.dirname(file)]);
  if (info.isDirectory() && override === 'reveal') return reveal();
  if (info.isDirectory() && override !== 'code' && override !== 'rider') return launch(ui, win ? explorer : process.platform === 'darwin' ? 'open' : 'xdg-open', [file]);
  if (!info.isDirectory() && (!info.isFile() || unsafe.test(file))) return reveal();
  const kind = override ?? editorFor(file, cfg);
  const inEditor = async (editor: 'code' | 'rider') => {
    const exe = executable(editor, cfg);
    if (!exe) throw new Error(ui.missingEditor(editor));
    await launch(ui, exe, editorArgs(editor, { ...t, file }), true);
    if (win && info.isFile()) await revealEditorWindow(exe, file);
  };
  const afterChoice = async (editor: 'code' | 'rider') => {
    const exe = executable(editor, cfg);
    // OAIF_EXEC already asked Windows to open the document. Avoid a second
    // launch if it is visible, but replay location arguments the picker loses.
    if (!exe || (!t.line && await revealEditorWindow(exe, file))) return;
    await inEditor(editor);
  };
  const configured = cfg.associations[path.extname(file).toLowerCase()];
  if (win && (override === 'choose' || (!override && !configured))) {
    // The first click always goes through Open With. Later retain editor
    // navigation for line references and avoid executing scripts via the shell.
    const fallback = (t.line || script.test(file) || !path.extname(file))
      ? (kind === 'rider' ? 'rider' : 'code') : undefined;
    return openByExtension(file, cfg.agentDir, override === 'choose', { launch: inEditor, afterChoice, fallback }, windowsOpen, ui);
  }
  if (kind === 'code' || kind === 'rider') {
    await inEditor(kind);
    return 'opened' as const;
  }
  if (kind !== 'system' || !(picture(file) || document.test(file))) return reveal();
  return win ? windowsOpen(file, 'default', ui)
    : launch(ui, process.platform === 'darwin' ? 'open' : 'xdg-open', [file]);
}
