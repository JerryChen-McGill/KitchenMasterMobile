import { createVideoExport, getVideoHost } from './videoExport';
import { finalizeMovie, type RecordingPart } from './finalizeMovie';
import { makeGameMirror } from './gameMirror';
import { useEffect, useRef, useState } from 'react';
import type { GameState, CustomerType, IngredientId } from './types';
import { RESTAURANTS } from './restaurants';
import { GAME_STAGE_HEIGHT } from './constants';

const kitchen = RESTAURANTS.chinese;
const limit = 7 * 1024 * 1024;
type Portraits = Record<CustomerType, string>;

function makeScene(portraits: Portraits) {
  const canvas = document.createElement('canvas');
  canvas.width = 940;
  canvas.height = GAME_STAGE_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  const images = new Map<string, HTMLImageElement>();
  function art(src: string, x: number, y: number, size: number) {
    if (!src) return;
    let image = images.get(src);
    if (!image) {
      image = new Image();
      image.src = src;
      images.set(src, image);
    }
    if (image.complete && image.naturalWidth) {
      const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      ctx.drawImage(image, x-w/2, y-h/2, w, h);
    }
  }
  function box(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color;
    ctx.fillRect(x,y,w,h);
  }
  function label(value: string, x: number, y: number, size = 14, color = '#602b19', width = 360) {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px "Source Han Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(value,x,y,width);
  }
  function draw(s: GameState) {
    // The simplified fallback uses its original logical coordinates.
    ctx.setTransform(canvas.width/384,0,0,canvas.height/640,0,0);
    const end = s.gameStatus === 'ended';
    box(0,0,384,640,'#843322');
    label('厨房大师 · 中餐厅',192,36,24,'#ffedb8');
    box(0,52,384,40,'#ffda88');
    const time = Math.floor(s.timeLeft/60) + ':' + String(s.timeLeft%60).padStart(2,'0');
    label('资金 ￥' + s.money.toFixed(1) + '     人气 ' + s.popularity + '%     ' + (end ? '打烊啦' : time),192,78,17);
    s.activeOrders.forEach((order,i) => {
      const dish = kitchen.recipes.find(r => r.id === order.dishId);
      const x = 54+i*92;
      box(x-44,104,88,184,'#fff3cf');
      art(portraits[order.portraitId],x,149,86);
      art(dish?.image,x,215,62);
      label(dish?.name,x,264,14,'#692818',84);
      box(x-38,274,76,6,'#e4c4a1');
      box(x-38,274,76*Math.max(0,order.expiryTime/order.maxTime),6,order.expiryTime<=20?'#dc3920':'#649147');
    });
    s.stoves.forEach((stove,i) => {
      const x = 54+i*92;
      const pot = kitchen.cookwareTypes.find(p => p.id === stove.cookwareId);
      const dish = kitchen.recipes.find(r => r.id === stove.dishId);
      box(x-44,300,88,122,stove.isDone?'#dcf1ac':'#ffdda3');
      art(dish?.image || pot?.visualAsset,x,342,76);
      label(dish?.name || pot?.name || (stove.isInstalled?'空灶台':'待建造'),x,390,14,'#602b19',82);
      label(stove.isDone?'可上菜':stove.isCooking?stove.timeRemaining+' 秒':stove.installTimeLeft?'安装中':'',x,412,15,'#a72814');
    });
    box(10,434,364,146,'#fff3cf');
    Object.values(kitchen.ingredients).forEach((item,i) => {
      const x = 46+i%5*73, y = 460+Math.floor(i/5)*72;
      art(item.image || './assets/'+item.id+'.png',x,y,46);
      label(item.name+' ×'+s.inventory[item.id as IngredientId],x,y+39,13,'#602b19',70);
    });
    label('店铺余额  ￥'+s.money.toFixed(1),192,620,22,'#ffedb8');
  }
  return { canvas, draw };
}

function dataURI(blob: Blob): Promise<string> {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取视频'));
    reader.readAsDataURL(blob);
  });
}

export function useShiftVideo(state: GameState, portraits: Portraits, sound: React.MutableRefObject<AudioContext>, bgmUrl: string, tap: React.MutableRefObject<AudioNode | null>, inTutorial: boolean) {
  const [recordingMessage, message] = useState('');
  const [isSharingRecording, busy] = useState(false);
  const [ready, setReady] = useState(false);
  // 0-100 drives the progress shown while a clip is recorded, finalized and shared.
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoBusy, setVideoBusy] = useState(false);
  // Decode the same WAV as the game. This branch never connects to speakers
  // or to the button oscillators, even when the player mutes local playback.
  const music = useRef<AudioBuffer>(null);
  const musicLoading = useRef<Promise<void>>(null);
  function prepareMusic() {
    if (music.current || musicLoading.current) return musicLoading.current || Promise.resolve();
    musicLoading.current = new Promise<void>(resolve => {
    const done = () => { musicLoading.current = null; resolve(); };
    try {
      const context = sound.current ||= new AudioContext();
      void context.resume().catch(() => {});
      const request = new XMLHttpRequest();
      request.open('GET', bgmUrl);
      request.responseType = 'arraybuffer';
      request.onload = () => {
        if (request.response?.byteLength) context.decodeAudioData(request.response,
          buffer => {
            // The original 7.89 s WAV ends on a fade. Keep all 32 quarter-second
            // pulses at their original pitch, restoring the missing 110 ms rest.
            const frames = Math.round(32 * 0.25 * buffer.sampleRate);
            if (buffer.length >= frames) { music.current = buffer; done(); return; }
            const loop = context.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
            for (let c = 0; c < buffer.numberOfChannels; c++) {
              loop.getChannelData(c).set(buffer.getChannelData(c));
            }
            music.current = loop;
            done();
          }, done);
        else done();
      };
      request.onerror = request.ontimeout = done;
      request.timeout = 5000;
      request.send();
    } catch { done(); }
    });
    return musicLoading.current;
  }
  const session = useRef<ReturnType<typeof createSession>>(null);

  function createSession() {
    const scene = makeScene(portraits);
    const parts: RecordingPart[] = [];
    let stream: MediaStream, recorder: MediaRecorder, timer: number;
    let mirror: ReturnType<typeof makeGameMirror>;
    let musicNode: AudioBufferSourceNode;
    // The recorder's audio destination doubles as the shared bus that the
    // sound hooks fan their effects into. Only owning session may clear it.
    let recordBus: MediaStreamAudioDestinationNode;
    let bytes = 0, disposed = false, finished = false, paused = false, failed = false;
    let blob: Blob, sharing = false;
    // A share/save request made while the clip is still being generated is
    // queued here and released automatically once finalizeMovie resolves.
    let queuedShare: boolean | null = null;
    let muxTick = 0, queueWatch = 0;
    const sendVideo = createVideoExport();
    let current: GameState;
    const seconds = 20;
    let activeMilliseconds = 0, lastTick = 0;
    let mimeType = '', segmentStartedAt = 0, pendingParts = 0, encoding = false;
    let endPart = () => {};
    function release() {
      clearInterval(timer);
      clearInterval(muxTick);
      clearTimeout(queueWatch);
      mirror?.stop();
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach(track => track.stop());
      if (musicNode) {
        try { musicNode.stop(); } catch { /* Encoder setup failed before audio started. */ }
        musicNode.disconnect();
        musicNode = null;
      }
      if (recordBus && tap.current === recordBus) tap.current = null;
    }
    function dispose() {
      disposed = true;
      release();
      parts.length = 0;
    }
    function fail(reason = '当前设备无法录制带背景音乐的 MP4。') {
      if (disposed) return;
      failed = true;
      queuedShare = null;
      busy(false);
      setVideoBusy(false);
      dispose();
      message(reason);
    }
    function finish() {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      mirror?.stop();
      // Wait for the encoder's final data/stop events before closing its tracks.
      endPart();
      void complete();
    }
    async function complete() {
      if(!finished||pendingParts||encoding||disposed)return;
      encoding=true;release();
      if(!bytes||bytes>limit)return fail('录制文件大小异常，未生成可发布的视频。');
      // finalization has no native progress events; crawl toward 85% so the
      // user can see work in progress instead of a frozen screen.
      setVideoProgress(72);
      message('正在整理本局视频… 72%');
      muxTick = window.setInterval(() => setVideoProgress(p => Math.min(85,p+1)),900);
      try {
        const movie=await finalizeMovie(parts.filter(Boolean),seconds);
        clearInterval(muxTick);
        if(disposed)return;
        parts.length=0;
        if(movie.blob.size>limit)return fail('视频超过 7 MB，无法发布。');
        if(activeMilliseconds>=19000&&movie.duration<19)return fail('本局前20秒视频不完整，请重新开局录制。');
        blob=movie.blob;setReady(true);setVideoProgress(88);setVideoBusy(false);
        message('视频已准备好（含背景音乐与操作音效）。');
        // If the player already asked to share/save while it was generating,
        // fulfill that request now instead of dropping it.
        if(queuedShare!==null){
          const saveOnly=queuedShare;queuedShare=null;
          void publish(saveOnly);
        }
      } catch(error) {
        console.warn('Video finalization failed',error);
        fail('无法整理本局视频的音画时间轴，请重新开局录制。');
      }
    }
    function beginPart() {
      const chunks:Blob[]=[];
      const index=parts.length;parts.push(null);pendingParts++;
      // The taller portrait stage needs ~2 Mbps to keep the HUD text crisp. 20 s stays
      // near 5 MB, safely under the 7 MB publish cap; the mix now also carries SFX.
      const part=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:2000000,audioBitsPerSecond:128000});
      recorder=part;segmentStartedAt=performance.now();
      let length=0;
      endPart=()=>{
        if(part.state==='inactive')return;
        length=(performance.now()-segmentStartedAt)/1000;
        part.stop();
      };
      part.onerror=()=>fail('此设备中断了视频录制。');
      part.ondataavailable=e=>{
        if(disposed||!e.data.size)return;
        bytes+=e.data.size;chunks.push(e.data);
        if(bytes>limit-300000&&!finished)finish();
      };
      part.onstop=()=>{
        if(disposed)return;
        parts[index]={blob:new Blob(chunks,{type:'video/mp4'}),seconds:length};
        pendingParts--;void complete();
      };
      // Start from a complete live mirror when available; only use the full
      // stage fallback if the SVG mirror could not be rendered.
      if (mirror?.isReady()) mirror.draw(); else scene.draw(current);
      part.start(1000);
    }
    function start(s: GameState) {
      try {
        mimeType = ['video/mp4;codecs="avc1.42E028,mp4a.40.2"', 'video/mp4']
          .find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) return fail();
        const context = sound.current;
        if (!context) return fail('当前设备无法录制游戏配乐。');
        void context.resume().catch(() => {});
        const destination = recordBus = context.createMediaStreamDestination();
        tap.current = destination;
        const volume = context.createGain();
        volume.gain.value = 0.5;
        volume.connect(destination);
        // Preserve the stage's pixel grid, especially the timer and inventory text.
        scene.canvas.width = 940;
        scene.canvas.height = GAME_STAGE_HEIGHT;
        stream = scene.canvas.captureStream(6);
        const videoTrack = stream.getVideoTracks()[0];
        if ('contentHint' in videoTrack) videoTrack.contentHint = 'detail';
        stream.addTrack(destination.stream.getAudioTracks()[0]);
        mirror = makeGameMirror(scene.canvas);
        const render = () => {
          if (recorder.state !== 'recording') return;
          const now = performance.now();
          activeMilliseconds += now-lastTick;
          lastTick = now;
          if (activeMilliseconds >= seconds*1000) { finish(); return; }
          try { if (!mirror.draw()) scene.draw(current); } catch { fail(); }
        };
        const connectMusic = () => {
          if (disposed || finished) return;
          if (!music.current) return fail('无法读取游戏背景音乐，请重新打开游戏。');
          musicNode = context.createBufferSource();
          musicNode.buffer = music.current;
          musicNode.loop = true;
          musicNode.connect(volume);
          if (paused) musicNode.playbackRate.value = 0;
          musicNode.start(0,(activeMilliseconds/1000)%music.current.duration);
        };
        beginPart();
        lastTick = performance.now();
        if (music.current) connectMusic(); else void prepareMusic()?.then(connectMusic);
        message('正在录制本局片段…');
        setVideoBusy(true);
        render();
        timer = window.setInterval(render, 200);
      } catch {
        if (recorder) recorder.onstop = null;
        release();
        fail('此设备无法启动视频录制。');
      }
    }
    function update(s: GameState) {
      current = s;
      if (disposed || finished) return;
      try {
        if (s.gameStatus === 'ended') {
          if (!recorder) return fail();
          finish();
        } else if (s.isPaused || document.hidden) {
          if (recorder?.state === 'recording') {
            activeMilliseconds += performance.now()-lastTick;
            endPart();
            if (musicNode) musicNode.playbackRate.value = 0;
            paused = true;
          }
        } else if (!recorder) start(s);
        else if (paused) {
          if (musicNode) musicNode.playbackRate.value = 1;
          beginPart();
          lastTick = performance.now();
          paused = false;
        }
      } catch { fail(); }
    }
    async function publish(saveOnly: boolean) {
      if (sharing || !blob || disposed) return;
      sharing = true;
      busy(true);
      const stageProgress: Record<string,number> = {
        '检查客户端':90, '准备视频':93, '保存到相册':96, '打开笔记编辑页':98
      };
      try {
        const result = await sendVideo(getVideoHost(), saveOnly, () => dataURI(blob),
          () => scene.canvas.toDataURL('image/jpeg',0.85),
          '本局店铺余额达到 ￥'+current.money.toFixed(1)+'！\n\n#小红书小工具 #厨房大师 #模拟经营',
          () => disposed,
          stage => {
            const p = stageProgress[stage] ?? 95;
            setVideoProgress(p);
            message((saveOnly?'正在保存视频… ':'正在发布视频… ')+p+'%');
          });
        if (!disposed) { setVideoProgress(100); message(result); }
      } finally {
        sharing = false;
        if (!disposed) busy(false);
      }
    }
    return {
      update, dispose, publish,
      isFailed: () => failed || disposed,
      queue: (saveOnly: boolean) => {
        // Collapse repeated taps; the last intent wins. Busy state gives
        // immediate feedback while finalization finishes in the background.
        queuedShare = saveOnly;
        busy(true);
        clearTimeout(queueWatch);
        // Safety net: never leave the buttons stuck if finalization stalls.
        queueWatch = window.setTimeout(() => {
          if (disposed || blob) return;
          queuedShare = null;
          busy(false);
          message('视频生成超时，请重新开局后再试。');
        }, 25000);
      }
    };
  }

  function resetVideo() {
    session.current?.dispose();
    session.current = null;
    setReady(false);
    busy(false);
    setVideoBusy(false);
    setVideoProgress(0);
    message('');
  }
  useEffect(() => {
    if (state.gameStatus === 'idle' || (inTutorial && !session.current)) return;
    const active = session.current ||= createSession();
    const update = () => active.update(inTutorial ? { ...state, isPaused: true } : state);
    update();
    document.addEventListener('visibilitychange',update);
    return () => document.removeEventListener('visibilitychange',update);
  },[state,inTutorial]);
  useEffect(() => () => session.current?.dispose(),[]);
  return {prepareMusic,resetVideo,recordingMessage,isSharingRecording,videoProgress,videoBusy,
    recordingStatus:ready?'ready':'unavailable',
    saveAndOpenNote:(saveOnly = false) => {
      if (!ready) {
        // A live session means the clip is still being generated. Queue the
        // request so a tap is never silently dropped during finalization.
        const active = session.current;
        if (active && !active.isFailed()) {
          active.queue(saveOnly);
          message(saveOnly ? '视频生成中，完成后将自动保存到相册…' : '视频生成中，完成后将自动打开笔记编辑页…');
          return;
        }
        const reason = recordingMessage.replace(/^(?:暂时无法保存视频。|暂时无法发布视频。)+/, '') || '本局视频尚未准备好，请稍后再试。';
        message((saveOnly ? '暂时无法保存视频。' : '暂时无法发布视频。') + reason);
        return;
      }
      return session.current?.publish(saveOnly);
    }};
}
