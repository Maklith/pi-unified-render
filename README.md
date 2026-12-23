# pi-unified-render

Pi 1.11 的全屏终端扩展。增强本地显示，不改写对话里的 Markdown，不覆盖 Windows Terminal 设置。普通终端模式可用 `/render` 菜单代替鼠标。

## Pi Unified 插件系列

`pi-unified-render` 是 **Pi Unified 插件系列**的一部分。插件彼此独立安装，各自聚焦 Pi 开发工作流：

- **pi-unified-render**（本仓库）：代码卡片、文件路径交互、图片预览与剪贴板截图。
- **pi-unified-workflow**（[Maklith/pi-unified-workflow](https://github.com/Maklith/pi-unified-workflow)）：会话目标、待办、后台任务、计划任务和子代理。

## 安装与使用

- 代码块：`[复制]` 复制完整源码，复制代码或路径后，底部状态栏显示「已复制」约 1.8 秒，不向对话区追加通知。`[原文]` 切换纯文本，超过 24 行可以展开。在编辑器内按 `Ctrl+Alt+C` 复制最近渲染的代码块，`/render code` 选择代码块。没有代码块时快捷键仍交给 `pi-unified-workflow`，清理后台提示随时可用 `/bg-clear`。极窄的终端可能放不下全部按钮。
- 文件：打开文件或取消选择打开方式后，提示与「已复制」共用底部状态栏，约 1.8 秒后消失。打开失败仍显示错误通知。全屏模式下本地路径默认点状下划线，鼠标悬停时显示实线（需要终端支持 SGR 4:4 和鼠标移动报告）。点击助手回复或工具结果中的本地路径，`Alt` + 单击或 `/render files` 可重新调出 Windows 打开方式、选编辑器、定位目录、复制路径。支持 `path:42:8`、`path#L42C8`、`path(42,8)`。含空格的路径建议放在行内反引号或 Markdown 链接里。相对路径按当前会话工作目录解析。为避免将 `obj.value`、`a/b` 等代码误作路径，会检查有歧义的本地名称和空格路径是否存在。普通源码不标记路径；纯文本目录树（首行是根路径，后续用 `├──` / `└──` 分支）按上级目录解析，单击目录打开资源管理器，单击文件打开对应程序。
- 图片：点击图片路径或 `[预览]` 后才解码。`B` 在原生图像和字符缩略图间切换，`Esc` 关闭，有本地文件时 `O` 打开原图。原生预览通过独立浮层显示，Windows Terminal 优先使用 Sixel，其他终端使用 Pi 检测到的 Kitty/iTerm2 或真彩色半块字符。某些终端不报告真实像素尺寸，预览可能偏小或偏大。若画面空白按 `B`，或设置 `preview: "blocks"`。不自动请求外链。
- 附件：在编辑器中按 `Alt+V` 添加剪贴板截图，支持多张。忽略松键和自动重复事件；不报告按键状态的终端会合并间隔小于 70 毫秒的重复输入。Windows 剪贴板返回的 BMP 位图会先在内存中转换成 PNG。终端未透传快捷键时可用 `/render paste`。可预览、移除、清空。输入文字按 Enter，或空输入按 Enter 使用“请查看附图。”。`Ctrl+V` 不变。非视觉模型会拦截提交。附件在内存中处理，插件不写临时图片；发送后作为消息内容交给 Pi、所选模型及其提供商，可能保存到会话历史。切换会话、重载或退出会清空未发送的附件。`/` 命令、`!` 命令和程序注入的输入不取走附件。
- 已发送图片：用户消息下方逐张显示「已发送图片 1/2 · 宽×高」和 `[预览]`，点击查看对应原消息中的图片，按 `Esc` 关闭。尺寸无法从图片头读取时仅显示序号。历史回放和 `/reload` 从 Pi 当前显示的消息恢复，不额外保存副本，也不把提示写进发给模型的文字。已被压缩移出当前对话视图的消息不会重新插入。
- 限制：单张输入 24 MiB、3600 万像素以内；按最长边 2560 等比缩小，优先 PNG，必要时转 JPEG。每条消息最多 6 张、转换后合计不超过 18 MiB。模型可能有更严格限制。动画仅显示首帧。

## 命令

`/render` 打开菜单。子命令：`status`、`code`、`files`、`open <路径>`、`preview <本地图片>`、`paste`、`images`、`clear`。

## 配置

可选配置 `~/.pi/agent/pi-unified-render.json`，示例：

```json
{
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

`editors` 使用本机可信程序的绝对路径。`preview` 可为 `auto`、`sixel` 或 `blocks`。扩展名映射支持 `code`、`rider`、`reveal`。在 Windows 上，未指定映射的普通文件按扩展名首次打开时调用系统「打开方式」。选择成功后把扩展名写入 `~/.pi/agent/pi-unified-render.opened`，不保存文件路径；取消后会重试。若 Windows 的「打开方式」最近记录可识别为 VS Code 或 Rider，会同时记下对应的编辑器标识，以后直接使用该编辑器。首次选择和后续打开文件时，插件会按编辑器程序路径与文档名匹配窗口，恢复隐藏或最小化的目标窗口。自定义标题不含文件名时无法自动识别。其他程序使用 Windows 默认关联；未关联或关联损坏时再次弹出选择器。选择一次不等于修改系统默认应用。已选择过的脚本和带行号的文件走编辑器，保留定位能力，避免通过系统关联执行脚本。图片单击仍是预览，打开原图时使用系统选择；文件夹打开资源管理器，可执行文件只定位。显式指定的编辑器和扩展名映射优先。编辑配置后运行 `/reload`。

```sh
pi install npm:pi-unified-render
```

在已打开的 Pi 会话中运行 `/reload` 以启用。不要与旧插件 `pi-code-render` 同时启用。

从本仓库开发时运行 `npm ci`、`npm test`。Pi SDK 由宿主提供，无需在插件包中捆绑。

## 功能

渲染适配集中在 `src/render.ts`。Pi 的公共 Markdown transformer 本身无法提供组件坐标；插件包装 Markdown、用户消息和工具组件的渲染方法。工具卡的路径和按钮优先处理自身区域的单击，其余事件交还当前的卡片处理器，避免会话压缩后被整卡拦截。关闭时撤销自己的包装。升级 Pi 后建议重新运行测试。若无法启动，先使用 `pi --no-extensions`，然后将本插件目录移出 `extensions`。
