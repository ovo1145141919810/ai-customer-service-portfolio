import {open,readFile,lstat,link,unlink} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {channelAccountIdSchema} from "./whatsapp-contracts.js";

export const inboundLiveBoundarySchema=z.object({version:z.literal(1),accountId:channelAccountIdSchema,
  enabledFrom:z.iso.datetime({offset:true}),id:z.uuid()}).strict();
export type InboundLiveBoundary=Readonly<z.infer<typeof inboundLiveBoundarySchema>>;

export async function loadInboundBoundary(path:string,accountId:string):Promise<InboundLiveBoundary>{
  try{
    const stat=await lstat(path);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2048)throw new Error();
    const value=inboundLiveBoundarySchema.parse(JSON.parse(await readFile(path,"utf8")));
    if(value.accountId!==accountId)throw new Error();
    return Object.freeze(value);
  }catch{throw new Error("inbound_boundary_unavailable");}
}

// Only the deployment activation step calls this; service startup is read-only.
export async function activateInboundBoundary(path:string,input:InboundLiveBoundary):Promise<void>{
  const value=inboundLiveBoundarySchema.parse(input),temporary=path+'.'+randomUUID()+'.tmp';
  const handle=await open(temporary,"wx",0o600);
  try{
    try{await handle.writeFile(JSON.stringify(value));await handle.sync();}finally{await handle.close();}
    // Linking publishes complete, synced bytes exclusively; an existing boundary is never replaced.
    await link(temporary,path);
  }finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}
