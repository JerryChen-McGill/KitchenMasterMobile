import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export async function checkLeaderboard({cdp,value,click,waitFor,sleep,checks}) {
 await value(`{
  window.rankCalls=[];window.rankMode='normal';window.scoreCalls=[];window.myStatus='EXACT';
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  window.xhs={launchOptions:{miniToolEnv:{buildVersion:9560000}},miniTool:{
   getRankList:async({period})=>{rankCalls.push(period);const mode=rankMode;await wait(period==='week'?450:120);if(mode==='error')throw {errCode:2999};return {data:mode==='empty'?[]:Array.from({length:20},(_,i)=>({rank:i+1,nickname:i===1?'这是一位昵称很长很长的厨房店长':i===3?null:['林家小厨','川味掌柜','晚风食堂','小陈厨房'][i%4],score:(period==='day'?600:period==='week'?800:1000)-i*25.5}))}},
   getMyRank:async({period})=>{await wait(120);return {status:myStatus,rank:myStatus==='EXACT'?7:null,score:myStatus==='EXACT'?(period==='day'?447:period==='week'?647:847):null}},
   submitScore:async(input)=>{scoreCalls.push(input);return {score:input.score}},
  }};
 }`);
 const capture=async name=>writeFileSync(join(checks,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
 await click('#home-leaderboard');
 await waitFor("document.querySelectorAll('.rank-row').length===20",'full board');
 assert.equal(await value("document.getElementById('overlay').parentElement===document.body"),true);
 assert.equal(await value('scoreCalls.length'),0);
 const layouts=[];
 for(const [width,height] of [[375,812],[320,568],[768,1024],[940,1526],[1440,900]]) {
  await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});await sleep(150);
  const layout=await value(`(()=>{
   const p=document.querySelector('.rank-page').getBoundingClientRect(),overlay=document.getElementById('overlay').getBoundingClientRect();
   const list=document.querySelector('.rank-list'),l=list.getBoundingClientRect(),footer=document.querySelector('.leaderboard-mine').getBoundingClientRect();
   return {width:innerWidth,height:innerHeight,full:Math.abs(overlay.width-innerWidth)<1&&Math.abs(overlay.height-innerHeight)<1,
    fits:p.x>=0&&p.right<=innerWidth+.5&&p.top>=0&&p.bottom<=innerHeight+.5,
    buttons:Array.from(document.querySelectorAll('.rank-header button,.leaderboard-tabs button')).every(el=>{const r=el.getBoundingClientRect();return r.height>=44&&r.left>=0&&r.right<=innerWidth+.5}),
    footer:footer.bottom<=p.bottom&&footer.top>l.bottom,scrolls:list.scrollHeight>list.clientHeight,
    crowns:document.querySelectorAll('.rank-crown').length,longNameTruncated:(()=>{const el=document.querySelectorAll('.rank-name')[1];return el.scrollWidth>el.clientWidth})()};
  })()`);
  assert.ok(layout.full&&layout.fits&&layout.buttons&&layout.footer&&layout.scrolls,JSON.stringify(layout));
  assert.equal(layout.crowns,3);layouts.push(layout);await capture('leaderboard-full-'+width+'x'+height);
 }
 await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
 const footerTop=await value("document.querySelector('.leaderboard-mine').getBoundingClientRect().top");
 await value("document.querySelector('.rank-list').scrollTop=900");
 assert.equal(await value("document.querySelector('.leaderboard-mine').getBoundingClientRect().top"),footerTop);
 await click('[data-action="period:week"]');await click('[data-action="period:day"]');
 await waitFor("document.querySelector('.rank-score')?.textContent==='￥600.0'",'latest period');await sleep(500);
 assert.equal(await value("document.querySelector('.rank-score').textContent"),'￥600.0','Stale week response must not replace day');
 const calls=await value('rankCalls.length');await click('[data-action=refresh-leaderboard]');
 assert.equal(await value("document.querySelector('[data-action=refresh-leaderboard]').disabled"),true);
 await waitFor(`rankCalls.length===${calls+1}&&!document.querySelector('[data-action=refresh-leaderboard]').disabled`,'force refresh');
 await value("rankMode='empty';myStatus='NO_SCORE'");await click('[data-action=refresh-leaderboard]');
 await waitFor("document.querySelector('.rank-list').textContent.includes('本期暂无成绩')",'empty');await capture('leaderboard-empty');
 await value("rankMode='error'");await click('[data-action=refresh-leaderboard]');
 await waitFor("document.querySelector('.rank-error')",'error');await capture('leaderboard-error');
 await value("rankMode='normal';myStatus='OVER_LIMIT'");await click('.rank-error [data-action=refresh-leaderboard]');
 await waitFor("document.querySelectorAll('.rank-row').length===20&&document.querySelector('.leaderboard-mine').textContent.includes('500+')",'retry and over-limit');
 await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
 await waitFor("!document.getElementById('overlay').classList.contains('open')",'Escape home');
 assert.equal(await value("document.getElementById('overlay').parentElement.id"),'game');
 assert.equal(await value("document.activeElement.id"),'home-leaderboard');
 await click('#home-start');await waitFor("document.querySelector('.tutorial-open')",'guide');await click('#modal-content [data-action=close]');
 await click('#settings');await click('[data-action=language]');await click('#close-modal');
 await value("window.setInterval=((native)=>(fn,ms,...args)=>native(fn,ms===1000?5:ms,...args))(window.setInterval)");
 await click('#pause');await click('#pause');
 await waitFor("document.querySelector('[data-action=settle]:enabled')",'end for results',250);await click('[data-action=settle]');
 await click('[data-action=open-leaderboard]');await waitFor("document.querySelectorAll('.rank-row').length===20",'board from results');
 await capture('leaderboard-english-375x812');
 assert.equal(await value("document.getElementById('board-title').textContent"),'Leaderboard');
 await click('[data-action=back-results]');await waitFor("document.querySelector('.results-open')",'return results');
 assert.equal(await value('scoreCalls.length'),1);
 writeFileSync(join(checks,'leaderboard-full-results.json'),JSON.stringify({layouts,periodRace:true,forceRefresh:true,empty:true,errorRetry:true,overLimit:true,homeReturn:true,resultsReturn:true,english:true,oneSubmission:true},null,2));
 console.log('PASS full-viewport leaderboard, five layouts, scroll/fixed footer, refresh, stale response, empty/error/beyond500, both return paths and English');
}
