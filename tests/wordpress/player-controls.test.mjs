import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium, setup, ready} from './player-fixture.mjs';

let browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => browser?.close());
async function fixture(t, options) {
  const f = await setup(browser, options);
  t.after(f.close);
  return f;
}
async function metadata(page, duration = 120) {
  await page.locator('audio').first().evaluate((audio, seconds) => {
    Object.defineProperty(audio, 'duration', {configurable: true, get: () => seconds});
    Object.defineProperty(audio, 'readyState', {configurable: true, get: () => 1});
    audio.dispatchEvent(new Event('loadedmetadata'));
  }, duration);
}

test('ready custom rail replaces native chrome without starting or preloading audio', async t => {
  const f = await fixture(t);
  await f.respond(0, ready());
  assert.equal(await f.page.locator('.ll-custom-controls').count(), 1);
  assert.equal(await f.page.locator('.ll-custom-controls').isVisible(), true);
  assert.equal(await f.page.locator('audio').isVisible(), false);
  assert.equal(await f.page.locator('audio').getAttribute('preload'), 'none');
  assert.equal(await f.page.locator('.ll-seek').isDisabled(), true);
  assert.equal(await f.page.locator('[data-duration]').textContent(), '2:00');
  assert.equal((await f.state()).plays, 0);
  assert.equal((await f.state()).requests.length, 1);
});

test('native range keyboard seeking updates the audio and readable elapsed time without playing', async t => {
  const f = await fixture(t);
  await f.respond(0, ready());
  await metadata(f.page);
  assert.equal(await f.page.locator('.ll-seek').isEnabled(), true);
  await f.page.locator('.ll-seek').press('End');
  await f.page.locator('.ll-seek').press('ArrowLeft');
  assert.equal(await f.page.locator('audio').evaluate(a => a.currentTime), 119);
  assert.equal(await f.page.locator('[data-elapsed]').textContent(), '1:59');
  assert.equal(await f.page.locator('.ll-seek').getAttribute('aria-valuetext'), '1:59 of 2:00');
  await f.page.locator('.ll-seek').press('Home');
  assert.equal(await f.page.locator('audio').evaluate(a => a.currentTime), 0);
  assert.equal((await f.state()).plays, 0);
  assert.equal((await f.state()).requests.length, 1);
});

test('media events correct duration and update progress without adding live status chatter', async t => {
  const f = await fixture(t);
  await f.respond(0, ready());
  await metadata(f.page, 125);
  await f.page.locator('audio').evaluate(a => { a.currentTime = 37.5; a.dispatchEvent(new Event('timeupdate')); });
  assert.equal(await f.page.locator('[data-duration]').textContent(), '2:05');
  assert.equal(await f.page.locator('[data-elapsed]').textContent(), '0:37');
  assert.equal(await f.page.locator('.ll-seek').getAttribute('max'), '125');
  assert.equal((await f.state()).text, '');
  assert.equal(await f.page.locator('[data-elapsed]').getAttribute('aria-live'), null);
});

test('unknown duration stays unavailable until finite media metadata is received', async t => {
  const f = await fixture(t);
  await f.respond(0, {...ready(), duration: 'Infinity'});
  assert.equal(await f.page.locator('[data-duration]').textContent(), '--:--');
  assert.equal(await f.page.locator('.ll-seek').isDisabled(), true);
  await metadata(f.page, Infinity);
  assert.equal(await f.page.locator('.ll-seek').isDisabled(), true);
  await metadata(f.page, 61);
  assert.equal(await f.page.locator('[data-duration]').textContent(), '1:01');
  assert.equal(await f.page.locator('.ll-seek').isEnabled(), true);
});

test('resuming near the end uses corrected media duration instead of restarting', async t => {
  const f = await fixture(t);
  await f.respond(0, ready());
  await metadata(f.page, 125);
  await f.page.locator('audio').evaluate(a => { a.currentTime = 122; a.dispatchEvent(new Event('timeupdate')); });
  await f.click();
  assert.equal(await f.page.locator('audio').evaluate(a => a.currentTime), 122);
  assert.equal((await f.state()).plays, 1);
});

test('mute and speed affect only their widget and reflect native audio changes', async t => {
  const f = await fixture(t, {count: 2});
  await f.respond(0, ready('first'));
  await f.respond(1, ready('second'));
  await f.page.locator('.ll-mute').first().click();
  assert.equal(await f.page.locator('audio').first().evaluate(a => a.muted), true);
  assert.equal(await f.page.locator('audio').nth(1).evaluate(a => a.muted), false);
  assert.equal(await f.page.locator('.ll-mute').first().getAttribute('aria-pressed'), 'true');
  assert.equal(await f.page.locator('.ll-mute').first().getAttribute('aria-label'), 'Unmute audio');
  await f.page.locator('select').first().selectOption('1.5');
  assert.equal(await f.page.locator('audio').first().evaluate(a => a.playbackRate), 1.5);
  await f.page.locator('audio').first().evaluate(a => { a.muted = false; a.dispatchEvent(new Event('volumechange')); });
  assert.equal(await f.page.locator('.ll-mute').first().getAttribute('aria-pressed'), 'false');
});

test('suspension hides custom controls and ignores late metadata or seek events', async t => {
  const f = await fixture(t);
  await f.respond(0, ready());
  await metadata(f.page);
  await f.page.evaluate(() => dispatchEvent(new Event('pagehide')));
  await metadata(f.page);
  await f.page.locator('.ll-seek').evaluate(range => { range.value = '50'; range.dispatchEvent(new Event('input')); });
  assert.equal(await f.page.locator('.ll-transport').isVisible(), false);
  assert.equal(await f.page.locator('.ll-seek').isDisabled(), true);
  assert.equal((await f.state()).src, null);
  assert.equal((await f.state()).plays, 0);
});

test('legacy markup retains the native media controls', async t => {
  const f = await fixture(t, {legacy: true});
  await f.respond(0, ready());
  assert.equal(await f.page.locator('.ll-custom-controls').count(), 0);
  assert.equal(await f.page.locator('audio').isVisible(), true);
  assert.equal(await f.page.locator('audio').evaluate(a => a.controls), true);
  await f.click();
  assert.equal((await f.state()).plays, 1);
});
