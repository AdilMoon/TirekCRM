'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowDownLeft,ArrowUpRight,Download,Wallet} from 'lucide-react';
import {expenseLabels,type Movement,type MovementPage,type Order} from '@tirek/contracts';
import {useI18n} from '../i18n/provider';
import {usePage} from '../lib/use-page';
import {downloadCsv} from '../lib/download-csv';
import {Empty,ModalShell,SearchBox,Stat} from '../components/ui';
import {Pagination} from '../components/pagination';
import {FinancialOperationDialog} from './financial-operation';

const kinds={INCOME:'Поступления',EXPENSE:'Расходы',REFUND:'Возвраты',EXPENSE_REVERSAL:'Сторнирования'};
export function OrderFinance({order,close,onChanged,onOrder}:{order:Pick<Order,'id'|'number'|'title'>;close:()=>void;onChanged?:()=>void;onOrder:(id:string)=>void}){
 const {t,formatMoney,formatDate}=useI18n();
 const [q,setQ]=useState(''),[kind,setKind]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
 const [selected,setSelected]=useState<{id:string;kind:'INCOME'|'EXPENSE'}|null>(null);
 const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState('');
 const exportRequest=useRef<AbortController|null>(null),invalid=!!from&&!!to&&from>to;
 const query=new URLSearchParams({orderId:order.id,q,page:String(page),...(kind?{kind}:{}),...(from?{from}:{}),...(to?{to}:{})}).toString();
 const {result,error,busy,retry}=usePage<Movement,MovementPage>('/movements/search',query,revision);
 useEffect(()=>{setExportError('');setExporting(false);return()=>{exportRequest.current?.abort();exportRequest.current=null;};},[query]);
 useEffect(()=>{if(result&&!busy&&result.page===page&&page>Math.max(1,result.pages))setPage(Math.max(1,result.pages));},[result,busy,page]);
 function changed(){setRevision(n=>n+1);onChanged?.();}
 async function exportReport(){
  if(invalid||exportRequest.current)return;
  const controller=new AbortController();exportRequest.current=controller;setExporting(true);setExportError('');
  const timer=setTimeout(()=>controller.abort(),15000);
  try{const params=new URLSearchParams(query);params.delete('page');await downloadCsv('/movements/export?'+params,'tirek-order-'+order.number+'-movements.csv',{signal:controller.signal});}
  catch(e){if(exportRequest.current===controller)setExportError(controller.signal.aborted?'Выгрузка остановлена. Повторите запрос.':(e as Error).message);}
  finally{clearTimeout(timer);if(exportRequest.current===controller){exportRequest.current=null;setExporting(false);}}
 }
 if(selected)return <FinancialOperationDialog key={selected.kind+selected.id} {...selected} onClose={()=>{setSelected(null);changed();}} onSaved={changed} onOrder={onOrder} onExpense={id=>setSelected({id,kind:'EXPENSE'})}/>;
 return <ModalShell title={t('Оплаты и расходы заказа')} onClose={close} className="order-finance-modal"><div className="report-space order-finance">
  <div className="order-finance-heading"><h3>№ {order.number} · {order.title}</h3><button className="button secondary" onClick={close}>{t('К заказу')}</button></div>
  <p className="report-scope">{t('Только денежные записи этого заказа. Стоимость труда и выданных материалов проверяйте в прибыльности.')}</p>
  <div className="panel report-controls"><div className="table-toolbar"><div className="tabs" role="group" aria-label={t('Виды операций заказа')}>
   {[['','Все операции'],...Object.entries(kinds)].map(([value,label])=><button key={value} type="button" className={kind===value?'selected':''} aria-pressed={kind===value} onClick={()=>{setKind(value);setPage(1);}}>{t(label)}</button>)}</div>
   <SearchBox value={q} setValue={value=>{setQ(value);setPage(1);}} placeholder={t('Описание, заказ или клиент')}/></div>
   <div className="report-filter-row"><div className="report-period"><label>{t('Дата с')}<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(1);}}/></label><label>{t('Дата по')}<input type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(1);}}/></label>
    <button className="button secondary" onClick={()=>{setFrom('');setTo('');setQ('');setKind('');setPage(1);}}>{t('Сбросить фильтры')}</button></div>
    <button className="button secondary" onClick={retry} disabled={busy}>{t('Обновить')}</button></div>
  </div>
  <p className="report-scope">{t('Итоги по выбранным операциям заказа · даты записи в Алматы')}</p>
  <div className="stats-grid report-stats" aria-busy={busy}>
   <Stat label={t('Поступления')} value={result?formatMoney(result.summary.received):'—'} detail={t('С учётом возвратов в выборке')} icon={<ArrowDownLeft size={18}/>}/>
   <Stat label={t('Расходы')} value={result?formatMoney(result.summary.expenses):'—'} detail={t('С учётом сторнирований в выборке')} icon={<ArrowUpRight size={18}/>}/>
   <Stat label={t('Чистый денежный поток')} value={result?formatMoney(result.summary.cashFlow):'—'} detail={t('Не является бухгалтерской прибылью')} icon={<Wallet size={18}/>}/>
  </div>
  <div className="report-export-bar"><button className="button secondary" onClick={exportReport} disabled={invalid||exporting}><Download size={16} aria-hidden="true"/>{t(exporting?'Подготовка CSV…':'Скачать CSV')}</button><span className="report-scope">{t('Выгрузка содержит только выбранные операции этого заказа.')}</span></div>
  {exportError&&<p role="alert" className="alert">{t(exportError)}</p>}
  <section className="panel" aria-label={t('Операции заказа')} aria-busy={busy}>
   {(invalid||error)&&<div className="alert" role="alert">{t(invalid?'Начало периода позже окончания':error)}<button onClick={retry}>{t('Обновить')}</button></div>}
   <div className="table-wrap"><table className="report-table"><thead><tr><th>{t('Операция')}</th><th>{t('Категория')}</th><th>{t('Дата')}</th><th>{t('Сумма')}</th></tr></thead><tbody>{result?.items.map(row=><tr key={row.kind+row.id}>
    <td data-label={t('Операция')}><strong>{row.description}</strong><small className="cell-sub">{t(kinds[row.kind])}</small><button className="text-button" disabled={exporting} onClick={()=>setSelected({id:row.sourceId??row.id,kind:row.kind==='INCOME'||row.kind==='REFUND'?'INCOME':'EXPENSE'})}>{t('Открыть операцию')}</button></td>
    <td data-label={t('Категория')}>{t(row.category==='ORDER_PAYMENT'?'Оплата заказа':row.category==='ORDER_REFUND'?'Возврат оплаты':expenseLabels[row.category]??row.category)}</td>
    <td data-label={t('Дата')}>{formatDate(row.createdAt,{day:'numeric',month:'short',year:'numeric'})}</td><td data-label={t('Сумма')} className={'amount '+row.kind.toLowerCase()}>{row.kind==='INCOME'||row.kind==='EXPENSE_REVERSAL'?'+':'−'}{formatMoney(row.amount)}</td>
   </tr>)}</tbody></table></div>
   {busy&&<Empty>{t('Загрузка…')}</Empty>}{!busy&&!error&&!invalid&&!result?.items.length&&<Empty>{t('Операций заказа с этими фильтрами нет.')}</Empty>}
   <Pagination result={result} page={page} setPage={setPage} busy={busy}/>
  </section>
 </div></ModalShell>;
}
