import {providerNames} from './ai-providers.mjs';
const fail=message=>{throw Object.assign(Error(message),{status:502});};
// Only emit our own diagnostic messages; upstream messages can contain secrets.
function connectionFailure(error,name,signal){
  if(signal?.aborted)throw error;
  const code=error?.cause?.code||error?.code;
  const detail=['ENOTFOUND','EAI_AGAIN'].includes(code)?['域名解析失败，请检查本机 DNS 或网络连接','DNS lookup failed. Check local DNS and network connectivity']:
    ['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code)?['安全连接证书校验失败，请检查系统时间或网络证书配置','TLS certificate validation failed. Check the system clock and network certificate configuration']:
    ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code)?['网络连接超时，请检查本机服务的网络连接后重试','Network connection timed out. Check the local service network connection and retry']:
    ['ECONNRESET','EPIPE','UND_ERR_SOCKET'].includes(code)?['网络连接中断，请重试并检查本机服务的网络连接','Network connection was interrupted. Retry and check the local service network connection']:
    ['网络连接失败，尚未完成密钥验证；请检查本机服务能否访问该服务商','Network connection failed before key validation completed. Check whether the local service can reach this provider'];
  fail(name+' '+detail[0]+'|'+name+' '+detail[1]);
}
async function providerFailure(response,name){
  // Interpret a small allowlist of codes, never reflect arbitrary provider text.
  let code;try{const data=await response.json();code=data?.error?.code||data?.error?.type;}catch{}
  const detail=code==='insufficient_quota'?['API 可用额度不足，请检查 API 账户余额和用量限额','Insufficient API quota. Check your API balance and usage limits']:
    code==='model_not_found'?['模型不存在或账号无权使用，请选择账号可用的模型','Model unavailable or access denied. Select a model available to your account']:
    code==='unsupported_country_region_territory'?['当前网络所在地区不在服务商支持范围内，请核对官方支持地区','The current network region is not supported. Check the provider’s supported regions']:
    code==='invalid_api_key'||response.status===401?['API Key 验证失败，请确认密钥来自该服务商且完整有效','API key authentication failed. Check that the complete, valid key belongs to this provider']:
    response.status===403?['密钥无效或没有权限，请检查 API Key 和项目访问权限','API key invalid or access denied. Check the key and project permissions']:
    response.status===402?['请检查账户余额、账单和付款状态','Check your account balance, billing and payment status']:
    response.status===429?['额度不足或请求过于频繁，请检查用量并稍后重试','Quota or rate limit reached. Check usage and retry later']:
    response.status===404?['模型不可用，请核对模型名称和账号权限','Model unavailable. Check the model name and account access']:
    response.status===400?['无法处理此请求，请核对模型是否支持结构化输出及所用文件格式','Could not process the request. Check model support for structured output and the file format']:
    ['服务暂时不可用，请稍后重试','Service temporarily unavailable. Retry later'];
  fail(name+' '+detail[0]+'（HTTP '+response.status+'）|'+name+' '+detail[1]+' (HTTP '+response.status+')');
}
// The app's structured request format is translated at the provider boundary.
export function openaiRequest(body){
  const content=body.input.map(part=>{
    if(part.type==='text')return {type:'input_text',text:part.text};
    if(part.type==='image')return {type:'input_image',image_url:`data:${part.mime_type};base64,${part.data}`};
    if(part.type==='document'&&['application/pdf','application/vnd.ms-excel'].includes(part.mime_type))return {type:'input_file',filename:part.mime_type==='application/pdf'?'manifest.pdf':'manifest.xls',file_data:`data:${part.mime_type};base64,${part.data}`};
    fail('OpenAI 不支持此文件，请转换为 PDF、图片或 XLSX|Convert the file to PDF, an image or XLSX for OpenAI');
  });
  return {model:body.model,store:false,instructions:body.system_instruction,input:[{role:'user',content}],text:{format:{type:'json_schema',name:'factory_os_result',strict:true,schema:body.response_format.schema}}};
}
export function normalizeOpenaiResponse(response){
  if(response?.status!=='completed')fail('OpenAI 未完成回答，请重试或缩小查询范围|OpenAI did not complete the response. Retry or narrow the request');
  const content=(response.output||[]).filter(item=>item.type==='message'&&item.role==='assistant').flatMap(item=>item.content||[]);
  if(content.some(part=>part.type==='refusal'))fail('OpenAI 未能处理此请求，请核对内容或重新提问|OpenAI could not process this request. Review the content or rephrase');
  const text=content.filter(part=>part.type==='output_text').map(part=>part.text).join('');
  if(!text)fail('OpenAI 返回了空内容，请重试|OpenAI returned an empty response. Retry');
  return {status:'completed',steps:[{type:'model_output',content:[{type:'text',text}]}]};
}
export async function generateWithProvider(config,body,signal,send=fetch){
  const openai=config.provider==='openai',name=providerNames[config.provider||'gemini'];
  const payload=JSON.stringify(openai?openaiRequest(body):body);
  let response;try{response=await send(openai?'https://api.openai.com/v1/responses':'https://generativelanguage.googleapis.com/v1beta/interactions',{
    method:'POST',headers:openai?{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'}:{'x-goog-api-key':config.apiKey,'Content-Type':'application/json','Api-Revision':'2026-05-20'},
    body:payload,signal});}catch(error){connectionFailure(error,name,signal);}
  if(!response.ok)await providerFailure(response,name);
  let data;try{data=await response.json();}catch(error){
    if(error instanceof SyntaxError)fail(name+' 返回了非 JSON 内容，无法解析；请检查网络响应后重试|'+name+' returned non-JSON content. Check the network response and retry');
    connectionFailure(error,name,signal);
  }
  return openai?normalizeOpenaiResponse(data):data;
}
