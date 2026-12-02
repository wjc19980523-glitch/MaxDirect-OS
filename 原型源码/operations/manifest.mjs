import {cents} from './pricing.mjs';
import {line} from './model.mjs';

export const sampleManifest = [
  ['Brand','Model','Type','Serial number','Qty','Unit price (AUD)','Line total (AUD)'],
  ['Dell','Latitude 5430','Laptop','','3','','900.00'],
  ['Lenovo','ThinkPad T14','Laptop','DEMO-T14-01','1','285.50','285.50']
];

const fields = {
  brand:['brand','manufacturer','make','品牌','厂商'],
  model:['model','model number','product','product name','型号','设备型号','品名','商品名称','产品名称'],
  type:['type','category','device type','设备类型','类型'],
  serial:['serial','serial number','serial no','s/n','sn','service tag','序列号','原厂序列号'],
  declared:['spec','specs','specification','specifications','configuration','seller-declared hardware specifications','配置','标称配置','规格'],
  listed:['quantity','qty','units','count','数量','台数','清单数量'],
  unitPrice:['unit price','unit cost','purchase price','price each','each','收购价','单价','采购单价','每台收购价'],
  lineTotal:['line total','line amount','amount','total','subtotal','小计','行合计','金额','总价','合计'],
  currency:['currency','币种','货币']
};
const norm = value => String(value??'').normalize('NFKC').toLowerCase().replace(/[\s()[\].:：/_-]/g,'');
const headerKey = value => norm(value).replace(/(?:aud|usd|nzd|cny|hkd|cad|eur|gbp|澳元|澳币|美元|元|\$|¥)+$/g,'');
const aliases = new Map(Object.entries(fields).flatMap(([k,values])=>values.map(v=>[norm(v),k])));
const text = v => String(v??'').trim();
export function parseCsv(input) {
  const source=input.replace(/^\uFEFF/,'');
  const header=source.split(/\r?\n/).find(s=>/[,\t;]/.test(s))||'';
  const sep=['\t',',',';'].sort((a,b)=>header.split(b).length-header.split(a).length)[0];
  const rows=[];let row=[], cell='',quoted=false;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==='"'&&(quoted||!cell)){
      if(quoted&&source[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;
    }else if(c===sep&&!quoted){row.push(cell);cell='';}
    else if((c==='\n'||c==='\r')&&!quoted){
      if(c==='\r'&&source[i+1]==='\n')i++;
      row.push(cell);rows.push(row);row=[];cell='';
    }else cell+=c;
  }
  if(quoted)throw Error('CSV 引号未闭合，请检查原文件|Unclosed quote in CSV');
  if(cell||row.length){row.push(cell);rows.push(row);}
  return rows;
}
const foreign = /\b(?:USD|NZD|CNY|HKD|CAD|EUR|GBP|JPY|RMB|SGD)\b|美元|人民币|美金|欧元|英镑|新西兰元|US\$|NZ\$|HK\$|CA\$|[¥￥€£]/i;
function amount(value) {
  const raw=text(value).replace(/^(?:AUD\s*|AU?\$\s*|\$\s*)+/i,'').replace(/(?:\s*(?:AUD|澳元|澳币))+$/i,'').trim();
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw))return '';
  const result=raw.replaceAll(',','');
  return cents(result)===null?'':result;
}
export function importLine(raw,reference) {
  const currency=text(raw.currency);
  const notAud=foreign.test([currency,raw.unitPrice,raw.lineTotal].join(' '))||
    (currency&&!/^(?:AUD|A\$|AU\$|澳元|澳币|\$)$/i.test(currency));
  const type=norm(raw.type);
  return {...line(),type:/^(desktop|pc|台式机|台式电脑|台式)$/.test(type)?'desktop':/^(laptop|notebook|笔记本|笔记本电脑)$/.test(type)?'laptop':'',
    brand:text(raw.brand),model:text(raw.model),serial:text(raw.serial),declared:text(raw.declared),
    listed:/^\d+$/.test(text(raw.listed))&&Number.isSafeInteger(Number(raw.listed))?Number(raw.listed):'',actual:'',
    unitPrice:notAud?'':amount(raw.unitPrice),sourceTotal:notAud?'':amount(raw.lineTotal),
    sourceRef:reference,currencyReview:Boolean(notAud||(!/aud|澳元|澳币|a\$/i.test(currency+' '+text(raw.unitPrice)+' '+text(raw.lineTotal))&&(text(raw.unitPrice)||text(raw.lineTotal))))};
}
export function extractTable(rows) {
  let columns, start;
  for(let i=0;i<rows.length;i++){
    const keys=rows[i].map(v=>aliases.get(headerKey(v)));
    if(keys.includes('model')||keys.includes('serial')&&keys.includes('brand')){
      if(keys.some((k,j)=>k&&keys.indexOf(k)!==j))return null;
      columns=keys;start=i;break;
    }
  }
  if(!columns)return null;
  const priceHeaders=rows[start].filter((_,i)=>['unitPrice','lineTotal'].includes(columns[i])).join(' ');
  const headerCurrency=foreign.test(priceHeaders)?'foreign':/AUD|澳元|澳币|A\$/i.test(priceHeaders)?'AUD':'';
  const lines=[];
  for(let i=start+1;i<rows.length;i++){
    const row=rows[i];if(!row.some(v=>text(v)))continue;
    if(/^(?:grand\s*total|sub\s*total|total|合计|总计|小计)[:：]?$/i.test(text(row.find(v=>text(v)))))continue;
    const raw=Object.fromEntries(columns.flatMap((k,j)=>k?[[k,row[j]]]:[]));
    raw.currency=raw.currency||headerCurrency;
    lines.push(importLine(raw,String(i+1)));
  }
  return lines.length?lines:null;
}
// Interpret source data as batch totals. Missing or non-AUD amounts stay editable and blank.
export function totalsFromLines(lines){
  if(!lines?.length)return {quantity:'',total:''};
  let qty=0,total=0,countsKnown=true,amountsKnown=true;
  for(const l of lines){
    const n=Number(l.listed),known=l.listed!==''&&l.listed!=null&&Number.isSafeInteger(n)&&n>=0;
    countsKnown&&=known;
    if(known)qty+=n;
    const price=cents(l.unitPrice),lineAmount=cents(l.sourceTotal)??(known&&price!==null?price*n:null);
    if(lineAmount===null)amountsKnown=false;else total+=lineAmount;
  }
  return {quantity:countsKnown&&Number.isSafeInteger(qty)&&qty>0?qty:'',
    total:amountsKnown&&Number.isSafeInteger(total)?(total/100).toFixed(2):''};
}
export function recognizedBatch(data){
  const lines=data.lines.map((row,i)=>importLine({...row,currency:row.currency||data.currency},row.reference||String(i+1)));
  const result={...totalsFromLines(lines),lines};
  const header=importLine({listed:data.quantity,lineTotal:data.total,currency:data.currency},'');
  if(header.listed!==''&&header.listed>0)result.quantity=header.listed;
  if(text(data.total))result.total=header.sourceTotal;
  return result;
}
const quantityTitles=new Set(['电脑总数','设备总数','总数','合计台数','总台数','总数量','电脑数量','批次总数','totalquantity','totalqty','totalunits','computercount','totalcomputers']);
const totalTitles=new Set(['总金额','金额总数','收购总金额','总收购金额','整批收购金额','收购总额','批次总金额','电脑总金额','金额合计','合计金额','整批总金额','整批金额','采购总额','totalamount','batchtotal','purchasetotal','grandtotal']);
const footer=/^(?:grandtotal|total|合计|总计)$/;
function batchValue(result,quantity,value,denomination=''){
  if(quantity){
    if(/^\d+$/.test(text(value))&&Number.isSafeInteger(Number(value))&&Number(value)>0)result.quantity=Number(value);
  }else if(foreign.test(denomination+' '+text(value)))result.total='';
  else if(amount(value)!=='')result.total=amount(value);
}
export function manifestBatch(rows){
  const lines=extractTable(rows)||[],result={...totalsFromLines(lines),lines};
  let detailColumns;
  for(let i=0;i<rows.length;i++){
    const row=rows[i],labels=Array.from(row,headerKey),keys=labels.map(k=>aliases.get(k));
    if(keys.includes('model')||(keys.includes('serial')&&keys.includes('brand'))){
      detailColumns={quantity:keys.indexOf('listed'),total:keys.indexOf('lineTotal'),headers:row};
      continue;
    }
    const first=labels.findIndex(Boolean);
    if(detailColumns&&footer.test(labels[first])){
      const {quantity,total,headers}=detailColumns;
      if(quantity>=0)batchValue(result,true,row[quantity]);
      if(total>=0)batchValue(result,false,row[total],headers[total]);
      continue;
    }
    const qtyCol=labels.findIndex(k=>quantityTitles.has(k)||(!lines.length&&aliases.get(k)==='listed'));
    const amountCol=labels.findIndex(k=>totalTitles.has(k)||(!lines.length&&aliases.get(k)==='lineTotal'));
    if(qtyCol>=0&&amountCol>=0&&rows[i+1]&&amount(row[qtyCol+1])===''&&amount(row[amountCol+1])===''){
      const record=rows[i+1],currencyCol=keys.indexOf('currency');
      if(!quantityTitles.has(labels[qtyCol])&&!totalTitles.has(labels[amountCol])){
        const records=[];
        for(let j=i+1;j<rows.length;j++){
          const data=rows[j];
          if(!data.some(v=>text(v)))continue;
          if(footer.test(headerKey(data.find(v=>text(v)))))break;
          const currency=data[currencyCol]||(foreign.test(row[amountCol])?'foreign':'');
          records.push(importLine({listed:data[qtyCol],lineTotal:data[amountCol],currency},String(j+1)));
        }
        if(records.length>1){Object.assign(result,totalsFromLines(records));continue;}
      }
      batchValue(result,true,record[qtyCol]);
      batchValue(result,false,record[amountCol],row[amountCol]+' '+text(record[currencyCol]));
      continue;
    }
    for(const [index,quantity] of [[qtyCol,true],[amountCol,false]]){
      if(index<0)continue;
      const adjacent=row[index+1],value=text(adjacent)?adjacent:rows[i+1]?.[index];
      batchValue(result,quantity,value,row[index]);
    }
  }
  return result.quantity!==''||result.total!==''||lines.length?result:null;
}
