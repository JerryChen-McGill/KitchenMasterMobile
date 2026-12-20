import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export async function installHomeFixture(cdp, options={}) {
  const config={cache:'',cloud:null,writeFails:false,...options};
  const token=String(Date.now())+Math.random().toString(36).slice(2);
  const script=await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`{
    const config=${JSON.stringify(config)};
    window.homeFixtureToken=${JSON.stringify(token)};
    window.fixtureCache=config.cache;window.homeCalls={read:0,write:0,rank:0,submit:[]};
    window.fixtureCloud=config.cloud;
    window.xhs={launchOptions:{miniToolEnv:{buildVersion:9560000}},miniTool:{
      getStorage:async()=>{homeCalls.read++;return {data:fixtureCache}},
      setStorage:async({data})=>{homeCalls.write++;if(config.writeFails)throw new Error('Storage full');fixtureCache=data;return {errMsg:'setStorage:ok'}},
      getMyRank:async()=>fixtureCloud===null?{status:'NO_SCORE',rank:null,score:null}:{status:'EXACT',rank:1,score:fixtureCloud},
      getRankList:async()=>{homeCalls.rank++;return {data:[{rank:1,score:400,nickname:'测试店长'},{rank:2,score:250,nickname:'餐厅掌柜'}]}},
      submitScore:async(input)=>{homeCalls.submit.push(input);fixtureCloud=Math.max(fixtureCloud||0,input.score);return {score:fixtureCloud}}
    }};
    const interval=window.setInterval;
    window.setInterval=(fn,ms,...args)=>interval(fn,ms===1000?5:ms,...args);
  }`});
  return {identifier:script.identifier,token};
}

export async function checkHome({cdp,value,click,waitFor,sleep,checks,fixtureId}) {
  const capture=async name=>writeFileSync(join(checks,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  const waitHome=()=>waitFor(`window.homeFixtureToken===${JSON.stringify(fixtureId.token)} && document.getElementById('home-start') && !document.getElementById('home-start').disabled && !document.getElementById('homepage').hidden && document.getElementById('home-best').getAttribute('aria-busy')==='false'`,'home record');
  await waitHome();
  assert.equal(await value("document.getElementById('home-best').textContent"),'暂无记录');
  assert.equal(await value("document.getElementById('overlay').classList.contains('open')"),false);
  assert.equal(await value("document.querySelectorAll('#homepage button').length"),2);
  assert.equal(await value("document.getElementById('home-title').textContent"),'厨房大师');
  const layouts=[];
  for(const [width,height] of [[375,812],[320,568],[768,1024],[940,1526],[1440,900]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});await sleep(120);
    const layout=await value(`(() => {
      const f=document.getElementById('frame').getBoundingClientRect();
      const rects=Array.from(document.querySelectorAll('#home-title,.home-record,.home-actions button')).map(el=>el.getBoundingClientRect());
      return {width:innerWidth,height:innerHeight,fits:rects.every(r=>r.left>=f.left&&r.right<=f.right+.5&&r.top>=f.top&&r.bottom<=f.bottom+.5),startHeight:document.getElementById('home-start').getBoundingClientRect().height};
    })()`);
    assert.equal(layout.fits,true,JSON.stringify(layout));if(width<=375)assert.ok(layout.startHeight>=44);
    layouts.push(layout);await capture('home-'+width+'x'+height);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await click('#home-leaderboard');
  await waitFor("document.querySelectorAll('.leaderboard-rows li').length===2",'home leaderboard');
  assert.equal(await value("document.querySelector('[data-action=back-home]').textContent"),'返回首页');
  assert.equal(await value('homeCalls.submit.length'),0);
  assert.equal(await value("document.getElementById('time-left').textContent"),'8:00');
  await capture('home-leaderboard-375x812');await click('[data-action=back-home]');
  await waitHome();assert.equal(await value("document.getElementById('overlay').classList.contains('open')"),false);
  await click('#home-start');
  await waitFor("document.querySelector('.tutorial-open')",'direct guide from home');
  assert.equal(await value("document.getElementById('homepage').hidden"),true);
  assert.equal(await value("document.querySelector('.welcome-open')===null"),true);
  await click('#modal-content [data-action=close]');
  await waitFor("document.querySelector('[data-action=settle]:enabled')",'finish first round',220);
  await click('[data-action=settle]');await waitFor("document.querySelector('.results-open')",'results');
  const balance=await value("Number(document.querySelector('.balance-value').textContent.slice(1))");
  assert.equal(balance,160);
  await waitFor("JSON.parse(fixtureCache||'{}').bestBalance===160",'persist new best');
  await click('#close-modal');await waitHome();
  assert.equal(await value("document.getElementById('home-best').textContent"),'￥160.0');
  await sleep(300);await capture('home-record-375x812');
  const stored=await value('fixtureCache');
  const reload=async config=>{
    await cdp('Page.removeScriptToEvaluateOnNewDocument',{identifier:fixtureId.identifier});
    fixtureId=await installHomeFixture(cdp,config);
    await cdp('Page.reload');await waitHome();
  };
  await reload({cache:stored,cloud:120});
  assert.equal(await value("document.getElementById('home-best').textContent"),'￥160.0','Older server scores must not lower a saved record');
  await reload({cache:stored,cloud:260.5});
  await waitFor("document.getElementById('home-best').textContent==='￥260.5'",'merge historical platform best');
  await waitFor("JSON.parse(fixtureCache).bestBalance===260.5",'cache merged record');
  await click('#home-start');await waitFor("document.querySelector('.tutorial-open')",'guide');await click('#modal-content [data-action=close]');
  await waitFor("document.querySelector('[data-action=settle]:enabled')",'lower-score shift',220);
  await click('[data-action=settle]');await waitFor("document.querySelector('.results-open')",'lower results');await click('#close-modal');await waitHome();
  assert.equal(await value("document.getElementById('home-best').textContent"),'￥260.5');
  assert.equal(await value('JSON.parse(fixtureCache).bestBalance'),260.5);
  await reload({cache:'broken data',cloud:null});
  assert.equal(await value("document.getElementById('home-best').textContent"),'—');
  assert.equal(await value("document.getElementById('home-record-note').hidden"),false);
  assert.equal(await value('fixtureCache'),'broken data');
  await reload({cache:'',cloud:null,writeFails:true});
  await click('#home-start');await waitFor("document.querySelector('.tutorial-open')",'guide');await click('#modal-content [data-action=close]');
  await waitFor("document.querySelector('[data-action=settle]:enabled')",'storage-failure shift',220);
  await click('[data-action=settle]');await waitFor("document.querySelector('.results-open')",'results with no storage');await click('#close-modal');await waitHome();
  assert.equal(await value("document.getElementById('home-best').textContent"),'￥160.0');
  assert.equal(await value("document.getElementById('home-record-note').textContent"),'当前记录暂未保存到本机');
  writeFileSync(join(checks,'home-results.json'),JSON.stringify({layouts,balance,reloaded:true,historicalBest:260.5,lowerScorePreserved:true,corruptDataPreserved:true,storageFailureHandled:true,leaderboardFromHome:true,directTutorial:true},null,2));
  console.log('PASS home and five layouts, leaderboard before play, direct tutorial, balance persistence, reload, highest-score merge, corrupt data and failed saving');
}
