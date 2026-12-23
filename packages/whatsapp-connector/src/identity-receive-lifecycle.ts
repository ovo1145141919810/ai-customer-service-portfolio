export type ReceiveConnectionState="ready"|"disconnected"|"logged_out"|"pairing_required"|"reconnect_exhausted";
export type ReceiveStopReason="operator_stop"|"logged_out"|"pairing_required"|"reconnect_exhausted"|"connection_timeout"|"start_failed"|"dependency_failed"|"state_failed"|"runtime_failed"|"stop_failed";
export interface ReceiveLifecycleState{status:"starting"|"ready"|"reconnecting"|"stopping"|"stopped"|"failed";reason:ReceiveStopReason|null;reconnects:number;}

export function createIdentityReceiveLifecycle(options:{start:()=>Promise<void>;close:(reason:ReceiveStopReason)=>Promise<void>;onState?:(state:Readonly<ReceiveLifecycleState>)=>void}){
 let state:ReceiveLifecycleState={status:"starting",reason:null,reconnects:0},started=false;
 let opening:Promise<void>|undefined,closing:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 const publish=()=>{try{options.onState?.({...state});}catch{void stop("state_failed");}};
 function stop(reason:ReceiveStopReason="operator_stop"):Promise<void>{
  if(closing)return closing;
  clearTimeout(timer);state={...state,status:"stopping",reason};
  closing=Promise.resolve().then(()=>options.close(reason)).catch(()=>{state={...state,reason:"stop_failed"};}).finally(()=>{
   state={...state,status:state.reason==="operator_stop"?"stopped":"failed"};publish();
  });
  publish();return closing;
 }
 function deadline(){clearTimeout(timer);timer=setTimeout(()=>void stop("connection_timeout"),30000);}
 return Object.freeze({
  start():Promise<void>{
   if(closing)return Promise.resolve();
   opening??=Promise.resolve().then(async()=>{started=true;deadline();publish();try{await options.start();}catch{await stop("start_failed");}});
   return opening;
  },
  connection(value:ReceiveConnectionState){
   if(!started||closing)return;
   if(value==="ready"){clearTimeout(timer);state={status:"ready",reason:null,reconnects:0};publish();return;}
   if(value!=="disconnected"){void stop(value);return;}
   state={status:"reconnecting",reason:null,reconnects:state.reconnects+1};
   if(state.reconnects>3){void stop("reconnect_exhausted");return;}
   if(state.reconnects===1)deadline();publish();
  },
  isReady:()=>state.status==="ready"&&!closing,
  snapshot:():Readonly<ReceiveLifecycleState>=>({...state}),stop,
 });
}
