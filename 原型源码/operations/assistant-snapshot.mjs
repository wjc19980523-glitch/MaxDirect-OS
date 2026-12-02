// Business records only: never include API settings, credentials or source files.
const rootFields=['version','revision','zone','warehouses','routes','sellers','receipts','units','employees','roles','workCalendar','taskReminders'];
const hidden=/^(?:__proto__|prototype|constructor|password|passwordHash|apiKey|keyHint|token|secret|credential|attachment|source|manifestSource)$/i;
function clean(value,depth=0){
  if(depth>24)throw Error('业务记录层级异常|Invalid business record nesting');
  if(Array.isArray(value))return value.map(v=>clean(v,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!hidden.test(key)).map(([key,v])=>[key,clean(v,depth+1)]));
  return value;
}
export function assistantSnapshot(state){
  return clean(Object.fromEntries(rootFields.filter(key=>Object.hasOwn(state,key)).map(key=>[key,state[key]])));
}
