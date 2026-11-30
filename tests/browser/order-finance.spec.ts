import 'dotenv/config';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import type {Page} from '@playwright/test';
import {test,expect,navigateWorkspace,type BrowserContext} from './fixtures';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
let org:string,outside:string,token:string,workerToken:string,ownerId:string,orderId:string,otherId:string,foreignId:string,paymentId:string;
test.beforeEach(async()=>{
 org=randomUUID();outside=randomUUID();await db.organization.createMany({data:[{id:org,name:'Order finance Edge QA'},{id:outside,name:'Outside finance QA'}]});
 async function session(role:'OWNER'|'EMPLOYEE'){
  const user=await db.user.create({data:{organizationId:org,role,name:'QA',email:randomUUID()+'@order-finance.invalid',passwordHash:'unused'}});
  if(role==='OWNER')ownerId=user.id;
  const value=randomBytes(32).toString('hex');await db.session.create({data:{userId:user.id,tokenHash:createHash('sha256').update(value).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});return value;
 }
 token=await session('OWNER');workerToken=await session('EMPLOYEE');
 const client=await db.client.create({data:{organizationId:org,name:'Ledger client'}}),foreign=await db.client.create({data:{organizationId:outside,name:'Other client'}});
 orderId=(await db.order.create({data:{organizationId:org,clientId:client.id,number:1,title:'Ledger A QA <script>',total:'100.25',actualHourlyRate:'0',items:{create:{description:'QA',quantity:1,unitPrice:'100.25',total:'100.25'}}}})).id;
 otherId=(await db.order.create({data:{organizationId:org,clientId:client.id,number:2,title:'Ledger B QA',total:'1000',actualHourlyRate:'0'}})).id;
 foreignId=(await db.order.create({data:{organizationId:outside,clientId:foreign.id,number:1,title:'FOREIGN PRIVATE',total:'1000'}})).id;
 const createdAt=new Date('2020-01-01T12:00:00Z');
 paymentId=(await db.payment.create({data:{organizationId:org,orderId,amount:'100.25',note:'PAYMENT QA',createdAt,idempotencyKey:randomUUID()}})).id;
 await db.expense.createMany({data:[{organizationId:org,orderId,amount:'10.11',description:'EXPENSE QA',category:'RENT',createdAt,idempotencyKey:randomUUID()},
  ...Array.from({length:25},(_,i)=>({organizationId:org,orderId,amount:'0.01',description:'Archive own '+i,category:'OTHER',createdAt,idempotencyKey:randomUUID()})),
  {organizationId:org,orderId:otherId,amount:'999.99',description:'OTHER ORDER PRIVATE',category:'OTHER',idempotencyKey:randomUUID()},
  {organizationId:outside,orderId:foreignId,amount:'777.77',description:'FOREIGN PRIVATE',category:'OTHER',idempotencyKey:randomUUID()}]});
 await db.payment.create({data:{organizationId:org,orderId:otherId,amount:'800',note:'OTHER ORDER PRIVATE',idempotencyKey:randomUUID()}});
});
test.afterEach(async()=>{
 const where={organizationId:{in:[org,outside]}};await db.paymentRefund.deleteMany({where});await db.payment.deleteMany({where});await db.expenseReversal.deleteMany({where});await db.expense.deleteMany({where});
 await db.orderItem.deleteMany({where:{order:where}});await db.order.deleteMany({where});await db.client.deleteMany({where});await db.auditEvent.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:{in:[org,outside]}}});
});
test.afterAll(async()=>{await db.$disconnect();});
async function login(context:BrowserContext){await context.addCookies([{name:'tirek_session',value:token,url:'http://localhost:3000',httpOnly:true}]);}
async function openLedger(page:Page){
 await page.goto('/');await navigateWorkspace(page,'Заказы');await page.getByRole('button',{name:/Ledger A QA/}).click();await page.getByRole('dialog').getByRole('button',{name:'Оплаты и расходы',exact:true}).click();
 return page.getByRole('dialog',{name:'Оплаты и расходы заказа',exact:true});
}
async function csv(page:Page){
 const [download,request]=await Promise.all([page.waitForEvent('download'),page.waitForRequest(r=>new URL(r.url()).pathname==='/api/movements/export'),page.getByRole('button',{name:'Скачать CSV',exact:true}).click()]);
 expect(new URL(request.url()).searchParams.get('orderId')).toBe(orderId);expect(new URL(request.url()).searchParams.has('page')).toBe(false);expect(download.suggestedFilename()).toBe('tirek-order-1-movements.csv');return readFile((await download.path())!,'utf8');
}
test('scoped history and CSV retain order context through a lost-response refund',async({page,context},testInfo)=>{
 await login(context);const ledger=await openLedger(page),list=ledger.getByRole('region',{name:'Операции заказа'});
 await expect(list.getByRole('row')).toHaveCount(21);await expect(ledger.locator('.stat').filter({hasText:'Расходы'})).toContainText('10,36');
 await list.getByRole('button',{name:'Далее',exact:true}).click();await expect(list.getByRole('row')).toHaveCount(8);
 const contents=await csv(page);expect(contents).toContain('PAYMENT QA');expect(contents.match(/Archive own /g)).toHaveLength(25);expect(contents.trim().split(/\r?\n/)).toHaveLength(28);expect(contents).not.toContain('OTHER ORDER PRIVATE');expect(contents).not.toContain('FOREIGN PRIVATE');
 await ledger.getByRole('textbox',{name:'Поиск',exact:true}).fill('PAYMENT QA');await list.getByRole('button',{name:'Открыть операцию',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(1);const operation=page.getByRole('dialog');
 await operation.getByLabel('Сумма возврата *',{exact:true}).fill('10.10');await operation.getByLabel('Причина финансовой операции *',{exact:true}).fill('Refund from order QA');
 const bodies:string[]=[];let calls=0;
 await page.route('**/api/finance/payments/*/refunds',async route=>{calls++;bodies.push(route.request().postData()!);if(calls===1){expect((await route.fetch()).status()).toBe(201);await route.abort('failed');}else await route.continue();});
 await operation.getByRole('button',{name:'Записать возврат',exact:true}).click();await expect(operation.getByRole('alert')).toBeVisible();
 await operation.getByRole('button',{name:'Повторить запрос',exact:true}).click();await expect(operation.getByRole('status')).toHaveText('Возврат записан');
 expect(new Set(bodies).size).toBe(1);expect(await db.paymentRefund.count({where:{organizationId:org,paymentId}})).toBe(1);
 await operation.getByRole('button',{name:'Закрыть',exact:true}).click();await expect(ledger.getByRole('textbox',{name:'Поиск',exact:true})).toHaveValue('PAYMENT QA');
 await ledger.getByRole('textbox',{name:'Поиск',exact:true}).fill('');await expect(ledger.locator('.stat').filter({hasText:'Поступления'})).toContainText('90,15');
 await expect(ledger.locator('.stat').filter({hasText:'Чистый денежный поток'})).toContainText('79,79');
 await page.screenshot({path:testInfo.outputPath('order-finance-desktop.png')});
 await ledger.getByRole('button',{name:'К заказу',exact:true}).click();await expect(page.getByRole('dialog').locator('.detail-money>div').nth(1)).toContainText('90,15');await expect(page.getByRole('dialog').locator('.detail-money>div').nth(2)).toContainText('10,10');
});
test('expense correction leaves the source order scoped and links to its new order',async({page,context})=>{
 await login(context);const ledger=await openLedger(page);await ledger.getByRole('textbox',{name:'Поиск',exact:true}).fill('EXPENSE QA');
 await ledger.getByRole('button',{name:'Открыть операцию',exact:true}).click();const operation=page.getByRole('dialog');
 await operation.getByRole('button',{name:'Исправить расход',exact:true}).click();await operation.getByLabel('Новая сумма, ₸ *',{exact:true}).fill('12.34');await operation.getByLabel('Описание расхода *',{exact:true}).fill('Corrected B QA');
 await operation.getByRole('combobox',{name:'Связать с заказом',exact:true}).selectOption(otherId);await operation.getByLabel('Причина финансовой операции *',{exact:true}).fill('Moved cost QA');
 await operation.getByRole('button',{name:'Сохранить исправление',exact:true}).click();await expect(operation.getByRole('status')).toHaveText('Расход исправлен');await operation.getByRole('button',{name:'Закрыть',exact:true}).click();
 await ledger.getByRole('textbox',{name:'Поиск',exact:true}).fill('');await expect(ledger.locator('.stat').filter({hasText:'Расходы'})).toContainText('0,25');
 const contents=await csv(page);expect(contents).toContain('Moved cost QA');expect(contents).not.toContain('Corrected B QA');expect(contents).not.toContain('OTHER ORDER PRIVATE');
 const target=await page.request.get('/api/movements/search?orderId='+otherId);expect((await target.json()).summary.expenses).toBe('1012.33');
 await ledger.getByRole('button',{name:'Сторнирования',exact:true}).click();await ledger.getByRole('button',{name:'Открыть операцию',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Открыть исправленный расход',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'№ 2 · Ledger B QA',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Заказ № 2',exact:true})).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(1);
});
test('mobile languages, period validation, error recovery and closing cancel an export',async({page,context},testInfo)=>{
 await login(context);await page.setViewportSize({width:390,height:844});await openLedger(page);
 for(const [locale,label,title,close] of [['ru','Оплаты и расходы','Оплаты и расходы заказа','Закрыть'],['kk','Төлемдер мен шығындар','Тапсырыс төлемдері мен шығындары','Жабу'],['en','Payments and expenses','Order payments and expenses','Close']]){
  if(locale!=='ru'){
   await page.locator('.language-switcher select').selectOption(locale);await page.getByRole('button',{name:/Ledger A QA/}).click();await page.getByRole('dialog').getByRole('button',{name:label,exact:true}).click();
  }
  const dialog=page.getByRole('dialog',{name:title,exact:true});await expect(dialog.getByRole('row')).toHaveCount(20);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(await dialog.locator('img,script').count()).toBe(0);
  if(locale==='ru')await page.screenshot({path:testInfo.outputPath('order-finance-mobile.png')});
  await dialog.getByRole('button',{name:close,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:close,exact:true}).click();
 }
 await page.locator('.language-switcher select').selectOption('ru');await page.getByRole('button',{name:/Ledger A QA/}).click();await page.getByRole('dialog').getByRole('button',{name:'Оплаты и расходы',exact:true}).click();
 const ledger=page.getByRole('dialog',{name:'Оплаты и расходы заказа'});
 await ledger.getByLabel('Дата с',{exact:true}).fill('2020-01-02');await ledger.getByLabel('Дата по',{exact:true}).fill('2020-01-01');await expect(ledger.getByRole('button',{name:'Скачать CSV',exact:true})).toBeDisabled();await expect(ledger.getByRole('alert')).toContainText('Начало периода позже окончания');
 await ledger.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();
 await page.route('**/api/movements/search?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Ledger temporarily unavailable'})}));
 await ledger.getByRole('button',{name:'Обновить',exact:true}).click();await expect(ledger.getByRole('alert')).toContainText('Ledger temporarily unavailable');await page.unroute('**/api/movements/search?*');await ledger.getByRole('alert').getByRole('button',{name:'Обновить',exact:true}).click();await expect(ledger.getByRole('alert')).toHaveCount(0);
 let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let downloads=0;page.on('download',()=>downloads++);
 await page.route('**/api/movements/export?*',async route=>{await held;try{await route.fulfill({status:200,contentType:'text/csv',body:'should not download'});}catch{}});
 const request=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/movements/export');await ledger.getByRole('button',{name:'Скачать CSV',exact:true}).click();await request;
 const aborted=page.waitForEvent('requestfailed',{predicate:r=>new URL(r.url()).pathname==='/api/movements/export'});
 await ledger.getByRole('button',{name:'Закрыть',exact:true}).click();await aborted;release();expect(downloads).toBe(0);
});
test('owner scope and revoked access protect order movements and CSV',async({page,context,baseURL})=>{
 const origin=baseURL??'http://localhost:3000';const get=(value:string,path:string)=>fetch(origin+'/api'+path,{headers:{Cookie:'tirek_session='+value}});
 expect((await get('','/movements/search?orderId='+orderId)).status).toBe(401);expect((await get(workerToken,'/movements/search?orderId='+orderId)).status).toBe(403);expect((await get(workerToken,'/movements/export?orderId='+orderId)).status).toBe(403);
 const foreign=await get(token,'/movements/search?orderId='+foreignId);expect((await foreign.json()).total).toBe(0);
 const exported=await get(token,'/movements/export?orderId='+foreignId);expect(await exported.text()).not.toContain('FOREIGN PRIVATE');
 await login(context);const ledger=await openLedger(page);await expect(ledger.getByRole('row')).toHaveCount(21);
 await db.user.update({where:{id:ownerId},data:{role:'EMPLOYEE'}});await ledger.getByRole('button',{name:'Обновить',exact:true}).click();await expect(ledger.getByRole('alert')).toContainText('Недостаточно прав');
 await expect(ledger.locator('tbody tr')).toHaveCount(0);await ledger.getByRole('button',{name:'Скачать CSV',exact:true}).click();await expect(ledger.getByRole('alert').filter({hasText:'Недостаточно прав'}).first()).toBeVisible();
 await ledger.getByRole('button',{name:'К заказу',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
});
