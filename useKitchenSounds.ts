import { useCallback, useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';

export type KitchenSound = 'pot' | 'coin-spend' | 'coin-earn' | 'customer-negative' | 'cook-error' | 'ingredient-buy' | 'shift-bell' | 'menu-open' | 'menu-close';
const sources: Record<KitchenSound,string> = {
  pot:'./assets/sfx/pot.wav',
  'coin-spend':'./assets/sfx/coin-spend.wav',
  'coin-earn':'./assets/sfx/coin-earn.wav',
  'customer-negative':'./assets/sfx/customer-negative.wav',
  'cook-error':'./assets/sfx/kitchen-master-error.mp3',
  'ingredient-buy':'./assets/sfx/ingredient-buy.mp3',
  'shift-bell':'./assets/sfx/shift-bell.wav',
  'menu-open':'./assets/sfx/menu-open.wav',
  'menu-close':'./assets/sfx/menu-close.wav',
};
const names = Object.keys(sources) as KitchenSound[];
const levels: Record<KitchenSound,number> = {
  // pot 现同时承担「开始烹饪」反馈，提高到与其他采样音效一致的响度（RMS≈0.084*0.8≈0.067）。
  pot:0.8, 'coin-spend':0.3, 'coin-earn':0.72, 'customer-negative':0.55, 'cook-error':0.55, 'ingredient-buy':0.55, 'shift-bell':1, 'menu-open':0.65, 'menu-close':0.65,
};

// `tap` is the recording bus owned by the shift recorder. When present, every
// effect is fanned into it so the exported video carries the same SFX the
// player hears (even while local playback is muted).
export function useKitchenSounds(muted: boolean, context: MutableRefObject<AudioContext | null>, tap: MutableRefObject<AudioNode | null>) {
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const bank = useRef(new Map<KitchenSound,AudioBuffer>());
  const loading = useRef(new Set<KitchenSound>());
  const active = useRef(new Set<AudioBufferSourceNode>());
  const recent = useRef(new Map<KitchenSound,number>());
  const alive = useRef(true);

  const prepare = useCallback(() => {
    if (!window.AudioContext) return;
    try {
      const ctx = context.current ||= new AudioContext();
      names.forEach(name => {
        if (bank.current.has(name) || loading.current.has(name)) return;
        loading.current.add(name);
        const request = new XMLHttpRequest();
        request.open('GET',sources[name]);
        request.responseType = 'arraybuffer';
        request.onload = () => {
          if (!alive.current || !request.response?.byteLength) {loading.current.delete(name);return;}
          ctx.decodeAudioData(request.response, buffer => {
            if (alive.current) bank.current.set(name,buffer);
            loading.current.delete(name);
          }, () => loading.current.delete(name));
        };
        request.onerror = () => loading.current.delete(name);
        request.send();
      });
    } catch { /* Optional audio must not interrupt a shift. */ }
  },[context]);

  const play = useCallback((name: KitchenSound) => {
    prepare();
    // `document.hidden` still suspends the shift recording, so keep that guard.
    // Muting only silences the speakers: effects must stay audible in the video.
    if (document.hidden || !alive.current) return;
    const ctx = context.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const buffer = bank.current.get(name);
    if (!buffer || active.current.size >= 6) return;
    const now = performance.now();
    const gap = name.startsWith('customer-') ? 1100 : name === 'coin-earn' ? 160 : 55;
    if (now-(recent.current.get(name) ?? -Infinity) < gap) return;
    recent.current.set(name,now);
    try {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      gain.gain.value = levels[name];
      source.connect(gain);
      // Local speakers respect the mute switch; the recorder tap always does not.
      if (!mutedRef.current) gain.connect(ctx.destination);
      const bus = tap.current;
      if (bus) gain.connect(bus);
      active.current.add(source);
      source.onended = () => {
        active.current.delete(source);
        source.disconnect();gain.disconnect();
      };
      source.start();
    } catch { /* Continue play on unsupported devices. */ }
  },[prepare,context,tap]);

  const stop = useCallback(() => {
    active.current.forEach(source => {try {source.stop();} catch {}});
    active.current.clear();
    recent.current.clear();
  },[]);
  useEffect(() => {
    alive.current = true;
    // 推迟到浏览器空闲后再预取音效；
    // play() 内部仍会调用 prepare()，因此首次音效不受影响。
    const idle = (window as Window & {requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number}).requestIdleCallback;
    let timer = 0;
    if (typeof idle === 'function') timer = idle(() => { if (alive.current) prepare(); }, { timeout: 1500 });
    else timer = window.setTimeout(() => { if (alive.current) prepare(); }, 1200);
    const visibility = () => {if (document.hidden) stop();};
    document.addEventListener('visibilitychange',visibility);
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
      stop();
      document.removeEventListener('visibilitychange',visibility);
    };
  },[prepare,stop]);
  useEffect(() => {if (muted) stop();},[muted,stop]);
  return {play,stop};
}
