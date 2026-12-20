import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ingredientMarkup } from '../KichenBridge';
import { clearStationDish, equipCookware } from '../gameTransitions';
import { RESTAURANTS, createInitialCookwareInventory, createInitialInventory } from '../restaurants';
import type { GameState } from '../types';
import { chooseCustomerPortrait, CUSTOMER_PORTRAITS, getMaxCustomers } from '../customerRoster';
import { parseBestBalance, validBalance } from '../useBestBalance';

const restaurant = RESTAURANTS.chinese;
assert.equal(parseBestBalance(''),null);
assert.equal(parseBestBalance(null),null);
assert.equal(parseBestBalance('{"version":1,"bestBalance":286.5}'),286.5);
assert.throws(()=>parseBestBalance('{"version":1,"bestBalance":"286.5"}'));
assert.throws(()=>parseBestBalance('{"version":2,"bestBalance":286.5}'));
assert.equal(validBalance(-1),false);assert.equal(validBalance(Infinity),false);
console.log('PASS best-balance empty, valid and corrupted records');
const initial: GameState = {
  money: 100, inventory: createInitialInventory(restaurant),
  cookwareInventory: createInitialCookwareInventory(restaurant), activeOrders: [], pendingDeliveries: [],
  stoves: Array.from({ length: 4 }, (_, id) => ({
    id, cookwareId: restaurant.initialCookwareIds[id] ?? null, isInstalled: id < 2,
    installTimeLeft: 0, isCooking: false, isDone: false, dishId: null, orderId: null,
    timeRemaining: 0, cookTimeTotal: 0, progress: 0,
  })),
  popularity: 100, unavailableRecipeIds: [], timeLeft: 480, gameStatus: 'playing', isPaused: false,
};

const bought = equipCookware(initial, restaurant, 1, 'wok-pan');
assert.equal(bought.state.money, 55);
assert.equal(bought.state.stoves[1].cookwareId, 'wok-pan');
assert.equal(bought.state.cookwareInventory['boiling-pot'], 1);
const reused = equipCookware(bought.state, restaurant, 1, 'boiling-pot');
assert.equal(reused.state.money, 55);
assert.equal(reused.state.cookwareInventory['wok-pan'], 1);
assert.equal(reused.state.cookwareInventory['boiling-pot'], 0);
assert.equal(equipCookware(initial, restaurant, 2, 'wok-pan').state, initial);
assert.equal(equipCookware({ ...initial, isPaused: true }, restaurant, 1, 'wok-pan').error, '请先继续营业');
assert.equal(equipCookware({ ...initial, money: 0 }, restaurant, 1, 'wok-pan').state.money, 0);
console.log('PASS cookware purchase, reuse and guards');

const withDish: GameState = { ...initial,
  activeOrders: [{ id: 'order-1', dishId: restaurant.recipes[0].id, expiryTime: 30, maxTime: 80,
    type: 'normal', portraitId: 'normal', isUrgent: false, urgentTimeLeft: 0, isCooking: true }],
  stoves: initial.stoves.map((stove, id) => id === 0 ? { ...stove, isCooking: true, dishId: restaurant.recipes[0].id,
    orderId: 'order-1', timeRemaining: 10, cookTimeTotal: 28, progress: 64 } : stove),
};
const cleared = clearStationDish(withDish, 0);
assert.equal(cleared.stoves[0].isCooking, false);
assert.equal(cleared.stoves[0].dishId, null);
assert.equal(cleared.activeOrders[0].isCooking, false);
assert.equal(clearStationDish({ ...withDish, isPaused: true }, 0).stoves[0].isCooking, true);
console.log('PASS cancel cooking restores order');

assert.deepEqual([0, 25, 26, 50, 51, 75, 76, 100].map(getMaxCustomers), [1, 1, 2, 2, 3, 3, 4, 4]);
let customers = Array.from({ length: 4 }, (_, index) => ({ ...withDish.activeOrders[0], id: `guest-${index}`, portraitId: CUSTOMER_PORTRAITS[index] }));
for (let cycle = 0; cycle < 100; cycle++) {
  const survivors = customers.filter((_, index) => index !== cycle % 4);
  const portraitId = chooseCustomerPortrait(survivors, () => 0);
  customers = [...survivors, { ...withDish.activeOrders[0], id: `replacement-${cycle}`, portraitId }];
  assert.equal(new Set(customers.map(order => order.portraitId)).size, 4, 'Initial/replacement customers must have distinct portraits');
  assert.ok(customers.every(order => order.type === 'normal'), 'Portrait allocation must preserve gameplay customer types');
}
assert.throws(() => chooseCustomerPortrait(customers), /最多容纳四位/);
console.log('PASS popularity capacities, unique replacement portraits, and independent customer types');

const rice = restaurant.ingredients.rice!;
const zero = ingredientMarkup(rice, 0, false, 100, 0, 0);
assert.match(zero, /is-empty/);
assert.match(zero, /class="price-tag"[^>]*>￥3</);
assert.match(zero, /data-buy="rice"/);
assert.ok(!/data-buy="rice"[^>]+disabled/.test(zero));
const pending = ingredientMarkup(rice, 2, false, 100, 1, 5);
assert.match(pending, /class="price-tag"[^>]*>￥3</);
assert.match(pending, /is-delivering/);
assert.match(pending, /delivery-countdown/);
assert.ok(pending.includes('</svg>5</span>'));
assert.ok(!pending.includes('◷'));
assert.ok(pending.includes('stroke-dashoffset="62.5"'));
assert.ok(pending.includes('--next-offset:50'));
assert.ok(ingredientMarkup(rice, 2, false, 100, 1, 1).includes('--next-offset:0'));
assert.ok(ingredientMarkup(rice, 2, true, 100, 1, 5).includes('animation-play-state:paused'));
console.log('PASS ingredient price tag, empty state and delivery countdown ring');

const project = process.cwd();
const source = join(project, '..', 'Kichen UI');
const live = readFileSync(join(project, 'index.html'), 'utf8');
assert.match(live,/\.ingredient-face \{[^}]*rgba\(193,234,250/);
assert.match(live,/\.ingredient-grid \{[^}]*height:391px[^}]*grid-template-columns:repeat\(5/);
assert.match(live,/\.freezer-base \{[^}]*height:42px/);
assert.match(live,/\.frame \{[^}]*height:1635px/);
assert.match(live,/restaurant-interior-soft-extended\.jpg/);
// These four dish illustrations were intentionally enlarged for this project.
// Keep them as project overrides instead of reverting to the older Kichen UI artwork.
const enlargedDishArt = new Set([
  'cabbage-tofu-soup.png',
  'chicken-noodle-soup.png',
  'kung-pao-chicken.png',
  'tomato-egg.png',
]);
for (const name of readdirSync(join(source, 'assets'))) {
  if (enlargedDishArt.has(name)) {
    assert.ok(readFileSync(join(project, 'public', 'assets', name)).length > 0, `Enlarged dish art ${name} must exist`);
    continue;
  }
  assert.deepEqual(readFileSync(join(project, 'public', 'assets', name)), readFileSync(join(source, 'assets', name)), `Kichen UI asset ${name} changed`);
}
console.log('PASS original ingredient content layout and source artwork preserved; freezer frame and background extension applied');

import { createVideoExport } from '../videoExport';

async function testExport() {
  const uri = 'data:video/mp4;base64,' + Buffer.from('0000ftypisom').toString('base64');
  const read = async () => uri;
  const cover = () => 'data:image/jpeg;base64,AAAA';
  const active = () => false;
  const ok = {results:[{errCode:0}]};
  const invalid = {errCode:10001,errMsg:'invalid parameter'};
  for (const bad of ['test.mp4','file:///tmp/test.mp4','blob:invalid',' ',null]) {
    const calls:string[] = [];
    const send = createVideoExport();
    const host = {miniTool:{
      writeTempFile: async () => { if (bad===null) throw invalid; return {filePath:bad}; },
      saveMediaToPhotosAlbum: async ({items}) => {calls.push(items[0].filePath); return ok;},
      postNote: async note => {calls.push(note.mediaInfo.video_resources.video_url);}
    }};
    await send(host,true,read,cover,'test',active);
    await send(host,false,read,cover,'test',active);
    assert.deepEqual(calls,[uri,uri]);
  }
  const path='xhsfile://tmp/video.mp4';
  const writes:string[]=[];
  const notes:any[]=[];
  const tool={
    writeTempFile: async () => ({filePath:path}),
    saveMediaToPhotosAlbum: async ({items}) => {
      writes.push(items[0].filePath);
      return writes.length===1 ? {results:[{errCode:50203}]} : ok;
    },
    postNote: async note => {notes.push(note.mediaInfo.video_resources); if(notes.length===1) throw invalid;}
  };
  const send=createVideoExport();
  await send({miniTool:tool},false,read,cover,'test',active);
  assert.deepEqual(writes,[path,uri]);
  assert.deepEqual(notes,[{video_url:uri,cover_url:cover()},{video_url:uri}]);
  let count=0;
  const denied=await createVideoExport()({miniTool:{...tool,saveMediaToPhotosAlbum:async()=>{
    count++; throw {errCode:20001};
  }}},false,read,cover,'test',active);
  assert.match(denied,/相册权限/);
  assert.equal(count,1);
  assert.equal(notes.length,2);
  const broken={miniTool:{...tool,saveMediaToPhotosAlbum:async()=>({results:[invalid]})}};
  assert.match(await createVideoExport()(broken,true,read,cover,'test',active),/保存到相册失败（10001）/);
  assert.match(await createVideoExport()(broken,false,read,cover,'test',active),/未保存到相册/);
  assert.equal(notes.length,3);
  console.log('PASS invalid video paths, temp failure, expired reference, cover rejection, denied permissions and independent post');
}
testExport().catch(error=>{ console.error(error); process.exitCode=1; });

import {sendResultPoster} from '../resultPoster';
async function testPosterExport() {
  const image='data:image/jpeg;base64,AAAA',notes:any[]=[];
  const invalid={errCode:50203,errMsg:'expired file'};
  const host={miniTool:{
    writeTempFile:async()=>({filePath:'xhsfile://tmp/result.jpg'}),
    postNote:async note=>{notes.push(note);if(notes.length===1)throw invalid;},
  }};
  assert.match(await sendResultPoster(host,image,260.5,()=>false),/已打开图片笔记/);
  assert.deepEqual(notes.map(note=>note.mediaInfo.image_resources[0].url),['xhsfile://tmp/result.jpg',image]);
  assert.equal(notes[1].pageType,'photo_publish');
  assert.ok(notes[1].content.includes('￥260.5')&&!notes[1].content.includes('累计营业额'));
  await sendResultPoster(host,image,260.5,()=>true);
  assert.equal(notes.length,2,'A stale round must not open the editor');
  assert.match(await sendResultPoster(undefined,image,160,()=>false),/手机小红书/);
  assert.match(await sendResultPoster({miniTool:{postNote:async()=>{throw {errCode:20001}}}},image,160,()=>false),/权限/);
  console.log('PASS result poster note, expired reference recovery, cancellation and denied permissions');
}
testPosterExport().catch(error=>{console.error(error);process.exitCode=1;});
