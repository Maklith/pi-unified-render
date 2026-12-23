# Pi Unified Render

[English](README.md) | 简体中文

在 Pi 终端里复制完整代码、点击路径打开文件、预览图片，或把剪贴板截图附到下一条消息。插件只改变本地显示，不改写对话中的 Markdown，也不更改 Windows Terminal 设置。

## Pi Unified 插件系列

本插件属于 **Pi Unified 插件系列**，各插件可独立安装：

- [`pi-unified-render`](https://github.com/Maklith/pi-unified-render)（本仓库）：代码卡片、本地路径、图片预览和截图附件。
- [`pi-unified-workflow`](https://github.com/Maklith/pi-unified-workflow)：会话目标、待办、交互提问、后台任务、定时提示和子代理。

## 安装

需要 Node.js 22.19 或更高版本，已在 Pi 1.11 上测试。不要与 `pi-code-render` 同时启用。

```sh
pi install npm:pi-unified-render
```

在已打开的 Pi 会话中执行 `/reload`，再运行 `/render status`。全屏模式支持鼠标，普通模式或窗口太窄放不下按钮时，可使用 `/render` 菜单。

## 界面语言

与 Workflow 面板一样，插件默认读取 Node.js `Intl` 报告的系统区域设置。中文区域（如 `zh-CN`、`zh-TW`）显示简体中文，其他区域显示英文。要固定语言，请在 `~/.pi/agent/pi-unified-render.json` 中设置 `"language": "zh"` 或 `"language": "en"`，然后执行 `/reload`。设为 `"auto"` 或删除该项即可恢复自动识别。这个选项不会翻译对话、代码、文件名或系统对话框。

## 使用

### 代码卡片

- `[复制]` 复制完整源码，包括折叠部分。`[原文]` 显示 Markdown 源码，`[卡片]` 切回高亮视图。默认超过 24 行折叠，点击 `[展开]` 查看全部。
- 在编辑器中按 `Ctrl+Alt+C` 复制最近渲染的代码块，或运行 `/render code` 自选。没有代码块时快捷键仍可交给 Workflow；`/bg-clear` 随时可清理后台提示。
- 复制、打开文件和取消选择的提示在底部状态栏显示约 1.8 秒。失败时显示错误通知。

### 本地路径

点击助手回复或工具结果中的路径。按住 `Alt` 单击，或使用 `/render files` 打开操作菜单，可复制路径、定位文件、选择编辑器或重新调用 Windows「打开方式」。全屏下默认点状下划线，悬停时变为实线，需要终端支持 SGR 4:4 和鼠标移动报告。

支持 `path:42:8`、`path#L42C8` 和 `path(42,8)`。相对路径从会话工作目录解析。含空格的路径建议放在行内反引号或 Markdown 链接中。插件会检查有歧义的本地名称是否存在，避免将 `obj.value`、`a/b` 等表达式误作路径。普通源码不标记路径；纯文本目录树以首行路径为根，按 `├──` / `└──` 的层级解析子项。

### 图片与附件

- 点击图片路径或 `[预览]` 才解码图片，不自动请求外链。`B` 切换原生图像和字符缩略图，`Esc` 关闭，`O` 打开本地原图。预览使用独立浮层，优先使用 Pi 检测到的 Kitty/iTerm2 协议，本地 Windows Terminal 可使用 Sixel，其他终端使用真彩色半块字符。若终端报告的像素尺寸不准确或预览空白，按 `B` 或设置 `"preview": "blocks"`。
- 在编辑器按 `Alt+V` 添加截图，可连续添加、预览、移除或清空。松键和自动重复事件会被忽略；不报告按键状态的终端会合并间隔小于 70 毫秒的重复输入。若快捷键被终端拦截，使用 `/render paste`。`Ctrl+V` 不变。
- 输入说明后按 Enter 发送。空输入时使用当前界面语言的提示「请查看附图。」或 “Please see the attached image(s).”。不支持图片的模型会阻止提交并保留输入和附件。`/` 命令、`!` 命令及程序注入的输入不取走附件。
- 发送后，每张图片在对应消息下显示序号、可读取的尺寸和 `[预览]`。历史回放及 `/reload` 从当前可见的会话记录恢复，不另存副本，不把提示行发给模型，也不重新插入已被压缩移出视图的消息。

**隐私与限制：** Windows 剪贴板 BMP 在内存中转成 PNG，不写临时图片。切换会话、重载或退出会清空未发送的附件。发送后图片会交给 Pi、所选模型及其提供商，可能保存在会话历史中。单张输入最多 24 MiB、3600 万像素；最长边缩至不超过 2560 像素，优先 PNG，必要时转 JPEG。转换后单张最多 6 MiB，每条消息最多 6 张、合计 18 MiB。模型可能有更严格限制。动画仅显示首帧。

## 命令

| 命令 | 用途 |
| --- | --- |
| `/render`、`/render status` | 打开菜单或查看预览协议、终端模式及快捷键 |
| `/render code`、`/render files` | 选择代码块或最近显示的路径 |
| `/render open <路径>`、`/render preview <图片>` | 打开文件操作菜单或预览本地图片 |
| `/render paste`、`/render images`、`/render clear` | 粘贴、管理或清空待发送附件 |

## 配置

可选文件 `~/.pi/agent/pi-unified-render.json`，修改后执行 `/reload`。以下路径仅为示例：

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

`preview` 支持 `auto`、`sixel` 和 `blocks`。`editors` 只使用可信程序的绝对路径。显式扩展名映射优先，可指定 `code`、`rider` 或 `reveal`。

在 Windows 上，首次打开未映射的普通文件时会弹出「打开方式」。选择成功后，`~/.pi/agent/pi-unified-render.opened` 只记录扩展名和可识别的编辑器标识，不记录文件路径。取消后下次重试。若识别出 VS Code 或 Rider，后续直接使用该编辑器，并按程序路径和文档名恢复隐藏或最小化的窗口；自定义窗口标题不含文件名时可能无法匹配。其他应用使用系统关联，关联损坏时重新询问。选择一次不等于更改系统默认应用。

脚本和带行号的文件后续优先交给编辑器，避免通过系统关联执行脚本。点击图片先预览，打开原图时再选择程序。文件夹在资源管理器中打开，可执行文件只定位、不运行。

## 开发与故障排查

运行 `npm ci` 和 `npm test`。Pi 提供 SDK；测试默认使用全局 npm 安装的 Pi，也可设置 `PI_SDK_ROOT` 指向 `@earendil-works/pi-coding-agent` 包目录。测试使用合成图片和模拟剪贴板，不向模型发送内容。

`src/render.ts` 包装 Markdown、用户消息和工具组件的渲染方法，以获得点击坐标。只有路径和按钮优先处理自己的点击，其余事件交还原组件。插件关闭时撤销包装。升级 Pi 后建议重新测试。若无法启动，可先运行 `pi --no-extensions`，再禁用插件或将手动安装的目录移出 `extensions`。
