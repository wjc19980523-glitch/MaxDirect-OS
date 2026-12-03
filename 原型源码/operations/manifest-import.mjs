import {computed,ref,shallowRef,unref} from 'vue';
import {sampleManifest,manifestBatch} from './manifest.mjs';
import {readManifestFile,prepareManifestReceipt} from './manifest-file.mjs';

export function useManifestImport({state,boss,form,modal,show,fail,clearError,recognition,provider,readSource}) {
  const file=shallowRef(null),sheets=shallowRef([]),sheet=ref(0),importing=ref(false);
  const original=shallowRef(null),sourceUrl=ref(''),newSource=shallowRef(null);
  const rows=computed(()=>sheets.value[sheet.value]?.data);
  const extracted=computed(()=>rows.value?manifestBatch(rows.value):null);
  const recognizing=ref(false);
  let sequence=0,controller;
  function display(source){
    if(sourceUrl.value)URL.revokeObjectURL(sourceUrl.value);
    sourceUrl.value=source?.blob?URL.createObjectURL(source.blob):'';
    original.value=source;
  }
  function reset(){
    sequence++;controller?.abort();controller=null;display(null);file.value=null;sheets.value=[];sheet.value=0;newSource.value=null;importing.value=false;recognizing.value=false;
  }
  function open(){
    if(!boss.value)return;
    reset();show('import',{seller:''});
  }
  function example(){
    reset();clearError();sheets.value=[{sheet:'Manifest',data:sampleManifest}];file.value=new File([sampleManifest.map(r=>r.join(',')).join('\n')],'示例卖家清单.csv',{type:'text/csv'});
    if(!form.value.seller)form.value.seller='Demo Remarketing';
  }
  async function choose(event){
    const selected=event.target.files?.[0];event.target.value='';
    if(!selected)return;
    reset();clearError();const current=sequence;importing.value=true;
    try{
      const prepared=await readManifestFile(selected);
      if(sequence!==current)return;
      sheets.value=prepared.sheets;file.value=prepared.file;
    }catch(e){if(sequence===current)fail(e);}
    finally{if(sequence===current)importing.value=false;}
  }
  async function review(method){
    if(!boss.value||modal.value!=='import'||!file.value||importing.value)return;
    const current=sequence;importing.value=true;recognizing.value=method==='ai';
    try{
      controller=new AbortController();
      const {doc,source}=await prepareManifestReceipt({prepared:{file:file.value,sheets:sheets.value},sheet:sheet.value,
        state:state.value,recognition:unref(recognition),provider:unref(provider)||'gemini',signal:controller.signal,method});
      if(sequence!==current||modal.value!=='import')return;
      doc.seller=form.value.seller.trim()||doc.seller;
      newSource.value=source;display(source);show('receipt',doc);
    }catch(e){if(sequence===current)fail(e);}
    finally{if(sequence===current){importing.value=false;recognizing.value=false;}}
  }
  async function restore(doc){
    reset();if(!doc?.manifest)return;
    const current=sequence;
    try{const source=await readSource(doc.id);if(current===sequence)display(source);}
    catch{if(current===sequence)fail(Error('原单暂时无法读取|The source document could not be loaded'));}
  }
  function attachment(id){return newSource.value?{id,source:newSource.value}:undefined;}
  return {file,sheets,sheet,extracted,importing,recognizing,original,sourceUrl,recognition,reset,open,example,choose,review,restore,attachment,display};
}
