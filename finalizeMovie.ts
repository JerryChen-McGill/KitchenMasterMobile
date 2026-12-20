import {BlobSource,BufferTarget,EncodedAudioPacketSource,EncodedPacketSink,EncodedVideoPacketSource,Input,MP4,Mp4OutputFormat,Output} from 'mediabunny';

export type RecordingPart = {blob:Blob;seconds:number};

// Stop at each pause: native MP4 pause/resume can shift the video clock.
// Copy encoded packets onto one active clock, without changing playback speed.
export async function finalizeMovie(parts:RecordingPart[],maximumSeconds=20):Promise<{blob:Blob;duration:number}> {
  if(!parts.length)throw new Error('没有录到有效画面');
  const inputs=parts.map(part=>new Input({formats:[MP4],source:new BlobSource(part.blob)}));
  try {
    const tracks=await Promise.all(inputs.map(async input=>{
      const [video,audio]=await Promise.all([input.getPrimaryVideoTrack(),input.getPrimaryAudioTrack()]);
      if(!video||!audio)throw new Error('音视频轨道不完整');
      return {video,audio,start:Math.max(0,await input.getFirstTimestamp())};
    }));
    const target=new BufferTarget();
    const output=new Output({target,format:new Mp4OutputFormat({fastStart:'in-memory'})});
    const videoSource=new EncodedVideoPacketSource(tracks[0].video.codec);
    const audioSource=new EncodedAudioPacketSource(tracks[0].audio.codec);
    output.addVideoTrack(videoSource);output.addAudioTrack(audioSource);
    await output.start();
    let offset=0;
    for(let i=0;i<parts.length&&offset<maximumSeconds;i++) {
      const {video,audio,start}=tracks[i];
      if(video.codec!==tracks[0].video.codec||audio.codec!==tracks[0].audio.codec)throw new Error('录制格式发生变化');
      const length=Math.min(parts[i].seconds,maximumSeconds-offset);
      if(length<=0)continue;
      const videoConfig=await video.getDecoderConfig(),audioConfig=await audio.getDecoderConfig();
      if(!videoConfig||!audioConfig)throw new Error('缺少音视频解码信息');
      const base=offset;
      await Promise.all([
        (async()=>{
          const packets=[];
          for await(const packet of new EncodedPacketSink(video).packets()) {
            if(packet.timestamp-start<length)packets.push(packet);
          }
          if(!packets.length||packets[0].type!=='key')throw new Error('缺少开头关键帧');
          for(let n=0;n<packets.length;n++) {
            const packet=packets[n],timestamp=Math.max(0,packet.timestamp-start);
            // Hold the last captured canvas frame until this segment's stop.
            // Encoders often assign it an arbitrary 1/30s display duration.
            const duration=n===packets.length-1?length-timestamp:Math.min(packet.duration,length-timestamp);
            await videoSource.add(packet.clone({timestamp:base+timestamp,duration}),n===0?{decoderConfig:videoConfig}:undefined);
          }
        })(),
        (async()=>{
          let first=true;
          for await(const packet of new EncodedPacketSink(audio).packets()) {
            const timestamp=packet.timestamp-start;
            if(timestamp<0||timestamp>=length)continue;
            await audioSource.add(packet.clone({timestamp:base+timestamp,duration:Math.min(packet.duration,length-timestamp)}),first?{decoderConfig:audioConfig}:undefined);
            first=false;
          }
          if(first)throw new Error('缺少背景音乐音轨');
        })(),
      ]);
      offset+=length;
    }
    await output.finalize();
    if(!target.buffer)throw new Error('无法生成视频时间索引');
    const blob=new Blob([target.buffer],{type:'video/mp4'});
    // Parse tracks directly: the mini-tool CSP forbids blob: video playback.
    const movie=new Input({formats:[MP4],source:new BlobSource(blob)});
    try {
      const video=await movie.getPrimaryVideoTrack(),audio=await movie.getPrimaryAudioTrack();
      if(!video||!audio)throw new Error('音视频轨道不完整');
      const [videoEnd,audioEnd]=await Promise.all([video.computeDuration(),audio.computeDuration()]);
      const duration=Math.max(videoEnd,audioEnd);
      if(!Number.isFinite(duration)||duration<=0||duration>maximumSeconds+.05||Math.abs(videoEnd-audioEnd)>.25)throw new Error('音视频时长不一致');
      return {blob,duration};
    } finally { movie.dispose(); }
  } finally { inputs.forEach(input=>input.dispose()); }
}
