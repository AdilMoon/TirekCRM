import 'dotenv/config';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {orderDeadlineQuerySchema} from '@tirek/contracts';
import {OrderDeadlinesService} from '../backend/dist/modules/crm/order-deadlines.service.js';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL}),log:[{emit:'event',level:'query'}]});
let queries=0;db.$on('query',()=>queries++);
test('deadline board partitions active orders by Almaty date with scoped counts, dates, search and pagination',async()=>{
 const org=randomUUID(),outside=randomUUID(),empty=randomUUID(),where={organizationId:{in:[org,outside,empty]}};
 try{
  await db.organization.createMany({data:[org,outside,empty].map(id=>({id,name:'Deadline QA'}))});
  const client=await db.client.create({data:{organizationId:org,name:'Deadline client',company:'Deadline company'}});
  const foreign=await db.client.create({data:{organizationId:outside,name:client.name}});
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  function day(offset){const date=new Date(today+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date;}
  const ids=Array.from({length:105},()=>randomUUID());
  await db.order.createMany({data:ids.map((id,i)=>({id,organizationId:org,clientId:client.id,number:i+1,title:'Deadline '+(i+1),status:'IN_PROGRESS',total:'100.01',
   dueDate:i%5===0?day(-1-Math.floor(i/5)):i%5===1?day(0):i%5===2?day(1+Math.floor(i/5)%7):i%5===3?day(8+Math.floor(i/5)):null}))});
  await db.order.update({where:{id:ids[0]},data:{status:'COMPLETED'}});await db.order.update({where:{id:ids[1]},data:{status:'CANCELLED'}});
  await db.order.update({where:{id:ids[4]},data:{total:'0',repeatOfId:ids[2],repeatKey:randomUUID()}});
  const oldest=await db.order.create({data:{organizationId:org,clientId:client.id,number:106,title:'Old deadline QA',status:'NEW',total:'1',dueDate:day(-400)}});
  await db.order.create({data:{organizationId:outside,clientId:foreign.id,number:1,title:'Foreign deadline QA',total:'1',dueDate:day(-999)}});
  const before=await db.order.findMany({where:{organizationId:org},orderBy:{id:'asc'}});
  const service=new OrderDeadlinesService({client:db});const read=(input={})=>service.list(org,orderDeadlineQuerySchema.parse(input));
  queries=0;const all=await read();assert.equal(queries,1);assert.equal(all.today,today);assert.equal(all.total,104);assert.equal(all.items.length,20);
  assert.deepEqual(all.summary,{ALL:104,OVERDUE:21,TODAY:20,UPCOMING:21,LATER:21,NO_DATE:21});
  assert.equal(all.items[0].id,oldest.id);assert.equal(all.items[0].daysLate,400);
  for(const [window,total] of Object.entries(all.summary)){
   const filtered=await read({window,pageSize:100});assert.equal(filtered.total,total);assert.deepEqual(filtered.summary,all.summary);
   for(const row of filtered.items){assert.ok(![ids[0],ids[1]].includes(row.id));if(window==='TODAY'){assert.equal(row.dueDate,today);assert.equal(row.daysLate,0);}}
  }
  const next=await read({window:'UPCOMING',pageSize:100});
  assert.equal(next.items[0].dueDate,day(1).toISOString().slice(0,10));assert.equal(next.items.at(-1).dueDate,day(7).toISOString().slice(0,10));
  assert.equal((await read({window:'LATER'})).items[0].dueDate,day(8).toISOString().slice(0,10));
  assert.ok((await read({window:'NO_DATE',pageSize:100})).items.some(row=>row.id===ids[4]),'Free repeat visit is an active order too');
  assert.equal((await read({page:6})).items.length,4);const beyond=await read({page:99});assert.equal(beyond.items.length,0);assert.deepEqual(beyond.summary,all.summary);
  assert.equal((await read({q:'Deadline company'})).total,104);
  for(const q of ["x' OR 1=1 --",'%','No match']){const result=await read({q});assert.equal(result.total,0);assert.equal(result.summary.ALL,0);}
  const foreignResult=await service.list(outside,orderDeadlineQuerySchema.parse({}));assert.equal(foreignResult.total,1);assert.equal(foreignResult.items[0].title,'Foreign deadline QA');
  const none=await service.list(empty,orderDeadlineQuerySchema.parse({}));assert.equal(none.total,0);assert.ok(Object.values(none.summary).every(n=>n===0));
  for(const input of [{window:'ARCHIVE'},{organizationId:outside},{from:today},{page:0},{q:'bad\0query'}])assert.equal(orderDeadlineQuerySchema.safeParse(input).success,false);
  assert.deepEqual(await db.order.findMany({where:{organizationId:org},orderBy:{id:'asc'}}),before,'Read-only report cannot change deadlines or versions');
 }finally{
  await db.order.deleteMany({where:{...where,repeatOfId:{not:null}}});await db.order.deleteMany({where});await db.client.deleteMany({where});
  await db.organization.deleteMany({where:{id:{in:[org,outside,empty]}}});await db.$disconnect();
 }
});
