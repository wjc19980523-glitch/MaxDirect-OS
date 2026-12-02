import {requireBoss,saveReceipt} from './model.mjs';
import {cents} from './pricing.mjs';

const labels={
  quantity:'实收数量|实收台数|电脑总数|电脑数量|总数量|数量|总台数|台数|total units|computer count|quantity|qty|units',
  total:'整批收购总金额|整批收购金额|收购总金额|收购总额|总金额|总价|金额|总额|batch purchase total|purchase total|total amount|batch total|amount|total',
  seller:'供应商|卖家名称|卖家|供货方|supplier|seller',
  batch:'采购批次|批次编号|批次号|批次|batch reference|batch number|batch ref|batch',
  date:'收货日期|入库日期|日期|receiving date|receipt date|date',
  wh:'入库仓库|收货仓库|仓库|receiving warehouse|warehouse'
};
const entries=Object.entries(labels).map(([key,aliases])=>[key,new RegExp('^(?:'+aliases+')','i')]);
const label=Object.values(labels).join('|');
const prefix='(?:(?:请(?:帮我)?|麻烦|帮我|把|将|修改|更改)\\s*)*(?:(?:please\\s+)?(?:change|set|update|correct)\\s+)?(?:the\\s+)?';
const lead=new RegExp('^'+prefix,'i');
const separator=new RegExp('(?:[,，、;；\\n]+\\s*|\\s+and\\s+|\\s*并(?:且)?\\s*)(?='+prefix+'(?:'+label+'))','i');
const assignment=/^(?:\s*(?:修改为|更改为|调整为|改为|改成|更正为|设置为|设为|换成|应为|为|是|[:=]|\bto\b|\bis\b)\s*|\s+)/i;

const manifestNoun='(?:这份|这批|这张|一份|一批|一张|该)?(?:卖家|供应商|设备|电脑|采购|收货|回收){0,2}清单';
const startZh=new RegExp('^(?:(?:请|帮我|麻烦|我要|我想要?|我需要)\\s*)*(?:办理)?(?:'+[
  '采购入库|电脑入库|清单入库|入库|收货|新建收货单',
  '(?:导入|上传|添加|录入|识别)'+manifestNoun+'(?:并入库)?',
  '(?:把|将)?'+manifestNoun+'(?:帮我)?(?:导入|入库)',
  '(?:把|将)(?:这批|这些)电脑入库'
].join('|')+')$');
const startEn=/^(?:(?:i(?:['’]d| would) like to|i want to|please)\s+)?(?:(?:start|create|open)\s+(?:(?:a|an|new)\s+)*(?:intake|receipt)|(?:import|upload)\s+(?:(?:this|a|the|my)\s+)?(?:seller(?:['’]s)?\s+)?manifest|receive\s+(?:these\s+)?computers)$/i;
const uploadVerb='(?:直接)?(?:发给你|发送给你|传给你|递交|导入|上传|发送|录入)';
const uploadQuestionZh=new RegExp('^(?:请问)?(?:怎么|如何|怎样|在哪(?:里)?|(?:我|这里|你)?(?:可不可以|可以|能不能|能否|能|支持))'+
  '(?:直接)?(?:'+uploadVerb+manifestNoun+'(?:给你)?|(?:把|将)?'+manifestNoun+uploadVerb+')'+
  '(?:(?:来|并|办理|帮我)?(?:入库|收货))?(?:吗|么|呢)?$');
const uploadQuestionEn=/^(?:can i|may i|how (?:can|do) i|where (?:can|do) i)\s+(?:upload|import|send)\s+(?:(?:you|a|the|my|this)\s+)*(?:seller(?:['’]s)?\s+)?manifest(?:\s+for\s+(?:intake|receiving))?$/i;
const confirmZh=/^(?:(?:好的?|没问题|信息无误)[,，\s]+)?(?:请)?(?:再次|重新|重复|再)?(?:确认入库|确认本批入库|确认这批入库|确认收货并入库|确认收货|确认提交入库|确认)$/;
const confirmEn=/^(?:please\s+)?(?:confirm(?:\s+(?:(?:this|the)\s+)?(?:receipt|intake|stock intake))?|post\s+(?:(?:this|the)\s+)?receipt)$/i;

// An exact user command is required to post. Source text and assistant replies never enter this parser.
export function intakeIntent(text,hasPreview=false){
  const command=String(text??'').normalize('NFKC').trim().replace(/[.!。！]+$/,'').trim();
  const unknown={kind:'unknown'};
  const withoutQuestionMark=command.replace(/[?？]+$/,'').trim();
  if(uploadQuestionZh.test(withoutQuestionMark)||uploadQuestionEn.test(withoutQuestionMark))return {kind:'start'};
  if(!command||/[?？]/.test(command)||/[吗么呢嘛]$/.test(command))return unknown;
  if(startZh.test(command)||startEn.test(command))return {kind:'start'};
  if(confirmZh.test(command)||confirmEn.test(command))return {kind:'confirm'};
  if(hasPreview){
    if(/^(?:请)?(?:取消(?:这次|本次)?(?:入库|收货|导入)?|放弃(?:入库|收货|导入)|cancel(?:\s+(?:(?:this|the)\s+)?(?:intake|receipt|import))?)$/i.test(command))return {kind:'cancel'};
    const changes={};
    for(const part of command.split(separator)){
      const clause=part.trim().replace(lead,'');
      const field=entries.find(([,re])=>re.test(clause));
      if(!field)return unknown;
      const [key,re]=field,tail=clause.replace(re,'');
      if(!assignment.test(tail)&&!(['quantity','total'].includes(key)&&/^[\d$]/.test(tail)))return unknown;
      const value=tail.replace(assignment,'').trim();
      if(!value||Object.hasOwn(changes,key)||/^(?:否|不是|多少|谁|什么|哪个|几台|how\b|what\b|which\b)/i.test(value))return unknown;
      if(/不要|是否|能否|还是|多少钱|多少台|不(?:是|要|改|确认)|\b(?:not|isn't|don't|instead of)\b/i.test(value))return unknown;
      if(['quantity','total'].includes(key)&&/(?:多少|几台|对不对|\bor\b|\bhow\b|\bwhat\b|\bright\b)/i.test(value))return unknown;
      changes[key]=value;
    }
    if(Object.keys(changes).length)return {kind:'edit',changes};
  }
  return unknown;
}

const messages={
  id:'收货预览已失效，请重新选择清单|Receipt preview expired. Select the manifest again',
  batch:'请填写采购批次|Enter a batch reference',
  duplicateBatch:'批次编号已存在，请核对原收货单|Batch reference already exists. Check the original receipt',
  duplicateSource:'这份清单的同一工作表或原文件已经入库，请查看原收货单|This manifest or worksheet was already posted. Check the original receipt',
  posted:'这张收货单已经入库，请查看原记录|This receipt was already posted. Check the existing record',
  changed:'收货单已变更，请重新打开|Receipt changed. Reopen it',
  quantity:'电脑总数须为 1 到 100000 的整数|Enter a whole computer count between 1 and 100,000',
  total:'请填写非负的澳元收购总金额，最多两位小数|Enter a non-negative purchase total in AUD with up to two decimal places',
  date:'请填写有效的收货日期，例如 2026-12-01|Enter a valid receiving date, for example 2026-12-01',
  wh:'请选择有效的入库仓库|Select a valid receiving warehouse',
  whName:'仓库名称需与一个现有仓库相符，可使用仓库编号|Use the name or code of one existing warehouse'
};

function validDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const instant=new Date(value+'T00:00:00Z');
  return Number.isFinite(instant.getTime())&&instant.toISOString().slice(0,10)===value;
}
const countOK=value=>/^\d+$/.test(String(value??'').trim())&&Number(value)>0&&Number(value)<=100000;
const clean=value=>String(value??'').normalize('NFKC').trim();
function editedValue(key,value,state){
  const text=clean(value);
  if(key==='quantity'){
    const count=text.replace(/\s*(?:台(?:电脑)?|computers?|units?|pcs)\s*$/i,'');
    const digits=/^\d{1,3}(?:,\d{3})+$/.test(count)?count.replaceAll(',',''):count;
    if(!countOK(digits))throw Error(messages.quantity);
    return Number(digits);
  }
  if(key==='total'){
    const match=/^(?:AUD\s*\$?|AU?\$|\$)?\s*(\d+|\d{1,3}(?:,\d{3})+)(\.\d{1,2})?\s*(?:AUD|澳元|澳币)?$/i.exec(text);
    if(!match)throw Error(messages.total);
    const value=match[1].replaceAll(',','')+(match[2]||'');
    if(cents(value)===null)throw Error(messages.total);
    return value;
  }
  if(key==='date'){
    const yearFirst=/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/.exec(text);
    const au=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    const parts=yearFirst?yearFirst.slice(1):au?[au[3],au[2],au[1]]:[];
    const date=parts.map(x=>x.padStart(2,'0')).join('-');
    if(!validDate(date))throw Error(messages.date);
    return date;
  }
  if(key==='wh'){
    const found=state.warehouses.filter(w=>[w.id,w.code,w.name,w.en].some(v=>v&&clean(v).toLowerCase()===text.toLowerCase()));
    if(found.length!==1)throw Error(messages.whName);
    return found[0].id;
  }
  return text;
}

export function applyIntakeChanges(doc,changes,state){
  const next={...doc};
  for(const [key,value] of Object.entries(changes)){
    if(Object.hasOwn(labels,key))next[key]=editedValue(key,value,state);
  }
  return next;
}

// Pure-JS SHA-256 fallback for non-secure contexts (such as offline file:// pages).
const sha256K=new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);
function sha256Hex(buffer){
  const bytes=new Uint8Array(buffer),bitLen=bytes.length*8;
  const paddedLen=Math.ceil((bytes.length+9)/64)*64,data=new Uint8Array(paddedLen);
  data.set(bytes);data[bytes.length]=0x80;
  const view=new DataView(data.buffer);
  view.setUint32(paddedLen-8,Math.floor(bitLen/0x100000000),false);
  view.setUint32(paddedLen-4,bitLen>>>0,false);
  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const w=new Uint32Array(64);
  for(let i=0;i<paddedLen;i+=64){
    for(let j=0;j<16;j++)w[j]=view.getUint32(i+j*4,false);
    for(let j=16;j<64;j++){
      const s0=((w[j-15]>>>7)|(w[j-15]<<25))^((w[j-15]>>>18)|(w[j-15]<<14))^(w[j-15]>>>3);
      const s1=((w[j-2]>>>17)|(w[j-2]<<15))^((w[j-2]>>>19)|(w[j-2]<<13))^(w[j-2]>>>10);
      w[j]=(w[j-16]+s0+w[j-7]+s1)>>>0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for(let j=0;j<64;j++){
      const S1=((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));
      const ch=(e&f)^(~e&g),t1=(h+S1+ch+sha256K[j]+w[j])>>>0;
      const S0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));
      const maj=(a&b)^(a&c)^(b&c),t2=(S0+maj)>>>0;
      h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    h0=(h0+a)>>>0;h1=(h1+b)>>>0;h2=(h2+c)>>>0;h3=(h3+d)>>>0;
    h4=(h4+e)>>>0;h5=(h5+f)>>>0;h6=(h6+g)>>>0;h7=(h7+h)>>>0;
  }
  return [h0,h1,h2,h3,h4,h5,h6,h7].map(n=>n.toString(16).padStart(8,'0')).join('');
}

export async function intakeFingerprint(file){
  const bytes=await file.arrayBuffer();
  if(globalThis.crypto?.subtle?.digest){
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  return sha256Hex(bytes);
}

// Run these checks again against the state loaded by database.update, including any other tab's commit.
export function intakeIssues(state,doc){
  if(!doc?.id)return [messages.id];
  const issues=[],existing=state.receipts.find(r=>r.id===doc.id);
  if(existing?.posted)return [messages.posted];
  if((existing?.revision||0)!==doc.revision)issues.push(messages.changed);
  const batch=clean(doc.batch).toLowerCase();
  if(!batch)issues.push(messages.batch);
  else if(state.receipts.some(r=>r.id!==doc.id&&clean(r.batch).toLowerCase()===batch))issues.push(messages.duplicateBatch);
  const manifest=doc.manifest;
  if(manifest?.fingerprint&&state.receipts.some(r=>r.id!==doc.id&&r.posted&&r.manifest?.fingerprint===manifest.fingerprint&&(r.manifest.sheet||'')===(manifest.sheet||'')))issues.push(messages.duplicateSource);
  if(!countOK(doc.quantity))issues.push(messages.quantity);
  if(cents(doc.total)===null)issues.push(messages.total);
  if(!validDate(doc.date))issues.push(messages.date);
  if((doc.wh||state.warehouses.length)&&!state.warehouses.some(w=>w.id===doc.wh))issues.push(messages.wh);
  return issues;
}

export function postAssistantIntake(state,actor,doc,now){
  requireBoss(actor);
  const issues=intakeIssues(state,doc);
  if(issues.length)throw Error(issues[0]);
  saveReceipt(state,actor,doc,true,now);
  return state.receipts.find(r=>r.id===doc.id);
}
