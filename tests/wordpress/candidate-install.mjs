import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {appendFile, readFile} from 'node:fs/promises';
import {basename} from 'node:path';

const archive = process.env.LL_WORDPRESS_PLUGIN_ZIP;
export const candidateMode = Boolean(process.env.LL_WORDPRESS_INSTALL_RECEIPTS);
let consumedArchiveSha256;

export async function readPluginArchive(path) {
  const contents = await readFile(path);
  if (candidateMode) {
    assert.equal(path, archive, 'Expected exact candidate plugin archive path');
    const manifest = JSON.parse(await readFile(process.env.LL_WORDPRESS_PLUGIN_MANIFEST, 'utf8'));
    consumedArchiveSha256 = createHash('sha256').update(contents).digest('hex');
    assert.equal(consumedArchiveSha256, manifest.archive_sha256, 'Consumed plugin ZIP digest mismatch');
  }
  return contents;
}

export async function pluginInstallation(legacyPath) {
  if (!candidateMode) return {
    mount: [{hostPath: legacyPath, vfsPath: '/wordpress/wp-content/plugins/listen-later-publisher'}],
    step: {step: 'activatePlugin', pluginPath: 'listen-later-publisher/listen-later-publisher.php'},
  };
  assert.ok(archive && process.env.LL_WORDPRESS_PLUGIN_MANIFEST, 'Exact candidate plugin paths are required');
  return {
    mount: [],
    step: {step: 'installPlugin', pluginData: {resource: 'literal', name: basename(archive), contents: await readPluginArchive(archive)},
      options: {activate: true, targetFolderName: 'listen-later-publisher'}},
  };
}

export function fixtureConstants(constants) {
  return candidateMode ? {...constants, WP_HTTP_BLOCK_EXTERNAL: true} : constants;
}

export async function attestInstallation(cli, stage) {
  if (!candidateMode) return;
  const manifest = JSON.parse(await readFile(process.env.LL_WORDPRESS_PLUGIN_MANIFEST, 'utf8'));
  assert.equal(consumedArchiveSha256, manifest.archive_sha256, 'Installation archive provenance missing or changed');
  const result = await cli.playground.run({code: `<?php
    require '/wordpress/wp-load.php';
    require_once ABSPATH.'wp-admin/includes/plugin.php';
    $base = WP_PLUGIN_DIR.'/listen-later-publisher';
    $files = [];
    $iter = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS));
    foreach ($iter as $file) {
      if (!$file->isFile() || $file->isLink()) throw new RuntimeException('Unexpected installed entry');
      $files[substr($file->getPathname(), strlen($base)+1)] = hash_file('sha256', $file->getPathname());
    }
    global $wp_version;
    echo wp_json_encode(['files'=>$files, 'wordpress'=>$wp_version, 'php'=>PHP_VERSION,
      'theme'=>wp_get_theme()->get('Name'), 'theme_version'=>wp_get_theme()->get('Version'),
      'active'=>is_plugin_active('listen-later-publisher/listen-later-publisher.php'),
      'plugin_version'=>get_plugin_data($base.'/listen-later-publisher.php')['Version']]);`});
  assert.ok(!result.errors && !result.exitCode, 'Installed plugin attestation failed');
  const observed = JSON.parse(result.text);
  assert.deepEqual(observed.files, manifest.files, 'Installed WordPress plugin differs from the WAR ZIP');
  assert.equal(observed.wordpress, process.env.LL_WORDPRESS_VERSION, 'Pinned WordPress version mismatch');
  assert.match(observed.php, /^8\.3\./);
  assert.equal(observed.plugin_version, manifest.version);
  assert.equal(observed.active, true);
  await appendFile(process.env.LL_WORDPRESS_INSTALL_RECEIPTS,
    JSON.stringify({stage, archive_sha256: consumedArchiveSha256, ...observed})+'\n', {mode: 0o600});
}
