# Article Audio Widget

Add audio playback to public articles with an HTML snippet or the WordPress ZIP. The default installation uses Listen Later Publisher. To use your own backend, host the same release files and set its API base.

[Get the WordPress ZIP and player files](https://github.com/maybelaterllc/article-audio-widget/releases/latest).

## Install with Listen Later

In the Publisher dashboard, add your site and copy its generated installation code. Publish the code on a sample article, verify the site, review the extracted text, and turn on listening. The dashboard supplies the site ID and verification challenge.

For WordPress, upload the release ZIP, activate **Listen Later Publisher**, and open **Settings → Listen Later Publisher**. Keep **Listen Later** selected. Paste the connection code from your Publisher account and enable the connection when storage is ready. Set the site default or choose individual public posts.

## Install with a custom backend

Copy the released **v1.js** and **v1.css** into the same directory on your site. Put one player placeholder and the script on each article that should have a player.

~~~html
<div data-article-player></div>
<script defer src="/assets/article-player/v1.js"
        data-provider="https://audio.example.com/widget/v1"></script>
~~~

The backend receives the article URL and supplies the audio. It can also offer its own Save flow. The browser loads the local release and contacts the configured provider.

For WordPress, upload the same ZIP, choose **Custom backend** in the plugin settings, and enter the full API base. The plugin serves its own player files and forwards eligible article requests from WordPress. More setup details are in the [WordPress guide](docs/wordpress.md).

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
