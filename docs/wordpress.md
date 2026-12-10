# WordPress

The same ZIP installs on either backend. It requires WordPress 6.8 or later and PHP 8.3 or later. Upload it through **Plugins → Add Plugin → Upload Plugin**.

- **Listen Later** is selected by default. Adding a website in Publisher gives the administrator a short-lived connection code. Pair, check storage readiness, enable the connection, and choose the articles and placement. Centrally served v1 assets keep the existing public player URLs.
- **Custom backend** needs a full API base such as `https://audio.example.com/widget/v1`. The per-post choices and placement work the same way. Optional bearer credentials stay in WordPress. Leaving the token empty keeps it for the same API base. Use **Clear saved custom token** to remove it. Only the server sends the token.
- When you change provider on an existing site, have the site's page cache regenerate its article HTML so readers receive the newly selected provider. Normal Listen Later upgrades continue to support the original central paths and the older bundled URLs in already cached article pages.

The custom backend receives the saved public permalink. It is responsible for making recordings unavailable when a source becomes private or is withdrawn. The WordPress plugin checks eligibility before rendering, before forwarding each request, and again before returning the provider's response.

The local HTTP demo uses the same provider protocol. For a disposable WordPress instance, set `LL_PUBLISHER_ALLOW_LOOPBACK` to true in its config. Start the demo with a catalog mapping the actual permalink to settings with a `save` boolean.

~~~json
{"http://127.0.0.1:19171/?p=2":{"save":true}}
~~~

~~~sh
python3 examples/provider/server.py --catalog catalog.json
~~~

## ZIP acceptance test

The custom test installs the actual built ZIP in WordPress Playground, saves settings through the administrator UI, decodes audio in Chromium, completes provider-owned Save, and records blocked browser and server attempts. Seed the Playground cache with WordPress 6.8.8 for an offline run. Store the ZIP in `~/.wordpress-playground/custom-e6539172.zip`. The cache key is the first eight hex characters of SHA-1 over `https://wordpress.org/wordpress-6.8.8.zip`.

~~~sh
npm run build
LL_WORDPRESS_CORE_SELECTOR=https://wordpress.org/wordpress-6.8.8.zip \
  LL_WORDPRESS_TEST_PORTS=19171,19172 \
  node --import ./tests/wordpress/network-guard.mjs --test tests/acceptance/custom-wordpress.test.mjs
~~~
