# Pi Unified Render

English | [简体中文](README.zh-CN.md)

Copy complete code blocks, open local paths, preview images, and attach clipboard screenshots to your next message in Pi. The extension changes what you see in the terminal without rewriting the original Markdown or changing Windows Terminal settings.

## Pi Unified plugin series

This package is part of the **Pi Unified plugin series**. Install either plugin independently:

- [`pi-unified-render`](https://github.com/Maklith/pi-unified-render) (this repository): code cards, local file links, image previews, and clipboard attachments.
- [`pi-unified-workflow`](https://github.com/Maklith/pi-unified-workflow): session goals, todos, interactive questions, background jobs, scheduled prompts, and subagents.

## Install

Requires Node.js 22.19 or later. Tested with Pi 1.11. Disable `pi-code-render` before enabling this extension.

```sh
pi install npm:pi-unified-render
```

Run `/reload` in an existing Pi session, then `/render status`. In fullscreen mode you can click the controls. In a regular terminal, or when buttons don't fit, use `/render` instead.

## Interface language

Like the Workflow panel, Render follows the system locale reported by Node.js `Intl`. Chinese locales such as `zh-CN` and `zh-TW` use Simplified Chinese. All other locales use English. To override this, set `"language": "en"` or `"language": "zh"` in `~/.pi/agent/pi-unified-render.json` and run `/reload`. Use `"auto"` or remove the setting to restore detection. This setting does not translate conversations, code, file names, or system dialogs.

## Usage

### Code cards

- `[Copy]` copies the entire source, including folded lines. `[Raw]` shows the Markdown source and `[Card]` restores highlighting. Blocks longer than 24 lines fold by default. Click `[Expand]` to see the rest.
- With the editor focused, press `Ctrl+Alt+C` to copy the most recently rendered block, or use `/render code` to choose one. When no block is available, Workflow can still handle the shortcut. `/bg-clear` always clears background notices.
- Copy, open, and cancellation confirmations appear in the footer for about 1.8 seconds. Errors appear as notifications.

### Local paths

Click a path in an assistant reply or tool result. Alt-click or use `/render files` to copy the path, reveal the file, choose an editor, or reopen the Windows **Open with** dialog. In fullscreen mode, dotted underlines turn solid on hover if the terminal supports SGR 4:4 and mouse motion reports.

Locations can use `path:42:8`, `path#L42C8`, or `path(42,8)`. Relative paths start at the session working directory. Put paths with spaces in inline code or Markdown links. Render checks ambiguous names against the local filesystem to avoid linking expressions like `obj.value` or `a/b`. Ordinary source code is left alone. Plain-text directory trees resolve `├──` and `└──` entries relative to their parents, starting at the root on the first line.

### Images and attachments

- Click an image path or `[Preview]` to decode the image. Render does not fetch remote images. Press `B` to switch between native graphics and a character thumbnail, `Esc` to close, or `O` to open a local original. The overlay uses Kitty or iTerm2 when detected by Pi, Sixel in local Windows Terminal, or true-color half blocks. If the terminal reports inaccurate cell sizes or the preview is blank, press `B` or set `"preview": "blocks"`.
- In the editor, press `Alt+V` to attach a screenshot. You can add several, preview them, remove one, or clear the queue. Key releases and repeats are ignored. Terminals without key state reporting coalesce duplicate inputs less than 70 ms apart. Use `/render paste` if the terminal intercepts the shortcut. `Ctrl+V` is unchanged.
- Type a message and press Enter. With an empty editor, Render submits “Please see the attached image(s).” or its Chinese equivalent. If the model cannot accept images, Render keeps the text and attachments. Slash commands, `!` commands, and programmatic input leave attachments queued.
- After sending, each image appears below its message with its number, dimensions when available, and a `[Preview]` button. History replay and `/reload` use the messages Pi still displays. Render stores no extra copy, adds no labels to the model input, and does not reinsert messages removed from view by compaction.

**Privacy and limits:** Windows clipboard BMPs are converted to PNG in memory. Render writes no temporary images. Switching sessions, reloading, or quitting clears unsent attachments. Sent images go to Pi, the selected model and its provider, and may remain in session history. Each input is limited to 24 MiB and 36 megapixels. Attachments are scaled to at most 2560 pixels on the longest edge, encoded as PNG or JPEG as needed, and limited to 6 MiB each. A message can include up to six queued images totaling 18 MiB. Model limits may be lower. Only the first frame of an animation is shown.

## Commands

| Command | Action |
| --- | --- |
| `/render`, `/render status` | Open the menu or check the preview protocol, terminal mode, and shortcuts |
| `/render code`, `/render files` | Select a code block or a recently displayed path |
| `/render open <path>`, `/render preview <image>` | Open the file actions menu or preview a local image |
| `/render paste`, `/render images`, `/render clear` | Paste, manage, or clear queued attachments |

## Configuration

Optional file: `~/.pi/agent/pi-unified-render.json`. Run `/reload` after editing. The paths below are examples:

```json
{
  "language": "auto",
  "fold": 24,
  "lineNumbers": true,
  "preview": "auto",
  "editors": {
    "code": "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    "rider": "C:\\Users\\YOUR_NAME\\AppData\\Local\\Programs\\Rider\\bin\\rider64.exe"
  },
  "associations": { ".cs": "rider", ".md": "code", ".zip": "reveal" }
}
```

`preview` accepts `auto`, `sixel`, or `blocks`. Use absolute paths to trusted executables in `editors`. Explicit extension mappings take precedence and can specify `code`, `rider`, or `reveal`.

On Windows, the first open of an unmapped document type shows **Open with**. After a successful choice, `~/.pi/agent/pi-unified-render.opened` stores the extension and an optional known editor ID, never the file path. Cancelling leaves the prompt available next time. Render recognizes VS Code and Rider, reuses them directly, and restores hidden or minimized windows by matching the executable and document name. Custom titles without the file name may prevent matching. Other apps follow the Windows association. A missing or broken association reopens the picker. Choosing once does not necessarily change the system default.

Subsequent opens of scripts and line references use an editor to preserve navigation and avoid running scripts via shell associations. Images preview first; opening the original invokes file selection. Folders open in Explorer. Executables are revealed rather than launched.

## Development and troubleshooting

Run `npm ci` and `npm test`. Pi supplies the SDK. Tests use the global npm installation of Pi by default. For other installations, set `PI_SDK_ROOT` to the `@earendil-works/pi-coding-agent` package directory. Tests use synthetic images and a mock clipboard and do not send content to a model.

`src/render.ts` wraps Markdown, user message, and tool rendering methods to obtain click coordinates. Only links and buttons intercept their own clicks. Other events go to the original component. The wrappers are removed on shutdown. Retest after upgrading Pi. If startup fails, run `pi --no-extensions` and disable the plugin or move its manually installed directory out of `extensions`.
