// 首屏加载性能诊断：本地 HTTP 服务器 + 模拟 iPhone 15 Pro（CPU 4x 降速 + 网络限速），
// 抓取从导航到首页可交互的完整资源瀑布与关键时间节点。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';

const root = resolve('dist');
const extType = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png',
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.svg':'image/svg+xml', '.wav':'audio/wav', '.mp3':'audio/mpeg' };
const server = createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = join(root, rel);
  try {
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('nope'); return; }
    const buf = readFileSync(file);
    res.writeHead(200, { 'Content-Type': extType[extname(file)] || 'application/octet-stream' });
    res.end(buf);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const profile = mkdtempSync(join(tmpdir(), 'kitchen-perf-'));
const fast = process.argv.includes('--fast');
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--disable-background-networking', '--disable-extensions',
  '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=3',
  '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let chromeStderr = '';
chrome.stderr.on('data', chunk => { chromeStderr += chunk.toString(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, seq = 0, sessionId;
const pending = new Map(), errors = [], requests = [];
const send = (method, params = {}, session) => new Promise((resolve, reject) => {
  const id = ++seq; pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, sessionId: session }));
});
try {
  for (let i = 0; i < 100 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await sleep(100);
  if (!existsSync(join(profile, 'DevToolsActivePort'))) throw new Error('Chrome port missing: ' + chromeStderr.slice(-800));
  const [p, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n');
  ws = new WebSocket('ws://127.0.0.1:' + p.trim() + path.trim());
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  const reqStart = new Map();
  let minT = Infinity;
  ws.addEventListener('message', event => {
    const m = JSON.parse(event.data);
    if (m.method === 'Network.requestWillBeSent') { reqStart.set(m.params.requestId, { t: m.params.timestamp, url: m.params.request.url, type: m.params.type }); minT = Math.min(minT, m.params.timestamp); }
    if (m.method === 'Network.loadingFinished') {
      const s = reqStart.get(m.params.requestId);
      if (s) requests.push({ ...s, end: m.params.timestamp, bytes: m.params.encodedDataLength });
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    const w = pending.get(m.id);
    if (w) { pending.delete(m.id); m.error ? w.reject(m.error) : w.resolve(m.result); }
  });
  const target = await send('Target.createTarget', { url: 'about:blank' });
  sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  const cdp = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 3, mobile: true });
  if (!fast) {
    await cdp('Emulation.setCPUThrottlingRate', { rate: 4 });
    // 模拟 4G 移动网络：1.6Mbps 下行 / 750Kbps 上行 / 20ms RTT
    await cdp('Network.emulateNetworkConditions', { offline: false, latency: 20,
      downloadThroughput: 200*1024, uploadThroughput: 90*1024 });
  }
  const t0 = Date.now();
  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
  let interactiveMs = null;
  for (let i = 0; i < 400; i++) {
    const ok = await evaluate("!!(document.querySelector('#homepage:not([hidden])') && !document.querySelector('#home-start').disabled)");
    if (ok) { interactiveMs = Date.now() - t0; break; }
    await sleep(50);
  }
  await sleep(2000); // 收集延迟资源（音效预加载等）
  const nav = await evaluate(`(() => {
    const p = performance.getEntriesByType('navigation')[0] || {};
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    const res = performance.getEntriesByType('resource').map(r => ({
      name: r.name.split('/').slice(-2).join('/'), start: Math.round(r.startTime),
      dur: Math.round(r.duration), kb: Math.round((r.transferSize||r.encodedBodySize)/1024), initiator: r.initiatorType
    }));
    return { dcl: Math.round(p.domContentLoadedEventEnd||0), load: Math.round(p.loadEventEnd||0),
      fcp: fcp?Math.round(fcp.startTime):null, resourceCount: res.length, resources: res };
  })()`);
  console.log(JSON.stringify({
    mode: fast ? 'no-throttle (baseline)' : 'iPhone15Pro-sim (CPU 4x, 1.6Mbps 4G)',
    interactiveMs, nav, errors,
    networkRequests: requests.map(r => ({ url: r.url.split('/').slice(-2).join('/'), type: r.type,
      start: Math.round((r.t-minT)*1000), dur: Math.round((r.end-r.t)*1000), kb: Math.round(r.bytes/1024) })).sort((a,b)=>a.start-b.start)
  }, null, 2));
  await send('Browser.close');
} finally {
  try { ws?.close(); } catch {}
  chrome.kill(); server.close();
}
