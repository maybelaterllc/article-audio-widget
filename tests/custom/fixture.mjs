import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, mkdir, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';

export const callsHosted = value => /(^|\.)listenlater\.net$/i.test(new URL(value).hostname.replace(/\.+$/, ''));

export async function example(t, port = 0) {
  const dir = await mkdtemp(join(tmpdir(), 'article-widget-example-'));
  const catalog = join(dir, 'catalog.json');
  async function replaceCatalog(articles) {
    await writeFile(catalog+'.next', JSON.stringify(articles));
    await rename(catalog+'.next', catalog);
  }
  await replaceCatalog({});
  const child = spawn('python3', ['examples/provider/server.py', '--port', String(port), '--catalog', catalog], {
    stdio:['ignore','pipe','inherit']
  });
  const lines = createInterface({input:child.stdout});
  const prepared = [];
  lines.on('line', line => { if (line.startsWith('prepared ')) prepared.push(line); });
  t.after(async () => {
    const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child,'exit');
    child.kill('SIGTERM');
    await exited;
    lines.close();
    await rm(dir, {recursive:true,force:true});
  });
  const [origin] = await Promise.race([
    once(lines, 'line'),
    once(child, 'exit').then(() => { throw new Error('Article example backend failed to start'); })
  ]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  return {origin, base:origin+'/widget/v1', replaceCatalog, prepared};
}

export async function guardedBrowser(t, allowed, intercept) {
  const browser = await chromium.launch({headless:true,
    // The fixture can intercept a loopback document, which has no socket address
    // for Chromium's local-network permission calculation. All egress stays blocked below.
    args:['--disable-background-networking','--disable-features=LocalNetworkAccessChecks'],
    proxy:{server:'http://127.0.0.1:1',bypass:'127.0.0.1'}
  });
  t.after(() => browser.close());
  const context = await browser.newContext({serviceWorkers:'block'});
  const hosted = [], requests = [], errors = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    requests.push({origin:url.origin,path:url.pathname,method:route.request().method()});
    if (callsHosted(url.href)) {
      hosted.push(url.origin+url.pathname);
      return route.abort('blockedbyclient');
    }
    if (intercept && await intercept(route,url)) return;
    if (!allowed.includes(url.origin)) return route.abort('blockedbyclient');
    return route.continue();
  });
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  return {context, hosted, requests, errors};
}

export async function proof(name, result) {
  if (!process.env.WIDGET_EVIDENCE) return;
  const dir = resolve(process.env.WIDGET_EVIDENCE);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,name+'.json'),JSON.stringify(result,null,2)+'\n');
}
