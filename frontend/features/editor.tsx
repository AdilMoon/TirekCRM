'use client';
import { useI18n } from '../i18n/provider';
import { useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Check, Clock3, CreditCard, ChartNoAxesCombined, FileText, Plus, X, LoaderCircle } from 'lucide-react';
import { expenseLabels, type Order } from '@tirek/contracts';
import { api } from '../lib/api';
import { Status, ModalShell, Field } from '../components/ui';
import { InvoiceEditor } from './invoice-editor';
import { RequisiteFields } from './requisite-fields';
import { OrderPicker } from './order-picker';
import { ClientPicker } from './client-picker';
import { AuditTrail } from './audit-trail';
import { nextStage, type Modal } from '../types/workspace';
import { OrderPassportManager } from './order-passport';
import {OrderAssignment} from './order-assignment';
import {OrderQuoteManager} from './order-quote-manager';
import {OrderAcceptancePanel} from './order-acceptance';
import { OrderEffort } from './order-effort';
import { OrderProfitabilityPanel } from './order-profitability';
import {ServiceObjectPanel} from './service-object';
import {OrderFinance} from './order-finance';
export function Editor({ modal, close, saved, setModal,onFinancialChange }: { modal: Modal; close: () => void; saved: (message: string) => Promise<void>; setModal: Dispatch<SetStateAction<Modal | null>>;onFinancialChange?:()=>void }) {
  const { t, formatMoney, dateLabel } = useI18n();

  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [passport,setPassport]=useState(false);
  const [objectOpen,setObjectOpen]=useState(false);
  const [assignment,setAssignment]=useState(false);
  const [quote,setQuote]=useState(false);
  const [acceptance,setAcceptance]=useState(false);
  const [effort,setEffort]=useState(false);
  const [profitability,setProfitability]=useState(false);
  const [finance,setFinance]=useState(false);
  const [returning,setReturning]=useState(false);
  const idempotency = useRef('');
  if (!idempotency.current) idempotency.current = crypto.randomUUID();
  const [lines, setLines] = useState(modal.kind === 'edit-order' && modal.order ? modal.order.items.map(({description,quantity,unitPrice})=>({description,quantity,unitPrice})) : [{ description: '', quantity: 1, unitPrice: '' }]);
  const titles = { invoice:t("Создать счёт на оплату"), 'edit-order':t('Редактировать заказ'), client: modal.client ? t("Редактировать клиента") : t("Новый клиент"), order: t("Новый заказ"), expense: t("Добавить расход"), payment: t("Записать оплату"), document: t("Создать черновик акта"), details: t("Карточка заказа") };
  function returnToDetails(hide: (value: boolean) => void) {
    if (modal.kind !== 'details') {hide(false);return;}
    setReturning(true);
    api<Order>('/orders/'+modal.order.id)
      .then(order => {hide(false);setModal(current => current === modal ? {kind:'details',order} : current);})
      .catch(e => {if([401,403,404].includes(e.status))setModal(current=>current===modal?null:current);else{hide(false);setError(e.message);}})
      .finally(()=>setReturning(false));
  }
  if(returning)return <ModalShell title={t('Карточка заказа')} onClose={close}><p role="status">{t('Загрузка…')}</p></ModalShell>;
  if(acceptance && modal.order) return <OrderAcceptancePanel orderId={modal.order.id} close={()=>setAcceptance(false)}/>;
  if(objectOpen && modal.order) return <ServiceObjectPanel id={modal.order.id} close={()=>returnToDetails(setObjectOpen)} onSelect={async id=>{
    const order=await api<Order>('/orders/'+id);setObjectOpen(false);setModal({kind:'details',order});
  }}/>;
  if(profitability && modal.order) return <OrderProfitabilityPanel id={modal.order.id} close={()=>returnToDetails(setProfitability)}/>;
  if(finance && modal.order) return <OrderFinance order={modal.order} close={()=>returnToDetails(setFinance)} onChanged={onFinancialChange} onOrder={async id=>{
    setReturning(true);
    try{const order=await api<Order>('/orders/'+id);setFinance(false);setModal(current=>current===modal?{kind:'details',order}:current);}
    catch(e){const failure=e as Error&{status?:number};if([401,403,404].includes(failure.status??0))setModal(current=>current===modal?null:current);else{setFinance(false);setError(failure.message);}}
    finally{setReturning(false);}
  }}/>;
  if(effort && modal.order) return <OrderEffort id={modal.order.id} close={()=>returnToDetails(setEffort)}/>;
  if(quote && modal.order) return <OrderQuoteManager id={modal.order.id} close={()=>returnToDetails(setQuote)}/>;
  if(assignment && modal.order) return <OrderAssignment id={modal.order.id} close={()=>returnToDetails(setAssignment)}/>;
  if(passport && modal.order) return <OrderPassportManager id={modal.order.id} close={()=>returnToDetails(setPassport)}/>;
  async function action(fn: () => Promise<unknown>, message: string) { setBusy(true); setError(''); try { await fn(); await saved(message); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = new FormData(e.currentTarget); const text = (key: string) => String(form.get(key) ?? '').trim();
    if (modal.kind === 'client') return action(() => api(modal.client ? '/clients/' + modal.client.id : '/clients', { method:modal.client ? 'PATCH' : 'POST', body:JSON.stringify({ name:text('name'), phone:text('phone'), email:text('email'), company:text('company'), address:text('address'), businessId:text('businessId'),bankName:text('bankName'),iban:text('iban'),bic:text('bic'),...(modal.client?{version:modal.client.version}:{}) }) }), modal.client ? t("Клиент обновлён") : t("Клиент добавлен"));
    if (modal.kind === 'order' || modal.kind === 'edit-order') return action(() => api(modal.kind==='edit-order'?'/orders/'+modal.order?.id:'/orders', { method:modal.kind==='edit-order'?'PATCH':'POST', body:JSON.stringify({ version:modal.kind==='edit-order'?modal.order?.version:undefined, title:text('title'), clientId:text('clientId')||modal.order?.client.id, dueDate:text('dueDate') || undefined, notes:text('notes'), items:lines }) }), modal.kind==='edit-order'?t("Заказ изменён"):t("Заказ создан"));
    if (modal.kind === 'payment') return action(() => api(`/orders/${modal.order?.id ?? text('orderId')}/payments`, { method:'POST', body:JSON.stringify({ amount:text('amount'), note:text('note'), idempotencyKey:idempotency.current }) }), t("Оплата записана"));
    if (modal.kind === 'expense') return action(() => api('/expenses', { method:'POST', body:JSON.stringify({ amount:text('amount'), description:text('description'), category:text('category'), orderId:text('orderId') || undefined, idempotencyKey:idempotency.current }) }), t("Расход записан"));
    if (modal.kind === 'document') return action(() => api(`/orders/${modal.order?.id ?? text('orderId')}/documents`, { method:'POST', body:'{}' }), t("Черновик акта создан"));
  }
  if(modal.kind==='invoice')return <InvoiceEditor initial={modal.order} close={close} saved={saved}/>;
  return <ModalShell title={modal.kind === 'details' ? t("Заказ № {0}", modal.order.number) : titles[modal.kind]} onClose={close} busy={busy}>
    {modal.kind === 'details' ? <div className="order-details"><Status status={modal.order.status} /><h3>{modal.order.title}</h3><p className="muted">{modal.order.client.name} · {dateLabel(modal.order.dueDate)}</p><div className="detail-money"><div><span>{t("Стоимость")}</span><strong>{formatMoney(modal.order.total)}</strong></div><div><span>{t("Получено")}</span><strong>{formatMoney(modal.order.paid)}</strong></div><div><span>{t("Остаток")}</span><strong>{formatMoney(modal.order.debt)}</strong></div></div><button type="button" className="button secondary order-finance-shortcut" disabled={busy} onClick={()=>setFinance(true)}>{t("Оплаты и расходы")}</button><div className="detail-items">{modal.order.items.map((item,i) => <div key={i}><span>{item.description}<small>{item.quantity} × {formatMoney(item.unitPrice)}</small></span><strong>{formatMoney(item.total)}</strong></div>)}</div>{modal.order.notes && <p className="form-note">{modal.order.notes}</p>}{error && <p className="form-error" role="alert">{t(error)}</p>}<div className="detail-actions"><button className="button secondary" disabled={busy} onClick={()=>setObjectOpen(true)}>{t("Объект и история обслуживания")}</button><button className="button secondary" disabled={busy} onClick={()=>setAcceptance(true)}>{t("Приёмка работ")}</button><button className="button secondary" disabled={busy} onClick={()=>setProfitability(true)}><ChartNoAxesCombined size={17} aria-hidden="true"/>{t('Прибыльность')}</button><button className="button secondary" disabled={busy} onClick={()=>setEffort(true)}><Clock3 size={17} aria-hidden="true"/>{t('План и факт по заказу')}</button><button className="button secondary" disabled={busy} onClick={()=>setAssignment(true)}>{t('Умное распределение')}</button><button className="button secondary" disabled={busy} onClick={()=>setPassport(true)}><FileText size={17}/>{t('QR-паспорт заказа')}</button><button className="button secondary" disabled={busy} onClick={()=>setQuote(true)}><FileText size={17}/>{t('Смета и допработы')}</button>{!['COMPLETED','CANCELLED'].includes(modal.order.status)&&<button className="button secondary" disabled={busy} onClick={()=>setModal({kind:'edit-order',order:modal.order})}>{t('Редактировать заказ')}</button>}{nextStage[modal.order.status] && <button disabled={busy} className="button primary" onClick={() => action(() => api(`/orders/${modal.order.id}/status`, { method:'PATCH', body:JSON.stringify({ status:nextStage[modal.order.status] }) }), t("Статус заказа обновлён"))}>{busy ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}{modal.order.status === 'NEW' ? t("Согласовать") : modal.order.status === 'CONFIRMED' ? t("Начать работу") : t("Завершить заказ")}</button>}{modal.order.status !== 'CANCELLED' && Number(modal.order.debt) > 0 && <button className="button secondary" disabled={busy} onClick={() => setModal({ kind:'payment', order:modal.order })}><CreditCard size={17} />{t("Записать оплату")}</button>}{modal.order.status!=='CANCELLED'&&modal.order.debt!=='0.00'&&<button className="button secondary" disabled={busy} onClick={()=>setModal({kind:'invoice',order:modal.order})}><FileText size={17}/>{t('Создать счёт')}</button>}{modal.order.status === 'COMPLETED' && <button className="button secondary" disabled={busy} onClick={() => setModal({ kind:'document', order:modal.order })}><FileText size={17} />{t("Создать акт")}</button>}</div><AuditTrail entityId={modal.order.id}/></div> : <form onSubmit={submit} className="editor-form">
      {modal.kind === 'client' && <><Field label={t("Имя клиента *")} name="name" defaultValue={modal.client?.name ?? ''} required maxLength={160} placeholder={t("Например, Айдана Садыкова")} /><div className="form-row"><Field label={t("Телефон")} name="phone" type="tel" autoComplete="tel" defaultValue={modal.client?.phone ?? ''} maxLength={32} placeholder="+7 …" /><Field label="Email" name="email" defaultValue={modal.client?.email ?? ''} type="email" maxLength={254} /></div><Field label={t("Компания")} name="company" defaultValue={modal.client?.company ?? ''} maxLength={160} placeholder={t("Для частного клиента можно оставить пустым")} /><Field label={t("Адрес")} name="address" defaultValue={modal.client?.address ?? ''} maxLength={300} /><RequisiteFields value={modal.client}/></>}
      {(modal.kind === 'order' || modal.kind === 'edit-order') && <><Field label={t("Название заказа *")} name="title" defaultValue={modal.kind==='edit-order'?modal.order?.title:''} required maxLength={200} placeholder={t("Например, генеральная уборка квартиры")} /><ClientPicker initial={modal.kind==='edit-order'?modal.order?.client:undefined} disabled={modal.kind==='edit-order'&&Number(modal.order?.paid)>0}/><Field label={t("Срок выполнения")} name="dueDate" type="date" defaultValue={modal.kind==='edit-order'?modal.order?.dueDate?.slice(0,10):undefined} /><div className="line-items"><span className="field-caption">{t("Услуги *")}</span>{lines.map((line,i) => <div className="line-item" key={i}><input aria-label={t("Услуга {0}", i + 1)} required maxLength={200} placeholder={t("Название услуги")} value={line.description} onChange={e => setLines(old => old.map((l,j) => j === i ? { ...l, description:e.target.value } : l))} /><input aria-label={t("Количество {0}", i + 1)} type="number" min="1" max="10000" required value={line.quantity} onChange={e => setLines(old => old.map((l,j) => j === i ? { ...l, quantity:Number(e.target.value) } : l))} /><input aria-label={t("Цена {0}", i + 1)} type="number" min="0.01" step="0.01" required placeholder={t("Цена, ₸")} value={line.unitPrice} onChange={e => setLines(old => old.map((l,j) => j === i ? { ...l, unitPrice:e.target.value } : l))} />{lines.length > 1 && <button type="button" className="icon-button" aria-label={t("Удалить услугу {0}", i+1)} onClick={() => setLines(old => old.filter((_,j) => i !== j))}><X size={16} /></button>}</div>)}<button type="button" className="text-button" onClick={() => setLines(old => [...old, { description:'', quantity:1, unitPrice:'' }])}><Plus size={15} />{t("Добавить услугу")}</button></div><label>{t("Комментарий")}<textarea name="notes" defaultValue={modal.kind==='edit-order'?modal.order?.notes:''} maxLength={2000} rows={3} placeholder={t("Договорённости и важные детали")} /></label></>}
      {modal.kind === 'payment' && <>{modal.order ? <div className="form-note"><strong>{modal.order.title}</strong><br />{t("Остаток:")} {formatMoney(modal.order.debt)}</div> : <OrderPicker purpose="payment"/>}<Field label={t("Сумма оплаты, ₸ *")} name="amount" type="number" min="0.01" step="0.01" max={modal.order?.debt} required /><Field label={t("Комментарий")} name="note" maxLength={300} placeholder={t("Например, предоплата 50%")} /><p className="form-note">{t("Запись фиксирует уже полученную оплату. Деньги со счёта клиента не списываются.")}</p></>}
      {modal.kind === 'expense' && <><Field label={t("Описание расхода *")} name="description" required maxLength={200} placeholder={t("На что потратили деньги")} /><div className="form-row"><Field label={t("Сумма, ₸ *")} name="amount" type="number" min="0.01" step="0.01" required /><label>{t("Категория *")}<select name="category">{Object.entries(expenseLabels).map(([key,label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label></div><OrderPicker purpose="expense"/></>}
      {modal.kind === 'document' && <>{modal.order ? <div className="form-note">{t("Заказ №")} {modal.order.number} · {modal.order.title}</div> : <OrderPicker purpose="document"/>}<p className="form-note">{t("Создадим отдельный черновик с текущими данными клиента и услуг. Он останется неизменным при последующих изменениях заказа. Подписание и ЭЦП пока не подключены.")}</p></>}
      {error && <div className="form-error" role="alert">{t(error)}</div>}<div className="form-actions"><button type="button" className="button secondary" disabled={busy} onClick={close}>{t("Отмена")}</button><button className="button primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={18} /> : <Check size={17} />}{modal.kind === 'document' ? t("Создать черновик") : t("Сохранить")}</button></div>
    </form>}
  </ModalShell>;
}
