import {useEffect,useRef,useState} from "react";
import type {ConversationInboxApi} from "../api/conversation-inbox-api.js";
import type {WorkspaceLocale} from "../workspace-locale.js";
import {ReviewApiError} from "../api/review-api.js";

const labels={
  en:{image:"Image text and caption",audio:"Voice transcript",open:"View full image",close:"Close",play:"Voice message",missing:"Original media unavailable",loading:"Loading media…",retry:"Retry",empty:"No text recognized"},
  zh:{image:"图片识别与配文",audio:"语音转写",open:"查看原图",close:"关闭",play:"语音消息",missing:"原始媒体不可用",loading:"正在加载媒体…",retry:"重试",empty:"未识别到文字"},
  ms:{image:"Teks dan kapsyen gambar",audio:"Transkrip suara",open:"Lihat gambar penuh",close:"Tutup",play:"Mesej suara",missing:"Media asal tidak tersedia",loading:"Memuatkan media…",retry:"Cuba lagi",empty:"Tiada teks dikenal pasti"},
};

export function InboxMedia({load,conversation,id,kind,text,locale,checking,height,onReady,sent}:{
  sent?:boolean;
  load:NonNullable<ConversationInboxApi["media"]>;conversation:string;id:string;
  checking:string;height:number;onReady():void;
  kind:"image"|"audio";text:string|null;locale:WorkspaceLocale;
}){
  const t=labels[locale],box=useRef<HTMLDivElement>(null),dialog=useRef<HTMLDialogElement>(null);
  const [source,setSource]=useState(""),[attempt,retry]=useState(0);
  const position=useRef(0);
  useEffect(()=>{
    if(checking){setSource("");return;}
    const controller=new AbortController();
    const start=()=>{
      setSource("");
      void load(conversation,id,controller.signal).then(({type,data})=>{
        if(!type.startsWith(kind+"/")||!/^(image\/(jpeg|webp|png)|audio\/(ogg|mpeg|wav|mp4))$/.test(type)||!data)throw Error();
        if(!controller.signal.aborted)setSource("data:"+type+";base64,"+data);
      }).catch(error=>{
        if(!controller.signal.aborted)setSource(error instanceof ReviewApiError&&error.category==="not_found"?"missing":"error");
      });
    };
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();start();}
    });
    if(dialog.current?.open)start();else observer.observe(box.current!);
    return ()=>{observer.disconnect();controller.abort();};
  },[load,conversation,id,kind,attempt,checking]);
  const available=!checking&&source.startsWith("data:");
  return <div ref={box} className="inbox-message-body inbox-media" style={checking||!source?{minHeight:height}:undefined}>
    {kind==="image"&&<dialog ref={dialog} aria-label={t.open}>
      <button type="button" onClick={()=>dialog.current?.close()}>{t.close}</button>
      {available?<img src={source} alt={text||t.open}/>:checking||(source?t.missing:t.loading)}
    </dialog>}
    {checking||<>
    {available ? kind==="image" ?
      <button className="inbox-photo" type="button" onClick={()=>dialog.current?.showModal()}>
        <img src={source} alt="" onLoad={onReady} onError={()=>setSource("error")}/>{t.open}
      </button> : <audio aria-label={t.play} controls preload="metadata" src={source} onError={()=>setSource("error")}
        onTimeUpdate={e=>{position.current=e.currentTarget.ended?0:e.currentTarget.currentTime;}}
        onLoadedMetadata={e=>{if(position.current)e.currentTarget.currentTime=position.current;onReady();}}/> :
    <div role="status">{source?t.missing:t.loading} {source==="error"&&<button type="button" onClick={()=>retry(n=>n+1)}>{t.retry}</button>}</div>}
    {!sent&&<strong>{t[kind]}</strong>}
    <div>{text||(sent?"":t.empty)}</div>
    </>}
  </div>;
}
