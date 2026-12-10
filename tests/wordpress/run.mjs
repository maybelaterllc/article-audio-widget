// Disposable WordPress/PHP integration runtime. Nothing is installed into a real site.
import {readFile} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Server} from 'node:http';
import {attestInstallation, candidateMode, fixtureConstants, pluginInstallation} from './candidate-install.mjs';

const here = dirname(fileURLToPath(import.meta.url));
import {runCLI} from '@wp-playground/cli';

// Playground does not expose a bind-address option. Keep its temporary listener loopback-only.
const originalListen = Server.prototype.listen;
Server.prototype.listen = function(port, ...args) {
  if (typeof port === 'number') {
    return originalListen.call(this, port, '127.0.0.1', ...args.filter(argument => typeof argument === 'function'));
  }
  return originalListen.call(this, port, ...args);
};

const contentOnly = process.argv[2] === '--content';
const lifecycleOnly = process.argv[2] === '--lifecycle';
const playerOnly = process.argv[2] === '--player-markup';
const legacySettings = process.argv[2] === '--legacy-settings';
const editorialOnly = process.argv[2] === '--editorial';
const content64 = Buffer.from(await readFile(join(here, 'content-cases.json'))).toString('base64');
const plugin = await pluginInstallation(resolve(here, '../../wordpress/listen-later-publisher'));
if (candidateMode && !(contentOnly || lifecycleOnly || playerOnly || legacySettings || editorialOnly))
  throw new Error('Candidate PHP mode must explicitly select one fixture');
const fixture = {
  title: 'A publisher integration article',
  content: '<!-- wp:paragraph --><p>First &amp; second.</p><!-- /wp:paragraph --><!-- wp:code --><pre class="wp-block-code"><code>select * from dual;</code></pre><!-- /wp:code --><!-- wp:paragraph --><p>Continue reading.</p><!-- /wp:paragraph -->',
  expected: 'A publisher integration article\n\nFirst & second.\n\nCode example omitted. See the article for the code.\n\nContinue reading.'
};
const fixture64 = Buffer.from(JSON.stringify(fixture)).toString('base64');
const setup = `<?php require '/wordpress/wp-load.php';
  update_option('ll_test_content_cases', json_decode(base64_decode('${content64}'), true));
  $fixture = json_decode(base64_decode('${fixture64}'), true);
  update_option('blogname', 'Publisher staging test');
  global $wp_rewrite;
  $wp_rewrite->set_permalink_structure('/%postname%/');
  wp_update_user(['ID'=>1, 'display_name'=>'Test editor']);
  wp_delete_post(1, true);
  $id = wp_insert_post(['post_title'=>$fixture['title'], 'post_content'=>$fixture['content'], 'post_status'=>'publish', 'post_name'=>'sample-article', 'post_author'=>1]);
  update_option('ll_test_post', $id);
  update_option('ll_test_expected', $fixture['expected']);
  flush_rewrite_rules();`;

let cli;
try {
  cli = await runCLI({
    command: 'server',
    port: Number(process.env.LL_WORDPRESS_PORT || 8772),
    wp: process.env.LL_WORDPRESS_CORE_SELECTOR || process.env.LL_WORDPRESS_VERSION || '6.8',
    php: '8.3',
    login: false,
    workers: 2,
    mount: plugin.mount,
    blueprint: {
      constants: fixtureConstants({LL_PUBLISHER_ALLOW_LOOPBACK: true, DISABLE_WP_CRON: true,
        ...(legacySettings ? {LL_PUBLISHER_CONNECTION_ORIGIN: ''} : {}),
        ...(editorialOnly ? {LL_PUBLISHER_CONNECTION_ORIGIN: 'https://editorial.example.test'} : {})}),
      steps: [
        plugin.step,
        {step: 'runPHP', code: setup}
      ]
    }
  });
  if (process.env.LL_WORDPRESS_VERSION?.match(/^\d+\.\d+\.\d+$/)) {
    const actual=await cli.playground.run({code: "<?php require '/wordpress/wp-load.php';global $wp_version;echo $wp_version;"});
    if(actual.text.trim()!==process.env.LL_WORDPRESS_VERSION)throw new Error('Pinned WordPress version mismatch');
  }
  await attestInstallation(cli, process.argv[2]);
  const result = await cli.playground.run({code: await readFile(join(here, editorialOnly ? 'test-editorial.php' : contentOnly ? 'test-content.php' : lifecycleOnly ? 'test-lifecycle.php' : playerOnly ? 'test-player.php' : 'test-wordpress.php'), 'utf8')});
  process.stdout.write(result.text || '');
  if (!candidateMode && !contentOnly && !lifecycleOnly && !playerOnly && !result.errors && !result.exitCode) {
    const legacy = await cli.playground.run({code: await readFile(join(here, 'test-editorial-legacy.php'), 'utf8')});
    process.stdout.write(legacy.text || '');
    if (legacy.errors || legacy.exitCode) throw new Error(legacy.errors || 'Legacy editorial checks failed');
    const pairing = await cli.playground.run({code: await readFile(join(here, 'test-pairing.php'), 'utf8')});
    process.stdout.write(pairing.text || '');
    if (!pairing.errors && !pairing.exitCode) {
      const editorial = await cli.playground.run({code: await readFile(join(here, 'test-editorial.php'), 'utf8')});
      process.stdout.write(editorial.text || '');
      if (editorial.errors || editorial.exitCode) throw new Error(editorial.errors || 'Editorial checks failed');
    }
    if (pairing.errors || pairing.exitCode) { process.exitCode = 1; if (pairing.errors) process.stderr.write(String(pairing.errors)); }
  }
  if (result.errors || result.exitCode) {
    if (result.errors) process.stderr.write(String(result.errors));
    process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(String(error && error.stack ? error.stack : error) + '\n');
  process.exitCode = 1;
} finally {
  if (cli) await cli[Symbol.asyncDispose]();
}
