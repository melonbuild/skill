import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile,chmod} from 'node:fs/promises';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {AGENTS} from '../src/agents.mjs';
import {detect,expand,globalDir,install,isOurs,plan,uninstall} from '../src/install.mjs';

const exec=promisify(execFile);
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
async function sandbox() {
  const dir=await mkdtemp(join(tmpdir(),'melonbuild skill 安装-'));
  const home=join(dir,'home'),cwd=join(dir,'project'),bin=join(dir,'bin');
  await mkdir(home,{recursive:true});await mkdir(cwd,{recursive:true});await mkdir(bin,{recursive:true});
  return {dir,home,cwd,bin,ctx:{home,cwd,platform:'linux',env:{PATH:bin}},cleanup:()=>rm(dir,{recursive:true,force:true})};
}
const byId=id=>AGENTS.find(a=>a.id===id);

test('registry entries are complete and ids are unique',()=>{
  const ids=new Set();
  for(const a of AGENTS) {
    assert.ok(!ids.has(a.id),'duplicate id '+a.id);ids.add(a.id);
    assert.match(a.id,/^[a-z0-9-]+$/);assert.ok(a.name);assert.ok(['intl','cn'].includes(a.region));
    assert.match(a.skills,/^(~|\$XDG_CONFIG_HOME|%LOCALAPPDATA%)\//);assert.equal(typeof a.shared,'boolean');
    assert.ok((a.detect.dirs?.length??0)+(a.detect.bins?.length??0)+(a.detect.apps?.length??0)>0,'no detection for '+a.id);
  }
});

test('expands home, XDG and Windows locations',async()=>{
  const s=await sandbox();
  try {
    assert.equal(expand('~/.claude/skills',s.ctx),join(s.home,'.claude/skills'));
    assert.equal(expand('$XDG_CONFIG_HOME/opencode/skills',s.ctx),join(s.home,'.config/opencode/skills'));
    assert.equal(expand('$XDG_CONFIG_HOME/opencode/skills',{...s.ctx,env:{XDG_CONFIG_HOME:'/xdg'}}),resolve('/xdg/opencode/skills'));
    assert.equal(globalDir(byId('crush'),{...s.ctx,platform:'win32',env:{LOCALAPPDATA:join(s.home,'Local')}}),join(s.home,'Local/crush/skills'));
    assert.equal(globalDir(byId('claude-code'),{...s.ctx,env:{CLAUDE_CONFIG_DIR:join(s.dir,'claude')}}),join(s.dir,'claude/skills'));
  }finally{await s.cleanup();}
});

test('detects agents by config directory, PATH binary and extension wildcard',async()=>{
  const s=await sandbox();
  try {
    await mkdir(join(s.home,'.claude'));await mkdir(join(s.home,'.qoder'));
    await writeFile(join(s.bin,'codex'),'#!/bin/sh\n');await chmod(join(s.bin,'codex'),0o755);
    await mkdir(join(s.home,'.vscode/extensions/saoudrizwan.claude-dev-3.1.0'),{recursive:true});
    const found=detect(s.ctx).map(a=>a.id).sort();
    assert.deepEqual(found,['claude-code','cline','codex','qoder']);
  }finally{await s.cleanup();}
});

test('plans one shared copy plus a copy for each agent that does not read the shared folder',async()=>{
  const s=await sandbox();
  try {
    const targets=plan(['claude-code','codex','gemini-cli','cursor','trae-cn'].map(byId),s.ctx);
    const dirs=targets.map(t=>t.dir);
    assert.deepEqual(dirs,[join(s.home,'.agents/skills'),join(s.home,'.claude/skills'),join(s.home,'.cursor/skills'),join(s.home,'.trae-cn/skills')]);
    assert.deepEqual(targets[0].agents,['OpenAI Codex','Gemini CLI']);
    const project=plan(['claude-code','codex','zcode'].map(byId),s.ctx,{project:true}).map(t=>t.dir);
    assert.deepEqual(project,[join(s.cwd,'.agents/skills'),join(s.cwd,'.claude/skills')]);
  }finally{await s.cleanup();}
});

test('installs, updates in place, never overwrites a foreign folder, and uninstalls only its own copies',async()=>{
  const s=await sandbox();
  try {
    const foreign=join(s.home,'.cursor/skills/melonbuild-figma-to-code');
    await mkdir(foreign,{recursive:true});await writeFile(join(foreign,'SKILL.md'),'---\nname: something-else\n---\n');
    const targets=plan(['claude-code','cursor'].map(byId),s.ctx);
    let results=install(targets,root);
    assert.deepEqual(results.map(r=>r.status),['installed','installed','skipped']);
    assert.equal(results[2].reason,'exists');
    const claude=join(s.home,'.claude/skills/melonbuild-figma-to-code');
    assert.ok(isOurs(claude));assert.ok(existsSync(join(claude,'scripts/mb.mjs')));assert.ok(existsSync(join(claude,'references/ast.md')));
    await writeFile(join(claude,'scripts/stale.mjs'),'old');
    results=install(targets,root);
    assert.equal(results[1].status,'updated');assert.ok(!existsSync(join(claude,'scripts/stale.mjs')));
    const removed=uninstall(s.ctx);
    assert.equal(removed.length,2);
    assert.ok(!existsSync(claude));
    assert.match(await readFile(join(foreign,'SKILL.md'),'utf8'),/something-else/);
  }finally{await s.cleanup();}
});

test('the installed Skill points agents at @melonbuild/cli and carries its version',async()=>{
  const skill=await readFile(join(root,'skills','melonbuild-figma-to-code','SKILL.md'),'utf8');
  const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
  assert.match(skill,/^name: melonbuild-figma-to-code$/m);
  assert.match(skill,new RegExp('^  version: '+pkg.version.replace(/\./g,'\\.')+'$','m'));
  assert.match(skill,/npx -y @melonbuild\/cli@\^0\.1\.16/);
  assert.doesNotMatch(skill,/melonbuild-cli/);
});

test('command line: --list, unknown agent, and a non-interactive install without login',async()=>{
  const s=await sandbox();
  try {
    await mkdir(join(s.home,'.claude'));
    const env={...process.env,HOME:s.home,USERPROFILE:s.home,PATH:s.bin+':'+dirname(process.execPath),LANG:'en_US.UTF-8',XDG_CONFIG_HOME:''};
    const run=(...args)=>exec(process.execPath,[join(root,'bin/create.mjs'),...args],{cwd:s.cwd,env});
    const list=await run('--list');
    assert.match(list.stdout,/✓ claude-code/);assert.match(list.stdout,/  qoder /);
    await assert.rejects(run('--agents','nope','-y','--no-login','--no-playwright'),/Unknown agent id: nope/);
    const out=await run('-y','--no-login','--no-playwright');
    assert.match(out.stdout,/Found 1 AI coding agent: Claude Code/);
    assert.match(out.stdout,/~\/\.claude\/skills\/melonbuild-figma-to-code — installed/);
    assert.match(out.stdout,/~\/\.agents\/skills\/melonbuild-figma-to-code — installed/);
    assert.ok(isOurs(join(s.home,'.claude/skills/melonbuild-figma-to-code')));
    const project=await run('--project','--agents','qoder','-y','--no-login','--no-playwright');
    assert.match(project.stdout,/project[/\\]\.qoder[/\\]skills[/\\]melonbuild-figma-to-code — installed/);
    assert.ok(isOurs(join(s.cwd,'.qoder/skills/melonbuild-figma-to-code')));
  }finally{await s.cleanup();}
});

test('预装 Playwright 库：已有就跳过，没有就装进缓存目录，失败不报错',async()=>{
  const {ensurePlaywright,playwrightCache}=await import('../src/install.mjs');
  const s=await sandbox();
  try {
    const ctx={home:s.home,env:{},platform:process.platform,cwd:s.cwd};
    const dir=playwrightCache(ctx);
    assert.equal(dir,join(s.home,'.cache','melonbuild','playwright'));
    assert.equal(ensurePlaywright(ctx,()=>false),'failed');
    const fake=d=>{mkdirSync(join(d,'node_modules','playwright-core'),{recursive:true});
      writeFileSync(join(d,'node_modules','playwright-core','package.json'),'{"name":"playwright-core","main":"index.js"}');
      writeFileSync(join(d,'node_modules','playwright-core','index.js'),'');return true;};
    assert.equal(ensurePlaywright(ctx,fake),'installed');
    assert.equal(ensurePlaywright(ctx,()=>{throw new Error('不应再装');}),'ready');
  }finally{await s.cleanup();}
});

test('playwright 命令能找到就用它所属的包；不是 npm 包的同名命令跳过',async()=>{
  const {findPlaywright}=await import('../skills/melonbuild-figma-to-code/scripts/render-check.mjs');
  const {symlinkSync}=await import('node:fs');
  const s=await sandbox();
  try {
    const env={PATH:join(s.home,'bin'),XDG_CACHE_HOME:join(s.home,'none')};
    mkdirSync(join(s.home,'bin'));
    // 同名但不是 npm 包（例如 Python 版）
    mkdirSync(join(s.home,'py'));writeFileSync(join(s.home,'py','playwright'),'#!/usr/bin/env python3');
    symlinkSync(join(s.home,'py','playwright'),join(s.home,'bin','playwright'));
    assert.equal(findPlaywright(s.cwd,env,join(s.home,'none')),null);
    // npm 全局安装：bin 指向包里的 cli.js
    const pkg=join(s.home,'lib','node_modules','playwright-core');
    mkdirSync(pkg,{recursive:true});writeFileSync(join(pkg,'package.json'),'{"name":"playwright-core"}');writeFileSync(join(pkg,'cli.js'),'');
    symlinkSync(join(pkg,'cli.js'),join(s.home,'bin','playwright-core'));
    assert.equal(findPlaywright(s.cwd,env,join(s.home,'none')),pkg);
  }finally{await s.cleanup();}
});
