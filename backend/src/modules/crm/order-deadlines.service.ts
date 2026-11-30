import {Injectable} from '@nestjs/common';
import {Prisma} from '@prisma/client';
import type {OrderDeadlinePage,OrderDeadlineQuery,OrderDeadlineRow} from '@tirek/contracts';
import {Database} from '../../database/database.service';
type Row=Omit<OrderDeadlineRow,'id'>&{id:string|null;today:string;filtered:bigint;all:bigint;overdue:bigint;todayCount:bigint;upcoming:bigint;later:bigint;noDate:bigint};
@Injectable()
export class OrderDeadlinesService {
 constructor(private readonly db:Database){}
 async list(org:string,query:OrderDeadlineQuery):Promise<OrderDeadlinePage>{
  const n=/^\d+$/.test(query.q)?Number(query.q):NaN,number=Number.isSafeInteger(n)&&n<=2147483647?n:null;
  // One statement gives the clock, counters and page the same snapshot.
  const rows=await this.db.client.$queryRaw<Row[]>(Prisma.sql`WITH
   clock AS (SELECT (now() AT TIME ZONE 'Asia/Almaty')::date AS today),
   scope AS (SELECT o.id,o.number,o.title,o.status,o."dueDate" AS deadline,c.name AS "clientName"
    FROM "Order" o JOIN "Client" c ON c.id=o."clientId" AND c."organizationId"=o."organizationId"
    WHERE o."organizationId"=${org}::uuid AND o.status IN ('NEW','CONFIRMED','IN_PROGRESS')
    ${query.q?Prisma.sql`AND (strpos(lower(o.title),lower(${query.q}))>0 OR strpos(lower(c.name),lower(${query.q}))>0
     OR strpos(lower(c.company),lower(${query.q}))>0 ${number===null?Prisma.empty:Prisma.sql`OR o.number=${number}`})`:Prisma.empty}),
   classified AS (SELECT s.*,CASE WHEN deadline IS NULL THEN 'NO_DATE' WHEN deadline<today THEN 'OVERDUE'
    WHEN deadline=today THEN 'TODAY' WHEN deadline<=today+7 THEN 'UPCOMING' ELSE 'LATER' END AS bucket,
    CASE WHEN deadline<today THEN today-deadline ELSE 0 END AS "daysLate" FROM scope s CROSS JOIN clock),
   summary AS (SELECT count(*) AS all,count(*) FILTER (WHERE bucket='OVERDUE') AS overdue,
    count(*) FILTER (WHERE bucket='TODAY') AS "todayCount",count(*) FILTER (WHERE bucket='UPCOMING') AS upcoming,
    count(*) FILTER (WHERE bucket='LATER') AS later,count(*) FILTER (WHERE bucket='NO_DATE') AS "noDate" FROM classified),
   filtered AS (SELECT * FROM classified ${query.window==='ALL'?Prisma.empty:Prisma.sql`WHERE bucket=${query.window}`}),
   counts AS (SELECT count(*) AS filtered FROM filtered),
   page AS (SELECT id,number,title,status,"clientName",to_char(deadline,'YYYY-MM-DD') AS "dueDate","daysLate",deadline
    FROM filtered ORDER BY deadline ASC NULLS LAST,number,id LIMIT ${query.pageSize} OFFSET ${(query.page-1)*query.pageSize})
   SELECT p.*,s.*,c.filtered,to_char(clock.today,'YYYY-MM-DD') AS today FROM summary s CROSS JOIN counts c CROSS JOIN clock
    LEFT JOIN page p ON TRUE ORDER BY p.deadline ASC NULLS LAST,p.number,p.id`);
  const head=rows[0],total=Number(head.filtered);
  return {today:head.today,total,page:query.page,pageSize:query.pageSize,pages:Math.ceil(total/query.pageSize),
   summary:{ALL:Number(head.all),OVERDUE:Number(head.overdue),TODAY:Number(head.todayCount),UPCOMING:Number(head.upcoming),LATER:Number(head.later),NO_DATE:Number(head.noDate)},
   items:rows.filter(row=>row.id!==null).map(row=>({id:row.id!,number:row.number,title:row.title,status:row.status,
    clientName:row.clientName,dueDate:row.dueDate,daysLate:row.daysLate}))};
 }
}
