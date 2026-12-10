import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium, markup, script, setup, ready} from './player-fixture.mjs';

let browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => browser?.close());

async function fixture(t, {os = 'light', host = '', override, head = '', content, noColorScheme = false, noMatchMedia = false} = {}) {
  const context = await browser.newContext({colorScheme: os});
  t.after(() => context.close());
  const page = await context.newPage();
  await page.route('**/*', route => route.abort());
  const widget = override === undefined ? markup() : markup().replace('data-ll-player', `data-listenlater-theme="${override}" data-ll-player`);
  await page.setContent(`<!doctype html><html data-theme="${host}"><head>${head}</head><body>${content ?? widget}</body></html>`);
  await page.evaluate(() => {
    window.themeRequests = [];
    window.fetch = async (url, options = {}) => {
      themeRequests.push({url, method: options.method || 'GET'});
      return {ok: true, status: 200, json: async () => ({state: 'idle', save_available: true})};
    };
  });
  if (noColorScheme) await page.evaluate(() => {
    const native = window.getComputedStyle;
    window.getComputedStyle = (...args) => new Proxy(native(...args), {
      get(target, key) {
        if (key === 'colorScheme') return undefined;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
  });
  if (noMatchMedia) await page.evaluate(() => { window.matchMedia = undefined; });
  await page.addScriptTag({content: script});
  return page;
}

const theme = page => page.locator('[data-ll-player]').first().getAttribute('data-ll-theme');
async function expectTheme(page, value) {
  await page.waitForFunction(value => document.querySelector('[data-ll-player]')?.dataset.llTheme === value, value, {timeout: 1500});
  assert.equal(await theme(page), value);
}

test('automatic widget follows the blog theme even when the OS prefers light', async t => {
  const page = await fixture(t, {host: 'dark', os: 'light'});
  assert.equal(await theme(page), 'dark');
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await expectTheme(page, 'light');
});

for (const override of ['light', 'dark']) test(`explicit ${override} widget stays fixed across host and OS changes`, async t => {
  const opposite = override === 'light' ? 'dark' : 'light';
  const page = await fixture(t, {override, host: opposite, os: opposite});
  assert.equal(await theme(page), override);
  await page.evaluate(value => document.documentElement.dataset.theme = value, override);
  await page.emulateMedia({colorScheme: override});
  await page.evaluate(value => document.documentElement.dataset.theme = value, opposite);
  await page.emulateMedia({colorScheme: opposite});
  assert.equal(await theme(page), override);
});

for (const override of ['auto', 'invalid', '']) test(`theme option ${JSON.stringify(override)} keeps automatic rendering`, async t => {
  const page = await fixture(t, {override, host: 'dark'});
  assert.equal(await page.locator('.ll-play').isVisible(), true);
  assert.equal(await theme(page), 'dark');
});

for (const [scheme, expected] of [['dark', 'dark'], ['only dark', 'dark'], ['light', 'light'], ['only light', 'light']]) {
  test(`automatic widget follows host color-scheme ${scheme}`, async t => {
    const page = await fixture(t, {os: expected === 'dark' ? 'light' : 'dark', head: `<style>body{color-scheme:${scheme}}</style>`});
    assert.equal(await theme(page), expected);
  });
}

test('automatic widget follows class-based CSS color-scheme changes', async t => {
  const page = await fixture(t, {head: '<style>body{color-scheme:light}body.night{color-scheme:dark}</style>'});
  assert.equal(await theme(page), 'light');
  await page.evaluate(() => document.body.classList.add('night'));
  await expectTheme(page, 'dark');
  await page.evaluate(() => document.body.style.colorScheme = 'light');
  await expectTheme(page, 'light');
});

test('automatic widget falls back to changing OS preference when host supports both schemes', async t => {
  const page = await fixture(t, {os: 'dark', head: '<style>body{color-scheme:light dark}</style>'});
  assert.equal(await theme(page), 'dark');
  await page.emulateMedia({colorScheme: 'light'});
  await expectTheme(page, 'light');
  await page.emulateMedia({colorScheme: 'dark'});
  await expectTheme(page, 'dark');
});

for (const noMatchMedia of [false, true]) test(`unsupported CSS color-scheme keeps the player working${noMatchMedia ? ' without matchMedia' : ' with OS fallback'}`, async t => {
  const page = await fixture(t, {os: 'dark', noColorScheme: true, noMatchMedia});
  assert.equal(await theme(page), noMatchMedia ? 'light' : 'dark');
  assert.equal(await page.locator('.ll-play').isEnabled(), true);
  assert.equal(await page.evaluate(() => themeRequests.length), 1, 'normal reader initialization still runs');
});

test('closest host theme and per-widget overrides remain independent', async t => {
  const content = `<main data-theme="light">${markup(1)}<aside data-theme="dark">${markup(2)}</aside>${markup(3).replace('data-ll-player', 'data-listenlater-theme="dark" data-ll-player')}</main>`;
  const page = await fixture(t, {host: 'dark', content});
  const themes = () => page.locator('[data-ll-player]').evaluateAll(nodes => nodes.map(node => node.dataset.llTheme));
  assert.deepEqual(await themes(), ['light', 'dark', 'dark']);
  await page.locator('[data-ll-player]').first().evaluate(node => node.dataset.listenlaterTheme = 'dark');
  assert.deepEqual(await themes(), ['dark', 'dark', 'dark']);
  await page.locator('[data-ll-player]').first().evaluate(node => node.removeAttribute('data-listenlater-theme'));
  assert.deepEqual(await themes(), ['light', 'dark', 'dark']);
});

test('newly inserted and moved widgets resolve their current ancestor theme', async t => {
  const page = await fixture(t, {host: 'light', content: `${markup(1)}<aside data-theme="dark"></aside>`});
  await page.locator('aside').evaluate((node, html) => node.innerHTML = html, markup(2));
  const inserted = page.locator('aside [data-ll-player]');
  await page.waitForFunction(() => document.querySelector('aside [data-ll-player]')?.dataset.llTheme === 'dark', null, {timeout: 1500});
  assert.equal(await inserted.getAttribute('data-ll-theme'), 'dark');
  await inserted.evaluate(node => document.body.append(node));
  assert.equal(await page.locator('[data-ll-player]').last().getAttribute('data-ll-theme'), 'light');
});

test('live theme switching preserves ready playing audio and makes no reader requests', async t => {
  const f = await setup(browser);
  t.after(f.close);
  await f.respond(0, ready());
  await f.click();
  await f.page.locator('audio').evaluate(audio => { audio.currentTime = 37; audio.playbackRate = 1.5; audio.muted = true; });
  const before = await f.state();
  const beforeMedia = await f.page.locator('audio').evaluate(audio => ({position: audio.currentTime, rate: audio.playbackRate, muted: audio.muted}));
  await f.page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  assert.equal(await theme(f.page), 'dark');
  await f.page.evaluate(() => document.documentElement.dataset.theme = 'light');
  assert.equal(await theme(f.page), 'light');
  assert.deepEqual(await f.state(), before);
  assert.deepEqual(await f.page.locator('audio').evaluate(audio => ({position: audio.currentTime, rate: audio.playbackRate, muted: audio.muted})), beforeMedia);
});

test('shared hosted mounting remains outside embedded theme selection', async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await page.setContent(`<!doctype html><html data-theme="dark"><body>${markup()}</body></html>`);
  const shared = await readFile(new URL('../../dist/shared-player.js', import.meta.url), 'utf8');
  await page.addScriptTag({content: shared + '\nmountPlayers(() => document.querySelectorAll("[data-ll-player]"), () => ({status: () => new Promise(() => {})}));'});
  assert.equal(await theme(page), null);
});
