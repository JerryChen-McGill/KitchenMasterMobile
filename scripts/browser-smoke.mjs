import { checkSounds } from './sound-cases.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkOnboarding } from './onboarding-cases.mjs';
import { checkSettings } from './settings-cases.mjs';
import { checkEnding } from './ending-cases.mjs';
import { checkHome, installHomeFixture } from './home-cases.mjs';
import {checkLeaderboard} from './leaderboard-cases.mjs';
import {checkAppearance} from './appearance-cases.mjs';
import {checkOrderHud} from './order-hud-cases.mjs';

const root = resolve(process.env.KITCHEN_TEST_BUILD || 'dist');
const checks = resolve('checks');
mkdirSync(checks, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'kitchen-live-check-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--autoplay-policy=no-user-gesture-required', '--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', ...(process.argv.includes('--leaderboard')?[]:['--hide-scrollbars']), '--disable-background-networking', '--disable-extensions', '--allow-file-access-from-files',
  '--force-device-scale-factor=1', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let chromeStderr = '';
chrome.stderr.on('data', chunk => { chromeStderr += chunk.toString(); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const done = new Promise(resolve => chrome.once('exit', resolve));
let ws, seq = 0, sessionId;
const pending = new Map(), errors = [];
const send = (method, params = {}, session) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, sessionId: session }));
});
try {
  for (let i = 0; i < 100 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await sleep(100);
  if (!existsSync(join(profile, 'DevToolsActivePort'))) throw new Error(`Chrome debugging port missing (exit ${chrome.exitCode}): ${chromeStderr.slice(-1000)}`);
  const [port, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n');
  ws = new WebSocket('ws://127.0.0.1:' + port.trim() + path.trim());
  await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if(process.argv.includes('--video')&&message.method==='Runtime.consoleAPICalled'&&message.params.type==='warning')console.log(message.params.args.map(arg=>arg.description||arg.value));
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    const waiting = pending.get(message.id);
    if (waiting) { pending.delete(message.id); message.error ? waiting.reject(message.error) : waiting.resolve(message.result); }
  });
  const target = await send('Target.createTarget', { url: 'about:blank' });
  sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  const cdp = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const click = async selector => {
    const clicked = await evaluate(`(() => {
      const target=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&!el.closest('[inert]'));
      if(!target)return false;target.click();return true;
    })()`);
    assert.equal(clicked, true);
    await sleep(100);
  };
  const value = expression => evaluate(expression);
  const waitFor = async (expression, label, attempts = 80) => {
    for (let i = 0; i < attempts; i++) { if (await value(expression)) return; await sleep(100); }
    throw new Error(`Timed out: ${label}`);
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  const homeFixture = process.argv.includes('--home') ? await installHomeFixture(cdp) : null;
  await cdp('Page.navigate', { url: pathToFileURL(process.argv.includes('--order-ui')?resolve('checks/order-ui-preview.html'):join(root, 'index.html')).href });
  await waitFor(process.argv.includes('--order-ui')?"window.orderUiPreview":"document.querySelector('#homepage:not([hidden])') && !document.querySelector('#home-start').disabled", 'startup');
  assert.equal(await value("document.querySelectorAll('.ingredient-card').length"), 10);
  assert.equal(await value("document.querySelectorAll('.stove').length"), 4);
  assert.equal(await value("document.documentElement.scrollWidth <= innerWidth"), true);
  if (process.argv.includes('--order-ui')) {
    await checkOrderHud({cdp,value,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--appearance')) {
    await checkAppearance({cdp,value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--leaderboard')) {
    await checkLeaderboard({cdp,value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--home')) {
    await checkHome({cdp,value,click,waitFor,sleep,checks,fixtureId:homeFixture});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--sounds')) {
    await checkSounds({value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--onboarding')) {
    await checkOnboarding({cdp,value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--settings')) {
    await checkSettings({cdp,value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else if (process.argv.includes('--ending')) {
    await checkEnding({cdp,value,click,waitFor,sleep,checks});
    assert.deepEqual(errors,[]);
  } else {
  const videoTest = process.argv.includes('--video');
  if (videoTest) await evaluate(`{
    const interval = window.setInterval;
    // Keep the opening 20 seconds real-time; fast-forward only after capture.
    let next=0;
    window.setInterval = (fn,ms,...args) => ms!==1000 ? interval(fn,ms,...args) : interval(()=>{
      const [m,s]=document.querySelector('#time-left').textContent.split(':').map(Number);
      const left=m*60+s;
      if(performance.now()<next) return;
      next=performance.now()+(window.recordingEvents.filter(event=>event.name==='stop').length>=window.captureTargetStops ? 0 : 995);
      fn(...args);
    },10);
    const startSource = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) {
      if (this.loop) window.musicSeconds = this.buffer.duration;
      return startSource.apply(this,args);
    };
    window.recordingEvents=[];
    window.captureTargetStops=2;
    for(const name of ['start','pause','resume','stop']) {
      const original=MediaRecorder.prototype[name];
      MediaRecorder.prototype[name]=function(...args){
        if(name==='start') {
          window.rawChunks=[];
          this.addEventListener('dataavailable',event=>{if(event.data.size)rawChunks.push(event.data)});
          this.addEventListener('stop',()=>{const reader=new FileReader();reader.onload=()=>window.rawClip=reader.result;reader.readAsDataURL(new Blob(rawChunks,{type:'video/mp4'}));});
        }
        recordingEvents.push({name,time:performance.now(),left:document.getElementById('time-left').textContent});
        return original.apply(this,args);
      };
    }
    // Reproduce the container's blob-media restriction during application work.
    window.mediaSourceDescriptor=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
    Object.defineProperty(HTMLMediaElement.prototype,'src',{...mediaSourceDescriptor,set(value){
      if(String(value).startsWith('blob:'))throw new Error('Mini-tool CSP blocks blob media');
      mediaSourceDescriptor.set.call(this,value);
    }});
    window.saves=0;
    window.xhs={launchOptions:{miniToolEnv:{buildVersion:9560000}},miniTool:{
      writeTempFile: async ({data}) => { window.clip=data; return {filePath:'xhsfile://tmp/test.mp4'} },
      saveMediaToPhotosAlbum: async ({items}) => {
        if(items[0].type!=='video' || items[0].filePath!=='xhsfile://tmp/test.mp4') throw {errCode:10001,errMsg:'invalid parameter'};
        window.saves++; return {results:[{errCode:0}]} },
      postNote: async note => { window.note=note }
    }};
  }`);
  await click('[data-action=start]');
  await waitFor("document.querySelector('#modal-title')?.textContent.includes('先看顾客')", 'tutorial');
  if(videoTest){await sleep(600);assert.deepEqual(await value('recordingEvents'),[],'The tutorial must never be recorded');}
  await click('#modal-content [data-action=close]');
  await waitFor("!document.querySelector('#overlay').classList.contains('open')", 'game');
  assert.equal(await value("document.querySelectorAll('.order-bubble').length"), 4);
  assert.equal(await value("new Set(Array.from(document.querySelectorAll('.customer-art')).map(img => img.src)).size"), 4);
  assert.equal(await value("document.getElementById('customers').scrollWidth <= document.getElementById('customers').clientWidth"), true);
  if (videoTest) {
    await waitFor("recordingEvents.some(event=>event.name==='start')",'recording at opening');
    assert.equal(await value("recordingEvents[0].left"),'8:00');
    await waitFor("document.querySelector('#time-left').textContent==='7:58'", 'recording window',50);
    await click('#menu');
    await sleep(2200);
    await click('#close-modal');
    await click('#pause');
    const pausedTime=await value("document.getElementById('time-left').textContent");
    await sleep(1600);
    assert.equal(await value("document.getElementById('time-left').textContent"),pausedTime);
    assert.equal(await value("recordingEvents.at(-1).name"),'stop');
    await click('#pause');
    await sleep(1500);
    await click('[data-buy=rice]');
    await sleep(10000);
    await click('[data-order]');
    await waitFor("document.querySelector('.stove.is-cooking')", 'captured cooking');
    await waitFor("document.querySelector('[data-action=settle]:enabled')", 'settlement',1100);
    await click('[data-action=settle]');
    assert.ok(await value("Number(document.querySelector('.results-list strong').textContent.slice(1))>97"),'Remaining stock is cashed out');
    console.log(await value("document.querySelector('#modal-content').innerText"));
    writeFileSync(join(checks,'opening-recording-events.json'),JSON.stringify(await value('recordingEvents'),null,2));
    await waitFor('window.rawClip','raw recording');
    let rawData='';const rawLength=await value('rawClip.length');
    for(let i=0;i<rawLength;i+=250000)rawData+=await value('rawClip.slice('+i+','+(i+250000)+')');
    writeFileSync(join(checks,'opening-raw.mp4'),Buffer.from(rawData.split(',')[1],'base64'));
    assert.equal(await value('musicSeconds'),8);
    await click('[data-action=save-video]');
    await waitFor("window.saves === 1",'save');
    await click('[data-action=share]');
    assert.equal(await value('window.note?.pageType'),'video_publish');
    assert.equal(await value('note.mediaInfo.video_resources.video_url'),'xhsfile://tmp/test.mp4');
    assert.equal(await value('saves'),1);
    assert.ok(await value("clip.startsWith('data:video/mp4;base64,')"));
    await value("Object.defineProperty(HTMLMediaElement.prototype,'src',mediaSourceDescriptor);true");
    const stats = await value(`(async()=>{
      const bytes=await (await fetch(clip)).arrayBuffer();
      const context=new AudioContext();
      const video=document.createElement('video');
      video.src=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));
      const meter=context.createAnalyser();
      context.createMediaElementSource(video).connect(meter);
      meter.connect(context.destination);
      const samples=new Float32Array(meter.fftSize);
      await new Promise((ok,no)=>{video.onloadeddata=ok;video.onerror=no});
      await context.resume();
      await video.play();
      let audible=false;
      for(let i=0;i<200 && !video.ended;i++){
        await new Promise(resolve=>setTimeout(resolve,20));
        meter.getFloatTimeDomainData(samples);
        if(samples.some(x=>Math.abs(x)>0.001)) audible=true;
      }
      const frame=document.createElement('canvas');
      frame.width=video.videoWidth;
      frame.height=video.videoHeight;
      const capture=()=>{frame.getContext('2d').drawImage(video,0,0);return frame.toDataURL('image/png')};
      window.framesForTest=[capture()];
    for(const time of [5,10,18]){
        await new Promise((ok,no)=>{video.onseeked=ok;video.onerror=no;video.currentTime=time;});
        framesForTest.push(capture());
      }
      return [bytes.byteLength,video.videoWidth,video.duration,audible,video.videoHeight];
    })()`);
    console.log(stats);
    assert.ok(stats[0] <= 7*1024*1024 && stats[1]===940 && stats[4]===1635 && stats[2]>=19 && stats[2]<=20.4 && stats[3]);
    // Avoid sending several full-resolution screenshots in a single CDP message.
    async function exportData(expression, name) {
      const length = await value(expression+'.length');
      let data = '';
      for(let i=0; i<length; i+=250000) data += await value(expression+'.slice('+i+','+(i+250000)+')');
      writeFileSync(join(checks,name),Buffer.from(data.split(',')[1],'base64'));
    }
    await exportData('clip','shift-preview.mp4');
    const movie = readFileSync(join(checks,'shift-preview.mp4'));
    const header = movie.indexOf('mvhd') + 4;
    const offset = header + (movie[header] === 1 ? 20 : 12);
    const scale = movie.readUInt32BE(offset);
    const ticks = movie[header] === 1 ? Number(movie.readBigUInt64BE(offset+4)) : movie.readUInt32BE(offset+4);
    assert.ok(Math.abs(ticks / scale - stats[2]) < 0.1);
    assert.ok(movie.indexOf('moov') < movie.indexOf('mdat') && !movie.includes('moof'));
    assert.ok(movie.readUInt32BE(movie.indexOf('stts')+8)>0);
    console.log('PASS 8s loop and indexed MP4 duration',ticks / scale);
    const events=await value('recordingEvents');
    const stop=events.filter(event=>event.name==='stop').at(-1);
    assert.ok(stop&&stop.left>='7:39','Capture must stop at the opening 20-second boundary');
    writeFileSync(join(checks,'opening-video-results.json'),JSON.stringify({stats,events,duration:ticks/scale,tutorialExcluded:true,blobMediaBlockedDuringRecording:true},null,2));
    await exportData('note.mediaInfo.video_resources.cover_url','shift-cover.jpg');
    for(let i=0;i<4;i++) await exportData('framesForTest['+i+']','clip-frame-'+i+'.png');
    await value('recordingEvents=[];captureTargetStops=1;saves=0;note=null;clip=null;true');
    await click('[data-action=start]');
    await waitFor("!document.querySelector('#overlay').classList.contains('open')", 'restart from results');
    await waitFor("recordingEvents.some(event=>event.name==='start')",'record a fresh opening');
    assert.equal(await value('recordingEvents[0].left'),'8:00');
    await waitFor("document.querySelector('[data-action=settle]:enabled')",'second opening without pause',600);
    await click('[data-action=settle]');await click('[data-action=save-video]');
    await waitFor('saves===1','save second opening');
    await exportData('clip','opening-no-pause.mp4');
    assert.deepEqual(await value('recordingEvents.map(event=>event.name)'),['start','stop']);
    console.log('PASS restarted opening, one continuous recording, and fresh saved video');
    await click('[data-action=start]');
    await waitFor("!document.querySelector('#overlay').classList.contains('open')", 'restart before settings');
    await click('#settings');
    assert.equal(await value("document.querySelector('.settings-list [data-action=close]')===null"),true);
    assert.equal(await value("document.querySelector('[data-action=exit]').textContent"),'重新开始');
    await click('[data-action=exit]');
    await click('[data-action=start]');
    await waitFor("!document.querySelector('#overlay').classList.contains('open')", 'restart from settings');
    assert.deepEqual(errors,[]);
    console.log('PASS MP4 video, non-silent audio, album and note');
  } else {
  const header = await value(`(() => {
    const nodes=['.reputation','#timer','#pause','#settings'].map(selector=>document.querySelector(selector));
    const rects=nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right}});
    const heart=document.querySelector('.reputation svg').getBoundingClientRect();
    const frame=document.getElementById('frame').getBoundingClientRect();
    const portraits=Array.from(document.querySelectorAll('.customer-art')).map(node=>node.getBoundingClientRect());
    return {ordered:rects.every((r,i)=>!i||r.left>=rects[i-1].right),heartWidth:heart.width,heartHeight:heart.height,
      allPortraitsVisible:portraits.every(r=>r.left>=frame.left-.5&&r.right<=frame.right+.5)};
  })()`);
  assert.equal(header.ordered, true);
  assert.equal(header.allPortraitsVisible, true);
  assert.ok(header.heartWidth > 10 && header.heartHeight > 10, 'Heart must remain visible at phone size');
  assert.match(await value("document.getElementById('time-left').textContent"), /^\d+:\d{2}$/);
  const broken = await value("Array.from(document.images).filter(img => img.complete && !img.naturalWidth).map(img => img.src)");
  assert.deepEqual(broken, []);
  await sleep(300);
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(checks, 'live-375x812.png'), Buffer.from(shot.data, 'base64'));
  for (const [width, height] of [[320,800], [768,1024], [940,1526], [1440,900]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
    await sleep(100);
    assert.equal(await value(`(() => {
      const frame=document.getElementById('frame').getBoundingClientRect();
      const brand=document.querySelector('.brand');
      if(brand.textContent.trim()!=='厨房大师'||brand.scrollWidth>brand.clientWidth+1) return false;
      return Array.from(document.querySelectorAll('.topbar > *,.customer-art,.order-bubble')).every(node=>{
        const r=node.getBoundingClientRect();return r.left>=frame.left-.5&&r.right<=frame.right+.5;
      });
    })()`), true, `HUD and all four customers must fit at ${width}x${height}`);
    const preview = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(join(checks, `live-${width}x${height}.png`), Buffer.from(preview.data, 'base64'));
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width:375, height:812, deviceScaleFactor:1, mobile:true });
  await click('[data-buy=rice]');
  assert.equal(await value("Number(document.getElementById('money').textContent)"), 97);
  assert.equal(await value("!!document.querySelector('[data-buy=rice] .price-tag')"), true);
  assert.equal(await value("document.querySelector('[data-buy=rice] .add-button').classList.contains('is-delivering')"), true);
  const ringOffset = "parseFloat(getComputedStyle(document.querySelector('[data-buy=rice] .delivery-progress')).strokeDashoffset)";
  const initialOffset = await value(ringOffset);
  await sleep(350);
  assert.ok(await value(ringOffset) < initialOffset, 'Delivery ring fills while time passes');
  assert.match(await value("document.querySelector('[data-buy=rice] .delivery-countdown').textContent.trim()"), /^[0-9]+$/);
  assert.match(await value("document.querySelector('[data-buy=rice] .price-tag').textContent.trim()"), /^￥3$/);
  await click('#pause');
  assert.equal(await value("document.getElementById('pause').getAttribute('aria-pressed')"), 'true');
  assert.equal(await value("document.getElementById('overlay').classList.contains('open')"), false);
  assert.equal(await value("document.getElementById('settings-language') === null"), true);
  const pausedTime = await value("document.getElementById('time-left').textContent");
  await sleep(1200);
  assert.equal(await value("document.getElementById('time-left').textContent"), pausedTime);
  await click('#settings');
  await waitFor("document.querySelector('#modal-title')?.textContent.includes('游戏设置')", 'settings');
  assert.equal(await value("document.querySelector('#settings-language').tagName"), 'BUTTON');
  assert.equal(await value("document.querySelector('#settings-language').classList.contains('logic-button')"), true);
  await click('#settings-language');
  assert.equal(await value("document.documentElement.lang"), 'en');
  assert.equal(await value("document.querySelector('#settings-language').textContent"), 'Language：English');
  assert.equal(await value("document.documentElement.scrollWidth <= innerWidth"), true);
  const englishShot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(checks, 'settings-en-375x812.png'), Buffer.from(englishShot.data, 'base64'));
  await click('#settings-language');
  assert.equal(await value("document.documentElement.lang"), 'zh-CN');
  assert.equal(await value("document.querySelector('#settings-language').textContent"), '语言：中文');
  await click('#close-modal');
  assert.equal(await value("document.getElementById('pause').getAttribute('aria-pressed')"), 'true', 'Closing settings must preserve a manual pause');
  await click('#pause');
  assert.equal(await value("document.getElementById('overlay').classList.contains('open')"), false);
  await sleep(1100);
  assert.notEqual(await value("document.getElementById('time-left').textContent"), pausedTime, 'Resume must restart the visible countdown');
  await click('#settings');
  assert.equal(await value("document.querySelector('[data-buy=rice]').disabled"), true);
  assert.equal(await value("document.querySelectorAll('[data-action=stock],[data-action^=sell]').length"),0);
  await click('#modal-content [data-action=exit]');
  await waitFor("document.querySelector('#modal-title')?.textContent.includes('确认重新开始')", 'exit');
  await click('#modal-content [data-action=close]');
  await waitFor("!document.querySelector('#overlay').classList.contains('open')", 'resume');
  assert.equal(await value("document.getElementById('pause').getAttribute('aria-pressed')"), 'false');
  await click('#menu');
  assert.equal(await value("document.querySelectorAll('#modal-content .menu-card').length"), 6);
  assert.equal(await value("document.querySelectorAll('#modal-content button,#modal-content select').length"),0);
  assert.deepEqual(await value("Array.from(document.querySelectorAll('.menu-needs b'),b=>b.textContent)"),['×2','×2']);
  for (const [width,height] of [[320,568],[768,1024],[940,1526],[1440,900],[375,812]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await sleep(300);
    const area = await value(`(() => {
      const sheet=document.querySelector('.menu-sheet').getBoundingClientRect();
      const game=document.querySelector('#game').getBoundingClientRect();
      return sheet.width*sheet.height/(game.width*game.height);
    })()`);
    assert.ok(area>0.56 && area<0.63, 'Menu area '+area);
    assert.ok(await value(`Array.from(document.querySelectorAll('.menu-card,.menu-card *')).every(el=>{
      const r=el.getBoundingClientRect();
      return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && (!(el instanceof HTMLImageElement)||el.naturalWidth>0)
    }) && document.querySelector('#modal').scrollHeight<=document.querySelector('#modal').clientHeight`));
    writeFileSync(join(checks,`menu-${width}x${height}.png`),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await click('#close-modal');
  await click('[data-order]');
  await waitFor("document.querySelector('.stove.is-cooking')", 'cooking');
  const order = await value("document.querySelector('.stove.is-cooking')?.getAttribute('data-stove')");
  await click(`[data-stove="${order}"]`);
  await click('#modal-content [data-action^=cancel]');
  assert.equal(await value("document.querySelector('.stove.is-cooking') === null"), true);
  assert.equal(await value("document.querySelectorAll('.order-bubble').length"), 4);
  await waitFor("!document.querySelector('[data-buy=rice]').classList.contains('is-delivering')", 'arrival');
  assert.equal(await value("Number(document.querySelector('[data-ingredient=rice] .quantity-value').textContent.slice(1))"),4);
  await evaluate("window.setInterval = ((native) => (fn,ms,...args) => native(fn,ms===1000 ? 100 : ms,...args))(window.setInterval)");
  await click('#settings');
  await click('[data-action=exit]');
  await click('[data-action=start]');
  await click('#menu');
  await click('#close-modal');
  await click('[data-order]');
  await waitFor("document.querySelector('.stove.is-cooking')", 'order cooking');
  await waitFor("Number(document.getElementById('money').textContent)>100", 'automatic order sale', 120);
  assert.equal(await value("document.querySelector('.stove.is-cooking') === null"), true);
  assert.deepEqual(errors, []);
  const heap = await cdp('Runtime.getHeapUsage');
  assert.ok(heap.usedSize < 0.75 * 1024 ** 3, `Chrome JS heap exceeded 0.75 GiB: ${heap.usedSize}`);
  console.log('PASS four unique visible customers, phone heart and countdown, five viewports, independent pause/settings, language toggle, delivery, menu, cooking and cancellation');
  console.log(`Chrome JS heap after one cooking cycle: ${(heap.usedSize / 1024 ** 2).toFixed(1)} MiB (desktop smoke test)`);
  }
  }
} finally {
  try { if (ws) await send('Browser.close'); } catch {}
  await Promise.race([done, sleep(3000)]);
  if (chrome.exitCode === null) chrome.kill();
  ws?.close();
  const target = resolve(profile), base = resolve(tmpdir());
  if (target.startsWith(base + '\\') && target.slice(base.length + 1).startsWith('kitchen-live-check-')) {
    try { rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {}
  }
}
