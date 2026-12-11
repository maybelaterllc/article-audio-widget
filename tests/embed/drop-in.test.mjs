import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const site = '12345678-1234-1234-1234-123456789abc';
const origin = 'https://publisher.fixture.test';
const asset = 'https://api.fixture.test/publisher/embed/v1.js';
let browser, script;
before(async () => {
  script = await readFile(new URL('../../dist/v1.js', import.meta.url), 'utf8');
  browser = await chromium.launch({headless:true});
});
after(async () => browser?.close());

async function setup(t, {attributes='', extra='', path='/article', selector='article', prefix='/', clock=false, onApi, waitForAction} = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  const calls = [], errors = [];
  if (clock) {
    await page.clock.install();
    await page.clock.pauseAt(new Date());
  }
  page.on('pageerror', error => errors.push(error.message));
  await page.context().addCookies([{name:'private', value:'secret-cookie', domain:'api.fixture.test', path:'/', secure:true, sameSite:'None'}]);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/publisher/embed/v1.js') return route.fulfill({contentType:'application/javascript', body:script});
    if (url.pathname.endsWith('/v1.css')) return route.fulfill({contentType:'text/css', body:''});
    if (url.pathname.startsWith('/publisher-drop-in/') || url.pathname.startsWith('/publisher-generic/') || url.pathname.startsWith('/widget/v1/')) {
      const action = url.pathname.split('/').pop();
      calls.push({action, url:url.href, body:request.postDataJSON(), headers:request.headers()});
      const reply = await onApi?.({action, calls, page});
      if (reply?.abort) return route.abort('failed');
      const body = action === 'bootstrap' ? {site_id:site, coverage:'automatic'}
        : action === 'config' ? {placement_mode:'selected', article_selector:selector, path_prefix:prefix}
        : action === 'save-intent' ? {save_url:'https://www.listenlater.net/publisher-save.html#'+'x'.repeat(43)}
        : {state:'idle', save_available:true, guest_listening_available:true};
      return route.fulfill({status:reply?.status || 200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':origin, ...reply?.headers}, body:JSON.stringify(reply?.body ?? body)});
    }
    if (url.origin !== origin) return route.fulfill({contentType:'text/html', body:'<!doctype html><title>Save handoff</title>'});
    return route.fulfill({contentType:'text/html', body:'<!doctype html><title>Public story</title>'
      + '<article><p>A public article with enough prose for an automatic player placement.</p></article>'
      + extra + '<script defer src="'+asset+'" data-listenlater '+attributes+'></script>'});
  });
  const actionResponse = waitForAction && page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/' + waitForAction));
  await page.goto(origin+path);
  if (actionResponse) await actionResponse;
  await page.waitForTimeout(100);
  return {page, calls, errors};
}

test('universal snippet bootstraps the page and retains the existing Play and Save contracts', async t => {
  const {page, calls, errors} = await setup(t, {path:'/article?edition=2#reading'});
  await page.getByRole('button', {name:'Play article', exact:true}).waitFor();
  assert.equal(await page.locator('article > .ll-narration:first-child').count(), 1);
  assert.deepEqual(calls.map(call => call.action), ['bootstrap', 'config', 'status']);
  assert.deepEqual(calls[0].body, {article_url:origin+'/article?edition=2'});
  assert.deepEqual(calls[2].body, {site_id:site, article_url:origin+'/article?edition=2'});
  assert.equal(await page.locator('script[data-listenlater]').getAttribute('data-listenlater-site'), null);
  assert.equal(await page.locator('audio').getAttribute('src'), null);
  assert.equal(await page.locator('link[rel=stylesheet]').getAttribute('href'), 'https://api.fixture.test/publisher/embed/v1.css?v=0.8.10');
  await page.locator('.ll-play').click();
  await page.locator('.ll-save').click();
  await page.waitForURL('https://www.listenlater.net/publisher-save.html*');
  assert.deepEqual(calls.map(call => call.action), ['bootstrap', 'config', 'status', 'play', 'save-intent']);
  for (const call of calls) {
    assert.equal(call.headers.origin, origin);
    assert.equal(call.headers.cookie, undefined);
    assert.equal(call.headers.authorization, undefined);
  }
  const handoff = new URLSearchParams(new URL(page.url()).hash.slice(1));
  assert.equal(handoff.get('return_url'), origin+'/article?edition=2#reading');
  assert.deepEqual(errors, []);
});

for (const failure of [{status:503, headers:{'Retry-After':'1'}, body:{error:'temporarily_unavailable'}}, {abort:true}]) {
  test('universal transient failure retries only bootstrap before mounting '+JSON.stringify(failure), async t => {
    const {page, calls} = await setup(t, {onApi:({action, calls}) => action === 'bootstrap' && calls.length === 1 ? failure : null});
    await page.getByRole('button', {name:'Play article', exact:true}).waitFor({timeout:5000});
    assert.deepEqual(calls.map(call => call.action), ['bootstrap', 'bootstrap', 'config', 'status']);
    assert.deepEqual(calls[0].body, calls[1].body);
    assert.equal(await page.locator('audio').getAttribute('src'), null);
  });
}

test('universal retries stop after five harmless bootstrap attempts', async t => {
  const {page, calls} = await setup(t, {clock:true, onApi:() => ({status:503, body:{error:'temporarily_unavailable'}})});
  for (const delay of [1000, 2000, 4000, 8000]) {
    const response = page.waitForResponse(value => value.url().endsWith('/publisher-drop-in/bootstrap'));
    await page.clock.runFor(delay);
    await response;
    await page.waitForTimeout(20);
  }
  await page.clock.fastForward(60000);
  assert.deepEqual(calls.map(call => call.action), Array(5).fill('bootstrap'));
  assert.equal(await page.locator('.ll-narration').count(), 0);
});

test('universal bootstrap cannot read a response allowed for a different source origin', async t => {
  const {page, calls} = await setup(t, {onApi:() => ({headers:{'Access-Control-Allow-Origin':'https://another.fixture.test'}})});
  assert.deepEqual(calls.map(call => call.action), ['bootstrap']);
  assert.equal(await page.locator('.ll-narration').count(), 0);
});

for (const reply of [
  {status:422, body:{error:'installation_not_found'}},
  {body:{site_id:site, coverage:'selected'}},
  {body:{site_id:'invalid', coverage:'automatic'}}
]) test('universal bootstrap rejection never reaches article actions '+JSON.stringify(reply), async t => {
  const {page, calls} = await setup(t, {onApi:() => reply});
  assert.deepEqual(calls.map(call => call.action), ['bootstrap']);
  assert.equal(await page.locator('.ll-narration').count(), 0);
});

for (const options of [{selector:'.missing'}, {prefix:'/other'}]) test('universal placement preserves provider configuration '+JSON.stringify(options), async t => {
  const {page, calls} = await setup(t, options);
  assert.deepEqual(calls.map(call => call.action), ['bootstrap', 'config']);
  assert.equal(await page.locator('.ll-narration').count(), 0);
});

for (const attributes of ['data-listenlater-site="'+site+'"', 'data-listenlater-coverage="selected"']) {
  test('ambiguous universal attributes stop before bootstrap '+attributes, async t => {
    const {page, calls} = await setup(t, {attributes});
    assert.deepEqual(calls, []);
    assert.equal(await page.locator('.ll-narration').count(), 0);
  });
}

test('universal and keyed scripts on the same page stop before bootstrap', async t => {
  const {calls} = await setup(t, {extra:'<script data-listenlater-site="'+site+'"></script>'});
  assert.deepEqual(calls, []);
});

test('duplicate universal execution does not bootstrap or mount twice', async t => {
  const {page, calls} = await setup(t);
  await page.getByRole('button', {name:'Play article', exact:true}).waitFor();
  await page.evaluate(source => {
    Object.defineProperty(document, 'currentScript', {configurable:true, value:document.querySelector('script[data-listenlater]')});
    (0, eval)(source);
  }, script);
  assert.equal(await page.locator('.ll-narration').count(), 1);
  assert.deepEqual(calls.map(call => call.action), ['bootstrap', 'config', 'status']);
});

for (const action of ['bootstrap', 'config']) test('universal marker removed during '+action+' cannot mount', async t => {
  const {page, calls} = await setup(t, {waitForAction:action, onApi:async request => {
    if (request.action === action) await request.page.locator('script[data-listenlater]').evaluate(node => node.remove());
  }});
  assert.deepEqual(calls.map(call => call.action), action === 'bootstrap' ? ['bootstrap'] : ['bootstrap', 'config']);
  assert.equal(await page.locator('.ll-narration').count(), 0);
});

test('custom provider takes precedence before universal Listen Later bootstrap', async t => {
  const {page, calls} = await setup(t, {attributes:'data-provider="https://api.fixture.test/widget/v1"', extra:'<div data-article-player></div>'});
  await page.getByRole('button', {name:'Play article', exact:true}).waitFor();
  assert.equal(await page.locator('[data-article-player] > .ll-narration').count(), 1);
  assert.deepEqual(calls.map(call => call.action), ['status']);
  assert.equal(calls[0].url, 'https://api.fixture.test/widget/v1/status');
});

for (const voice of ['ff_siwis', 'google_puck', 'unknown']) {
  test('published voice stays out of public requests: ' + voice, async t => {
    const {page, calls} = await setup(t, {attributes:'data-listenlater-voice="' + voice + '"'});
    await page.getByRole('button', {name:'Play article', exact:true}).waitFor();
    await page.locator('script[data-listenlater]').evaluate(node => node.dataset.listenlaterVoice = 'bf_emma');
    const sent = page.waitForRequest(request => request.url().endsWith('/publisher-generic/play'));
    await page.locator('.ll-play').click();
    assert.deepEqual((await sent).postDataJSON(), {site_id:site, article_url:origin+'/article'});
    assert.deepEqual(calls[0].body, {article_url:origin+'/article'});
  });
}
