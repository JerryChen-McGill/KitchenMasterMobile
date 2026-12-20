import type { Language } from './i18n';

const palette = {paper:'#fff4dc',sheet:'#fffdf6',ink:'#48250f',green:'#287a27',edge:'#b9a58e',wood:'#9c5630'};

function loadArt(path:string):Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const image = new Image();
    const timer = window.setTimeout(() => { image.onload = image.onerror = null; resolve(null); },4000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); resolve(null); };
    image.src = path;
  });
}

/** A real, shareable result image; all artwork comes from this game's package. */
export async function createResultPoster(balance:number,language:Language):Promise<string> {
  if (!Number.isFinite(balance) || balance < 0) throw new Error('本局余额无效。');
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1536;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前设备无法生成成绩海报。');
  const [interior,...dishes] = await Promise.all([
    './assets/restaurant-interior-soft-extended.jpg',
    './assets/kung-pao-chicken.png','./assets/tomato-egg.png','./assets/cabbage-tofu-soup.png',
  ].map(loadArt));
  ctx.fillStyle = palette.paper; ctx.fillRect(0,0,1080,1536);
  if (interior) {
    const ratio = Math.max(1080/interior.width,1536/interior.height);
    const w = interior.width*ratio,h=interior.height*ratio;
    ctx.drawImage(interior,(1080-w)/2,(1536-h)/2,w,h);
  }
  ctx.fillStyle = '#fff4dcc4'; ctx.fillRect(0,0,1080,1536);
  const rounded=(x:number,y:number,w:number,h:number,r:number,fill:string,stroke?:string,line=1)=>{
    ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
    ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);
    ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
    ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=line;ctx.stroke();}
  };
  const label=(value:string,x:number,y:number,size:number,color=palette.ink,weight=900)=>{
    ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font=weight+' '+size+'px "Source Han Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';ctx.fillText(value,x,y,920);
  };
  const displayLabel=(value:string,x:number,y:number,size:number,color=palette.ink)=>{
    ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='oblique 400 '+size+'px "Smiley Sans","Source Han Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';ctx.fillText(value,x,y,920);
  };
  // Red and cream scallops frame the top like the restaurant shopfront.
  ctx.fillStyle=palette.wood;ctx.fillRect(0,0,1080,22);
  for(let i=0;i<12;i++){
    const x=i*90;ctx.fillStyle=i%2?'#fff1d5':'#c45135';ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+90,0);ctx.lineTo(x+90,38);
    ctx.quadraticCurveTo(x+88,78,x+45,82);ctx.quadraticCurveTo(x+2,78,x,38);ctx.closePath();ctx.fill();
    ctx.strokeStyle='#fff9e7aa';ctx.lineWidth=3;ctx.stroke();
  }
  // Raised wooden restaurant sign with a small chef hat.
  ctx.save();ctx.shadowColor='#542b1c66';ctx.shadowBlur=18;ctx.shadowOffsetY=10;
  rounded(196,158,688,162,34,'#a95f31','#6e391f',9);ctx.restore();
  rounded(212,169,656,140,25,'#bd7440','#e9b873',5);
  ctx.fillStyle='#6e391f';ctx.strokeStyle='#6e391f';ctx.lineWidth=8;
  ctx.beginPath();ctx.ellipse(540,154,58,17,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#fff9e8';ctx.beginPath();ctx.arc(508,128,28,0,Math.PI*2);ctx.arc(540,110,34,0,Math.PI*2);ctx.arc(572,128,28,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.moveTo(493,151);ctx.quadraticCurveTo(540,164,587,151);ctx.stroke();
  if (document.fonts && typeof document.fonts.load==='function') {
    try { await document.fonts.load('oblique 400 78px "Smiley Sans"'); } catch {}
  }
  displayLabel('厨房大师',540,245,78,palette.paper);
  rounded(323,321,434,70,28,'#f3c66f','#9d5b2c',6);
  displayLabel(language==='en'?'YOUR SHIFT RESULTS':'本局经营成绩',540,356,34,palette.ink);

  // Main balance plaque, with a warm double frame and restrained leaf ornaments.
  ctx.save();ctx.shadowColor='#59351c55';ctx.shadowBlur=24;ctx.shadowOffsetY=12;
  rounded(74,430,932,565,45,'#fffaf0','#bd7937',10);ctx.restore();
  rounded(92,448,896,529,34,'#fffdf6','#f0c779',4);
  ctx.strokeStyle='#bf9256';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(216,550);ctx.lineTo(395,550);ctx.moveTo(685,550);ctx.lineTo(864,550);ctx.stroke();
  label(language==='en'?'SHOP BALANCE':'店铺余额',540,550,52,palette.ink,800);
  function sprig(x:number,y:number,flip:number){
    ctx.save();ctx.translate(x,y);ctx.scale(flip,1);ctx.strokeStyle='#e7bd68';ctx.fillStyle='#f6d98f';ctx.lineWidth=5;
    ctx.beginPath();ctx.moveTo(0,106);ctx.quadraticCurveTo(15,48,0,0);ctx.stroke();
    for(let i=0;i<5;i++){const yy=86-i*18;ctx.beginPath();ctx.ellipse(-17,yy,9,21,-.6,0,Math.PI*2);ctx.ellipse(17,yy-8,9,21,.6,0,Math.PI*2);ctx.fill();}
    ctx.restore();
  }
  sprig(168,665,1);sprig(912,665,-1);
  const amount='￥'+balance.toFixed(1);
  let amountSize=150;
  ctx.font='900 '+amountSize+'px Arial,sans-serif';
  while(ctx.measureText(amount).width>730&&amountSize>50){amountSize-=2;ctx.font='900 '+amountSize+'px Arial,sans-serif';}
  ctx.fillStyle=palette.green;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(amount,540,729,730);
  ctx.strokeStyle='#c39350';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(358,865);ctx.lineTo(722,865);ctx.stroke();
  // A wooden counter anchors three plates just like the supplied poster.
  const wood=ctx.createLinearGradient(0,1198,0,1536);wood.addColorStop(0,'#c1844e');wood.addColorStop(.15,'#9c5630');wood.addColorStop(1,'#6f351f');
  ctx.fillStyle=wood;ctx.fillRect(0,1198,1080,338);ctx.fillStyle='#e0a466';ctx.fillRect(0,1198,1080,18);
  ctx.strokeStyle='#63331f88';ctx.lineWidth=4;for(const y of [1270,1350,1440,1510]){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(1080,y);ctx.stroke();}
  dishes.forEach((image,index) => {
    if (!image) return;
    const size=274;
    const ratio=size/Math.max(image.width,image.height),w=image.width*ratio,h=image.height*ratio;
    const x=205+index*335;
    ctx.save();ctx.shadowColor='#44241477';ctx.shadowBlur=14;ctx.shadowOffsetY=9;
    ctx.beginPath();ctx.ellipse(x,1196,142,25,0,0,Math.PI*2);ctx.fillStyle='#f5dfb9';ctx.fill();ctx.restore();
    ctx.drawImage(image,x-w/2,1152-h/2,w,h);
  });
  // A small gingham cloth and a raised invitation button finish the poster.
  ctx.save();ctx.beginPath();ctx.moveTo(0,1362);ctx.lineTo(236,1300);ctx.lineTo(336,1536);ctx.lineTo(0,1536);ctx.closePath();ctx.clip();
  ctx.fillStyle='#fff3de';ctx.fillRect(0,1290,360,260);for(let row=0,y=1290;y<1550;y+=36,row++)for(let col=0,x=0;x<360;x+=36,col++){if((col+row)%2===0){ctx.fillStyle='#c95c42';ctx.fillRect(x,y,36,36);}}
  ctx.restore();
  rounded(264,1360,552,98,35,'#71371f','#e6b75b',7);rounded(279,1372,522,72,27,'#8b4727','#c88742',3);
  displayLabel(language==='en'?'COME RUN THE KITCHEN!':'一起开店，比比余额！',540,1408,35,palette.paper);
  return canvas.toDataURL('image/jpeg',0.9);
}

type Result = {errCode?:number;errMsg?:string};
export type PosterHost = {miniTool?:{
  writeTempFile?:(input:{data:string})=>Promise<Result & {filePath?:string}>;
  postNote?:(input:object)=>Promise<Result | void>;
}};

function check(result:Result | void) {
  if (result && ((result.errCode!=null&&Number(result.errCode)!==0)||/:fail/i.test(result.errMsg||''))) throw result;
}
const invalidReference=(error:any)=>[10001,50202,50203].includes(Number(error?.errCode));

export async function sendResultPoster(host:PosterHost | undefined,image:string,balance:number,cancelled:()=>boolean):Promise<string> {
  const tool=host?.miniTool;
  if (!tool) return '请在手机小红书内打开游戏后再试。';
  if (typeof tool.postNote!=='function') return '当前环境不支持打开图片笔记编辑页。';
  let reference=image;
  try {
    if (typeof tool.writeTempFile==='function') {
      try {
        const result=await tool.writeTempFile({data:image});check(result);
        if (result?.filePath?.trim()) reference=result.filePath.trim();
      } catch (error) { if (Number(error?.errCode)===20001) throw error; }
    }
    if (cancelled()) return '';
    const post=async()=>check(await tool.postNote({
      title:'厨房大师·我的经营成绩',
      content:'我在《厨房大师》本局的店铺余额是 ￥'+balance.toFixed(1)+'！你也来当店长，一起比比经营成绩～\n\n#小红书小工具 #厨房大师 #模拟经营',
      pageType:'photo_publish',mediaInfo:{image_resources:[{url:reference}]},
    }));
    try { await post(); }
    catch(error) {
      if (!invalidReference(error)||reference===image) throw error;
      reference=image;if(cancelled())return '';await post();
    }
    return '已打开图片笔记编辑页，请确认后发布。';
  } catch(error) {
    const code=Number(error?.errCode);
    if(code===20001)return '打开图片笔记失败，请检查小红书的相关权限。';
    return '打开图片笔记失败'+(code?'（'+code+'）':'')+'。'+String(error?.errMsg||error?.message||'请稍后重试。').slice(0,100);
  }
}
