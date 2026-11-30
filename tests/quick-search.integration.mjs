import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})}),orgs=[];let base;
async function server(){
 const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const child=spawn(process.execPath,['backend/dist/main.js'],{env:{...process.env,API_HOST:'127.0.0.1',API_PORT:String(port)},stdio:'ignore',windowsHide:true});
 let spawnError;child.on('error',error=>{spawnError=error;});const exited=new Promise(resolve=>child.once('close',resolve));
 const stop=async()=>{if(child.exitCode===null&&!spawnError)child.kill();await exited;};base='http://127.0.0.1:'+port+'/api';
 try{for(let i=0;i<80;i++){if(spawnError)throw spawnError;if(child.exitCode!==null)throw Error('API stopped');try{if((await fetch(base+'/health',{signal:AbortSignal.timeout(500)})).ok)return {stop};}catch{}await delay(150);}throw Error('API readiness timeout');}catch(e){await stop();throw e;}
}
async function session(userId){const value=randomBytes(32).toString('hex');await db.session.create({data:{userId,tokenHash:createHash('sha256').update(value).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});return 'tirek_session='+value;}
async function fixture(){
 const org=randomUUID();orgs.push(org);await db.organization.create({data:{id:org,name:'Quick search QA'}});
 const owner=await db.user.create({data:{organizationId:org,name:'QA owner',email:org+'@quick.invalid',passwordHash:'unused',role:'OWNER'}}),worker=await db.user.create({data:{organizationId:org,name:'QA worker',email:'worker-'+org+'@quick.invalid',passwordHash:'unused'}});
 const client=await db.client.create({data:{organizationId:org,name:'Aurora <script>',company:'ASTRA company',phone:'+77010011223',email:'buyer@quick.invalid',businessId:'123456789012',iban:'PRIVATE BANK'}});
 const exact=await db.order.create({data:{organizationId:org,clientId:client.id,number:7,title:'Exact oldest order',status:'COMPLETED',total:'100.25',createdAt:new Date('2020-01-01')}});
 for(let i=0;i<8;i++){const c=await db.client.create({data:{organizationId:org,name:'Beacon client '+i}});await db.order.create({data:{organizationId:org,clientId:c.id,number:100+i,title:'Beacon 7 order '+i,total:'1',createdAt:new Date('2022-01-01')}});}
 const special=await db.client.create({data:{organizationId:org,name:'Literal%_\\Name',email:'literal@quick.invalid'}});await db.order.create({data:{organizationId:org,clientId:special.id,number:200,title:'Literal%_\\Job',total:'1'}});
 return {org,owner,client,exact,cookie:await session(owner.id),workerCookie:await session(worker.id)};
}
async function search(cookie,q){const response=await fetch(base+'/search/quick?'+new URLSearchParams({q}),{headers:cookie?{Cookie:cookie}:{}});return {status:response.status,body:await response.json()};}
test('quick search is bounded, literal, owner-only and read-only',async t=>{
 const api=await server();try{
  const a=await fixture(),b=await fixture();await db.client.create({data:{organizationId:b.org,name:'Foreign only private'}});
  await t.test('sessions, roles and strict bounded input are enforced',async()=>{
   assert.equal((await search(undefined,'Aurora')).status,401);assert.equal((await search(a.workerCookie,'Aurora')).status,403);
   for(const q of ['','   ','x'.repeat(101),'bad\0value','bad\nvalue','bad\u0085value'])assert.equal((await search(a.cookie,q)).status,400);
   for(const query of ['q=Aurora&organizationId='+b.org,'q=Aurora&pageSize=100','q=Aurora&q=Beacon'])assert.equal((await fetch(base+'/search/quick?'+query,{headers:{Cookie:a.cookie}})).status,400);
  });
  await t.test('own data only, case-insensitive fields and minimal response',async()=>{
   const result=await search(a.cookie,'  auRorA  ');assert.equal(result.status,200);assert.deepEqual(result.body.orders.map(x=>x.id),[a.exact.id]);assert.deepEqual(result.body.clients.map(x=>x.id),[a.client.id]);
   assert.deepEqual(Object.keys(result.body.clients[0]).sort(),['company','id','name','phone']);assert.deepEqual(Object.keys(result.body.orders[0]).sort(),['clientName','id','number','status','title']);
   for(const q of ['ASTRA','77010011223']){const r=await search(a.cookie,q);assert.equal(r.body.orders[0].id,a.exact.id);assert.equal(r.body.clients[0].id,a.client.id);}
   assert.equal((await search(a.cookie,'buyer@quick.invalid')).body.clients[0].id,a.client.id);
   assert.deepEqual((await search(a.cookie,'Foreign only private')).body,{orders:[],clients:[],moreOrders:false,moreClients:false});
  });
  await t.test('limits, deterministic ordering and exact-number priority beyond the first page',async()=>{
   const first=await search(a.cookie,'Beacon'),again=await search(a.cookie,'Beacon');assert.deepEqual(first.body,again.body);assert.equal(first.body.orders.length,6);assert.equal(first.body.clients.length,6);assert.equal(first.body.moreOrders,true);assert.equal(first.body.moreClients,true);
   for(const q of ['7','#7','№ 0007']){const r=await search(a.cookie,q);assert.equal(r.status,200);assert.equal(r.body.orders[0].id,a.exact.id);assert.equal(new Set(r.body.orders.map(x=>x.id)).size,r.body.orders.length);}
   for(const q of ['2147483648','9'.repeat(100)])assert.equal((await search(a.cookie,q)).status,200);
  });
  await t.test('SQL pattern characters and SQL-looking text stay literal',async()=>{
   for(const q of ['%','_','\\','Literal%_\\']){const r=await search(a.cookie,q);assert.equal(r.status,200);assert.equal(r.body.orders.length,1);assert.equal(r.body.clients.length,1);assert.equal(r.body.moreOrders,false);}
   assert.deepEqual((await search(a.cookie,"' OR 1=1 --")).body,{orders:[],clients:[],moreOrders:false,moreClients:false});
  });
  await t.test('no ledger, audit, version or document sequence writes; disabled owner loses access',async()=>{
   const scope={organizationId:a.org};assert.equal(await db.document.count({where:scope}),0);assert.equal(await db.payment.count({where:scope}),0);assert.equal(await db.auditEvent.count({where:scope}),0);assert.equal((await db.organization.findUniqueOrThrow({where:{id:a.org}})).documentSeq,0);assert.equal((await db.order.findUniqueOrThrow({where:{id:a.exact.id}})).version,1);
   await db.user.update({where:{id:a.owner.id},data:{isActive:false}});assert.equal((await search(a.cookie,'Aurora')).status,401);
  });
 }finally{await api.stop();for(const organizationId of orgs){const where={organizationId};await db.order.deleteMany({where});await db.client.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:organizationId}});}await db.$disconnect();}
});
