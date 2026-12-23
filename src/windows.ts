import { execFile } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { systemMessages } from './i18n.ts';

const execute = promisify(execFile);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const psArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command'];
// Keep transcript data out of the PowerShell command line. The Windows shell
// receives the canonical path as a Unicode string, never a command or URL.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$file = $env:PI_RENDER_OPEN_PATH
$mode = $env:PI_RENDER_OPEN_MODE
Remove-Item Env:PI_RENDER_OPEN_PATH,Env:PI_RENDER_OPEN_MODE
if ($mode -eq 'default') {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $file
  $info.UseShellExecute = $true
  $info.Verb = 'open'
  $info.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Normal
  $info.ErrorDialog = $false
  try {
    [void][System.Diagnostics.Process]::Start($info)
    'opened'; exit 0
  } catch {
    $err = $_.Exception.GetBaseException()
    if ($err.NativeErrorCode -eq 1223) { 'cancelled'; exit 0 }
    # Missing or broken association: offer the user a real choice instead.
  }
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PiOpenWith {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct OpenAsInfo {
    public string file;
    public string fileClass;
    public uint flags;
  }
  [DllImport("shell32.dll", ExactSpelling = true)]
  private static extern int SHOpenWithDialog(IntPtr parent, ref OpenAsInfo info);
  public static int Show(string file) {
    var info = new OpenAsInfo { file = file, flags = 0x04 | 0x01 }; // OAIF_EXEC | OAIF_ALLOW_REGISTRATION
    return SHOpenWithDialog(IntPtr.Zero, ref info);
  }
}
'@
$hr = [PiOpenWith]::Show($file)
if ($hr -eq 0) {
  # Windows may record a one-time selection without changing the system
  # association. Recognise only the two supported editors, never run a
  # command or executable path taken from the registry.
  $choice = 'chosen'
  $ext = [IO.Path]::GetExtension($file)
  if ($ext) {
    $key = $null
    try {
      $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\' + $ext + '\OpenWithList')
      if ($key) {
        $order = $key.GetValue('MRUList')
        if ($order) {
          $app = $key.GetValue($order.Substring(0,1))
          if ($app -eq 'Code.exe') { $choice = 'chosen:code' }
          elseif ($app -eq 'rider64.exe' -or $app -eq 'rider.exe') { $choice = 'chosen:rider' }
        }
      }
    } catch {} finally { if ($key) { $key.Dispose() } }
  }
  $choice
}
elseif ($hr -eq 1 -or $hr -eq -2147023673) { 'cancelled' }
else { 'HRESULT 0x{0:X8}' -f $hr }
`;
type KnownEditor = 'code' | 'rider';
export type OpenResult = 'chosen' | `chosen:${KnownEditor}` | 'opened' | 'cancelled';
export async function windowsOpen(file: string, mode: 'choose' | 'default', ui = systemMessages): Promise<OpenResult> {
  // STARTF_USESHOWWINDOW/SW_HIDE can propagate to the application the
  // picker starts. The bridge itself must not request a hidden launch.
  const { stdout } = await execute(powershell, [...psArgs, script], {
    windowsHide: false, shell: false, env: { ...process.env, PI_RENDER_OPEN_PATH: file, PI_RENDER_OPEN_MODE: mode },
  }).catch((err: NodeJS.ErrnoException) => { throw Error(ui.pickerFailed(err.code ?? 'PowerShell')); });
  const result = stdout.trim();
  if (result === 'chosen' || result === 'chosen:code' || result === 'chosen:rider' || result === 'opened' || result === 'cancelled') return result;
  throw Error(ui.openFailed(path.basename(file), result));
}

// A running single-instance editor can accept a file but keep its window
// hidden. MainWindowHandle excludes hidden windows. Match the exact editor
// executable AND document name before restoring a top-level editor window.
const restoreScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
using System.Text.RegularExpressions;
public static class EditorWindow {
  delegate bool Callback(IntPtr h, IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb, IntPtr param);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int command);
  public static bool Reveal(string exe, string file) {
    var pattern = new Regex(@"(?:^|[\s\\/\[—–])" + Regex.Escape(file) + @"(?=$|[\s\]—–])", RegexOptions.IgnoreCase);
    var title = new StringBuilder(1024);
    bool visible = false;
    EnumWindows(delegate(IntPtr h, IntPtr unused) {
      if (GetWindowText(h, title, title.Capacity) == 0 || !pattern.IsMatch(title.ToString())) return true;
      int id; GetWindowThreadProcessId(h, out id);
      try {
        using (var p = Process.GetProcessById(id)) {
          if (!String.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase)) return true;
        }
      } catch { return true; }
      if (!IsWindowVisible(h) || IsIconic(h)) ShowWindowAsync(h, 9); // SW_RESTORE
      visible = IsWindowVisible(h) && !IsIconic(h);
      return !visible;
    }, IntPtr.Zero);
    return visible;
  }
}
'@
for ($i=0; $i -lt 10; $i++) {
  if ([EditorWindow]::Reveal($env:PI_RENDER_EDITOR, $env:PI_RENDER_DOCUMENT)) { 'visible'; exit 0 }
  Start-Sleep -Milliseconds 100
}
'unknown'
`;
export async function revealEditorWindow(exe: string, file: string) {
  // A custom title format or restricted window enumeration is not proof of
  // failure. Never fall back to showing a random window of the same process.
  const result = await execute(powershell, [...psArgs, restoreScript], {
    shell: false, timeout: 4500,
    env: { ...process.env, PI_RENDER_EDITOR: exe, PI_RENDER_DOCUMENT: path.basename(file) },
  }).catch(() => undefined);
  return result?.stdout.trim() === 'visible';
}

const pending = new Set<string>();
// Persist only extensions and optional known-editor IDs, never file paths.
// Append so concurrent Pi sessions cannot lose each other's choices.
export async function openByExtension(file: string, agentDir: string, forcePicker: boolean,
    editor: { launch: (kind: KnownEditor) => Promise<void>; afterChoice?: (kind: KnownEditor) => Promise<void>; fallback?: KnownEditor } | undefined,
    open = windowsOpen, ui = systemMessages): Promise<OpenResult> {
  const ext = path.extname(file).toLowerCase();
  const key = ext || '<no-extension>';
  const history = path.join(agentDir, 'pi-unified-render.opened');
  if (pending.has(key)) throw Error(ui.pickerBusy);
  pending.add(key);
  try {
    const data = await readFile(history, 'utf8').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return '';
      throw err;
    });
    const record = data.split(/\r?\n/).findLast(line => line.split('\t', 1)[0] === key);
    const saved = record?.split('\t')[1];
    const kind = saved === 'code' || saved === 'rider' ? saved : editor?.fallback;
    let choose = forcePicker || !record;
    if (!choose && editor && kind) {
      try { await editor.launch(kind); return 'opened'; }
      catch { choose = true; } // Missing/failed editor: let Windows offer alternatives.
    }
    const result = await open(file, choose ? 'choose' : 'default', ui);
    if (result === 'chosen:code' || result === 'chosen:rider') {
      await editor?.afterChoice?.(result === 'chosen:code' ? 'code' : 'rider');
    }
    if (result.startsWith('chosen')) {
      const next = result === 'chosen' ? key : `${key}\t${result.slice(7)}`;
      if (record !== next) await appendFile(history, next + '\n', 'utf8');
    }
    return result;
  } finally { pending.delete(key); }
}
