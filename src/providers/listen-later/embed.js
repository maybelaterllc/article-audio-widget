// currentScript must be captured synchronously, before the public config await.
const script = document.currentScript;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const omittedRegion = 'script,style,form,nav,aside,noscript,img,picture,audio,video,source,track,iframe,object,embed,svg,canvas,template,[hidden],[aria-hidden="true"]';
// Keep automatic placement in step with PublisherGenericExtractor. These
// checks choose a live insertion point only; the server still fetches, extracts
// and authorizes the article. All cleanup below operates on detached clones.
const normalizeArticleText = value => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
const blockArticleTags = /^(?:address|article|aside|blockquote|body|caption|center|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|html|li|main|menu|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)$/i;
function articleText(root) {
  // textContent joins adjacent paragraphs/cells. Like Jsoup.text(), separate
  // block boundaries while keeping adjacent inline text (including punctuation).
  const parts = [];
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) { parts.push(node.nodeValue); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const block = blockArticleTags.test(node.tagName) || node.tagName === 'BR';
    if (block) parts.push(' ');
    for (const child of node.childNodes) visit(child);
    if (block) parts.push(' ');
  }
  visit(root);
  return normalizeArticleText(parts.join(''));
}
function hiddenArticleElement(element) {
  if (element.hasAttribute('hidden') || (element.getAttribute('aria-hidden') || '').trim().toLowerCase() === 'true') return true;
  const style = (element.getAttribute('style') || '').replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase();
  return /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/.test(style);
}
function omittedArticleElement(element) {
  return element.matches(omittedRegion) || hiddenArticleElement(element);
}
function visibleAncestors(element, excluded) {
  for (let parent = element; parent; parent = parent.parentElement) {
    if (excluded(parent)) return false;
    // Retain the browser's stricter rendered-visibility check. Server parsing
    // cannot see external stylesheets; a CSS-hidden region is not a mount.
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}
function visibleArticleAncestors(element) {
  return visibleAncestors(element, omittedArticleElement);
}
function articleInterfaceControl(element) {
  return element.tagName === 'BUTTON' || (element.getAttribute('role') || '').trim().toLowerCase() === 'button'
    || element.matches('.subscribe-widget') && !!element.querySelector('form,input,button,[role=button]')
    || element.matches('.share-buttons,.post-navigation,.kg-video-player,.kg-video-player-container,.mobile-date');
}
function cleanArticleRegion(region, automatic = true) {
  const clean = region.cloneNode(true);
  if (automatic) {
    for (const form of clean.querySelectorAll('form[data-members-form=subscribe]')) {
      const panel = form.parentElement;
      if (!panel || panel === clean || !panel.matches('div,section') || panel.querySelectorAll('form').length !== 1) continue;
      const rest = panel.cloneNode(true);
      rest.querySelectorAll('form').forEach(node => node.remove());
      if (!rest.querySelector('h1,h2,h3,h4,h5,h6') || rest.querySelector('p,li,blockquote,table,pre,code,figcaption')) continue;
      rest.querySelectorAll('h1,h2,h3,h4,h5,h6,script,style,svg,img,picture,button').forEach(node => node.remove());
      if (!articleText(rest)) panel.remove();
    }
    const authors = 'a[rel~=author],a[href^="/author/"]';
    for (const header of [...clean.children]) {
      if (header.tagName !== 'HEADER' || !header.querySelector('h1') || !header.querySelector('time') || !header.querySelector(authors)) continue;
      const rest = cleanArticleRegion(header, false);
      rest.querySelectorAll('h1,time,' + authors + ',.breadcrumb-root,[role=navigation],button,[role=button],[role=status]').forEach(node => node.remove());
      for (const span of rest.querySelectorAll('span')) {
        if (!span.children.length && /^[0-9]+\s+(?:minute|minutes|min)\s+read$/i.test(articleText(span))) span.remove();
      }
      if (!articleText(rest)) header.remove();
    }
  }
  for (const element of clean.querySelectorAll('*')) {
    if (omittedArticleElement(element) || automatic && articleInterfaceControl(element)) element.remove();
  }
  return clean;
}
const articleLinkText = root => normalizeArticleText([...root.querySelectorAll('a')].map(articleText).join(' '));
function matchesArticleTitle(heading) {
  const key = value => normalizeArticleText(value).toLowerCase().replace(/^the /, '');
  const page = key(document.title), title = key(heading);
  return title.length >= 8 && (page === title || [': ', ' | ', ' - ', ' – ', ' — '].some(separator => page.startsWith(title + separator) || page.endsWith(separator + title)));
}
function articleTitleNearStart(container, title) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const prefix = [];
  let node;
  while ((node = walker.nextNode()) && node !== title) {
    if (node.nodeType === Node.TEXT_NODE && visibleArticleAncestors(node.parentElement)) prefix.push(node.nodeValue);
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'A' && visibleArticleAncestors(node) && articleText(node)) return false;
  }
  return normalizeArticleText(prefix.join(' ')).length <= 80;
}
function articleListingHeadings(body) {
  const targets = new Set();
  for (const heading of body.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    for (const link of heading.querySelectorAll('a[href]')) {
      const href = link.getAttribute('href').trim();
      if (href && !href.startsWith('#') && articleText(link).length * 2 >= articleText(heading).length) targets.add(href);
    }
  }
  return targets.size >= 2;
}
function adjacentArticleProse(container) {
  if (container.tagName === 'BODY' || !container.parentElement) return false;
  for (const sibling of container.parentElement.childNodes) {
    if (sibling === container) continue;
    if (sibling.nodeType === Node.TEXT_NODE && normalizeArticleText(sibling.nodeValue).length >= 80) return true;
    if (sibling.nodeType !== Node.ELEMENT_NODE || omittedArticleElement(sibling) || sibling.matches('header,footer')) continue;
    const body = cleanArticleRegion(sibling), text = articleText(body);
    if (text.length >= 80 && articleLinkText(body).length * 5 <= text.length) return true;
  }
  return false;
}
function articleTextNodes(root) {
  const nodes = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) if (normalizeArticleText(node.nodeValue)) nodes.push(node);
  return nodes;
}
function removeGrahamArticleControls(body) {
  let nodes = articleTextNodes(body);
  const banner = body.querySelector('table');
  if (banner && nodes.length && banner.contains(nodes[0])
      && articleText(banner) === 'Want to start a startup? Get funded by Y Combinator.'
      && banner.querySelectorAll('a').length === 1
      && /^https?:\/\/(?:www\.)?ycombinator\.com\/apply\.html$/.test(banner.querySelector('a').getAttribute('href') || '')) banner.remove();
  nodes = articleTextNodes(body);
  if (nodes.length < 2) return;
  const last = nodes[nodes.length - 1], previous = nodes[nodes.length - 2], link = previous.parentElement;
  if (link?.tagName === 'A' && articleText(link) === 'Comment' && normalizeArticleText(last.nodeValue) === 'on this essay.'
      && link.nextSibling === last && /^https?:\/\/(?:www\.)?reddit\.com\/info(?:\?.*)?$/.test(link.getAttribute('href') || '')) {
    link.remove(); last.remove();
  }
}
function legacyArticleRegion() {
  const plausible = [], host = new URL(location.href).hostname;
  for (const title of document.querySelectorAll('h1,h2,td > img[alt]')) {
    if (hiddenArticleElement(title) || !visibleArticleAncestors(title.parentElement)) continue;
    const style = getComputedStyle(title);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (!matchesArticleTitle(title.tagName === 'IMG' ? title.getAttribute('alt') : articleText(cleanArticleRegion(title)))) continue;
    const container = title.parentElement?.closest('td,div,section,body');
    if (!container || !articleTitleNearStart(container, title)) continue;
    const body = cleanArticleRegion(container);
    // Match the server's exact site-specific cleanup using the real page host,
    // never an untrusted <base>. Do not remove these words from other sites.
    if (host === 'paulgraham.com' || host === 'www.paulgraham.com') removeGrahamArticleControls(body);
    const text = articleText(body);
    if (text.length < 300 || articleLinkText(body).length * 5 > text.length || articleListingHeadings(body)) continue;
    const paragraphs = body.cloneNode(true);
    paragraphs.querySelectorAll('pre,code,ul,ol,dl,table,h1,h2,h3,h4,h5,h6').forEach(node => node.remove());
    for (const paragraph of paragraphs.querySelectorAll('p')) { paragraph.before('\n\n'); paragraph.after('\n\n'); }
    paragraphs.querySelectorAll('br').forEach(node => node.replaceWith('\n\n'));
    if (paragraphs.textContent.split(/\n\s*\n/).filter(p => normalizeArticleText(p).length >= 80).length >= 3) {
      if (adjacentArticleProse(container)) return null;
      plausible.push(container); // Live node for placement; never mount on a clone.
    }
  }
  return plausible.length === 1 ? plausible[0] : null;
}
function detectArticleRegion() {
  const tiers = ['[itemprop=articleBody]', 'article .gh-content', '[data-sqsp-section=blog-item] .blog-item-content', 'article[data-hook=post] [data-hook=post-description]', 'article.article-template .article-template__content', '.h-entry .e-content,.entry .entryBody,article .body.markup,.marketing-blog-post-body', '.article-body,.article-content,.entry-content,.post-content,.story-body'];
  if (document.documentElement.hasAttribute('data-wf-page')) tiers.push('main .w-richtext');
  tiers.push('article > main', '.entry [data-permalink-context]', 'article', 'main');
  for (const selector of tiers) {
    const plausible = [];
    for (const candidate of document.querySelectorAll(selector)) {
      if (!visibleArticleAncestors(candidate)) continue;
      const clean = cleanArticleRegion(candidate), text = articleText(clean);
      const semantic = selector === 'article' || selector === '[itemprop=articleBody]';
      if ([...text].length < (semantic ? 15 : 80) || !semantic && !clean.querySelector('p')) continue;
      const permalink = selector === '.entry [data-permalink-context]';
      if (permalink && candidate.getAttribute('data-permalink-context') !== new URL(location.href).pathname) continue;
      if (selector === 'main' || permalink) {
        if ([...text].length < 160 || clean.querySelectorAll('p').length < 2 || clean.querySelectorAll('article').length > 1) continue;
        if (articleLinkText(clean).length * 5 > text.length) continue;
      }
      plausible.push(candidate);
    }
    // Preserve the complete outer body of one nested chain. Siblings remain
    // ambiguous even inside a matching envelope; do not fall through and guess.
    for (let i = 1; i < plausible.length; i++) if (!plausible[i - 1].contains(plausible[i])) return null;
    if (plausible.length) return plausible[0];
  }
  return legacyArticleRegion();
}
// An owner can inspect placement on the actual rendered page, including its CSS.
function installationReport(message, response) {
  if (location.hash !== '#listenlater-diagnostics' || !document.body) return;
  let panel = document.querySelector('[data-listenlater-installation-report]');
  if (!panel) {
    panel = document.createElement('p');
    panel.dataset.listenlaterInstallationReport = '';
    panel.setAttribute('role', 'status');
    document.body.prepend(panel);
  }
  const ref = response?.headers.get('X-Publisher-Support-Reference');
  const valid = typeof ref === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ref);
  panel.textContent = 'Listen Later installation check. ' + message + (valid ? ' Support reference ' + ref : '');
}

async function bootstrapSite(service, installed) {
  const article = new URL(location.href);
  article.hash = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!installed()) return null;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 15000);
    let response, data;
    try {
      response = await fetch(service + '/publisher-drop-in/bootstrap', {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify({article_url: article.href})
      });
      if (response.ok) data = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) throw error;
      response = null;
    } finally { clearTimeout(deadline); }
    if (!installed()) return null;
    if (response?.ok) {
      if (!uuid.test(data?.site_id || '') || data.coverage !== 'automatic') throw new Error('Invalid bootstrap settings');
      return data.site_id;
    }
    if (attempt === 4 || response && response.status !== 408 && response.status !== 429 && response.status < 500) {
      installationReport('Publisher could not initialize this article. Reload the page to try again.', response);
      return null;
    }
    const retry = response?.headers.get('Retry-After');
    const retrySeconds = retry && /^\d+$/.test(retry) ? Number(retry) : 0;
    const retryDate = retry && !retrySeconds ? Date.parse(retry) : NaN;
    const minimumDelay = retrySeconds * 1000 || (Number.isFinite(retryDate) ? retryDate - Date.now() : 0);
    await new Promise(resolve => setTimeout(resolve, Math.max(1000 * Math.pow(2, attempt), Math.min(60000, minimumDelay))));
  }
  return null;
}

async function startGeneric() {
  if (!script || script.dataset.llInitialized) return;
  const markerSelector = 'script[data-listenlater-site],script[data-listenlater]';
  const markers = document.querySelectorAll(markerSelector);
  const installedSiteId = script.getAttribute('data-listenlater-site');
  const automatic = script.hasAttribute('data-listenlater');
  let siteId = installedSiteId;
  if (markers.length !== 1 || markers[0] !== script) return installationReport('Use exactly one Publisher installation script on this page.');
  if (automatic ? installedSiteId !== null : !uuid.test(siteId || '')) return installationReport('The website ID is invalid. Copy fresh installation code from Publisher.');
  const coverage = script.getAttribute('data-listenlater-coverage');
  if (automatic ? coverage !== null : coverage !== null && !['selected', 'all_public'].includes(coverage)) return installationReport('The player coverage setting is invalid.');
  const source = script.getAttribute('src');
  let asset;
  try { asset = new URL(source); } catch { return installationReport('The script address is invalid.'); }
  if (asset.protocol !== 'https:' || asset.username || asset.password || asset.search || asset.hash || asset.pathname !== '/publisher/embed/v1.js') return installationReport('The script address does not match the installation code.');
  script.dataset.llInitialized = '1';
  const service = asset.origin;
  const installed = () => document.querySelectorAll(markerSelector).length === 1 && script.isConnected
    && script.hasAttribute('data-listenlater') === automatic && !script.hasAttribute('data-provider')
    && script.getAttribute('data-listenlater-site') === installedSiteId
    && script.getAttribute('data-listenlater-coverage') === coverage && script.getAttribute('src') === source;
  let deadline;
  try {
    if (automatic) {
      // The service fetches the published page and verifies its universal marker.
      // Keep the resulting public site handle in this closure, not in the markup.
      siteId = await bootstrapSite(service, installed);
      if (!siteId) return;
    }
    const controller = new AbortController();
    deadline = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(service + '/publisher-generic/config?site_id=' + siteId, {credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal});
    if (!response.ok) return installationReport('Publisher could not load the player settings (HTTP ' + response.status + ').', response);
    const config = await response.json();
    // Universal installations use automatic placement. Keyed snippets retain
    // their explicit coverage or the saved mode from their original installation.
    const placementMode = automatic ? 'all_public' : coverage === null ? config.placement_mode : coverage;
    if (!['selected', 'all_public'].includes(placementMode) || typeof config.article_selector !== 'string') return installationReport('Publisher returned invalid player settings.');
    const prefix = config.path_prefix;
    const path = new URL(location.href).pathname; // Raw percent-encoded path, as on the server.
    if (typeof prefix !== 'string' || !prefix.startsWith('/') || !(path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : prefix + '/'))) return installationReport('This page falls outside the configured article path.');
    // Recheck the installation after the asynchronous configuration request.
    if (!installed()) return installationReport('The installation script changed while its settings were loading.');
    let placement;
    if (placementMode === 'selected') {
      // The publisher already chose the insertion point. Browser article
      // heuristics must not veto it; the server owns source authorization.
      const mounts = document.querySelectorAll('[data-listenlater-player]');
      if (mounts.length !== 1) return installationReport(mounts.length ? 'There is more than one player marker on this page.' : 'The selected placement requires a player marker on this page.');
      placement = mounts[0];
    } else {
      placement = config.article_selector === 'auto' ? detectArticleRegion() : (() => {const regions = document.querySelectorAll(config.article_selector);return regions.length === 1 ? regions[0] : null;})();
    }
    // Empty placeholders have zero height until the player is inserted.
    // A chosen player mount may legitimately be in a sidebar or navigation;
    // article-content exclusions only apply when choosing an article region.
    const excluded = placementMode === 'selected' ? hiddenArticleElement : omittedArticleElement;
    if (!placement || !placement.isConnected) return installationReport('No unique article region matched the settings.');
    if (!visibleAncestors(placement, excluded)) return installationReport('The player placement is hidden or excluded.');
    const root = document.createElement('section');
    root.className = 'll-narration'; root.setAttribute('aria-label', 'Article narration');
    root.dataset.llPlayer = ''; root.dataset.serviceOrigin = service;
    root.dataset.listenlaterTheme = script.getAttribute('data-listenlater-theme') || 'auto';
    // Stable per-site receipt identity; shared code also checks the complete page URL.
    root.dataset.save = service + '/publisher-generic/save-intent?site_id=' + siteId;
    root.innerHTML = PLAYER_MARKUP;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = service + '/publisher/embed/v1.css?v=0.8.10'; document.head.append(css);
    if (placementMode === 'selected') placement.append(root);
    // Keep automatic placement in the article's text column, before its prose.
    else placement.prepend(root);
    const post = async (action, signal) => {
      // Fragments identify the reading position, not the server-fetched article.
      // Keep location itself intact for the shared player's return receipt.
      const articleUrl = new URL(location.href); articleUrl.hash = '';
      const response = await fetch(service + '/publisher-generic/' + action, {
        method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({site_id: siteId, article_url: articleUrl.href})
      });
      if (!response.ok) return response;
      const data = await response.json();
      // The fixed API owns recording selection, including its separate Worker host.
      // Match hosted playback: never take a media origin from the publisher page.
      if (data.state === 'ready') {
        const audioUrl = new URL(data.audio_url);
        if (audioUrl.protocol !== 'https:' || audioUrl.username || audioUrl.password || audioUrl.hash || !audioUrl.pathname.startsWith('/media/')) throw new Error('Invalid recording');
        root.dataset.serviceOrigin = audioUrl.origin;
      }
      return {ok:true,status:response.status,headers:response.headers,json:async()=>data};
    };
    mountPlayers(() => root.isConnected ? [root] : [], () => ({
      podcastOrigin: 'https://www.listenlater.net', recordingPolicy: 'authoritative', initialPodcast: config.podcast,
      status: signal => post('status', signal), play: signal => post('play', signal), saveIntent: signal => post('save-intent', signal)
    }), {theme: true});
    installationReport('The player mounted successfully.');
  } catch { installationReport('The player could not initialize. Check the network connection and article selector.'); }
  finally { clearTimeout(deadline); }
}
