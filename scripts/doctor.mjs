import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const projectDirectory=fileURLToPath(new URL('..',import.meta.url));
// Capture subprocess output privately. Docker/Compose errors can contain values
// interpolated from .env; only validated fields enter the public report.
export function runCommand(file,args,{cwd=projectDirectory,timeoutMs=8000,maxBytes=65536}={}){
 return new Promise(resolve=>{
  let output='',bytes=0,done=false,timer;
  const child=spawn(file,args,{cwd,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
  function finish(result){if(done)return;done=true;clearTimeout(timer);child.stdout?.destroy();child.stderr?.destroy();resolve({stdout:output,...result});}
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>maxBytes){child.kill();finish({code:null,outputLimit:true});}else output+=chunk.toString('utf8');});
  child.stderr.on('data',()=>{});
  child.once('error',error=>finish({code:null,missing:error.code==='ENOENT'}));
  child.once('close',code=>finish({code}));
  timer=setTimeout(()=>{child.kill();finish({code:null,timedOut:true});},timeoutMs);
 });
}
export function localUrl(value='https://localhost:9443'){
 let url;try{url=new URL(value);}catch{throw new Error('Укажите локальный HTTPS-адрес без пути и учётных данных.');}
 if(url.protocol!=='https:'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
  throw new Error('Укажите локальный HTTPS-адрес без пути и учётных данных.');
 return url.origin;
}
export function composeServices(text){
 const trimmed=text.trim();const rows=trimmed.startsWith('[')?JSON.parse(trimmed):trimmed?trimmed.split(/\r?\n/).map(line=>JSON.parse(line)):[];
 if(!Array.isArray(rows))throw new Error('Invalid service list');
 return ['postgres','api','web','caddy'].map(service=>{
  const matches=rows.filter(row=>row&&row.Service===service);
  const row=matches.length===1?matches[0]:null;
  const running=row?.State==='running',healthy=service==='caddy'?running&&(!row.Health||row.Health==='healthy'):running&&row?.Health==='healthy';
  return {service,healthy:!!healthy};
 });
}
export async function diagnose({url='https://localhost:9443',platform=process.platform,run=runCommand,exists=existsSync}={}){
 const origin=localUrl(url),checks=[];
 const add=(id,ok,message)=>checks.push({id,status:ok?'PASS':'FAIL',message});
 const configured=exists(new URL('../.local/docker.env',import.meta.url));
 add('config',configured,configured?'Локальная конфигурация Docker найдена.':'Нет .local/docker.env. Для существующей базы восстановите исходный файл конфигурации.');
 const prefix=platform==='win32'?['--context','desktop-linux']:[];
 const engine=await run('docker',[...prefix,'version','--format','{{.Server.Version}}']);
 const engineReady=engine.code===0&&/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(engine.stdout.trim());
 add('docker',engineReady,engineReady?'Docker Engine отвечает.':engine.missing?'Docker CLI не найден в PATH.':engine.timedOut?'Docker Engine не ответил за отведённое время.':'Docker Engine недоступен. Проверьте Docker Desktop.');
 if(platform==='win32'&&!engineReady){
  const wsl=await run('wsl.exe',['--status'],{timeoutMs:5000});
  add('wsl',wsl.code===0,wsl.code===0?'WSL отвечает.':wsl.timedOut?'WSL не отвечает. См. docs/local-recovery.md.':'WSL недоступен. См. docs/local-recovery.md.');
 }
 if(engineReady&&configured){
  const result=await run('docker',[...prefix,'compose','--project-name','tirekcrm-docker','--file','docker-compose.yml','--env-file','.local/docker.env','ps','--all','--format','json']);
  let services;try{if(result.code===0)services=composeServices(result.stdout);}catch{}
  if(services)for(const row of services)add(row.service,row.healthy,row.healthy?row.service+': работает.':row.service+': не запущен или не готов.');
  else add('compose',false,'Не удалось проверить контейнеры проекта. Значения конфигурации скрыты.');
 }else checks.push({id:'compose',status:'SKIP',message:'Контейнеры не проверены: Docker или конфигурация недоступны.'});
 const health=await run(platform==='win32'?'curl.exe':'curl',['--disable','--silent','--show-error','--noproxy','*','--max-time','6',
  ...(platform==='win32'?['--ssl-revoke-best-effort']:[]),'--write-out','\n%{http_code}','--url',origin+'/api/health']);
 let valid=false;
 try{const separator=health.stdout.lastIndexOf('\n');const body=JSON.parse(health.stdout.slice(0,separator));
  valid=health.code===0&&health.stdout.slice(separator+1).trim()==='200'&&body.status==='ok'&&body.service==='tirek-api';}catch{}
 add('https',valid,valid?'HTTPS, Tirek API и подключение к базе отвечают.':health.code===60?'Ошибка проверки сертификата. Проверьте адрес и локальный CA по docs/docker.md.':'HTTPS-проверка Tirek не пройдена. Проверьте адрес, сертификат и контейнеры.');
 return {ok:checks.every(check=>check.status!=='FAIL'),url:origin,checks};
}
export function options(args){
 let url='https://localhost:9443',json=false;
 for(let index=0;index<args.length;index++){
  if(args[index]==='--json')json=true;
  else if(args[index]==='--url'&&args[index+1])url=args[++index];
  else throw new Error('Использование: npm run doctor -- [--json] [--url https://localhost:9443]');
 }
 return {url:localUrl(url),json};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const input=options(process.argv.slice(2)),report=await diagnose(input);
  console.log(input.json?JSON.stringify(report,null,2):['Проверка локального запуска TirekCRM',...report.checks.map(check=>check.status+' · '+check.message)].join('\n'));
  process.exitCode=report.ok?0:1;
 }catch{console.error('Использование: npm run doctor -- [--json] [--url https://localhost:9443]');process.exitCode=2;}
}
