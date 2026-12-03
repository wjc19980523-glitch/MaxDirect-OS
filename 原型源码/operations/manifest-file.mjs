import readWorkbook from 'read-excel-file/browser';
import {manifestBatch,manifestMetadata,parseCsv,recognizedBatch} from './manifest.mjs';
import {intakeFingerprint,sourceFingerprint} from './manifest-fingerprint.mjs';
import {receipt} from './model.mjs';

const media={pdf:'application/pdf',xls:'application/vnd.ms-excel',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',txt:'text/plain'};
const maxBytes=8*1024*1024;
const extension=file=>file.name.split('.').at(-1).toLowerCase();
const asText=value=>value instanceof Date?value.toISOString().slice(0,10):String(value??'');
const hasValues=rows=>rows.some(row=>row.some(value=>asText(value).trim()));

export async function readManifestFile(file){
  if(!file?.size||file.size>maxBytes)throw Error('请选择非空且不超过 8 MB 的清单|Select a non-empty manifest up to 8 MB');
  const ext=extension(file);
  if(media[ext])return {file,sheets:[]};
  if(ext!=='xlsx'&&ext!=='csv')throw Error('支持 XLSX、XLS、CSV、PDF、JPG、PNG、WebP 和 TXT|Choose XLSX, XLS, CSV, PDF, JPG, PNG, WebP or TXT');
  try{
    let sheets;
    if(ext==='xlsx'){
      sheets=await readWorkbook(file,{parseNumber:value=>value});
    }else{
      const bytes=await file.arrayBuffer();
      let csv;
      try{csv=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
      catch{csv=new TextDecoder('gb18030').decode(bytes);}
      sheets=[{sheet:'CSV',data:parseCsv(csv)}];
    }
    if(!sheets.some(item=>hasValues(item.data)))throw Error('工作表为空|The workbook is empty');
    return {file,sheets:sheets.map(item=>({sheet:item.sheet,data:item.data.map(row=>Array.from(row,asText))}))};
  }catch(error){
    if(error.message?.includes('|'))throw error;
    throw Error('无法读取文件，请检查文件格式或加密状态|Could not read the file. Check format or encryption');
  }
}

function selectedSource({file,sheets},sheet){
  if(sheets.length){
    const selected=sheets[sheet];
    if(!selected)throw Error('请选择有效的工作表|Select a valid worksheet');
    return {kind:'table',sheet:selected.sheet,rows:selected.data};
  }
  const mime=media[extension(file)];
  return {kind:mime==='application/pdf'?'pdf':mime.startsWith('image/')?'image':'file',blob:file.slice(0,file.size,mime)};
}

async function recognizeSource(source,provider,signal,mode='receipt'){
  const isTable=source.kind==='table';
  if(isTable&&!hasValues(source.rows))throw Error('所选工作表为空，请选择含清单的工作表|Choose a worksheet containing manifest data');
  const body=isTable?JSON.stringify({sheet:source.sheet,rows:source.rows}):source.blob;
  if((isTable?new Blob([body]).size:body.size)>maxBytes)throw Error('工作表展开后超过 8 MB，请拆分后导入|Expanded worksheet exceeds 8 MB. Split it before importing');
  const timeout=AbortSignal.timeout(130000);
  try{
    const response=await fetch('/api/manifest/recognize',{method:'POST',
      headers:{'X-Manifest-Import':'1','X-Actor':'manager','X-Manifest-Mode':mode,'X-AI-Provider':provider,'Content-Type':isTable?'text/plain':source.blob.type},
      body,signal:signal?AbortSignal.any([signal,timeout]):timeout});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'识别失败|Recognition failed');
    return data;
  }catch(error){
    if(signal?.aborted)throw error;
    if(error.message?.includes('|'))throw error;
    if(error.name==='TimeoutError')throw Error('AI 识别超时，请拆分清单后重试|AI recognition timed out. Split the manifest and retry');
    throw Error('识别服务连接失败，可重试或对照原单手工填单|Recognition service unavailable. Retry or enter the data manually');
  }
}

export async function recognizeAttachment({prepared,sheet=0,provider,recognition,signal,mode='auto'}){
  if(recognition!=='ready')throw Error('识别这份附件需要 AI 服务，请在本机工作台设置 API Key 后重试|Configure the AI service in the local workbench to read this attachment');
  const data=await recognizeSource(selectedSource(prepared,sheet),provider,signal,mode);
  if(!['receipt','orders','choose','unrelated'].includes(data.kind))throw Error('识别服务需要更新，请重新启动本机工作台服务|Restart the updated local recognition service');
  return data;
}

export async function prepareManifestReceipt({prepared,sheet=0,state,recognition,provider='gemini',signal,method='ai',seller='',recognized}){
  const source=selectedSource(prepared,sheet);
  let summary={quantity:'',total:'',lines:[]},data;
  if(method==='ai'){
    if(recognition!=='ready')throw Error('AI 识别尚未启用，请先在设置中填写 API Key|Configure the API key in Settings first');
    data=recognized||await recognizeSource(source,provider,signal);
    summary=recognizedBatch(data);
  }else if(method==='table'){
    summary=source.kind==='table'?manifestBatch(source.rows):null;
    if(!summary)throw Error('未匹配到批次数据|No batch data matched');
  }
  const now=new Date().toISOString(),doc=receipt(state,now);
  const metadata=source.kind==='table'?manifestMetadata(source.rows):{};
  doc.batch=data?.batch||metadata.batch||'IMP-'+doc.date.replaceAll('-','')+'-'+doc.id.slice(-6).toUpperCase();
  doc.seller=seller.trim()||data?.seller||metadata.seller||'';
  Object.assign(doc,summary);
  doc.manifest={name:prepared.file.name,sheet:source.sheet||'',method,fingerprint:await intakeFingerprint(prepared.file)};
  if(source.kind==='table')doc.manifest.tableFingerprint=await sourceFingerprint(source);
  if(data)Object.assign(doc.manifest,{provider:data.provider||provider,model:data.model||'',recognizedAt:now});
  return {doc,source};
}
