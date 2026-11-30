import 'dotenv/config';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {test,expect,navigateWorkspace,type BrowserContext} from './fixtures';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
let org:string,outside:string,token:string,workerToken:string,otherToken:string,ownerId:string,todayId:string,lateId:string,today:string;
function day(offset:number){const date=new Date(today+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);}
test.beforeEach(async()=>{
 org=randomUUID();outside=randomUUID();await db.organization.createMany({data:[{id:org,name:'Deadline Edge QA'},{id:outside,name:'Outside deadline QA'}]});
 async function session(organizationId:string,role:'OWNER'|'EMPLOYEE'){
  const user=await db.user.create({data:{organizationId,role,name:'QA',email:randomUUID()+'@deadlines.invalid',passwordHash:'unused'}});
  if(organizationId===org&&role==='OWNER')ownerId=user.id;
  const value=randomBytes(32).toString('hex');await db.session.create({data:{userId:user.id,tokenHash:createHash('sha256').update(value).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});return value;
 }
 token=await session(org,'OWNER');workerToken=await session(org,'EMPLOYEE');otherToken=await session(outside,'OWNER');
 today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Almaty',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const client=await db.client.create({data:{organizationId:org,name:'Клиент сроков QA <script>',company:'Компания сроков QA'}});
 for(const [index,title,offset,status] of [[0,'План просрочен QA',-3,'NEW'],[1,'План сегодня QA',0,'NEW'],[2,'План через неделю QA',7,'CONFIRMED'],[3,'План без срока QA',null,'IN_PROGRESS'],[4,'Завершённый QA',0,'COMPLETED'],[5,'Отменённый QA',0,'CANCELLED']] as const){
  const order=await db.order.create({data:{organizationId:org,clientId:client.id,number:index+1,title,status,total:'100.01',dueDate:offset===null?null:new Date(day(offset)+'T00:00:00Z'),
   items:{create:{description:'Услуга QA',quantity:1,unitPrice:'100.01',total:'100.01'}}}});
  if(index===0)lateId=order.id;if(index===1)todayId=order.id;
 }
 await db.order.createMany({data:Array.from({length:25},(_,index)=>({organizationId:org,clientId:client.id,number:index+10,title:'Дополнительный план QA '+index,total:'1'}))});
});
test.afterEach(async()=>{
 const where={organizationId:{in:[org,outside]}};await db.orderItem.deleteMany({where:{order:where}});await db.order.deleteMany({where});await db.client.deleteMany({where});
 await db.auditEvent.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:{in:[org,outside]}}});
});
test.afterAll(async()=>{await db.$disconnect();});
async function login(context:BrowserContext){await context.addCookies([{name:'tirek_session',value:token,url:'http://localhost:3000',httpOnly:true}]);}

test('owner pages active deadlines and moves a today order to a later deadline through its existing editor',async({page,context},testInfo)=>{
 await login(context);await page.goto('/');await navigateWorkspace(page,'Заказы');await page.getByRole('button',{name:'План по срокам',exact:true}).click();
 const board=page.getByRole('region',{name:'Сроки активных заказов'});
 await expect(board.getByRole('row')).toHaveCount(21);await expect(board.getByRole('button',{name:'Все активные',exact:true})).toContainText('29');
 const unused:string[]=[];page.on('request',request=>{const url=new URL(request.url());if(url.pathname==='/api/orders/search')unused.push(url.search);});
 await board.getByRole('button',{name:'Без срока',exact:true}).click();await expect(board.getByRole('row')).toHaveCount(21);
 await board.getByRole('button',{name:'Далее',exact:true}).click();await expect(board.getByRole('row')).toHaveCount(7);
 await db.order.updateMany({where:{organizationId:org,dueDate:null,number:{gte:29}},data:{dueDate:new Date(day(1)+'T00:00:00Z')}});
 await board.getByRole('button',{name:'Обновить',exact:true}).click();
 await expect(board.getByText('Страница 1 из 1 · Всего: 20',{exact:true})).toBeVisible();
 await expect(board.getByRole('row')).toHaveCount(21);
 await board.getByRole('button',{name:'Сегодня',exact:true}).click();await expect(board.getByRole('row')).toHaveCount(2);expect(unused).toHaveLength(0);
 await page.screenshot({path:testInfo.outputPath('deadline-desktop.png'),fullPage:true});
 await board.getByRole('button',{name:'№ 2 · План сегодня QA',exact:true}).click();await page.getByRole('button',{name:'Редактировать заказ',exact:true}).click();
 await page.getByLabel('Срок выполнения',{exact:true}).fill(day(8));await page.getByRole('button',{name:'Сохранить',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('Заказ изменён');await expect(board.getByText('Заказов на выбранный период нет.',{exact:true})).toBeVisible();
 await board.getByRole('button',{name:'Позже',exact:true}).click();await expect(board.getByRole('button',{name:'№ 2 · План сегодня QA',exact:true})).toBeVisible();
 const changed=await db.order.findUniqueOrThrow({where:{id:todayId}});expect(changed.dueDate?.toISOString().slice(0,10)).toBe(day(8));expect(changed.version).toBe(2);
 expect(await db.auditEvent.count({where:{organizationId:org,entityId:todayId,action:'ORDER_UPDATED'}})).toBe(1);
 const views=page.getByRole('group',{name:'Представление заказов'});
 await views.getByRole('button',{name:'Все заказы',exact:true}).click();
 await page.getByRole('textbox',{name:'Поиск',exact:true}).fill('План через неделю QA');
 await expect(page.getByRole('button',{name:/План через неделю QA/})).toBeVisible();
 await views.getByRole('button',{name:'План по срокам',exact:true}).click();await views.getByRole('button',{name:'Все заказы',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Поиск',exact:true})).toHaveValue('План через неделю QA');
});

test('stale edits cannot overwrite a deadline changed in another session',async({page,context})=>{
 await login(context);await page.goto('/');await navigateWorkspace(page,'Заказы');await page.getByRole('button',{name:'План по срокам',exact:true}).click();
 const board=page.getByRole('region',{name:'Сроки активных заказов'});await board.getByRole('button',{name:'Просрочены',exact:true}).click();
 await expect(board.getByText('Просрочка: 3 дн.',{exact:true})).toBeVisible();
 await board.getByRole('button',{name:'№ 1 · План просрочен QA',exact:true}).click();await page.getByRole('button',{name:'Редактировать заказ',exact:true}).click();
 await db.order.update({where:{id:lateId},data:{dueDate:new Date(day(1)+'T00:00:00Z'),version:{increment:1}}});
 await page.getByLabel('Срок выполнения',{exact:true}).fill(day(8));await page.getByRole('button',{name:'Сохранить',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Заказ уже изменён. Откройте его заново');
 expect((await db.order.findUniqueOrThrow({where:{id:lateId}})).dueDate?.toISOString().slice(0,10)).toBe(day(1));
 await page.getByRole('button',{name:'Отмена',exact:true}).click();await board.getByRole('button',{name:'Обновить',exact:true}).click();
 await expect(board.getByText('Заказов на выбранный период нет.',{exact:true})).toBeVisible();
 await board.getByRole('button',{name:'Следующие 7 дней',exact:true}).click();await expect(board.getByRole('button',{name:'№ 1 · План просрочен QA',exact:true})).toBeVisible();
});

test('mobile languages, search and failure recovery respect owner scope and revoked access',async({page,context,baseURL},testInfo)=>{
 const origin=baseURL??'http://localhost:3000';
 async function get(value:string,query=''){return fetch(origin+'/api/orders/deadlines'+query,{headers:{Cookie:'tirek_session='+value}});}
 expect((await get('')).status).toBe(401);expect((await get(workerToken)).status).toBe(403);expect((await (await get(otherToken)).json()).summary.ALL).toBe(0);
 expect((await get(token,'?window=ARCHIVE')).status).toBe(400);expect((await get(token,'?organizationId='+outside)).status).toBe(400);
 const response=await get(token);expect(response.headers.get('cache-control')).toContain('no-store');expect((await response.json()).today).toBe(today);
 await db.order.update({where:{id:lateId},data:{title:'План просрочен QA <script> '+ 'Ж'.repeat(100)}});
 await login(context);await page.setViewportSize({width:390,height:844});await page.goto('/');await navigateWorkspace(page,'Заказы');await page.getByRole('button',{name:'План по срокам',exact:true}).click();
 const board=page.getByRole('region',{name:/Сроки активных заказов|Белсенді тапсырыстардың мерзімдері|Active order deadlines/});
 for(const [locale,title] of [['ru','План по срокам'],['kk','Мерзімдер жоспары'],['en','Deadline plan']]){
  await page.locator('.language-switcher select').selectOption(locale);await expect(board.getByRole('heading',{name:title,exact:true})).toBeVisible();
  await expect(board.getByRole('row')).toHaveCount(20);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 expect(await board.locator('img,script').count()).toBe(0);await page.locator('.language-switcher select').selectOption('ru');
 await board.getByRole('button',{name:'Просрочены',exact:true}).click();await expect(board.getByRole('row')).toHaveCount(1);
 await page.screenshot({path:testInfo.outputPath('deadline-mobile.png'),fullPage:true});
 await board.getByRole('textbox',{name:'Поиск',exact:true}).fill("x' OR 1=1 --");await expect(board.getByText('Заказов на выбранный период нет.',{exact:true})).toBeVisible();
 await page.route('**/api/orders/deadlines?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Временная ошибка сроков'})}));
 await board.getByRole('button',{name:'Обновить',exact:true}).click();await expect(board.getByRole('alert')).toContainText('Временная ошибка сроков');
 await page.unroute('**/api/orders/deadlines?*');await board.getByRole('alert').getByRole('button',{name:'Обновить',exact:true}).click();await expect(board.getByRole('alert')).toHaveCount(0);
 await board.getByRole('textbox',{name:'Поиск',exact:true}).fill('');await expect(board.getByRole('row')).toHaveCount(1);
 await db.user.update({where:{id:ownerId},data:{role:'EMPLOYEE'}});await board.getByRole('button',{name:'Обновить',exact:true}).click();await expect(board.getByRole('alert')).toContainText('Недостаточно прав');
 await expect(board.getByRole('button',{name:/№ 1 · План просрочен QA/})).toHaveCount(0);
});
