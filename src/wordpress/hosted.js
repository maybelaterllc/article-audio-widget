// The plugin owns public-content eligibility and same-origin REST transport.
// This contract-major asset owns all visible player markup and presentation.
const wordpressScript = document.currentScript;
function wordpressAsset() {
  try {
    const raw = wordpressScript?.getAttribute('src');
    const url = new URL(raw);
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
    if (WORDPRESS_DROP_IN) {
      return url.origin === location.origin && url.pathname.endsWith('/listen-later-publisher/player-drop-in.js')
        && !url.username && !url.password && !url.hash ? url : null;
    }
    if (!raw || raw.trim() !== raw || (!local && url.protocol !== 'https:')
        || url.username || url.password || url.search || url.hash
        || url.pathname !== '/publisher/embed/wordpress-v1.js') return null;
    return url;
  } catch { return null; }
}
function wordpressMount(mount, origin) {
  let service;
  try {
    const raw = mount.getAttribute('data-service-origin'), url = new URL(raw);
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
    const defaultPort = url.protocol === 'https:' ? ':443' : ':80';
    // PHP permits explicitly written default ports; URL.origin normalizes them.
    if ((!local && url.protocol !== 'https:') || url.username || url.password
        || (raw !== url.origin && raw !== url.origin + defaultPort)) return null;
    service = url.origin;
  } catch { return null; }
  if (mount.getAttribute('data-ll-wordpress-player') !== '1'
      || (WORDPRESS_DROP_IN ? mount.getAttribute('data-listenlater-drop-in') !== '1' : service !== origin)
      || !/^[a-z0-9][a-z0-9-]{2,62}$/.test(mount.getAttribute('data-site-id') || '')) return null;
  const endpoints = {};
  for (const [name, action] of [['status', 'status'], ['play', 'play'], ['save', 'save-intent']]) {
    const value = wordpressEndpoint(mount.getAttribute('data-' + name), action);
    if (!value) return null;
    endpoints[name] = value;
  }
  if (new Set(Object.values(endpoints).map(value => value.identity)).size !== 1) return null;
  const identity = JSON.stringify([origin, service, mount.getAttribute('data-site-id'), ...Object.values(endpoints).map(value => value.url)]);
  return {identity, service, status: endpoints.status.url, play: endpoints.play.url, save: endpoints.save.url};
}
function wordpressTheme(mount, root) {
  const theme = mount.getAttribute('data-listenlater-theme');
  if (theme === 'light' || theme === 'dark') {
    if (root.getAttribute('data-listenlater-theme') !== theme) root.setAttribute('data-listenlater-theme', theme);
  } else if (root.hasAttribute('data-listenlater-theme')) root.removeAttribute('data-listenlater-theme');
}
function wordpressVisible(mount) {
  if (!mount.isConnected) return false;
  for (let node = mount; node; node = node.parentElement) {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}
function wordpressStyles(origin) {
  return new Promise(resolve => {
    const href = WORDPRESS_DROP_IN
      ? new URL('player-drop-in.css?v=' + WORDPRESS_PLAYER_CSS_SHA256, wordpressScript.src).href
      : origin + '/publisher/embed/wordpress-v1.css?v=' + WORDPRESS_PLAYER_CSS_SHA256;
    let link = document.querySelector('link[data-ll-wordpress-style="1"]');
    if (link && link.href !== href) { resolve(false); return; }
    if (link?.sheet) { resolve(true); return; }
    const fresh = !link;
    if (fresh) {
      link = document.createElement('link'); link.rel = 'stylesheet'; link.href = href;
      link.setAttribute('data-ll-wordpress-style', '1');
    }
    let timer;
    const finish = loaded => {
      clearTimeout(timer);
      link.removeEventListener('load', loadedStyle); link.removeEventListener('error', failedStyle);
      resolve(loaded && link.isConnected);
    };
    const loadedStyle = () => finish(true), failedStyle = () => finish(false);
    link.addEventListener('load', loadedStyle, {once: true}); link.addEventListener('error', failedStyle, {once: true});
    timer = setTimeout(failedStyle, 15000);
    if (fresh) document.head.append(link);
  });
}
async function startWordpress() {
  const asset = wordpressAsset();
  if (!asset || !/^[a-f0-9]{64}$/.test(WORDPRESS_PLAYER_CSS_SHA256)) return;
  const scriptSource = wordpressScript.getAttribute('src');
  // A page may enqueue the same external script more than once. One manager
  // owns its stylesheet, observers, controllers and per-widget requests.
  const key = Symbol.for('listenlater.wordpress-player.v1');
  if (window[key]) return;
  Object.defineProperty(window, key, {value: {origin: asset.origin}});
  let pageActive = true, ready = false;
  const mounted = new Map(), transport = new WeakMap(), blocked = new WeakSet();
  function reconcile() {
    for (const [mount, record] of mounted) {
      wordpressTheme(mount, record.root);
      const current = wordpressMount(mount, asset.origin);
      if (!mount.isConnected || !record.root.isConnected || !current || current.identity !== record.identity) {
        if (mount.isConnected && (!current || current.identity !== record.identity)) blocked.add(mount);
        record.root.remove(); mounted.delete(mount);
      }
    }
    if (!ready || !pageActive) return;
    for (const mount of document.querySelectorAll('[data-ll-wordpress-player]')) {
      if (mounted.has(mount) || blocked.has(mount) || !wordpressVisible(mount)) continue;
      const endpoints = wordpressMount(mount, asset.origin);
      if (!endpoints) continue;
      const root = document.createElement('section');
      root.className = 'll-narration'; root.setAttribute('aria-label', 'Article narration');
      root.dataset.llPlayer = ''; root.dataset.serviceOrigin = endpoints.service; root.dataset.save = endpoints.save;
      root.innerHTML = PLAYER_MARKUP;
      wordpressTheme(mount, root);
      const record = {...endpoints, root, mount};
      transport.set(root, record); mounted.set(mount, record); mount.append(root);
    }
  }
  window.addEventListener('pagehide', () => { pageActive = false; });
  window.addEventListener('pageshow', () => { pageActive = true; reconcile(); });
  if (!await wordpressStyles(asset.origin) || !wordpressScript.isConnected
      || wordpressScript.getAttribute('src') !== scriptSource) return;
  ready = true;
  new MutationObserver(reconcile).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['data-ll-wordpress-player', 'data-status', 'data-play', 'data-save', 'data-service-origin', 'data-site-id', 'hidden', 'aria-hidden', 'style', 'class', 'data-listenlater-theme']
  });
  mountPlayers(() => {
    reconcile(); return [...mounted.values()].map(record => record.root);
  }, root => {
    const record = transport.get(root);
    const request = (action, signal) => {
      const current = wordpressMount(record.mount, asset.origin);
      if (!pageActive || !root.isConnected || !record.mount.contains(root) || !wordpressVisible(record.mount)
          || !current || current.identity !== record.identity) return Promise.reject(new Error('Player mount unavailable'));
      const options = {credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal};
      if (action !== 'status') { options.method = 'POST'; options.headers = {'X-LL-Intent': action === 'save' ? 'save-intent' : 'play'}; }
      return fetch(record[action], options).then(async response => {
        if (!WORDPRESS_DROP_IN || !response.ok) return response;
        const data = await response.json();
        if (data.state === 'ready') {
          const media = new URL(data.audio_url);
          const local = media.protocol === 'http:' && media.hostname === '127.0.0.1' && location.hostname === '127.0.0.1';
          if ((!local && media.protocol !== 'https:') || media.username || media.password || media.hash || !media.pathname.startsWith('/media/')) {
            throw new Error('Invalid recording');
          }
          root.dataset.serviceOrigin = media.origin;
        }
        return {ok:true, status:response.status, headers:response.headers, json:async () => data};
      });
    };
    return {
      podcastOrigin: 'https://www.listenlater.net',
      ...(WORDPRESS_DROP_IN ? {recordingPolicy:'authoritative'} : {}),
      status: signal => request('status', signal),
      play: signal => request('play', signal),
      saveIntent: signal => request('save', signal)
    };
  }, {theme: true});
}
startWordpress().catch(() => { /* An unavailable remote player never blocks the article. */ });
