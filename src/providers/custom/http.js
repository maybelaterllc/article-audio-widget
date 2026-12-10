function customUrl(raw, {local = false} = {}) {
  if (typeof raw !== 'string' || raw !== raw.trim() || /[\u0000-\u0020\\]/.test(raw)) throw new Error('Invalid provider URL');
  const url = new URL(raw);
  const host = url.hostname.replace(/\.+$/, '');
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:' && host === '127.0.0.1'))
      || url.username || url.password || /(^|\.)listenlater\.net$/i.test(host)) {
    throw new Error('Invalid custom provider URL');
  }
  return url;
}

function customProvider(raw, extra = '', {local = false} = {}) {
  const base = customUrl(raw, {local});
  if (/[?#]/.test(raw)) throw new Error('The provider API base cannot include a query or fragment');
  const origins = new Set([base.origin]);
  for (const entry of extra.trim().split(/\s+/).filter(Boolean)) {
    const url = customUrl(entry, {local});
    if (url.pathname !== '/' || /[?#]/.test(entry)) throw new Error('Expected an additional origin');
    origins.add(url.origin);
  }
  return {
    apiBase: base.href.replace(/\/+$/, ''),
    destination(raw, allowFragment = false) {
      const url = customUrl(raw, {local});
      if (!origins.has(url.origin) || (!allowFragment && raw.includes('#'))) throw new Error('Untrusted provider destination');
      return url;
    }
  };
}

function customTransport(provider, send) {
  async function queue(action, signal) {
    const response = await send(action, signal);
    if (!response.ok) return response;
    const data = await response.json();
    if (!data || !['idle', 'preparing', 'ready', 'failed', 'unavailable'].includes(data.state)) throw new Error('Invalid provider state');
    return {ok:true, status:response.status, headers:response.headers,
      json:async () => ({...data, duration:data.duration_seconds})};
  }

  return {
    recordingPolicy: 'authoritative',
    status: signal => queue('status', signal),
    play: signal => queue('play', signal),
    saveIntent: signal => send('save-intent', signal),
    policy: {
      confirmPlay: true,
      defaultSaveLabel: '',
      saveProgress: 'Opening Save…',
      saveLabel(data) {
        const label = typeof data.save?.label === 'string' ? data.save.label.trim() : '';
        return label && label.length <= 100 && !/[\u0000-\u001f\u007f]/.test(label) ? label : null;
      },
      mediaUrl: data => provider.destination(data.audio_url),
      saveDestination: data => provider.destination(data.open_url, true),
      minimumDelay(data) {
        const delay = data.retry_after_seconds;
        return typeof delay === 'number' && Number.isFinite(delay) ? Math.max(0, Math.min(30, delay)) * 1000 : 0;
      }
    }
  };
}

function makeCustomPlayer(mount) {
  const root = document.createElement('section');
  root.className = 'll-narration';
  root.setAttribute('aria-label', 'Article narration');
  root.dataset.llPlayer = '';
  root.dataset.listenlaterTheme = mount.getAttribute('data-listenlater-theme') || 'auto';
  root.innerHTML = CUSTOM_PLAYER_MARKUP;
  return root;
}
