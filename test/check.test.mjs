import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';
import {errorText} from '../skills/melonbuild-figma-to-code/scripts/render-check.mjs';

const mb = fileURLToPath(new URL('../skills/melonbuild-figma-to-code/scripts/mb.mjs', import.meta.url));

test('errorText keeps the Playwright call log tail and strips colors', () => {
  const e = new Error('locator.click: Timeout 5000ms exceeded.\nCall log:\n\u001b[2m  - waiting for getByRole(\'button\', { name: \'Add\' })\u001b[22m\n  - element is not visible\n  - element is not visible\n  - retrying click action');
  assert.equal(errorText(e), "locator.click: Timeout 5000ms exceeded. | - waiting for getByRole('button', { name: 'Add' }) | - element is not visible");
  assert.equal(errorText(new Error('plain\nsecond line')), 'plain');
  const strict = new Error("locator.fill: Error: strict mode violation: getByLabel('MID (CN)') resolved to 2 elements:\n    1) <input id=\"mid\"/> aka getByRole('textbox', { name: 'MID (CN)' })\n    2) <input id=\"mid2\"/> aka getByPlaceholder('MID')\n\nCall log:\n  - waiting for getByLabel('MID (CN)')");
  assert.match(errorText(strict), /resolved to 2 elements: \| 1\) <input id="mid"\/>.* \| 2\) <input id="mid2"\/>.* \| - waiting for/);
  const noisy = new Error('locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for getByText(\'Save\')\n    - locator resolved to <button>Save</button>\n  - attempting click action\n    - <div class="mask"></div> intercepts pointer events\n  - retrying click action\n    - waiting 20ms\n' + '    2 × waiting for element to be visible, enabled and stable\n    - <div class="mask"></div> intercepts pointer events\n  - retrying click action\n    - waiting 100ms\n'.repeat(5));
  assert.equal(errorText(noisy), 'locator.click: Timeout 5000ms exceeded. | - waiting for getByText(\'Save\') | - locator resolved to <button>Save</button> | - attempting click action | - <div class="mask"></div> intercepts pointer events');
});

const html = `<!doctype html><meta charset="utf-8"><body>
<button id="ok">Open</button><span style="position:relative;display:inline-block"><button>Covered</button><i style="position:absolute;inset:0;background:rgba(0,0,0,.2)"></i></span>
<button id="reject" onclick="Promise.reject({errorFields:[{name:['region'],errors:['Please select region']}]})">Submit</button>
</body>`;

test('check --flow reruns one flow and explains failures', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-check-'));
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); rmSync(dir, {recursive: true, force: true}); });
  const port = server.address().port;
  writeFileSync(join(dir, 'design.json'), JSON.stringify({nodes: [{tag: 'FRAME', id: '1:2', name: 'Page', width: 400, height: 300}], templates: {}, globalStyles: {}}));
  writeFileSync(join(dir, 'routes.mjs'), `export default {
  baseURL: 'http://127.0.0.1:${port}',
  units: {'1:2': '/'},
  flows: {
    hidden: [{goto: '/'}, async ({page}) => { await page.getByRole('button', {name: 'Covered'}).click({timeout: 1500}); }],
    reject: [{goto: '/'}, {click: 'Submit'}, {wait: 300}],
    fine: [{goto: '/'}, {see: 'Open'}],
  },
};\n`);
  const run = args => new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'routes.mjs'), ...args],
    {timeout: 110000}, (error, stdout, stderr) => done(stdout + stderr)));

  const out = await run(['--flow', 'hidden,reject']);
  assert.match(out, /0 个单元/);
  assert.match(out, /流程 0\/2 通过/);
  assert.doesNotMatch(out, /流程 fine/);
  assert.doesNotMatch(out, /fail-hidden  /);
  assert.match(out, /流程 hidden — .*Timeout 1500ms exceeded\. \| .*<i[^|]*intercepts pointer events/);
  assert.match(out, /流程 reject — 页面脚本报错：.*errorFields.*Please select region/);
  assert.ok(existsSync(join(dir, 'shots', 'fail-hidden.png')));
  assert.ok(existsSync(join(dir, 'shots', 'fail-reject.png')));

  const both = await run(['--unit', '1:2', '--flow', 'fine']);
  assert.match(both, /1 个单元.*流程 1\/1 通过，用时 \d+ 秒/);

  assert.match(await run(['--flow', 'missing']), /清单里没有流程：missing（已有：hidden, reject, fine）/);
  writeFileSync(join(dir, 'bad.mjs'), `export default {baseURL: 'http://127.0.0.1:${port}', units: {'1:2': '/', visits: '/', '9:9': '/'}};\n`);
  const bad = await new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'bad.mjs')], (e, o, err) => done(o + err)));
  assert.match(bad, /units 里这些 id 不是设计稿帧：visits, 9:9。/);
});

test('check generates full-resolution comparison images with explicit orientation', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-compare-'));
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><body style="margin:0;background:#fff"><h1>Demo</h1></body>'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); rmSync(dir, {recursive: true, force: true}); });
  const port = server.address().port;
  mkdirSync(join(dir, 'preview'), {recursive: true});
  // Wide desktop preview (1200x600 SVG) -> vertical stack; tall mobile preview (375x812 SVG) -> horizontal side-by-side
  writeFileSync(join(dir, 'preview', '1-1.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="#eee"/></svg>');
  writeFileSync(join(dir, 'preview', '1-2.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="375" height="812"><rect width="375" height="812" fill="#eee"/></svg>');
  // render-check looks for png/jpg/jpeg/webp previews; write tiny valid SVGs? No, use Playwright-generated PNGs via a quick check or 1x1? Better: write real PNG previews from minimal raw buffer or run once.
  // Actually render-check frameOf supports png/jpg/jpeg/webp; let's render two PNG previews using the same Playwright via a quick helper or create valid PNGs in JS:
  const {deflateSync} = await import('node:zlib');
  const crc32 = buf => { let c = ~0; for (const b of buf) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (~c) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
  const makePng = (w, h) => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const row = Buffer.alloc(1 + w * 3, 240); row[0] = 0;
    const raw = Buffer.concat(Array.from({length: h}, () => row));
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  writeFileSync(join(dir, 'preview', '1-1.png'), makePng(1200, 600));
  writeFileSync(join(dir, 'preview', '1-2.png'), makePng(375, 812));
  writeFileSync(join(dir, 'design.json'), JSON.stringify({
    nodes: [
      {tag: 'FRAME', id: '1:1', name: 'Desktop', width: 1200, height: 600},
      {tag: 'FRAME', id: '1:2', name: 'Mobile', width: 375, height: 812},
    ],
    templates: {}, globalStyles: {},
  }));
  writeFileSync(join(dir, 'routes.mjs'), `export default {baseURL: 'http://127.0.0.1:${port}', units: {'1:1': '/', '1:2': '/'}, flows: {f: [{goto: '/'}, {shot: '1:1'}]}};
`);
  const out = await new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'routes.mjs')],
    {timeout: 110000}, (e, o, err) => done(o + err)));
  assert.match(out, /1:1\s+.*compare-1-1\.png\s+\[上: Design \/ 下: Rendered\]/);
  assert.match(out, /1:2\s+.*compare-1-2\.png\s+\[左: Design \/ 右: Rendered\]/);
  assert.match(out, /1:1\s+.*compare-1-1\.png\s+\[上: Design \/ 下: Rendered\]\s+\(流程对比图\)/);
  assert.ok(existsSync(join(dir, 'shots', 'compare-1-1.png')));
  assert.ok(existsSync(join(dir, 'shots', 'compare-1-2.png')));
  assert.ok(existsSync(join(dir, 'shots', '1-1.png')));
  assert.ok(existsSync(join(dir, 'shots', '1-2.png')));
});

test('check finds design previews when the AST path is a symlink, and says so when there are none', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-symlink-'));
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>x</title><h1>Demo</h1>'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); rmSync(dir, {recursive: true, force: true}); });
  // prepare 的目录结构：<cache>/preview/<id>.png 与 <cache>/<hash>/design.json；工作目录里只有软链接
  for (const d of ['cache/preview', 'cache/hash', 'work']) mkdirSync(join(dir, d), {recursive: true});
  writeFileSync(join(dir, 'cache/preview/1-1.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const frame = id => ({tag: 'FRAME', id, name: id, width: 400, height: 300});
  writeFileSync(join(dir, 'cache/hash/design.json'), JSON.stringify({nodes: [frame('1:1'), frame('1:2')], templates: {}, globalStyles: {}}));
  symlinkSync(join(dir, 'cache/hash/design.json'), join(dir, 'work/ast.json'));
  writeFileSync(join(dir, 'work/routes.mjs'), `export default {baseURL: 'http://127.0.0.1:${server.address().port}', units: {'1:1': '/', '1:2': '/'}};\n`);
  const out = await new Promise(done => execFile(process.execPath, [mb, 'check', 'ast.json', '--routes', 'routes.mjs'], {timeout: 110000, cwd: join(dir, 'work')}, (e, o, err) => done(o + err)));
  assert.match(out, /1:1\s+.*compare-1-1\.png/);
  assert.match(out, /没找到设计稿原图，只有页面截图：1:2（/);
});

test('a page reuses one browser page for its variants, isolates them, and rechecks one by id', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-variants-'));
  // 一个页面 + 两个变体：点开菜单、打开弹窗；两个变体互不影响
  const html = `<!doctype html><title>t</title><body style="margin:0;background:#fff">
    <h1>Page</h1><button onclick="m.hidden=false">Menu</button><button onclick="d.hidden=false">Open</button>
    <ul id=m hidden style="border:1px solid #000;width:120px"><li>One</li></ul>
    <div id=d hidden role=dialog style="border:1px solid #000;width:200px;height:60px">Dialog</div>`;
  const hits = [];
  const server = createServer((req, res) => { hits.push(req.url); res.setHeader('content-type', 'text/html'); res.end(html); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); rmSync(dir, {recursive: true, force: true}); });
  const frame = id => ({tag: 'FRAME', id, name: id, width: 400, height: 300});
  writeFileSync(join(dir, 'design.json'), JSON.stringify({nodes: [frame('1:1'), frame('1:2'), frame('1:3'), frame('1:4')], templates: {}, globalStyles: {}}));
  writeFileSync(join(dir, 'routes.mjs'), `export default {baseURL: 'http://127.0.0.1:${server.address().port}', units: {
    '1:1': {url: '/', variants: {'1:2': [{click: 'Menu'}, {see: 'One'}], '1:3': [{click: 'Open'}, {notSee: 'One'}]}},
  }};\n`);
  const run = args => new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'routes.mjs'), ...args],
    {timeout: 110000}, (e, o, err) => done(o + err)));

  const out = await run([]);
  assert.match(out, /3 个单元/);
  assert.doesNotMatch(out, /✗/);
  for (const f of ['1-1.png', '1-2.png', '1-3.png']) assert.ok(existsSync(join(dir, 'shots', f)), f);

  hits.length = 0;
  const one = await run(['--unit', '1:3']);
  assert.match(one, /1 个单元/);
  assert.doesNotMatch(one, /1:2/);
  assert.deepEqual(hits.filter(u => !u.includes('favicon')), ['/']); // 一个页面只打开一次
  assert.match(await run(['--unit', '1:4']), /清单里没有这些单元或变体：1:4/);
});

test('check auto-packs >=3 small comparison images into a sheet while keeping large pages standalone', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-pack-'));
  mkdirSync(join(dir, 'preview'), {recursive: true});
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>p</title><div style="width:100%;height:120px;background:#fff">OK</div>'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); rmSync(dir, {recursive: true, force: true}); });
  const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); return c >>> 0; });
  const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
  const makePng = (w, h) => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const row = Buffer.alloc(1 + w * 3, 240); row[0] = 0;
    const raw = Buffer.concat(Array.from({length: h}, () => row));
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  writeFileSync(join(dir, 'preview', '1-1.png'), makePng(1200, 600));
  for (const id of ['1-2', '1-3', '1-4']) writeFileSync(join(dir, 'preview', `${id}.png`), makePng(260, 140));
  writeFileSync(join(dir, 'design.json'), JSON.stringify({
    nodes: [
      {tag: 'FRAME', id: '1:1', name: 'Page', width: 1200, height: 600},
      {tag: 'FRAME', id: '1:2', name: 'Modal A', width: 260, height: 140},
      {tag: 'FRAME', id: '1:3', name: 'Modal B', width: 260, height: 140},
      {tag: 'FRAME', id: '1:4', name: 'Modal C', width: 260, height: 140},
    ],
    templates: {}, globalStyles: {},
  }));
  writeFileSync(join(dir, 'routes.mjs'), `export default {baseURL: 'http://127.0.0.1:${server.address().port}', units: {'1:1': '/', '1:2': '/', '1:3': '/', '1:4': '/'}};\n`);
  const out = await new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'routes.mjs')],
    {timeout: 110000}, (e, o, err) => done(o + err)));
  assert.match(out, /1:1\s+.*compare-1-1\.png/);
  assert.match(out, /拼版 1\s+.*compare-sheet-1\.png\s+\[含 3 张小图对比，从左到右、上到下：1:2, 1:3, 1:4/);
  assert.ok(existsSync(join(dir, 'shots', 'compare-sheet-1.png')));
  // 原始单图仍保留在 shots/
  for (const id of ['1-2', '1-3', '1-4']) assert.ok(existsSync(join(dir, 'shots', `compare-${id}.png`)));
});
