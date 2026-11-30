import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {actCreationSchema} from '@tirek/contracts';
import {CrmService} from '../backend/dist/modules/crm/crm.service.js';
import {AuditService} from '../backend/dist/modules/audit/audit.service.js';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL,max:6})});
const origin=process.env.WEB_ORIGIN??'http://localhost:3000',orgs=[];let base;
async function server(){
 const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const child=spawn(process.execPath,['backend/dist/main.js'],{env:{...process.env,API_HOST:'127.0.0.1',API_PORT:String(port)},stdio:'ignore',windowsHide:true});
 let spawnError;child.on('error',e=>{spawnError=e;});const exited=new Promise(resolve=>child.once('close',resolve));
 const stop=async()=>{if(child.exitCode===null&&!spawnError)child.kill();await exited;};base='http://127.0.0.1:'+port+'/api';
 try{for(let n=0;n<80;n++){if(spawnError)throw spawnError;if(child.exitCode!==null)throw Error('API stopped');try{if((await fetch(base+'/health',{signal:AbortSignal.timeout(500)})).ok)return {stop};}catch{}await delay(150);}throw Error('API readiness timeout');}catch(e){await stop();throw e;}
}
async function session(userId){const token=randomBytes(32).toString('hex');await db.session.create({data:{userId,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});return 'tirek_session='+token;}
async function fixture(){
 const id=randomUUID();orgs.push(id);const org=await db.organization.create({data:{id,name:'Act QA',address:'QA',businessId:'123456789012',bankName:'QA bank',iban:'KZ861250000000000001',bic:'TESTKZKX'}});
 const owner=await db.user.create({data:{organizationId:id,role:'OWNER',name:'QA',email:randomUUID()+'@acts.invalid',passwordHash:'unused'}});
 const worker=await db.user.create({data:{organizationId:id,role:'EMPLOYEE',name:'QA',email:randomUUID()+'@acts.invalid',passwordHash:'unused'}});
 const client=await db.client.create({data:{organizationId:id,name:'Saved buyer',company:'Saved company'}});
 const orders=[];for(let i=0;i<3;i++)orders.push(await db.order.create({data:{organizationId:id,clientId:client.id,number:i+1,title:'Act order '+i,status:i===2?'NEW':'COMPLETED',total:'30.03',items:{create:{description:'QA',quantity:3,unitPrice:'10.01',total:'30.03'}}}}));
 return {...org,owner,worker,client,orders,cookie:await session(owner.id),workerCookie:await session(worker.id)};
}
async function request(path,{cookie,body,source=origin}={}){const r=await fetch(base+path,{method:'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(source?{Origin:source}:{}),'Content-Type':'application/json'},body:JSON.stringify(body??{})});return {status:r.status,body:await r.json()};}
const input=(order,extra={})=>({orderVersion:order.version,idempotencyKey:randomUUID(),...extra});
const counts=async organizationId=>({documents:await db.document.count({where:{organizationId}}),audit:await db.auditEvent.count({where:{organizationId}}),sequence:(await db.organization.findUniqueOrThrow({where:{id:organizationId}})).documentSeq});
test('act drafts bind retry keys, snapshots and owner checks without changing money',async t=>{
 const api=await server();try{
  const a=await fixture(),b=await fixture();let first,body;
  const create=(tenant,order,payload=input(order))=>request('/orders/'+order.id+'/documents',{cookie:tenant.cookie,body:payload});
  await t.test('strict full contract and owner/tenant/Origin/version/state boundaries',async()=>{
   assert.equal(actCreationSchema.parse({}),undefined);
   for(const value of [{orderVersion:1},{idempotencyKey:randomUUID()},{orderVersion:0,idempotencyKey:randomUUID()},{orderVersion:1,idempotencyKey:randomUUID(),actorId:a.owner.id},{organizationId:b.id}]){
    assert.equal(actCreationSchema.safeParse(value).success,false);assert.equal((await create(a,a.orders[0],value)).status,400);
   }
   for(const [cookie,status] of [[undefined,401],[a.workerCookie,403],[b.cookie,404]])assert.equal((await request('/orders/'+a.orders[0].id+'/documents',{cookie,body:input(a.orders[0])})).status,status);
   assert.equal((await request('/orders/'+a.orders[0].id+'/documents',{cookie:a.cookie,source:'https://evil.invalid',body:input(a.orders[0])})).status,403);
   assert.equal((await create(a,a.orders[0],input(a.orders[0],{orderVersion:9}))).status,409);
   assert.equal((await create(a,a.orders[2])).status,409);assert.deepEqual(await counts(a.id),{documents:0,audit:0,sequence:0});
  });
  await t.test('three simultaneous identical requests create one act and one audit event',async()=>{
   body=input(a.orders[0]);const results=await Promise.all([1,2,3].map(()=>create(a,a.orders[0],body)));
   assert.deepEqual(results.map(r=>r.status),[201,201,201]);first=results[0].body;
   for(const result of results)assert.equal(result.body.id,first.id);
   assert.equal(first.snapshot.act.orderVersion,1);assert.equal(first.snapshot.client.company,'Saved company');
   assert.deepEqual(await counts(a.id),{documents:1,audit:1,sequence:1});
   assert.equal(await db.payment.count({where:{organizationId:a.id}}),0);
  });
  await t.test('replay is immutable after later changes; changed input, other order and cross-kind reuse conflict',async()=>{
   await db.client.update({where:{id:a.client.id},data:{company:'Changed company'}});await db.organization.update({where:{id:a.id},data:{bankName:'Changed bank'}});
   await db.payment.create({data:{organizationId:a.id,orderId:a.orders[0].id,amount:'0.01',idempotencyKey:randomUUID()}});await db.order.update({where:{id:a.orders[0].id},data:{version:{increment:1}}});
   const replay=await create(a,a.orders[0],body);assert.equal(replay.status,201);assert.deepEqual(replay.body.snapshot,first.snapshot);
   assert.equal((await create(a,a.orders[0],{...body,orderVersion:2})).status,409);assert.equal((await create(a,a.orders[1],body)).status,409);
   assert.equal((await request('/orders/'+a.orders[0].id+'/invoices',{cookie:a.cookie,body:{...body,dueDate:null,note:''}})).status,409);
   const invoiceBody=input(a.orders[1]);assert.equal((await request('/orders/'+a.orders[1].id+'/invoices',{cookie:a.cookie,body:invoiceBody})).status,201);
   assert.equal((await create(a,a.orders[1],invoiceBody)).status,409);assert.deepEqual(await counts(a.id),{documents:2,audit:2,sequence:2});
   const upper=await request('/orders/'+a.orders[0].id.toUpperCase()+'/documents',{cookie:a.cookie,body:{...body,idempotencyKey:body.idempotencyKey.toUpperCase()}});assert.equal(upper.status,201);assert.equal(upper.body.id,first.id);
  });
  await t.test('annulled replay cannot revive the act; intentional new key creates a new snapshot',async()=>{
   const annul=await request('/documents/'+first.id+'/annul',{cookie:a.cookie,body:{version:1,idempotencyKey:randomUUID(),reason:'QA annulled'}});assert.equal(annul.status,201);
   const replay=await create(a,a.orders[0],body);assert.equal(replay.body.status,'ANNULLED');assert.equal(replay.body.id,first.id);assert.deepEqual(replay.body.snapshot,first.snapshot);
   const next=await create(a,a.orders[0],{orderVersion:2,idempotencyKey:randomUUID()});assert.equal(next.status,201);assert.notEqual(next.body.id,first.id);assert.equal(next.body.snapshot.client.company,'Changed company');assert.equal(next.body.snapshot.organization.bankName,'Changed bank');
  });
  await t.test('audit failure rolls back the document and number; legacy empty body remains compatible',async()=>{
   const before=await counts(a.id);const broken=new CrmService({client:db},{record:()=>{throw Error('QA audit outage');}});
   await assert.rejects(()=>broken.createDocument(a.id,a.orders[1].id,a.owner,input(a.orders[1])),/QA audit outage/);assert.deepEqual(await counts(a.id),before);
   const legacy=await create(a,a.orders[1],{});assert.equal(legacy.status,201);assert.equal(legacy.body.idempotencyKey,null);assert.equal(legacy.body.snapshot.act,undefined);
  });
  await t.test('stale disabled or employee actors are denied even when replaying a committed key',async()=>{
   const service=new CrmService({client:db},new AuditService({client:db}));
   await db.user.update({where:{id:a.owner.id},data:{isActive:false}});
   await assert.rejects(()=>service.createDocument(a.id,a.orders[0].id,a.owner,body),e=>e.getStatus()===403);
   await assert.rejects(()=>service.createDocument(a.id,a.orders[1].id,a.worker,input(a.orders[1])),e=>e.getStatus()===403);
   await assert.rejects(()=>service.createDocument(a.id,a.orders[1].id,b.owner,input(a.orders[1])),e=>e.getStatus()===403);
  });
 }finally{await api.stop();for(const organizationId of orgs){const where={organizationId};await db.document.deleteMany({where});await db.payment.deleteMany({where});await db.orderItem.deleteMany({where:{order:where}});await db.order.deleteMany({where});await db.client.deleteMany({where});await db.auditEvent.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:organizationId}});}await db.$disconnect();}
});
