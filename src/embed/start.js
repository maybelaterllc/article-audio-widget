function reportCustomInstallError(error) {
  const message = 'Article player: ' + error;
  console.error(message);
  const marker = document.querySelector('[data-article-player]');
  if (!marker || marker.querySelector('[data-player-error]')) return;
  const feedback = document.createElement('p');
  feedback.dataset.playerError = '';
  feedback.setAttribute('role', 'status');
  feedback.textContent = message;
  marker.append(feedback);
}

function customStylesheet(asset) {
  return new Promise(resolve => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('v1.css?v=' + WIDGET_CSS_SHA256, asset).href;
    const done = loaded => {
      clearTimeout(timer);
      if (!loaded) css.remove();
      resolve(loaded);
    };
    const timer = setTimeout(() => done(false), 15000);
    css.addEventListener('load', () => done(true), {once:true});
    css.addEventListener('error', () => done(false), {once:true});
    document.head.append(css);
  });
}

async function startCustomEmbed(script) {
  if (script.dataset.articlePlayerInitialized) return;
  script.dataset.articlePlayerInitialized = '1';
  const mounts = document.querySelectorAll('[data-article-player]');
  if (mounts.length !== 1) return reportCustomInstallError('Use one player placeholder per article.');
  const mount = mounts[0];
  const local = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  let provider, asset;
  try {
    asset = customUrl(script.src, {local});
    provider = customProvider(script.getAttribute('data-provider'), script.getAttribute('data-provider-origins') ?? '', {local});
  } catch {
    return reportCustomInstallError('Set a valid HTTPS custom provider URL and serve the widget from your own site.');
  }
  const article = new URL(location.href);
  article.hash = '';
  if (!await customStylesheet(asset)) return reportCustomInstallError('The player stylesheet could not be loaded.');
  if (!mount.isConnected || !script.isConnected || mount.querySelector('[data-ll-player]')) return;
  const root = makeCustomPlayer(script);
  mount.append(root);
  mountPlayers(() => root.isConnected ? [root] : [], () => customTransport(provider, (action, signal) => {
    if (!script.isConnected || !mount.contains(root)) return Promise.reject(new Error('Article player no longer installed'));
    return fetch(provider.apiBase + '/' + action, {
      method:'POST', credentials:'omit', cache:'no-store', redirect:'error', signal,
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({article_url:article.href})
    });
  }), {theme:true});
}

function initEmbed() {
  if (script?.hasAttribute('data-provider')) return startCustomEmbed(script);
  return startGeneric();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initEmbed, {once:true});
else initEmbed();
