import {useEffect,useRef,useState} from "react";
import type {ConversationInboxApi} from "../api/conversation-inbox-api.js";

async function digest(bytes:Uint8Array<ArrayBuffer>){
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}

export function TestAttachment({load,conversation,id,locale,caption,fallback}:{
  load:NonNullable<ConversationInboxApi["testAttachment"]>;conversation:string;id:string;locale:string;caption:string|null;fallback:string;
}){
  const [linked,setLinked]=useState(false),[busy,setBusy]=useState(false);
  const [name,setName]=useState(caption),[image,setImage]=useState(""),[error,setError]=useState("");
  const current=useRef<AbortController|null>(null);
  const labels=locale==="zh"?["预览 PDF","下载 PDF","关闭预览","暂时无法读取附件，请稍后重试。","请检查登录状态及查看权限。","测试 PDF"]:
    locale==="ms"?["Pratonton PDF","Muat turun PDF","Tutup","Fail tidak tersedia. Cuba lagi nanti.","Semak log masuk dan kebenaran akses.","PDF ujian"]:
    ["Preview PDF","Download PDF","Close preview","File unavailable. Please try again later.","Check your sign-in and access permissions.","Test PDF"];
  useEffect(()=>{
    // Only a synthetic fixture can be linked in the portfolio build.
    setLinked(conversation === "demo-thread" && id === "demo-attachment" && caption === "DEMO-RECEIPT.pdf");
    setName(caption);
    setImage("");
    return () => current.current?.abort();
  }, [conversation, id, caption]);
  async function open(download:boolean){
    if(current.current)return;
    const c=new AbortController();current.current=c;
    setBusy(true);setError("");setImage("");
    try{
      const data=await load(conversation,id,c.signal);
      if (data.name !== "DEMO-RECEIPT.pdf" || data.name !== name) throw Error("changed");
      const bytes=Uint8Array.from(atob(data.pdf),ch=>ch.charCodeAt(0));
      if(await digest(bytes)!==data.sha256)throw Error("invalid_pdf");
      if(c.signal.aborted)return;
      setName(data.name);
      if(!download){setImage("data:image/png;base64,"+data.image);return;}
      const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
      const a=document.createElement("a");a.href=url;a.download=data.name;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){
      const denied=e instanceof Error && ["unauthorized","forbidden"].includes(e.message);
      if(!c.signal.aborted)setError(labels[denied?4:3]!);
    }finally{
      current.current=null;
      if(!c.signal.aborted)setBusy(false);
    }
  }
  if(!linked)return <p className="inbox-message-body">{fallback}{error&&<span role="alert"> {error}</span>}</p>;
  const title=name||labels[5]!;
  return <section className="inbox-message-body" aria-label={title} aria-busy={busy}><strong>{title}</strong><div>
    <button type="button" disabled={busy} className="secondary-button" onClick={()=>image?setImage(""):void open(false)}>{image?labels[2]:labels[0]}</button>{" "}
    <button type="button" disabled={busy} className="secondary-button" onClick={()=>void open(true)}>{labels[1]}</button></div>
    {image&&<img src={image} width="100%" alt={title}/>}
    {error&&<p role="alert">{error}</p>}</section>;
}
