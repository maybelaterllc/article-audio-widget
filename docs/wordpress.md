# WordPress

The same ZIP installs on either backend. It requires WordPress 6.8 or later and PHP 8.3 or later. Upload it through **Plugins → Add Plugin → Upload Plugin**.

For a fresh installation, activate the plugin and open a public post. Listen Later is selected, narration is enabled for eligible posts, and the plugin's bundled player appears automatically. The server verifies the published WordPress marker on first use and returns the website's public handle. Reader Play starts narration. You can later use a Publisher account to claim the website.

To change Heart, the default voice, open **Settings → Listen Later Publisher → Narration voice**, choose an [Economy voice](economy-voices.md), and click **Save voice**. This applies to new recordings.

Use the site default, individual post controls, and placement controls to choose where narration appears. Drafts, private posts, password-protected posts, excluded content, and disabled posts remain ineligible. The plugin rechecks eligibility before rendering, before forwarding each request, and after the provider responds.

An upgrade preserves existing narration settings, pairing, credentials, placement, and per-post choices. A saved connection, including a disabled one, continues through the paired setup. Fresh automatic activation applies only to installations without saved narration configuration or connection state.

## Custom configuration before activation

Set these constants in `wp-config.php` before activating the ZIP to use your provider from the first request.

~~~php
define('LL_PUBLISHER_PROVIDER', 'custom');
define('LL_PUBLISHER_CUSTOM_API_BASE', 'https://audio.example.com/widget/v1');
~~~

If the provider requires a credential or uses additional media/Save origins, configure them locally as well.

~~~php
define('LL_PUBLISHER_CUSTOM_TOKEN', 'your-server-side-bearer-token');
define('LL_PUBLISHER_CUSTOM_ORIGINS', ['https://media.example.com']);
~~~

The constants take precedence over settings saved in WordPress. Missing or invalid custom values leave custom mode inactive with a configuration error. Setup, admin pages, public pages, playback, Save, and retries must make zero attempted Listen Later requests. The plugin serves its bundled files and forwards eligible article URLs to your API. Optional bearer credentials stay in WordPress.

Without these constants, **Settings → Listen Later Publisher → Custom backend** can set the API base, additional trusted origins, and optional bearer token. Leaving the token empty keeps it for the same API base. Use **Clear saved custom token** to remove it. Changing provider requires the site's cached article HTML to be regenerated so readers receive the selected provider.

## Claiming the default installation

Sign in to Publisher with a verified email and choose **Claim a website that already has the player**. Enter the exact public HTTPS home address. Add the generated `<meta name="listenlater-publisher-claim" content="...">` to that home page's `<head>`, then choose **Verify and claim**. The proof expires after 30 minutes and can be removed after success. The claim retains the site's recordings and monthly usage. The installation marker emitted by the plugin is a separate public marker.

## Local custom-provider example

The custom backend receives the saved public permalink. It is responsible for making recordings unavailable when a source becomes private or is withdrawn.

The local HTTP demo uses the same provider protocol. For a disposable WordPress instance, set `LL_PUBLISHER_ALLOW_LOOPBACK` to true in its config. Start the demo with a catalog mapping the actual permalink to settings with a `save` boolean.

~~~json
{"http://127.0.0.1:19171/?p=2":{"save":true}}
~~~

~~~sh
python3 examples/provider/server.py --catalog catalog.json
~~~

## ZIP acceptance test

The custom test installs the actual built ZIP in WordPress Playground, saves settings through the administrator UI, decodes audio in Chromium, completes provider-owned Save, and records blocked browser and server attempts. Seed the Playground cache with the selected WordPress distribution for an offline run. Its custom cache filename uses the first eight hex characters of SHA-1 over the selected distribution URL.

~~~sh
npm run build
LL_WORDPRESS_CORE_SELECTOR=https://wordpress.org/wordpress-6.9.4.zip \
  LL_WORDPRESS_TEST_PORTS=19171,19172 \
  node --import ./tests/wordpress/network-guard.mjs --test tests/acceptance/custom-wordpress.test.mjs
~~~

The automatic-installation suite also exercises a fresh default install, custom preconfiguration, and an upgrade from an explicitly supplied previous ZIP. Use a disposable previous-release ZIP that is available locally.

~~~sh
LL_WORDPRESS_CORE_SELECTOR=https://wordpress.org/wordpress-6.9.4.zip \
  LL_WORDPRESS_TEST_PORTS=19281,19282 \
  LL_WORDPRESS_PREVIOUS_ZIP=/absolute/path/to/previous-plugin.zip \
  WIDGET_EVIDENCE=/absolute/path/to/qualification-output \
  node --import ./tests/wordpress/network-guard.mjs --test tests/acceptance/drop-in-wordpress.test.mjs
~~~

Inspect `drop-in-wordpress.json`, `preconfigured-custom-wordpress.json`, and `previous-wordpress-upgrade.json` in the evidence directory. A passing blocked-network run requires zero attempted Listen Later requests in custom mode. Run commands against the same built ZIP that will be packaged by Publisher. These commands prescribe release qualification and do not establish that the hosted service has been released.
