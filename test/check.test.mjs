import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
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
  writeFileSync(join(dir, 'routes.mjs'), `export default {baseURL: 'http://127.0.0.1:${port}', units: {'1:1': '/', '1:2': '/'}};\n`);
  const out = await new Promise(done => execFile(process.execPath, [mb, 'check', join(dir, 'design.json'), '--routes', join(dir, 'routes.mjs')],
    {timeout: 110000}, (e, o, err) => done(o + err)));
  assert.match(out, /1:1\s+.*compare-1-1\.png\s+\[上: Design \/ 下: Rendered\]/);
  assert.match(out, /1:2\s+.*compare-1-2\.png\s+\[左: Design \/ 右: Rendered\]/);
  assert.ok(existsSync(join(dir, 'shots', 'compare-1-1.png')));
  assert.ok(existsSync(join(dir, 'shots', 'compare-1-2.png')));
  assert.ok(existsSync(join(dir, 'shots', '1-1.png')));
  assert.ok(existsSync(join(dir, 'shots', '1-2.png')));
});
