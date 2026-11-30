import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ListQuery, OrderQuery,QuickSearchQuery,QuickSearchResult } from '@tirek/contracts';
import { Database } from '../../database/database.service';
import { orderInclude, serializeOrder } from './crm.service';
@Injectable()
export class SearchService {
 constructor(private readonly db:Database) {}
 async quick(org:string,{q}:QuickSearchQuery):Promise<QuickSearchResult>{
  const literal=q.replace(/[\\%_]/g,'\\$&');
  const numeric=q.match(/^(?:#|№)?\s*(\d{1,10})$/),number=numeric?Number(numeric[1]):NaN;
  return this.db.client.$transaction(async tx=>{
   const exact=Number.isSafeInteger(number)&&number>0&&number<=2147483647?await tx.order.findFirst({where:{organizationId:org,number},select:{id:true,number:true,title:true,status:true,client:{select:{name:true}}}}):null;
   const orders=await tx.order.findMany({where:{organizationId:org,...(exact?{id:{not:exact.id}}:{}),OR:[{title:{contains:literal,mode:'insensitive'}},{client:{organizationId:org,OR:['name','company','phone'].map(field=>({[field]:{contains:literal,mode:'insensitive'}}))}}]},select:{id:true,number:true,title:true,status:true,client:{select:{name:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:7});
   const clients=await tx.client.findMany({where:{organizationId:org,OR:['name','company','phone','email'].map(field=>({[field]:{contains:literal,mode:'insensitive'}}))},select:{id:true,name:true,company:true,phone:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:7});
   const combined=exact?[exact,...orders]:orders;
   return {orders:combined.slice(0,6).map(({client,...order})=>({...order,clientName:client.name})),clients:clients.slice(0,6),moreOrders:combined.length>6,moreClients:clients.length>6};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
 }
 async clients(org:string,query:ListQuery) {
  const where:Prisma.ClientWhereInput={organizationId:org,...(query.q?{OR:['name','phone','company','email','businessId'].map(field=>({[field]:{contains:query.q,mode:'insensitive'}}))}:{})};
  const [rows,total]=await this.db.client.$transaction([
   this.db.client.client.findMany({where,select:{id:true,name:true,phone:true,email:true,company:true,address:true,businessId:true,bankName:true,iban:true,bic:true,version:true,createdAt:true,_count:{select:{orders:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(query.page-1)*query.pageSize,take:query.pageSize}),
   this.db.client.client.count({where}),
  ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  return {items:rows.map(({_count,...row})=>({...row,ordersCount:_count.orders})),total,page:query.page,pageSize:query.pageSize,pages:Math.ceil(total/query.pageSize)};
 }
 async orders(org:string,query:OrderQuery) {
  const number=/^\d+$/.test(query.q)?Number(query.q):NaN;
  const where:Prisma.OrderWhereInput={organizationId:org,...(query.status?{status:query.status}:{}),...(query.q?{OR:[
   {title:{contains:query.q,mode:'insensitive'}},{client:{name:{contains:query.q,mode:'insensitive'}}},
   {client:{company:{contains:query.q,mode:'insensitive'}}},
   ...(Number.isSafeInteger(number)&&number<=2147483647?[{number}]:[]),
  ]}:{})};
  const [rows,total]=await this.db.client.$transaction([
   this.db.client.order.findMany({where,include:orderInclude,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(query.page-1)*query.pageSize,take:query.pageSize}),
   this.db.client.order.count({where}),
  ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  return {items:rows.map(serializeOrder),total,page:query.page,pageSize:query.pageSize,pages:Math.ceil(total/query.pageSize)};
 }
}
