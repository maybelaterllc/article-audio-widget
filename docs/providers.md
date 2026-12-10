# Custom provider API

The HTML embed takes a complete HTTPS API base in `data-provider`. The value can include a path prefix. Serve `v1.js` and `v1.css` from your own site. The WordPress plugin proxies the same API on its server and can attach a configured bearer token. For the local example only, both can use HTTP on `127.0.0.1`.

The three operations below are JSON POSTs relative to that base. With `https://audio.example.com/widget/v1`, the status URL is `https://audio.example.com/widget/v1/status`.

| Operation | Trigger | Required behavior |
| --- | --- | --- |
| `status` | Mount or progress check | Report the current state without creating narration or loading media. |
| `play` | Reader presses Play | Reuse a ready recording or start one job for the current authorized revision. Concurrent and retried requests reuse the same work. |
| `save-intent` | Reader presses an advertised Save button | Recheck eligibility and return a first-party Save destination. |

Each operation accepts an object with `article_url`. The HTML embed strips the reading fragment. WordPress supplies the permalink from the eligible post. The backend resolves the canonical identity and decides what can be narrated or played.

~~~json
{"article_url":"https://magazine.example/articles/urban-gardens"}
~~~

Use these states for `status` and `play`.

| State | Meaning |
| --- | --- |
| `idle` | The article can be played. A recording is yet to be prepared. |
| `preparing` | An existing job is in progress. An optional finite `retry_after_seconds` advises when to poll. |
| `ready` | `audio_url` points to playable media. `duration_seconds` is optional. |
| `failed` | Preparation failed. The publisher or provider can resolve it. |
| `unavailable` | The article is ineligible. Omit audio and actions. |

~~~json
{"state":"preparing","retry_after_seconds":3}
~~~

~~~json
{"state":"ready","audio_url":"https://audio.example.com/recordings/urban-gardens.mp3","duration_seconds":284}
~~~

A reader can Save before playing if the provider includes a `save` object with a plain-text `label` of up to 100 characters. `save-intent` returns a URL with the provider's own confirmation flow. When Save is unavailable, omit `save` or return `null`. The service owns the reader's sign-in, authorization, deduplication, and confirmation.

~~~json
{"state":"idle","save":{"label":"Save to my magazine queue"}}
~~~

~~~json
{"open_url":"https://audio.example.com/queue/save#article-intent"}
~~~

Media and Save URLs must use the API origin or an explicitly configured origin. For HTML embeds, put extra origins in a space-separated `data-provider-origins` attribute. For WordPress, use **Additional trusted origins** in the plugin settings. Serve audio with a compatible MIME type and range support. Media and the Save site must work independently of Listen Later.

For cross-origin HTML embeds, allow your blog origin in CORS and accept `POST` with `Content-Type: application/json`. The HTML embed omits credentials. Put provider secrets in your backend or WordPress. JSON requests reject redirects. For withdrawn articles, deny new playback and Save and revoke access to any media URLs already issued. The player bounds retries and stays with the configured provider.

The [reference server](../examples/provider/server.py) implements the protocol using the Python standard library. The [browser contract tests](../tests/custom/embed.test.mjs) exercise real HTTP, simultaneous Play, withdrawal, Save, and failure recovery.
