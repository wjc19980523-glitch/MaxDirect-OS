import {ref,computed} from 'vue';
import {openaiDefaultModel,openaiModels} from './ai-models.mjs';

export function useApiSettings({boss,actor,enabled,recognition,provider,t}){
  const blank=model=>({revision:0,configured:false,keyHint:'',model,updatedAt:null});
  const all=ref({revision:0,activeProvider:provider.value,providers:{gemini:blank('gemini-3.8-flash'),openai:blank(openaiDefaultModel)}});
  const editing=ref(provider.value),key=ref(''),model=ref(all.value.providers[editing.value].model),reveal=ref(false),pending=ref(''),loaded=ref(false),error=ref(''),success=ref(''),confirmClear=ref(false);
  const saved=computed(()=>all.value.providers[editing.value]),name=computed(()=>editing.value==='openai'?'OpenAI GPT':'Google Gemini');
  const activeConfigured=computed(()=>all.value.providers[provider.value].configured),stage=ref('');
  const customModel=ref(false);
  const modelOptions=computed(()=>[...openaiModels.map(option=>({...option,description:t(option.zh,option.en)})),{value:'custom',label:t('手动输入其他模型','Enter another model'),description:t('输入账号可用的模型 ID','Enter a model ID available to your account')}]);
  const modelChoice=computed({get:()=>customModel.value?'custom':model.value,set:value=>{customModel.value=value==='custom';if(!customModel.value)model.value=value;edited();}});
  function resetModel(){model.value=saved.value.model;customModel.value=editing.value==='openai'&&!openaiModels.some(option=>option.value===model.value);}
  let sequence=0,controller;
  const available=computed(()=>enabled&&loaded.value&&boss.value&&!pending.value);
  const dirty=computed(()=>!!key.value.trim()||model.value.trim()!==saved.value.model);
  function edited(){error.value='';success.value='';}
  function select(value){if(pending.value||!['gemini','openai'].includes(value))return;editing.value=value;key.value='';resetModel();reveal.value=false;confirmClear.value=false;edited();}
  function leave(){sequence++;controller?.abort();controller=null;key.value='';reveal.value=false;confirmClear.value=false;pending.value='';stage.value='';error.value='';success.value='';}
  async function run(action){
    if(!enabled||!boss.value||pending.value)return;
    const token=++sequence,selected=editing.value;controller=new AbortController();pending.value=action;edited();
    if(action==='load'){key.value='';reveal.value=false;loaded.value=false;}
    const body={revision:saved.value.revision,model:action==='clear'?saved.value.model:model.value,apiKey:action==='clear'?'':key.value,...(action==='clear'?{clear:true}:{})};
    const route=action==='load'?'ai':selected+(action==='test'?'/test':'');
    const current=()=>token===sequence&&boss.value;
    const request=async(route,body)=>{
      const response=await fetch('/api/settings/'+route,{method:body===undefined?'GET':'POST',headers:{'X-Settings-Request':'1','X-Actor':actor.value,...(body===undefined?{}:{'Content-Type':'application/json'})},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)])});
      const value=await response.json();if(!response.ok)throw Error(value.error||'操作失败，请重试|Action failed. Retry');
      return value;
    };
    let persisted=false;
    try{
      if(action==='saveActivate'){
        stage.value=t('正在验证 '+name.value+' 连接…','Verifying '+name.value+' connection…');
        await request(selected+'/test',body);if(!current())return;
        if(dirty.value){
          stage.value=t('正在保存设置…','Saving settings…');
          const value=await request(selected,body);if(!current())return;
          all.value.providers[selected]=value;persisted=true;resetModel();key.value='';reveal.value=false;
          recognition.value=activeConfigured.value?'ready':'unconfigured';
        }
        if(selected!==provider.value){
          stage.value=t('正在启用 '+name.value+'…','Activating '+name.value+'…');
          const value=await request('ai/provider',{revision:all.value.revision,provider:selected});if(!current())return;
          all.value=value;provider.value=value.activeProvider;
        }
        recognition.value=activeConfigured.value?'ready':'unconfigured';
        success.value=t(name.value+' 已验证并启用，智能助手和清单识别均使用此服务商。',name.value+' verified and enabled for the assistant and manifest recognition.');
        return;
      }
      const value=await request(route,action==='load'?undefined:body);
      if(!current())return;
      if(action==='test')success.value=t(name.value+' 连接测试通过；尚未保存或切换，请点击下方保存按钮。',name.value+' connection test passed. Nothing was saved or switched; use the save button below.');
      else{
        if(action==='load'){all.value=value;provider.value=value.activeProvider;editing.value=provider.value;}
        else all.value.providers[selected]=value;
        resetModel();key.value='';reveal.value=false;loaded.value=true;
        recognition.value=all.value.providers[provider.value].configured?'ready':'unconfigured';
        if(action==='clear')success.value=t('该服务商的密钥已移除。','This provider’s API key has been removed.');
      }
    }catch(e){if(token===sequence){const parts=String(e.message).split('|');error.value=(persisted?t('配置已保存，但未完成启用：','Settings saved, but activation did not complete: '):'')+(e.name==='TimeoutError'?t('请求超时，请稍后重试。','Request timed out. Retry later.'):parts.length>1?t(parts[0],parts[1]):t('无法连接本机设置服务，请确认服务已启动并重试。','Cannot reach the local settings service. Check that it is running and retry.'));}}
    finally{if(token===sequence){pending.value='';stage.value='';confirmClear.value=false;}}
  }
  return {enabled,editing,name,all,key,model,modelOptions,modelChoice,customModel,reveal,pending,stage,loaded,error,success,confirmClear,saved,activeConfigured,available,dirty,edited,select,leave,load:()=>run('load'),save:()=>run('saveActivate'),test:()=>run('test'),clear:()=>run('clear')};
}
