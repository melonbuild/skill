import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const mb=fileURLToPath(new URL('../skills/melonbuild-figma-to-code/scripts/mb.mjs',import.meta.url));
const card=(value)=>({t:'C1',args:{value},children:[{tag:'slot0',children:[{tag:'IMAGE-SVG',src:'icons/add.svg'}]}]});
const fixture={
  nodes:[{tag:'SECTION',id:'1:1',children:[
    {tag:'FRAME',id:'1:2',name:'Chat',children:[card('USD'),card('USD'),card('CNY')]},
    {tag:'TEXT',text:'说明'.repeat(110)+'结尾'},
    {tag:'FRAME',id:'1:3',children:[card('USD')]}
  ]},{tag:'TEXT',text:'Top-level'}],
  templates:{C1:{uses:4,params:{value:'default'},body:{tag:'FRAME',name:'Card',fills:'F1',children:[
    {tag:'TEXT',text:{$param:'value'}},{tag:'slot0'}
  ]}}},
  globalStyles:{F1:{extends:'F0',opacity:1},F0:{color:'#ffeedd'}},
  connectors:[{from:'1:2',to:'1:3',label:'Go'}]
};
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'mb-query-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'design.json');
  writeFileSync(path,JSON.stringify(fixture));
  return (cmd,...args)=>execFileSync(process.execPath,[mb,cmd,path,...args],{encoding:'utf8'});
}
test('brief retains connectors and drillable addresses for anonymous notes',t=>{
  const q=setup(t),brief=q('outline','--brief');
  assert.match(brief,/Go/);
  assert.match(brief,/1:1\/1 note .*…/);
  assert.match(q('get','1:1/1'),/结尾/);
  assert.match(q('get','/1'),/Top-level/);
  assert.match(q('outline'),/components by reuse/);
});
test('search matches resolved instance values, assets and notes once per unit',t=>{
  const q=setup(t);
  assert.deepEqual(q('search','usd').trim().split('\n').map(s=>s.split(' ')[0]),['1:2','1:3']);
  assert.match(q('search','add.svg'),/1:2/);
  assert.match(q('search','结尾'),/1:1\/1 note/);
  assert.equal(q('search','default'),'');
});
test('get shares identical branches, preserves differences, and resolves slots and inherited styles',t=>{
  const q=setup(t),out=q('get','1:2','1:3');
  assert.equal(out.match(/⟨USD⟩/g).length,1);
  assert.equal(out.match(/= 1:2\/0/g).length,1);
  assert.match(out,/\+2 similar \[1:2\/1 … 2\]: USD \| CNY/);
  assert.match(out,/add.svg/);
  assert.equal(out.match(/#ffeedd/g).length,1);
  assert.match(q('get','1:2/2/0'),/CNY/);
  assert.match(q('get','1:2','--depth','1'),/get 1:2\/0/);
  assert.match(q('show','1:2'),/refs: C1/);
});
test('distinct overrides and node hints survive batch compaction',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-states-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'states.json');
  const state={...fixture,templates:{C1:{...fixture.templates.C1,variants:{v2:{value:'selected'}}}},
    nodes:[{tag:'FRAME',id:'2:1',children:[
      {t:'C1'}, {t:'C1',args:{variant:'v2'}},
      {t:'C1',nodeHints:{'0':{name:'Account'}}}
    ]}]};
  writeFileSync(path,JSON.stringify(state));
  const out=execFileSync(process.execPath,[mb,'get',path,'2:1'],{encoding:'utf8'});
  assert.match(out,/⟨selected⟩/);
  assert.match(out,/Account/);
  assert.equal(out.match(/⟨default⟩/g).length,2);
});
test('texts keeps source attribution and only skips repeated copy across units on request',t=>{
  const q=setup(t);
  assert.equal(q('texts','1:2'),'USD\nCNY\n');
  assert.equal(q('texts','1:2','1:3'),'=== 1:2\nUSD\nCNY\n=== 1:3\nUSD\n');
  assert.equal(q('texts','1:2','1:3','--new'),'=== 1:2\nUSD\nCNY\n=== 1:3\n');
});

test('layout compaction keeps resize constraints distinct at equal measured sizes', t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-layout-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'design.json');
  const globalStyles={
    base:{mode:'column',noShrink:true,sizing:'hug/hug'},
    fixed:{extends:'base',sizing:'fixed/hug'},
    fill:{extends:'base',sizing:'fill/hug',flexGrow:true,flexBasis:0},
    otherFill:{extends:'fill',minWidth:'10px'},
    tall:{extends:'base',sizing:'hug/fill',noShrink:false,isolation:'isolate'}
  };
  const children=['base','fixed','fill','otherFill','tall'].map(layout=>({
    tag:'FRAME',layout,width:320,children:[{tag:'TEXT',text:'Same'}]
  }));
  writeFileSync(file,JSON.stringify({nodes:[{id:'1:1',tag:'FRAME',children}],globalStyles}));
  for(const cmd of ['get','show']){
    const out=execFileSync(process.execPath,[mb,cmd,file,'1:1'],{encoding:'utf8'});
    assert.match(out,/size=hug\/hug shrink=0/);
    assert.match(out,/size=fixed\/hug shrink=0/);
    assert.equal(out.match(/grow size=fill\/hug shrink=0 flexBasis=0/g).length,2);
    assert.match(out,/flexBasis=0 minWidth=10px/);
    assert.match(out,/size=hug\/fill noShrink=false isolation=isolate/);
    assert.doesNotMatch(out,/= 1:1\//);
  }
});

test('shallow rows keep axis modes through variants, overrides and absolute layers', t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-widths-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'design.json');
  const globalStyles={
    row:{mode:'row',sizing:'fill/hug'},
    content:{mode:'column',sizing:'hug/hug'},
    panel:{extends:'content',sizing:'fixed/hug'},
    fluid:{extends:'content',sizing:'fill/hug',flexGrow:true},
    overlay:{extends:'panel',position:'absolute'},
    long:{extends:'panel',clipPath:'x'.repeat(100)}
  };
  const templates={Pair:{params:{layout:'content'},variants:{both:{layout:'fluid'}},
    body:{tag:'FRAME',layout:'row',children:[
      {tag:'FRAME',layout:{$param:'layout'}},
      {tag:'FRAME',layout:'overlay',width:50},
      {tag:'FRAME',layout:'panel',width:320}
    ]}}};
  const nodes=[
    {id:'2:1',t:'Pair'},
    {id:'2:2',t:'Pair',args:{variant:'both'},nodeHints:{'2':{layout:'fluid'}}},
    {id:'2:3',tag:'FRAME',layout:'row',children:[
      {tag:'FRAME',layout:'long',width:280},{tag:'FRAME',width:200},...Array.from({length:14},()=>({tag:'FRAME',layout:'fluid'}))
    ]}
  ];
  writeFileSync(file,JSON.stringify({nodes,templates,globalStyles}));
  const get=(...args)=>execFileSync(process.execPath,[mb,'get',file,...args],{encoding:'utf8'});
  const brief=get('2:1','2:2','2:3','--depth','0');
  assert.match(brief,/childWidths=hug,fixed\(320\)/);
  assert.match(brief,/childWidths=fill×2/);
  assert.match(brief,/childWidths=fixed\(280\),\?,fill×14/);
  assert.doesNotMatch(brief,/fixed\((50|200)\)/);
  const full=get('2:3');
  assert.match(full,/size=fixed\/hug layout=long width=280/);
  assert.doesNotMatch(full,/childWidths/);
});

test('get --seen collapses subtrees already read in earlier screens and omits already-seen styles',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-seen-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'ast.json');
  const shell={tag:'FRAME',name:'Sidebar',fills:'F_SHELL',children:[{tag:'TEXT',text:'Nav A'},{tag:'TEXT',text:'Nav B'}]};
  const ast={
    nodes:[
      {id:'1:1',tag:'FRAME',name:'Screen 1',children:[shell,{tag:'TEXT',text:'Only 1',fills:'F_ONE'},{tag:'TEXT',text:'Shared 1',fills:'F_SHARED'}]},
      {id:'1:2',tag:'FRAME',name:'Screen 2',children:[shell,{tag:'TEXT',text:'Only 2',fills:'F_TWO'},{tag:'TEXT',text:'Shared 2',fills:'F_SHARED'}]}
    ],
    templates:{},
    globalStyles:{F_SHELL:['#eee'],F_ONE:['#111'],F_TWO:['#222'],F_SHARED:['#333']}
  };
  writeFileSync(file,JSON.stringify(ast));
  const out=execFileSync(process.execPath,[mb,'get',file,'1:2','--seen','1:1'],{encoding:'utf8'});
  assert.match(out,/= 1:1\/0/);
  assert.match(out,/Only 2/);
  assert.match(out,/Shared 2/);
  assert.doesNotMatch(out,/Nav A/);
  assert.doesNotMatch(out,/F_ONE/);
  assert.doesNotMatch(out,/\nF_SHARED /);
  assert.match(out,/\nF_TWO /);
});

test('get folds >=3 isomorphic siblings losslessly without truncating long copy',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-fold-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'ast.json');
  const longText='这是一段超过四十八个字符的完整业务文案用于验证无损折叠不会在四十八字符处截断末尾标记END';
  const row=(label,sub)=>({tag:'FRAME',name:'Row',children:[{tag:'TEXT',text:label},{tag:'TEXT',text:sub}]});
  const ast={
    nodes:[
      {id:'1:1',tag:'FRAME',name:'TwoRows',children:[row('A','1'),row('B','2')]},
      {id:'1:2',tag:'FRAME',name:'ThreeRows',children:[row('First','01'),row('Second',longText),row('Second',longText)]}
    ],
    templates:{},
    globalStyles:{}
  };
  writeFileSync(file,JSON.stringify(ast));
  const two=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8'});
  assert.doesNotMatch(two,/similar/);
  assert.match(two,/⟨A⟩/);
  assert.match(two,/⟨B⟩/);
  const three=execFileSync(process.execPath,[mb,'get',file,'1:2'],{encoding:'utf8'});
  assert.match(three,/⟨First⟩/);
  assert.match(three,new RegExp(`\\+2 similar \\[1:2/1 … 2\\]: Second / ${longText} ×2`));
});

test('get surfaces backgroundImage fill filenames inline on nodes without hiding them behind F* IDs',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-imgfill-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'ast.json');
  const ast={
    nodes:[{
      id:'1:1',tag:'FRAME',name:'Card',children:[
        {tag:'RECTANGLE',fills:'F_IMG',width:240,height:120},
        {tag:'RECTANGLE',fills:'F_LAYERS',width:240,height:120},
        {tag:'RECTANGLE',fills:'F_SOLID',width:240,height:120}
      ]
    }],
    templates:{},
    globalStyles:{
      F_IMG:{opacity:0.25,backgroundImage:'url("../../assets/%E6%8A%A5%E8%A1%A8-6c0e.png")',backgroundSize:'cover'},
      F_LAYERS:[{gradient:'linear-gradient(180deg,#fff,#eef)'},{backgroundImage:'url("./assets/hero-bg.jpg")'}],
      F_SOLID:['#ffffff']
    }
  };
  writeFileSync(file,JSON.stringify(ast));
  const out=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8'});
  assert.match(out,/fills=F_IMG\(img:报表-6c0e\.png\)/);
  assert.match(out,/fills=F_LAYERS\(img:hero-bg\.jpg\)/);
  assert.match(out,/fills=F_SOLID\s+240x120/);
  assert.match(out,/F_IMG \{/);
});

test('get spills oversized output to slices/*.txt with line ranges and image summary',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mb-spill-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'ast.json');
  const children=Array.from({length:160},(_,i)=>({
    tag:'FRAME',name:`Section ${i}`,fills:'F_BG',width:300+i,height:40,
    children:[{tag:'TEXT',text:`Row ${i} unique payload ${'x'.repeat(240)}`}]
  }));
  const ast={
    nodes:[{id:'1:1',tag:'FRAME',name:'HugeScreen',children}],
    templates:{},
    globalStyles:{F_BG:{backgroundImage:'url("./assets/banner.png")'}}
  };
  writeFileSync(file,JSON.stringify(ast));
  const cleanEnv={...process.env};
  for(const k of ['MB_INLINE_LIMIT','BASH_MAX_OUTPUT_LENGTH','CODEX_THREAD_ID','CODEX_SANDBOX','CURSOR_AGENT','CURSOR_TRACE_ID','CLAUDECODE','GEMINI_CLI','ANTIGRAVITY_AGENT','OPENCODE'])delete cleanEnv[k];
  const out=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:cleanEnv});
  assert.match(out,/exceeds 27 KB inline limit — saved in full to:/);
  assert.match(out,/L1-L\d+\s+tree/);
  assert.match(out,/styles \/ metadata/);
  assert.match(out,/Images referenced \(1\): banner\.png/);
  const savedPath=out.match(/^\s+(\S+slices\S+\.txt)$/m)?.[1];
  assert.ok(savedPath&&existsSync(savedPath));
  const saved=readFileSync(savedPath,'utf8');
  assert.match(saved,/Section 0/);
  assert.match(saved,/Section 159/);
  assert.match(saved,/F_BG \{/);
  const inlineOut=execFileSync(process.execPath,[mb,'get',file,'1:1','--inline'],{encoding:'utf8',env:cleanEnv});
  assert.equal(inlineOut,saved);
  // Priority: MB_INLINE_LIMIT > BASH_MAX_OUTPUT_LENGTH > agent preset > 27 KB default
  const envOverrideOut=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:{...cleanEnv,MB_INLINE_LIMIT:'12k',BASH_MAX_OUTPUT_LENGTH:'60000'}});
  assert.match(envOverrideOut,/exceeds 12 KB inline limit/);
  const bashEnvOut=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:{...cleanEnv,BASH_MAX_OUTPUT_LENGTH:'30000',ANTIGRAVITY_AGENT:'1'}});
  assert.match(bashEnvOut,/exceeds 26 KB inline limit/);
  const agyOut=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:{...cleanEnv,ANTIGRAVITY_AGENT:'1'}});
  assert.match(agyOut,/exceeds 9 KB inline limit/);
  const codexOut=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:{...cleanEnv,CODEX_THREAD_ID:'t1'}});
  assert.match(codexOut,/exceeds 25 KB inline limit/);
  const disabledOut=execFileSync(process.execPath,[mb,'get',file,'1:1'],{encoding:'utf8',env:{...cleanEnv,MB_INLINE_LIMIT:'0'}});
  assert.equal(disabledOut,saved);
});
