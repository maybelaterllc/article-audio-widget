# Article Audio Widget

Add audio playback to public articles with an HTML snippet or the WordPress ZIP. The default installation uses Listen Later Publisher. To use your own backend, host the same release files and set its API base.

The automatic installation described below is a release candidate. Its hosted-service rollout is pending. Local verification and release requirements are documented in the consuming Publisher repository.

[Get the WordPress ZIP and player files](https://github.com/maybelaterllc/article-audio-widget/releases/latest).

## Install with Listen Later

Add this one script to your public article template.

~~~html
<script defer src="https://publisher.listenlater.net/publisher/embed/v1.js" data-listenlater></script>
~~~

Publish an article containing the script and open it. Listen Later checks the published page, registers its website, and places the player in the article. The reader's first Play prepares the recording. The installation needs no Publisher account, site ID, connection code, build tools, or narration-provider key.

For a fresh WordPress installation, upload the release ZIP and activate **Listen Later Publisher**. Eligible public posts receive the player automatically. Open **Settings → Listen Later Publisher** to change placement or which posts have narration. The [WordPress guide](docs/wordpress.md) covers existing installations and custom configuration before activation.

The default allowance is 100,000 Economy narration characters per registrable domain each UTC month. Subdomains share that allowance. Private hosting suffixes are recognized, so separate tenants such as `alice.github.io` and `bob.github.io` have separate allowances. Reinstalling the player or claiming the website keeps its existing usage and recordings.

Existing keyed snippets and paired WordPress installations keep their saved setup. Use their existing dashboard controls for changes. A domain already managed through that setup cannot obtain a second allowance by adding the universal script.

## Claim an installed website

Sign in to Publisher with a verified email address and open **Claim a website that already has the player**. Enter the exact public HTTPS home address, choose **Get verification tag**, and place the supplied tag in that home page's `<head>`. Choose **Verify and claim**, then remove the tag. Open an article with the player once before claiming so the installation has registered.

Claiming links that exact website to your account and retains its recordings, article identities, and shared monthly usage. Each host is claimed separately. The first release supports the free Economy allowance. Host or path aliases and paid-plan upgrades are planned separately.

## Install with a custom backend

Copy the released **v1.js** and **v1.css** into the same directory on your site. Put one player placeholder and the script on each article that should have a player.

~~~html
<div data-article-player></div>
<script defer src="/assets/article-player/v1.js"
        data-provider="https://audio.example.com/widget/v1"></script>
~~~

The backend receives the article URL and supplies the audio. It can also offer its own Save flow. The browser loads the local release and contacts the configured provider.

For WordPress, configure your provider locally before activating the same ZIP to keep installation, playback, Save, and recovery entirely on your provider. The plugin serves its own player files and forwards eligible article requests from WordPress. The [WordPress guide](docs/wordpress.md) gives the configuration and the settings UI for later changes.

Custom mode makes zero Listen Later requests, including attempted requests during failures. An empty or invalid custom setting displays a configuration error and stays in custom mode. Provider credentials remain on your server.

## Try the included provider

~~~
python3 tools/build_widget.py
python3 examples/provider/server.py --save
~~~

Open `http://127.0.0.1:8081/articles/example`. The first Play prepares the sample recording. The example uses an original, generated tone and an in-memory queue. Omit the Save flag to try playback only. The server binds to loopback. A deployment should implement its own article eligibility, audio retention, and reader authentication.

## Build and test

Python 3 builds the assets and ZIP without third-party packages. The release includes the HTML embed files, central WordPress assets, a shared player for the hosted reader, the WordPress ZIP and its manifest, the MIT license, and SHA-256 checksums.

~~~
npm ci
npx playwright install chromium
npm test
npm run test:wordpress
~~~

The WordPress harness uses disposable WordPress Playground installations. The [provider contract](docs/providers.md) describes the HTTP API and the [WordPress guide](docs/wordpress.md) includes the offline ZIP acceptance command.

## License

The Publisher widget is available under the [MIT License](LICENSE). The
release assets and WordPress ZIP include the license text.

Bootstrap Icons 1.11.3 is used under its own MIT notice, which is included in
the distributed player styles and the WordPress ZIP. See the [original license](src/player/icons/LICENSE) and [icon attribution](src/player/icons/README.md).
