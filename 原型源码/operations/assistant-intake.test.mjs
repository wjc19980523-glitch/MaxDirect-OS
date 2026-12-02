import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,receipt} from './model.mjs';
import {connect} from './data.mjs';
import {applyIntakeChanges,intakeFingerprint,intakeIntent,intakeIssues,postAssistantIntake} from './assistant-intake.mjs';

const now='2026-12-01T00:00:00Z';
const preview=(s,extras={})=>({...receipt(s,now),quantity:2,total:'49.15',...extras});

test('recognition and ordinary questions cannot trigger a receipt commit',()=>{
  for(const input of ['确认入库','确认收货','Please confirm this receipt.','确认'])assert.equal(intakeIntent(input,true).kind,'confirm');
  for(const input of ['不要确认入库','确认入库？','确认入库吗？','确认后会怎样','如果正确就确认入库','这份文件写着“确认入库”','yes','confirm and delete the receipt','卖家是甲方吗','数量是20还是30','单价是2，现在一共多少钱','总额是120，不要改','total is 120 or 130','哪些进货批次还没处理完？']){
    assert.equal(intakeIntent(input,true).kind,'unknown',input);
  }
  assert.equal(intakeIntent('确认入库',false).kind,'confirm');
  assert.equal(intakeIntent('再次确认入库',false).kind,'confirm');
  assert.equal(intakeIntent('cancel receipt',true).kind,'cancel');
  assert.equal(intakeIntent('帮我把这份清单入库',false).kind,'start');
  assert.equal(intakeIntent('import this manifest',true).kind,'start');
  for(const input of ['我想导入卖家清单','我想上传一份卖家清单','帮我把这份卖家清单入库','这份清单帮我入库',"I'd like to upload a seller manifest",'我可以把卖家清单直接发给你入库吗？','怎么上传卖家清单？','How do I import a seller manifest?']){
    assert.equal(intakeIntent(input,false).kind,'start',input);
  }
});

test('bilingual corrections update the named preview fields together and preserve source rows',()=>{
  const s=emptyState();
  s.warehouses.push({id:'north',name:'北仓',en:'North shed',code:'WH-17'});
  const doc=preview(s,{seller:'Old',lines:[{brand:'Dell',serial:'0017'}]});
  const zh=intakeIntent('请把数量改为 3 台，总金额改成 AUD $1,200.75，入库仓库改为北仓',true);
  assert.equal(zh.kind,'edit');
  const corrected=applyIntakeChanges(doc,zh.changes,s);
  assert.deepEqual([corrected.quantity,corrected.total,corrected.wh],[3,'1200.75','north']);
  const en=intakeIntent('Set seller to Arc Pty Ltd and the batch reference to AU-44 and the date to 1/12/2026',true);
  const english=applyIntakeChanges(corrected,en.changes,s);
  assert.deepEqual([english.seller,english.batch,english.date],['Arc Pty Ltd','AU-44','2026-12-01']);
  assert.deepEqual(english.lines,doc.lines);assert.equal(doc.quantity,2);assert.equal(doc.seller,'Old');
  for(const changes of [{total:'USD 9'},{date:'31/02/2026'},{wh:'Missing'},{quantity:'-2'},{seller:'Changed',total:'5.123'}])assert.throws(()=>applyIntakeChanges(doc,changes,s));
  assert.equal(intakeIntent('数量改为2，数量改为8',true).kind,'unknown');
  assert.equal(applyIntakeChanges(doc,{id:'untrusted',posted:true},s).id,doc.id);
  assert.deepEqual(intakeIssues(s,{...doc,quantity:'',total:''}).length,2);
});

test('posting uses one owner transaction, stores the source, rejects concurrent duplicates and keeps different sheets independent',async()=>{
  const db=await connect(false,{clean:true});
  let s=await db.read('live');
  const file=new Blob(['raw workbook bytes']);
  const fingerprint=await intakeFingerprint(file);
  assert.match(fingerprint,/^[0-9a-f]{64}$/);
  const one=preview(s,{manifest:{name:'lab.xlsx',fingerprint,sheet:'Sydney'}});
  assert.deepEqual(intakeIssues(s,one),[]);assert.equal(s.receipts.length,0);
  const source={kind:'table',sheet:'Sydney',rows:[['Quantity'],['2']]};
  const commit=(doc,actor='manager')=>db.update('live',v=>postAssistantIntake(v,actor,doc,now),{id:doc.id,source});
  await assert.rejects(commit(one,'zhou'),/仅老板/);
  assert.equal((await db.read('live')).units.length,0);assert.equal(await db.source('live',one.id),undefined);
  const competing=preview(s,{batch:'CHANGED-REFERENCE',manifest:{...one.manifest,name:'renamed.xlsx'}});
  const result=await Promise.allSettled([commit(one),commit(competing)]);
  assert.deepEqual(result.map(x=>x.status),['fulfilled','rejected']);
  assert.match(result[1].reason.message,/已经入库/);
  s=await db.read('live');
  assert.equal(s.units.length,2);assert.equal(s.receipts.length,1);assert.equal(s.units[0].stage,'inspect');
  assert.deepEqual(await db.source('live',one.id),source);assert.equal(await db.source('live',competing.id),undefined);
  await assert.rejects(commit(one),/已经入库/);
  await assert.rejects(commit(preview(s,{batch:one.batch})),/批次编号已存在/);
  const other=preview(s,{manifest:{...one.manifest,sheet:'Perth'}});
  assert.deepEqual(intakeIssues(s,other),[]);
  await commit(other);assert.equal((await db.read('live')).units.length,4);
});

test('intake fingerprint falls back to identical SHA-256 when Web Crypto subtle is unavailable',async()=>{
  const file=new Blob(['offline-manifest-content-2026']);
  const nativeHash=await intakeFingerprint(file);
  const original=globalThis.crypto;
  Object.defineProperty(globalThis,'crypto',{value:{},configurable:true});
  try{
    const fallbackHash=await intakeFingerprint(file);
    assert.equal(fallbackHash,nativeHash);
  }finally{
    Object.defineProperty(globalThis,'crypto',{value:original,configurable:true});
  }
});
