import 'dotenv/config';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {test,expect,navigateWorkspace,type BrowserContext} from './fixtures';
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
let org:string,outside:string,token:string,ownerId:string,orderId:string;
test.beforeEach(async()=>{
 org=randomUUID();outside=randomUUID();await db.organization.createMany({data:[{id:org,name:'Quick search Edge QA'},{id:outside,name:'Outside search QA'}]});
 const user=await db.user.create({data:{organizationId:org,role:'OWNER',name:'QA owner',email:org+'@quick-edge.invalid',passwordHash:'unused'}});ownerId=user.id;token=randomBytes(32).toString('hex');await db.session.create({data:{userId:user.id,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});
 const client=await db.client.create({data:{organizationId:org,name:'Aurora <img src=x>',company:'ASTRA company',phone:'+77010011223'}}),foreign=await db.client.create({data:{organizationId:outside,name:'Foreign private'}});
 orderId=(await db.order.create({data:{organizationId:org,clientId:client.id,number:7,title:'Repair <script> QA',status:'COMPLETED',total:'100.25',createdAt:new Date('2020-01-01')}})).id;
 for(let i=0;i<8;i++){const c=await db.client.create({data:{organizationId:org,name:'Beacon client '+i}});await db.order.create({data:{organizationId:org,clientId:c.id,number:100+i,title:'Beacon 7 order '+i,total:'1'}});}
 await db.order.create({data:{organizationId:outside,clientId:foreign.id,number:7,title:'Foreign private',total:'1'}});
 await db.document.create({data:{organizationId:org,orderId,number:1,snapshot:{organization:{name:'QA',address:'QA',businessId:'123456789012'},client:{name:'Aurora',phone:'',email:'',company:'',address:''},orderNumber:7,title:'Saved repair',items:[],total:'100.25'}}});
});
test.afterEach(async()=>{const where={organizationId:{in:[org,outside]}};await db.document.deleteMany({where});await db.order.deleteMany({where});await db.client.deleteMany({where});await db.user.deleteMany({where});await db.organization.deleteMany({where:{id:{in:[org,outside]}}});});
test.afterAll(async()=>{await db.$disconnect();});
async function login(context:BrowserContext){await context.addCookies([{name:'tirek_session',value:token,url:'http://localhost:3000',httpOnly:true}]);}

test('keyboard opens fresh orders and client history from any section without nested dialogs',async({page,context},testInfo)=>{
 await login(context);await page.goto('/');await navigateWorkspace(page,'Финансы');await page.keyboard.press('Control+k');
 const search=page.getByRole('dialog',{name:'Быстрый поиск',exact:true}),input=search.getByRole('textbox',{name:'Найти заказ или клиента',exact:true});await expect(input).toBeFocused();await input.fill('7');expect((await search.locator('.quick-search-field').boundingBox())!.height).toBeLessThan(85);
 const result=search.getByRole('button',{name:/№ 7 · Repair/});await expect(result).toBeVisible();expect(await search.locator('img,script').count()).toBe(0);await expect(search).not.toContainText('Foreign private');
 await db.order.update({where:{id:orderId},data:{title:'Fresh repair title',version:{increment:1}}});await input.press('ArrowDown');await expect(result).toBeFocused();await result.press('Enter');
 await expect(page.getByRole('dialog')).toHaveCount(1);await expect(page.getByRole('dialog')).toContainText('Fresh repair title');await page.keyboard.press('Control+k');await expect(page.getByRole('dialog',{name:'Быстрый поиск',exact:true})).toHaveCount(0);await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();await input.fill('77010011223');await search.getByRole('region',{name:'Клиенты',exact:true}).getByRole('button',{name:/Aurora/}).click();
 await expect(page.getByRole('dialog',{name:'Карточка клиента',exact:true})).toContainText('ASTRA company');await expect(page.getByRole('dialog')).toHaveCount(1);await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();await input.fill('Beacon');await expect(search.getByRole('status')).toContainText('6+');await page.screenshot({path:testInfo.outputPath('quick-search-desktop.png')});
 await search.getByRole('button',{name:'Очистить поиск',exact:true}).click();await expect(input).toBeFocused();await input.press('ArrowDown');await page.keyboard.press('Enter');await expect(page.getByRole('heading',{name:'Заказы',exact:true})).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('older replies and closing during a detail request cannot show stale results or reopen a card',async({page,context})=>{
 await login(context);await page.goto('/');await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();const search=page.getByRole('dialog',{name:'Быстрый поиск',exact:true}),input=search.getByRole('textbox');
 let release!:()=>void,received!:()=>void,finished!:()=>void;const held=new Promise<void>(resolve=>release=resolve),started=new Promise<void>(resolve=>received=resolve),done=new Promise<void>(resolve=>finished=resolve);
 await page.route('**/api/search/quick?*',async route=>{if(new URL(route.request().url()).searchParams.get('q')!=='Repair')return route.continue();const response=await route.fetch();received();await held;try{await route.fulfill({response});}catch{}finally{finished();}});
 await input.fill('Repair');await started;await input.fill('Beacon');await expect(search.getByRole('region',{name:'Заказы',exact:true}).getByRole('button')).toHaveCount(6);release();await done;await expect(search).not.toContainText('Repair <script> QA');await page.unroute('**/api/search/quick?*');
 await input.fill('#7');const result=search.getByRole('button',{name:/№ 7 · Repair/});await expect(result).toBeVisible();
 let releaseDetail!:()=>void,detailStarted!:()=>void,detailFinished!:()=>void;const detailHeld=new Promise<void>(resolve=>releaseDetail=resolve),detailReceived=new Promise<void>(resolve=>detailStarted=resolve),detailDone=new Promise<void>(resolve=>detailFinished=resolve);
 await page.route('**/api/orders/'+orderId,async route=>{const response=await route.fetch();detailStarted();await detailHeld;try{await route.fulfill({response});}catch{}finally{detailFinished();}});
 const failed=page.waitForEvent('requestfailed',request=>new URL(request.url()).pathname==='/api/orders/'+orderId);await result.click();await detailReceived;await page.keyboard.press('Escape');await failed;await expect(page.getByRole('dialog')).toHaveCount(0);releaseDetail();await detailDone;await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('search recovers from 503 and clears the workspace on revoked owner access',async({page,context})=>{
 await login(context);await page.goto('/');await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();const search=page.getByRole('dialog',{name:'Быстрый поиск',exact:true}),input=search.getByRole('textbox');
 await page.route('**/api/search/quick?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Search temporarily unavailable'})}));await input.fill('Repair');await expect(search.getByRole('alert')).toContainText('Search temporarily unavailable');await expect(search.locator('[data-search-result]')).toHaveCount(0);
 await page.unroute('**/api/search/quick?*');await search.getByRole('button',{name:'Обновить',exact:true}).click();await expect(search.getByRole('button',{name:/№ 7 · Repair/})).toBeVisible();
 await db.user.update({where:{id:ownerId},data:{role:'EMPLOYEE'}});await input.fill('Aurora');await expect(page.locator('.login-form')).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByText('Quick search Edge QA',{exact:true})).toHaveCount(0);
});

test('mobile search supports RU KK EN and document filters stay compact without losing active state',async({page,context},testInfo)=>{
 await login(context);await page.setViewportSize({width:390,height:844});await page.goto('/');
 for(const [locale,label] of [['ru','Быстрый поиск'],['kk','Жылдам іздеу'],['en','Quick search']]){
  await page.locator('.language-switcher select').selectOption(locale);await page.getByRole('button',{name:label,exact:true}).click();const search=page.getByRole('dialog',{name:label,exact:true});await search.getByRole('textbox').fill('Beacon');await expect(search.locator('[data-search-result]')).toHaveCount(12);expect((await search.locator('.quick-search-field').boundingBox())!.height).toBeLessThan(85);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);if(locale==='ru')await page.screenshot({path:testInfo.outputPath('quick-search-mobile.png')});await page.keyboard.press('Escape');
 }
 await page.locator('.language-switcher select').selectOption('ru');await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();const search=page.getByRole('dialog',{name:'Быстрый поиск',exact:true});await search.getByRole('textbox').fill('#7');await search.getByRole('button',{name:/№ 7 · Repair/}).click();await page.getByRole('dialog').getByRole('button',{name:'Счета и акты',exact:true}).click();
 const hub=page.getByRole('dialog',{name:'Документы заказа',exact:true}),filters=hub.locator('.document-filters');await expect(filters).not.toHaveAttribute('open');await expect(hub.getByRole('link',{name:'Открыть',exact:true})).toBeInViewport();await page.screenshot({path:testInfo.outputPath('compact-documents-mobile.png')});
 await filters.locator('summary').click();await hub.getByRole('combobox',{name:'Вид документа',exact:true}).selectOption('INVOICE_DRAFT');await expect(hub.getByRole('link',{name:'Открыть',exact:true})).toHaveCount(0);await filters.locator('summary').click();await expect(filters.locator('summary')).toContainText('1');await expect(hub.getByRole('textbox',{name:'Поиск',exact:true})).toBeVisible();await filters.locator('summary').click();await hub.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();await expect(hub.getByRole('link',{name:'Открыть',exact:true})).toHaveCount(1);
});

test('revoking access between a search response and client selection clears the workspace',async({page,context})=>{
 await login(context);await page.goto('/');await page.getByRole('button',{name:'Быстрый поиск',exact:true}).click();const search=page.getByRole('dialog',{name:'Быстрый поиск',exact:true});await search.getByRole('textbox').fill('Aurora');
 const client=search.getByRole('region',{name:'Клиенты',exact:true}).getByRole('button',{name:/Aurora/});await expect(client).toBeVisible();await db.user.update({where:{id:ownerId},data:{role:'EMPLOYEE'}});await client.click();await expect(page.locator('.login-form')).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByText('Quick search Edge QA',{exact:true})).toHaveCount(0);
});
