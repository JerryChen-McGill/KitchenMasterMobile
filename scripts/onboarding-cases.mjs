import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkOnboarding({ cdp, value, click, waitFor, sleep, checks }) {
  const capture = async name => {
    const shot = await cdp('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
    writeFileSync(join(checks, name+'.png'), Buffer.from(shot.data, 'base64'));
  };
  const welcome = await value(`(() => {
    const scale=document.getElementById('game').getBoundingClientRect().width/940;
    const button=document.getElementById('home-start');
    return {title:parseFloat(getComputedStyle(document.getElementById('home-title')).fontSize)*scale,
      copy:parseFloat(getComputedStyle(document.getElementById('home-best-label')).fontSize)*scale,
      buttonHeight:button.getBoundingClientRect().height,
      overflow:document.getElementById('homepage').scrollHeight>document.getElementById('homepage').clientHeight};
  })()`);
  assert.ok(welcome.title >= 40 && welcome.copy >= 15 && welcome.buttonHeight >= 44, JSON.stringify(welcome));
  assert.equal(welcome.overflow, false);
  await sleep(300); await capture('home-375x812');
  await click('#home-start');
  assert.equal(await value("document.querySelector('.welcome-open')===null"),true);
  const regions = ['.order-bubble, .patience', '[data-tutorial="supplies"]', '[data-tutorial="recipes"]', '[data-tutorial="stoves"]', '.money, .reputation', '#timer, #pause'];
  const results=[];
  for(let step=0;step<6;step++) {
    await waitFor(`document.querySelector('.tutorial-step-count')?.textContent.trim()==='${step+1} / 6'`, 'tutorial step '+(step+1));
    await sleep(300);
    const geometry = await value(`(() => {
      const layer=document.getElementById('tutorial-highlight');
      const hole=document.getElementById('tutorial-spotlight').getBoundingClientRect();
      const card=document.getElementById('modal').getBoundingClientRect();
      const frame=document.getElementById('frame').getBoundingClientRect();
      const targets=Array.from(document.querySelectorAll(${JSON.stringify(regions[step])}));
      return {highlightVisible:!layer.hidden,
        containsTargets:targets.length>0&&targets.every(el=>{const r=el.getBoundingClientRect();return r.left>=hole.left-.5&&r.right<=hole.right+.5&&r.top>=hole.top-.5&&r.bottom<=hole.bottom+.5}),
        avoidsTarget:card.bottom<=hole.top+.5||card.top>=hole.bottom-.5,
        cardFits:card.left>=frame.left-.5&&card.right<=frame.right+.5&&card.top>=frame.top-.5&&card.bottom<=frame.bottom+.5,
        paused:document.getElementById('pause').getAttribute('aria-pressed')==='true',
        noRibbon:document.getElementById('pause-ribbon').hidden,
        target:document.getElementById('tutorial-spotlight').dataset.target,
        text:document.getElementById('tutorial-description').textContent};
    })()`);
    assert.equal(geometry.highlightVisible,true); assert.equal(geometry.containsTargets,true,JSON.stringify(geometry));
    assert.equal(geometry.avoidsTarget,true,JSON.stringify(geometry)); assert.equal(geometry.cardFits,true,JSON.stringify(geometry));
    assert.equal(geometry.paused,true); assert.equal(geometry.noRibbon,true);
    if(step===4) assert.ok(geometry.text.includes('人气过低会导致订单减少'));
    if(step===0) {
      const time=await value("document.getElementById('time-left').textContent");
      await sleep(1100); assert.equal(await value("document.getElementById('time-left').textContent"),time);
    }
    await capture('tutorial-step-'+(step+1)+'-375x812');
    results.push({step:step+1,...geometry});
    await click('[data-action=next-tutorial]');
  }
  await waitFor("!document.getElementById('overlay').classList.contains('open')",'finish tutorial');
  assert.equal(await value("document.getElementById('tutorial-highlight').hidden"),true);
  assert.equal(await value("document.getElementById('pause').getAttribute('aria-pressed')"),'false');
  await click('#settings'); await click('[data-action=tutorial]');
  await waitFor("document.querySelector('.tutorial-step-count')?.textContent.trim()==='1 / 6'",'replay guide');
  for(const [width,height] of [[320,800],[940,1526]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await sleep(200);
    assert.equal(await value(`(() => {
      const h=document.getElementById('tutorial-spotlight').getBoundingClientRect(),m=document.getElementById('modal').getBoundingClientRect();
      return Array.from(document.querySelectorAll('.order-bubble')).every(el=>{const r=el.getBoundingClientRect();return r.left>=h.left-.5&&r.right<=h.right+.5&&r.top>=h.top-.5&&r.bottom<=h.bottom+.5})&&(m.top>=h.bottom-.5||m.bottom<=h.top+.5)&&m.bottom<=innerHeight+.5;
    })()`),true);
    await capture('tutorial-resize-'+width+'x'+height);
  }
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await waitFor("document.getElementById('tutorial-highlight').hidden",'escape closes guide');
  assert.equal(await value("Array.from(document.getElementById('game').children).filter(el=>el.id!=='overlay').every(el=>!el.inert)"),true);
  await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await click('#settings'); await click('[data-action=language]'); await click('[data-action=tutorial]');
  for(let step=0;step<6;step++) {
    await waitFor(`document.querySelector('.tutorial-step-count')?.textContent.trim()==='${step+1} / 6'`,'English step '+(step+1));
    assert.equal(await value(`(() => {
      const h=document.getElementById('tutorial-spotlight').getBoundingClientRect(),m=document.getElementById('modal').getBoundingClientRect();
      const f=document.getElementById('frame').getBoundingClientRect();
      return (m.top>=h.bottom-.5||m.bottom<=h.top+.5)&&m.top>=f.top-.5&&m.bottom<=f.bottom+.5;
    })()`),true);
    if(step===4) { await sleep(300); await capture('tutorial-english-step-5-375x812'); }
    await click('[data-action=next-tutorial]');
  }
  assert.equal(await value("document.getElementById('tutorial-highlight').hidden"),true);
  writeFileSync(join(checks,'onboarding-results.json'),JSON.stringify({welcome,steps:results,resize:['320x800','940x1526'],escapeCloses:true,englishSteps:6},null,2));
  console.log('PASS enlarged welcome, six Chinese/English spotlights, unobscured targets, paused time, completion, resize and Escape');
}
