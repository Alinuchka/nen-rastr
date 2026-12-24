// Run with Node 24, no network or private credentials needed.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import worker,{TeamBudget,period} from '../worker.mjs';
import {readFileSync} from 'node:fs';
import {Script,runInNewContext} from 'node:vm';
import {improvePrompt,improvePath,promptPrice} from '../director.mjs';
import {imageRequest,printRequest} from '../request.mjs';
import {parseIdeas} from '../ideas.mjs';
import {coverResult} from '../flows.mjs';
import {uploadPNG} from '../editing.mjs';

const origin='https://test.invalid';
const draft={text:'Семейный завтрак',count:3,quality:'low'};
const makeCode=()=>'nen_'+crypto.randomUUID();
const expanded='Ребёнок тянется через стол и делится тостом с мамой за завтраком. Их пальцы касаются в центре кадра.';
function setup(t){
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec:(sql,...args)=>db.prepare(sql).all(...args)}};
 const a=makeCode(),b=makeCode(),env={TEAM_CODES:a+','+b,MAGNIFIC_API_KEY:crypto.randomUUID()};
 env.AI={run:async()=>({response:JSON.stringify({scene:expanded})})};
 const state=new TeamBudget({storage},env);
 env.BUDGET={get:()=>state,idFromName:n=>n};
 const api=async(action,body={},cookie='',site=origin)=>worker.fetch(new Request(origin+'/api/'+action,{method:'POST',headers:{Origin:site,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
 const login=async(code)=>(await api('login',{code})).headers.get('set-cookie').split(';')[0];
 const stats={paid:0,improvements:[],improved:expanded,price:25,certainty:'exact',status:202};
 const saved=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  if(String(url).startsWith('https://img.freepik.com/')){
   assert.equal(options.headers,undefined);
   return new Response(new Uint8Array([0,1]),{headers:{'content-type':'image/png'}});
  }
  assert.equal(options.headers['x-magnific-api-key'],env.MAGNIFIC_API_KEY);
  if(url==='https://api.magnific.com/v2/credit-prices'){
   stats.prices=(stats.prices||0)+1;
   return Response.json({data:stats.catalog||{endpoints:[{path:'/v2/images/generate/seedream-5-5',credits:40}]}})
  }
  if(url==='https://api.magnific.com/v1/ai/improve-prompt'){
   assert.equal(options.method,'POST');stats.improvements.push(JSON.parse(options.body));
   if(stats.reject)return new Response('no',{status:stats.reject});
   return Response.json({data:{task_id:'task_1',status:'COMPLETED',generated:[stats.improved]}})
  }
  assert.match(url,/^https:\/\/api\.magnific\.com\/v2\//);
  if(url.endsWith('/download'))return Response.json({data:{url:'https://img.freepik.com/sheet.png'}});
  if(url.includes('/creations/'))return Response.json({data:{status:'completed'}});
  const payload=JSON.parse(options.body);
  stats.payload=payload;
  assert.equal(payload.count,1);assert.equal(payload.transparent_background,true);
  assert.equal(payload.webhook_url,undefined);
  if(url.endsWith('?dry_run=true'))return Response.json({data:{credits:stats.price,certainty:stats.certainty}});
  stats.paid++;
  if(stats.status===0)throw Error('timeout');
  return Response.json({data:[{creation_id:'generated',status:'queued'}]},{status:stats.status});
 };
 t.after(()=>{globalThis.fetch=saved;db.close()});
 return {api,login,a,b,env,stats,state,job:()=>({...draft,id:crypto.randomUUID(),price:stats.price,month:period()})}
}
test('One transparent 2K layer, no canvas data or hidden instructions',()=>{
 const text='Девочка держит бороду Деда Мороза';
 for(const aspect of ['16:9','4:3','4:5','1:1','9:16']){
  const input={text,aspect,mood:'holiday',layout:{items:[{kind:'yarn'}]},url:'ignored',count:9};
  assert.deepEqual(printRequest(input),{prompt:text,transparent_background:true,count:1,resolution:'2k',aspect_ratio:aspect});
  assert.equal(printRequest(input,'Точный текст').prompt,'Точный текст')
 }
 for(const overrides of [{aspect:'3:4'},{text:' '},{text:2},{text:'я'.repeat(2501)}])
  assert.throws(()=>printRequest({text,aspect:'4:5',...overrides}));
 for(const invalid of ['',null,'\0',{},'я'.repeat(10001)])
  assert.throws(()=>printRequest({text,aspect:'1:1'},invalid));
});
async function lock(api,item,key){
 const r=await api('brief',item,key);
 assert.equal(r.status,200);
 const data=await r.json();
 assert.equal(data.seedPrompt,data.artBrief);
 item.prepared=data.artBrief;
 return data.artBrief
}
test('Print checks price, submits once and remembers the private result without sharing a theme',async t=>{
 const {api,login,a,b,state,stats,job}=setup(t),key=await login(a),other=await login(b);
 stats.price=40;
 const item={...job(),flow:'print',aspect:'16:9',mood:'holiday'};
 assert.equal((await (await api('quote',item,key)).json()).price,40);
 assert.equal(stats.paid,0);
 await lock(api,item,key);
 assert.equal((await api('generate',item,key)).status,202);
 assert.deepEqual(stats.payload,printRequest(item,expanded));
 assert.ok(stats.payload.prompt.includes(expanded));
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal((await api('result',item,other)).status,404);
 assert.equal((await api('result',item,key)).headers.get('content-type'),'image/png');
 const info=await (await api('status',{},key)).json();
 assert.equal(info.coverMode,'print');assert.equal(info.printMood,null);
 assert.equal(info.sceneCount,0);assert.equal(info.latestId,item.id);
 assert.equal(state.balance().remaining,4960);assert.equal(stats.paid,1);
});
test('Stale Muse clients, changed prices and insufficient funds never start a print',async t=>{
 const {api,login,a,state,stats,job}=setup(t),key=await login(a);
 stats.price=40;
 const item={...job(),aspect:'4:5',flow:'print',mood:'warm'};
 for(const flow of ['invent','ready','custom'])assert.equal((await api('generate',{...item,flow},key)).status,409);
 await lock(api,item,key);
 stats.price=41;
 assert.equal((await (await api('generate',item,key)).json()).price,41);
 stats.price=40;stats.certainty='variable';
 assert.equal((await api('generate',item,key)).status,409);
 stats.certainty='exact';
 assert.ok(state.reserve(crypto.randomUUID(),'team',4961));
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal(state.balance().remaining,39);assert.equal(stats.paid,0);
});
test('Legacy Muse covers remain downloadable, private and charged once',async t=>{
 assert.deepEqual(coverResult({all_terminal:false,results:[{identifier:'partial'}]}),{pending:true});
 assert.deepEqual(coverResult({all_terminal:true,steps:[{identifier:'ref'}]}),{failed:true});
 assert.deepEqual(coverResult({status:'failed',results:[{identifier:'partial'}]}),{failed:true});
 assert.equal(coverResult({all_terminal:true,results:[],outputs:{'output-1':{creations:[{identifier:'done'}]}}}).id,'done');
 const {api,login,a,b,state,job}=setup(t),key=await login(a),item=job();
 const member=state.one('SELECT member FROM sessions LIMIT 1').member;
 const other=await login(b);
 assert.ok(state.reserve(item.id,member,142));
 state.rows('UPDATE jobs SET remote=? WHERE id=?','x',item.id);
 state.rows('INSERT INTO covers (id,mode,estimate) VALUES(?,?,?)',item.id,'invent',71);
 let charged,polls=0;
 globalThis.fetch=async (url,opts)=>{
  if(url.startsWith('https://img.freepik.com/')){
   assert.equal(opts.headers,undefined);
   return new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}});
  }
  assert.ok(url.endsWith('/flows/runs/x'));
  return Response.json({data:{all_terminal:++polls>1,charged_credits:charged,outputs:[{url:'https://img.freepik.com/done.jpg'}]}});
 };
 assert.equal((await api('result',item,other)).status,404);
 assert.equal((await api('result',item,key)).status,202);
 assert.equal(state.balance().remaining,4858);
 assert.equal((await api('result',item,key)).headers.get('content-type'),'image/jpeg');
 assert.equal(state.balance().remaining,4929);assert.equal(state.balance().estimated,true);
 charged=62;
 assert.equal((await api('result',item,key)).status,200);
 charged=202;await api('result',item,key);
 assert.equal(state.balance().remaining,4938);assert.equal(state.balance().estimated,false);
});
test('Smart mask keeps protrusions and drops neighbours beyond the lasso, even across a row boundary',()=>{
 const env={};
 runInNewContext(script.slice(script.indexOf('function keepSelectedParts'),script.indexOf('async function findObject')),env);
 const rgba=new Uint8ClampedArray(4*6*4).fill(255),mask=new Uint8Array(24),inside=new Uint8Array(24);
 for(const i of [1,2,5,6,7,8,9,10,11,14,17,20])mask[i]=255;
 for(const i of [1,2,6,7,8])inside[i]=1;
 rgba[4*10+3]=0;
 assert.equal(env.keepSelectedParts(mask,rgba,6,4,inside),8);
 assert.deepEqual([...mask.keys()].filter(j=>mask[j]),[1,2,6,7,8,9,14,20]);
});
test('Removing residual white matte keeps tiny highlights and opaque images',()=>{
 const env={};
 runInNewContext(script.slice(script.indexOf('function cleanMatte'),script.indexOf('async function openPrint')),env);
 const data=new Uint8ClampedArray(100*100*4).fill(255);
 assert.equal(env.cleanMatte(data,100,100),0);
 data.fill(0);data.fill(255,0,500);data.fill(255,4000,4008);
 assert.equal(env.cleanMatte(data,100,100),125);
 assert.equal(data[3],0);assert.equal(data[4003],255);
});

test('Preview binds the exact result to a person, source and format, independent of theme',async t=>{
 const {api,a,b,login,job,stats}=setup(t),key=await login(a),other=await login(b);
 const item={...job(),flow:'print',aspect:'16:9',mood:'warm'};
 assert.equal((await api('generate',item,key)).status,409);
 const prepared=await lock(api,item,key);
 assert.equal(prepared,expanded);assert.equal(stats.paid,0);
 for(const [member,update] of [[other,{}],[key,{text:'Другая сцена'}],[key,{aspect:'1:1'}],[key,{prepared:'raw'}]])
  assert.equal((await api('generate',{...item,...update},member)).status,409);
 assert.equal((await api('generate',{...item,mood:'quiet'},key)).status,202);
 assert.equal(stats.paid,1);assert.equal(stats.improvements.length,1);
 assert.equal(stats.payload.prompt,prepared)
});
test('Enhancer quota errors stop before Seedream and do not silently retry or rewrite',async t=>{
 const {api,login,a,stats,job,state}=setup(t),key=await login(a);
 const item={...job(),text:'Красная варежка',aspect:'4:5',flow:'print'};
 stats.reject=429;
 assert.equal((await api('brief',item,key)).status,503);
 assert.equal(stats.improvements.length,1);assert.equal(stats.paid,0);assert.equal(state.balance().remaining,5000);
 stats.reject=null;
 await lock(api,item,key);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal(stats.improvements.length,2);assert.equal(stats.paid,1)
});
function mockEdit(t){
 const app=setup(t),{env}=app;
 let num=0,paid=0,puts=0,price=80,fail=false;
 const stage=(cookie,size=16)=>{
  const raw=new Uint8Array(55);
  raw.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);raw[19]=size;raw[23]=16;
  return worker.fetch(new Request(origin+'/api/stage',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'image/png'},body:raw}),env);
 };
 const regular=globalThis.fetch;
 let payload;
 globalThis.fetch=async (url,options)=>{
  url=String(url);
  const input=typeof options.body==='string'?JSON.parse(options.body):null;
  if(url.startsWith('https://storage.googleapis.com/')){
   assert.equal(options.method,'PUT');assert.equal(options.headers['x-magnific-api-key'],undefined);
   assert.equal(options.headers['Content-Type'],'image/png');puts++;return new Response('')
  }
  if(url.endsWith('/projects?visibility=private'))return Response.json({data:[{reference:'wrong',name:'Unrelated'},{type:'project_default',reference:'actual-id',name:'Personal'}]});
  if(url.endsWith('/uploads')){
   assert.equal(input.folder_reference,env.MAGNIFIC_FOLDER||'actual-id');
   num++;return Response.json({data:{uploads:[{path:'assets/'+num,upload_url:'https://storage.googleapis.com/assets/'+num,mime_type:'image/png'}]}})
  }
  if(url.endsWith('/uploads/finalize')){
   assert.equal(input.folder_reference,env.MAGNIFIC_FOLDER||'actual-id');
   assert.equal(input.visible,false);
   return Response.json({data:{results:[{path:input.uploads[0].path,creation_id:'file_'+num,status:'completed'}]}})
  }
  if(url.endsWith('/designs/result'))return Response.json({data:{
   design:{web_url:'https://www.magnific.com/app/design/result'},
   pages:[{width:1200,height:600,blocks:[{x:0,y:0,width:1200,height:600,creation_identifier:'back'},
    {x:100,y:100,children:[{x:0,y:20,width:400,height:120,creation_identifier:'front'}]},{visible:false,x:0,y:0,width:4,height:4,creation_identifier:'hidden'}]}]
  }});
  if(url.endsWith('?dry_run=true')){payload=input;return Response.json({data:{credits:price,certainty:'exact'}})}
  if(url.endsWith('/images/retouch')||url.endsWith('/designs/auto-layers')){
   assert.deepEqual(input,payload);paid++;
   if(fail)return new Response('',{status:422});
   return Response.json({data:[{creation_id:'result'}]},{status:202})
  }
  return regular(url,options)
 };
 return {...app,stage,info:()=>({paid,puts,price,payload}),price:n=>price=n,fail:()=>fail=true}
}
test('Individual accounts can upload without organization-only folder targeting, shared pools never switch projects',async t=>{
 const saved=globalThis.fetch;
 globalThis.fetch=async()=>new Response('');
 t.after(()=>{globalThis.fetch=saved});
 let scope='personal',count=0;
 const api=async(path,payload)=>{
  if(path==='/account')return Response.json({data:{credits:{scope}}});
  if(payload.folder_reference)return Response.json({code:'forbidden'},{status:403});
  count++;
  if(path==='/uploads')return Response.json({data:{uploads:[{mime_type:'image/png',upload_url:'https://storage.googleapis.com/test',path:'x'}]}});
  assert.equal(payload.visible,false);
  return Response.json({data:{results:[{path:'x',creation_id:'private_image'}]}})
 };
 assert.equal(await uploadPNG(api,new Blob(),'project'),'private_image');
 scope='shared_pool';
 await assert.rejects(uploadPNG(api,new Blob(),'project'),/403/);
 assert.equal(count,2)
});
test('Explicit upload destination is respected and unrelated private projects are never used',async t=>{
 const {a,login,stage,env,info}=mockEdit(t),key=await login(a);
 env.MAGNIFIC_FOLDER='chosen-rastr';
 assert.equal((await stage(key)).status,201);
 delete env.MAGNIFIC_FOLDER;
 const ordinary=globalThis.fetch;
 globalThis.fetch=(url,options)=>String(url).endsWith('/projects?visibility=private')?Response.json({data:[{name:'Elsewhere',reference:'other'}]}):ordinary(url,options);
 assert.equal((await stage(key)).status,502);
 assert.equal(info().puts,1);assert.equal(info().paid,0)
});
test('Only the author can edit with staged PNGs, a mask must match, duplicate retries are free',async t=>{
 const {api,a,b,login,job,state,stage,info,price}=mockEdit(t),key=await login(a),other=await login(b);
 assert.equal((await stage('')).status,401);
 const image=(await (await stage(key)).json()).handle,mask=(await (await stage(key)).json()).handle;
 const item={...job(),image,mask,flow:'retouch',text:'Красная варежка',price:80};
 assert.equal((await api('generate',item,other)).status,400);
 assert.equal((await api('generate',{...item,mask:(await (await stage(key,15)).json()).handle},key)).status,400);
 assert.equal(info().puts,3);
 price(83);
 assert.equal((await api('generate',item,key)).status,409);assert.equal(info().paid,0);
 price(80);
 const parallel=await Promise.all([api('generate',item,key),api('generate',item,key)]);
 assert.deepEqual(parallel.map(r=>r.status).sort(),[202,409]);
 assert.equal(info().payload.edit_type,'precise');assert.equal(info().payload.mask_creation_id,'file_2');
 assert.equal(info().payload.creation_id,'file_1');assert.match(info().payload.prompt,/варежка/);
 assert.equal((await api('result',item,other)).status,404);
 assert.equal((await api('result',item,key)).status,200);assert.equal(info().paid,1);
 assert.equal((await (await api('status',{},key)).json()).editMode,'retouch');
 assert.equal(state.balance().remaining,4920)
});
test('Auto Layers returns ordered private blocks and protects the monthly budget',async t=>{
 const {api,a,b,login,job,state,stage,info,price}=mockEdit(t),key=await login(a),other=await login(b);
 const image=(await (await stage(key)).json()).handle;
 const item={...job(),image,price:260,flow:'layers',num_layers:10};
 price(260);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(info().payload.num_layers,4);assert.equal(info().payload.separate_texts,false);
 const manifest=await (await api('result',item,key)).json();
 assert.equal(manifest.parts.length,2);assert.equal(manifest.parts[1].x,.25);assert.equal(manifest.parts[1].y,.3);
 assert.equal(manifest.parts[0].id,undefined);
 const part={id:item.id,index:1};
 assert.equal((await api('part',part,other)).status,404);
 assert.equal((await api('part',{...part,index:2},key)).status,404);
 assert.equal((await api('part',part,key)).headers.get('content-type'),'image/png');
 assert.equal(state.balance().remaining,4740);
 state.reserve(crypto.randomUUID(),'team',4700);
 assert.equal((await api('generate',{...item,id:crypto.randomUUID()},key)).status,409);
 assert.equal(info().paid,1)
});
test('Rejected edit releases the reservation and removes incomplete edit metadata',async t=>{
 const {api,a,login,job,state,stage,price,fail}=mockEdit(t),key=await login(a);
 const image=(await (await stage(key)).json()).handle;
 price(260);fail();
 assert.equal((await api('generate',{...job(),image,price:260,flow:'layers'},key)).status,502);
 assert.equal(state.balance().remaining,5000);assert.equal(state.rows('SELECT * FROM edits').length,0)
});
test('Public editor, denied API without login, revocation and logout',async t=>{
 const {api,login,env,a,b,stats,job}=setup(t);
 assert.equal((await api('generate',job())).status,401);
 assert.equal((await api('login',{code:a},'','https://other.invalid')).status,403);
 assert.equal((await api('login',{code:'bad'})).status,401);
 const r=await api('login',{code:a}),cookie=r.headers.get('set-cookie');
 assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
 assert.equal(JSON.stringify(await r.json()).includes(env.MAGNIFIC_API_KEY),false);
 env.TEAM_CODES=b;
 assert.equal((await api('generate',job(),cookie)).status,401);
 const k=await login(b);
 await api('logout',{},k);
 assert.equal((await api('generate',job(),k)).status,401);
 env.MAGNIFIC_API_KEY='';
 assert.equal((await (await api('status')).json()).enabled,false);
 assert.equal(stats.paid,0);
});
test('Shared 5,000, two people, 201 simultaneous requests and one monthly cap',async t=>{
 const {api,login,a,b,stats,job,state}=setup(t),keys=await Promise.all([login(a),login(b)]);
 const data=await Promise.all(Array.from({length:201},(_,i)=>api('generate',job(),keys[i%2])));
 assert.equal(data.filter(r=>r.status===202).length,200);
 assert.equal(data.filter(r=>r.status===409).length,1);
 assert.equal(stats.paid,200);assert.equal(state.balance().remaining,0);
 assert.equal((await api('generate',job(),keys[0])).status,409);
 assert.equal(stats.paid,200)
});
test('A 40-credit sheet, duplicate prevention, private result and free recheck',async t=>{
 const {api,login,a,b,stats,job,state}=setup(t),key=await login(a);
 stats.price=40;
 const item={...job(),quality:'medium',webhook_url:'https://other.invalid'};
 const quote=await (await api('quote',item,key)).json();
 assert.equal(quote.price,40);assert.equal(stats.paid,0);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal(state.balance().remaining,4960);
 assert.equal((await api('result',item,await login(b))).status,404);
 for(let i=0;i<2;i++)assert.equal((await api('result',item,key)).headers.get('content-type'),'image/png');
 assert.equal(stats.paid,1);
});
test('Restore the last paid sheet after signing back in, only with the original code',async t=>{
 const {api,login,a,b,stats,job}=setup(t),key=await login(a),item=job();
 assert.equal((await api('generate',item,key)).status,202);
 await api('logout',{},key);
 const again=await login(a),other=await login(b);
 assert.equal((await (await api('status',{},other)).json()).latestId,null);
 assert.equal((await api('result',item,other)).status,404);
 const snapshot=await (await api('status',{},again)).json();
 assert.equal(snapshot.latestId,item.id);
 assert.equal(snapshot.remaining,4975);
 assert.equal((await (await api('quote',item,again)).json()).latestId,item.id);
 assert.equal((await api('result',{id:snapshot.latestId},again)).status,200);
 assert.equal(stats.paid,1);
});
test('Magnific CDN and updated file links work without forwarding private headers',async t=>{
 const {api,login,a,job,env}=setup(t),key=await login(a),item=job();
 await api('generate',item,key);
 const target='https://pikaso.cdnpk.net/private/production/test.png?token=abcdef';
 const png=Uint8Array.of(137,80,78,71,13,10,26,10,1,2);
 let calls=0;
 for(const kind of ['json','redirect','metadata','nested','binary','reissue']){
  globalThis.fetch=async (url,options)=>{
   if(url.startsWith('https://api.magnific.com/v2/creations/')){
    assert.equal(options.headers['x-magnific-api-key'],env.MAGNIFIC_API_KEY);
    if(!url.endsWith('/download'))return Response.json({data:{status:'completed',url:target}});
    if(kind==='redirect')return new Response(null,{status:302,headers:{Location:target}});
    if(kind==='metadata')return Response.json({data:{}});
    if(kind==='nested')return Response.json({data:{files:[{url:target}]}});
    if(kind==='reissue')return Response.json({data:{url:target+'0'}});
    return Response.json({data:{download_url:target}});
   }
   if(options.headers||options.redirect!=='manual')throw Error('unsafe request');
   if(kind==='reissue'&&url===target+'0')return new Response(null,{status:403});
   assert.equal(url,target);calls++;
   return new Response(png,{headers:{'content-type':kind==='binary'?'application/octet-stream':'image/png'}});
  };
  const file=await api('result',item,key);
  assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'image/png');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()),png);
 }
 assert.equal(calls,6);
});
test('An external or non-HTTPS file or redirect is not followed; oversized files are rejected',async t=>{
 const {api,login,a,job}=setup(t),key=await login(a),item=job();
 await api('generate',item,key);
 const start='https://pikaso.cdnpk.net/public/test';
 for(const target of ['http://pikaso.cdnpk.net/file','https://other.cdnpk.net/file','https://pikaso.cdnpk.net.example.org/file','https://user@pikaso.cdnpk.net/file','https://pikaso.cdnpk.net:9443/file','https://example.com','oversized']){
  const calls=[];
  globalThis.fetch=async (url,options)=>{
   if(url.endsWith('/download'))return Response.json({data:{url:start}});
   if(url.startsWith('https://api.magnific.com/v2/creations/'))return Response.json({data:{status:'completed'}});
   calls.push(url);
   if(target==='oversized')return new Response('png',{headers:{'content-type':'image/png','content-length':'18000001'}});
   return new Response(null,{status:302,headers:{Location:target}});
  };
  assert.equal((await api('result',item,key)).status,502);
  assert.deepEqual(calls,[start]);
 }
});
test('Changed prices, unpriced jobs, wrong month and invalid parameters do not spend',async t=>{
 const {api,login,a,stats,job}=setup(t),key=await login(a);
 for(const body of [{...job(),price:1},{...job(),count:8},{...job(),month:'2001-02'},{...job(),quality:'ultra'}])
  assert.ok((await api('generate',body,key)).status>=400);
 stats.certainty='variable';
 assert.equal((await api('generate',job(),key)).status,409);assert.equal(stats.paid,0)
});
test('Rejected request releases funds, uncertain outcome keeps reservation',async t=>{
 const {api,login,a,stats,job,state}=setup(t),key=await login(a);
 stats.status=422;await api('generate',job(),key);assert.equal(state.balance().remaining,5000);
 stats.status=0;await api('generate',job(),key);assert.equal(state.balance().remaining,4975)
});
test('Price errors are actionable without revealing credentials or reserving funds',async t=>{
 const {api,login,a,state,env,job}=setup(t),cookie=await login(a);
 for(const [status,reason,pattern] of [[400,'validation',/aspect_ratio/],[401,'bad key',/Ключ API/],[403,'plan',/Тариф/],[403,'IP address',/IP-/],[422,'not allowed',/aspect_ratio/],[429,'quota',/Слишком/],[503,'retry',/Повторите/]]){
  let paid=0;
  globalThis.fetch=async (url,options)=>{
   if(!url.endsWith('?dry_run=true')&&!(url==='https://api.magnific.com/v2/account'&&options.method==='GET'))paid++;
   return Response.json({message:reason+' '+env.MAGNIFIC_API_KEY,invalid_params:[{field:'body.aspect_ratio'},{field:a}]},{status});
  };
  for(const action of ['quote','generate']){
   const r=await api(action,job(),cookie);
   assert.equal(r.status,502);
   const {error}=await r.json();
   assert.ok(error.includes('('+status+')'));assert.match(error,pattern);
   assert.ok(!error.includes(env.MAGNIFIC_API_KEY)&&!error.includes(a));
  }
  assert.equal(paid,0);assert.equal(state.balance().remaining,5000);
 }
});
test('A malformed service credential stays local, including masked values and team codes',async t=>{
 const {api,login,a,state,env,job}=setup(t),cookie=await login(a);
 let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('unexpected network')};
 for(const bad of ['test****123','test••••123','test…123','test...123','nen_'+crypto.randomUUID(),'Bearer token','two\nlines']){
  env.MAGNIFIC_API_KEY=bad;
  const res=await api('quote',job(),cookie);
  assert.equal(res.status,502);assert.ok(!(await res.text()).includes(bad));
 }
 assert.equal(calls,0);assert.equal(state.balance().remaining,5000);
});
test('A failed quote only reads account status once without exposing the response',async t=>{
 const {api,login,a,env,job,state}=setup(t),cookie=await login(a);
 const original=env.MAGNIFIC_API_KEY;
 env.MAGNIFIC_API_KEY='MAGNIFIC_API_KEY="'+original+'"';
 const calls=[];
 globalThis.fetch=async (url,opts)=>{
  calls.push(opts.method+' '+url);
  assert.equal(opts.headers['x-magnific-api-key'],original);
  assert.equal(opts.redirect,'manual');
  if(opts.method==='GET')return Response.json({sensitive:original});
  return Response.json({code:'unauthenticated',message:original},{status:401});
 };
 for(const method of ['quote','generate']){
  const {error}=await (await api(method,job(),cookie)).json();
  assert.match(error,/принят для аккаунта/);assert.ok(!error.includes(original));
 }
 const dry='POST https://api.magnific.com/v2/images/generate/seedream-5-5?dry_run=true';
 assert.deepEqual(calls,[dry,'GET https://api.magnific.com/v2/account',dry]);
 assert.equal(state.balance().remaining,5000);
});
test('Budget renews at midnight in Moscow',t=>{
 assert.equal(period(Date.parse('2026-12-31T20:59:59Z')),'2026-12');
 assert.equal(period(Date.parse('2026-12-31T21:00:00Z')),'2027-01');
 const {state}=setup(t);
 state.rows('INSERT INTO jobs VALUES(?,?,?,?,?,?)','old','old','2000-01',5000,null,0);
 assert.equal(state.balance().remaining,5000)
});

const idea={scene:'Вместо звонка ребёнок изо всех сил дует в трубу.',objects:['Малыш дует в трубу вправо','Взрослый прячется под подушкой']};
test('Idea previews are private, rate limited and never call Magnific',async t=>{
 const {api,login,a,env,stats,state}=setup(t),key=await login(a);
 let calls=0;
 env.AI={run:async(model,args)=>{
  calls++;
  assert.ok(!JSON.stringify(args).includes(a)&&!JSON.stringify(args).includes(env.MAGNIFIC_API_KEY));
  assert.deepEqual(JSON.parse(args.messages[1].content),{topic:draft.text});
  return {choices:[{message:{content:JSON.stringify({ideas:[idea,idea]})}}]}
 }};
 const topic={...draft,count:2};
 assert.equal((await api('ideas',topic)).status,401);
 assert.equal((await api('ideas',{...topic,count:1},key)).status,400);
 assert.deepEqual(await (await api('ideas',topic,key)).json(),{ideas:[idea]});
 assert.equal((await api('ideas',topic,key)).status,429);
 assert.equal(calls,1);assert.equal(stats.payload,undefined);assert.equal(state.balance().remaining,5000);
});
test('Respect the chosen cutouts and keep billable parameters fixed',async t=>{
 const {api,login,a,stats,job}=setup(t),key=await login(a);
 const item={...job(),count:2,idea:{...idea,count:50,quality:'medium'}};
 assert.equal((await api('generate',{...item,count:3},key)).status,400);
 assert.equal((await api('generate',{...item,idea:{...idea,objects:[{},'a']}},key)).status,400);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(stats.paid,1);
 assert.equal(stats.payload.resolution,'1.5k');assert.equal(stats.payload.aspect_ratio,'16:9');
 for(const part of [idea.scene,...idea.objects])assert.ok(stats.payload.prompt.includes(part));
 assert.ok(!stats.payload.prompt.includes(item.text));
 assert.ok(imageRequest({...item,count:1}).prompt.includes(item.text));
 assert.throws(()=>parseIdeas({ideas:[idea]},3));
 assert.deepEqual(parseIdeas({response:JSON.stringify({ideas:[idea]})},2),[idea]);
});
test('A price change returns a new label without starting a job',async t=>{
 const {api,login,a,stats,job}=setup(t),key=await login(a),item=job();
 stats.price=31;
 const r=await api('generate',item,key);
 assert.equal(r.status,409);assert.equal((await r.json()).price,31);assert.equal(stats.paid,0);
});

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const script=html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
function outlineMask(){
 const env={clamp:(v,a,b)=>Math.max(a,Math.min(v,b))};
 runInNewContext(script.slice(script.indexOf('function distances('),script.indexOf('function raster(')),env);
 return env.photoRim
}
test('Photo outline keeps its specified width on straight edges and fades smoothly',()=>{
 const mask=outlineMask(),w=184,h=160,p=new Uint8ClampedArray(4*w*h);
 for(let y=0;y<h;y++)for(let x=65;x<155;x++)p[4*(y*w+x)+3]=255;
 for(const r of [1,6,16,30]){
  const a=mask(p,w,h,r),edge=80*w+65-r;
  assert.ok(a[edge-2]<.01&&a[edge-1]>0&&a[edge-1]<.5&&a[edge]>.5&&a[edge+1]>.99);
  assert.equal(a[80*w+94],1);
 }
});
test('Hair flyaways and translucent fringe do not grow bumps or change source pixels',()=>{
 const mask=outlineMask(),w=120,h=100,p=new Uint8ClampedArray(4*w*h);
 for(let y=42;y<93;y++)for(let x=8;x<110;x++)p[4*(y*w+x)+3]=255;
 for(let y=35;y<42;y++)p[4*(y*w+58)+3]=215;
 p[4*(24*w+40)+3]=125;
 const original=p.slice(),a=mask(p,w,h,6);
 assert.deepEqual(p,original);
 assert.equal(a[24*w+40],0);
 const top=x=>{for(let y=0;y<h;y++)if(a[y*w+x]>.5)return y;return h};
 assert.ok(Math.abs(top(58)-top(38))<=1);
 assert.equal(top(38),36)
});
test('A small thin cutout without an opaque core still has a visible outline',()=>{
 const mask=outlineMask(),w=96,h=64,p=new Uint8ClampedArray(4*w*h);
 for(let x=20;x<76;x++)p[4*(32*w+x)+3]=255;
 const a=mask(p,w,h,6);
 assert.equal(a[32*w+45],1);
 assert.ok(a[29*w+45]>.5);
 assert.equal(a[15*w+45],0)
});
test('Improve Prompt sends only the original Russian request, then polls the same v1 task',async()=>{
 const text='Две большие цифры тройки грызут дневник',calls=[];
 const out='Две крупные цифры «3» зубами рвут обложку школьного дневника.';
 const responses=[{task_id:'first',status:'CREATED',generated:[]},503,{task_id:'first',status:'IN_PROGRESS'},{task_id:'first',status:'COMPLETED',generated:[out]}];
 const result=await improvePrompt(async(path,body)=>{
  calls.push({path,body});
  const data=responses.shift();
  return data===503?new Response('',{status:503}):Response.json({data})
 },text,async()=>{});
 assert.equal(result,out);
 assert.deepEqual(calls[0],{path:'/v1/ai/improve-prompt',body:{prompt:text,type:'image',language:'ru'}});
 assert.equal(calls.length,4);
 for(const r of calls.slice(1))assert.deepEqual(r,{path:improvePath+'/first',body:undefined})
});
test('Empty, suspicious, failed, or unrelated tasks never become image prompts',async()=>{
 for(const final of [{status:'FAILED'},{task_id:'wrong'},{generated:[]},{generated:['https://example.org/x']},{generated:null},{status:'CREATED'}]){
  let posts=0;
  await assert.rejects(()=>improvePrompt(async(path,body)=>{
   if(body)posts++;
   return Response.json({data:body?{task_id:'a',status:'CREATED'}:{task_id:'a',status:'COMPLETED',generated:['test'],...final}})
  },'книга',async()=>{}));
  assert.equal(posts,1)
 }
});
test('The exact edited prompt replaces the whole returned description without another improvement',async t=>{
 const {api,login,a,job,stats}=setup(t),key=await login(a);
 const item={...job(),text:'две тройки грызут дневник',flow:'print',aspect:'16:9',mood:'school',layout:{items:[{kind:'клубок'}]}};
 await lock(api,item,key);
 const edited='Цифры «3» с зубами грызут обложку.\n\nБез людей.  '+('я'.repeat(8100));
 await lock(api,Object.assign(item,{edited}),key);
 delete item.edited;
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(stats.payload.prompt,edited);assert.equal(stats.improvements.length,1);assert.equal(stats.paid,1)
});
test('Placement respects alpha, keeps decorations, and never stretches the subject',()=>{
 const env={col:x=>x,clamp:(v,a,b)=>Math.max(a,Math.min(v,b))};
 runInNewContext(script.slice(script.indexOf('function printPlan('),script.indexOf('function coverPayload(')),env);
 const dot=x=>({kind:'ellipse',x,y:.28,w:.25,h:.4,color:'#cc1111',decoration:true});
 const shapes=[dot(.12),{...dot(.75),hidden:true}];
 const plan=env.printPlan({styled:true,variant:4,tone:2,bg:'#444444',layers:[{kind:'photo'},...shapes]});
 assert.equal(plan.shapes.length,2);assert.equal(plan.shapes[0],shapes[0]);assert.equal(plan.tone,2);
 const left=env.sceneLayout(plan),right=env.sceneLayout({...plan,shapes:[dot(.88)]});
 assert.equal(left.items.length,1);assert.ok(left.x>.5&&right.x<.5);
 const width=160,height=90,data=new Uint8ClampedArray(width*height*4);
 for(let y=4;y<87;y++)for(let x=45;x<110;x++)data[(y*width+x)*4+3]=255;
 const frame={data,width,height},p=env.placeScene(frame,1200,630,left,12);
 assert.ok(p.x>env.placeScene(frame,1200,630,right,12).x);
 for(const [w,h] of [[1200,630],[1080,1920],[1080,1080],[1080,1350]]){
  const pose=env.placeScene(frame,w,h,left,12),k=pose.h*h/height;
  assert.ok(pose.y*h+(4-height/2)*k>=11.99&&pose.y*h+(87-height/2)*k<=h-11.99);
  assert.ok(pose.x*w+(45-width/2)*k>=11.99&&pose.x*w+(110-width/2)*k<=w-11.99)
 }
});
test('A source touching the left edge does not pin the subject on top of a left-side accent',()=>{
 const env={col:x=>x,clamp:(v,a,b)=>Math.max(a,Math.min(v,b))};
 runInNewContext(script.slice(script.indexOf('function printPlan('),script.indexOf('function coverPayload(')),env);
 const layout=env.sceneLayout({bg:'#ffdddd',shapes:[{kind:'ellipse',color:'#872376',x:.17,y:.29,w:.315,h:.6}]});
 const width=160,height=90,data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<105;x++)data[(y*width+x)*4+3]=255;
 const p=env.placeScene({width,height,data},1200,630,layout,12);
 assert.ok(p.x*1200-p.h*630/height*width/2>350);
 assert.equal(p.h,1);
});
test('Editor compiles and its standalone prompt matches the server',()=>{
 new Script(script);
 assert.ok(script.includes(printRequest.toString()));
 assert.ok(script.includes(imageRequest.toString()));
 assert.doesNotMatch(script,/Стоимость генерации|Перед запуском покажем цену|askTeam|api\('quote'/);
});
function editor(){
 const nodes={},$=id=>nodes[id]??={lastChild:{},replaceChildren(){},focus(){},setSelectionRange(){},classList:{add(){}},setAttribute(){}};
 $('quality').value='low';$('count').value='2';$('topic').value='Ранние подъёмы';
 const calls=[],panels=[],messages=[],runs=[];
 const state={connected:true,enabled:true,month:period(),remaining:5000,limit:5000};
 const app={$,crypto,AbortController,DOMException,Blob,state,doc:{layers:[]},job:null,scheduleDraft(){},
  el:()=>({}),active:()=>null,document:{querySelectorAll:()=>[]},btn:()=>({}),
  notice:msg=>messages.push(msg),modal:title=>{panels.push(title);return {append(){}}},
  FileReader:class{readAsDataURL(){this.result='image';this.onload()}},
  sceneAspect:()=> '16:9',composeScene:(...args)=>runs.push(args),trim:async()=>'',layer:()=>({}),limitSize(){},insert(){},
  remember(){},swap(){},refresh(){},
  fetch:async(url,{body,signal})=>{
   const action=url.slice(5);calls.push({action,...JSON.parse(body)});
   if(action==='ideas')return app.planner(signal);
   const req=JSON.parse(body);
   if(action==='brief'){
    const prepared=req.edited??('Готовый текст — '+req.text);
    return app.brief?app.brief(req,signal):Response.json({artBrief:prepared,seedPrompt:prepared})
   }
   if(action==='generate')return Response.json({...state,artBrief:req.prepared,seedPrompt:req.prepared},{status:202});
   if(action==='result')return new Response('png',{headers:{'content-type':'image/png'}});
   throw Error(action);
  },planner:()=>Response.json({ideas:[idea,{...idea,scene:'Второй образ'}]})
 };
 const part=(from,to)=>script.slice(script.indexOf(from),script.indexOf(to,script.indexOf(from)+1));
 runInNewContext(part('let proof=', 'async function checkTeam')+
  'async function checkTeam(){}\n'+part('function startTeam','async function previewRecovered')+
  part('async function generate(', 'function applyPlan(')+
  "team=state;cost();this.change=cost;this.go=action=>generate(action,$('topic').value);",app);
 return {app,calls,$,panels,messages,runs}
}
test('One click plans and creates once, even on a double click. Rechecking does not pay again',async()=>{
 const {app,calls,$,panels,runs}=editor();
 assert.match($('generate').lastChild.textContent,/25 кр/);
 await Promise.all([app.go('scene'),app.go('scene')]);
 assert.deepEqual(calls.map(r=>r.action),['ideas','generate','result']);
 assert.deepEqual(calls[1].idea,idea);assert.equal(calls[1].price,25);
 assert.equal(runs[0][3].scene,idea.scene);
 await app.runTeam({id:calls[1].id,project:app.doc,action:'scene',payload:calls[1]},true);
 assert.equal(calls.at(-1).action,'result');assert.equal(calls.length,4);assert.deepEqual(panels,[]);
});
test('Preview is free. Navigation, 2K, add, replace and resetting on a new topic work',async()=>{
 const {app,calls,$,panels}=editor();
 await $('think').onclick();$('nextIdea').onclick();
 assert.deepEqual(calls.map(r=>r.action),['ideas']);
 $('quality').value='medium';app.change();
 assert.match($('replaceTeam').lastChild.textContent,/40 кр/);
 await app.go('scene');
 assert.equal(calls[1].idea.scene,'Второй образ');assert.equal(calls[1].price,40);
 $('topic').value='Что делать с выходными';app.change();assert.equal($('choice').hidden,true);
 const target={};app.doc.layers.push(target);app.active=()=>target;
 for(const action of ['add','replace']){
  await app.go(action);
  assert.equal(calls.at(-2).count,1);assert.equal(calls.at(-2).idea,undefined)
 }
 assert.deepEqual(calls.map(r=>r.action),['ideas','generate','result','generate','result','generate','result']);
 assert.deepEqual(panels,[]);
});
test('Cancelling while the planner is working prevents paid submission',async()=>{
 const {app,calls,$,panels,messages}=editor();
 app.planner=signal=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
 const work=app.go('scene');$('cancel').onclick();await work;
 assert.deepEqual(calls.map(r=>r.action),['ideas']);assert.deepEqual(panels,[]);
 assert.match(messages[0],/не потрачены/);
});

test('Keep the headline object in the actual layers when the model also proposes tangents',()=>{
 const onTopic={scene:'Кеды на шее у мамы.',objects:['Мама с кедами на шее','Чистая школьная доска']};
 const data={anchor:'кеды',ideas:[idea,onTopic]};
 assert.deepEqual(parseIdeas(data,2,'Кто помнит про кеды?'),[onTopic]);
 assert.deepEqual(parseIdeas(data,2,'Ранний подъём'),[idea,onTopic]);
});
test('Retry only the free planning step once after a malformed preview, and respect quota errors',async t=>{
 const {api,login,a,b,env,stats}=setup(t);
 let calls=0;
 env.AI={run:async()=>++calls===1?{response:'{'}:{ideas:[idea]}};
 const body={text:'Семейный выходной',count:2};
 assert.deepEqual(await (await api('ideas',body,await login(a))).json(),{ideas:[idea]});
 assert.equal(calls,2);
 env.AI.run=async()=>{calls++;throw Object.assign(Error('quota'),{status:429})};
 assert.equal((await api('ideas',body,await login(b))).status,503);
 assert.equal(calls,3);assert.equal(stats.payload,undefined);
});

test('Direct scene mode skips planning and submits the actual description only once',async()=>{
 const {app,calls,$}=editor();
 $('ownScene').checked=true;
 await app.go('scene');
 assert.deepEqual(calls.map(c=>c.action),['generate','result']);
 assert.equal(calls[0].direct,true);
 const payload=imageRequest({...calls[0],aspect:'9:16'});
 assert.equal(payload.aspect_ratio,'9:16');
 assert.match(payload.prompt,/Ранние подъёмы/);
 assert.doesNotMatch(payload.prompt,/LEFT cell|invisible equal-width|transparent vertical gaps/);
});
function engine(){
 const env={doc:{w:1200,h:630},clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),rad:x=>x*Math.PI/180};
 runInNewContext(script.slice(script.indexOf('function motif('),script.indexOf('function planSheet(')),env);
 return env;
}
function patchPixels(p,w,left,top,width,height,r,g,b){
 for(let y=top;y<top+height;y++)for(let x=left;x<left+width;x++)p.set([r,g,b,255],4*(y*w+x));
}
test('A standalone cutout uses its own silhouette but a multi-subject scene and an opaque rotated picture still need selection',()=>{
 const env=engine(),px=new Uint8ClampedArray(80*80*4);
 env.newCanvas=()=>({getContext:()=>({drawImage(){},getImageData(){return {data:px}}})});
 const l={name:'Будильник',angle:-14},scene={parts:[{l,im:{}}],single:true};
 patchPixels(px,80,10,5,60,70,130,130,130);
 assert.equal(env.singleCutout(scene),true);
 assert.equal(env.singleCutout({...scene,single:false}),false);
 l.name='Фотосцена';assert.equal(env.singleCutout(scene),false);
 l.name='Фотография';patchPixels(px,80,0,0,80,80,255,255,255);
 assert.equal(env.singleCutout(scene),false)
});
test('Single-click segmentation prefers the object over a tiny detail and offers a distinct alternative',async()=>{
 const worker=readFileSync(new URL('../public/object-mask.js',import.meta.url),'utf8');
 const n=10000,ms=new Uint8Array(3*n);let output;
 for(let mask=0;mask<3;mask++){
  const radius=mask===0?2:24;
  for(let y=50-radius;y<=50+radius;y++)for(let x=50-radius;x<=50+radius;x++)ms[n*mask+y*100+x]=1;
 }
 const processor=async()=>({reshaped_input_sizes:[[100,100]]});
 processor.post_process_masks=async()=>[{data:ms}];
 const mock={lib:{RawImage:class{},Tensor:class{}},processor,model:async()=>({iou_scores:{data:[.97,.83,.8]}})};
 const env={self:{postMessage:r=>output=r},mock};
 runInNewContext(worker+'\nready=Promise.resolve(mock)',env);
 await env.self.onmessage({data:{w:100,h:100,point:[50,50],click:true,inside:new Uint8Array(n).fill(1)}});
 assert.equal(output.choices.length,2);
 assert.equal(output.data[3030],255);assert.equal(output.choices[1][3030],0);
 assert.equal(output.choices[1][5050],255)
});
test('Two silhouettes above each other keep their scale, offsets and overlapping X ranges',()=>{
 const {segmentScene,sceneFrame}=engine(),p=new Uint8ClampedArray(100*100*4);
 patchPixels(p,100,10,5,80,40,120,120,120);patchPixels(p,100,20,60,40,20,240,40,40);
 const {boxes,labels}=segmentScene(p,100,100,2);
 assert.equal(boxes.length,2);
 assert.equal(labels.filter(x=>x).length,4000);
 const [a,b]=sceneFrame(1200,630,boxes);
 assert.equal(a.h/b.h,2);assert.ok(b.y>a.y&&b.x<a.x);
 assert.ok(Math.abs((b.y-a.y)/a.h-45/40)<.00001);
});
test('Touching red prop separates from a monochrome hand with no double allocation',()=>{
 const {segmentScene}=engine(),p=new Uint8ClampedArray(100*100*4);
 patchPixels(p,100,10,10,40,60,80,80,80);patchPixels(p,100,50,45,33,22,222,22,24);
 const {boxes,labels}=segmentScene(p,100,100,2);
 assert.equal(boxes.length,2);assert.equal(boxes[1].pixels,33*22);
 assert.equal(labels.filter(x=>x).length,40*60+33*22);
 assert.equal(boxes[0].x1,49);assert.equal(boxes[1].x0,50);
});
test('An inseparable pose stays intact, and a flat white matte can be removed',()=>{
 const {segmentScene}=engine(),p=new Uint8ClampedArray(40000);
 p.fill(255);patchPixels(p,100,20,20,60,60,52,52,52);
 const {boxes,labels}=segmentScene(p,100,100,3);
 assert.equal(boxes.length,1);assert.equal(labels[0],0);assert.equal(boxes[0].pixels,3600)
});
test('Seasonal and sensitive treatments differ, and a manual cut respects rotation and flip',()=>{
 const {artDirection,placeCut}=engine(),focus={x:.62,y:.7};
 const holiday=artDirection('Новый год',0,focus,1200,630),quiet=artDirection('Смерть близкого',0,focus,1200,630);
 assert.notEqual(holiday.bg,quiet.bg);
 assert.ok(holiday.shapes.some(s=>s.motif==='bauble'));assert.ok(artDirection('Новый год',2,focus,1200,630).shapes.some(s=>s.motif==='snow'));assert.ok(!quiet.shapes.some(s=>s.motif==='snow'));
 const cut=placeCut({x:.5,y:.5,h:.8,angle:90,flip:true},{x0:0,y0:0,x1:49,y1:99},100,100);
 assert.ok(Math.abs(cut.y-.7)<1e-8);assert.ok(Math.abs(cut.x-.5)<1e-8)
});
test('Recovery distinguishes a composed scene from an old sheet or a standalone cutout',async t=>{
 const {api,job,login,a,state}=setup(t),cookie=await login(a),item=job();
 assert.equal((await api('generate',item,cookie)).status,202);
 assert.equal((await (await api('status',{},cookie)).json()).sceneCount,3);
 state.rows('DELETE FROM scenes');
 assert.equal((await (await api('status',{},cookie)).json()).sceneCount,0);
 assert.equal((await (await api('generate',{...job(),count:1},cookie)).json()).sceneCount,0)
});

test('Black stitches inside a saturated prop do not remain on the actor layer',()=>{
 const {segmentScene}=engine(),p=new Uint8ClampedArray(40000);
 patchPixels(p,100,10,5,45,77,190,190,190);
 patchPixels(p,100,55,30,40,50,245,21,32);
 patchPixels(p,100,59,45,26,10,6,6,6);
 const {boxes,labels}=segmentScene(p,100,100,2);
 assert.equal(boxes[0].x1,54);assert.equal(boxes[1].pixels,2000);
 assert.equal(labels[50*100+61],2);
});
test('Reframe a low prop behind a leaning figure only when downward attention is part of the brief',()=>{
 const {arrangeScene}=engine();
 const boxes=[{x0:10,x1:680,y0:14,y1:464,bright:0,pixels:500,lean:-.22},{x0:437,x1:1000,y0:336,y1:561,bright:200,pixels:300}];
 const down=arrangeScene([],boxes,'Ребёнок сидит на полу и рассматривает варежку',null,false);
 assert.equal(down.photos[1].flip,true);assert.ok(down.photos[1].x<down.photos[0].x);
 const other=arrangeScene([],boxes,'Ребёнок спешит на прогулку',null,false);
 assert.ok(!other.photos[1].flip);assert.ok(other.photos[1].x>other.photos[0].x);
});

test('A flat opaque field clears from outside, and never sweeps interior whites or a uniform subject',()=>{
 const env={};
 runInNewContext(script.slice(script.indexOf('function clearField('),script.indexOf('async function croppedFrame(')),env);
 const data=new Uint8ClampedArray(16*16*4).fill(255);
 assert.equal(env.clearField(data,16,16),0);
 for(let y=3;y<=12;y++)for(let x=3;x<=12;x++){
  if(y===3||y===12||x===3||x===12)data.set([10,30,70,255],(y*16+x)*4)
 }
 assert.equal(env.clearField(data,16,16),156);
 assert.equal(data[3],0);
 assert.equal(data[(5*16+5)*4+3],255);
 assert.deepEqual({...env.frameBounds(data,16,16)},{x0:3,x1:12,y0:3,y1:12,empty:156});
 assert.equal(env.clearField(data,16,16,15,5*16+5),64);
 assert.equal(data[(3*16+4)*4+3],255)
});
test('Busy borders need manual input. Selecting one patch does not touch the next row or a detached part',()=>{
 const env={};
 runInNewContext(script.slice(script.indexOf('function clearField('),script.indexOf('async function croppedFrame(')),env);
 const data=new Uint8ClampedArray(12*12*4);
 for(let i=0;i<144;i++)data.set([i%2*180,Math.floor(i/12)%2*90,80,255],4*i);
 data.set([255,30,20,255,255,30,20,255],4*11);
 assert.equal(env.clearField(data,12,12),0);
 assert.equal(env.clearField(data,12,12,8,11),1);
 assert.equal(data[12*4+3],255)
});
test('The same request path adds a single cutout or a whole action and preserves all previous edits through undo and recovery',async()=>{
 const {app,calls,$,panels}=editor();
 const old={kind:'motif',decoration:true,name:'Точки',motif:'dots',x:.5,y:.5,w:1,h:1,angle:0,color:'#123456'};
 const doc={w:1200,h:630,flow:'print',topic:'',bg:'#ffaec6',grain:15,screen:false,amount:30,layers:[old]};
 Object.assign(app,{doc,idx:0,editing:false,mode:'page',undo:[],redo:[],proof:null,
  loadControls:()=>{},layer:o=>({...o,angle:0,kind:'photo'}),
  dims:l=>({w:l.h*630,h:l.h*630}),rad:a=>a*Math.PI/180,col:c=>c,
  clamp:(v,a,b)=>Math.max(a,Math.min(v,b)),
  generatedCutout:async()=>({im:{width:350,height:350},src:'png'})});
 $('story').classList={add(){}};$('topic').setAttribute=()=>{};
 app.state.collageFlows=true;
 runInNewContext(script.slice(script.indexOf('function snapshot()'),script.indexOf('function notice('))+
   script.slice(script.indexOf('function printPlan('),script.indexOf('function placeScene(')),app);
 for(const text of ['книжка','две большие цифры тройки грызут дневник']){
  $('topic').value=doc.topic=text;
  await Promise.all([app.go('scene'),app.go('scene')]);
  assert.deepEqual(panels,[]);
  assert.equal(doc.layers.at(-1).request,text);assert.equal(doc.layers.at(-1).prompt,'Готовый текст — '+text);
  assert.equal(doc.layers.at(-1).name,text);assert.equal(doc.topic,'');
  if(doc.layers.length===2)Object.assign(doc.layers[1],{x:.22,y:.7,h:.41,angle:17});
 }
 assert.equal(doc.layers.length,3);assert.equal(doc.layers[0],old);
 assert.equal(doc.bg,'#ffaec6');assert.equal(doc.screen,false);assert.equal(doc.amount,30);assert.equal(doc.grain,15);
 assert.ok(Math.hypot(doc.layers[2].x-.22,doc.layers[2].y-.7)>.27);assert.equal(doc.layers[1].angle,17);assert.equal(doc.layers[1].x,.22);
 assert.equal(app.idx,2);assert.equal(app.mode,'obj');
 assert.deepEqual(calls.map(r=>r.action),['brief','generate','result','brief','generate','result']);
 assert.deepEqual(calls.filter(r=>r.action==='generate').map(r=>[r.flow,r.price]),[['print',40],['print',40]]);
 app.restore(app.undo,app.redo);assert.equal(app.doc.layers.length,2);
 assert.equal(app.doc.topic,'две большие цифры тройки грызут дневник');
 app.restore(app.redo,app.undo);assert.equal(app.doc.layers.length,3);
 app.doc.topic=$('topic').value='следующий запрос';
 await app.openPrint('png','','minimal','',false);
 assert.equal(app.doc.layers.length,4);assert.equal(app.doc.topic,'следующий запрос');
 assert.equal(calls.length,6)
});
test('The layer limit stops the new creation before signalled generation or a charge',async()=>{
 const {app,calls,messages}=editor();app.state.collageFlows=true;app.doc.layers=Array(24).fill({});
 await app.go('scene');assert.deepEqual(calls,[]);assert.match(messages.at(-1),/24/)
});
test('Transparent export draws all user layers in order, without the backdrop or hidden layers',()=>{
 const painted=new Map(),output=[],doc={w:700,h:700,layers:[{name:'dots',decoration:true},{name:'book'},{name:'rain',hidden:true},{name:'circle'}]};
 for(const l of doc.layers)painted.set(l,{c:{name:l.name,width:10,height:20}});
 const env={doc,painted};
 runInNewContext(script.slice(script.indexOf('function drawLayers('),script.indexOf('function redraw(')),env);
 env.drawLayers({drawImage:c=>output.push(c.name)},true);assert.deepEqual(output,['book','circle']);
 output.length=0;env.drawLayers({drawImage:c=>output.push(c.name)},false);assert.deepEqual(output,['dots','book','circle'])
});
test('An isolated noun and an action follow the same route with no leakage from the canvas or earlier layers',async t=>{
 const {api,login,a,job,env,stats}=setup(t),key=await login(a);
 env.AI.run=async()=>{throw Error('must not use Gemma')};
 for(const [text,out] of [
  ['книжка','Одна небольшая книжка с тёмным корешком.'],
  ['две тройки грызут дневник','Две огромные тройки впились зубами в школьный дневник.'],
  ['огромные цифры "3" мультяшные кусают девочку','Мультяшные цифры «3» кусают девочку за рукава.']
 ]){
  const item={...job(),flow:'print',aspect:'1:1',text,layout:{items:[{kind:'клубок'},{kind:'бумага'}],field:'#eeeeee'},mood:'school'};
  stats.improved=out;
  assert.equal(await lock(api,item,key),out);
  assert.deepEqual(stats.improvements.at(-1),{prompt:text,type:'image',language:'ru'});
  assert.equal((await api('generate',{...item,layout:null,mood:'holiday'},key)).status,202);
  assert.deepEqual(stats.payload,{prompt:out,transparent_background:true,aspect_ratio:'1:1',resolution:'2k',count:1})
 }
 assert.equal(stats.paid,3);assert.equal(stats.improvements.length,3)
});
test('Stock examples replace their old graphics on restyle, without ever reclassifying user shapes',()=>{
 const env={};
 runInNewContext(script.slice(script.indexOf('function exampleProject'),script.indexOf("$('open').onclick=",script.indexOf('function exampleProject'))),env);
 const project={topic:'old',layers:[{name:'sun',kind:'polygon'},{name:'clock',kind:'photo'}]};
 const ready=env.exampleProject(project);
 assert.equal(ready.topic,'');assert.equal(ready.layers[0].decoration,true);assert.equal(ready.layers[1].decoration,false);
 assert.equal(project.layers[0].decoration,undefined)
});

test('Price rules handle listed, unlisted and variable Improve Prompt fees',()=>{
 const row={path:improvePath,credits:2};
 assert.equal(promptPrice({endpoints:[{path:'/other'}]}),0);
 assert.equal(promptPrice({endpoints:[row]}),2);
 for(const catalog of [null,{}, {endpoints:[]},{endpoints:[{...row,quantity:{}}]},{endpoints:[row],priced_at_runtime:[row]},{endpoints:[{...row,variants:[{credits:4}]}]}])
  assert.throws(()=>promptPrice(catalog))
});
test('A priced improvement requires an accurate label, reserves separately and cannot exceed the team budget',async t=>{
 const {api,login,a,job,state,stats}=setup(t),key=await login(a);
 stats.catalog={endpoints:[{path:improvePath,credits:2}]};
 const item={...job(),flow:'print',aspect:'1:1',promptId:crypto.randomUUID()};
 const stale=await api('brief',item,key);
 assert.equal(stale.status,409);assert.equal((await stale.json()).promptPrice,2);assert.equal(stats.improvements.length,0);
 item.promptPrice=2;
 await lock(api,item,key);
 assert.equal(state.balance().remaining,4998);
 assert.equal((await api('brief',item,key)).status,409);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(state.balance().remaining,4973);
 assert.ok(state.reserve(crypto.randomUUID(),'team',4972));
 assert.equal((await api('brief',{...item,promptId:crypto.randomUUID()},key)).status,409);
 assert.equal(stats.improvements.length,1);assert.equal(stats.prices,1)
});
test('Malformed output stops before an image request. Manual correction needs no second Improve Prompt call',async t=>{
 const {api,login,a,job,stats}=setup(t),key=await login(a);
 const item={...job(),flow:'print',aspect:'1:1'};
 for(const bad of [' ',null,123,'я'.repeat(10001)]){
  stats.improved=bad;
  assert.equal((await api('brief',item,key)).status,503);
  assert.equal((await api('brief',{...item,edited:bad},key)).status,422);
 }
 assert.equal(stats.paid,0);
 const fixed='Две нарисованные на бумаге цифры «3»';
 await lock(api,Object.assign(item,{edited:fixed}),key);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(stats.payload.prompt,fixed);assert.equal(stats.improvements.length,4)
});
test('An expired proof can be renewed with unchanged text, while background edits leave the client payload unchanged',async t=>{
 const {api,login,a,job,state,stats}=setup(t),key=await login(a);
 const env={doc:{w:1200,h:630,mood:'holiday',bg:'#333333'},sceneAspect:()=> '16:9'};
 runInNewContext(script.slice(script.indexOf('function coverPayload('),script.indexOf('const ideaKey=')),env);
 const item={...env.coverPayload('три капли')};
 env.doc.bg='#ffffff';env.doc.mood='school';env.doc.layers=[{motif:'yarn'}];
 assert.deepEqual(item,{flow:'print',text:'три капли',aspect:'16:9'});
 assert.deepEqual({...env.coverPayload('три капли')},item);
 const payload={...job(),...item},edited=await lock(api,payload,key);
 state.rows('UPDATE prepared SET expires=1');
 assert.equal((await api('generate',payload,key)).status,409);
 await lock(api,Object.assign(payload,{edited}),key);
 assert.equal((await api('generate',payload,key)).status,202);
 assert.equal(stats.improvements.length,1);assert.equal(stats.payload.prompt,edited)
});

function layerEditor(){
 const view=editor(),{app,$}=view;
 Object.assign(app,{doc:{topic:'объект',layers:[],w:1200,h:630},openPrint:async()=>{}});
 $('topic').value=app.doc.topic;
 app.state.collageFlows=true;app.change();
 return view
}
test('Improve and then generate reuses the exact preview after restyling, even on double clicks',async()=>{
 const {app,calls,$,messages}=layerEditor();
 await Promise.all([$('previewBrief').onclick(),$('previewBrief').onclick()]);
 const prompt=$('prepared').value;
 assert.equal(prompt,'Готовый текст — объект');
 assert.equal($('topic').hidden,true);
 app.doc.bg='#ffffff';app.doc.mood='winter';app.change();
 await Promise.all([app.go('scene'),app.go('scene')]);
 assert.deepEqual(messages,[]);
 assert.deepEqual(calls.map(c=>c.action),['brief','generate','result']);
 assert.equal(calls[1].prepared,prompt);
 for(const c of calls)for(const k of ['bg','layout','mood','items'])assert.ok(!(k in c))
});
test('A corrected prompt is signed without rewriting, including quotes and line breaks',async()=>{
 const {app,calls,$}=layerEditor();
 await $('previewBrief').onclick();
 const edited='Цифры "3" грызут дневник.\nВидны зубы.  ';
 $('prepared').oninput({target:{value:edited}});
 $('backBrief').onclick();
 assert.equal($('previewBrief').textContent,'Открыть готовый промпт');
 await $('previewBrief').onclick();
 await app.go('scene');
 assert.deepEqual(calls.map(c=>c.action),['brief','brief','generate','result']);
 assert.equal(calls[1].edited,edited);assert.equal(calls[2].prepared,edited)
});
test('An in-flight preview cannot overwrite a different request or trigger a concurrent generation',async()=>{
 const {app,calls,$}=layerEditor();
 let finish;
 app.brief=()=>new Promise(resolve=>{finish=resolve});
 const started=$('previewBrief').onclick();
 assert.equal($('generate').disabled,true);
 await app.go('scene');
 $('topic').value=app.doc.topic='новый текст';
 finish(Response.json({artBrief:'старый',seedPrompt:'старый'}));
 await started;
 assert.equal(app.doc.artBrief,undefined);assert.equal($('generate').disabled,false);
 assert.deepEqual(calls.map(c=>c.action),['brief'])
});
test('A failed improvement never falls through to an image request. A deliberate manual edit works',async()=>{
 const {app,calls,$}=layerEditor();
 app.brief=()=>Response.json({error:'Magnific не отвечает'},{status:503});
 await app.go('scene');
 assert.deepEqual(calls.map(c=>c.action),['brief']);
 assert.equal($('manualBrief').hidden,false);$('manualBrief').onclick();
 app.brief=null;
 await app.go('scene');
 assert.equal(calls[1].edited,'объект');assert.equal(calls[2].prepared,'объект')
});
test('No image is generated when preview and provider prompt disagree or the user cancels',async()=>{
 const {app,calls,$}=layerEditor();
 app.brief=()=>Response.json({artBrief:'первый',seedPrompt:'первый + фон'});
 await app.go('scene');
 app.brief=(_,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
 const task=app.go('scene');
 $('cancel').onclick();await task;
 assert.deepEqual(calls.map(c=>c.action),['brief','brief'])
});
