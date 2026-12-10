function listenLaterPolicy(root, podcastOrigin) {
  function restoreSave() {
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      const channel = params.get('ll_saved');
      const receipt = JSON.parse(sessionStorage.getItem('ll.publisher-return'));
      if (params.size !== 1 || !/^[a-f0-9]{32}$/.test(channel || '') || receipt?.channel !== channel
          || receipt.save !== root.dataset.save || !Number.isFinite(receipt.expires) || receipt.expires <= Date.now()) return null;
      const original = new URL(receipt.url);
      if (original.origin !== location.origin || original.pathname !== location.pathname || original.search !== location.search) return null;
      sessionStorage.removeItem('ll.publisher-return');
      history.replaceState(null, '', original.href);
      try {
        localStorage.setItem('ll.publisher-listener', '1');
        localStorage.setItem('ll.publisher-confirmed-return', '1');
      } catch {}
      return receipt;
    } catch { return null; }
  }

  function saveDestination(data) {
    const target = new URL(data.save_url);
    if ((target.protocol !== 'https:' && !(target.protocol === 'http:' && target.hostname === '127.0.0.1'))
        || target.username || target.password || target.pathname !== '/publisher-save.html'
        || target.search || !/^#[A-Za-z0-9_-]{43}$/.test(target.hash)) throw new Error('Save unavailable');
    try {
      if (location.protocol !== 'https:' && !(location.protocol === 'http:' && location.hostname === '127.0.0.1')) throw new Error('No safe return route');
      const channel = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      const receipt = {channel, url:location.href, save:root.dataset.save, scroll:window.scrollY, expires:Date.now()+600000};
      const encoded = JSON.stringify(receipt);
      sessionStorage.setItem('ll.publisher-return', encoded);
      if (sessionStorage.getItem('ll.publisher-return') !== encoded) throw new Error('Return storage unavailable');
      target.hash = new URLSearchParams({widget:'1', intent:target.hash.slice(1), return_url:location.href, channel}).toString();
    } catch { /* Storage denial preserves the normal same-tab destination. */ }
    return target;
  }

  return {
    defaultSaveLabel: 'Listen later in your podcast app',
    saveLabel: data => data.save_available === true ? 'Listen later in your podcast app' : null,
    saveProgress: 'Adding to your podcast…',
    saveDenied: 'This article can no longer be added to your podcast.',
    saveConfirmed: 'Added to your Listen Later podcast.',
    saveHelp: added => added ? 'Open your Listen Later show in your podcast app to listen.' : 'Save this article for later. No account needed.',
    restoreSave,
    saveDestination,
    mediaUrl(data) {
      const url = new URL(data.audio_url);
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== new URL(root.dataset.serviceOrigin).origin
          || url.username || url.password || url.hash || !url.pathname.startsWith('/media/')) throw new Error('Invalid audio URL');
      return url;
    },
    podcastUrl(value) {
      if (value?.player_subscription_enabled !== true || value.enabled !== true || value.show_in_player !== true
          || typeof value.subscription_url !== 'string') return null;
      try {
        const url = new URL(value.subscription_url);
        if (url.protocol === 'https:' && url.origin === podcastOrigin && !url.username && !url.password && !url.search && !url.hash
            && /^\/publisher-podcasts\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(url.pathname)
            && url.href === value.subscription_url) return url.href;
      } catch {}
      return null;
    },
    cleanupPending: (response, data) => response.status === 409 && data?.code === 'article_cleanup_pending',
    admissionNotice(data) {
      const messages = {
        email_verification_required: 'The publisher needs to verify their email before starting free narration.',
        website_verification_required: 'The publisher needs to verify this website before starting free narration.',
        narration_active: 'Another article is being narrated for this publisher. Try again after it finishes.',
        narration_cooldown: 'New narration is temporarily paused for this publisher.'
      };
      if (!Object.prototype.hasOwnProperty.call(messages, data?.code)) return null;
      const retry = Date.parse(data.retry_at);
      return messages[data.code] + (data.code === 'narration_cooldown' && Number.isFinite(retry)
        ? ' Try again after ' + new Date(retry).toLocaleString() + '.' : '');
    }
  };
}
