import {readFile,mkdir,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createSettingsStore,publicSettings} from './api-settings.mjs';
import {openaiDefaultModel} from './operations/ai-models.mjs';
export const providerNames={gemini:'Google Gemini',openai:'OpenAI GPT'};
export {openaiDefaultModel};
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
export function createProviderRegistry({configFile=null,apiKey='',model,openaiKey='',openaiModel=openaiDefaultModel}={}){
  const file=name=>configFile?path.join(path.dirname(configFile),name):null;
  const stores={gemini:createSettingsStore({file:configFile,apiKey,model}),openai:createSettingsStore({file:file('openai-settings.json'),apiKey:openaiKey,model:openaiModel})};
  const choiceFile=file('ai-provider.json');let memory={revision:0,provider:'gemini'},queue=Promise.resolve();
  async function choice(){
    if(!choiceFile)return {...memory};
    try{const value=JSON.parse(await readFile(choiceFile,'utf8'));if(!Object.hasOwn(stores,value.provider)||!Number.isSafeInteger(value.revision)||value.revision<0)throw Error();return value;}
    catch(e){if(e.code==='ENOENT')return {...memory};fail('无法读取 AI 服务商设置，请检查本机配置|Cannot read AI provider settings. Check local configuration',500);}
  }
  async function publicState(){
    const [selected,gemini,openai]=await Promise.all([choice(),stores.gemini.read(),stores.openai.read()]);
    return {revision:selected.revision,activeProvider:selected.provider,providers:{gemini:publicSettings(gemini),openai:publicSettings(openai)}};
  }
  async function config(provider){
    provider=provider|| (await choice()).provider;
    if(!Object.hasOwn(stores,provider))fail('不支持此 AI 服务商|Unsupported AI provider');
    return {...await stores[provider].read(),provider};
  }
  function activate(form){
    const operation=queue.then(async()=>{
      const current=await choice();if(form?.revision!==current.revision)fail('AI 服务商设置已变更，请刷新后重试|AI provider settings changed. Refresh and retry',409);
      if(!Object.hasOwn(stores,form.provider))fail('请选择有效的 AI 服务商|Choose a valid AI provider');
      if(!(await stores[form.provider].read()).apiKey)fail('请先保存该服务商的 API Key|Save this provider’s API key first');
      const next={revision:current.revision+1,provider:form.provider};
      if(choiceFile){const temporary=choiceFile+'.'+randomUUID()+'.tmp';try{await mkdir(path.dirname(choiceFile),{recursive:true,mode:0o700});await writeFile(temporary,JSON.stringify(next),{encoding:'utf8',mode:0o600});await rename(temporary,choiceFile);}catch{await unlink(temporary).catch(()=>{});fail('AI 服务商设置保存失败，请检查目录权限|Could not save AI provider. Check directory permissions',500);}}
      else memory=next;
      return publicState();
    });queue=operation.catch(()=>{});return operation;
  }
  return {stores,choice,config,publicState,activate};
}
