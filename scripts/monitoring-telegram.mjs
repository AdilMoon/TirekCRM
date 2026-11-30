import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
const run=promisify(execFile),root=new URL('../',import.meta.url),directory=new URL('../.local/monitoring/',import.meta.url);
export function recipientName(value){
 const name=String(value??'').replace(/^@/,'');
 if(!/^[a-zA-Z0-9_]{5,32}$/.test(name))throw Error('Specify the Telegram username of the administrator.');
 return name;
}
export function botToken(text){
 const rows=text.split(/\r?\n/).map(line=>line.match(/^([A-Z_][A-Z_0-9]*)=(.*)$/)).filter(Boolean);
 const env=Object.fromEntries(rows.map(([,key,value])=>[key,value.trim().replace(/^(["'])(.*)\1$/,'$2')]));
 const token=env.TIREK_DOCKER_TELEGRAM_BOT_TOKEN??'';
 if(env.TIREK_DOCKER_TELEGRAM_DELIVERY!=='telegram'||!/^([1-9]\d{0,19}):[A-Za-z0-9_-]{20,100}$/.test(token))throw Error('Configure the Docker Telegram bot locally first.');
 return token;
}
export function verifiedRecipient(links,chat,username){
 if(!Array.isArray(links)||links.length!==1)throw Error('Expected one active account linked to this bot and username.');
 const link=links[0],id=String(chat?.id??'');
 if(!/^[1-9]\d{0,19}$/.test(link.telegramUserId)||chat?.type!=='private'||id!==link.telegramUserId||String(chat.username??'').toLowerCase()!==recipientName(username).toLowerCase())throw Error('The current private Telegram profile does not match the linked recipient.');
 return id;
}
async function telegram(token,method,data){
 try{
  const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(10000)});
  const result=await response.json();if(!response.ok||result.ok!==true)throw Error();return result.result;
 }catch{throw Error('Telegram verification failed. No alert recipient was changed.');}
}
async function atomic(name,value){const destination=new URL(name,directory),temporary=new URL(name+'.next',directory);await writeFile(temporary,value,{mode:0o600});await rename(temporary,destination);}
export async function configure(username){
 username=recipientName(username);const token=botToken(await readFile(new URL('.local/docker.env',root),'utf8')),bot=await telegram(token,'getMe',{});
 if(String(bot.id)!==token.split(':')[0]||!bot.is_bot)throw Error('The configured bot identity is invalid.');
 const code="import {PrismaClient} from '@prisma/client';import {PrismaPg} from '@prisma/adapter-pg';const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});try{console.log(JSON.stringify(await db.telegramLink.findMany({where:{botId:"+JSON.stringify(String(bot.id))+",username:{equals:"+JSON.stringify(username)+",mode:'insensitive'},user:{isActive:true}},select:{telegramUserId:true},take:2})));}finally{await db.$disconnect();}";
 let links;try{const child=await run('docker',['compose','--env-file','.local/docker.env','exec','-T','api','node','--input-type=module','-e',code],{cwd:root,windowsHide:true,timeout:15000,maxBuffer:65536});links=JSON.parse(child.stdout);}catch{throw Error('Could not read the existing Telegram link from the Docker API.');}
 if(!Array.isArray(links)||links.length!==1)throw Error('Expected one active account linked to this bot and username.');
 const chat=await telegram(token,'getChat',{chat_id:links[0].telegramUserId}),id=verifiedRecipient(links,chat,username);
 await mkdir(directory,{recursive:true});
 await atomic('telegram-bot-token',token);await atomic('telegram-chat-id',id);
 await atomic('alertmanager.yml',await readFile(new URL('scripts/monitoring/alertmanager.yml',root),'utf8'));
 await atomic('telegram-recipient.json',JSON.stringify({username:chat.username,bot:bot.username,configuredAt:new Date().toISOString()})+'\n');
 return {username:chat.username,bot:bot.username};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==4||process.argv[2]!=='--username')throw Error('Usage: node scripts/monitoring-telegram.mjs --username YOUR_USERNAME');const result=await configure(process.argv[3]);console.log('Verified private alert recipient @'+result.username+' via @'+result.bot+'. Restart the monitoring profile to apply.');}
 catch(error){console.error(error.message);process.exitCode=1;}
}
