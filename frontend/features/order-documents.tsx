'use client';
import {useState} from 'react';
import type {Order} from '@tirek/contracts';
import {api} from '../lib/api';
import {useI18n} from '../i18n/provider';
import {ModalShell} from '../components/ui';
import {DocumentDirectory} from './reports';
import {InvoiceEditor} from './invoice-editor';
import {ActEditor} from './act-editor';
function payable(order:Order){return order.status!=='CANCELLED'&&/^\d+\.\d{2}$/.test(order.debt)&&BigInt(order.debt.replace('.',''))>0n;}
export function OrderDocuments({order,close,onChanged,onAccessLost}:{order:Order;close:()=>void;onChanged?:()=>void;onAccessLost:()=>void}){
 const {t}=useI18n(),[current,setCurrent]=useState(order),[form,setForm]=useState<'invoice'|'act'|null>(null),[revision,setRevision]=useState(0),[preparing,setPreparing]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 function refreshed(){setRevision(n=>n+1);onChanged?.();}
 async function prepare(kind:'invoice'|'act'){
  if(preparing)return;setPreparing(true);setError('');setNotice('');
  try{
   const latest=await api<Order>('/orders/'+order.id);setCurrent(latest);
   if(kind==='act'&&latest.status!=='COMPLETED')throw new Error('Акт доступен после выполнения заказа');
   if(kind==='invoice'&&!payable(latest))throw new Error(latest.status==='CANCELLED'?'Нельзя создать счёт для отменённого заказа':'Заказ уже полностью оплачен');
   setForm(kind);
  }catch(e){const failure=e as Error&{status?:number};if([401,403,404].includes(failure.status??0))onAccessLost();else setError(failure.message);}
  finally{setPreparing(false);}
 }
 async function saved(message:string){setForm(null);setNotice(message);refreshed();}
 function back(){setForm(null);refreshed();}
 if(form==='invoice')return <InvoiceEditor initial={current} close={back} saved={saved}/>;
 if(form==='act')return <ActEditor initial={current} close={back} saved={saved}/>;
 return <ModalShell title={t('Документы заказа')} onClose={close} className="order-documents-modal"><div className="report-space order-documents">
  <div className="order-documents-heading"><h3>№ {order.number} · {order.title}</h3><button className="button secondary" onClick={close}>{t('К заказу')}</button></div>
  <p className="report-scope">{t('Только документы этого заказа. Сумма счёта — снимок на дату создания; несколько счетов не увеличивают долг заказа.')}</p>
  <div className="order-documents-actions"><button className="button primary" disabled={preparing||!payable(current)} onClick={()=>prepare('invoice')}>{t('Создать счёт')}</button><button className="button secondary" disabled={preparing||current.status!=='COMPLETED'} onClick={()=>prepare('act')}>{t('Создать акт')}</button>
   {current.status!=='COMPLETED'&&<span className="report-scope">{t('Акт доступен после выполнения заказа')}</span>}</div>
  {error&&<p className="alert" role="alert">{t(error)}</p>}{notice&&<p className="schedule-success" role="status">{t(notice)}</p>}
  <DocumentDirectory revision={revision} orderId={order.id} onUnavailable={onAccessLost}/>
 </div></ModalShell>;
}
