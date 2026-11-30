'use client';
import {useRef,useState,type FormEvent} from 'react';
import type {ActDraftInput,Order} from '@tirek/contracts';
import {api} from '../lib/api';
import {useI18n} from '../i18n/provider';
import {ModalShell} from '../components/ui';
import {OrderPicker} from './order-picker';
export function ActEditor({initial,close,saved}:{initial?:Order;close:()=>void;saved:(message:string)=>Promise<void>}){
 const {t}=useI18n(),[order,setOrder]=useState<Order|null>(initial??null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[uncertain,setUncertain]=useState(false);
 const pending=useRef<{orderId:string;body:ActDraftInput}|null>(null),sending=useRef(false);
 async function submit(event:FormEvent){
  event.preventDefault();if(sending.current||!order)return;
  pending.current??={orderId:order.id,body:{orderVersion:order.version,idempotencyKey:crypto.randomUUID()}};
  sending.current=true;setBusy(true);setError('');
  try{const doc=await api<{status:string}>('/orders/'+pending.current.orderId+'/documents',{method:'POST',body:JSON.stringify(pending.current.body)});await saved(t(doc.status==='ANNULLED'?'Черновик уже аннулирован. Откройте документы заказа.':'Черновик акта создан'));}
  catch(e){const failure=e as Error&{status?:number};if(!uncertain&&failure.status&&failure.status>=400&&failure.status<500)pending.current=null;else setUncertain(true);setError(failure.message);}
  finally{sending.current=false;setBusy(false);}
 }
 return <ModalShell title={t('Создать черновик акта')} onClose={close} busy={busy}><form className="editor-form" onSubmit={submit}>
  <fieldset className="invoice-fields" disabled={busy||uncertain}>{initial?<p className="form-note">№ {initial.number} · {initial.title}</p>:<OrderPicker purpose="document" onSelected={setOrder}/>}</fieldset>
  <p className="form-note">{t('Создадим отдельный черновик с текущими данными клиента и услуг. Он останется неизменным при последующих изменениях заказа. Подписание и ЭЦП пока не подключены.')}</p>
  {error&&<p className="alert" role="alert">{t(error)}</p>}{uncertain&&<p className="form-note">{t('Ответ не получен. Повтор создаст тот же акт без дублирования. Перед новым запросом проверьте документы заказа.')}</p>}
  <div className="form-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>{t('Отмена')}</button><button className="button primary" disabled={busy||!order}>{t(uncertain?'Повторить запрос':'Создать черновик')}</button></div>
 </form></ModalShell>;
}
