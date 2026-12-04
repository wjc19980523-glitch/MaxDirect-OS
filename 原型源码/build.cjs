const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const base=__dirname,source=path.join(base,'operations');
const lib=path.join(base,'node_modules');
const read=p=>fs.readFileSync(p,'utf8');
const markup=read(path.join(source,'workbench.html'))
  .replace('{{ FACTORY_HOME }}',()=>read(path.join(source,'home.html')))
  .replace('{{ REPORTS }}',()=>read(path.join(source,'reports.html')))
  .replace('{{ PROCESS_MAP }}',()=>read(path.join(source,'process-map.html')))
  .replace('{{ BATCH_REPORTS }}',()=>read(path.join(source,'batch-reports.html')))
  .replace('{{ DEVICE_TIME_REPORT }}',()=>read(path.join(source,'device-time-report.html')))
  .replace('{{ DIALOGS }}',()=>read(path.join(source,'dialogs.html')))
  .replace('{{ WORK_CALENDAR }}',()=>read(path.join(source,'work-calendar.html')))
  .replace('{{ TIME_CORRECTION }}',()=>read(path.join(source,'time-correction.html')))
  .replace('{{ TASK_REMINDERS }}',()=>read(path.join(source,'task-reminders.html')))
  .replaceAll('{{ REMINDER_LIST }}',()=>read(path.join(source,'reminder-list.html')))
  .replace('{{ API_SETTINGS }}',()=>read(path.join(source,'api-settings.html')))
  .replace('{{ SETTINGS_RETURN_POLICY }}',()=>read(path.join(source,'return-policy.html')))
  .replace('{{ TEST_DATA }}',()=>read(path.join(source,'test-data.html')))
  .replace('{{ ASSISTANT }}',()=>read(path.join(source,'assistant.html')))
  .replace('{{ COMMERCE }}',()=>read(path.join(source,'commerce.html')))
  .replace('{{ COMMERCE_OPERATIONS }}',()=>read(path.join(source,'commerce-operations.html')))
  .replace('{{ COMMERCE_CATALOG }}',()=>read(path.join(source,'commerce-catalog.html')))
  .replace('{{ RETURN_RECEIVING }}',()=>read(path.join(source,'return-receiving.html')))
  .replace('{{ ORDER_IMPORT }}',()=>read(path.join(source,'order-import.html')))
  .replaceAll('{{ STAFF_PERIOD }}',()=>read(path.join(source,'staff-period.html')));
const {code}=require('@vue/compiler-dom').compile(markup,{mode:'module',prefixIdentifiers:true,hoistStatic:true});
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'refurb-compile-'));
let result;
try{
  const render=path.join(scratch,'render.js');fs.writeFileSync(render,code);
  result=require('esbuild').buildSync({stdin:{contents:read(path.join(source,'app.js')).replace("'./render.js'",JSON.stringify(render)),resolveDir:source,sourcefile:'app.js'},
    bundle:true,format:'iife',platform:'browser',target:'es2021',minify:true,charset:'utf8',write:false,nodePaths:[lib],
    alias:{'quasar/lang/zh-CN':path.join(lib,'quasar/lang/zh-CN.js'),'quasar/lang/en-US':path.join(lib,'quasar/lang/en-US.js'),quasar:path.join(lib,'quasar/dist/quasar.client.js'),vue:path.join(lib,'vue/dist/vue.runtime.esm-bundler.js')},
    define:{'process.env.NODE_ENV':'"production"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false','__VUE_PROD_HYDRATION_MISMATCH_DETAILS__':'false'},legalComments:'none'}).outputFiles[0].text;
}finally{if(fs.existsSync(path.join(scratch,'render.js')))fs.unlinkSync(path.join(scratch,'render.js'));fs.rmdirSync(scratch);}
const fontPath=path.join(lib,'@quasar/extras/material-icons/web-font');
const font=fs.readFileSync(path.join(fontPath,fs.readdirSync(fontPath).find(f=>f.endsWith('.woff2')))).toString('base64');
const fontStyles=read(path.join(fontPath,'../material-icons.css')).replace(/src: url[\s\S]*?;/,"src:url(data:font/woff2;base64,"+font+") format('woff2');");
const sass=require('sass');
const pageStyles=sass.compile(path.join(source,'home.scss'),{style:'compressed'}).css;
const theme=sass.compile(path.join(source,'theme.scss'),{style:'compressed'}).css;
const framework=read(path.join(lib,'quasar/dist/quasar.prod.css'));
const css=framework+'\n'+fontStyles+'\n'+theme+'\n'+pageStyles+'\n.fos-tooltip{font-size:12px}\n'+read(path.join(source,'workbench.css'))+'\n'+read(path.join(source,'process-map.css'))+'\n'+read(path.join(source,'commerce.css'));
const licenses=[path.join(lib,'vue/LICENSE'),path.join(lib,'vue-router/LICENSE'),path.join(lib,'quasar/LICENSE'),path.join(lib,'@quasar/extras/material-icons/LICENSE'),path.join(base,'barcode-license.txt'),...['read-excel-file','fflate','saxen','worker-f'].map(name=>path.join(base,'node_modules',name,'LICENSE'))].map(read).join('\n').replaceAll('*/','* /');
const script='<script>/*'+licenses+'*/\n'+read(path.join(base,'barcode.js'))+'\n;'+result.replace(/<\/script/gi,'<\\/script')+'\n</script>';
const piece=standalone=>'<div id="au-refurb-os"'+(standalone?' data-file':'')+' data-clean><style>'+css+'</style><div data-app></div></div>'+script;
// Keep every Quasar rule (including pressed, focus, menu and transition states).
// Compact the stylesheet for the constrained conversation preview only.
const compressedCSS=require('node:zlib').gzipSync(Buffer.from(css)).toString('base64');
const awaitStyle='<script>(async()=>{const bytes=Uint8Array.from(atob("'+compressedCSS+'"),c=>c.charCodeAt(0));const stylesheet=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();const style=document.createElement("style");style.textContent=stylesheet;document.head.appendChild(style);document.getElementById("au-refurb-os").style.visibility="visible";})()</script>';
const previewStarts={'--sale-preview':'ready','--reports':'process','--receipts':'receipts'};
const startPage=previewStarts[process.argv.find(arg=>Object.hasOwn(previewStarts,arg))];
const startAttribute=startPage?' data-start-page="'+startPage+'"':'';
// Keep the offline workbench self-contained and fit the same runtime in the inline preview.
const compressedRuntime=require('node:zlib').gzipSync(Buffer.from(script.slice(8,-9))).toString('base64');
const loadRuntime='<script>(async()=>{const bytes=Uint8Array.from(atob("'+compressedRuntime+'"),c=>c.charCodeAt(0));const js=document.createElement("script");js.textContent=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();document.body.appendChild(js);})()</script>';
const fragment='<div id="au-refurb-os" data-clean'+startAttribute+' style="visibility:hidden"><div data-app></div></div>'+awaitStyle+loadRuntime;
if(Buffer.byteLength(fragment)>1000000)throw Error('Inline preview exceeds 1 MB');
const standalone='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MaxDirect OS</title><style>body{margin:0}</style></head><body>'+piece(true)+'</body></html>';
fs.writeFileSync(path.join(base,'../采购入库 · 收货工作站.html'),standalone.replace(/\r\n/g,'\n'));
if(process.argv[2])fs.writeFileSync(path.resolve(process.argv[2]),fragment);
console.log('Compiled workbench and preview, '+Buffer.byteLength(fragment)+' bytes');
