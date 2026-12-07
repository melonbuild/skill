import {cpSync,existsSync,mkdirSync,readdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,join,resolve} from 'node:path';
import {findPlaywright,playwrightCache as cacheOf} from '../skills/melonbuild-figma-to-code/scripts/render-check.mjs';
import {spawnSync} from 'node:child_process';
import {AGENTS,SHARED} from './agents.mjs';

export const SKILL_NAME='melonbuild-figma-to-code';
const LEGACY_SKILL_NAMES=['melonbuild'];
/** Files and folders that make up the installed Skill. */
export const SKILL_FILES=['SKILL.md','references','scripts'];

/**
 * @typedef {{home:string,env:Record<string,string|undefined>,platform:NodeJS.Platform,cwd:string}} Context
 * @typedef {import('./agents.mjs').Agent} Agent
 * @typedef {{dir:string,agents:string[]}} Target   dir = the skills directory; the Skill goes into dir/melonbuild
 */

/** Expands ~, $XDG_CONFIG_HOME and %LOCALAPPDATA% / %APPDATA% in a registry path. */
export function expand(path,ctx) {
  const xdg=ctx.env.XDG_CONFIG_HOME||join(ctx.home,'.config');
  const local=ctx.env.LOCALAPPDATA||join(ctx.home,'AppData','Local');
  const roaming=ctx.env.APPDATA||join(ctx.home,'AppData','Roaming');
  return resolve(path
    .replace(/^\$XDG_CONFIG_HOME(?=\/|$)/,()=>xdg)
    .replace(/^%LOCALAPPDATA%(?=\/|$)/,()=>local)
    .replace(/^%APPDATA%(?=\/|$)/,()=>roaming)
    .replace(/^~(?=\/|$)/,()=>ctx.home));
}

/** Global skills directory for an agent on this machine. */
export function globalDir(agent,ctx) {
  if(agent.env&&ctx.env[agent.env])return join(resolve(ctx.env[agent.env]),'skills');
  return expand(ctx.platform==='win32'&&agent.win32?agent.win32:agent.skills,ctx);
}

function onPath(bin,ctx) {
  const exts=ctx.platform==='win32'?['.exe','.cmd','.bat','']:[''];
  for(const dir of (ctx.env.PATH??ctx.env.Path??'').split(delimiter)) {
    if(!dir)continue;
    for(const ext of exts)try{if(statSync(join(dir,bin+ext)).isFile())return true;}catch{}
  }
  return false;
}
function dirExists(pattern,ctx) {
  const path=expand(pattern,ctx);
  if(!path.endsWith('*'))return existsSync(path);
  // Trailing wildcard in the last segment, e.g. ~/.vscode/extensions/publisher.name-*
  const parent=dirname(path),prefix=path.slice(parent.length+1,-1);
  try{return readdirSync(parent).some(name=>name.startsWith(prefix));}catch{return false;}
}
/** True if the agent looks installed: a config dir exists, a binary is on PATH, or (macOS) its app exists. */
export function isInstalled(agent,ctx) {
  const d=agent.detect;
  if(agent.env&&ctx.env[agent.env]&&existsSync(ctx.env[agent.env]))return true;
  return (d.dirs??[]).some(p=>dirExists(p,ctx))||(d.bins??[]).some(b=>onPath(b,ctx))||
    (ctx.platform==='darwin'&&(d.apps??[]).some(a=>existsSync(a)));
}
export function detect(ctx,agents=AGENTS){return agents.filter(a=>isInstalled(a,ctx));}

/**
 * Where to put the Skill. The shared directory is always included; agents that read it are
 * served by that copy, every other agent gets its own copy.
 * @returns {Target[]}
 */
export function plan(selected,ctx,{project=false}={}) {
  const targets=new Map();
  const add=(dir,name)=>{const t=targets.get(dir)??{dir,agents:[]};if(name&&!t.agents.includes(name))t.agents.push(name);targets.set(dir,t);};
  const sharedDir=project?resolve(ctx.cwd,SHARED.project):expand(SHARED.skills,ctx);
  add(sharedDir);
  for(const agent of selected) {
    if(project) {
      if(!agent.project)continue;
      const dir=resolve(ctx.cwd,agent.project);
      add(agent.shared?sharedDir:dir,agent.name);
    }else add(agent.shared?sharedDir:globalDir(agent,ctx),agent.name);
  }
  return [...targets.values()];
}

/** True when dir holds a MelonBuild Skill (never touch anything else). */
export function isOurs(dir) {
  try{return /^name:\s*(?:melonbuild-figma-to-code|melonbuild)\s*$/m.test(readFileSync(join(dir,'SKILL.md'),'utf8'));}catch{return false;}
}
export function installedVersion(dir) {
  try{return /^\s+version:\s*(\S+)\s*$/m.exec(readFileSync(join(dir,'SKILL.md'),'utf8'))?.[1]??null;}catch{return null;}
}

/**
 * Copies the Skill into each target. An existing folder is replaced only when it is a MelonBuild Skill.
 * @returns {{dir:string,agents:string[],status:'installed'|'updated'|'skipped',reason?:string}[]}
 */
export function install(targets,source) {
  const skillSource=existsSync(join(source,'SKILL.md'))?source:join(source,'skills',SKILL_NAME);
  return targets.map(t=>{
    const dest=join(t.dir,SKILL_NAME);
    try {
      let status='installed';
      if(existsSync(dest)) {
        if(!isOurs(dest))return {...t,dest,status:'skipped',reason:'exists'};
        for(const f of SKILL_FILES)rmSync(join(dest,f),{recursive:true,force:true});
        status='updated';
      }
      mkdirSync(dest,{recursive:true});
      for(const f of SKILL_FILES)cpSync(join(skillSource,f),join(dest,f),{recursive:true});
      for(const oldName of LEGACY_SKILL_NAMES) {
        const legacy=join(t.dir,oldName);
        if(isOurs(legacy))rmSync(legacy,{recursive:true,force:true});
      }
      return {...t,dest,status};
    }catch(e){return {...t,dest,status:'skipped',reason:e?.code??'error'};}
  });
}

/** Removes MelonBuild Skill folders from every known location (global and, optionally, this project). */
export function uninstall(ctx,{project=false}={}) {
  const dirs=new Set([expand(SHARED.skills,ctx),...AGENTS.map(a=>globalDir(a,ctx))]);
  if(project)for(const a of [SHARED,...AGENTS])if(a.project)dirs.add(resolve(ctx.cwd,a.project));
  const removed=[];
  for(const dir of dirs) {
    for(const name of [SKILL_NAME,...LEGACY_SKILL_NAMES]) {
      const dest=join(dir,name);
      if(isOurs(dest)){rmSync(dest,{recursive:true,force:true});removed.push(dest);}
    }
  }
  return removed;
}

/**
 * check 要用 Playwright 的库。本机已有（`playwright` 命令能找到）就直接用，没有才装进我们的缓存目录：
 * 库约 14 MB，安装 Skill 时顺手装好。Chromium 内核约 100 MB，不在这里下载：
 * 运行 check 时优先用本机的 Chrome / Edge，都没有才下载无界面版。
 */
export function playwrightCache(ctx){return cacheOf(ctx.env,ctx.home,ctx.platform);}
const npmInstall=dir=>spawnSync(process.platform==='win32'?'npm.cmd':'npm',['install','--no-audit','--no-fund','--loglevel=error','--prefix',dir,'playwright-core@1'],
  {stdio:['ignore','ignore','inherit'],shell:process.platform==='win32'}).status===0;
/** @returns {'ready'|'installed'|'failed'} */
export function ensurePlaywright(ctx,run=npmInstall,onInstall=()=>{}){
  if(findPlaywright(ctx.cwd,ctx.env,playwrightCache(ctx)))return 'ready';
  const dir=playwrightCache(ctx);
  onInstall(dir);
  mkdirSync(dir,{recursive:true});
  const pkg=join(dir,'package.json');
  if(!existsSync(pkg))writeFileSync(pkg,'{"private":true}\n');
  return run(dir)&&existsSync(join(dir,'node_modules','playwright-core','package.json'))?'installed':'failed';
}
