import 'dotenv/config';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import type {Page} from '@playwright/test';
import {test,expect,navigateWorkspace,type BrowserContext} from './fixtures';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
let org:string,outside:string,token:string,workerToken:string,ownerId:string,orderId:string,foreignOrderId:string,foreignDocId:string;
const bank={businessId:'123456789012',address:'QA address',bankName:'QA bank',iban:'KZ861250000000000001',bic:'TESTKZKX'};
test.beforeEach(async()=>{
 org=randomUUID();outside=randomUUID();await db.organization.createMany({data:[{id:org,name:'Order documents Edge QA',documentSeq:100,...bank},{id:outside,name:'Outside docs QA'}]});
 async function session(role:'OWNER'|'EMPLOYEE'){
  const user=await db.user.create({data:{organizationId:org,role,name:'QA owner',email:randomUUID()+'@order-docs.invalid',passwordHash:'unused'}});if(role==='OWNER')ownerId=user.id;
  const value=randomBytes(32).toString('hex');await db.session.create({data:{userId:user.id,tokenHash:createHash('sha256').update(value).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});return value;
 }
 token=await session('OWNER');workerToken=await session('EMPLOYEE');
 const client=await db.client.create({data:{organizationId:org,name:'Saved buyer <script>',company:'Saved company',...bank}}),foreign=await db.client.create({data:{organizationId:outside,name:'Foreign buyer'}});
 const order=await db.order.create({data:{organizationId:org,clientId:client.id,number:1,title:'Documents A QA',status:'COMPLETED',total:'100.25',payments:{create:{amount:'10.25',idempotencyKey:randomUUID()}},items:{create:{description:'Saved service <script>',quantity:1,unitPrice:'100.25',total:'100.25'}}}});orderId=order.id;
 const other=await db.order.create({data:{organizationId:org,clientId:client.id,number:2,title:'Documents B QA',status:'COMPLETED',total:'1'}});
 await db.order.create({data:{organizationId:org,clientId:client.id,number:3,title:'Documents empty QA',total:'1'}});
 foreignOrderId=(await db.order.create({data:{organizationId:outside,clientId:foreign.id,number:1,title:'FOREIGN PRIVATE',total:'1'}})).id;
 const snapshot={organization:{name:'Saved org',...bank},client:{name:'Saved buyer <script>',company:'Saved company',email:'',phone:'',address:'',...bank},orderNumber:1,title:'Saved A terms',total:'100.25',items:[{description:'Saved service',quantity:1,unitPrice:'100.25',total:'100.25'}]};
 await db.document.createMany({data:Array.from({length:27},(_,i)=>({organizationId:org,orderId,number:i+1,kind:i%2===0?'INVOICE_DRAFT':'ACT_DRAFT',createdAt:new Date('2020-01-01T12:00:00Z'),snapshot:i%2===0?{...snapshot,invoice:{orderVersion:1,paid:'10.25',amountDue:'90.00',dueDate:'2099-01-01',note:'',currency:'KZT'}}:snapshot}))});
 await db.document.create({data:{organizationId:org,orderId:other.id,number:99,snapshot:{...snapshot,title:'OTHER ORDER DOCUMENT'}}});
 foreignDocId=(await db.document.create({data:{organizationId:outside,orderId:foreignOrderId,number:1,snapshot:{...snapshot,title:'FOREIGN PRIVATE'}}})).id;
});
test.afterEach(async()=>{
 const where={organizationId:{in:[org,outside]}};await db.document.deleteMany({where});await db.payment.deleteMany({where});await db.orderItem.deleteMany({where:{order:where}});await db.order.deleteMany({where});await db.client.deleteMany({where});await db.auditEvent.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:{in:[org,outside]}}});
});
test.afterAll(async()=>{await db.$disconnect();});
async function login(context:BrowserContext){await context.addCookies([{name:'tirek_session',value:token,url:'http://localhost:3000',httpOnly:true}]);}
async function openHub(page:Page,title='Documents A QA'){
 await page.goto('/');await navigateWorkspace(page,'Заказы');await page.getByRole('button',{name:new RegExp(title)}).click();await page.getByRole('dialog').getByRole('button',{name:'Счета и акты',exact:true}).click();return page.getByRole('dialog',{name:'Документы заказа',exact:true});
}
test('order scope, creation and popup annulment keep the registry current',async({page,context},testInfo)=>{
 await login(context);const hub=await openHub(page);
 await expect(hub.getByRole('row')).toHaveCount(21);await hub.getByRole('button',{name:'Далее',exact:true}).click();await expect(hub.getByRole('row')).toHaveCount(8);
 await hub.locator('summary').filter({hasText:'Фильтры документов'}).click();await hub.getByRole('combobox',{name:'Вид документа',exact:true}).selectOption('INVOICE_DRAFT');await expect(hub.getByRole('row')).toHaveCount(15);
 await hub.getByRole('textbox',{name:'Поиск',exact:true}).fill('OTHER ORDER DOCUMENT');await expect(hub.getByText('За выбранный период и с этими фильтрами записей нет.',{exact:true})).toBeVisible();
 await hub.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();await hub.getByRole('button',{name:'Создать счёт',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(1);await page.getByLabel('Оплатить до',{exact:true}).fill('2099-01-01');await page.getByLabel('Примечание к счёту',{exact:true}).fill('Created from order hub');
 await page.getByRole('button',{name:'Создать счёт',exact:true}).click();await expect(hub.getByRole('status')).toHaveText('Счёт на оплату создан');
 let calls=0;const bodies:string[]=[];
 await page.route('**/api/orders/*/documents',async route=>{calls++;bodies.push(route.request().postData()!);if(calls===1){expect((await route.fetch()).status()).toBe(201);await route.abort('failed');}else if(calls===2)await route.fulfill({status:429,contentType:'application/json',body:'{}'});else await route.continue();});
 await hub.getByRole('button',{name:'Создать акт',exact:true}).click();await page.getByRole('button',{name:'Создать черновик',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
 await page.getByRole('button',{name:'Повторить запрос',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Слишком много запросов');
 await page.getByRole('button',{name:'Повторить запрос',exact:true}).click();await expect(hub.getByRole('status')).toHaveText('Черновик акта создан');expect(new Set(bodies).size).toBe(1);
 expect(await db.document.count({where:{organizationId:org,orderId}})).toBe(29);expect(await db.auditEvent.count({where:{organizationId:org,action:'DOCUMENT_CREATED'}})).toBe(1);
 const act=await db.document.findFirstOrThrow({where:{organizationId:org,orderId,kind:'ACT_DRAFT',idempotencyKey:{not:null}}});
 const [popup]=await Promise.all([page.waitForEvent('popup'),hub.locator('a[href="/documents/'+act.id+'"]').click()]);
 await expect(popup.getByRole('heading',{name:'Акт выполненных работ',exact:true})).toBeVisible();expect(await popup.locator('article img,article script').count()).toBe(0);
 await popup.getByRole('button',{name:'Аннулировать черновик',exact:true}).click();await popup.getByLabel('Причина аннулирования',{exact:true}).fill('Annulled from document tab');
 await popup.getByRole('button',{name:'Подтвердить аннулирование',exact:true}).click();await expect(popup.getByText('Черновик аннулирован',{exact:true})).toBeVisible();await popup.close();await page.bringToFront();
 const actRow=hub.getByRole('row').filter({has:page.locator('a[href="/documents/'+act.id+'"]')});await expect(actRow).toContainText('Черновик аннулирован');
 await page.screenshot({path:testInfo.outputPath('order-documents-desktop.png')});
 expect((await db.payment.aggregate({where:{organizationId:org,orderId},_sum:{amount:true}}))._sum.amount?.toFixed(2)).toBe('10.25');expect((await db.order.findUniqueOrThrow({where:{id:orderId}})).version).toBe(1);
});
test('annulled replay is explicit and revoked access clears the order registry',async({page,context,baseURL})=>{
 const origin=baseURL??'http://localhost:3000';const get=(value:string,path:string)=>fetch(origin+'/api'+path,{headers:{Cookie:'tirek_session='+value}});
 expect((await get('','/documents/search?orderId='+orderId)).status).toBe(401);expect((await get(workerToken,'/documents/search?orderId='+orderId)).status).toBe(403);
 expect((await get(token,'/documents/'+foreignDocId)).status).toBe(404);expect((await (await get(token,'/documents/search?orderId='+foreignOrderId)).json()).total).toBe(0);
 await login(context);const hub=await openHub(page);let actId='';
 await page.route('**/api/orders/*/documents',async route=>{const response=await route.fetch();expect(response.status()).toBe(201);actId=(await response.json()).id;await route.abort('failed');});
 await hub.getByRole('button',{name:'Создать акт',exact:true}).click();await page.getByRole('button',{name:'Создать черновик',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
 expect((await page.request.post('/api/documents/'+actId+'/annul',{headers:{Origin:origin},data:{version:1,idempotencyKey:randomUUID(),reason:'Annulled between retries'}})).status()).toBe(201);
 await page.unroute('**/api/orders/*/documents');await page.getByRole('button',{name:'Повторить запрос',exact:true}).click();
 await expect(hub.getByRole('status')).toHaveText('Черновик уже аннулирован. Откройте документы заказа.');expect(await db.document.count({where:{organizationId:org,orderId}})).toBe(28);
 await expect(hub.getByRole('button',{name:'Обновить',exact:true})).toBeEnabled();await db.user.update({where:{id:ownerId},data:{role:'EMPLOYEE'}});await hub.getByRole('button',{name:'Обновить',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('mobile registry supports three languages, empty orders and reload errors',async({page,context},testInfo)=>{
 await login(context);await page.setViewportSize({width:390,height:844});await openHub(page);
 for(const [locale,label,title,close] of [['ru','Счета и акты','Документы заказа','Закрыть'],['kk','Шоттар мен актілер','Тапсырыс құжаттары','Жабу'],['en','Invoices and acts','Order documents','Close']]){
  if(locale!=='ru'){await page.locator('.language-switcher select').selectOption(locale);await page.getByRole('button',{name:/Documents A QA/}).click();await page.getByRole('dialog').getByRole('button',{name:label,exact:true}).click();}
  const hub=page.getByRole('dialog',{name:title,exact:true});await expect(hub.getByRole('row')).toHaveCount(20);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(locale==='ru')await page.screenshot({path:testInfo.outputPath('order-documents-mobile.png')});
  await hub.getByRole('button',{name:close,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:close,exact:true}).click();
 }
 await page.locator('.language-switcher select').selectOption('ru');await page.getByRole('button',{name:/Documents empty QA/}).click();await page.getByRole('dialog').getByRole('button',{name:'Счета и акты',exact:true}).click();
 const hub=page.getByRole('dialog',{name:'Документы заказа'});await expect(hub.getByText('За выбранный период и с этими фильтрами записей нет.',{exact:true})).toBeVisible();await expect(hub.getByRole('button',{name:'Создать акт',exact:true})).toBeDisabled();
 await page.route('**/api/documents/search?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Documents temporarily unavailable'})}));
 await hub.getByRole('button',{name:'Обновить',exact:true}).click();await expect(hub.getByRole('alert')).toContainText('Documents temporarily unavailable');await page.unroute('**/api/documents/search?*');
 await hub.getByRole('alert').getByRole('button',{name:'Обновить',exact:true}).click();await expect(hub.getByRole('alert')).toHaveCount(0);
});

test('global act editor selects completed orders and sends a versioned retry key',async({page,context})=>{
 await login(context);await page.goto('/');await navigateWorkspace(page,'Документы');await page.getByRole('button',{name:'Создать акт',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Создать черновик акта',exact:true});
 await expect(editor.getByRole('button',{name:'Создать черновик',exact:true})).toBeDisabled();
 const picker=editor.getByRole('combobox');await expect(picker.locator('option')).toHaveCount(3);await expect(picker).not.toContainText('Documents empty QA');await picker.selectOption(orderId);
 const request=page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/orders/'+orderId+'/documents');
 await editor.getByRole('button',{name:'Создать черновик',exact:true}).click();const body=(await request).postDataJSON();expect(body.orderVersion).toBe(1);expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
 await expect(page.getByRole('dialog')).toHaveCount(0);expect(await db.document.count({where:{organizationId:org,orderId,idempotencyKey:body.idempotencyKey}})).toBe(1);
});
