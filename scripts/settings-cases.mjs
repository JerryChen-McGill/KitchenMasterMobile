import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkSettings({ cdp, value, click, waitFor, sleep, checks }) {
  const language = '#settings-language';
  const tutorial = '.settings-actions [data-action="tutorial"]';
  const restart = '.settings-actions [data-action="exit"]';
  const settingsVisible = "!!document.querySelector('.settings-open #modal:not([hidden])')";
  const guideVisible = "!document.querySelector('#tutorial-panel').hidden";
  const text = selector => value(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`);
  const switchState = selector => value(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-checked')`);
  const capture = async name => {
    const screenshot = await cdp('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
    writeFileSync(join(checks, name + '.png'), Buffer.from(screenshot.data, 'base64'));
  };
  const readRound = () => value(`(() => {
    const read = selector => document.querySelector(selector).textContent.trim();
    return {
      money: read('#money'), popularity: read('.reputation-value'), time: read('#time-left'),
      orders: [...document.querySelectorAll('[data-order]')].map(button => [button.dataset.order, button.getAttribute('aria-label')]),
      stoves: [...document.querySelectorAll('.stove')].map(button => button.getAttribute('aria-label')),
      inventory: [...document.querySelectorAll('.quantity-value')].map(number => number.textContent),
      deliveries: [...document.querySelectorAll('.delivery-countdown')].map(timer => [timer.closest('[data-ingredient]').dataset.ingredient, timer.textContent.trim()])
    };
  })()`);
  const openSettings = async () => {
    await click('#settings');
    await waitFor(settingsVisible, 'settings opens');
  };
  const checkHeader = async name => {
    const geometry = await value(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const contains = (outer, inner) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
      const frame = rect('#frame');
      const bar = rect('.topbar');
      const controls = [...document.querySelectorAll('.topbar button')];
      const readouts = [...document.querySelectorAll('.hud-readouts .stat')];
      const logo = document.querySelector('#header-brand');
      const targetAtCenter = element => {
        const r = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      };
      return {
        fits: contains(frame, bar) && contains(frame, rect('.supply-section')),
        logo: logo.complete && logo.naturalWidth > 0 && logo.getAttribute('src').endsWith('kitchen-master-header-logo.png') && contains(bar, logo.getBoundingClientRect()),
        controls: controls.map(control => control.id).join(',') === 'pause,settings' && controls.every(targetAtCenter),
        staticReadouts: readouts.length === 3 && readouts.every(element => element.tagName === 'DIV' && element.getAttribute('role') !== 'button' && !element.hasAttribute('tabindex') && getComputedStyle(element).cursor === 'default'),
        numbersFit: ['.money-value','.reputation-value','#time-left'].every((selector, index) => {
          const field = rect(selector);
          const cell = readouts[index].getBoundingClientRect();
          return contains(cell, field) && readouts[index].firstElementChild.getBoundingClientRect().right <= field.left + 1;
        }),
        distinctStyles: getComputedStyle(controls[0]).backgroundImage === getComputedStyle(controls[1]).backgroundImage && getComputedStyle(controls[0]).backgroundImage !== getComputedStyle(document.querySelector('.hud-readouts')).backgroundImage
      };
    })()`);
    for (const [key, passed] of Object.entries(geometry)) assert.ok(passed, `${name}: ${key}`);
  };
  const checkLayout = async name => {
    await sleep(240);
    const geometry = await value(`(() => {
      const getRect = selector => document.querySelector(selector).getBoundingClientRect();
      const rects = selector => Array.from(document.querySelectorAll(selector), button => button.getBoundingClientRect());
      const modal = getRect('#modal');
      const frame = getRect('#frame');
      const [language, music, sound] = rects('.settings-preferences button');
      const [guide, restart] = rects('.settings-actions button');
      const controls = [...document.querySelectorAll('.settings-list button'), document.querySelector('#close-modal')];
      const title = document.querySelector('#modal-title');
      const titleText = document.createRange();
      titleText.selectNode(title.lastChild);
      const hitsOwnCenter = button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      };
      return {
        fits: modal.left >= frame.left - 1 && modal.right <= frame.right + 1 && modal.top >= frame.top - 1 && modal.bottom <= frame.bottom + 1,
        separatedRows: music.top > language.bottom + 4 && sound.top > music.bottom + 4,
        pairedActions: Math.abs(guide.top - restart.top) < 1 && guide.right < restart.left - 4 && guide.top > sound.bottom + 4,
        oneLineTitle: titleText.getClientRects().length === 1 && titleText.getBoundingClientRect().right < title.getBoundingClientRect().right,
        noClipping: [...document.querySelectorAll('.settings-copy')].every(label => label.scrollWidth <= label.clientWidth + 1),
        reachable: controls.every(hitsOwnCenter)
      };
    })()`);
    for (const [key, passed] of Object.entries(geometry)) assert.ok(passed, `${name}: ${key}`);
  };

  const homeGap = await value(`(() => {
    const record = document.querySelector('.home-record').getBoundingClientRect();
    const leaderboard = document.querySelector('#home-leaderboard').getBoundingClientRect();
    const start = document.querySelector('#home-start').getBoundingClientRect();
    return leaderboard.top - record.bottom - (start.top - leaderboard.bottom);
  })()`);
  assert.ok(Math.abs(homeGap) < 1, 'Both cover gaps use the same spacing');
  assert.match(await value("getComputedStyle(document.querySelector('.homepage')).backgroundImage"), /home-cover-refresh\.png/);
  await capture('home-375x812');
  await click('#home-start');
  await waitFor(guideVisible, 'opening tutorial');
  await click('[data-action="close-tutorial"]');
  await waitFor(`!(${guideVisible})`, 'formal game');
  const initialMoney = await text('#money');
  assert.equal(initialMoney, '100');

  await waitFor("document.querySelector('#header-brand').naturalWidth > 0", 'cropped header logo loads');
  await checkHeader('header on phone');
  await capture('header-375x812');
  for (const [width, height] of [[320,568],[1440,900],[375,812]]) {
    await cdp('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width < 768});
    await sleep(200);
    await checkHeader(`header ${width}x${height}`);
  }
  for (const selector of ['.money', '.reputation', '#timer']) await click(selector);
  assert.equal(await value(settingsVisible), false);
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'false');
  await click('#pause');
  const paused = await text('#time-left');
  await sleep(1100);
  assert.equal(await text('#time-left'), paused);
  await click('#pause');
  await waitFor(`document.querySelector('#time-left').textContent !== ${JSON.stringify(paused)}`, 'countdown resumes');

  await click('#menu');
  await sleep(300);
  assert.equal(await value("document.querySelectorAll('.menu-card').length"), 6);
  assert.equal(await value(`Array.from(document.querySelectorAll('.menu-card')).every(card => {
    const button = card.querySelector('button').getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    return button.bottom <= bounds.bottom + 1;
  })`), true);
  await click('.menu-management [data-action="request-take-down"]');
  await click('#modal [data-action="confirm-take-down"]');
  await waitFor("document.querySelector('.reputation-value').textContent === '75 / 75'", 'popularity and cap update');
  if (await value("document.querySelector('#menu').getAttribute('aria-expanded') === 'true'")) await click('#menu');
  await sleep(900);
  await checkHeader('header with popularity cap');

  await openSettings();
  assert.equal(await text('#modal-title'), '游戏设置');
  assert.equal(await text(language), '语言：中文');
  assert.equal(await text(tutorial), '游戏教程');
  assert.equal(await text(restart), '重新开始');
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'true');
  await checkLayout('Chinese phone');
  await capture('settings-zh-375x812');

  for (const [action, label] of [['bgm', '背景音乐'], ['sound', '音效']]) {
    const selector = `.settings-preferences [data-action="${action}"]`;
    const initial = await switchState(selector);
    assert.ok(['true', 'false'].includes(initial));
    await click(selector);
    assert.equal(await switchState(selector), initial === 'true' ? 'false' : 'true');
    assert.equal(await text(selector), `${label}：${initial === 'true' ? '已关闭' : '已开启'}`);
    await click(selector);
    assert.equal(await switchState(selector), initial);
  }

  await click(language);
  assert.equal(await value('document.documentElement.lang'), 'en');
  assert.equal(await text(language), 'Language：English');
  await checkLayout('English phone');
  await capture('settings-en-375x812');
  await cdp('Emulation.setDeviceMetricsOverride', {width:320, height:568, deviceScaleFactor:1, mobile:true});
  await checkLayout('English small phone');
  await cdp('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
  await checkLayout('English desktop');
  await click(language);
  assert.equal(await text(language), '语言：中文');

  await click(tutorial);
  assert.equal(await text('#modal-title'), '查看游戏教程？');
  assert.equal(await value(guideVisible), false);
  const beforeCancel = await readRound();
  await sleep(1100);
  assert.deepEqual(await readRound(), beforeCancel, 'The confirmation freezes the live shift');
  await click('#modal [data-action="close"]');
  assert.deepEqual(await readRound(), beforeCancel, 'Continuing keeps the live shift');
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'false');

  await cdp('Emulation.setDeviceMetricsOverride', {width:375, height:812, deviceScaleFactor:1, mobile:true});
  await click('[data-buy="rice"]');
  assert.equal(await text('#money'), '97');
  await click('.order-bubble:not(:disabled)');
  await waitFor("document.querySelector('.stove.is-cooking')", 'live order cooking');
  await openSettings();
  await click(tutorial);
  const beforeReplay = await readRound();
  assert.ok(beforeReplay.deliveries.length > 0);
  assert.equal(beforeReplay.popularity, '75 / 75');
  await capture('tutorial-confirm-375x812');
  await click('[data-action="begin-tutorial-replay"]');
  await waitFor(guideVisible, 'replay tutorial');
  assert.equal(await text('#money'), initialMoney);
  await click('[data-action="skip-tutorial"]');
  await click('[data-buy="egg"]');
  assert.notEqual(await text('#money'), initialMoney);
  await click('[data-action="close-tutorial"]');
  await waitFor(`!(${guideVisible})`, 'close replay');
  assert.deepEqual(await readRound(), beforeReplay, 'Closing replay restores all live values');

  await click('#pause');
  await openSettings();
  await click(tutorial);
  const manuallyPausedRound = await readRound();
  await click('[data-action="begin-tutorial-replay"]');
  for (let step = 0; step < 7; step++) {
    await click('#tutorial-panel [data-action="skip-tutorial"], #tutorial-panel [data-action="next-tutorial"]');
  }
  assert.equal(await text('#tutorial-panel [data-action="next-tutorial"]'), '继续游戏');
  await click('#tutorial-panel [data-action="next-tutorial"]');
  assert.deepEqual(await readRound(), manuallyPausedRound, 'Completing replay restores the live shift');
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'true');
  await click('#pause');

  await openSettings();
  await click(restart);
  assert.equal(await text('#modal-title'), '确认重新开始？');
  const beforeRestart = await readRound();
  await capture('restart-confirm-375x812');
  await click('#modal [data-action="close"]');
  assert.deepEqual(await readRound(), beforeRestart);
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'false');

  await openSettings();
  await click(restart);
  await click('#modal [data-action="start"]');
  assert.equal(await text('#money'), initialMoney);
  assert.equal(await value(guideVisible), false);

  await openSettings();
  await click('#close-modal');
  assert.equal(await value(settingsVisible), false);
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'false');
  console.log('PASS: cover spacing, integer balance, settings controls, restart confirmation, and full live state restoration after replay close or completion');
}
