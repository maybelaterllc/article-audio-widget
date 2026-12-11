import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Server} from 'node:http';
import {test} from 'node:test';
import {runCLI} from '@wp-playground/cli';
import {callsHosted, example, guardedBrowser, proof} from '../custom/fixture.mjs';

const wpPort = Number(process.env.WIDGET_WORDPRESS_PORT || 19171);
const backendPort = Number(process.env.WIDGET_PROVIDER_PORT || 19172);
const origin = 'http://127.0.0.1:'+wpPort;
const password = 'local-wordpress-fixture-password';
const token = 'isolated-example-provider-token';
const saveLabel = 'Save to the example queue';
const dist = new URL('../../dist/', import.meta.url);
const {filename} = JSON.parse(await readFile(new URL('plugin-download.json', dist), 'utf8'));
const archive = new URL(filename, dist);

const originalListen = Server.prototype.listen;
Server.prototype.listen = function(port,...args) {
  if (typeof port === 'number') return originalListen.call(this,port,'127.0.0.1',...args.filter(x=>typeof x==='function'));
  return originalListen.call(this,port,...args);
};

test('the release ZIP works with a custom backend and never attempts hosted traffic', async t => {
  const provider = await example(t,backendPort);
  const bytes = await readFile(archive);
  const networkGuard = "<?php\n"
    + 'add_filter("http_request_args", function($args,$url){'
    + '$log=get_option("widget_fixture_requests",[]); $parsed=wp_parse_url($url); '
    + '$log[]=["origin"=>$parsed["scheme"]."://".$parsed["host"].(isset($parsed["port"])?":".$parsed["port"]:""),'
    + '"path"=>$parsed["path"]??"/","has_custom_token"=>($args["headers"]["Authorization"]??null)==="Bearer '+token+'",'
    + '"has_site_header"=>isset($args["headers"]["X-LL-Site"])]; update_option("widget_fixture_requests",$log,false);return $args;},10,2);'
    + 'add_filter("pre_http_request",function($pre,$args,$url){'
    + 'if(!str_starts_with($url,"'+provider.base+'/") || get_option("widget_fixture_outage",false)) '
    + 'return new WP_Error("fixture_network_blocked","Only the local example API is reachable."); return $pre;},1,3);';
  const cli = await runCLI({
    command:'server', port:wpPort, wp:process.env.LL_WORDPRESS_CORE_SELECTOR || '6.8',
    php:'8.3', workers:6, login:false,
    blueprint:{
      constants:{DISABLE_WP_CRON:true, WP_HTTP_BLOCK_EXTERNAL:true, WP_ACCESSIBLE_HOSTS:'127.0.0.1',
        LL_PUBLISHER_ALLOW_LOOPBACK:true},
      steps:[{step:'runPHP',code:"<?php require '/wordpress/wp-load.php'; if(!is_dir(WPMU_PLUGIN_DIR)) mkdir(WPMU_PLUGIN_DIR); "
        +"file_put_contents(WPMU_PLUGIN_DIR.'/widget-fixture.php',base64_decode('"+Buffer.from(networkGuard).toString('base64')+"'));"},
      {step:'installPlugin',pluginData:{resource:'literal',name:filename,contents:bytes},
        options:{activate:true,targetFolderName:'listen-later-publisher'}}]
    }
  });
  t.after(() => cli[Symbol.asyncDispose]());
  const php = async code => {
    const response = await cli.playground.run({code:"<?php require '/wordpress/wp-load.php'; "+code});
    assert.ok(!response.errors && !response.exitCode, response.errors || response.text);
    return response.text;
  };
  const id = Number(await php("wp_set_password('"+password+"',1); echo wp_insert_post(['post_type'=>'post',"
    + "'post_status'=>'publish','post_title'=>'Custom audio fixture','post_content'=>'<p>Custom fixture prose.</p>']);"));
  assert.ok(id>0);
  const postUrl=await php('echo get_permalink('+id+');');
  assert.equal(new URL(postUrl).origin,origin);
  await provider.replaceCatalog({[postUrl]:{save:false}});

  const traces = await guardedBrowser(t,[origin,provider.origin]);
  const admin = await traces.context.newPage();
  await admin.goto(origin+'/wp-login.php');
  await admin.locator('#user_login').fill('admin');
  await admin.locator('#user_pass').fill(password);
  await admin.locator('#wp-submit').click();
  await admin.waitForURL(/\/wp-admin\//);
  const settings = origin+'/wp-admin/options-general.php?page=listen-later-publisher';
  await admin.goto(settings);
  assert.equal(await admin.locator('#ll-provider-mode').inputValue(),'listen-later');
  await admin.getByLabel('Provider',{exact:true}).selectOption('custom');
  await admin.getByLabel('Custom API base').fill('https://publisher.listenlater.net/widget/v1');
  await admin.getByRole('button',{name:'Save audio backend'}).click();
  await admin.getByText('Enter a valid HTTPS custom API base, including its path prefix.').waitFor();
  await admin.getByLabel('Provider',{exact:true}).selectOption('custom');
  await admin.getByLabel('Custom API base').fill(provider.base);
  await admin.getByLabel('Custom bearer token (optional)').fill(token);
  await admin.getByRole('button',{name:'Save audio backend'}).click();
  await admin.getByText('Audio backend saved.').waitFor();
  assert.equal(await admin.locator('#ll-voice').count(), 0);
  assert.equal(await admin.getByText('Connect your Listen Later Publisher account').count(),0);
  await admin.getByLabel('Site narration default').selectOption('1');
  await admin.getByRole('button',{name:'Save site default'}).click();
  await admin.getByText('Site narration default saved.').waitFor();
  await admin.getByLabel('Player placement',{exact:true}).selectOption('below');
  await admin.getByRole('button',{name:'Save placement'}).click();
  await admin.getByText('Player placement saved.').waitFor();
  await php("update_option('ll_publisher_service_url','https://publisher.listenlater.net'); update_option('ll_publisher_site_id','example-site'); update_option('ll_publisher_site_credential',str_repeat('h',43)); update_option('ll_publisher_connected','1');");
  await admin.goto(origin+'/wp-admin/post.php?post='+id+'&action=edit');
  assert.equal(await admin.locator('script[src*="publisher-editorial.js"]').count(),0);
  assert.equal(await admin.locator('[data-ll-editorial]').count(),0);
  const visitor = await traces.context.newPage();
  await visitor.goto(postUrl);
  const play = visitor.getByRole('button',{name:'Play article', exact:true});
  await play.waitFor({timeout:8000}).catch(async error => {
    const status = await visitor.locator('[data-status-text]').allTextContents();
    const server = await php("echo wp_json_encode(get_option('widget_fixture_requests',[]));");
    throw new Error(JSON.stringify({status, browser:traces.requests.slice(-12), errors:traces.errors, server:JSON.parse(server)}),{cause:error});
  });
  assert.equal(await visitor.locator('.ll-save').isVisible(),false);
  assert.equal(await visitor.locator('script[src*="player-custom.js"]').count(),1);
  assert.equal(await visitor.locator('link[href*="player-custom.css"]').count(),1);
  assert.equal(await visitor.locator('script[src*="wordpress-v1.js"]').count(),0);
  assert.equal(await visitor.locator('[data-article-player-wordpress]').count(),1);
  assert.equal(await visitor.locator('[data-article-player-wordpress]').evaluate(node =>
    node.previousElementSibling?.textContent.trim()),'Custom fixture prose.');
  assert.ok(!(await visitor.content()).includes(token));
  assert.equal(provider.prepared.length,0);
  await play.click();
  await visitor.waitForFunction(()=>document.querySelector('.ll-narration audio')?.currentTime>0);
  assert.equal(provider.prepared.length,1);
  const recording=await visitor.locator('.ll-narration audio').evaluate(node=>node.src);

  await provider.replaceCatalog({[postUrl]:{save:true}});
  await visitor.reload();
  const save = visitor.getByRole('button',{name:saveLabel,exact:true});
  await save.waitFor();
  await save.click();
  await visitor.getByRole('button',{name:'Confirm Save'}).click();
  await visitor.getByText('Saved to the example queue.').waitFor();

  await php("update_option('widget_fixture_outage',true);");
  await visitor.goto(postUrl);
  await visitor.getByText(/Connection interrupted/).waitFor();
  await php("delete_option('widget_fixture_outage');");
  await visitor.getByRole('button',{name:'Check audio status'}).click();
  await play.waitFor();
  await play.click();
  await visitor.waitForFunction(()=>document.querySelector('.ll-narration audio')?.currentTime>0);
  await php("update_option('widget_fixture_outage',true);");
  await save.click();
  await visitor.getByText('Could not save. Please try again.').waitFor();
  assert.equal(await visitor.locator('.ll-narration audio').evaluate(node=>node.paused),false);
  await php("delete_option('widget_fixture_outage');");

  const oldRest = origin+'/?rest_route=/listenlater-publisher/v1/posts/'+id+'/status';
  assert.equal((await fetch(oldRest)).status,403);
  await php("wp_update_post(['ID'=>"+id+",'post_status'=>'private']);");
  const customRest = origin+'/?rest_route=/listenlater-publisher/v1/custom/posts/'+id+'/status';
  assert.equal((await fetch(customRest,{method:'POST',headers:{Origin:origin,'X-LL-Intent':'status'}})).status,403);
  await provider.replaceCatalog({});
  assert.equal((await fetch(recording)).status,404);

  const server = JSON.parse(await php("echo wp_json_encode(get_option('widget_fixture_requests',[]));"));
  assert.ok(server.some(x=>x.origin===provider.origin && x.path.endsWith('/play')));
  assert.ok(server.some(x=>x.origin===provider.origin && x.path.endsWith('/save-intent')));
  assert.ok(server.filter(x=>x.origin===provider.origin).every(x=>x.has_custom_token&&!x.has_site_header));
  assert.deepEqual(server.filter(x=>callsHosted(x.origin)),[]);
  assert.deepEqual(traces.hosted,[]);
  assert.deepEqual(traces.errors,[]);
  await proof('custom-wordpress',{status:'PASS',hostedBrowserAttempts:traces.hosted,
    hostedWordPressAttempts:server.filter(x=>callsHosted(x.origin)), browserRequests:traces.requests,
    wordpressHttpAttempts:server, preparedRecordings:provider.prepared.length, core:await php('echo get_bloginfo("version");')});
});
