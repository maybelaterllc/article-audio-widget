(() => {
  'use strict';
  const mounted = new WeakSet();
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
  // TinyMCE reformats its backing textarea during initialization and mode switches.
  // Track actual text-mode input rather than treating that formatting as an edit.
  let classicTextEdited = false;
  document.addEventListener('input', event => {if (event.target.id === 'content') classicTextEdited = true;});
  const dirty = () => {
    if (window.wp?.data?.select('core/editor')?.isEditedPostDirty?.()) return true;
    if (window.tinymce?.activeEditor?.isDirty?.()) return true;
    const title = document.getElementById('title');
    return classicTextEdited || !!(title && title.value !== title.defaultValue);
  };
  const messages = {
    article_too_long: 'This article exceeds the configured narration character limit. Contact the publisher administrator before trying again.',
    unsupported_content: 'This article contains an unsupported block. Edit it before requesting narration.',
    unsupported_shortcode: 'This article contains a shortcode that cannot be narrated. Edit it before requesting narration.',
    invalid_content: 'This article has invalid content. Edit it before requesting narration.',
    empty_content: 'This article has no supported text to narrate.',
    invalid_metadata: 'This article needs a valid title and public URL before narration.',
    source_changed: 'The article changed. Review it again before confirming.',
    request_key_conflict: 'This request belongs to a different preview. Review the article again.',
    allowance_unconfigured: 'Publisher allowance is not configured.',
    allowance_exhausted: 'There is not enough publisher allowance for this narration.',
    bucket_unavailable: 'Publisher audio storage is unavailable.',
    attempt_limit: 'This recording has reached its retry limit.',
    recording_not_retryable: 'This recording cannot be retried.',
    generation_pending: 'A recording is already being prepared. Refresh its status.',
    forbidden: 'Sign in with permission to edit this article and reload the editor.',
    rest_cookie_invalid_nonce: 'Your editor session expired. Reload this page.',
    article_unavailable: 'Publish a public article and enable its narration to use these controls.'
  };
  function mount(root) {
    if (mounted.has(root)) return;
    mounted.add(root);
    const post = Number(root.dataset.postId), endpoint = new URL(root.dataset.endpoint, location.href);
    if (!Number.isSafeInteger(post) || post < 1 || endpoint.origin !== location.origin) return;
    const storageKey = `ll-editorial:${endpoint.href}:${root.dataset.user}`;
    let view = null, busy = false, confirmation = null, pending = null, message = '';
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey));
      const body = saved?.body;
      const fields = ['post_id','source_epoch','source_sequence','source_digest','request_key',...(saved?.op === 'retry' ? ['recording_id'] : [])];
      if (['regenerate','retry'].includes(saved?.op) && body && body.post_id === post && uuid(body.request_key)
        && Number.isSafeInteger(body.source_epoch) && body.source_epoch >= 0 && Number.isSafeInteger(body.source_sequence) && body.source_sequence >= 0
        && /^[a-f0-9]{64}$/.test(body.source_digest) && (saved.op !== 'retry' || uuid(body.recording_id))
        && Object.keys(body).length === fields.length && Object.keys(body).every(key => fields.includes(key))) pending = saved;
    } catch (_) { /* Storage may be unavailable; same-page retry still retains its request. */ }
    const persist = () => {try {if (pending) sessionStorage.setItem(storageKey, JSON.stringify(pending));else sessionStorage.removeItem(storageKey);} catch (_) {}};
    function node(tag, text, parent) {const element = document.createElement(tag);if (text !== undefined) element.textContent = text;if (parent) parent.append(element);return element;}
    function button(text, action, parent, disabled = false) {const element = node('button', text, parent);element.type = 'button';element.className = 'button';element.dataset.action = action;element.disabled = busy || disabled;return element;}
    function render() {
      root.replaceChildren();root.classList.add('ll-editorial');root.setAttribute('aria-busy', String(busy));
      const notice = node('p', message || (pending ? 'Confirmation could not be received. Retry this same request to recover its result.' : busy ? 'Checking narration…' : 'Uses the saved public article.'), root);
      notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.dataset.editorialNotice = '';
      if (view) {
        const versions = node('div', undefined, root);versions.className = 'll-editorial-versions';
        node('h4','Recordings',versions);
        node('p',view.current?.state === 'ready' ? 'Current recording is ready. It remains available to readers.' : 'No current recording is ready.', versions);
        if (view.pending) node('p','Replacement is preparing.',versions);
        else if (view.latest?.state === 'failed') node('p','Replacement failed. The current recording is unchanged.',versions);
        if (view.latest?.retry_reason === 'attempt_limit') node('p',messages.attempt_limit,versions);
        const allowance = node('div',undefined,root);allowance.className = 'll-editorial-allowance';
        node('h4','Publisher allowance',allowance);
        if (view.allowance) {
          const a = view.allowance;
          node('p',`${a.remaining.toLocaleString()} of ${a.limit.toLocaleString()} characters available. ${a.used.toLocaleString()} used · ${a.reserved.toLocaleString()} reserved.`,allowance);
          node('p',`${new Date(a.starts_at).toLocaleDateString()} – ${new Date(a.ends_at).toLocaleDateString()}`,allowance);
        } else node('p',messages.allowance_unconfigured,allowance);
        node('p',`Current article: ${view.source.character_count.toLocaleString()} characters.`,root);
        if (view.reason && messages[view.reason] && view.reason !== 'allowance_unconfigured') node('p',messages[view.reason],root);
      }
      const actions = node('div',undefined,root);actions.className = 'll-editorial-actions';
      button('Refresh status','refresh',actions);
      const review = button('Review regeneration','review',actions,!view?.can_regenerate || !!view?.pending || !!pending);review.dataset.llReview = '';
      if (view?.latest?.can_retry) button('Review retry','review-retry',actions,!!pending);
      if (pending) button('Retry same request','recover',actions);
      if (confirmation) {
        const box = node('section',undefined,root);box.className = 'll-editorial-confirm';box.setAttribute('aria-label','Confirm narration');
        const retry = confirmation.op === 'retry';
        node('h4',retry ? 'Retry this recording?' : 'Regenerate narration?',box);
        node('p',`${confirmation.estimate.toLocaleString()} characters`,box);
        node('p','Successful narration uses your publisher allowance. Failed attempts may still incur processing costs.',box);
        node('p','Existing recordings and saved episodes stay available while this is prepared.',box);
        button(retry ? 'Confirm retry' : 'Confirm regeneration','confirm',box).classList.add('button-primary');
        button('Cancel','cancel',box);
      }
    }
    async function request(op, body) {
      const response = await fetch(new URL(op,endpoint), {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-WP-Nonce':root.dataset.nonce},body:JSON.stringify(body)});
      const data = await response.json();
      if (!response.ok) {const error = new Error('Editorial request failed');error.code = data.code;error.status = response.status;throw error;}
      if (!data?.source || data.source.post_id !== post || !Number.isSafeInteger(data.source.character_count)) throw new Error('Invalid editorial response');
      return data;
    }
    async function status(target) {
      const result = await request('status',{post_id:post,...(target ? {recording_id:target} : {})});view = result;return result;
    }
    async function refresh() {
      if (busy) return;busy = true;confirmation = null;message = '';render();
      try {await status();}catch (error) {view = null;message = messages[error.code] || 'Narration status is unavailable. Refresh to try again.';}
      finally {busy = false;render();}
    }
    async function review(retry) {
      if (busy || pending) return;
      if (dirty()) {confirmation = null;message = 'Save your changes before reviewing narration.';render();return;}
      const target = retry ? view?.latest?.id : null;
      if (retry && !target) return;
      busy = true;message = '';confirmation = null;render();
      try {
        const latest = await status(target), recording = target ? (latest.retry_target || latest.latest) : null;
        if (retry ? (!recording?.can_retry || recording.id !== target) : (!latest.can_regenerate || latest.pending)) {
          message = messages[recording?.retry_reason || latest.reason] || 'A recording is already being prepared. Refresh its status.';return;
        }
        const s = latest.source;
        confirmation = {op:retry ? 'retry' : 'regenerate',estimate:retry ? recording.character_count : s.character_count,
          body:{post_id:post,source_epoch:s.source_epoch,source_sequence:s.source_sequence,source_digest:s.source_digest,request_key:crypto.randomUUID(),...(target ? {recording_id:target} : {})}};
      } catch (error) {message = messages[error.code] || 'The preview is unavailable. Refresh and try again.';}
      finally {busy = false;render();root.querySelector('[data-action="confirm"]')?.focus();}
    }
    async function submit(recover) {
      if (busy || (recover ? !pending : !confirmation)) return;
      if (!recover && dirty()) {confirmation = null;message = 'Save your changes before reviewing narration.';render();return;}
      if (!recover) {pending = {op:confirmation.op,body:confirmation.body};persist();confirmation = null;}
      busy = true;message = '';render();
      try {view = await request(pending.op,pending.body);pending = null;persist();message = 'Narration request confirmed.';}
      catch (error) {
        const rejected = ['unsupported_content','unsupported_shortcode','invalid_content','invalid_metadata','empty_content','source_changed','request_key_conflict','allowance_exhausted','allowance_unconfigured','attempt_limit','recording_not_retryable','generation_pending','bucket_unavailable','article_unavailable','invalid_request'].includes(error.code);
        if (rejected) {
          pending = null;persist();message = messages[error.code] || 'Review this article again before confirming.';
          try {await status();}catch (_) {view = null;}
        } else message = messages[error.code] || 'Confirmation could not be received. Retry this same request to recover its result.';
      } finally {busy = false;render();}
    }
    root.addEventListener('click',event => {
      const action = event.target.closest('[data-action]');if (!action || action.disabled) return;
      switch (action.dataset.action) {
        case 'refresh':refresh();break;
        case 'review':review(false);break;
        case 'review-retry':review(true);break;
        case 'confirm':submit(false);break;
        case 'recover':submit(true);break;
        case 'cancel':confirmation = null;message = 'No narration requested.';render();root.querySelector('[data-action="review"]')?.focus();break;
      }
    });
    refresh();
  }
  const scan = () => document.querySelectorAll('[data-ll-editorial]').forEach(mount);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',scan);else scan();
  new MutationObserver(scan).observe(document.documentElement,{childList:true,subtree:true});
})();
