import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium, markup} from './player-fixture.mjs';

let browser, css;
before(async () => {
  browser = await chromium.launch({headless: true});
  css = await readFile(new URL('../../src/player/player.css', import.meta.url), 'utf8');
});
after(async () => browser?.close());

async function readyLayout(page, {viewport = 800, frame = 730, compact = false} = {}) {
  await page.setViewportSize({width: viewport, height: 900});
  const widget = compact ? markup().replace('class="ll-narration"', 'class="ll-narration ll-narration--compact"') : markup();
  await page.setContent(`<!doctype html><style>body{margin:0;padding:16px}button{background:black;border-radius:0}h2{font-size:50px}audio{width:900px}select{padding:0}input{width:900px}.frame{width:${frame}px;max-width:100%}</style><div class="frame">${widget}</div>`);
  await page.addStyleTag({content: css});
  await page.locator('.ll-transport,.ll-save,.ll-custom-controls').evaluateAll(nodes => nodes.forEach(node => { node.hidden = false; }));
  await page.locator('audio').evaluate(audio => { audio.hidden = true; });
}

function luminance(color) {
  const [red, green, blue] = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

for (const [viewport, frame] of [[800,730], [390,358], [320,288], [1200,290]]) {
  test(`dark theme keeps readable controls and unchanged geometry in a ${frame}px article`, async t => {
    const page = await browser.newPage(); t.after(() => page.close());
    await readyLayout(page, {viewport, frame});
    const geometry = () => page.locator('.ll-narration').evaluate(card => {
      const box = node => { const {x, y, width, height} = node.getBoundingClientRect(); return {x, y, width, height}; };
      return [card, ...card.querySelectorAll('.ll-play,.ll-seek,select,.ll-mute,.ll-save,.ll-credit a')].map(box);
    });
    const lightGeometry = await geometry();
    await page.locator('.ll-narration').evaluate(card => { card.dataset.llTheme = 'dark'; });
    const colors = await page.locator('.ll-narration').evaluate(card => {
      const style = selector => getComputedStyle(selector ? card.querySelector(selector) : card);
      return {
        surface: style().backgroundColor,
        scheme: style().colorScheme,
        text: ['h2', 'p', '.ll-times', 'label', '.ll-mute', '.ll-credit a'].map(selector => [selector, style(selector).color]),
        select: {text: style('select').color, surface: style('select').backgroundColor, border: style('select').borderTopColor},
        save: {text: style('.ll-save').color, surface: style('.ll-save').backgroundColor, border: style('.ll-save').borderTopColor, icon: getComputedStyle(card.querySelector('.ll-save'), '::before').color},
        play: {text: style('.ll-play').color, surface: style('.ll-play').backgroundColor},
        seek: style('.ll-seek').accentColor,
        fits: card.scrollWidth <= card.clientWidth && document.body.scrollWidth <= innerWidth,
      };
    });
    assert.equal(colors.surface, 'rgb(20, 35, 38)', 'approved dark surface replaces the bright card');
    assert.equal(colors.scheme, 'dark', 'native controls use the dark palette');
    for (const [selector, color] of colors.text) assert.ok(contrast(color, colors.surface) >= 4.5, `${selector} text stays readable`);
    assert.ok(contrast(colors.select.text, colors.select.surface) >= 4.5);
    assert.ok(contrast(colors.select.border, colors.select.surface) >= 3, 'select boundary stays distinguishable');
    assert.ok(contrast(colors.save.text, colors.save.surface) >= 4.5);
    assert.ok(contrast(colors.save.icon, colors.save.surface) >= 3);
    assert.ok(contrast(colors.save.border, colors.save.surface) >= 3);
    assert.ok(luminance(colors.save.surface) < 0.06, 'Save retains a dark tinted surface');
    assert.ok(contrast(colors.play.text, colors.play.surface) >= 3, 'Play icon stays distinguishable');
    assert.ok(contrast(colors.play.surface, colors.surface) >= 3, 'Play boundary stays distinguishable');
    assert.ok(contrast(colors.seek, colors.surface) >= 3, 'timeline stays visible');
    assert.equal(colors.fits, true);
    assert.deepEqual(await geometry(), lightGeometry, 'palette changes preserve layout and touch targets');
    await page.locator('.ll-seek').evaluate(node => { node.disabled = false; });
    for (const selector of ['.ll-play', '.ll-seek', 'select', '.ll-mute', '.ll-save', '.ll-credit a']) {
      await page.locator(selector).focus();
      const focus = await page.locator(selector).evaluate(node => {
        const style = getComputedStyle(node);
        return {focused: node === document.activeElement, style: style.outlineStyle, color: style.outlineColor, width: parseFloat(style.outlineWidth)};
      });
      assert.equal(focus.focused, true); assert.equal(focus.style, 'solid'); assert.ok(focus.width >= 3);
      assert.ok(contrast(focus.color, colors.surface) >= 3, `${selector} focus remains visible on dark`);
    }
    await page.locator('.ll-narration').evaluate(card => { card.dataset.llTheme = 'light'; });
    assert.equal(await page.locator('.ll-narration').evaluate(card => getComputedStyle(card).backgroundColor), 'rgb(246, 248, 251)', 'explicit light retains the original appearance');
  });
}

for (const viewport of [320, 800]) {
  test(`dark status and completed Save remain readable without overflow at ${viewport}px`, async t => {
    const page = await browser.newPage(); t.after(() => page.close());
    await readyLayout(page, {viewport});
    await page.locator('.ll-narration').evaluate(card => {
      card.dataset.llTheme = 'dark'; card.setAttribute('data-save-complete', '');
      card.querySelector('[data-status-text]').textContent = 'The recording could not be loaded. Retry playback to check its availability.';
      card.querySelector('.ll-save').hidden = true;
      card.querySelector('.ll-save-help').textContent = 'Open your Listen Later show in your podcast app to listen.';
      const result = document.createElement('p'); result.className = 'll-save-result';
      result.innerHTML = '<span aria-hidden="true">✓</span><span>Added to your Listen Later podcast.</span>';
      card.querySelector('.ll-footer').prepend(result);
      const podcast = card.querySelector('.ll-podcast-subscribe'); podcast.hidden = false; podcast.href = 'https://www.listenlater.net/publisher-podcasts/11111111-1111-1111-1111-111111111111';
    });
    const colors = await page.locator('.ll-narration').evaluate(card => {
      const style = selector => getComputedStyle(card.querySelector(selector));
      return {surface: getComputedStyle(card).backgroundColor, status: style('[data-status-text]').color, helper: style('.ll-save-help').color, podcast: style('.ll-podcast-subscribe').color, success: style('.ll-save-result').color, successSurface: style('.ll-save-result').backgroundColor, fits: card.scrollWidth <= card.clientWidth};
    });
    for (const key of ['status', 'helper', 'podcast']) assert.ok(contrast(colors[key], colors.surface) >= 4.5, `${key} remains readable`);
    assert.ok(luminance(colors.successSurface) < 0.06, 'success state remains dark');
    assert.ok(contrast(colors.success, colors.successSurface) >= 4.5, 'success message remains readable');
    assert.equal(colors.fits, true);
    await page.locator('.ll-podcast-subscribe').focus();
    const focus = await page.locator('.ll-podcast-subscribe').evaluate(node => getComputedStyle(node).outlineColor);
    assert.ok(contrast(focus, colors.surface) >= 3);
    await page.locator('audio').evaluate(audio => { audio.hidden = false; });
    assert.equal(await page.locator('audio').evaluate(audio => getComputedStyle(audio).colorScheme), 'dark', 'native audio fallback inherits dark controls');
  });
}

test('dark interactive states retain readable labels and visible controls', async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await readyLayout(page);
  await page.locator('.ll-narration').evaluate(card => { card.dataset.llTheme = 'dark'; });
  for (const selector of ['.ll-play', '.ll-save', '.ll-mute']) {
    await page.locator(selector).hover();
    for (const active of [false, true]) {
      if (active) await page.mouse.down();
      const colors = await page.locator(selector).evaluate(node => { const style = getComputedStyle(node); return {text: style.color, surface: style.backgroundColor}; });
      assert.ok(luminance(colors.surface) < 0.3, `${selector} ${active ? 'active' : 'hover'} avoids a bright surface`);
      assert.ok(contrast(colors.text, colors.surface) >= (selector === '.ll-save' ? 4.5 : 3), `${selector} ${active ? 'active' : 'hover'} stays readable`);
      if (active) await page.mouse.up();
    }
  }
});

test('all playback speed labels fit beside the native dropdown arrow', async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await readyLayout(page, {viewport: 390, frame: 358});
  const fits = await page.locator('select').evaluate(select => {
    const style = getComputedStyle(select);
    const text = document.createElement('span');
    text.style.cssText = 'position:absolute;white-space:nowrap';
    text.style.font = style.font;
    select.after(text);
    const available = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16;
    const fits = [...select.options].every(option => {
      text.textContent = option.textContent;
      return text.getBoundingClientRect().width <= available;
    });
    text.remove();
    return fits;
  });
  assert.equal(fits, true, 'include the multiplication sign in 1.25× without clipping');
});

for (const [viewport, frame] of [[800,730], [390,358], [320,288], [1200,290]]) {
  test(`editorial rail preserves usable controls in a ${frame}px article at ${viewport}px viewport`, async t => {
    const page = await browser.newPage(); t.after(() => page.close());
    await readyLayout(page, {viewport, frame});
    assert.equal(await page.locator('.ll-custom-controls').count(), 1, 'one unified custom transport');
    const layout = await page.evaluate(() => {
      const card = document.querySelector('.ll-narration');
      const rect = selector => card.querySelector(selector).getBoundingClientRect();
      const style = selector => getComputedStyle(card.querySelector(selector));
      const play = rect('.ll-play'), speed = rect('select'), mute = rect('.ll-mute'), seek = rect('.ll-seek'), save = rect('.ll-save'), help = rect('.ll-save-help'), credit = rect('.ll-credit');
      return {
        fits: card.scrollWidth <= card.clientWidth && document.body.scrollWidth <= innerWidth,
        cardHeight: card.getBoundingClientRect().height,
        headingSize: parseFloat(style('h2').fontSize),
        sameRow: [speed, mute, seek].every(r => r.top < play.bottom && r.bottom > play.top),
        seekWidth: seek.width,
        targets: ['.ll-play', '.ll-seek', 'select', '.ll-mute', '.ll-save', '.ll-credit a'].map(selector => rect(selector).height),
        saveBelow: save.top >= Math.max(play.bottom, speed.bottom, seek.bottom),
        helperBelow: help.top >= save.bottom,
        fullSave: Math.abs(save.width - rect('.ll-row').width) <= 1,
        creditAfterHelper: credit.top >= help.bottom,
        saveBackground: style('.ll-save').backgroundColor,
        saveBorder: style('.ll-save').borderTopStyle,
        saveBorderWidth: parseFloat(style('.ll-save').borderTopWidth),
        playBackground: style('.ll-play').backgroundColor,
        logoLoaded: card.querySelector('.ll-credit-logo').naturalWidth > 0,
        logoWidth: rect('.ll-credit-logo').width,
      };
    });
    assert.equal(layout.fits, true);
    assert.equal(layout.headingSize, 16, 'small sans-serif label retains article hierarchy');
    assert.equal(layout.sameRow, true, 'seek, speed and mute stay beside Play');
    assert.ok(layout.seekWidth >= 72, 'timeline remains usable in narrow columns');
    assert.ok(layout.targets.every(height => height >= 44));
    assert.equal(layout.saveBelow, true);
    assert.equal(layout.helperBelow, true);
    assert.equal(layout.saveBorder, 'solid');
    assert.ok(layout.saveBorderWidth >= 1);
    assert.equal(layout.saveBackground, 'rgb(255, 247, 239)', 'tinted outlined CTA looks pressable at rest');
    assert.equal(layout.playBackground, 'rgb(37, 94, 232)');
    assert.equal(layout.logoLoaded, true); assert.equal(layout.logoWidth, 24);
    if (frame <= 390) {
      assert.equal(layout.fullSave, true);
      assert.equal(layout.creditAfterHelper, true);
      assert.ok(layout.cardHeight <= 290, 'mobile rail remains compact without shrinking tap targets');
    }
    assert.equal(await page.locator('audio').getAttribute('preload'), 'none');
    assert.equal(await page.locator('audio').getAttribute('autoplay'), null);
    for (const selector of ['.ll-play', 'select', '.ll-mute', '.ll-save', '.ll-credit a']) {
      await page.locator(selector).focus();
      assert.equal(await page.locator(selector).evaluate(node => node === document.activeElement), true);
      assert.equal(await page.locator(selector).evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
    }
    await page.locator('.ll-seek').evaluate(node => { node.disabled = false; });
    await page.locator('.ll-seek').focus();
    assert.equal(await page.locator('.ll-seek').evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  });
}

for (const [viewport, frame] of [[320,288], [1200,290], [390,358]]) {
  test(`hour-long timings do not overlap each other or speed in a ${frame}px article`, async t => {
    const page = await browser.newPage(); t.after(() => page.close());
    await readyLayout(page, {viewport, frame});
    await page.locator('[data-elapsed],[data-duration]').evaluateAll(nodes => nodes.forEach(node => { node.textContent = '1:10:00'; }));
    const layout = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const elapsed = rect('[data-elapsed]'), duration = rect('[data-duration]'), timeline = rect('.ll-timeline'), speed = rect('select');
      const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return {
        timingsOverlap: intersects(elapsed, duration),
        timingsOverlapSpeed: [elapsed, duration].some(time => intersects(time, speed)),
        timingsStayInTimeline: [elapsed, duration].every(time => time.left >= timeline.left - 1 && time.right <= timeline.right + 1),
        durationRightAligned: Math.abs(duration.right - timeline.right) <= 1,
      };
    });
    assert.equal(layout.timingsOverlap, false, 'elapsed and total remain separately readable');
    assert.equal(layout.timingsOverlapSpeed, false, 'long timings never run underneath speed');
    assert.equal(layout.timingsStayInTimeline, true, 'timings fit their own rail even when the outer card has no overflow');
    assert.equal(layout.durationRightAligned, true);
  });
}

for (const width of [320,390,800]) test(`compact setting preserves all controls with less spacing at ${width}px`, async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await readyLayout(page, {viewport: width, frame: 730});
  const comfortable = await page.locator('.ll-narration').evaluate(node => node.getBoundingClientRect().height);
  await readyLayout(page, {viewport: width, frame: 730, compact: true});
  assert.ok(await page.locator('.ll-narration').evaluate(node => node.getBoundingClientRect().height) < comfortable);
  assert.equal(await page.locator('.ll-narration').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  for (const selector of ['.ll-play', '.ll-seek', 'select', '.ll-mute', '.ll-save', '.ll-credit a']) {
    assert.ok(await page.locator(selector).evaluate(node => node.getBoundingClientRect().height) >= 44);
  }
});

test('WordPress and generic distributions use the same canonical layout CSS', async () => {
  const [wordpress, generic] = await Promise.all([
    readFile(new URL('../../dist-fixtures/player.css', import.meta.url), 'utf8'),
    readFile(new URL('../../dist/v1.css', import.meta.url), 'utf8'),
  ]);
  const license = await readFile(new URL('../../LICENSE', import.meta.url), 'utf8');
  const licensedCss = '/*!\n' + license + '*/\n' + css;
  assert.equal(wordpress, licensedCss); assert.equal(generic, licensedCss);
});

for (const width of [320,390,800]) test(`podcast explanation follows only an available action at ${width}px`, async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await readyLayout(page, {viewport: width, frame: 730});
  assert.equal(await page.locator('.ll-save').textContent(), 'Listen later in your podcast app');
  assert.equal(await page.locator('.ll-save-help').textContent(), 'Save this article for later. No account needed.');
  await page.locator('.ll-save').evaluate(button => { button.hidden = true; });
  assert.equal(await page.locator('.ll-save-help').isVisible(), false);
  assert.equal(await page.locator('.ll-credit').isVisible(), true);
});

for (const width of [390,800]) test(`website podcast remains a separate accessible row at ${width}px`, async t => {
  const page = await browser.newPage(); t.after(() => page.close());
  await readyLayout(page, {viewport: width, frame: 730});
  await page.locator('.ll-podcast-subscribe').evaluate(node => { node.hidden = false; node.href = 'https://www.listenlater.net/publisher-podcasts/11111111-1111-1111-1111-111111111111'; });
  const layout = await page.evaluate(() => {
    const a = document.querySelector('.ll-podcast-subscribe').getBoundingClientRect();
    const save = document.querySelector('.ll-save').getBoundingClientRect();
    const root = document.querySelector('.ll-narration');
    return {height: a.height, below: a.top >= save.bottom, fits: root.scrollWidth <= root.clientWidth};
  });
  assert.ok(layout.height >= 44); assert.equal(layout.below, true); assert.equal(layout.fits, true);
  await page.locator('.ll-podcast-subscribe').focus();
  assert.equal(await page.locator('.ll-podcast-subscribe').evaluate(node => node === document.activeElement), true);
});
