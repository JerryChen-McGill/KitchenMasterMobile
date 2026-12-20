import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkEnding({cdp,value,click,waitFor,sleep,checks}) {
  await value(`{
    const nativeInterval=window.setInterval;
    window.setInterval=(fn,ms,...args)=>nativeInterval(fn,ms===1000?5:ms,...args);
    window.scores=[];
    window.MediaRecorder=undefined;
    window.xhs={launchOptions:{miniToolEnv:{buildVersion:9560000}},miniTool:{
      submitScore:async input=>{scores.push(input);return {score:input.score}},
      getRankList:async()=>({data:[{rank:1,nickname:'测试店长',score:310.5},{rank:2,nickname:'厨房新手',score:260},{rank:3,nickname:'餐厅掌柜',score:210}]}),
      getMyRank:async()=>({status:'EXACT',rank:3,score:210}),
      writeTempFile:async({data})=>{window.posterData=data;return {filePath:'xhsfile://tmp/result.jpg'}},
      postNote:async note=>{window.posterNote=note}
    }};
  }`);
  const expected=await value(`Number(document.getElementById('money').textContent)+Array.from(document.querySelectorAll('.ingredient-card')).reduce((sum,card)=>sum+Math.floor(Number(card.querySelector('.price-tag').textContent.slice(1))/2)*Number(card.querySelector('.quantity-value').textContent.slice(1)),0)`);
  const capture=async name=>writeFileSync(join(checks,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  await click('[data-action=start]');
  await waitFor("document.querySelector('.tutorial-open')",'tutorial');
  await click('#modal-content [data-action=close]');
  await waitFor("document.querySelector('.sellout-open .balance-value') && Number(document.querySelector('.balance-value').textContent.slice(1))>100",'clear stock',200);
  assert.equal(await value("Number(document.querySelector('.balance-value').textContent.slice(1))"),expected);
  await sleep(300);await capture('ending-sellout-375x812');
  await waitFor("document.querySelector('[data-action=settle]:enabled')",'settlement ready',80);
  await capture('ending-sellout-ready-375x812');
  await click('[data-action=settle]');
  await waitFor("document.querySelector('.results-open')",'shift results');
  assert.equal(await value("Number(document.querySelector('.balance-value').textContent.slice(1))"),expected);
  assert.deepEqual(await value('scores'),[{board:1,score:expected}]);
  assert.equal(await value("document.querySelector('[data-action=open-leaderboard]').textContent"),'查看排行榜');
  assert.equal(await value("document.querySelector('.widget-publish-tip')"),null,'Manual widget tip is no longer shown');
  assert.equal(await value(`(() => {
    const light=getComputedStyle(document.querySelector('[data-action=open-leaderboard]'));
    const primary=getComputedStyle(document.querySelector('.publish-actions [data-action=share]'));
    const poster=getComputedStyle(document.querySelector('.publish-actions [data-action=share-poster]'));
    const save=getComputedStyle(document.querySelector('[data-action=save-video]'));
    const matchesLight=style=>style.backgroundColor===light.backgroundColor&&style.backgroundImage===light.backgroundImage;
    return !document.querySelector('.publish-actions [data-action=share]').disabled&&
      primary.backgroundImage!=='none'&&!matchesLight(primary)&&primary.opacity==='1'&&primary.filter==='none'&&
      matchesLight(poster)&&matchesLight(save)&&
      !document.querySelector('.publish-actions [data-action=share-poster]').disabled&&
      !document.querySelector('[data-action=save-video]').disabled;
  })()`),true,'Video share must be the prominent primary action; poster and save stay light');
  const metrics=[];
  for(const [width,height] of [[375,812],[320,568],[768,1024],[940,1526],[1440,900]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await sleep(300);
    const measured=await value(`(() => {
      const modal=document.getElementById('modal'),r=modal.getBoundingClientRect();
      const scale=document.getElementById('game').getBoundingClientRect().width/940;
      const controls=Array.from(document.querySelectorAll('.ending-actions button')).map(button=>{const b=button.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height}});
      const video=Array.from(document.querySelectorAll('.publish-actions button')).map(button=>({action:button.dataset.action,rect:button.getBoundingClientRect()}));
      const footer=Array.from(document.querySelectorAll('.ending-footer-row button')).map(button=>({action:button.dataset.action,rect:button.getBoundingClientRect()}));
      return {width:innerWidth,height:innerHeight,controls,
        titleSize:parseFloat(getComputedStyle(document.getElementById('modal-title')).fontSize)*scale,
        balanceSize:parseFloat(getComputedStyle(document.querySelector('.balance-value')).fontSize)*scale,
        onlyBalance:document.querySelectorAll('.results-list strong').length===1&&!/累计营业额|Total Revenue|最终人气/.test(modal.textContent),
        fits:controls.every(b=>b.x>=r.x&&b.x+b.width<=r.right+.5&&b.y>=r.y&&b.y+b.height<=r.bottom+.5)&&r.x>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5,
        noScroll:modal.scrollHeight<=modal.clientHeight,
        // Poster first, video second and dominant (user-requested order).
        videoStacked:video.length===2&&video[0].action==='share-poster'&&video[1].action==='share'&&
          Math.abs(video[0].rect.left-video[1].rect.left)<1&&Math.abs(video[0].rect.width-video[1].rect.width)<1&&
          video[0].rect.bottom<video[1].rect.top&&video[1].rect.height>video[0].rect.height,
        // Save-video left / restart bottom-right, same row.
        footerRow:footer.length===2&&footer[0].action==='save-video'&&footer[1].action==='start'&&
          Math.abs(footer[0].rect.top-footer[1].rect.top)<1&&footer[0].rect.right<footer[1].rect.left&&
          Math.abs(footer[0].rect.height-footer[1].rect.height)<1,
        posterBelowVideo:video.length===2&&video[1].rect.bottom<=footer[0].rect.top+.5};
    })()`);
    assert.equal(measured.onlyBalance,true);assert.equal(measured.fits,true,JSON.stringify(measured));
    assert.equal(measured.noScroll,true,JSON.stringify(measured));assert.equal(measured.videoStacked,true,JSON.stringify(measured));
    assert.equal(measured.footerRow,true,JSON.stringify(measured));assert.equal(measured.posterBelowVideo,true,JSON.stringify(measured));
    if(width===375) {assert.ok(measured.titleSize>=24&&measured.balanceSize>=30);assert.ok(measured.controls.every(b=>b.height>=44));}
    metrics.push(measured);await capture('ending-results-'+width+'x'+height);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await click('[data-action=save-video]');
  assert.ok(await value("document.getElementById('modal-content').textContent.includes('暂时无法保存视频。')"));
  await click('[data-action=share]');
  assert.ok(await value("document.getElementById('modal-content').textContent.includes('暂时无法发布视频。')"));
  assert.deepEqual(await value("Array.from(document.querySelectorAll('.publish-actions button')).map(b=>b.dataset.action)"),['share-poster','share']);
  await click('[data-action=share-poster]');
  await waitFor("window.posterNote?.pageType==='photo_publish'",'image note without recording');
  assert.equal(await value('posterNote.mediaInfo.image_resources[0].url'),'xhsfile://tmp/result.jpg');
  assert.ok(await value(`posterNote.content.includes('￥'+(${expected}).toFixed(1))`));
  const posterSize=await value("new Promise(resolve=>{const img=new Image();img.onload=()=>resolve([img.width,img.height]);img.src=posterData})");
  assert.deepEqual(posterSize,[1080,1536]);
  const posterLength=await value('posterData.length');let poster='';
  for(let i=0;i<posterLength;i+=250000)poster+=await value('posterData.slice('+i+','+(i+250000)+')');
  writeFileSync(join(checks,'result-poster.jpg'),Buffer.from(poster.split(',')[1],'base64'));
  await sleep(300);await capture('ending-with-poster-375x812');
  await click('[data-action=open-leaderboard]');
  await waitFor("document.querySelectorAll('.leaderboard-rows li').length===3",'balance leaderboard');
  await capture('ending-leaderboard-375x812');
  assert.ok(await value("Array.from(document.querySelectorAll('.leaderboard-tabs button')).every(b=>b.getBoundingClientRect().height>=44)"));
  await click('[data-action=back-results]');
  await waitFor("document.querySelector('.results-open')",'back to results');
  assert.equal(await value('scores.length'),1);
  await click('[data-action=start]');
  await waitFor("!document.getElementById('overlay').classList.contains('open')",'new shift');
  assert.equal(await value("Number(document.getElementById('money').textContent)"),100);
  await click('#settings');await click('[data-action=language]');await click('#close-modal');
  await waitFor("document.querySelector('.sellout-open')",'English settlement',200);
  await waitFor("document.querySelector('[data-action=settle]:enabled')",'English settlement ready',80);
  await capture('ending-sellout-en-375x812');await click('[data-action=settle]');
  await waitFor("document.querySelector('.results-open')",'English results');
  assert.equal(await value("document.querySelector('.balance-label').textContent"),'Shop Balance');
  assert.equal(await value("Number(document.querySelector('.balance-value').textContent.slice(1))"),expected);
  assert.equal(await value('scores.length'),2);
  await sleep(300);await capture('ending-results-en-375x812');
  assert.equal(await value("document.getElementById('modal').scrollHeight<=document.getElementById('modal').clientHeight"),true);
  writeFileSync(join(checks,'ending-results.json'),JSON.stringify({expectedBalance:expected,metrics,leaderboardSubmits:2,restart:true,english:true},null,2));
  console.log('PASS final balance and stock clearance, single score per shift, large ending UI at five sizes, grouped video actions, leaderboard and restart');
}
