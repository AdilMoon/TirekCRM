'use client';
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Search,ArrowUpRight,BriefcaseBusiness,Users,Wallet,FileText,X} from 'lucide-react';
import type {Order,QuickSearchResult} from '@tirek/contracts';
import {api} from '../lib/api';
import {ModalShell,Status} from '../components/ui';
import {useI18n} from '../i18n/provider';
import type {Section} from '../types/workspace';

type Props={onOrder:(order:Order)=>void;onClient:(id:string)=>void;onNavigate:(section:Section)=>void;onAccessLost:()=>void};
export function WorkspaceSearch(props:Props){
 const {t}=useI18n(),[open,setOpen]=useState(false);
 useEffect(()=>{
  const shortcut=(event:globalThis.KeyboardEvent)=>{
   if(event.key.toLowerCase()!=='k'||!(event.ctrlKey||event.metaKey)||event.altKey)return;
   if(document.querySelector('dialog[open]')&&!open)return;
   event.preventDefault();setOpen(value=>!value);
  };
  window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut);
 },[open]);
 return <><button type="button" className="button secondary workspace-search-trigger" aria-label={t('Быстрый поиск')} aria-keyshortcuts="Control+k Meta+k" onClick={()=>setOpen(true)}><Search size={18} aria-hidden="true"/><span>{t('Найти')}</span><kbd>Ctrl K</kbd></button>
 {open&&<SearchDialog {...props} close={()=>setOpen(false)} onOrder={order=>{setOpen(false);props.onOrder(order);}} onClient={id=>{setOpen(false);props.onClient(id);}} onNavigate={section=>{setOpen(false);props.onNavigate(section);}}/>}</>;
}
function SearchDialog({close,onOrder,onClient,onNavigate,onAccessLost}:Props&{close:()=>void}){
 const {t}=useI18n(),[query,setQuery]=useState(''),[attempt,setAttempt]=useState(0);
 const [response,setResponse]=useState<{q:string;data:QuickSearchResult}|null>(null),[failure,setFailure]=useState<{q:string;message:string}|null>(null),[opening,setOpening]=useState(false),[openError,setOpenError]=useState('');
 const input=useRef<HTMLInputElement>(null),openingRequest=useRef<AbortController|null>(null),needle=query.trim();
 useEffect(()=>{input.current?.focus();return()=>openingRequest.current?.abort();},[]);
 useEffect(()=>{
  if(!needle)return;
  let active=true;const controller=new AbortController();
  const timer=setTimeout(()=>{
   api<QuickSearchResult>('/search/quick?'+new URLSearchParams({q:needle}),{signal:controller.signal})
    .then(data=>{if(active){setResponse({q:needle,data});setFailure(null);}})
    .catch(e=>{if(active){setResponse(null);setFailure({q:needle,message:e.message});if([401,403].includes(e.status))onAccessLost();}});
  },250);
  return()=>{active=false;clearTimeout(timer);controller.abort();};
  // Parent callbacks change when the workspace refreshes; that must not repeat a search.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[needle,attempt]);
 const data=response?.q===needle?response.data:null,error=failure?.q===needle?failure.message:'',busy=!!needle&&!data&&!error;
 function change(value:string){setQuery(value);setResponse(null);setFailure(null);setOpenError('');}
 function retry(){setResponse(null);setFailure(null);setAttempt(value=>value+1);}
 function move(event:KeyboardEvent<HTMLElement>){
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
  const controls=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-search-result]')).filter(button=>!button.disabled);
  if(!controls.length)return;
  const current=controls.indexOf(document.activeElement as HTMLButtonElement);
  if(current<0&&event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
  event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?controls.length-1:event.key==='ArrowDown'?(current+1)%controls.length:(current<0?controls.length-1:(current+controls.length-1)%controls.length);
  controls[next].focus();
 }
 async function chooseOrder(id:string){
  if(openingRequest.current)return;
  const controller=new AbortController();openingRequest.current=controller;setOpening(true);setOpenError('');
  try{const order=await api<Order>('/orders/'+id,{signal:controller.signal});if(!controller.signal.aborted)onOrder(order);}
  catch(e){if(!controller.signal.aborted){const err=e as Error&{status?:number};setOpenError(err.message);if([401,403].includes(err.status??0))onAccessLost();}}
  finally{if(openingRequest.current===controller){openingRequest.current=null;setOpening(false);}}
 }
 const shortcuts=[['orders','Заказы',BriefcaseBusiness],['clients','Клиенты',Users],['finances','Финансы',Wallet],['documents','Документы',FileText]] as const;
 return <ModalShell title={t('Быстрый поиск')} onClose={close} className="quick-search-modal"><div className="quick-search-body" onKeyDown={move}>
  <label className="quick-search-field"><Search size={20} aria-hidden="true"/><input ref={input} aria-label={t('Найти заказ или клиента')} value={query} maxLength={100} disabled={opening} onChange={event=>change(event.target.value)} placeholder={t('Название, номер заказа, имя или телефон')} autoComplete="off" spellCheck={false}/>{query&&<button type="button" className="icon-button" aria-label={t('Очистить поиск')} disabled={opening} onClick={()=>{change('');input.current?.focus();}}><X size={18}/></button>}</label>
  <p className="quick-search-hint">{t('Стрелки — выбрать, Enter — открыть, Esc — закрыть.')}</p>
  {openError&&<p className="alert" role="alert">{t(openError)}</p>}
  {!needle?<section aria-label={t('Перейти к разделу')}><p className="quick-search-hint">{t('Ищите по всей базе вашей компании или откройте раздел.')}</p><div className="quick-search-shortcuts">{shortcuts.map(([section,label,Icon])=><button type="button" data-search-result key={section} className="button secondary" onClick={()=>onNavigate(section)}><Icon size={18} aria-hidden="true"/>{t(label)}</button>)}</div></section>:<div aria-busy={busy||opening}>
   {busy&&<p role="status" className="quick-search-hint">{t('Поиск…')}</p>}
   {error&&<div role="alert" className="alert">{t(error)}<button type="button" onClick={retry}>{t('Обновить')}</button></div>}
   {data&&<><p className="quick-search-hint" role="status">{t('Найдено: заказов — {0}, клиентов — {1}',data.orders.length+(data.moreOrders?'+':''),data.clients.length+(data.moreClients?'+':''))}</p>
    {!!data.orders.length&&<section className="quick-search-group" aria-label={t('Заказы')}><h3>{t('Заказы')}</h3><ul>{data.orders.map(order=><li key={order.id}><button type="button" data-search-result disabled={opening} className="quick-search-result" onClick={()=>void chooseOrder(order.id)}><span className="quick-search-result-copy"><strong>№ {order.number} · {order.title}</strong><small>{order.clientName}</small></span><Status status={order.status}/><ArrowUpRight size={17} aria-hidden="true"/></button></li>)}</ul></section>}
    {!!data.clients.length&&<section className="quick-search-group" aria-label={t('Клиенты')}><h3>{t('Клиенты')}</h3><ul>{data.clients.map(client=><li key={client.id}><button type="button" data-search-result disabled={opening} className="quick-search-result" onClick={()=>onClient(client.id)}><span className="quick-search-result-copy"><strong>{client.name}</strong><small>{[client.company,client.phone].filter(Boolean).join(' · ')||t('Частный клиент')}</small></span><ArrowUpRight size={17} aria-hidden="true"/></button></li>)}</ul></section>}
    {!data.orders.length&&!data.clients.length&&<p className="empty">{t('Ничего не найдено')}</p>}
    {(data.moreOrders||data.moreClients)&&<p className="quick-search-hint">{t('Показаны первые 6 записей каждого вида. Уточните запрос для точного поиска.')}</p>}
   </>}
  </div>}
 </div></ModalShell>;
}
