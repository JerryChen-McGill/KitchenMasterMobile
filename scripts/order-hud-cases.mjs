import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export async function checkOrderHud({cdp,value,waitFor,sleep,checks}) {
 await waitFor("Array.from(document.querySelectorAll('.customer-art')).every(img=>img.complete&&img.naturalWidth)",'fixture images');
 const capture=async name=>writeFileSync(join(checks,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
 assert.equal(await value("document.querySelectorAll('.hud-increase,.hud-decrease').length"),0,'No animation on initial draw');
 assert.deepEqual(await value("Array.from(document.querySelectorAll('.order-status-label')).map(el=>el.textContent)"),['烹饪','制作中','上菜','烹饪']);
 assert.deepEqual(await value("Array.from(document.querySelectorAll('.order-bubble')).map(el=>Boolean(el.querySelector('.order-price')))"),[true,false,false,true],'Prices appear only before cooking');
 assert.equal(await value("getComputedStyle(document.querySelector('.order-status-label')).fontSize"),await value("getComputedStyle(document.querySelector('.order-price')).fontSize"),'Action and price share a font size');
 const layouts=[];
 for(const [width,height] of [[375,812],[320,568],[768,1024],[940,1526],[1440,900]]) {
  await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});await sleep(100);
  const layout=await value(`(()=>{
   const frame=document.getElementById('frame').getBoundingClientRect(),scale=frame.width/940;
   const menu=document.getElementById('menu').getBoundingClientRect();
   const badges=Array.from(document.querySelectorAll('.order-status')).map(el=>{const r=el.getBoundingClientRect(),card=el.closest('.order-bubble').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,size:parseFloat(getComputedStyle(el).fontSize)*scale,gap:(card.top-r.bottom)/scale,clear:el.scrollWidth<=el.clientWidth+1};});
   const heads=Array.from(document.querySelectorAll('.customer')).every(el=>el.querySelector('.customer-art').getBoundingClientRect().top>=el.querySelector('.order-bubble').getBoundingClientRect().bottom);
   return {width:innerWidth,height:innerHeight,badges,fit:badges.every(r=>r.left>=frame.left-.5&&r.right<=frame.right+.5&&r.clear&&r.gap>=8),menuClear:badges[3].top>=menu.bottom,heads};
  })()`);
  assert.ok(layout.fit&&layout.heads&&layout.menuClear,JSON.stringify(layout));
  if(width<=375)assert.ok(layout.badges.every(b=>b.size>=10));
  layouts.push(layout);await capture('orders-badges-'+width+'x'+height);
 }
 await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
 await value("orderUiPreview.setLanguage('en')");
 assert.ok(await value("Array.from(document.querySelectorAll('.order-status')).every(el=>el.scrollWidth<=el.clientWidth+1)"));
 await capture('orders-badges-en-375x812');await value("orderUiPreview.setLanguage('zh')");
 const base=await value("(()=>{const r=document.querySelector('.money').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()");
 const checkPulse=async(money,popularity,selector,kind)=>{
  await value(`orderUiPreview.setStats(${money},${popularity})`);
  assert.equal(await value(`document.querySelector(${JSON.stringify(selector)}).classList.contains('hud-${kind}')`),true);
  await sleep(80);
  const transform=await value(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).transform`);
  assert.ok(transform!=='none'&&!transform.startsWith('matrix(1, 0, 0, 1,'),transform);
  assert.deepEqual(await value("(()=>{const r=document.querySelector('.money').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()"),base,'Number transform must not move the stat box');
  await sleep(520);
  assert.equal(await value("document.querySelectorAll('.hud-increase,.hud-decrease').length"),0);
 };
 await checkPulse(160,91,'#money','increase');await checkPulse(153,91,'#money','decrease');
 await checkPulse(153,94,'.reputation > span','increase');await checkPulse(153,88,'.reputation > span','decrease');
 await value('orderUiPreview.setStats(151,88);orderUiPreview.setStats(149,88);orderUiPreview.setStats(147,88)');
 assert.equal(await value("document.getElementById('money').textContent"),'147.0');
 assert.equal(await value("document.getElementById('money').getAnimations().length"),1,'Rapid updates replace the active pulse');
 await sleep(550);await value('orderUiPreview.tick()');
 assert.equal(await value("document.querySelectorAll('.hud-increase,.hud-decrease').length"),0,'Timer updates must not trigger pulses');
 await value('orderUiPreview.setStats(144,88);orderUiPreview.restart()');
 assert.equal(await value("document.querySelectorAll('.hud-increase,.hud-decrease').length"),0,'New rounds must not look like a transaction');
 await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await value('orderUiPreview.setStats(120,96)');await sleep(80);
 const reduced=await value("({money:getComputedStyle(document.getElementById('money')).transform,pop:getComputedStyle(document.querySelector('.reputation > span')).transform,duration:getComputedStyle(document.getElementById('money')).animationDuration,name:getComputedStyle(document.getElementById('money')).animationName})");
 assert.equal(reduced.money,'none');assert.equal(reduced.pop,'none');assert.equal(reduced.duration,'0.48s');assert.equal(reduced.name,'hud-increase-color');
 await sleep(550);assert.equal(await value("document.querySelectorAll('.hud-increase,.hud-decrease').length"),0);
 writeFileSync(join(checks,'order-hud-results.json'),JSON.stringify({layouts,chineseAndEnglish:true,moneyIncreaseDecrease:true,popularityIncreaseDecrease:true,layoutStable:true,noPulseOnTimerOrRestart:true,rapidUpdatesReplace:true,reduced},null,2));
 console.log('PASS large rounded order states at five sizes, English, money/popularity increase and decrease, stable layout, rapid updates and reduced-motion highlight');
}
