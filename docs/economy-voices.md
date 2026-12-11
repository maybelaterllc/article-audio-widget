# Choose an Economy voice

The automatic Listen Later installation uses Heart by default. Choose a voice that matches the language of your articles. Changing the voice does not translate the text.

## HTML

Add the optional `data-listenlater-voice` attribute to the same script in the article template. For example, use Siwis for French.

```html
<script defer src="https://publisher.listenlater.net/publisher/embed/v1.js" data-listenlater data-listenlater-voice="ff_siwis"></script>
```

## WordPress

Open **Settings → Listen Later Publisher → Narration voice**, choose an **Economy voice**, and click **Save voice**. This setting is available on automatic Listen Later installations. No Publisher login or pairing is required.

## When a change takes effect

On first Play, Publisher reads the script or WordPress marker from the published article. A cached page uses the choice in its HTML until the updated page is served. A missing or unsupported ID uses Heart. WordPress rejects invalid settings and keeps the last valid choice. Existing recordings and work already admitted keep their voice. A change never requests a replacement recording or resets monthly usage.

Use the Publisher dashboard for managed websites with a saved narration choice. Custom backends manage their own voices.

## Supported IDs

| ID | Name | Language | Accent |
| --- | --- | --- | --- |
| `af_heart` | Heart | English | United States |
| `af_bella` | Bella | English | United States |
| `bf_emma` | Emma | English | United Kingdom |
| `bm_george` | George | English | United Kingdom |
| `zf_xiaobei` | Xiaobei | Chinese | China |
| `zf_xiaoxiao` | Xiaoxiao | Chinese | China |
| `zm_yunjian` | Yunjian | Chinese | China |
| `zm_yunxi` | Yunxi | Chinese | China |
| `ef_dora` | Dora | Spanish | — |
| `em_alex` | Alex | Spanish | — |
| `ff_siwis` | Siwis | French | — |
| `hf_alpha` | Alpha | Hindi | India |
| `hm_omega` | Omega | Hindi | India |
| `if_sara` | Sara | Italian | Italy |
| `im_nicola` | Nicola | Italian | Italy |
| `pf_dora` | Dora | Portuguese | Brazil |
| `pm_alex` | Alex | Portuguese | Brazil |
