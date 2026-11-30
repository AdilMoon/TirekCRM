'use client';
import {useEffect,useState} from 'react';
import type {Order,OrderDeadlineRow,OrderDeadlinePage,DeadlineWindow} from '@tirek/contracts';
import {useI18n} from '../i18n/provider';
import {usePage} from '../lib/use-page';
import {Empty,SearchBox,Status} from '../components/ui';
import {Pagination} from '../components/pagination';
const windows:Record<DeadlineWindow,string>={ALL:'Все активные',OVERDUE:'Просрочены',TODAY:'Сегодня',UPCOMING:'Следующие 7 дней',LATER:'Позже',NO_DATE:'Без срока'};
export function OrderDeadlines({revision,onSelect}:{revision:unknown;onSelect:(order:Pick<Order,'id'>)=>void}){
 const {t,formatDate}=useI18n(),[q,setQ]=useState(''),[page,setPage]=useState(1),[window,setWindow]=useState<DeadlineWindow>('ALL');
 const {result,error,busy,retry}=usePage<OrderDeadlineRow,OrderDeadlinePage>('/orders/deadlines',new URLSearchParams({q,page:String(page),window}).toString(),revision);
 useEffect(()=>{
  if(result&&!busy&&result.page===page&&page>Math.max(1,result.pages))setPage(Math.max(1,result.pages));
 },[result,busy,page]);
 return <section className="deadline-board" aria-label={t('Сроки активных заказов')}>
  <div className="panel-heading"><div><h2>{t('План по срокам')}</h2><p>{t('Сроки завершения активных заказов. Откройте заказ, чтобы проверить детали и доступные действия.')}</p></div>
   <button className="button secondary" onClick={retry} disabled={busy}>{t('Обновить')}</button></div>
  <div className="deadline-filters" role="group" aria-label={t('Период выполнения')}>{(Object.entries(windows) as [DeadlineWindow,string][]).map(([value,label])=>
   <button key={value} type="button" aria-pressed={window===value} className={'button '+(window===value?'primary':'secondary')} onClick={()=>{setWindow(value);setPage(1);}}>
    {t(label)}<span aria-hidden="true">{result?.summary[value]??'—'}</span></button>)}</div>
  <div className="table-toolbar"><SearchBox value={q} setValue={value=>{setQ(value);setPage(1);}} placeholder={t('Название, номер или клиент')}/>
   {result&&<span className="report-scope">{t('На дату · Алматы')}: {formatDate(result.today,{day:'numeric',month:'long',year:'numeric'})}</span>}</div>
  <p className="deadline-scope">{t('Счётчики учитывают поиск по всем активным заказам. Выбранный период меняет список. Следующие 7 дней начинаются завтра.')}</p>
  <p className="deadline-scope">{t('Срок заказа не бронирует время сотрудника. Выезды и занятость проверяются в умном распределении.')}</p>
  {error&&<div className="alert" role="alert">{t(error)}<button onClick={retry}>{t('Обновить')}</button></div>}
  <div className="table-wrap" aria-busy={busy}><table className="report-table"><thead><tr><th>{t('Заказ')}</th><th>{t('Клиент')}</th><th>{t('Статус')}</th><th>{t('Срок выполнения')}</th></tr></thead><tbody>
   {result?.items.map(order=><tr key={order.id}><td data-label={t('Заказ')}><button className="text-button" onClick={()=>onSelect({id:order.id})}>№ {order.number} · {order.title}</button></td>
    <td data-label={t('Клиент')}>{order.clientName}</td><td data-label={t('Статус')}><Status status={order.status}/></td>
    <td data-label={t('Срок выполнения')}><strong className={order.daysLate>0?'deadline-overdue':''}>{order.dueDate?formatDate(order.dueDate,{day:'numeric',month:'short',year:'numeric'}):t('Без срока')}</strong>
     {order.daysLate>0&&<small className="cell-sub deadline-overdue">{t('Просрочка: {0} дн.',order.daysLate)}</small>}</td></tr>)}
  </tbody></table></div>
  {busy&&<Empty>{t('Загрузка…')}</Empty>}{!busy&&!error&&!result?.items.length&&<Empty>{t('Заказов на выбранный период нет.')}</Empty>}
  <Pagination result={result} page={page} setPage={setPage} busy={busy}/>
 </section>;
}
