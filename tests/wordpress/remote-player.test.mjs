import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
const wordpress = 'https://wordpress.fixture.test', publisher = 'https://publisher.fixture.test';
const assetPath = '/publisher/embed/wordpress-v1.js';
let browser, bundle, css;
before(async () => {
  bundle = await readFile(new URL('../../dist/wordpress-v1.js', import.meta.url), 'utf8');
  css = await readFile(new URL('../../dist/wordpress-v1.css', import.meta.url), 'utf8');
  browser = await chromium.launch({headless: true});
});
after(async () => browser?.close());
const escapeAttribute = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
function mount(id = 1, {origin = wordpress, service = publisher, plain = false, subdirectory = '', version = '1', changes = {}} = {}) {
  const endpoint = action => origin + subdirectory + (plain ? '/?rest_route=/listenlater-publisher/v1/posts/' : '/wp-json/listenlater-publisher/v1/posts/') + id + '/' + action;
  const attributes = {'data-ll-wordpress-player': version, 'data-site-id': '12345678-1234-1234-1234-123456789abc', 'data-service-origin': service,
    'data-status': endpoint('status'), 'data-play': endpoint('play'), 'data-save': endpoint('save-intent'), ...changes};
  return '<div ' + Object.entries(attributes).map(([name, value]) => name + '="' + escapeAttribute(value) + '"').join(' ') + '></div>';
}
async function fixture(t, {origin = wordpress, service = publisher, source = service + assetPath, markup = mount(1, {origin, service}), duplicates = 1,
    script = bundle, cssFailure = false, scriptFailure = false, pendingCss = false, status = {state: 'idle', save_available: true}, redirectStatus = false,
    colorScheme = 'light', savedReturn = false} = {}) {
  const context = await browser.newContext({colorScheme}); t.after(() => context.close());
  const page = await context.newPage(), calls = [], assetCalls = [], mediaCalls = [], foreignCalls = [];
  let releaseCss;
  const cssGate = pendingCss ? new Promise(resolve => { releaseCss = resolve; }) : Promise.resolve();
  let cssRequested;
  const cssStarted = new Promise(resolve => { cssRequested = resolve; });
  await page.addInitScript(() => {
    window.transportOptions = []; window.playCalls = 0;
    const originalFetch = window.fetch;
    window.fetch = (url, options = {}) => {
      transportOptions.push({url: String(url), credentials: options.credentials, cache: options.cache, redirect: options.redirect,
        method: options.method || 'GET', headers: options.headers});
      return originalFetch(url, options);
    };
    const proto = HTMLMediaElement.prototype;
    Object.defineProperty(proto, 'paused', {get() { return this._paused !== false; }});
    proto.play = function () { playCalls++; this._paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); };
    proto.pause = function () { if (this._paused === false) { this._paused = true; this.dispatchEvent(new Event('pause')); } };
    proto.load = function () {};
  });
  if (savedReturn) await page.addInitScript(origin => {
    const channel = 'a'.repeat(32);
    sessionStorage.setItem('ll.publisher-return', JSON.stringify({channel, url: origin + '/article#reading',
      save: origin + '/wp-json/listenlater-publisher/v1/posts/1/save-intent', expires: Date.now() + 600000, scroll: 0}));
    history.replaceState(null, '', '#ll_saved=' + channel);
  }, origin);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === assetPath) {
      assetCalls.push(request.url());
      return scriptFailure ? route.abort('failed') : route.fulfill({contentType: 'text/javascript', body: script});
    }
    if (url.pathname === '/publisher/embed/wordpress-v1.css') {
      assetCalls.push(request.url()); cssRequested(); await cssGate;
      return cssFailure ? route.abort('failed') : route.fulfill({contentType: 'text/css', body: css});
    }
    const action = (url.searchParams.get('rest_route') || url.pathname).match(/\/listenlater-publisher\/v1\/posts\/(\d+)\/(status|play|save-intent)$/);
    if (action) {
      calls.push({url: request.url(), id: action[1], action: action[2], method: request.method(), headers: request.headers()});
      if (redirectStatus && action[2] === 'status') return route.fulfill({status: 302, headers: {Location: 'https://unexpected.fixture.test/redirect'}});
      const body = action[2] === 'save-intent' ? {save_url: 'https://www.listenlater.net/publisher-save.html#' + 'x'.repeat(43)}
        : action[2] === 'play' ? {state: 'ready', save_available: true, audio_url: service + '/media/recording/audio', duration: 25} : status;
      return route.fulfill({contentType: 'application/json', body: JSON.stringify(body)});
    }
    if (url.pathname.startsWith('/media/')) { mediaCalls.push(request.url()); return route.abort('failed'); }
    if (url.pathname === '/publisher-save.html') return route.fulfill({contentType: 'text/html', body: '<title>Podcast handoff</title>'});
    if (url.origin !== origin) { foreignCalls.push(request.url()); return route.abort('failed'); }
    return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Public article</title><article><p>Keep this readable public article untouched.</p></article>' + markup
      + Array.from({length: duplicates}, () => '<script defer src="' + escapeAttribute(source) + '"></script>').join('')});
  });
  await page.goto(origin + '/article', {waitUntil: pendingCss ? 'domcontentloaded' : 'networkidle'});
  return {page, calls, assetCalls, mediaCalls, foreignCalls, cssStarted, releaseCss, markup};
}

test('generated remote bundle uses the canonical stylesheet digest', () => {
  assert.ok(bundle.includes(createHash('sha256').update(css).digest('hex')));
});
test('empty plugin mount receives central copy and only credential-safe status before Play', async t => {
  const f = await fixture(t);
  assert.equal(f.markup.includes('Save this article'), false);
  assert.equal(await f.page.locator('.ll-save-help').textContent(), 'Save this article for later. No account needed.');
  assert.equal(await f.page.locator('article').textContent(), 'Keep this readable public article untouched.');
  assert.deepEqual(f.calls.map(call => [call.action, call.method]), [['status', 'GET']]);
  assert.equal(f.mediaCalls.length, 0); assert.equal(await f.page.evaluate(() => playCalls), 0);
  assert.equal(await f.page.locator('[data-ll-wordpress-player] .ll-narration').count(), 1);
  for (const call of f.calls) { assert.equal(call.headers.authorization, undefined); assert.equal(call.headers['x-ll-site'], undefined); }
  assert.deepEqual(await f.page.evaluate(() => transportOptions.map(({credentials, cache, redirect}) => ({credentials, cache, redirect}))),
    [{credentials: 'same-origin', cache: 'no-store', redirect: 'error'}]);
  await f.page.locator('.ll-play').click();
  await f.page.waitForFunction(() => playCalls === 1);
  assert.deepEqual(f.calls.map(call => [call.action, call.method]), [['status', 'GET'], ['play', 'POST']]);
  assert.equal(f.calls[1].headers['x-ll-intent'], 'play');
});
test('changing only the central bundle changes copy on identical plugin markup', async t => {
  const markup = mount();
  const first = await fixture(t, {markup});
  const revised = await fixture(t, {markup, script: bundle.replaceAll('Save this article for later. No account needed.', 'Keep this article handy. No account needed.')});
  assert.equal(first.markup, revised.markup);
  assert.equal(await first.page.locator('.ll-save-help').textContent(), 'Save this article for later. No account needed.');
  assert.equal(await revised.page.locator('.ll-save-help').textContent(), 'Keep this article handy. No account needed.');
});
test('central WordPress player follows OS, host theme and inherited color-scheme in automatic mode', async t => {
  for (const options of [
    {colorScheme: 'dark'},
    {markup: '<section data-theme="dark">' + mount() + '</section>'},
    {markup: '<section style="color-scheme: dark">' + mount() + '</section>'},
  ]) {
    const f = await fixture(t, options);
    assert.equal(await f.page.locator('.ll-narration').getAttribute('data-ll-theme'), 'dark');
    assert.deepEqual(f.calls.map(call => call.action), ['status']);
    assert.equal(f.mediaCalls.length, 0);
  }
});
test('live host and mount theme changes retain controller, recording, position, speed, mute and Save state', async t => {
  const f = await fixture(t, {colorScheme: 'dark', markup: '<section id="host" data-theme="dark">' + mount() + '</section>'});
  await f.page.locator('.ll-play').click();
  await f.page.waitForFunction(() => playCalls === 1);
  await f.page.locator('select').selectOption('1.5');
  await f.page.locator('.ll-mute').click();
  await f.page.evaluate(() => {
    window.themeRoot = document.querySelector('.ll-narration');
    const audio = themeRoot.querySelector('audio'); audio.currentTime = 8.25;
    audio.dispatchEvent(new Event('timeupdate'));
  });
  const state = () => f.page.evaluate(() => {
    const root = document.querySelector('.ll-narration'), audio = root.querySelector('audio'), save = root.querySelector('.ll-save');
    return {sameRoot: root === window.themeRoot, src: audio.getAttribute('src'), paused: audio.paused,
      time: audio.currentTime, speed: audio.playbackRate, muted: audio.muted,
      saveText: save.textContent, saveHidden: save.hidden, saveDisabled: save.disabled,
      saveComplete: root.hasAttribute('data-save-complete'), plays: playCalls};
  });
  const before = await state(), calls = f.calls.length;
  assert.equal(before.paused, false); assert.equal(before.time, 8.25);
  assert.equal(before.speed, 1.5); assert.equal(before.muted, true);
  await f.page.locator('#host').evaluate(node => { node.dataset.theme = 'light'; });
  await f.page.waitForFunction(() => document.querySelector('.ll-narration').dataset.llTheme === 'light');
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => { node.dataset.listenlaterTheme = 'light'; });
  await f.page.locator('#host').evaluate(node => { node.dataset.theme = 'dark'; });
  assert.equal(await f.page.locator('.ll-narration').getAttribute('data-ll-theme'), 'light', 'explicit light overrides dark host and OS');
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => { node.removeAttribute('data-listenlater-theme'); });
  await f.page.waitForFunction(() => document.querySelector('.ll-narration').dataset.llTheme === 'dark');
  await f.page.emulateMedia({colorScheme: 'light'});
  await f.page.locator('#host').evaluate(node => { node.removeAttribute('data-theme'); });
  await f.page.waitForFunction(() => document.querySelector('.ll-narration').dataset.llTheme === 'light');
  assert.deepEqual(await state(), before);
  assert.equal(f.calls.length, calls, 'appearance changes do not re-read status or repeat Play/Save');
});
test('theme changes preserve a confirmed Save return without resetting or resending it', async t => {
  const f = await fixture(t, {savedReturn: true, colorScheme: 'dark'});
  const root = f.page.locator('.ll-narration');
  assert.equal(await root.getAttribute('data-save-complete'), '');
  assert.equal(await f.page.locator('.ll-save').isVisible(), false);
  const savedText = await f.page.locator('.ll-save-result').textContent();
  assert.match(savedText, /Added to your Listen Later podcast/);
  await root.evaluate(node => { window.themeRoot = node; });
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => { node.dataset.listenlaterTheme = 'light'; });
  await f.page.waitForFunction(() => document.querySelector('.ll-narration').dataset.llTheme === 'light');
  assert.equal(await root.evaluate(node => node === window.themeRoot), true);
  assert.equal(await root.getAttribute('data-save-complete'), '');
  assert.equal(await f.page.locator('.ll-save-result').textContent(), savedText);
  assert.equal(await f.page.locator('.ll-save').isVisible(), false);
  assert.deepEqual(f.calls.map(call => call.action), ['status']);
});
for (const [name, options] of [['pretty subdirectory', {subdirectory: '/blog'}], ['plain REST', {plain: true}], ['plain subdirectory', {plain: true, subdirectory: '/blog'}]]) {
  test('same-origin proxy keeps ' + name + ' route identity', async t => {
    const f = await fixture(t, {markup: mount(7, options)});
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].id, '7');
    await f.page.locator('.ll-save').click(); await f.page.waitForURL('https://www.listenlater.net/publisher-save.html*');
    assert.equal(f.calls[1].action, 'save-intent'); assert.equal(f.calls[1].method, 'POST');
    assert.equal(f.calls[1].headers['x-ll-intent'], 'save-intent');
    assert.equal(f.page.context().pages().length, 1);
  });
}
test('HTTP publisher article can retain same-origin WordPress proxy with secure central assets', async t => {
  const origin = 'http://wordpress.fixture.test';
  const f = await fixture(t, {origin}); assert.equal(f.calls.length, 1);
  assert.equal(new URL(f.calls[0].url).origin, origin);
});
test('explicit loopback fixture supports its HTTP central asset origin', async t => {
  const service = 'http://127.0.0.1:18881', origin = 'http://127.0.0.1:18880';
  const f = await fixture(t, {origin, service}); assert.equal(f.calls.length, 1);
});
for (const service of ['https://publisher.fixture.test:443', 'http://127.0.0.1:80']) {
  test('explicit default service and script port normalizes safely: ' + service, async t => {
    const f = await fixture(t, {service});
    assert.equal(f.calls.length, 1);
    assert.equal(await f.page.locator('.ll-narration').count(), 1);
    assert.equal(await f.page.locator('link[data-ll-wordpress-style]').getAttribute('href'),
      new URL(service).origin + '/publisher/embed/wordpress-v1.css?v=' + createHash('sha256').update(css).digest('hex'));
  });
}
for (const [name, changes] of [
  ['foreign status origin', {'data-status': 'https://unexpected.fixture.test/wp-json/listenlater-publisher/v1/posts/1/status'}],
  ['foreign play origin', {'data-play': 'https://unexpected.fixture.test/wp-json/listenlater-publisher/v1/posts/1/play'}],
  ['service-origin mismatch', {'data-service-origin': 'https://unexpected.fixture.test'}],
  ['service origin with trailing slash', {'data-service-origin': publisher + '/'}],
  ['service origin with a path', {'data-service-origin': publisher + '/publisher'}],
  ['service origin with credentials', {'data-service-origin': 'https://user:secret@publisher.fixture.test'}],
  ['service origin with a query', {'data-service-origin': publisher + '?token=secret'}],
  ['service origin with a fragment', {'data-service-origin': publisher + '#fragment'}],
  ['different post action', {'data-play': wordpress + '/wp-json/listenlater-publisher/v1/posts/2/play'}],
  ['unrelated same-origin path', {'data-play': wordpress + '/account/delete'}],
  ['credentials in endpoint', {'data-status': 'https://user:secret@wordpress.fixture.test/wp-json/listenlater-publisher/v1/posts/1/status'}],
  ['extra REST query parameter', {'data-status': wordpress + '/?rest_route=/listenlater-publisher/v1/posts/1/status&token=secret'}],
  ['unsupported contract', {'data-ll-wordpress-player': '2'}],
]) test(name + ' leaves mount inert', async t => {
  const f = await fixture(t, {markup: mount(1, {changes})});
  assert.equal(f.calls.length, 0); assert.equal(await f.page.locator('.ll-narration').count(), 0); assert.deepEqual(f.foreignCalls, []);
});
for (const source of [publisher + assetPath + '?ver=0.9.0', publisher + assetPath + '#fragment', 'http://publisher.fixture.test' + assetPath]) {
  test('noncanonical script identity is inert: ' + source, async t => {
    const f = await fixture(t, {source}); assert.equal(f.calls.length, 0);
    assert.equal(f.assetCalls.filter(url => url.includes('wordpress-v1.css')).length, 0);
  });
}
for (const failed of ['scriptFailure', 'cssFailure']) test(failed + ' preserves readable article without requests or controls', async t => {
  const f = await fixture(t, {[failed]: true});
  assert.equal(f.calls.length, 0); assert.equal(await f.page.locator('.ll-narration').count(), 0);
  assert.equal(await f.page.locator('article').textContent(), 'Keep this readable public article untouched.');
});
test('stylesheet must finish before markup or status is mounted', async t => {
  const f = await fixture(t, {pendingCss: true}); await f.cssStarted;
  assert.equal(f.calls.length, 0); assert.equal(await f.page.locator('.ll-narration').count(), 0);
  f.releaseCss(); await f.page.waitForFunction(() => transportOptions.length === 1);
  assert.equal(await f.page.locator('.ll-narration').count(), 1);
});
test('mount removed while CSS is pending never sends status', async t => {
  const f = await fixture(t, {pendingCss: true}); await f.cssStarted;
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => node.remove());
  f.releaseCss(); await f.page.waitForLoadState('networkidle');
  assert.equal(f.calls.length, 0); assert.equal(await f.page.locator('.ll-narration').count(), 0);
});
test('duplicate scripts and DOM mutations mount each widget once with one stylesheet', async t => {
  const f = await fixture(t, {duplicates: 2, markup: mount(1) + mount(2)});
  assert.deepEqual(f.calls.map(call => call.id).sort(), ['1', '2']);
  assert.equal(await f.page.locator('.ll-narration').count(), 2);
  assert.equal(await f.page.locator('link[data-ll-wordpress-style]').count(), 1);
  assert.equal(f.assetCalls.filter(url => url.includes('wordpress-v1.css')).length, 1);
  await f.page.locator('article').evaluate(node => { node.className = 'changed'; node.append(document.createElement('span')); });
  await f.page.waitForLoadState('networkidle'); assert.equal(f.calls.length, 2);
});
test('hidden mounts stay inert then join current lifecycle when revealed and reinserted', async t => {
  const f = await fixture(t, {markup: '<section hidden id="region">' + mount() + '</section>'});
  assert.equal(f.calls.length, 0);
  await f.page.locator('#region').evaluate(node => { node.hidden = false; });
  await f.page.waitForFunction(() => transportOptions.length === 1);
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => { window.detachedMount = node; node.remove(); });
  await f.page.locator('#region').evaluate(node => node.append(window.detachedMount));
  await f.page.waitForFunction(() => transportOptions.length === 2);
  assert.equal(await f.page.locator('.ll-narration').count(), 1);
  await f.page.evaluate(() => { dispatchEvent(new Event('pagehide')); dispatchEvent(new Event('pageshow')); });
  await f.page.waitForFunction(() => transportOptions.length === 3);
  assert.equal(await f.page.evaluate(() => playCalls), 0);
});
test('dynamic mount initializes once, and endpoint mutation disposes its player without foreign requests', async t => {
  const f = await fixture(t, {markup: ''}); assert.equal(f.calls.length, 0);
  await f.page.locator('article').evaluate((article, html) => article.insertAdjacentHTML('afterend', html), mount(9));
  await f.page.waitForFunction(() => transportOptions.length === 1);
  await f.page.locator('[data-ll-wordpress-player]').evaluate(node => { node.dataset.play = 'https://unexpected.fixture.test/account/delete'; });
  await f.page.waitForFunction(() => !document.querySelector('.ll-narration'));
  assert.equal(f.calls.length, 1); assert.deepEqual(f.foreignCalls, []);
});
test('redirects from same-origin proxy are not followed to another origin', async t => {
  const f = await fixture(t, {redirectStatus: true});
  assert.equal(f.calls.length, 1); assert.deepEqual(f.foreignCalls, []);
  assert.match(await f.page.locator('[data-status-text]').textContent(), /Connection interrupted/);
});
test('actual WordPress PHP mounts use the central bundle and retain Play and Save transport',
  {skip: !process.env.LL_WORDPRESS_MARKUP_JSON}, async t => {
    const exported = JSON.parse(await readFile(process.env.LL_WORDPRESS_MARKUP_JSON, 'utf8'));
    assert.equal(new URL(exported.script).pathname, assetPath);
    assert.match(exported.environment.php, /^8\.3\./);
    assert.doesNotMatch(exported.html, /credential|authorization|Bearer|sssssssssssssssssssssssssssssssssssssssssss/i);
    assert.equal(exported.html.includes('Save this article'), false);
    const markup = exported.html.replaceAll(exported.home, wordpress).replaceAll(new URL(exported.script).origin, publisher);
    const source = exported.script.replace(new URL(exported.script).origin, publisher);
    const f = await fixture(t, {markup, source});
    assert.equal(await f.page.locator('[data-ll-wordpress-player="1"]').count(), 2);
    assert.equal(await f.page.locator('.ll-narration').count(), 2);
    assert.equal(await f.page.locator('.ll-save-help').first().textContent(), 'Save this article for later. No account needed.');
    assert.deepEqual(f.calls.map(call => call.action), ['status', 'status']);
    assert.equal(new Set(f.calls.map(call => call.id)).size, 2);
    assert.equal(f.mediaCalls.length, 0); assert.equal(await f.page.evaluate(() => playCalls), 0);
    const firstId = f.calls[0].id;
    await f.page.locator('.ll-play').first().click();
    await f.page.waitForFunction(() => playCalls === 1);
    assert.deepEqual(f.calls.at(-1).action, 'play'); assert.equal(f.calls.at(-1).id, firstId);
    await f.page.locator('.ll-save').first().click();
    await f.page.waitForURL('https://www.listenlater.net/publisher-save.html*');
    assert.equal(f.calls.at(-1).action, 'save-intent'); assert.equal(f.calls.at(-1).id, firstId);
    assert.deepEqual(f.calls.filter(call => call.method === 'POST').map(call => call.action), ['play', 'save-intent']);
    for (const call of f.calls) { assert.equal(call.headers.authorization, undefined); assert.equal(call.headers['x-ll-site'], undefined); }
    assert.deepEqual(f.foreignCalls, []);
  });
