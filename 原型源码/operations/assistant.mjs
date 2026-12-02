import {ref,computed,nextTick} from 'vue';
import {assistantSnapshot} from './assistant-snapshot.mjs';
import {id} from './model.mjs';

export function useAssistant({state,boss,busy,connected,recognition,provider,refresh,t,handleIntake,resetIntake,clearIntakeHint,intakeBusy}){
  const draft=ref(''),messages=ref([]),pending=ref(false),error=ref('');
  let controller,sequence=0,current=null;
  const canCompose=computed(()=>boss.value&&connected.value&&!busy.value&&!pending.value&&!intakeBusy?.());
  const available=computed(()=>canCompose.value&&recognition.value==='ready');
  const scroll=()=>nextTick(()=>{const el=document.querySelector('[data-assistant-scroll]');if(el)el.scrollTop=el.scrollHeight;});
  const suggestions=computed(()=>[
    t('现在库存有多少台？各品牌和环节分别有多少？','How many computers are in stock, by brand and stage?'),
    t('本周员工的工时、完成量和效率怎么样？','Compare staff hours, completed operations and efficiency this week.'),
    t('哪些进货批次还没有处理完？','Which purchase batches still have work in progress?'),
    t('有哪些设备长时间没有提交结果？','Which devices have overdue results?')
  ]);
  async function ask(question=draft.value){
    question=String(question||'').trim();if(!canCompose.value||!question)return;
    if(question.length>4000){error.value=t('问题请控制在 4000 字以内。','Keep the question within 4000 characters.');return;}
    error.value='';
    if(handleIntake?.(question)){draft.value='';return;}
    clearIntakeHint?.();
    if(!available.value){error.value=t('业务问答需要先设置 API Key。网店订单可以直接导入。','Configure an API key for business questions. Online orders can be imported directly.');return;}
    pending.value=true;const token=++sequence;controller=new AbortController();
    const history=messages.value.filter(m=>!m.kind).slice(-10).map(m=>({role:m.role,text:m.text}));
    current={id:id(),role:'user',text:question};messages.value.push(current);draft.value='';scroll();
    try{
      await refresh();if(token!==sequence||!boss.value)return;
      const payload=JSON.stringify({question,history,snapshot:assistantSnapshot(state.value),lang:t('zh','en')});
      if(new TextEncoder().encode(payload).length>8*1024*1024)throw Error('业务快照超过 8 MB，本机助手暂不能处理此数据量|Business snapshot exceeds the local assistant limit of 8 MB');
      const response=await fetch('/api/assistant/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Assistant-Request':'1','X-Actor':'manager','X-AI-Provider':provider.value},body:payload,
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(125000)])});
      const value=await response.json();if(!response.ok)throw Error(value.error||'助手查询失败，请重试|Assistant query failed. Retry');
      if(token!==sequence||!boss.value)return;
      messages.value.push({id:id(),role:'assistant',text:value.answer,sources:value.sources||[],asOf:value.asOf,revision:value.revision,model:value.model,provider:value.provider||provider.value});
      messages.value=messages.value.slice(-40);scroll();
    }catch(e){if(token===sequence){messages.value=messages.value.filter(m=>m.id!==current?.id);draft.value=question;const parts=String(e.message).split('|');error.value=e.name==='TimeoutError'?t('回答超时，请重试或缩小范围。','The answer timed out. Retry or narrow the query.'):parts.length>1?t(parts[0],parts[1]):t('暂时无法连接助手，请确认本机服务已启动。','Cannot reach the assistant. Check the local service.');}}
    finally{if(token===sequence){pending.value=false;controller=null;current=null;}}
  }
  function stop(){sequence++;controller?.abort();controller=null;pending.value=false;if(current){draft.value=current.text;messages.value=messages.value.filter(m=>m.id!==current.id);current=null;}}
  function addIntakeMessage(role,text,receiptId){
    messages.value=[...messages.value,{id:id(),kind:'intake',role,text,receiptId}].slice(-40);
    scroll();
  }
  function addSaleMessage(role,text){
    messages.value=[...messages.value,{id:id(),kind:'sale',role,text}].slice(-40);scroll();
  }
  function clear(){stop();resetIntake?.();draft.value='';messages.value=[];error.value='';}
  function keydown(e){if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();void ask();}}
  return {draft,messages,pending,error,available,canCompose,suggestions,ask,stop,clear,keydown,scroll,addIntakeMessage,addSaleMessage};
}
