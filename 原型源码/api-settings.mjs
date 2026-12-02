import {readFile,mkdir,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';

export const defaultSettingsPath=()=>path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'.local','share'),'RefurbFactoryOS','gemini-settings.json');
const reject=(message,status=400)=>{throw Object.assign(Error(message),{status});};
export function publicSettings(value){
  return {revision:value.revision,configured:!!value.apiKey,keyHint:value.apiKey?'••••••••'+value.apiKey.slice(-4):'',model:value.model,updatedAt:value.updatedAt||null};
}
export function candidateSettings(current,form){
  if(!form||form.revision!==current.revision)reject('API 设置已变更，请刷新后重试|API settings changed. Refresh and retry',409);
  const model=typeof form.model==='string'?form.model.trim():'';
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,99}$/.test(model))reject('请填写有效的模型名称|Enter a valid model name');
  if(form.apiKey!==undefined&&typeof form.apiKey!=='string')reject('API Key 格式无效|Invalid API key format');
  const entered=(form.apiKey||'').trim();
  if(entered&&(entered.length>512||!/^[A-Za-z0-9_-]+$/.test(entered)))reject('API Key 不能包含空格、换行或特殊符号|API key cannot contain spaces, line breaks or special characters');
  if(form.clear===true&&entered)reject('移除密钥时不能同时填写新密钥|Do not enter a new key while removing the key');
  return {...current,model,apiKey:form.clear===true?'':entered||current.apiKey};
}
export function createSettingsStore({file=null,apiKey='',model}={}){
  const initial={revision:0,apiKey:String(apiKey||'').trim(),model,updatedAt:null};
  let memory=initial,queue=Promise.resolve();
  async function read(){
    if(!file)return structuredClone(memory);
    try{
      const value=JSON.parse(await readFile(file,'utf8'));
      if(!Number.isSafeInteger(value.revision)||value.revision<0||typeof value.apiKey!=='string'||typeof value.model!=='string')throw Error('invalid');
      return value;
    }catch(e){if(e.code==='ENOENT')return structuredClone(initial);reject('无法读取本机 API 设置，请检查文件权限或配置文件|Cannot read local API settings. Check file permissions or configuration',500);}
  }
  function save(form){
    const operation=queue.then(async()=>{
      const current=await read(),candidate=candidateSettings(current,form);
      if(!candidate.apiKey&&!current.apiKey&&form.clear!==true)reject('请先填写 API Key|Enter an API key first');
      const next={...candidate,revision:current.revision+1,updatedAt:new Date().toISOString()};
      if(file){
        const temporary=file+'.'+randomUUID()+'.tmp';
        try{
          await mkdir(path.dirname(file),{recursive:true,mode:0o700});
          await writeFile(temporary,JSON.stringify(next),{encoding:'utf8',mode:0o600});
          await rename(temporary,file);
        }catch{await unlink(temporary).catch(()=>{});reject('保存失败，请检查本机配置目录的写入权限|Save failed. Check permission to write local settings',500);}
      }else memory=next;
      return publicSettings(next);
    });
    queue=operation.catch(()=>{});return operation;
  }
  return {read,save};
}
