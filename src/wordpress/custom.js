const wordpressCustomScript = document.currentScript;
const customRoots = new Map();

function customWordPressMounts() {
  for (const [mount, record] of customRoots) {
    if (!mount.isConnected || !mount.contains(record.root)) customRoots.delete(mount);
  }
  for (const mount of document.querySelectorAll('[data-article-player-wordpress="1"]')) {
    if (customRoots.has(mount)) continue;
    const local = location.protocol === 'http:' && location.hostname === '127.0.0.1';
    let provider;
    try {
      provider = customProvider(mount.dataset.provider, mount.dataset.providerOrigins ?? '', {local});
    } catch { continue; }
    const prefix = '/listenlater-publisher/v1/custom/posts/';
    const endpoints = Object.fromEntries([
      ['status', 'status'], ['play', 'play'], ['save-intent', 'save']
    ].map(([action, key]) => [action, wordpressEndpoint(mount.dataset[key], action, prefix)]));
    if (Object.values(endpoints).some(value => !value)
        || new Set(Object.values(endpoints).map(value => value.identity)).size !== 1) continue;

    const root = makeCustomPlayer(mount);
    const transport = customTransport(provider, (action, signal) => {
      const key = action === 'save-intent' ? 'save' : action;
      if (!mount.contains(root) || wordpressEndpoint(mount.dataset[key], action, prefix)?.url !== endpoints[action].url) {
        return Promise.reject(new Error('Article player no longer installed'));
      }
      return fetch(endpoints[action].url, {
        method:'POST', credentials:'omit', cache:'no-store', redirect:'error', signal,
        headers:{'X-LL-Intent':action}
      });
    });
    customRoots.set(mount, {root, transport});
    mount.append(root);
  }
  return [...customRoots.values()];
}

const customWordPressKey = Symbol.for('article-player.wordpress.custom.v1');
if (wordpressCustomScript && new URL(wordpressCustomScript.src).origin === location.origin && !window[customWordPressKey]) {
  window[customWordPressKey] = true;
  const transports = new WeakMap();
  mountPlayers(() => customWordPressMounts().map(({root, transport}) => {
    transports.set(root, transport);
    return root;
  }), root => transports.get(root), {theme:true});
}
