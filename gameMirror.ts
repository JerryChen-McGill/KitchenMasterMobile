import { GAME_STAGE_HEIGHT } from './constants';

/** Paint the live game tree, excluding device UI. Only rasterize when it changes.
 * Small cached art keeps each self-contained SVG independent of external URLs. */
export function makeGameMirror(output: HTMLCanvasElement) {
  const game = document.getElementById('game')!;
  const cache = new Map<string,string>();
  const image = new Image();
  const buffer = document.createElement('canvas');
  buffer.width = output.width;
  buffer.height = output.height;
  const ctx = buffer.getContext('2d')!;
  const background = new Image();
  background.src = './assets/restaurant-interior-soft-extended.jpg';
  const symbols = document.getElementById('i-clock')?.closest('svg')?.outerHTML || '';
  const css = Array.from(document.styleSheets).map(sheet => {
    try { return Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n'); }
    catch { return ''; }
  }).join('\n').replace(/url\([^)]*\)/g,'none');
  let dirty = true, pending = false, disabled = false;
  const observer = new MutationObserver(() => { dirty = true; });
  observer.observe(game,{subtree:true,childList:true,attributes:true,characterData:true});

  function inline(img: HTMLImageElement, size: number) {
    if (cache.has(img.src)) return cache.get(img.src)!;
    if (!img.naturalWidth) { dirty = true; return ''; }
    const thumb = document.createElement('canvas');
    const ratio = Math.min(1,size/Math.max(img.naturalWidth,img.naturalHeight));
    thumb.width = Math.max(1,Math.round(img.naturalWidth*ratio));
    thumb.height = Math.max(1,Math.round(img.naturalHeight*ratio));
    const art = thumb.getContext('2d')!;
    art.imageSmoothingQuality = 'high';
    art.drawImage(img,0,0,thumb.width,thumb.height);
    const url = thumb.toDataURL('image/webp',0.96);
    cache.set(img.src,url);
    return url;
  }
  function stop() {
    disabled = true;
    observer.disconnect();
    image.onload = image.onerror = null;
    cache.clear();
  }
  let painted = false;
  const deadline = performance.now() + 1500;
  image.onerror = stop;
  image.onload = () => {
    pending = false;
    try {
      // A data-SVG image can report a device-pixel-scaled intrinsic size in
      // embedded WebViews. Always map the complete game scene to the
      // recording buffer instead of drawing at its intrinsic origin size.
      ctx.drawImage(image,0,0,buffer.width,buffer.height);
      // Some WebViews refuse canvas readback for SVG foreignObject.
      if (ctx.getImageData(5,5,1,1).data[3] !== 255) return stop();
      output.getContext('2d')!.drawImage(buffer,0,0,output.width,output.height);
      painted = true;
    } catch { stop(); }
  };
  function draw() {
    if (disabled) return false;
    // Repeat the last complete frame between UI updates for a regular video cadence.
    if (painted) output.getContext('2d')!.drawImage(buffer,0,0,output.width,output.height);
    else if (performance.now() > deadline) { stop(); return false; }
    if (pending || !dirty || !background.naturalWidth) return true;
    try {
      dirty = false;
      const clone = game.cloneNode(true) as HTMLElement;
      clone.style.transform = 'none';
      clone.style.width = '940px';
      clone.style.height = `${GAME_STAGE_HEIGHT}px`;
      clone.style.maxWidth = 'none';
      clone.style.maxHeight = 'none';
      // The platform's mobile WebView maps CSS pixels inside SVG foreignObject
      // through the physical viewport. Match the live frame's fit scale so a
      // 940px game canvas doesn't get enlarged by (940 / viewportWidth).
      const frame = document.getElementById('frame');
      clone.style.zoom = String(Math.min(1,(frame?.getBoundingClientRect().width || 940) / 940));
      // A flattened SVG has no 3D back-face culling. Keep only the visible face.
      clone.querySelectorAll('.ingredient-face[aria-hidden="true"]').forEach(el => {
        (el as HTMLElement).style.visibility = 'hidden';
      });
      const originals = game.querySelectorAll('img');
      clone.querySelectorAll('img').forEach((node,i) => {
        node.src = inline(originals[i],node.matches('.customer-art,.menu-dish') ? 280 : 200);
      });
      clone.querySelectorAll('[data-rendered]').forEach(node => node.removeAttribute('data-rendered'));
      clone.querySelector('#overlay:not(.open)')?.remove();
      const root = document.createElement('div');
      root.style.cssText = `position:relative;width:940px;height:${GAME_STAGE_HEIGHT}px;overflow:hidden`;
      root.setAttribute('xmlns','http://www.w3.org/1999/xhtml');
      root.innerHTML = symbols;
      root.appendChild(clone);
      const style = document.createElement('style');
      style.textContent = css + ' .scene::before{background-image:url(' + inline(background,1440) +
        ')} .ingredient-turn,.ingredient-back{transform:none!important} .game{font:800 27px "Source Han Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;color:var(--ink)} *{animation:none!important;transition:none!important}';
      root.prepend(style);
      const xml = new XMLSerializer().serializeToString(root);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" style="width:'+output.width+'px;height:'+output.height+'px" width="'+output.width+'" height="'+output.height+
        '" viewBox="0 0 940 '+GAME_STAGE_HEIGHT+'" preserveAspectRatio="none"><foreignObject width="940" height="'+GAME_STAGE_HEIGHT+'">'+xml+'</foreignObject></svg>';
      pending = true;
      image.src = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    } catch { stop(); }
    return !disabled;
  }
  return {draw,stop,isReady:()=>painted};
}
