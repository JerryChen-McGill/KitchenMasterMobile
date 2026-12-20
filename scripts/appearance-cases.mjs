import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export async function checkAppearance({cdp,value,click,waitFor,sleep,checks}) {
 await click('#home-start');await waitFor("document.querySelector('.tutorial-open')",'guide');
 await click('#modal-content [data-action=close]');
 await waitFor("Array.from(document.querySelectorAll('.customer-art')).every(img=>img.complete&&img.naturalWidth===448)",'new portraits');
 const portraits=await value(`Array.from(document.querySelectorAll('.customer-art')).map(img=>{
   const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
   const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
   return {file:img.src.split('/').pop(),width:img.naturalWidth,height:img.naturalHeight,
    cornerAlpha:ctx.getImageData(0,0,1,1).data[3],faceAlpha:ctx.getImageData(224,280,1,1).data[3]};
 })`);
 assert.equal(new Set(portraits.map(p=>p.file)).size,4);
 assert.ok(portraits.every(p=>p.file.endsWith('-2d.png')&&p.width===448&&p.height===560&&p.cornerAlpha===0&&p.faceAlpha>240));
 assert.ok(await value("getComputedStyle(document.querySelector('.scene'),'::before').backgroundImage.includes('restaurant-interior-soft-extended.jpg')"));
 assert.deepEqual(await value("new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve([image.width,image.height]);image.onerror=reject;image.src='./assets/restaurant-interior-soft-extended.jpg'})"),[940,1378]);
 const layouts=[];
 for(const [width,height] of [[375,812],[320,568],[768,1024],[940,1526],[1440,900]]) {
  await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});await sleep(150);
  const layout=await value(`(()=>{
   const f=document.getElementById('frame').getBoundingClientRect();
   const customers=Array.from(document.querySelectorAll('.customer')).map(el=>{
    const art=el.querySelector('.customer-art').getBoundingClientRect(),bubble=el.querySelector('.order-bubble').getBoundingClientRect();
    return {left:art.left,right:art.right,top:art.top,bubbleBottom:bubble.bottom,headClear:art.top>=bubble.bottom};
   });
   return {width:innerWidth,height:innerHeight,fits:customers.every(p=>p.left>=f.left-.5&&p.right<=f.right+.5),headsClear:customers.every(p=>p.headClear),customers};
  })()`);
  assert.ok(layout.fits&&layout.headsClear,JSON.stringify(layout));layouts.push(layout);
  writeFileSync(join(checks,'interior-game-'+width+'x'+height+'.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
 }
 writeFileSync(join(checks,'interior-appearance.json'),JSON.stringify({portraits,layouts,transparent:true,allDistinct:true,backgroundLoaded:true},null,2));
 console.log('PASS new interior loaded, four genuine transparent sprites, unique portraits, complete heads below bubbles at five viewports');
}
