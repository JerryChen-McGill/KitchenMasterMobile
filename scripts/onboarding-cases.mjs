import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkOnboarding({ cdp, value, click, waitFor, sleep, checks }) {
  const panel = '#tutorial-panel:not([hidden])';
  const forward = '#tutorial-panel [data-action="next-tutorial"]';
  const skip = '#tutorial-panel [data-action="skip-tutorial"]';
  const close = '#tutorial-panel [data-action="close-tutorial"]';
  const text = selector => value('document.querySelector(' + JSON.stringify(selector) + ')?.textContent.trim()');
  const exists = selector => value('!!document.querySelector(' + JSON.stringify(selector) + ')');
  const waitTask = async number => {
    await waitFor(
      'document.querySelector("#tutorial-panel:not([hidden]) .tutorial-step-number")?.textContent === ' + JSON.stringify(number + '/6'),
      'tutorial task ' + number
    );
    if (number > 1) assert.match(await text('.tutorial-heading-label'), /^(任务|Task)$/);
  };
  const capture = async name => {
    const shot = await cdp('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
    writeFileSync(join(checks, name + '.png'), Buffer.from(shot.data, 'base64'));
  };
  const tap = async selector => {
    const point = await value(`(() => {
      const selector = ${JSON.stringify(selector)};
      return Array.from(document.querySelectorAll(selector)).map(el => {
        const rect = el.getBoundingClientRect();
        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
      }).find(({x, y}) => document.elementFromPoint(x, y)?.closest(selector));
    })()`);
    assert.ok(point, 'Control must be reachable: ' + selector);
    await cdp('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, ...point});
    await cdp('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, ...point});
    await sleep(100);
  };
  const measure = async (stage, next) => {
    const result = await value(`(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const bounds = rect('#tutorial-panel');
      const frame = rect('#frame');
      const hole = rect('#tutorial-spotlight');
      const box = rect('.tutorial-task-card');
      const footer = rect('.tutorial-task-actions');
      const button = rect('.tutorial-task-actions button');
      const heading = document.querySelector('.tutorial-panel-heading');
      const gameModal = document.getElementById('modal');
      const modal = gameModal.getBoundingClientRect();
      return {
        fits: bounds.left >= frame.left - 1 && bounds.right <= frame.right + 1 &&
          bounds.top >= frame.top - 1 && bounds.bottom <= frame.bottom + 1,
        titleFits: heading.scrollWidth <= heading.clientWidth + 1,
        avoidsTarget: bounds.bottom <= hole.top + 1 || bounds.top >= hole.bottom - 1,
        separateModal: gameModal.hidden || bounds.bottom <= modal.top + 1 || bounds.top >= modal.bottom - 1,
        actionBelow: footer.top > box.bottom,
        actionAtEdge: Math.abs(${next ? 'button.right - footer.right' : 'button.left - footer.left'}) < 1
      };
    })()`);
    for (const [key, passed] of Object.entries(result)) assert.ok(passed, stage + ': ' + key);
    return {stage, ...result};
  };

  await click('#home-start');
  await waitTask(1);
  const initialMoney = await text('#money');
  const initialInventory = await value("Array.from(document.querySelectorAll('.quantity-value'), node => node.textContent)");
  const results = [await measure('order instruction', false)];
  assert.match(await text('.tutorial-heading-label'), /^新手教程（不影响开局）/);
  assert.equal(await exists(forward), false);
  await capture('tutorial-step-1-375x812');

  await tap('.order-bubble:not(:disabled)');
  await waitFor("document.querySelector('.stove.is-cooking') && document.querySelector('.tutorial-task-title.is-success')", 'order starts cooking');
  assert.equal(await text('.tutorial-step-number'), '1/6');
  assert.equal(await text('.tutorial-heading-label'), '任务');
  assert.equal(await exists(skip), false);
  results.push(await measure('order complete', true));
  await tap(forward);

  await waitTask(2);
  assert.equal(await text('.tutorial-purchase-progress'), '0/3');
  await tap('[data-buy="rice"]');
  await tap('[data-buy="rice"]');
  assert.equal(await text('.tutorial-purchase-progress'), '1/3');
  assert.equal(await exists('[data-ingredient="rice"] .delivery-countdown'), true);
  await tap('[data-buy="egg"]');
  assert.equal(await text('.tutorial-purchase-progress'), '2/3');
  await tap('[data-buy="peanut"]');
  assert.ok(Number(await text('#money')) < Number(initialMoney));
  assert.equal(await exists(forward), true);
  await tap(forward);

  await waitTask(3);
  await tap('#menu');
  await sleep(300);
  assert.equal(await value("document.querySelectorAll('.menu-sheet .menu-card').length"), 6);
  results.push(await measure('six dishes', true));
  await tap(forward);

  await waitTask(4);
  await tap('.stove:not(.is-locked):not(.is-cooking):not(.is-done)');
  await sleep(200);
  assert.equal(await value("document.querySelectorAll('#modal .station-cookware-grid .station-card').length"), 3);
  results.push(await measure('cookware panel', true));
  await capture('tutorial-step-4-375x812');
  await tap(forward);

  for (const description of ['经营目标是赚取更多资金', '人气过低会减少订单']) {
    assert.equal(await text('.tutorial-task-title'), description);
    assert.match(await text('.tutorial-heading-label'), /说明$/);
    assert.equal(await exists('.tutorial-step-number'), false);
    assert.equal(await exists(skip), false);
    assert.equal(await exists('.money[role="button"], .reputation[role="button"]'), false);
    results.push(await measure(description, true));
    await tap(forward);
  }

  await waitTask(5);
  assert.equal(await text('.tutorial-task-title'), '点这里可暂停游戏');
  await tap('#pause');
  const pausedTime = await text('#time-left');
  await sleep(1100);
  assert.equal(await text('#time-left'), pausedTime);
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'true');
  await tap(forward);

  await waitTask(6);
  assert.equal(await text('.tutorial-task-title'), '可在设置里回看新手教程');
  assert.equal(await value("document.querySelector('#tutorial-spotlight').dataset.target"), '#settings');
  assert.equal(await value("document.querySelector('#modal').hidden"), true);
  assert.equal(await exists(skip), false);
  assert.equal(await text(forward), '开始游戏');
  results.push(await measure('start from final task', true));
  await tap('#settings');
  assert.equal(await value("document.querySelector('#modal').hidden"), true);
  await tap(forward);

  await waitFor("document.querySelector('#tutorial-panel').hidden && document.querySelector('#tutorial-highlight').hidden", 'practice ends');
  assert.equal(await text('#money'), initialMoney);
  assert.deepEqual(await value("Array.from(document.querySelectorAll('.quantity-value'), node => node.textContent)"), initialInventory);
  assert.equal(await exists('.stove.is-cooking, .delivery-countdown'), false);
  assert.equal(await value("document.querySelector('#pause').getAttribute('aria-pressed')"), 'false');

  await click('#settings');
  await click('#modal [data-action="tutorial"]');
  await click('[data-action="begin-tutorial-replay"]');
  await waitTask(1);
  for (const [width, height] of [[320,568],[768,1024],[1440,900]]) {
    await cdp('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width < 768});
    await sleep(200);
    results.push(await measure(width + 'x' + height, false));
  }
  await tap(skip);
  await waitTask(2);
  await tap(close);
  assert.equal(await exists(panel), false);

  await cdp('Emulation.setDeviceMetricsOverride', {width:375, height:812, deviceScaleFactor:1, mobile:true});
  await click('#settings');
  await click('#settings-language');
  await click('#modal [data-action="tutorial"]');
  await click('[data-action="begin-tutorial-replay"]');
  await waitTask(1);
  assert.match(await text('.tutorial-heading-label'), /^Tutorial/);
  results.push(await measure('English heading', false));
  for (let task = 1; task <= 4; task++) {
    await waitTask(task);
    await tap(skip);
  }
  assert.match(await text('.tutorial-heading-label'), /Info$/);
  assert.equal(await exists('.tutorial-step-number'), false);
  await cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await cdp('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  assert.equal(await exists(panel), false);
  writeFileSync(join(checks, 'onboarding-results.json'), JSON.stringify({tasks:6, informationPages:2, layout:results}, null, 2));
  console.log('PASS: six tasks, two information pages, settings spotlight, Start Game, practice reset, skip, close, English and responsive layout');
}
