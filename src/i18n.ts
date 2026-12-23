// Match the Unified Workflow panel. Resolve once per settings load, not on each paint.
export function messages(language?: unknown, locale = Intl.DateTimeFormat().resolvedOptions().locale) {
  const zh = language === 'zh' || (language !== 'en' && /^zh(?:[-_]|$)/i.test(locale));
  const t = (en: string, cn: string) => zh ? cn : en;
  const lines = (count: number) => t(`${count} line${count === 1 ? '' : 's'}`, `${count} 行`);
  return {
    language: zh ? 'zh' : 'en',
    description: t('Code, paths and images · status / code / files / open <path> / preview <image> / paste / images / clear',
      '代码、路径与图片附件 · status / code / files / open <路径> / preview <图片> / paste / images / clear'),
    interactive: t('Use /render in the interactive Pi terminal.', '请在 Pi 交互终端使用 /render'),
    empty: t('No actions available.', '当前没有可操作的内容'),
    fullscreen: t('Fullscreen', '全屏'), regular: t('Regular', '普通'),
    status: (fold: number) => t(`Fold after ${lines(fold)} · Alt+V paste · Ctrl+Alt+C copy`, `${fold} 行折叠 · Alt+V 粘贴 · Ctrl+Alt+C 复制`),
    code: t('Code blocks', '代码块'), codeActions: t('Code actions', '代码操作'),
    copy: t('Copy', '复制'), copied: t('Copied', '已复制'),
    card: t('Card', '卡片'), raw: t('Raw', '原文'), expand: t('Expand', '展开'), collapse: t('Collapse', '收起'),
    lines, remaining: (n: number) => t(`${n} more line${n === 1 ? '' : 's'}`, `另有 ${n} 行`),
    markdownError: t('Incompatible Pi Markdown API', 'Pi Markdown API 不兼容'),

    paths: t('File paths', '文件路径'), recent: t('Recent paths', '最近显示的路径'),
    localPath: t('Enter a local path.', '请输入本地路径'),
    more: t('More', '更多'), open: t('Open', '打开'), original: t('Open original', '打开原图'),
    opened: (file: string) => t(`Opened: ${file}`, `打开：${file}`),
    cancelled: t('Open with cancelled', '已取消选择打开方式'),
    choose: t('Windows Open with…', 'Windows 打开方式…'),
    reveal: t('Show in file manager', '在资源管理器中定位'), copyPath: t('Copy path', '复制路径'),
    openWith: (app: string) => t(`Open in ${app}`, `用 ${app} 打开`),
    launchFailed: (app: string, code: number | null) => t(`Failed to start ${app} (${code})`, `${app} 启动失败 (${code})`),
    networkPath: t('Network paths are not supported.', '不支持网络路径'),
    missingEditor: (app: string) => t(`${app} not found. Set editors in pi-unified-render.json.`, `未找到 ${app}，请在 pi-unified-render.json 配置 editors`),
    pickerFailed: (code: string) => t(`Cannot start Windows Open with (${code}). Alt-click to choose an editor.`, `无法启动 Windows 打开方式 (${code})，请用 Alt+单击选择编辑器`),
    openFailed: (file: string, result: string) => t(`Windows could not open ${file}: ${result || 'no response'}`, `Windows 未能打开 ${file}：${result || '无返回值'}`),
    pickerBusy: t('Finish the Windows app selection for this file type first.', '该类型的文件正在打开，请先完成 Windows 选择'),

    paste: t('Paste image  Alt+V', '粘贴图片  Alt+V'), clipboard: t('System clipboard unavailable.', '系统剪贴板不可用'),
    noImage: t('No image on the clipboard. Copy a screenshot and press Alt+V.', '剪贴板中没有图片，请复制截图后按 Alt+V'),
    tooMany: t('Attach up to 6 images per message.', '每条消息最多附加 6 张图片'),
    tooLarge: t('Attachments exceed 18 MiB in total.', '附件合计超过 18 MiB'),
    model: t('Choose a model that accepts images. Your text and attachments have been kept.', '当前模型不支持图片。请切换视觉模型，附件和输入已保留。'),
    prompt: t('Please see the attached image(s).', '请查看附图。'),
    queue: t('Pending attachments', '待发送附件'), attachments: t('Attachments', '附件'), reading: t('Reading', '正在读取'),
    screenshot: t('Screenshot', '截图'), clear: t('Clear', '清空'), clearAll: t('Clear attachments', '清空附件'), remove: t('Remove', '移除'),
    image: t('Image', '图片'), attached: t('Attached image', '附图'), imageActions: t('Image actions', '图片操作'),
    sent: t('Sent image', '已发送图片'), preview: t('Preview', '预览'),
    decoding: t('Decoding…', '正在解码…'), previewError: (reason: string) => t(`Preview failed: ${reason}`, `无法预览：${reason}`),
    openOriginal: t('Original O', '原图 O'), toggle: t('Switch B', '切换 B'), close: t('Close Esc', '关闭 Esc'),
    localImage: t('Choose a local image of at most 24 MiB.', '仅支持 24 MiB 以内的本地图片'),
    imageSize: t('Image is empty or exceeds 24 MiB.', '图片为空或超过 24 MiB'),
    bmpShort: t('Incomplete BMP header.', 'BMP 图片头不完整'), bmpHeader: t('Invalid or unsupported BMP header.', 'BMP 图片头无效或不受支持'),
    bmpSize: t('Invalid BMP dimensions or more than 36 megapixels.', 'BMP 尺寸无效或超过 3600 万像素'),
    bmpDecode: t('Cannot decode BMP. Take a new screenshot or copy a PNG.', '无法解码 BMP 图片，请重新截图或复制 PNG 图片'),
    unsupported: t('Unsupported image format.', '不支持此图片格式'), compressedSize: t('Compressed image exceeds 6 MiB.', '压缩后图片仍大于 6 MiB'),
    rgb: t('Invalid RGB data.', '无效的 RGB 数据'), palette: t('Sixel palette limit exceeded.', 'Sixel 调色板超限'),
  };
}

export const systemMessages = messages();
