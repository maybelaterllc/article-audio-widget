  const MAX_POLLS = 120;
  const MAX_ERRORS = 5;

  function createPlayer(root, api) {
    const button = root.querySelector('.ll-play');
    const save = root.querySelector('.ll-save');
    const policy = api.policy ?? listenLaterPolicy(root, api.podcastOrigin);
    const durablePlay = api.recordingPolicy === 'authoritative';
    const podcastLink = root.querySelector('.ll-podcast-subscribe') || document.createElement('a');
    podcastLink.className = 'll-podcast-subscribe';
    podcastLink.textContent = "Subscribe to this website's podcast";
    podcastLink.hidden = true;
    podcastLink.remove();
    let podcastUrl = null;
    function updatePodcast(value) {
      podcastUrl = policy.podcastUrl?.(value) ?? null;
      if (podcastUrl) {
        if (!podcastLink.isConnected) (root.querySelector('.ll-footer') || root).append(podcastLink);
      } else podcastLink.remove();
    }
    updatePodcast(api.initialPodcast);
    const icon = root.querySelector('[data-icon]');
    const status = root.querySelector('[data-status-text]');
    const audio = root.querySelector('audio');
    const transport = root.querySelector('.ll-transport');
    const speed = root.querySelector('select');
    const controls = root.querySelector('.ll-custom-controls');
    const seek = root.querySelector('.ll-seek');
    const elapsedText = root.querySelector('[data-elapsed]');
    const durationText = root.querySelector('[data-duration]');
    const mute = root.querySelector('.ll-mute');
    // Cached/hosted legacy markup can keep its native audio transport.
    const customControls = !!(controls && seek && elapsedText && durationText && mute);
    if (customControls) { audio.hidden = true; controls.hidden = false; }
    let active = false;
    let availability = 'checking';
    let playback = 'paused';
    let intent = false;
    let generation = 0;
    let lifecycle = 0;
    let playGeneration = 0;
    let request = null;
    let saveRequest = null;
    let navigating = false;
    let timer = null;
    let polls = 0;
    let cleanupPending = false;
    let errors = 0;
    let pinnedUrl = null;
    let duration = 0;
    let position = 0;
    let mediaDuration = 0;
    let mediaReady = false;
    let saveLabel = null;
    let notice = '';
    let added = false;
    const saveResult = document.createElement('p');
    saveResult.className = 'll-save-result'; saveResult.hidden = true;
    saveResult.tabIndex = -1;
    saveResult.setAttribute('role', 'status'); saveResult.setAttribute('aria-live', 'polite');
    const savedIcon = document.createElement('span'); savedIcon.textContent = '✓'; savedIcon.setAttribute('aria-hidden', 'true');
    const savedText = document.createElement('span');
    saveResult.append(savedIcon, savedText); save.after(saveResult);
    const saveHelp = root.querySelector('.ll-save-help');

    function restoreSaveReturn() {
      const receipt = policy.restoreSave?.();
      if (!receipt) return;
      added = true; navigating = false;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!active || !root.isConnected) return;
        saveResult.focus({preventScroll:true});
        window.scrollTo(0, Number.isFinite(receipt.scroll) ? Math.max(0, receipt.scroll) : 0);
      }));
    }

    const listeners = [];
    const listen = (node, event, fn) => {
      node.addEventListener(event, fn);
      listeners.push(() => node.removeEventListener(event, fn));
    };
    const say = text => { if (status.textContent !== text) status.textContent = text; };
    function timeLabel(seconds) {
      const whole = Math.max(0, Math.floor(seconds));
      const hours = Math.floor(whole / 3600);
      const minutes = Math.floor(whole / 60) % 60;
      const remainder = String(whole % 60).padStart(2, '0');
      return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
    }
    function updateTransport() {
      if (!customControls) return;
      const enabled = active && availability === 'ready';
      const length = enabled ? (mediaDuration || duration) : 0;
      const current = enabled && Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
      const elapsed = length > 0 ? Math.min(current, length) : current;
      const elapsedLabel = timeLabel(elapsed);
      const totalLabel = length > 0 ? timeLabel(length) : '--:--';
      if (elapsedText.textContent !== elapsedLabel) elapsedText.textContent = elapsedLabel;
      if (durationText.textContent !== totalLabel) durationText.textContent = totalLabel;
      seek.max = String(length);
      seek.value = String(elapsed);
      // Seeking must not trigger metadata downloads before the reader presses Play.
      seek.disabled = !enabled || !mediaReady || length <= 0;
      seek.setAttribute('aria-valuetext', length > 0 ? `${elapsedLabel} of ${totalLabel}` : `${elapsedLabel}, duration unavailable`);
      speed.disabled = !enabled;
      mute.disabled = !enabled;
      const muted = audio.muted || audio.volume === 0;
      mute.setAttribute('aria-pressed', String(muted));
      mute.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    }
    function stopTimer() { clearTimeout(timer); timer = null; }
    function abortRequest() {
      generation++;
      if (request) { clearTimeout(request.deadline); request.controller.abort(); request = null; }
    }
    function resetAudio() {
      playGeneration++;
      playback = 'paused';
      mediaReady = false; mediaDuration = 0;
      // Mark non-playable before pause/load events fire; those events must not erase a denial.
      audio.pause();
      if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
      transport.hidden = true;
    }
    function render() {
      podcastLink.hidden = !active || !podcastUrl;
      if (podcastUrl) podcastLink.setAttribute('href', podcastUrl);
      else podcastLink.removeAttribute('href');
      button.disabled = !active || availability === 'checking' || availability === 'failed' || availability === 'unavailable';
      save.hidden = !active || !saveLabel || added;
      save.disabled = !!saveRequest || navigating || added;
      save.textContent = saveLabel ?? policy.defaultSaveLabel;
      save.setAttribute('aria-busy', String(!!saveRequest || navigating));
      root.toggleAttribute('data-save-complete', active && added);
      saveResult.hidden = !active || !added;
      if (added && !savedText.textContent) savedText.textContent = policy.saveConfirmed;
      if (saveHelp) saveHelp.textContent = policy.saveHelp(added);
      let label = 'Check audio status', symbol = '↻', text = notice;
      if (availability === 'checking') { label = 'Checking audio status'; text = 'Checking audio availability…'; }
      else if (availability === 'idle') { label = 'Play article'; symbol = '▶'; text = notice; }
      else if (availability === 'preparing') {
        label = intent ? 'Cancel automatic playback' : 'Play when ready'; symbol = intent ? 'Ⅱ' : '▶';
        text = notice || (intent ? 'Preparing audio… It will play when ready.' : 'Preparing audio… You can keep reading.');
      } else if (availability === 'failed') { label = 'Audio preparation failed'; text = 'Audio could not be prepared. The publisher can retry narration.'; }
      else if (availability === 'unavailable') { label = 'Audio unavailable'; text = 'Narration is unavailable for this article.'; }
      else if (availability === 'ready') {
        const playing = playback === 'playing' || playback === 'starting';
        label = playing ? 'Pause article' : 'Play article'; symbol = playing ? 'Ⅱ' : '▶';
        text = notice;
      } else if (availability === 'media-error') { label = 'Retry audio playback'; text = 'The recording could not be loaded. Retry playback to check its availability.'; }
      button.setAttribute('aria-label', label);
      if (icon.classList.contains('ll-icon')) {
        icon.setAttribute('data-kind', symbol === 'Ⅱ' ? 'pause' : symbol === '▶' ? 'play' : 'retry');
      } else if (icon.textContent !== symbol) icon.textContent = symbol;
      say(saveRequest || navigating ? policy.saveProgress : text);
      updateTransport();
    }
    function retryAfter(response) {
      if (!durablePlay) return 0;
      const value = response.headers?.get('Retry-After');
      if (!value) return 0;
      const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
      return Number.isFinite(milliseconds) ? Math.max(0, Math.min(30000, milliseconds)) : 0;
    }
    function schedule(delay, operation = 'status', minimumDelay = 0) {
      stopTimer();
      if (!active || polls >= MAX_POLLS || errors >= MAX_ERRORS) {
        if (availability === 'preparing') { intent = false; notice = 'Audio is still preparing. Check again when you’re ready.'; render(); }
        return;
      }
      if (durablePlay) delay = Math.min(delay * (0.85 + Math.random() * 0.3), 15000);
      timer = setTimeout(() => { polls++; refresh(operation); }, Math.max(delay, minimumDelay));
    }
    function interact() { polls = 0; errors = 0; notice = ''; stopTimer(); }
    function unavailable() {
      cleanupPending = false;
      availability = 'unavailable'; intent = false; saveLabel = null;
      stopTimer(); abortRequest();
      if (saveRequest) { clearTimeout(saveRequest.deadline); saveRequest.controller.abort(); saveRequest = null; }
      navigating = false;
      lifecycle++; resetAudio(); render();
    }
    function loadAudio() {
      if (audio.getAttribute('src') !== pinnedUrl) {
        // Setting src starts native resource selection and honors preload="none".
        // An explicit load() here makes Chromium fetch metadata before Play.
        audio.src = pinnedUrl;
        audio.playbackRate = Number(speed.value);
      }
      transport.hidden = false;
    }
    async function playAudio() {
      if (!active || availability !== 'ready') return;
      if (policy.confirmPlay) loadAudio();
      const ticket = ++playGeneration;
      playback = 'starting'; notice = ''; render();
      const recordingDuration = mediaDuration || duration;
      if (audio.ended || (recordingDuration > 0 && audio.currentTime >= recordingDuration)) audio.currentTime = 0;
      try {
        await audio.play();
        if (!active || availability !== 'ready' || ticket !== playGeneration) {
          if (!active || playback !== 'playing') audio.pause();
          return;
        }
        playback = audio.paused ? 'paused' : 'playing'; render();
      } catch {
        if (!active || ticket !== playGeneration) return;
        playback = 'paused'; intent = false;
        notice = 'Ready. Press Play to start listening.'; render();
      }
    }
    function show(data, minimumDelay) {
      cleanupPending = false;
      if (Object.prototype.hasOwnProperty.call(data, 'podcast')) updatePodcast(data.podcast);
      if (['unavailable', 'private', 'disabled', 'deleted', 'removed'].includes(data.state)) { unavailable(); return; }
      if (!['idle', 'preparing', 'ready', 'failed'].includes(data.state)) throw new Error('Invalid availability');
      const url = data.state === 'ready' ? policy.mediaUrl(data) : null;
      const previous = availability;
      availability = data.state; saveLabel = policy.saveLabel(data); errors = 0;
      if (availability === 'ready') {
        // Generic status owns the current recording; WordPress keeps its session selection.
        const replaced = pinnedUrl && pinnedUrl !== url.href && api.recordingPolicy === 'authoritative';
        if (replaced) { resetAudio(); position = 0; audio.currentTime = 0; }
        if (!pinnedUrl || replaced) { pinnedUrl = url.href; duration = typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0 ? data.duration : 0; }
        if (!policy.confirmPlay) loadAudio();
        if (previous !== 'ready') notice = '';
        render();
        if (intent) { intent = false; playAudio(); }
        // Each media request authorizes itself. Do not revoke an admitted transfer
        // through background status polling while the browser is consuming it.
        stopTimer();
      } else {
        resetAudio();
        if (availability !== 'preparing') intent = false;
        notice = ''; render();
        if (availability === 'preparing') schedule(Math.min(1000 * Math.pow(1.5, polls), 10000), 'status', Math.max(minimumDelay, policy.minimumDelay?.(data) ?? 0));
        else stopTimer();
      }
    }
    async function refresh(operation = 'status') {
      if (!active || !root.isConnected) return;
      stopTimer(); abortRequest();
      const ticket = generation;
      const current = {controller: new AbortController(), deadline: null}; request = current;
      // The deadline also fences a response body that finishes after cancellation.
      current.deadline = setTimeout(() => {
        if (request !== current) return;
        abortRequest(); failure(0);
      }, 15000);
      try {
        const response = await api[operation](current.controller.signal);
        let data = {};
        try { data = await response.json(); } catch {}
        if (!active || ticket !== generation || !root.isConnected) return;
        clearTimeout(current.deadline); request = null;
        const minimumDelay = retryAfter(response);
        if (!response.ok) {
          if (operation === 'play' && policy.cleanupPending?.(response, data)) {
            cleanupPending = true;
            availability = 'preparing';
            render();
            if (intent) schedule(Math.min(1000 * Math.pow(1.5, polls), 5000), 'play');
            return;
          }
          const admissionNotice = policy.admissionNotice?.(data);
          if (admissionNotice) {
            intent = false; notice = admissionNotice;
            if (availability !== 'ready') availability = 'connection-error';
            render(); return;
          }
          failure(response.status, minimumDelay); return;
        }
        show(data, minimumDelay);
      } catch {
        if (!active || ticket !== generation || !root.isConnected) return;
        clearTimeout(current.deadline); request = null; failure(0);
      }
    }
    function failure(code, minimumDelay = 0) {
      cleanupPending = false;
      if ([401, 403, 404, 410, 422].includes(code)) { unavailable(); return; }
      intent = false; saveLabel = null;
      const retry = code !== 429 || minimumDelay > 0;
      availability = retry ? 'connection-error' : 'failed';
      notice = 'Connection interrupted. Check audio status to continue.';
      resetAudio(); render();
      if (retry) { errors++; schedule(Math.min(1000 * Math.pow(2, errors - 1), 15000), 'status', minimumDelay); }
    }
    listen(button, 'click', () => {
      if (!active || button.disabled) return;
      interact();
      if (availability === 'ready') {
        if (policy.confirmPlay && !audio.hasAttribute('src')) {
          availability = 'preparing'; intent = true; render(); refresh('play'); return;
        }
        if (!audio.paused || playback === 'starting') { playGeneration++; playback = 'paused'; audio.pause(); render(); }
        else playAudio();
      } else if (availability === 'preparing') {
        intent = !intent; render();
        if (!request && (!cleanupPending || intent)) refresh(cleanupPending ? 'play' : 'status');
      } else if (availability === 'idle') {
        availability = 'preparing'; intent = true; render(); refresh('play');
      } else {
        intent = availability === 'media-error';
        availability = 'checking'; render(); refresh();
      }
    });
    listen(audio, 'play', () => {
      if (!active || availability !== 'ready') { audio.pause(); return; }
      playback = 'playing'; intent = false; notice = ''; render();
    });
    listen(audio, 'pause', () => {
      if (!active || availability !== 'ready') return;
      playback = audio.ended ? 'ended' : 'paused'; notice = ''; render();
    });
    listen(audio, 'ended', () => { if (active && availability === 'ready') { playback = 'ended'; intent = false; notice = ''; position = 0; render(); } });
    listen(audio, 'error', () => {
      if (!active || availability !== 'ready') return;
      position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      availability = 'media-error'; intent = false; stopTimer(); abortRequest(); resetAudio(); render();
    });
    listen(audio, 'loadedmetadata', () => {
      if (!active || availability !== 'ready') return;
      mediaReady = audio.readyState >= 1;
      mediaDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      audio.playbackRate = Number(speed.value);
      if (position > 0) { audio.currentTime = Number.isFinite(audio.duration) ? Math.min(position, audio.duration) : position; position = 0; }
      updateTransport();
    });
    listen(speed, 'change', () => { audio.playbackRate = Number(speed.value); });
    if (customControls) {
      listen(audio, 'timeupdate', updateTransport);
      listen(audio, 'volumechange', updateTransport);
      listen(audio, 'durationchange', () => {
        if (!active || availability !== 'ready' || audio.readyState < 1) return;
        mediaReady = true;
        mediaDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        updateTransport();
      });
      function seekTo(next) {
        if (!active || availability !== 'ready' || seek.disabled) return;
        if (!Number.isFinite(next)) return;
        try { audio.currentTime = Math.max(0, Math.min(next, mediaDuration || duration)); }
        catch { /* A source becoming unavailable cannot turn seeking into playback. */ }
        updateTransport();
      }
      listen(seek, 'input', () => seekTo(Number(seek.value)));
      listen(seek, 'keydown', event => {
        if (event.key !== 'Home' && event.key !== 'End') return;
        // Native ranges round to whole steps. Endpoints must still seek when a
        // fractional media position already rounds to the same range value.
        event.preventDefault();
        seekTo(event.key === 'Home' ? 0 : mediaDuration || duration);
      });
      listen(mute, 'click', () => {
        if (!active || availability !== 'ready') return;
        if (audio.muted || audio.volume === 0) { audio.muted = false; if (audio.volume === 0) audio.volume = 1; }
        else audio.muted = true;
        updateTransport();
      });
    }
    listen(save, 'click', async () => {
      if (!active || save.hidden || saveRequest || navigating || added) return;
      const ticket = lifecycle;
      const current = {controller: new AbortController(), deadline:null}; saveRequest = current; render();
      current.deadline = setTimeout(() => {
        if (saveRequest !== current) return;
        current.controller.abort(); saveRequest = null;
        notice = 'Saving could not be confirmed. Try Save again.'; render();
      }, 15000);
      try {
        const response = await api.saveIntent(current.controller.signal);
        const data = await response.json();
        if (!active || !root.isConnected || ticket !== lifecycle || saveRequest !== current) return;
        if (policy.saveDenied && [401, 403, 404, 410, 422].includes(response.status)) {
          if (availability !== 'ready') { unavailable(); return; }
          // A denied save cannot cancel audio already authorized by the media endpoint.
          saveLabel = null;
          notice = policy.saveDenied; render(); return;
        }
        if (!response.ok) throw new Error('Save unavailable');
        const url = policy.saveDestination(data);
        navigating = true; render();
        try { window.location.assign(url.href); }
        catch (error) { navigating = false; throw error; }
      } catch {
        if (active && ticket === lifecycle && saveRequest === current) { notice = 'Could not save. Please try again.'; render(); }
      } finally {
        clearTimeout(current.deadline);
        if (saveRequest === current) { saveRequest = null; render(); }
      }
    });
    return {
      resume() { if (active) return; active = true; navigating = false; restoreSaveReturn(); lifecycle++; availability = 'checking'; intent = false; cleanupPending = false; saveLabel = null; polls = 0; errors = 0; notice = ''; render(); refresh(); },
      suspend() {
        if (!active) return;
        active = false; lifecycle++; intent = false; stopTimer(); abortRequest();
        if (saveRequest) { clearTimeout(saveRequest.deadline); saveRequest.controller.abort(); saveRequest = null; }
        navigating = false;
        resetAudio(); render();
      },
      dispose() { this.suspend(); listeners.forEach(remove => remove()); }
    };
  }


function mountPlayers(roots, transportFor, {theme = false} = {}) {
  const controllers = new Map();
  let pageActive = true;
  const preference = theme && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function updateTheme(root) {
    const override = root.getAttribute('data-listenlater-theme');
    let selected = override === 'light' || override === 'dark' ? override : null;
    // Publisher-selected appearance takes precedence over the reader's OS.
    // Inspect the host, not the widget's own forced color-scheme.
    if (!selected) selected = root.parentElement?.closest('[data-theme="light"], [data-theme="dark"]')?.getAttribute('data-theme');
    if (!selected && root.parentElement) {
      const schemes = (getComputedStyle(root.parentElement).colorScheme || '').split(/\s+/).filter(value => value !== 'only');
      if (schemes.length === 1 && (schemes[0] === 'light' || schemes[0] === 'dark')) selected = schemes[0];
    }
    if (!selected) selected = preference?.matches ? 'dark' : 'light';
    if (root.dataset.llTheme !== selected) root.dataset.llTheme = selected;
  }
  function reconcile() {
    for (const [root, player] of controllers) if (!root.isConnected) { player.dispose(); controllers.delete(root); }
    roots().forEach(root => {
      if (theme) updateTheme(root);
      if (!controllers.has(root)) controllers.set(root, createPlayer(root, transportFor(root)));
      const visible = !root.closest('[hidden], [aria-hidden="true"]') && root.getClientRects().length > 0 && getComputedStyle(root).visibility !== 'hidden';
      if (pageActive && visible) controllers.get(root).resume();
      else controllers.get(root).suspend();
    });
  }
  window.addEventListener('pagehide', () => { pageActive = false; controllers.forEach(player => player.suspend()); });
  window.addEventListener('pageshow', () => { pageActive = true; reconcile(); });
  if (preference?.addEventListener) preference.addEventListener('change', reconcile);
  else if (preference?.addListener) preference.addListener(reconcile);
  // Resolved data-ll-theme is deliberately excluded to avoid observer feedback.
  const attributes = ['hidden', 'aria-hidden', 'style', 'class'];
  if (theme) attributes.push('data-theme', 'data-listenlater-theme');
  new MutationObserver(reconcile).observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: attributes});
  reconcile();
}
