// 完整首屏诊断：测量到"网络安静 + 主线程空闲"，并单独测 app.js 的解析执行耗时。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';

const root = resolve(process.argv.includes('--dir') ? process.argv[process.argv.indexOf('--dir')+1] : 'dist');
const extType = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg',
  '.svg':'image/svg+xml','.wav':'audio/wav','.mp3':'audio/mpeg','.webp':'image/webp' };
const server = createServer((req,res)=>{
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,'')||'index.html';
  const file = join(root,rel);
  try { if(!existsSync(file)||!statSync(file).isFile()){res.writeHead(404);res.end();return;}
    const buf=readFileSync(file); res.writeHead(200,{'Content-Type':extType[extname(file)]||'application/octet-stream'}); res.end(buf);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const port=server.address().port;
const profile=mkdtempSync(join(tmpdir(),'kitchen-perf-full-'));
const throttle=!process.argv.includes('--fast');
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless=new','--remote-debugging-port=0','--no-first-run','--no-default-browser-check',
  '--disable-gpu','--disable-background-networking','--disable-extensions','--autoplay-policy=no-user-gesture-required',
  '--force-device-scale-factor=3','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws,seq=0,sessionId;const pending=new Map(),errors=[];
const send=(method,params={},session)=>new Promise((res,rej)=>{const id=++seq;pending.set(id,{res,rej});ws.send(JSON.stringify({id,method,params,sessionId:session}));});
try{
  for(let i=0;i<100&&!existsSync(join(profile,'DevToolsActivePort'));i++)await sleep(100);
  const [p,path]=readFileSync(join(profile,'DevToolsActivePort'),'utf8').trim().split('\n');
  ws=new WebSocket('ws://127.0.0.1:'+p.trim()+path.trim());
  await new Promise(r=>ws.addEventListener('open',r,{once:true}));
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);
    const w=pending.get(m.id);if(w){pending.delete(m.id);m.error?w.rej(m.error):w.res(m.result);}});
  const target=await send('Target.createTarget',{url:'about:blank'});
  sessionId=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
  const cdp=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:3,mobile:true});
  if(throttle){await cdp('Emulation.setCPUThrottlingRate',{rate:4});
    await cdp('Network.emulateNetworkConditions',{offline:false,latency:20,downloadThroughput:200*1024,uploadThroughput:90*1024});}
  const t0=Date.now();
  await cdp('Page.navigate',{url:`http://127.0.0.1:${port}/index.html`});
  let interactiveMs=null;
  // 1) 等首页按钮可交互
  for(let i=0;i<500;i++){if(await evaluate("!!(document.querySelector('#homepage:not([hidden])')&&!document.querySelector('#home-start').disabled)")){interactiveMs=Date.now()-t0;break;}await sleep(50);}
  // 2) 等所有图片 decode 完成（naturalWidth>0）+ 网络稳定 800ms
  let imagesReadyMs=null, stableSince=Date.now(), lastCount=-1;
  for(let i=0;i<600;i++){
    const s=await evaluate(`(()=>{const imgs=[...document.images];return {n:imgs.length,done:imgs.filter(x=>x.complete&&x.naturalWidth>0).length,pending:performance.getEntriesByType('resource').filter(r=>/\\.(png|jpg|svg)/i.test(r.name)&&r.responseEnd===0).length};})()`);
    if(s.n>0&&s.done===s.n&&s.pending===0){if(s.n===lastCount){if(Date.now()-stableSince>800){imagesReadyMs=Date.now()-t0;break;}}else{stableSince=Date.now();lastCount=s.n;}}
    else stableSince=Date.now();
    await sleep(100);
  }
  const r=await evaluate(`(()=>{
    const nav=performance.getEntriesByType('navigation')[0]||{};
    const js=performance.getEntriesByType('resource').find(x=>/app\\.js/.test(x.name));
    const fcp=performance.getEntriesByName('first-contentful-paint')[0];
    const res=performance.getEntriesByType('resource');
    return {dcl:Math.round(nav.domContentLoadedEventEnd||0),load:Math.round(nav.loadEventEnd||0),fcp:fcp?Math.round(fcp.startTime):null,
      jsFetch:js?Math.round(js.responseEnd-js.startTime):null,jsSize:js?Math.round((js.transferSize||js.encodedBodySize)/1024):null,
      jsStart:js?Math.round(js.startTime):null,jsEnd:js?Math.round(js.responseEnd):null,
      count:res.length,totalKB:Math.round(res.reduce((a,x)=>a+(x.transferSize||x.encodedBodySize),0)/1024),
      imgKB:Math.round(res.filter(x=>/\\.(png|jpg|svg|webp)/i.test(x.name)).reduce((a,x)=>a+(x.transferSize||x.encodedBodySize),0)/1024),
      imgCount:res.filter(x=>/\\.(png|jpg|svg|webp)/i.test(x.name)).length,
      lastResourceEnd:Math.round(Math.max(...res.map(x=>x.responseEnd||0)))};
  })()`);
  console.log(JSON.stringify({mode:throttle?'iPhone15Pro-sim(CPU4x,1.6Mbps4G,DPR3)':'baseline',interactiveMs,imagesReadyMs,errors,...r},null,2));
  await send('Browser.close');
}finally{try{ws?.close();}catch{}chrome.kill();server.close();}
