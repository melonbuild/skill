# `MB check`

```bash
node MB check <ast> --routes <routes.mjs|routes.json> [--unit id1,id2] [--report <file>]
```

`MB check` is the whole browser harness: it finds or installs Playwright and a browser, opens every unit at its design frame size (2x / 3x designs scaled automatically), waits for fonts, screenshots with animations disabled, and pairs each screenshot with the design frame as `pairs/<id>.png` (left: design, right: page). It also runs your flows and checks widths. Do not write standalone Playwright scripts and do not read `scripts/*.mjs` source — everything below runs inside `check`.

It only fails on deterministic defects: broken images, page script errors, failed steps, and horizontal overflow at `widths`. On every screenshot it also lists layout hints — truncated text, content or shadows clipped by a container, shadows covered by a later sibling — which may be intentional in the design, so judge them against the pairs. Visual fidelity is judged by you from the pairs. `--unit` rechecks only those units (flows and widths are skipped).

The manifest can live in any directory (e.g. `node MB workdir`); `shots/` and `pairs/` are written next to it and frame previews are found automatically.

## Manifest

```js
// routes.mjs
export default {
  baseURL: 'http://localhost:5173',
  // optional, passed to Playwright as-is: locale, timezoneId, colorScheme, isMobile, hasTouch, deviceScaleFactor…
  context: {locale: 'zh-CN'},
  // optional, runs on every page before it opens a URL: API mocks, a fixed clock matching dates drawn in the design, login state
  setup: async ({page}) => { await page.clock.setFixedTime(new Date('2024-09-23T10:00:00')); },
  // one representative frame per distinct screen → the URL / steps that reach it
  units: {
    '23:14': '/#/cart',
    '35:98': {url: '/#/cart', steps: [{click: 'Coupon'}, {see: 'Available coupons'}]},
  },
  // overflow check for every unit URL (and `pages`) at these widths
  widths: [375, 1280],
  flows: {
    'chat-submit': [
      {goto: '/'},
      async ({page}) => {
        const input = page.getByRole('textbox', {name: 'Message'});
        await input.fill('hello');
        await input.press('Enter');
        await page.getByText('Received').waitFor();
      },
      {click: 'Confirm'},
      async ({page, shot}) => {
        if (await page.getByLabel('Account').inputValue() !== '1234') throw new Error('account not prefilled');
        await page.getByRole('button', {name: 'Upload'}).click();
        await page.locator('input[type=file]').setInputFiles({name: 'proof.png', mimeType: 'image/png', buffer: Buffer.from('x')});
        await page.getByRole('listitem').first().hover();
        await shot('36:12');            // named by a frame id → paired with that frame
        await page.setViewportSize({width: 375, height: 812});
        await shot('upload-375');
      },
    ],
    // a whole flow can also be one function
    'checkout': async ({page}) => { await page.goto('/#/cart'); /* … */ },
  },
};
```

A plain `routes.json` works the same way when every step is a JSON step (no `setup` or functions).

## Steps

Use a JSON step when one line says it; write a Playwright function for anything else — keyboard, hover, upload, reading values or states, viewport changes, delayed or failing responses. If a JSON step can't match an element, write a function instead — never change product markup to suit the checker. A function step receives `{page, shot}`; throw to fail. `page` already has `baseURL` (so `page.goto('/x')` works) and a 5-second default timeout. `shot(name)` saves `shots/<name>.png`; if `name` is a frame id, it is also paired with that frame.

| JSON step | Action |
|---|---|
| `goto` | Navigate to a URL (relative to `baseURL`) |
| `click` | Click by exact visible accessible name (button, link, tab, checkbox, etc.), falling back to visible text; also supports selectors `css=…`, `text=…`, `role=…` |
| `fill` + `value` | Fill an input matched by label, placeholder, or accessible name |
| `check` | Check a checkbox |
| `see` / `notSee` | Wait for text to appear / disappear |
| `url` | Wait for the URL to contain this substring |
| `count` + `is` | Wait for the count of visible elements matching a selector |
| `reload` | Reload the page (to verify state persistence) |
| `scroll` | Scroll to `"bottom"` / `"top"`, or scroll an element matched by visible text or selector into view |
| `drag` + `dx` / `dy` | Drag by pixel delta from the target element's center (`drag: true` starts near the top of the viewport) |
| `stub` + `status` / `json` / `body` | Intercept a URL pattern (e.g. `"**/api/orders"`) and return the given status and body; on a unit it is registered before the URL opens |
| `wait` | Wait for milliseconds (max 5000); prefer `see` / `notSee` |
| `shot` | Same as `shot(name)` above |

JSON steps act only on **visible** elements. Uncaught page script errors also fail a flow; failures report the step index, the step, and the reason.

Playwright reuses an existing local installation first, otherwise installs into MelonBuild's global cache without touching project dependencies, and prefers locally installed Chrome / Edge. `--report <file>` saves full results as JSON.
