import assert from 'node:assert/strict';
import test from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join, resolve, sep } from 'node:path';
import { mkdtempSync, rmdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { messages } from '../src/i18n.ts';
import { openByExtension } from '../src/windows.ts';
import { tmpdir } from 'node:os';
import { setImmediate as tick } from 'node:timers/promises';
import sharp from 'sharp';
import { parseTarget, scan, href, settings, editorArgs, editorFor } from '../src/files.ts';

const cwd = resolve(import.meta.dirname, '..');
const sdk = process.env.PI_SDK_ROOT || join(execFileSync('npm root -g', {shell:true,encoding:'utf8'}).trim(), '@earendil-works/pi-coding-agent');
const fromSDK = file => import(pathToFileURL(join(sdk, 'dist', file)).href);
const tui = await import(pathToFileURL(createRequire(join(sdk,'package.json')).resolve('@earendil-works/pi-tui')).href);
const api = await fromSDK('index.js');
const { loadExtensions } = await fromSDK('core/extensions/loader.js');
const themes = await fromSDK('modes/interactive/theme/theme.js');
themes.initTheme('dark');
const { theme } = themes;
// Keep locale-sensitive assertions independent of the developer's agent settings.
const originalDir = process.env.PI_CODING_AGENT_DIR;
const dir = mkdtempSync(join(tmpdir(), 'pur-lang-'));
const configure = language => writeFileSync(join(dir, 'pi-unified-render.json'), JSON.stringify({language}));
process.env.PI_CODING_AGENT_DIR = dir;
test.after(() => {
  if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalDir;
  rmSync(dir, { recursive:true, force:true });
});
configure('zh');
const { extensions, errors } = await loadExtensions([join(cwd, 'index.ts'), join(cwd, 'test/fixture.ts')], cwd);
assert.deepEqual(errors, []);
const ext = extensions[0], lib = globalThis.__renderTests;
const cfg = settings(cwd);
const transform = (text, availableWidth) => ext.markdownTransformer.transformer(text, {messageType:'assistant',availableWidth});
const md = text => new tui.Markdown(text,1,0,api.getMarkdownTheme(),undefined,{transform});
const png = await sharp({create:{width:19,height:13,channels:3,background:'#f76032'}}).png().toBuffer();
const waitFor = async check => { for (let i=0;i<60;i++) { if (check()) return; await new Promise(r=>setTimeout(r,5)); } assert.fail('timeout'); };
const mock = () => {
  const notices = [], statuses = new Map(), writes = [], ui = new tui.TuiAltScreen({ columns:80, rows:32, write: s=>writes.push(s) });
  ui.requestRender = () => {};
  let focus = {getText:()=> 'hello', onSubmit(){}}, widget, listener, editor = '', selection;
  ui.setFocus(focus);
  const ctx = {mode:'tui',hasUI:true,cwd,model:{input:['text','image']},ui:{theme,
    setStatus:(key,value)=>value===undefined?statuses.delete(key):statuses.set(key,value),
    notify:(...args)=>notices.push(args),setWidget:(_k,f)=>widget=f?.(ui,theme),
    onTerminalInput:f=>{ listener=f; return ()=>{listener=undefined}; },
    getEditorText:()=>editor,setEditorText:t=>editor=t, select:async (title,items)=>{ selection={title,items}; },
  }};
  const event = (name, data={}) => ext.handlers.get(name)[0]({type:name,...data},ctx);
  return {ctx,ui,notices,statuses,writes,event,focus,get widget(){return widget},get listener(){return listener},get selection(){return selection}};
};
const click = async (component, lines, keyword, opts={}) => {
  const y = lines.findIndex(s=>plain(s).includes(keyword));
  assert.ok(y>=0, `${keyword} absent: ${lines.map(plain).join('\n')}`);
  const x = tui.visibleWidth(plain(lines[y]).split(keyword)[0])+1;
  const res = component.handleMouse({type:'click',button:'left',width:80,height:lines.length,x,y,...opts});
  assert.ok(res?.handled, `${keyword} hit failed (${x},${y})`); await tick();
};

test('locale detection, fallback, explicit overrides and bilingual docs', () => {
  for (const locale of ['zh','zh-CN','zh-Hant-TW','ZH_HK']) assert.equal(messages('auto',locale).copy,'复制');
  for (const locale of ['en-US','ja-JP','de','']) assert.equal(messages(undefined,locale).copy,'Copy');
  assert.equal(messages('en','zh-CN').copy,'Copy');
  assert.equal(messages('zh','en-US').copy,'复制');
  assert.equal(messages('invalid','fr').copy,'Copy');
  assert.equal(settings(cwd).ui.language, Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh')?'zh':'en');
  const docs = ['README.md','README.zh-CN.md'].map(name=>readFileSync(join(cwd,name),'utf8'));
  assert.match(docs[0],/English \| \[简体中文\]\(README.zh-CN.md\)/);
  assert.match(docs[1],/\[English\]\(README.md\) \| 简体中文/);
  const [en,zh] = docs.map(doc=>JSON.parse(doc.match(/```json\s+([\s\S]*?)```/)[1]));
  assert.equal(en.language,'auto'); assert.deepEqual(en,zh);
});
test('English override: command, cards, file actions, image history and attachment controls',async()=>{
  configure('en');
  const h=mock(), clip=tui.getNativeClipboard(), saved=clip?.getImage;
  try {
    const loaded=await loadExtensions([join(cwd,'index.ts')],cwd);
    assert.deepEqual(loaded.errors,[]);
    assert.match(loaded.extensions[0].commands.get('render').description,/Code, paths and images/);
    const command=args=>ext.commands.get('render').handler(args,h.ctx);
    await h.event('session_start');
    await command('status'); assert.match(h.notices.at(-1)[0],/Fullscreen · Fold after 24 lines/);
    await command(''); assert.match(h.selection.items.join(' '),/Code blocks.*File paths.*Paste image/);
    const m=md('```ts\nconst text = "中文";\n```');
    const rows=m.render(80); assert.match(rows.map(plain).join(''),/1 line.*\[Copy\].*\[Raw\].*中文/);
    await click(m,rows,'[Raw]'); assert.match(m.render(80).map(plain).join(''),/\[Card\]/);
    await command('open ./中文.ts'); assert.match(h.selection.title,/中文.ts$/);
    assert.match(h.selection.items.join(' '),/Copy path.*Open in Rider/);
    const image={type:'image',mimeType:'image/png',data:png.toString('base64')};
    h.ctx.sessionManager={getEntry:()=>({type:'message',message:{role:'user',content:[image]}})};
    const old=new api.UserMessageComponent('中文',api.getMarkdownTheme(),1,[],'stored');
    assert.match(old.render(70).map(plain).join(''),/中文.*Sent image 1\/1 · 19×13.*\[Preview\]/);
    if(clip){
      clip.getImage=async()=>png;
      await command('paste');
      assert.match(h.widget.render(80).map(plain).join(''),/Attachments.*Clear.*Screenshot.*Preview.*Remove/);
      let prompt; h.focus.getText=()=>''; h.focus.onSubmit=value=>{prompt=value;};
      h.listener('\r'); assert.equal(prompt,'Please see the attached image(s).');
      h.ctx.model.input=['text']; await h.event('input',{source:'interactive',text:'test'});
      assert.match(h.notices.at(-1)[0],/model that accepts images/);
    }
    await assert.rejects(lib.attachment(Buffer.from('<svg/>'),settings(dir).ui),/Unsupported image format/);
    configure('zh'); await h.event('session_start');
    await command('status'); assert.match(h.notices.at(-1)[0],/全屏 · 24 行折叠/);
  } finally {
    if(clip) clip.getImage=saved;
    await h.event('session_shutdown'); configure('zh');
  }
});
test('Windows, relative, URI, spaces, Chinese, location, unsafe inputs', () => {
  for (const text of ['src/示例.ts:42:8','./src/示例.ts#L42C8','./src/示例.ts(42,8)']) {
    const target = parseTarget(text,cwd);
    assert.equal(target.line,42); assert.equal(target.col,8);
    assert.deepEqual(parseTarget(href(target),cwd),target);
    assert.deepEqual(editorArgs('code',target),['--goto',`${target.file}:42:8`]);
    assert.deepEqual(editorArgs('rider',target),['--line','42','--column','8',target.file]);
  }
  for(const file of ['https://a.test/x.png','file://host/disk/x.png','\\\\share\\path','file:///C:/evil%00.exe','C:/x.ps1:stream']) assert.equal(parseTarget(file,cwd),undefined);
  assert.equal(scan('C:\\My Files\\示例.cs:23:4: error',cwd)[0].target.line,23);
  assert.equal(scan('https://www.example.com/a.cs',cwd).length,0);
  for (const name of ['a.exe','a.lnk','a.CPL','a.url']) assert.equal(editorFor(name,cfg),'reveal');
  assert.equal(editorFor('a.cmd',cfg),'code'); assert.equal(editorFor('a.axaml',cfg),'rider'); assert.equal(editorFor('a.pdf',cfg),'system');
});
test('Open With: cancel/error retry, persisted case-insensitive extension, reselect, line navigation',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pur-choice-'));
  const calls=[];
  const run=(file,answer,force=false,editor)=>openByExtension(file,dir,force,editor,async(f,mode)=>{
    calls.push([f,mode]); if (answer instanceof Error) throw answer; return answer;
  });
  try {
    await run('a.ts','cancelled'); await assert.rejects(run('a.ts',Error('picker failed')));
    await run('a.TS','chosen'); await run('b.ts','opened'); await run('b.ts','cancelled',true);
    await run('another.ts','opened'); await run('b.cs','chosen');
    await run('b.ts','opened',false,{fallback:'code',launch:async()=>calls.push(['b.ts','editor'])});
    assert.deepEqual(calls.map(c=>c[1]),['choose','choose','choose','default','choose','default','choose','editor']);
    assert.equal(readFileSync(join(dir,'pi-unified-render.opened'),'utf8'),'.ts\n.cs\n');
    await run('a.ts','chosen:code',true);
    const used=[];const editors={launch:async kind=>used.push(kind),afterChoice:async kind=>used.push('check:'+kind)};
    await run('c.TS','opened',false,editors);
    await run('c.ts','chosen:rider',true,editors);
    await run('d.ts','opened',false,editors);
    assert.deepEqual(used,['code','check:rider','rider']);
    await run('d.ts','cancelled',false,{launch:async()=>{throw Error('editor missing')}});
    assert.deepEqual(calls.at(-1),['d.ts','choose']);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('load Pi package, scope to interactive sessions and undo hooks', async () => {
  assert.ok(ext.commands.has('render')); assert.ok(!ext.shortcuts.has('ctrl+alt+c'));
  const h=mock(), before=tui.Markdown.prototype.render;
  h.ctx.mode='rpc'; await h.event('session_start'); assert.equal(tui.Markdown.prototype.render,before);
  h.ctx.mode='tui'; await h.event('session_start'); assert.deepEqual(h.notices,[]); assert.notEqual(tui.Markdown.prototype.render,before);
  await h.event('session_shutdown'); assert.equal(tui.Markdown.prototype.render,before); assert.equal(h.listener,undefined);
});
test('real Markdown: streaming, CJK wrapping, collapse / expand / raw, exact copy, cached render and selection', async () => {
  const h=mock(), clipboard=tui.getNativeClipboard(); let copied;
  const set=clipboard?.setText;
  if(clipboard) clipboard.setText=async t=>{copied=t;};
  await h.event('session_start');
  try {
    const source=Array.from({length:32},(_,i)=>`\tconst value${i} = "中文👀";`).join('\n');
    assert.equal(h.listener('\x1b[99;7u'), undefined);
    const markdown=md('```ts\nconst value');
    assert.match(markdown.render(80).map(plain).join(''),/复制/);
    markdown.setText('```ts\n'+source+'\n```');
    let lines=markdown.render(80); assert.equal(lines,markdown.render(80));
    assert.ok(!lines.join('').includes('pur-')); assert.match(lines.map(plain).join(''),/另有 8 行/);
    assert.equal(markdown.handleMouse({type:'drag',button:'left',x:78,y:0}),undefined);
    await click(markdown,lines,'[展开]'); lines=markdown.render(80); assert.match(lines.map(plain).join(''),/value31/);
    if (clipboard) {
      assert.equal(h.listener('\x1b[99;7u')?.consume, true);
      await tick(); assert.equal(copied,source); copied=undefined;
      await click(markdown,lines,'[复制]'); assert.equal(copied,source);
      assert.equal(h.statuses.get('pi-unified-render.copy'),'已复制');
      assert.equal(h.notices.length,0);
    }
    await click(markdown,lines,'[原文]'); lines=markdown.render(80); assert.match(lines.map(plain).join(''),/```ts/);
    await click(markdown,lines,'[卡片]');
    for (const w of [10,18,27,40,80,130]) for(const s of markdown.render(w)) assert.ok(tui.visibleWidth(s)<=w,`${w}: ${plain(s)}`);
    const unscoped=new tui.Markdown('```ts\nconst x = 0;\n```',0,0,api.getMarkdownTheme());
    assert.doesNotMatch(unscoped.render(80).map(plain).join(''),/复制/);
  } finally { if(clipboard) clipboard.setText=set; await h.event('session_shutdown'); assert.equal(h.statuses.size,0); }
});
test('Markdown links, bare paths, image labels, tools and code exclusion',async()=>{
  const h=mock(); await h.event('session_start');
  try {
    const m=md('文件 `src/中文 示例.ts:9:2` 和 [说明](./README.md:12)\n\n![截图](./sample.png)\n\n```txt\nsrc/nothing.ts\n```');
    const rows=m.render(80);
    await click(m,rows,'中文',{alt:true}); assert.ok(h.selection.title.endsWith('中文 示例.ts'));
    await click(m,rows,'说明',{alt:true}); assert.ok(h.selection.title.endsWith('README.md'));
    await click(m,rows,'预览',{alt:true}); assert.ok(h.selection.title.endsWith('sample.png'));
    const y=rows.findIndex(s=>s.includes('nothing'));
    assert.equal(m.handleMouse({type:'click',button:'left',x:10,y}),undefined);
    const tool=new api.ToolExecutionComponent('bash','test',{command:'example'},{},undefined,h.ui,cwd);
    tool.updateResult({content:[{type:'text',text:'src/foo.ts:42:2: error'}]});
    await click(tool,tool.render(80),'src/foo.ts',{alt:true}); assert.ok(h.selection.title.endsWith('foo.ts'));
    const read=new api.ToolExecutionComponent('read','read',{path:'img.png'},{},undefined,h.ui,cwd);
    read.updateResult({content:[{type:'image',mimeType:'image/png',data:png.toString('base64')}]});
    assert.match(read.render(80).map(plain).join(''),/预览/);
  } finally { await h.event('session_shutdown'); }
});
test('Edit path wins over a reinstalled card guard; other events still reach the guard', async()=>{
  const h=mock(), proto=api.ToolExecutionComponent.prototype;
  const previous=Object.getOwnPropertyDescriptor(proto,'handleMouse');
  await h.event('session_start');
  const edit=new api.ToolExecutionComponent('edit','edit',{path:'test/pi.test.mjs',edits:[{oldText:'a',newText:'b'}]},{},api.createEditToolDefinition(cwd),h.ui,cwd);
  try {
    edit.updateResult({content:[{type:'text',text:'edited'}],details:{diff:'-1 a\n+1 b'}});
    const rows=edit.render(100);
    const intercepted=[];
    proto.handleMouse=e=>{intercepted.push(e.type);return {handled:true};};
    await click(edit,rows,'pi.test.mjs',{alt:true});
    assert.deepEqual(intercepted,[],rows.map(plain).join('\n'));
    assert.equal(h.selection?.title,join(cwd,'test','pi.test.mjs'));
    for(const type of ['press','drag','release','click']) edit.handleMouse({type,button:'left',x:0,y:0});
    assert.deepEqual(intercepted,['press','drag','release','click']);
  } finally {
    await h.event('session_shutdown');
    if(previous) Object.defineProperty(proto,'handleMouse',previous); else delete proto.handleMouse;
  }
  assert.ok(!Object.hasOwn(edit,'handleMouse'));
});
test('no links on code expressions, commands, source rows or read contents',async()=>{
  const h=mock(); await h.event('session_start');
  try {
    const expressions=['obj.value','ctx.ui.notify','a/b','a / b','Ctrl+C/V','/render status','/reload','const p = "./src/files.ts"','foo.bar()','a/b/c','document.body','/api/v1/users'];
    const m=md(expressions.map(s=>'`'+s+'`').join(' ')+'\n\nobj.value a/b foo.bar\n\n```ts\nconst file = "./src/files.ts";\n```');
    const rows=m.render(100);
    for(const row of rows) assert.ok(!/\x1b\[4(?:;4;4|:4)?m/.test(row) && !row.includes('file:///'),plain(row));
    const read=new api.ToolExecutionComponent('read','test',{path:join(cwd,'index.ts')},{},undefined,h.ui,cwd);
    read.updateResult({content:[{type:'text',text:'const value = obj.value / a; const path = "./src/files.ts";'}]});
    read.setExpanded(true);
    const body=read.render(120).find(row=>plain(row).includes('obj.value'));
    assert.ok(body); assert.ok(!/\x1b\[4(?:;4;4|:4)?m/.test(body));
  } finally { await h.event('session_shutdown'); }
});
test('local directories, spaces, wrapping and tree entries retain their full targets',async()=>{
  const h=mock(); await h.event('session_start');
  const temp=mkdtempSync(join(tmpdir(),'pur 中文 目录 '));
  try {
    const root=temp+sep;
    assert.deepEqual(scan('目录 '+root+' → 打开',cwd).map(m=>m.target.file),[temp]);
    assert.deepEqual(scan('./src/ 与 ./index.ts',cwd).map(m=>m.target.file),[join(cwd,'src'),join(cwd,'index.ts')]);
    for(const [source,word,expected] of [[root,'目录',temp],['`'+root+'`','目录',temp],['`src`','src',join(cwd,'src')],['src/','src',join(cwd,'src')],['[目录](./src/)','目录',join(cwd,'src')],['`index.ts`','index.ts',join(cwd,'index.ts')]]){
      const m=md(source); const rows=m.render(34);
      await click(m,rows,word,{alt:true});assert.equal(h.selection.title,expected);
    }
    const m=md('```text\n'+cwd+sep+'\n├── index.ts\n├── src/\n│   └── files.ts\n└── test/\n```');
    const rows=m.render(80);
    for(const [word,expected] of [['pi-unified-render',cwd],['index.ts',join(cwd,'index.ts')],['src/',join(cwd,'src')],['files.ts',join(cwd,'src','files.ts')],['test/',join(cwd,'test')]]){
      await click(m,rows,word,{alt:true});assert.equal(h.selection.title,expected);
    }
    assert.ok(rows.every(s=>!s.includes('file:///')&&!s.includes('pur-')));
  } finally {rmdirSync(temp);await h.event('session_shutdown');}
});
test('Sixel bands, pixels, bounded block fallback and decoder failures',async()=>{
  const encoded=lib.sixel(Buffer.from([255,0,0,0,255,0]),1,2);
  assert.ok(encoded.startsWith('\x1bP0;0;0q')); assert.ok(encoded.endsWith('#0@$#1A\x1b\\'));
  const f=await lib.frame(png,30,6,'sixel'); assert.ok(f.sequence.includes('"1;1;19;13')); assert.ok(f.lines.length<=6);
  const b=await lib.frame(png,30,6,'blocks'); assert.ok(b.lines.length<=6); assert.ok(b.lines.every(s=>tui.visibleWidth(s)<=30));
  await assert.rejects(lib.attachment(Buffer.from('<svg/>')));
});
// Same BITMAPV5HEADER / BI_BITFIELDS layout as Pi's Windows clipboard.
// Bottom-up BGRX, no alpha mask: the unused zero byte must not hide pixels.
function windowsBmp() {
  const b=Buffer.alloc(146);
  b.write('BM'); b.writeUInt32LE(b.length,2); b.writeUInt32LE(138,10);
  b.writeUInt32LE(124,14); b.writeInt32LE(1,18); b.writeInt32LE(2,22);
  b.writeUInt16LE(1,26); b.writeUInt16LE(32,28); b.writeUInt32LE(3,30); b.writeUInt32LE(8,34);
  [0xff0000,0xff00,0xff].forEach((mask,i)=>b.writeUInt32LE(mask,54+4*i));
  b.set([255,0,0,0, 0,0,255,0],138);
  return b;
}
test('Windows clipboard BMP: pixel orientation, colors, opacity and dimension guards',async()=>{
  const item=await lib.attachment(windowsBmp());
  assert.equal(item.mimeType,'image/png'); assert.equal(item.width,1); assert.equal(item.height,2);
  const pixels=await sharp(Buffer.from(item.data,'base64')).ensureAlpha().raw().toBuffer();
  assert.deepEqual([...pixels],[255,0,0,255, 0,0,255,255]);
  const huge=windowsBmp();huge.writeInt32LE(-40_000_000,22);
  await assert.rejects(lib.attachment(huge,messages('zh')),/3600/);
  await assert.rejects(lib.attachment(windowsBmp().subarray(0,60),messages('zh')),/图片头/);
});
test('overlay commits Sixel outside transcript, B toggles blocks, Esc closes', async()=>{
  const h=mock();
  h.ctx.ui.custom=async (factory,opts)=>{
    let done=false; const component=factory(h.ui,theme,{},()=>{done=true});
    opts.onHandle({isFocused:()=>true,getBounds:()=>({row:3,col:2,width:60,height:14})});
    component.render(60);
    await waitFor(()=>{component.render(60); return h.writes.length>0;});
    assert.ok(h.writes[0].includes('\x1bP')); assert.equal(h.writes.length,1);
    component.handleInput('b'); await waitFor(()=>component.render(60).join('').includes('▀'));
    component.handleInput('\x1b'); assert.ok(done); component.dispose(); return false;
  };
  await lib.preview(h.ctx,'test.png',png,'sixel');
  h.writes.length=0;
  await lib.preview(h.ctx,'test.bmp',windowsBmp(),'sixel');
});
test('sent screenshots stay with their message across live display, resize, history and shutdown',async()=>{
  const h=mock(), proto=api.InteractiveMode.prototype;
  const before=proto.addMessageToChat, render=api.UserMessageComponent.prototype.render;
  const image={type:'image',mimeType:'image/png',data:png.toString('base64')};
  const text={type:'text',text:'重复文字'};
  const msg={role:'user',content:[text,image,image]};
  const old=new api.UserMessageComponent(text.text,api.getMarkdownTheme(),1,[],'stored');
  old.render(70);
  h.ctx.sessionManager={getEntry:id=>id==='stored'?{type:'message',message:msg}:undefined};
  const im=Object.create(proto);
  Object.assign(im,{chatContainer:new tui.Container(),getMarkdownThemeWithSettings:()=>api.getMarkdownTheme(),getMarkdownTransformers:()=>[]});
  await h.event('session_start');
  try {
    const add=content=>{im.addMessageToChat({role:'user',content});return im.chatContainer.children.at(-1)};
    const live=add(msg.content), empty=add([text]), only=add([image]);
    const lines=(component,w=70)=>component.render(w).map(plain);
    assert.match(lines(only).join(''),/已发送图片 1\/1 · 19×13/);
    assert.doesNotMatch(lines(empty).join(''),/已发送图片|预览/);
    for(const node of [old,live]){
      node.setOutputPad(2);
      for(const w of [70,22,70]){
        const rows=lines(node,w);
        assert.equal(rows.filter(row=>row.includes('[预览]')).length,2);
        assert.ok(rows.every(s=>tui.visibleWidth(s)<=w));
        assert.ok(!rows.join('').includes(image.data));
        if(w===70) assert.match(rows.join(''),/已发送图片 2\/2 · 19×13/);
      }
    }
    assert.deepEqual(msg.content,[text,image,image]);
  } finally {await h.event('session_shutdown');}
  assert.equal(proto.addMessageToChat,before);assert.equal(api.UserMessageComponent.prototype.render,render);
  assert.doesNotMatch(old.render(70).join(''),/已发送图片/);
});
test('Alt+V: one snapshot per press, ignore repeat, release and legacy echoes',async t=>{
  const clip=tui.getNativeClipboard(); if(!clip) return t.skip('no native clipboard helper');
  const original=clip.getImage; let reads=0, submits=0;
  clip.getImage=async()=>{reads++;return png;};
  const h=mock(); await h.event('session_start');
  const key=data=>assert.equal(h.listener(data)?.consume,true,JSON.stringify(data));
  try {
    for(const phase of [1,2,2,3]) key(`\x1b[118;3:${phase}u`);
    await tick();assert.equal(reads,1);
    key('\x1b[118;3:1u');key('\x1b[118;3:3u');
    await tick();assert.equal(reads,2);
    key('\x1bv');key('\x1bv');
    await tick();assert.equal(reads,3);
    await new Promise(resolve=>setTimeout(resolve,90));key('\x1bv');
    await waitFor(()=>h.widget.render(80).length===5);
    assert.equal(reads,4);
    h.focus.getText=()=>''; h.focus.onSubmit=()=>{submits++;};
    for(const phase of [1,2,3]) key(`\x1b[13;1:${phase}u`);
    assert.equal(submits,1);
    await click(h.widget,h.widget.render(80),'移除');
    await click(h.widget,h.widget.render(80),'移除',{clickCount:2});
    assert.equal(h.widget.render(80).length,4);
    assert.deepEqual(h.notices,[]);
  } finally {clip.getImage=original;await h.event('session_shutdown');}
});
test('Alt+V clipboard: queue two, ignore RPC and commands, remove, reject text-only, attach inline once',async t=>{
  const clip=tui.getNativeClipboard(); if(!clip) return t.skip('no native clipboard helper');
  const original=clip.getImage; const snapshots=[png,windowsBmp()]; clip.getImage=async()=>snapshots.shift();
  const h=mock(); await h.event('session_start');
  try {
    for(let i=0;i<2;i++) assert.equal(h.listener('\x1b[118;3:1u')?.consume,true);
    assert.equal(h.listener('\x16'),undefined);
    await waitFor(()=>h.widget.render(80).length===3);
    const input=(text,source='interactive')=>h.event('input',{source,text});
    assert.equal(await input('abc','extension'),undefined); assert.equal(await input('/render'),undefined);
    await click(h.widget,h.widget.render(80),'移除'); assert.equal(h.widget.render(80).length,2);
    h.ctx.model.input=['text']; assert.equal((await input('test')).action,'handled'); assert.equal(h.ctx.ui.getEditorText(),'test');
    h.ctx.model.input.push('image'); const result=await input('hello'); assert.equal(result.text,'hello'); assert.equal(result.images.length,1);
    assert.equal(result.images[0].mimeType,'image/png');assert.equal(result.images[0].type,'image'); assert.equal(h.widget.render(80).length,0);
    assert.equal((await sharp(Buffer.from(result.images[0].data,'base64')).metadata()).height,2);
    assert.equal(await input('hello'),undefined);
  } finally {clip.getImage=original;await h.event('session_shutdown');}
});
