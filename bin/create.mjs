#!/usr/bin/env node
// npm init @melonbuild — installs the MelonBuild Skill into every AI coding agent on this computer
// and signs in to MelonBuild.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {AGENTS} from '../src/agents.mjs';
import {detect,ensurePlaywright,install,plan,SKILL_NAME,uninstall} from '../src/install.mjs';

const source=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const version=JSON.parse(readFileSync(join(source,'package.json'),'utf8')).version;
const CLI_PACKAGE='@melonbuild/cli@^0.1.9';
const zh=/^zh/i.test(process.env.LC_ALL||process.env.LC_MESSAGES||process.env.LANG||Intl.DateTimeFormat().resolvedOptions().locale||'');
const M=zh?{
  title:`MelonBuild Skill ${version}`,
  usage:`用法：npm init @melonbuild [-- 选项]

  （无选项）            检测本机的 AI 编程工具，把 Skill 装进每一个并登录
  --project             装到当前项目（.agents/skills 及各工具的项目目录）
  --agents <id,...>     只装到指定工具（不论是否检测到），id 见 --list
  --all                 装到清单里的全部工具
  --dir <目录>          装到指定的 skills 目录下
  --list                列出支持的工具及检测结果
  --no-login            跳过登录
  --playwright          按需预装渲染检查用的 Playwright 库
  -y, --yes             不询问，直接安装
  --uninstall           从所有位置移除 MelonBuild Skill（加 --project 同时清理当前项目）
  -h, --help            显示帮助`,
  node:v=>`需要 Node.js 20.3 或更高版本，当前为 ${v}。请先升级 Node.js：https://nodejs.org`,
  found:n=>`检测到 ${n} 个 AI 编程工具：`,none:'没有检测到已知的 AI 编程工具，将安装到共享目录 ~/.agents/skills（Codex、Copilot、Gemini CLI、OpenCode 等会读取）。',
  where:'将安装到：',confirm:'继续安装？(Y/n) ',cancelled:'已取消。',
  installed:'已安装',updated:'已更新',skipped:'已跳过',exists:'目录已存在且不是 MelonBuild Skill，未改动',
  unknown:id=>`未知的工具 id：${id}。运行 npm init @melonbuild -- --list 查看全部。`,
  listHead:'支持的工具（✓ 表示本机已检测到）：',
  cliUpdating:'正在安装/更新全局 MelonBuild CLI…',cliUpdated:v=>`✓ 全局 MelonBuild CLI 已就绪（${v}）`,cliUpdateFailed:'! 未能自动更新全局 CLI（可手动运行：npm i -g @melonbuild/cli@latest，未装全局版本时会自动走 npx）。',
  checking:'正在检查 MelonBuild 登录状态…',signedIn:name=>`已登录：${name}`,loginAsk:'现在用 Figma 账号登录 MelonBuild？(Y/n) ',
  loginLater:'稍后可运行：npx -y @melonbuild/cli login',cliFailed:'无法运行 MelonBuild 命令行工具，请检查网络后重试：npx -y @melonbuild/cli login',
  done:'完成！重启你的 AI 工具，然后发送 Figma 链接，例如：',
  prompt:'用 melonbuild 实现这份设计里的活动卡片，沿用项目现有样式：https://www.figma.com/design/FILEKEY/xxx?node-id=12-34',
  docs:'使用指南：https://www.melonbuild.com/zh/docs',
  pwInstalling:'正在安装渲染检查用的 Playwright 库（十几 MB，只需一次）…',pwReady:'本机已有 Playwright，渲染检查直接使用',pwInstalled:'Playwright 库已安装。浏览器内核不预装：检查时优先用本机的 Chrome / Edge',
  pwFailed:'Playwright 库安装失败，不影响使用：第一次运行渲染检查时会再装',
  removed:n=>n?`已移除 ${n} 处 MelonBuild Skill：`:'没有找到已安装的 MelonBuild Skill。',
}:{
  title:`MelonBuild Skill ${version}`,
  usage:`Usage: npm init @melonbuild [-- options]

  (no options)          Detect AI coding agents on this computer, install the Skill into each, and sign in
  --project             Install into the current project (.agents/skills and each agent's project folder)
  --agents <id,...>     Install only for these agents (detected or not); see --list for ids
  --all                 Install for every agent in the registry
  --dir <path>          Install into this skills directory
  --list                List supported agents and what was detected
  --no-login            Skip signing in
  --playwright          Pre-install the Playwright library for optional render checks
  -y, --yes             Don't ask for confirmation
  --uninstall           Remove the MelonBuild Skill everywhere (add --project to include this project)
  -h, --help            Show this help`,
  node:v=>`MelonBuild needs Node.js 20.3 or later (found ${v}). Please upgrade: https://nodejs.org`,
  found:n=>`Found ${n} AI coding agent${n===1?'':'s'}:`,none:'No known AI coding agent found. Installing into the shared ~/.agents/skills folder (read by Codex, Copilot, Gemini CLI, OpenCode and others).',
  where:'Install locations:',confirm:'Continue? (Y/n) ',cancelled:'Cancelled.',
  installed:'installed',updated:'updated',skipped:'skipped',exists:'folder exists and is not the MelonBuild Skill; left unchanged',
  unknown:id=>`Unknown agent id: ${id}. Run npm init @melonbuild -- --list to see all.`,
  listHead:'Supported agents (✓ = detected on this computer):',
  cliUpdating:'Installing/updating global MelonBuild CLI…',cliUpdated:v=>`✓ Global MelonBuild CLI ready (${v})`,cliUpdateFailed:'! Could not auto-update global CLI (run `npm i -g @melonbuild/cli@latest` manually, or npx will be used automatically).',
  checking:'Checking your MelonBuild sign-in…',signedIn:name=>`Signed in as ${name}`,loginAsk:'Sign in to MelonBuild with Figma now? (Y/n) ',
  loginLater:'You can sign in later: npx -y @melonbuild/cli login',cliFailed:'Could not run the MelonBuild command-line tool. Check your network, then run: npx -y @melonbuild/cli login',
  done:'Done! Restart your AI agent, then share a Figma link, for example:',
  prompt:'Use melonbuild to implement the activity card in this design using the project’s existing styles: https://www.figma.com/design/FILEKEY/xxx?node-id=12-34',
  docs:'Guide: https://www.melonbuild.com/docs',
  pwInstalling:'Installing the Playwright library for render checks (about 14 MB, once)…',pwReady:'Playwright found on this computer; render checks will use it',pwInstalled:'Playwright library installed. No browser is downloaded: checks use your installed Chrome / Edge first',
  pwFailed:'Could not install the Playwright library. Nothing breaks: the first render check will install it',
  removed:n=>n?`Removed the MelonBuild Skill from ${n} location${n===1?'':'s'}:`:'No installed MelonBuild Skill found.',
};

function parse(argv) {
  const o={project:false,all:false,list:false,login:true,playwright:false,yes:false,uninstall:false,help:false,agents:null,dir:null};
  for(let i=0;i<argv.length;i++) {
    const a=argv[i];
    if(a==='--project')o.project=true;else if(a==='--all')o.all=true;else if(a==='--list')o.list=true;
    else if(a==='--no-login')o.login=false;else if(a==='--playwright')o.playwright=true;else if(a==='--no-playwright')o.playwright=false;else if(a==='-y'||a==='--yes')o.yes=true;else if(a==='--uninstall')o.uninstall=true;
    else if(a==='-h'||a==='--help')o.help=true;
    else if(a==='--agents'||a.startsWith('--agents=')){o.agents=(a.includes('=')?a.split('=')[1]:argv[++i]??'').split(',').map(s=>s.trim()).filter(Boolean);}
    else if(a==='--dir'||a.startsWith('--dir=')){o.dir=a.includes('=')?a.split('=')[1]:argv[++i];}
    else throw new Error((zh?'未知参数：':'Unknown option: ')+a+'\n\n'+M.usage);
  }
  return o;
}
async function ask(question) {
  if(!process.stdin.isTTY)return true;
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try{return !/^n/i.test((await rl.question(question)).trim());}finally{rl.close();}
}
const home=(p)=>p.startsWith(homedir())?'~'+p.slice(homedir().length):p;

/** Checks if global `melonbuild` is installed and >= 0.1.9. */
function installedCliVersion() {
  const win=process.platform==='win32';
  const local=spawnSync(win?'melonbuild.cmd':'melonbuild',['--version'],{encoding:'utf8',shell:win});
  if(local.status!==0)return null;
  const raw=local.stdout?.trim()??'';
  const m=raw.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if(!m)return null;
  const [maj,min,pat]=m.slice(1).map(Number);
  return {raw,compatible:maj>0||min>1||(min===1&&pat>=9)};
}
function ensureCli() {
  const cur=installedCliVersion();
  if(cur?.compatible)return;
  console.log('\n'+M.cliUpdating);
  const win=process.platform==='win32';
  const r=spawnSync(win?'npm.cmd':'npm',['install','-g','@melonbuild/cli@latest'],{stdio:'ignore',shell:win,timeout:60_000});
  const after=r.status===0?installedCliVersion():null;
  console.log(after?.compatible?M.cliUpdated(after.raw):M.cliUpdateFailed);
}
/** Runs the MelonBuild CLI: a global `melonbuild` if present and compatible, otherwise npx. */
function cli(args,stdio) {
  const win=process.platform==='win32';
  const cur=installedCliVersion();
  const [cmd,base]=cur?.compatible?[win?'melonbuild.cmd':'melonbuild',[]]:[win?'npx.cmd':'npx',['-y',CLI_PACKAGE]];
  return spawnSync(cmd,[...base,...args],{stdio,encoding:'utf8',shell:win});
}
async function signIn(yes) {
  console.log('\n'+M.checking);
  const who=cli(['whoami','--json'],['ignore','pipe','pipe']);
  if(who.status===0){let name='';try{const d=JSON.parse(who.stdout);name=d.actor?.displayName??'';}catch{}console.log(M.signedIn(name||'✓'));return;}
  if(who.status!==2){let detail='';try{detail=JSON.parse(who.stdout).error?.message??'';}catch{}console.log(M.cliFailed+(detail?'\n  '+detail:''));return;}
  // Signing in needs a person at the browser; never start it from scripts or CI.
  if(!process.stdin.isTTY||(!yes&&!(await ask(M.loginAsk)))){console.log(M.loginLater);return;}
  const login=cli(['login'],'inherit');
  if(login.status!==0)console.log(M.loginLater);
}

async function main() {
  const o=parse(process.argv.slice(2));
  console.log(M.title+'\n');
  if(o.help){console.log(M.usage);return;}
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major<20||(major===20&&minor<3)){console.error(M.node(process.versions.node));process.exitCode=1;return;}
  const ctx={home:homedir(),env:process.env,platform:process.platform,cwd:process.cwd()};
  if(o.uninstall){const removed=uninstall(ctx,{project:o.project});console.log(M.removed(removed.length));for(const r of removed)console.log('  '+home(r));return;}
  const found=detect(ctx);
  if(o.list){console.log(M.listHead);for(const a of AGENTS)console.log(`  ${found.includes(a)?'✓':' '} ${a.id.padEnd(16)} ${a.name}`);return;}

  let selected=found,targets;
  if(o.dir)targets=[{dir:resolve(o.dir),agents:[]}];
  else {
    if(o.all)selected=AGENTS;
    else if(o.agents) {
      const bad=o.agents.find(id=>!AGENTS.some(a=>a.id===id));
      if(bad)throw new Error(M.unknown(bad));
      selected=AGENTS.filter(a=>o.agents.includes(a.id));
    }
    console.log(selected.length?M.found(selected.length)+' '+selected.map(a=>a.name).join(', '):M.none);
    targets=plan(selected,ctx,{project:o.project});
  }
  console.log('\n'+M.where);
  for(const t of targets)console.log(`  ${home(join(t.dir,SKILL_NAME))}${t.agents.length?'  ('+t.agents.join(', ')+')':''}`);
  if(!o.yes&&!(await ask('\n'+M.confirm))){console.log(M.cancelled);return;}

  const results=install(targets,source);
  console.log('');
  for(const r of results)console.log(`  ${r.status==='skipped'?'!':'✓'} ${home(r.dest)} — ${M[r.status]}${r.reason==='exists'?' ('+M.exists+')':r.reason?' ('+r.reason+')':''}`);
  if(results.every(r=>r.status==='skipped')){process.exitCode=1;return;}
  if(o.playwright) {
    const state=ensurePlaywright(ctx,undefined,()=>console.log('\n'+M.pwInstalling));
    console.log((state==='ready'?'\n':'')+(state==='ready'?M.pwReady:state==='installed'?M.pwInstalled:M.pwFailed));
  }
  if(o.login){ensureCli();await signIn(o.yes);}
  console.log('\n'+M.done+'\n\n  '+M.prompt+'\n\n'+M.docs);
}
main().catch(e=>{console.error(e?.message??e);process.exitCode=1;});
