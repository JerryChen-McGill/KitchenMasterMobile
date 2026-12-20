import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export async function checkSounds({value,click,waitFor,sleep,checks}) {
  await value(`{
    window.soundLog=[];
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args) {
      const map={'0.38':'pot','0.22':'spend','0.88':'earn','0.67':'sigh'};
      const kind=map[String(Math.round((this.buffer?.duration||0)*1000)/1000)];
      if(kind) soundLog.push({kind,gain:this._testGain,t:performance.now()});
      return start.apply(this,args);
    };
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(target,...args){
      if(this instanceof AudioBufferSourceNode && target instanceof GainNode) this._testGain=target.gain.value;
      return connect.call(this,target,...args);
    };
  }`);
  await sleep(1000);
  await click('[data-action=start]');
  await waitFor("document.querySelector('.tutorial-open')",'tutorial');
  await click('#modal-content [data-action=close]');
  await click('[data-stove="0"]');
  await click('#close-modal');
  assert.equal(await value("soundLog.filter(x=>x.kind==='pot').length"),1);
  await click('[data-buy=rice]');
  assert.equal(await value("soundLog.filter(x=>x.kind==='spend').length"),1);
  await click('#settings');
  await click('[data-action=sound]');
  await click('#close-modal');
  const count=await value('soundLog.length');
  await click('[data-stove="0"]');
  await click('#close-modal');
  await click('[data-buy=rice]');
  assert.equal(await value('soundLog.length'),count,'Mute blocks cookware and purchase sounds');
  await click('#settings');
  await click('[data-action=sound]');
  await click('#close-modal');
  await click('[data-stove="0"]');
  await click('[data-action="remove:0"]');
  await sleep(100);
  await click('[data-stove="0"]');
  await click('[data-action="equip:wok-pan"]');
  assert.ok(await value("soundLog.filter(x=>x.kind==='pot').length>=4"));
  await click('[data-order]');
  await waitFor("document.querySelector('.stove.is-cooking')",'cook order');
  // Reset the existing interval by pausing, then run business ticks faster.
  await click('#pause');
  await value(`window.setInterval=((native)=>(fn,ms,...args)=>native(fn,ms===1000?20:ms,...args))(window.setInterval)`);
  await click('#pause');
  await waitFor("soundLog.some(x=>x.kind==='earn')",'automatic sale',160);
  await waitFor("soundLog.some(x=>x.kind==='sigh')",'expired customer',160);
  const log=await value('soundLog');
  assert.equal(log.filter(x=>x.kind==='earn').length,1,'One reward for a completed order');
  assert.ok(log.find(x=>x.kind==='earn').gain>log.find(x=>x.kind==='spend').gain);
  writeFileSync(join(checks,'sound-events.json'),JSON.stringify(log,null,2));
  console.log('PASS pot click, remove and equip, spend, mute, automatic sale with coin reward, negative expiry cue and reward volume');
}
