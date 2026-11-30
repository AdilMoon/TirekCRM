import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:9093',started=new Date(Date.now()-1000).toISOString(),run=randomUUID();
const labels={alertname:'TirekMonitoringTest',severity:'info',test_run:run};
async function request(path,options={}){const response=await fetch(base+path,{...options,signal:AbortSignal.timeout(5000)});if(!response.ok)throw Error('The local alert service did not accept the request.');return response;}
async function delivery(){
 const metrics=await(await request('/metrics')).text();
 const sum=name=>metrics.split('\n').filter(line=>line.startsWith(name+'{')&&line.includes('integration="telegram"')).reduce((value,line)=>value+Number(line.slice(line.lastIndexOf(' ')+1)),0);
 return {attempts:sum('alertmanager_notifications_total'),completed:sum('alertmanager_notification_latency_seconds_count'),failed:sum('alertmanager_notifications_failed_total')+sum('alertmanager_notification_requests_failed_total')};
}
async function send(resolved){await request('/api/v2/alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify([{labels,startsAt:started,endsAt:new Date(Date.now()+(resolved?0:300000)).toISOString(),annotations:{summary:'Synthetic delivery test; no CRM service was stopped.'}}])});}
async function waitForDelivery(before){
 for(let i=0;i<55;i++){const after=await delivery();if(after.failed>before.failed)throw Error('Telegram delivery failed; inspect Alertmanager locally.');if(after.attempts>before.attempts&&after.completed>before.completed)return;await delay(2000);}throw Error('Telegram delivery was not confirmed in time.');
}
let created=false;
try{
 const status=await(await request('/api/v2/status')).json();if(!status.config.original.includes('telegram-admin'))throw Error('Select a verified Telegram recipient before testing.');
 const before=await delivery();await send(false);created=true;await waitForDelivery(before);console.log('Test alert accepted by Telegram delivery without a reported failure.');
 const resolving=await delivery();await send(true);await waitForDelivery(resolving);created=false;console.log('Resolved test notification accepted. No real outage was created.');
}catch(error){console.error(error.message);process.exitCode=1;}
finally{if(created)try{await send(true);}catch{console.error('The test alert expires automatically within five minutes.');}}
