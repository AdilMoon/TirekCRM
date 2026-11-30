'use client';
const channelName='tirek-document-changes';
// Invalidation only: document data and permissions always come from the API.
export function notifyDocumentChange(){
 if(typeof BroadcastChannel==='undefined')return;
 const channel=new BroadcastChannel(channelName);channel.postMessage('changed');channel.close();
}
export function watchDocumentChanges(refresh:()=>void){
 if(typeof BroadcastChannel==='undefined')return ()=>{};
 const channel=new BroadcastChannel(channelName);
 channel.onmessage=event=>{if(event.data==='changed')refresh();};
 return ()=>channel.close();
}
