import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {example, guardedBrowser, proof} from './fixture.mjs';

const playButton = page => page.getByRole('button',{name:'Play article', exact:true});
const saveButton = page => page.getByRole('button',{name:'Save to the example queue', exact:true});
const playing = page => page.waitForFunction(() => document.querySelector('.ll-narration audio')?.currentTime > 0);
const pathname = '/articles/example';

test('release uses an independent provider for placement, playback, deduplication, and Save', async t => {
  const server = await example(t);
  const article = server.origin+pathname;
  const traces = await guardedBrowser(t, [server.origin]);
  const a = await traces.context.newPage(), b = await traces.context.newPage();
  await server.replaceCatalog({[article]:{save:false}});
  await Promise.all([a.goto(article+'#reading'),b.goto(article)]);
  await Promise.all([playButton(a).waitFor(),playButton(b).waitFor()]);
  assert.equal(await a.locator('.ll-save').isVisible(),false);
  assert.equal(await a.locator('.ll-credit').count(),0);
  assert.equal(await a.locator('[data-article-player] .ll-narration').count(),1);
  assert.equal(traces.requests.filter(x => x.path.endsWith('/play') || x.path.startsWith('/recordings/')).length,0);
  const ready = p => p.waitForResponse(r => r.url()===server.base+'/play');
  const results = await Promise.all([ready(a),ready(b),playButton(a).click(),playButton(b).click()]);
  assert.ok(results.slice(0,2).every(r => r.ok()));
  await Promise.all([playing(a),playing(b)]);
  assert.equal(server.prepared.length,1);
  const audioUrl = await a.locator('audio').evaluate(audio => audio.src);
  await a.reload();
  await playButton(a).waitFor();
  assert.equal(await a.locator('audio').getAttribute('src'),null);
  await playButton(a).click();
  await playing(a);
  assert.equal(server.prepared.length,1);

  await server.replaceCatalog({[article]:{save:true}});
  await a.reload();
  await saveButton(a).waitFor();
  await saveButton(a).click();
  await a.getByRole('button',{name:'Confirm Save'}).click();
  assert.match(await a.locator('body').innerText(),/Saved to the example queue/);

  await server.replaceCatalog({});
  await a.goto(article);
  await a.getByRole('button',{name:'Audio unavailable'}).waitFor();
  assert.equal(await a.locator('.ll-save').isVisible(),false);
  assert.equal((await fetch(audioUrl)).status,404);
  assert.deepEqual(traces.hosted,[]);
  assert.deepEqual(traces.errors,[]);
  await proof('custom-embed', {
    status:'PASS', preparedRecordings:server.prepared.length, hostedAttempts:traces.hosted,
    browserRequests:traces.requests, playback:'native audio', save:'provider confirmation', withdrawal:'HTTP 404'
  });
});

test('release supports cross-origin JSON and failed Save without a fallback', async t => {
  const provider = await example(t);
  const blog = await example(t);
  const article = blog.origin+pathname;
  await provider.replaceCatalog({[article]:{save:true}});
  const file = await readFile(new URL('../../dist/v1.js',import.meta.url));
  let outage = false, foreignSave = true;
  const traces = await guardedBrowser(t, [provider.origin,blog.origin], async (route,url) => {
    if (url.href===article && route.request().isNavigationRequest()) {
      await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Another article</title>'
        + '<div data-article-player></div><script defer src="/assets/article-player/v1.js" data-provider="'
        + provider.base + '" data-provider-origins="' + blog.origin + '"></script>'});
      return true;
    }
    if (url.origin===blog.origin && url.pathname.endsWith('/v1.js')) {
      await route.fulfill({contentType:'application/javascript',body:file}); return true;
    }
    if (url.origin===provider.origin && url.pathname.startsWith('/widget/v1/') && outage) {
      await route.abort('failed'); return true;
    }
    if (url.href===provider.base+'/save-intent' && foreignSave && route.request().method()==='POST') {
      await route.fulfill({json:{open_url:'https://www.listenlater.net/publisher-save.html'},headers:{'Access-Control-Allow-Origin':blog.origin}});
      return true;
    }
    return false;
  });
  const page = await traces.context.newPage();
  const diagnostics = [];
  page.on('requestfailed', r => diagnostics.push([r.method(),r.url(),r.failure()?.errorText]));
  page.on('console', message => {if (message.type()==='error') diagnostics.push(message.text());});
  page.on('response', r => {if (r.url().startsWith(provider.base)) diagnostics.push([r.request().method(),r.url(),r.status()]);});
  outage = true;
  await page.goto(article);
  await page.locator('[data-status-text]').getByText(/Connection interrupted/).waitFor();
  outage = false;
  await page.getByRole('button',{name:'Check audio status'}).click();
  await playButton(page).waitFor({timeout:8000}).catch(async error => {
    throw new Error(JSON.stringify({diagnostics, status:await page.locator('[data-status-text]').textContent()}),{cause:error});
  });
  await playButton(page).click();
  await playing(page);
  await saveButton(page).click();
  await page.getByText('Could not save. Please try again.').waitFor();
  assert.equal(page.url(),article);
  assert.equal(await page.locator('audio').evaluate(a=>a.paused),false);
  foreignSave = false;
  await saveButton(page).click();
  await page.getByRole('button',{name:'Confirm Save'}).waitFor();
  assert.deepEqual(traces.hosted,[]);
  assert.deepEqual(traces.errors,[]);
  await proof('custom-embed-recovery',{status:'PASS',hostedAttempts:traces.hosted,requests:traces.requests});
});

test('invalid or empty custom settings never enter hosted verification', async t => {
  const provider = await example(t);
  let custom = '';
  const traces = await guardedBrowser(t,[provider.origin], async (route,url) => {
    if (!route.request().isNavigationRequest()) return false;
    await route.fulfill({contentType:'text/html',body:'<div data-article-player></div>'
      + '<script src="/assets/article-player/v1.js" data-listenlater-site="11111111-1111-4111-8111-111111111111" data-provider="'+custom+'"></script>'});
    return true;
  });
  const page = await traces.context.newPage();
  for (const value of ['', 'not-a-url', 'https://publisher.listenlater.net/widget/v1']) {
    custom = value;
    await page.goto(provider.origin+pathname);
    await page.getByRole('status').getByText(/valid HTTPS custom provider URL/).waitFor();
  }
  assert.deepEqual(traces.hosted,[]);
  assert.ok(traces.requests.every(x => x.path===pathname||x.path==='/assets/article-player/v1.js'));
});
