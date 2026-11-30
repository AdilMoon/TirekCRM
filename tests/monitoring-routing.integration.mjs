import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const prefix=['compose','--env-file','.local/docker.env','--profile','monitoring','exec','-T','alertmanager'];
function command(args,input){return execFileSync('docker',[...prefix,...args],{input,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:65536});}
test('all platform rules route to the selected administrator and unrelated events are discarded',{skip:process.env.TEST_MONITORING!=='true'},()=>{
 for(const name of ['ApiDown','DatabaseUnavailable','CollectionStale','PageUnavailable','ApiErrors','DeliveryBacklog','TelegramPollStale','DeliveryFailed','MonitoringTest'])assert.equal(command(['amtool','config','routes','test','--config.file=/etc/alertmanager/alertmanager.yml','--verify.receivers=telegram-admin','alertname=Tirek'+name]).trim(),'telegram-admin');
 assert.equal(command(['amtool','config','routes','test','--config.file=/etc/alertmanager/alertmanager.yml','--verify.receivers=discard','alertname=ForeignPrivateEvent']).trim(),'discard');
});
test('Telegram templates show firing and recovery without arbitrary labels or annotations and bound large groups',{skip:process.env.TEST_MONITORING!=='true'},()=>{
 const marker='TEST_ONLY_PRIVATE_CONTENT';
 try{
  for(const status of ['firing','resolved']){
   const data={Status:status,Alerts:Array.from({length:20},()=>({Status:status,Labels:{alertname:'TirekMonitoringTest',component:marker,channel:marker,customer:marker},Annotations:{summary:marker,description:marker},StartsAt:'2026-11-30T00:00:00Z',EndsAt:'2026-11-30T01:00:00Z'}))};
   command(['sh','-c','cat > /tmp/tirek-template-qa.json'],JSON.stringify(data));
   const rendered=command(['amtool','template','render','--template.glob=/etc/alertmanager/telegram.tmpl','--template.text={{ template "tirek.telegram" . }}','--template.data=/tmp/tirek-template-qa.json']);
   assert.ok(rendered.includes(status==='firing'?'ТРЕБУЕТ ВНИМАНИЯ':'ВОССТАНОВЛЕНО'));assert.ok(!rendered.includes(marker));assert.equal((rendered.match(/учебный сигнал/g)??[]).length,6);assert.ok(rendered.includes('20 сигналов'));assert.ok(rendered.length<4000);
  }
 }finally{command(['rm','-f','/tmp/tirek-template-qa.json']);}
});
