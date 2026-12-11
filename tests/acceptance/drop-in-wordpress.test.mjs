import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer, Server} from 'node:http';
import {test} from 'node:test';
import {runCLI} from '@wp-playground/cli';
import {callsHosted, guardedBrowser, proof} from '../custom/fixture.mjs';

const wpPort = Number(process.env.WIDGET_WORDPRESS_PORT || 19281);
const backendPort = Number(process.env.WIDGET_PROVIDER_PORT || 19282);
const origin = 'http://127.0.0.1:' + wpPort;
const backend = 'http://127.0.0.1:' + backendPort;
const dist = new URL('../../dist/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('plugin-download.json', dist), 'utf8'));
const archive = await readFile(new URL(manifest.filename, dist));
const candidate = {version:manifest.version, filename:manifest.filename, sha256:createHash('sha256').update(archive).digest('hex')};
assert.equal(candidate.sha256, manifest.sha256, 'The consumed ZIP must match its release manifest');
const siteId = '12345678-1234-4123-8123-123456789abc';
const recordingId = '87654321-1234-4123-8123-123456789abc';
const secret = 'fixture-custom-token';
const previousZip = process.env.LL_WORDPRESS_PREVIOUS_ZIP;

const originalListen = Server.prototype.listen;
Server.prototype.listen = function (port, ...args) {
  if (typeof port === 'number') return originalListen.call(this, port, '127.0.0.1', ...args.filter(x => typeof x === 'function'));
  return originalListen.call(this, port, ...args);
};

function audioBytes() {
  const rate = 8000, frames = rate * 5, result = Buffer.alloc(44 + frames * 2);
  result.write('RIFF', 0); result.writeUInt32LE(result.length - 8, 4); result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16); result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22);
  result.writeUInt32LE(rate, 24); result.writeUInt32LE(rate * 2, 28); result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34); result.write('data', 36); result.writeUInt32LE(frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) result.writeInt16LE(Math.round(1000 * Math.sin(frame * Math.PI * 440 / rate)), 44 + frame * 2);
  return result;
}

async function provider(t) {
  const state = {requests:[], generated:0, failed:false, malformed:false, stale:false};
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, backend).pathname;
    if (path === '/publisher/embed/wordpress-v1.js' || path === '/publisher/embed/wordpress-v1.css') {
      response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/css');
      response.end(await readFile(new URL(path.split('/').pop(), dist))); return;
    }
    if (path.startsWith('/media/')) {
      response.setHeader('Content-Type', 'audio/wav'); response.end(audioBytes()); return;
    }
    if (path === '/publisher-save.html') {
      response.setHeader('Content-Type', 'text/html'); response.end('<p>Fixture Save handoff received.</p>'); return;
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    state.requests.push({path, body, origin:request.headers.origin, authorization:request.headers.authorization,
      siteHeader:request.headers['x-ll-site']});
    const json = (status, data) => {
      response.writeHead(status, {'Content-Type':'application/json'}); response.end(JSON.stringify(data));
    };
    if (state.failed) { json(state.failed === 'missing' ? 404 : 503, {error:'Fixture outage'}); return; }
    if (state.stale && path.startsWith('/publisher-generic/')) { json(403, {error:'Stale fixture identity'}); return; }
    if (path === '/publisher-drop-in/bootstrap') {
      assert.equal(request.headers.origin, new URL(body.article_url).origin);
      assert.deepEqual(Object.keys(body), ['article_url']);
      const page = await (await fetch(body.article_url)).text();
      assert.match(page, /<meta name="article-audio-widget" content="wordpress-v1"( data-listenlater-voice="[a-z_]+")?>/);
      json(200, {site_id:state.malformed ? 'invalid' : siteId, coverage:'automatic'}); return;
    }
    if (path === '/publisher-site/protocol') { json(200, {protocol:2, source_epoch:1}); return; }
    const action = path.split('/').pop();
    if (action === 'save-intent') {
      json(200, path.startsWith('/widget/') ? {open_url:backend + '/publisher-save.html'}
        : {save_url:backend + '/publisher-save.html#' + 'x'.repeat(43)}); return;
    }
    if (action === 'play') state.generated++;
    if (!['status', 'play'].includes(action)) { json(404, {error:'Fixture route missing'}); return; }
    const ready = state.generated > 0;
    json(200, {state:ready ? 'ready' : 'idle', save_available:true, guest_listening_available:true,
      audio_url:ready ? backend + '/media/' + siteId + '/' + recordingId : null,
      duration:5, duration_seconds:5, protocol:2, article_id:siteId, recording_id:recordingId,
      save:{label:'Save with fixture provider'}});
  });
  await new Promise(resolve => server.listen(backendPort, resolve));
  t.after(() => new Promise(resolve => {server.closeAllConnections(); server.close(resolve);}));
  return state;
}

async function installation(t, extra = {}, bytes = archive) {
  const guard = '<?php add_filter("http_request_args",function($args,$url){'
    + '$requests=get_option("widget_http_attempts",[]);$requests[]=$url;update_option("widget_http_attempts",$requests,false);return $args;},10,2);'
    + 'add_filter("pre_http_request",function($pre,$args,$url){'
    + 'return str_starts_with($url,"' + backend + '/")?$pre:new WP_Error("blocked","Fixture denied remote request");},1,3);';
  const cli = await runCLI({command:'server', port:wpPort,
    wp:process.env.LL_WORDPRESS_CORE_SELECTOR || 'https://wordpress.org/wordpress-6.9.4.zip',
    php:'8.3', workers:6, login:false,
    blueprint:{constants:{DISABLE_WP_CRON:true, WP_HTTP_BLOCK_EXTERNAL:true, WP_ACCESSIBLE_HOSTS:'127.0.0.1',
      LL_PUBLISHER_ALLOW_LOOPBACK:true, LL_PUBLISHER_CONNECTION_ORIGIN:backend, ...extra},
    steps:[{step:'runPHP', code:"<?php require '/wordpress/wp-load.php'; if(!is_dir(WPMU_PLUGIN_DIR)) mkdir(WPMU_PLUGIN_DIR); "
      + "file_put_contents(WPMU_PLUGIN_DIR.'/widget-fixture.php',base64_decode('" + Buffer.from(guard).toString('base64') + "'));"},
      {step:'installPlugin', pluginData:{resource:'literal',name:manifest.filename,contents:bytes},
        options:{activate:true,targetFolderName:'listen-later-publisher'}}]}});
  t.after(() => cli[Symbol.asyncDispose]());
  const php = async code => {
    const result = await cli.playground.run({code:"<?php require '/wordpress/wp-load.php'; " + code})
      .catch(error => { throw new Error(error.message.split('=== Stdout ===')[0]); });
    assert.ok(!result.errors && !result.exitCode, result.errors || result.text);
    return result.text;
  };
  const id = Number(await php("echo wp_insert_post(['post_type'=>'post','post_status'=>'publish',"
    + "'post_title'=>'Automatic audio fixture','post_content'=>'<p>This public article exercises a freshly installed audio widget.</p>']);"));
  const url = await php('echo get_permalink(' + id + ');');
  return {cli, php, id, url};
}

async function noHostedAttempts(php, trace) {
  const attempts = JSON.parse(await php("echo wp_json_encode(get_option('widget_http_attempts',[]));"));
  assert.deepEqual(attempts.filter(callsHosted), []);
  assert.deepEqual(trace.hosted, []);
  assert.deepEqual(trace.errors, []);
  return attempts;
}

test('fresh ZIP activation plays public posts without account setup and fails without generating work', async t => {
  const state = await provider(t);
  const {php, id, url} = await installation(t);
  assert.equal(await php("echo get_option('ll_publisher_default_enabled');"), '1');
  assert.equal(await php("echo get_option('ll_publisher_site_id','').get_option('ll_publisher_site_credential','');"), '');
  const html = await (await fetch(url)).text();
  assert.match(html, /data-listenlater-drop-in="1"/);
  assert.match(html, /player-drop-in\.js/);
  assert.equal(state.requests.length, 0, 'rendering does not call the service');
  const trace = await guardedBrowser(t, [origin, backend]);
  const page = await trace.context.newPage();
  await page.goto(url);
  const play = page.getByRole('button', {name:'Play article', exact:true});
  await play.waitFor();
  assert.deepEqual(state.requests.map(x => x.path), ['/publisher-drop-in/bootstrap', '/publisher-generic/status']);
  assert.equal(state.generated, 0);
  await play.click();
  await page.waitForFunction(() => document.querySelector('.ll-narration audio')?.currentTime > 0);
  assert.equal(state.generated, 1);
  assert.ok(state.requests.every(x => !x.authorization && !x.siteHeader));
  assert.ok(state.requests.every(x => x.origin === origin));
  await page.getByRole('button', {name:'Listen later in your podcast app', exact:true}).click();
  await page.getByText('Fixture Save handoff received.').waitFor();
  assert.match(page.url(), /publisher-save\.html#widget=1&intent=/);

  state.failed = true;
  await page.goto(url);
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(state.generated, 1);
  state.failed = false;
  await page.getByRole('button', {name:'Check audio status'}).click();
  await play.waitFor();
  state.stale = true;
  await page.reload();
  await page.getByRole('button', {name:'Audio unavailable', exact:true}).waitFor();
  state.stale = false;
  state.failed = 'missing';
  const beforeMissing = state.requests.length;
  await page.reload();
  await page.getByRole('button', {name:'Audio unavailable', exact:true}).waitFor();
  assert.deepEqual(state.requests.slice(beforeMissing).map(x => x.path), ['/publisher-drop-in/bootstrap']);
  state.failed = false;
  state.malformed = true;
  const beforeMalformed = state.requests.length;
  await page.reload();
  await page.getByText(/Connection interrupted/).waitFor();
  assert.deepEqual(state.requests.slice(beforeMalformed).map(x => x.path), ['/publisher-drop-in/bootstrap']);
  assert.equal(state.generated, 1);
  state.malformed = false;
  await page.reload();
  await play.waitFor();
  await php("update_post_meta(" + id + ",'_ll_publisher_enabled','0');");
  await page.reload();
  assert.equal(await page.locator('[data-ll-wordpress-player]').count(), 0);
  assert.equal(await page.locator('meta[name="article-audio-widget"]').count(), 0);
  const before = state.requests.length;
  const rest = origin + '/?rest_route=/listenlater-publisher/v1/posts/' + id + '/play';
  assert.equal((await fetch(rest, {method:'POST', headers:{Origin:origin, 'X-LL-Intent':'play'}})).status, 403);
  assert.equal(state.requests.length, before);
  const attempts = await noHostedAttempts(php, trace);
  await proof('drop-in-wordpress', {status:'PASS', candidate, generated:state.generated, requests:state.requests,
    wordpressHttpAttempts:attempts, browserRequests:trace.requests, core:await php('echo get_bloginfo("version");')});
});

test('custom provider constants work before activation and never attempt Listen Later during failure', async t => {
  const state = await provider(t);
  const {php, url} = await installation(t, {LL_PUBLISHER_PROVIDER:'custom', LL_PUBLISHER_CUSTOM_API_BASE:backend + '/widget/v1',
    LL_PUBLISHER_CUSTOM_TOKEN:secret, LL_PUBLISHER_CONNECTION_ORIGIN:'https://publisher.listenlater.net'});
  const trace = await guardedBrowser(t, [origin, backend]);
  const page = await trace.context.newPage();
  await page.goto(url);
  const play = page.getByRole('button', {name:'Play article', exact:true});
  await play.waitFor();
  assert.equal(await page.locator('meta[name="article-audio-widget"]').count(), 0);
  assert.equal(await page.locator('script[src*="player-custom.js"]').count(), 1);
  assert.ok(!(await page.content()).includes(secret));
  await play.click();
  await page.waitForFunction(() => document.querySelector('.ll-narration audio')?.currentTime > 0);
  state.failed = true;
  await page.reload();
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(state.generated, 1);
  assert.ok(state.requests.every(x => x.path.startsWith('/widget/v1/') && x.authorization === 'Bearer ' + secret && !x.siteHeader));
  const attempts = await noHostedAttempts(php, trace);
  await proof('preconfigured-custom-wordpress', {status:'PASS', candidate, wordpressHttpAttempts:attempts, browserRequests:trace.requests});
});

test('invalid custom configuration stays disconnected without falling back', async t => {
  const {php, url} = await installation(t, {LL_PUBLISHER_PROVIDER:'custom', LL_PUBLISHER_CUSTOM_API_BASE:'invalid',
    LL_PUBLISHER_CONNECTION_ORIGIN:'https://publisher.listenlater.net'});
  const html = await (await fetch(url)).text();
  assert.ok(!html.includes('data-ll-wordpress-player') && !html.includes('player-drop-in.js') && !html.includes('player-custom.js'));
  assert.deepEqual(JSON.parse(await php("echo wp_json_encode(get_option('widget_http_attempts',[]));")), []);
});

test('real previous ZIP upgrades preserve paired credentials, controls and public playback', {skip:!previousZip}, async t => {
  const state = await provider(t);
  const {cli, php, id, url} = await installation(t, {}, await readFile(previousZip));
  const setup = "update_option('ll_publisher_service_url','" + backend + "');"
    + "update_option('ll_publisher_site_id','" + siteId + "');update_option('ll_publisher_site_credential',str_repeat('s',43));"
    + "update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',untrailingslashit(home_url()));"
    + "update_option('ll_publisher_pair_bound',['site_id'=>'" + siteId + "','installation_id'=>'fixture-installation',"
    + "'home_url'=>untrailingslashit(home_url()),'connection_epoch'=>1]);"
    + "update_option('ll_publisher_default_enabled','0');update_option('ll_publisher_placement','below');"
    + "update_post_meta(" + id + ",'_ll_publisher_enabled','1');";
  await php(setup);
  const snapshot = "echo wp_json_encode([get_option('ll_publisher_site_credential'),get_option('ll_publisher_pair_bound'),"
    + "get_option('ll_publisher_default_enabled'),get_option('ll_publisher_placement'),get_post_meta(" + id + ",'_ll_publisher_enabled',true)]);";
  const before = await php(snapshot);
  await cli.playground.writeFile('/tmp/widget-upgrade.zip', archive);
  await php("wp_set_current_user(1); require_once ABSPATH.'wp-admin/includes/file.php';"
    + "require_once ABSPATH.'wp-admin/includes/plugin.php'; require_once ABSPATH.'wp-admin/includes/class-wp-upgrader.php';"
    + "$upgrade=new Plugin_Upgrader(new Automatic_Upgrader_Skin());"
    + "$result=$upgrade->install('/tmp/widget-upgrade.zip',['overwrite_package'=>true]);"
    + "if(is_wp_error($result)||!$result)throw new RuntimeException('Upgrade failed');");
  assert.equal(await php(snapshot), before);
  assert.equal(await php("echo ListenLaterPublisher\\using_drop_in()?'drop-in':'paired';"), 'paired');
  const trace = await guardedBrowser(t, [origin, backend]);
  const page = await trace.context.newPage();
  await page.goto(url);
  const play = page.getByRole('button', {name:'Play article', exact:true});
  await play.waitFor();
  assert.equal(await page.locator('script[src*="wordpress-v1.js"]').count(), 1);
  assert.equal(await page.locator('meta[name="article-audio-widget"]').count(), 0);
  await play.click();
  await page.waitForFunction(() => document.querySelector('.ll-narration audio')?.currentTime > 0);
  assert.equal(state.generated, 1);
  assert.ok(state.requests.every(x => x.path.startsWith('/publisher-site/') && x.authorization === 'Bearer ' + 's'.repeat(43)));
  const attempts = await noHostedAttempts(php, trace);
  await proof('previous-wordpress-upgrade', {status:'PASS', candidate, previousZip, requests:state.requests.map(({authorization,...rest}) => rest),
    wordpressHttpAttempts:attempts, core:await php('echo get_bloginfo("version");')});
});

test('only the administrator can publish an automatic Economy voice', async t => {
  const state = await provider(t);
  const {php, url} = await installation(t);
  const marker = async () => (await (await fetch(url)).text()).match(/<meta name="article-audio-widget"[^>]+>/)[0];
  const initial = await marker();
  assert.equal(initial, '<meta name="article-audio-widget" content="wordpress-v1">');
  const submit = "echo is_wp_error(ListenLaterPublisher\\publisher_action(['operation'=>'voice','voice'=>'google_puck',"
    + "'_wpnonce'=>wp_create_nonce('ll_publisher_settings')]))?'denied':'accepted';";
  assert.equal(await php(submit.replace('google_puck','bf_emma')), 'denied');
  await php("wp_set_password('fixture-voice-password',1);");
  const trace = await guardedBrowser(t, [origin, backend]);
  const admin = await trace.context.newPage();
  await admin.goto(origin + '/wp-login.php');
  await admin.locator('#user_login').fill('admin');
  await admin.locator('#user_pass').fill('fixture-voice-password');
  await admin.locator('#wp-submit').click();
  await admin.waitForURL(/\/wp-admin\//);
  await admin.goto(origin + '/wp-admin/options-general.php?page=listen-later-publisher');
  const select = admin.getByLabel('Economy voice', {exact:true});
  assert.equal(await select.inputValue(), 'af_heart');
  const options = await select.locator('option').evaluateAll(nodes => Object.fromEntries(nodes.map(n => [n.value, n.text])));
  assert.equal(Object.keys(options).length, 17);
  assert.equal(options.pf_dora, 'Dora — Portuguese (Brazil)');
  assert.equal(options.ef_dora, 'Dora — Spanish');
  await select.selectOption('zf_xiaobei');
  await admin.getByRole('button', {name:'Save voice'}).click();
  await admin.getByText('Economy voice saved.').waitFor();
  assert.equal(await select.inputValue(), 'zf_xiaobei');
  assert.equal(await php('wp_set_current_user(1);' + submit), 'denied');
  assert.equal(await php('wp_set_current_user(1);' + submit.replace('google_puck','af_alloy')), 'denied');
  const chosen = await marker();
  assert.equal(chosen, '<meta name="article-audio-widget" content="wordpress-v1" data-listenlater-voice="zf_xiaobei">');
  assert.equal(state.requests.length, 0);
  const reader = await trace.context.newPage();
  await reader.goto(url);
  await reader.getByRole('button', {name:'Play article', exact:true}).click();
  await reader.waitForFunction(() => document.querySelector('.ll-narration audio')?.currentTime > 0);
  assert.deepEqual(state.requests.find(x => x.path.endsWith('/play')).body, {site_id:siteId, article_url:url});
  await select.selectOption('af_heart');
  await admin.getByRole('button', {name:'Save voice'}).click();
  await admin.getByText('Economy voice saved.').waitFor();
  assert.equal(await marker(), initial);
  const attempts = await noHostedAttempts(php, trace);
  await proof('wordpress-voices', {candidate, initial, chosen, options, wordpressHttpAttempts:attempts});
});
