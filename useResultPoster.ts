import {useEffect,useRef,useState} from 'react';
import type {GameState} from './types';
import type {Language} from './i18n';
import {createResultPoster,sendResultPoster,type PosterHost} from './resultPoster';

export function useResultPoster(state:GameState,language:Language) {
  const [isSharingPoster,setBusy]=useState(false);
  const [posterMessage,setMessage]=useState('');
  const generation=useRef(0),busy=useRef(false);
  const resetPoster=()=>{generation.current++;busy.current=false;setBusy(false);setMessage('');};
  useEffect(()=>()=>{generation.current++;},[]);
  async function publishResultNote() {
    if (busy.current||state.gameStatus!=='ended') return;
    busy.current=true;setBusy(true);setMessage('');
    const round=generation.current,cancelled=()=>round!==generation.current;
    try {
      const image=await createResultPoster(state.money,language);
      if(cancelled())return;
      const host=(window as Window & {xhs?:PosterHost}).xhs;
      const message=await sendResultPoster(host,image,state.money,cancelled);
      if(!cancelled())setMessage(message);
    } catch(error) {
      if(!cancelled())setMessage(String(error?.message||'无法生成成绩海报，请稍后重试。'));
    } finally { if(!cancelled()){busy.current=false;setBusy(false);} }
  }
  return {isSharingPoster,posterMessage,publishResultNote,resetPoster};
}
