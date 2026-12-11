# Article Audio Widget

**Give your articles a Play button.** Readers can listen on your site or save a story to their podcast app for the ride home.

[**Hear a sample article (1:24)**](https://publisher.listenlater.net/the-long-way-home) · [Get the HTML snippet](#html) · [Download the WordPress plugin](https://github.com/maybelaterllc/article-audio-widget/releases/download/v0.12.0/listen-later-publisher-0.12.0.zip)

Add a **Listen to this article** player with one line of HTML or the WordPress plugin. Listen Later handles text-to-speech and audio hosting. **No signup or API key required.**

You get **100,000 free characters of Economy narration per domain each month**. Only new narration counts. Replays are free. [Listen to 17 voices in seven languages](#choose-a-voice).

The player is [open source under MIT](LICENSE). You can also [use your own audio service](#install-with-a-custom-backend).

## Install with Listen Later

Choose one option for your public HTTPS site.

### HTML

Paste this line once into your article template.

~~~html
<script defer src="https://publisher.listenlater.net/publisher/embed/v1.js" data-listenlater></script>
~~~

Publish the change and open an article. Listen Later registers your site automatically. Press **Play** above the article text to hear it.

### WordPress

The plugin requires WordPress 6.8+ and PHP 8.3+. Using your own audio service? [Configure it before activation](docs/wordpress.md#custom-configuration-before-activation).

1. [Download the plugin ZIP](https://github.com/maybelaterllc/article-audio-widget/releases/download/v0.12.0/listen-later-publisher-0.12.0.zip).
2. Go to **Plugins → Add Plugin → Upload Plugin**, select the ZIP and click **Install Now**.
3. Activate **Listen Later Publisher** and open a public post. The player appears automatically on eligible posts.

In **Settings → Listen Later Publisher**, choose which posts get audio and where the player appears. [WordPress guide](docs/wordpress.md)

## Choose a voice

Choose from **17 Economy voices in seven languages** without a Publisher account. If you skip this step, [Heart](https://publisher.listenlater.net/resources/voices/economy/af_heart.mp3) reads your articles in US English.

<details>
<summary>Hear all 17 voices and find their HTML IDs</summary>

Click a name to hear a sample. Choose a voice that matches your article’s language. The widget reads the original text without translating it.

| Language | Voice sample | HTML voice ID |
| --- | --- | --- |
| English (US) | [Heart](https://publisher.listenlater.net/resources/voices/economy/af_heart.mp3) (default) | `af_heart` |
| English (US) | [Bella](https://publisher.listenlater.net/resources/voices/economy/af_bella.mp3) | `af_bella` |
| English (UK) | [Emma](https://publisher.listenlater.net/resources/voices/economy/bf_emma.mp3) | `bf_emma` |
| English (UK) | [George](https://publisher.listenlater.net/resources/voices/economy/bm_george.mp3) | `bm_george` |
| Chinese | [Xiaobei](https://publisher.listenlater.net/resources/voices/economy/zf_xiaobei.mp3) | `zf_xiaobei` |
| Chinese | [Xiaoxiao](https://publisher.listenlater.net/resources/voices/economy/zf_xiaoxiao.mp3) | `zf_xiaoxiao` |
| Chinese | [Yunjian](https://publisher.listenlater.net/resources/voices/economy/zm_yunjian.mp3) | `zm_yunjian` |
| Chinese | [Yunxi](https://publisher.listenlater.net/resources/voices/economy/zm_yunxi.mp3) | `zm_yunxi` |
| Spanish | [Dora](https://publisher.listenlater.net/resources/voices/economy/ef_dora.mp3) | `ef_dora` |
| Spanish | [Alex](https://publisher.listenlater.net/resources/voices/economy/em_alex.mp3) | `em_alex` |
| French | [Siwis](https://publisher.listenlater.net/resources/voices/economy/ff_siwis.mp3) | `ff_siwis` |
| Hindi | [Alpha](https://publisher.listenlater.net/resources/voices/economy/hf_alpha.mp3) | `hf_alpha` |
| Hindi | [Omega](https://publisher.listenlater.net/resources/voices/economy/hm_omega.mp3) | `hm_omega` |
| Italian | [Sara](https://publisher.listenlater.net/resources/voices/economy/if_sara.mp3) | `if_sara` |
| Italian | [Nicola](https://publisher.listenlater.net/resources/voices/economy/im_nicola.mp3) | `im_nicola` |
| Portuguese (Brazil) | [Dora](https://publisher.listenlater.net/resources/voices/economy/pf_dora.mp3) | `pf_dora` |
| Portuguese (Brazil) | [Alex](https://publisher.listenlater.net/resources/voices/economy/pm_alex.mp3) | `pm_alex` |

</details>

**HTML** — For a French article, try [Siwis](https://publisher.listenlater.net/resources/voices/economy/ff_siwis.mp3). Add `data-listenlater-voice="ff_siwis"` to the script in your article template. For another voice, replace `ff_siwis` with its ID from the table. A missing or unrecognized ID defaults to Heart.

~~~html
<script defer src="https://publisher.listenlater.net/publisher/embed/v1.js"
        data-listenlater data-listenlater-voice="ff_siwis"></script>
~~~

**WordPress** — Open **Settings → Listen Later Publisher → Narration voice**, choose an **Economy voice** and click **Save voice**. This setting is available for automatic installations in [v0.12.0](https://github.com/maybelaterllc/article-audio-widget/releases/tag/v0.12.0) and later.

Only new recordings use your selection. Existing recordings and those already in progress keep their original voice. If your site caches pages, the new choice takes effect when your site serves the updated page. [More about voice settings](docs/economy-voices.md)

## Listen now or save for later

You can put the player on years of posts without recording your archive up front. The first time someone presses **Play** on a post, Listen Later prepares the audio. Readers can keep reading while they wait, then listen at their preferred speed.

With **Listen later in your podcast app**, readers can save the article as an episode in a private podcast feed. They can listen alongside their favorite shows without signing up for Listen Later.

## What counts toward the free allowance

If each article takes 5,000 characters to narrate, your monthly allowance covers **20 articles**, whether each recording gets one play or a thousand.

Opening an article uses no characters. When you reach the limit, existing recordings still play. The allowance renews at 00:00 UTC on the first of each month.

Each registrable domain gets one allowance. For example, `example.com` and `blog.example.com` share theirs. Independent sites on recognized hosting platforms, such as `alice.github.io` and `bob.github.io`, each get their own. Reinstalling the widget or changing voices won’t reset usage.

## Claim an installed website

You don’t need an account to use the widget. If you’d like to track your narration usage and see how many recordings are ready, you can claim your website at any time.

**[Create a free Publisher account](https://publisher.listenlater.net/createaccount)** or [sign in](https://publisher.listenlater.net/signin).

1. Open a public article with the player once to register your site.
2. Verify your email address if you haven’t already. In the Publisher dashboard, open **Claim a website that already has the player**.
3. Enter your exact HTTPS home page address and choose **Get verification tag**.
4. Add the tag to your home page’s `<head>`, publish the change and choose **Verify and claim** within 30 minutes. You can then remove the tag.

Claim each host separately. You keep your recordings, settings and remaining Economy allowance.

**Want more voice options?** Sites set up through the Publisher dashboard can use [Premium and Premium HD voices](https://publisher.listenlater.net/) on a pay-as-you-go basis. Sites installed automatically stay on the free Economy plan after you claim them.

## Install with a custom backend

Your service receives the article URL and returns a recording or generates one on demand. You decide whether to offer a Save button and what it does.

In custom mode, the player and WordPress plugin make no requests to Listen Later, even if your service goes offline. The [provider API](docs/providers.md) includes request and response examples.

### Custom HTML installation

Host [`v1.js` and `v1.css`](https://github.com/maybelaterllc/article-audio-widget/releases/latest) in the same directory. Put the placeholder where you want the player and substitute your script path and API address below.

~~~html
<div data-article-player></div>
<script defer src="/assets/article-player/v1.js"
        data-provider="https://audio.example.com/widget/v1"></script>
~~~

### Custom WordPress installation

[Configure your provider in `wp-config.php`](docs/wordpress.md#custom-configuration-before-activation) **before activating the plugin**. WordPress serves the player files and keeps credentials on your server.

## For developers

<details>
<summary>Try the included provider</summary>

From the repository root, run the following commands with Python 3.

~~~sh
python3 tools/build_widget.py
python3 examples/provider/server.py --save
~~~

Open `http://127.0.0.1:8081/articles/example` and press **Play**. This local example uses a test tone and an in-memory queue. Omit `--save` for playback only. In production, your service handles article eligibility, audio retention and reader authentication.

</details>

<details>
<summary>Build and test the widget</summary>

The build uses the Python standard library. It produces the player files, shared reader script, WordPress ZIP, manifest, license and SHA-256 checksums.

~~~sh
python3 tools/build_widget.py
npm ci
npx playwright install chromium
npm test
npm run test:wordpress
~~~

The WordPress tests use disposable WordPress Playground installations. See the [offline ZIP test](docs/wordpress.md#zip-acceptance-test) to verify the packaged plugin.

</details>

## License

Article Audio Widget is available under the [MIT License](LICENSE). The release assets and WordPress ZIP include the license text.

Bootstrap Icons 1.11.3 has its own [MIT license](src/player/icons/LICENSE). The player styles and WordPress ZIP include its notice. See the [icon attribution](src/player/icons/README.md).
