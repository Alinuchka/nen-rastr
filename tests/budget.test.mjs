// Run with Node 24, no network or private credentials needed.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import worker,{TeamBudget,period} from '../worker.mjs';
import {readFileSync} from 'node:fs';
import {Script,runInNewContext} from 'node:vm';
import {imageRequest} from '../request.mjs';
import {parseIdeas} from '../ideas.mjs';
import {coverRequest,coverResult,coverPrice} from '../flows.mjs';

const origin='https://test.invalid';
const draft={text:'Семейный завтрак',count:3,quality:'low'};
const makeCode=()=>'nen_'+crypto.randomUUID();
function setup(t){
 const db=new DatabaseSync(':memory:');
 const storage={sql:{exec:(sql,...args)=>db.prepare(sql).all(...args)}};
 const a=makeCode(),b=makeCode(),env={TEAM_CODES:a+','+b,MAGNIFIC_API_KEY:crypto.randomUUID()};
 const state=new TeamBudget({storage},env);
 env.BUDGET={get:()=>state,idFromName:n=>n};
 const api=async(action,body={},cookie='',site=origin)=>worker.fetch(new Request(origin+'/api/'+action,{method:'POST',headers:{Origin:site,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
 const login=async(code)=>(await api('login',{code})).headers.get('set-cookie').split(';')[0];
 const stats={paid:0,price:25,certainty:'exact',status:202};
 const saved=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  if(String(url).startsWith('https://img.freepik.com/')){
   assert.equal(options.headers,undefined);
   return new Response(new Uint8Array([0,1]),{headers:{'content-type':'image/png'}});
  }
  assert.equal(options.headers['x-magnific-api-key'],env.MAGNIFIC_API_KEY);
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
test('Cover templates only accept the two modes and the supported formats',()=>{
 for(const aspect of ['16:9','4:3','4:5','1:1','9:16']){
  const ready=coverRequest({flow:'ready',text:' Белый помпон ',aspect,mood:'Новогоднее',url:'ignored'});
  const invent=coverRequest({flow:'invent',text:'Про детей',aspect,mood:'Смешное'});
  assert.notEqual(ready.path,invent.path);
  assert.deepEqual(ready.payload.inputs,{scena:'Белый помпон\nНастроение — Новогоднее.',format:aspect});
  assert.deepEqual(invent.payload.inputs,{tema:'Про детей',nastroenie:'Смешное',format:aspect});
 }
 for(const overrides of [{flow:'__proto__'},{flow:'custom'},{aspect:'3:4'},{text:' '},{mood:{}},{text:'я'.repeat(1601)}])
  assert.throws(()=>coverRequest({flow:'ready',text:'Да',aspect:'4:5',...overrides}));
 assert.deepEqual(coverResult({all_terminal:false,results:[{identifier:'partial'}]}),{pending:true});
 assert.deepEqual(coverResult({all_terminal:true,steps:[{identifier:'ref'}]}),{failed:true});
 assert.deepEqual(coverResult({status:'failed',results:[{identifier:'partial'}]}),{failed:true});
 assert.deepEqual(coverResult({all_terminal:true,results:[],outputs:{'output-1':{creations:[{identifier:'done'}]}}}).id,'done');
 assert.equal(coverPrice({credits:10,certainty:'variable'},'ready'),null);
 assert.equal(coverPrice({credits:10,certainty:'unsupported'},'invent'),null);
 assert.equal(coverPrice({credits:10,certainty:'exact',available:false},'ready'),null);
 assert.equal(coverPrice({credits:10,steps:[{credits:10,element_type:'image-generator'}]},'ready').estimated,false);
});
test('Ready cover validates, submits once, keeps recovery private and downloads the finished file',async t=>{
 const {api,login,a,b,state,job}=setup(t),key=await login(a),other=await login(b);
 const item={...job(),flow:'ready',aspect:'16:9',price:10};
 const regular=globalThis.fetch;
 let paid=0,polls=0,validated;
 globalThis.fetch=async (url,options)=>{
  if(url.includes('/flows/runs/')){
   assert.ok(url.endsWith('/flows/runs/run-1'));
   return Response.json({data:++polls===1?{all_terminal:false}:{all_terminal:true,results:[{creation_id:'final'}]}});
  }
  if(!url.includes('/flows/'))return regular(url,options);
  if(url.endsWith('?dry_run=true')){
   validated=options.body;
   return Response.json({data:{credits:10,certainty:'exact'}});
  }
  assert.equal(options.body,validated);
  assert.deepEqual(JSON.parse(validated),{inputs:{scena:draft.text,format:'16:9'}});
  paid++;return Response.json({data:{workflow_run_identifier:'run-1'}},{status:202});
 };
 assert.equal((await (await api('quote',item,key)).json()).price,10);
 assert.equal(paid,0);
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal((await api('result',item,other)).status,404);
 assert.equal((await api('result',item,key)).status,202);
 assert.equal((await api('result',item,key)).headers.get('content-type'),'image/png');
 assert.equal((await (await api('status',{},key)).json()).coverMode,'ready');
 assert.equal(state.balance().remaining,4990);assert.equal(paid,1);
});
test('Invent checks price changes, only retries dry runs, reserves and reconciles the receipt once',async t=>{
 const {api,login,a,state,job}=setup(t),key=await login(a);
 const item={...job(),flow:'invent',aspect:'4:5',price:71,priceEstimated:true};
 let paid=0,validated,charged,price=71;
 globalThis.fetch=async (url,opts)=>{
  if(url.startsWith('https://img.freepik.com/')){
   assert.equal(opts.headers,undefined);
   return new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}});
  }
  if(url.endsWith('/flows/runs/x'))return Response.json({data:{all_terminal:true,charged_credits:charged,outputs:[{url:'https://img.freepik.com/done.jpg'}]}});
  if(url.endsWith('?dry_run=true')){
   if(JSON.parse(opts.body).inputs.tema)return new Response('',{status:422});
   validated=opts.body;
   return Response.json({data:{credits:price,certainty:'variable'}});
  }
  assert.equal(opts.body,validated);
  paid++;return Response.json({data:{run_id:'x'}});
 };
 assert.equal((await api('generate',{...item,priceEstimated:false},key)).status,409);
 price=73;
 assert.equal((await (await api('generate',item,key)).json()).price,73);
 price=null;
 assert.equal((await api('generate',item,key)).status,409);
 assert.equal(paid,0);
 price=71;
 assert.equal((await api('generate',item,key)).status,202);
 assert.equal(state.balance().remaining,4858);
 assert.equal((await api('result',item,key)).headers.get('content-type'),'image/jpeg');
 assert.equal(state.balance().remaining,4929);assert.equal(state.balance().estimated,true);
 charged=62;
 assert.equal((await api('result',item,key)).status,200);
 charged=202;await api('result',item,key);
 assert.equal(state.balance().remaining,4938);assert.equal(state.balance().estimated,false);
 assert.equal(paid,1);
});
test('Invent checks the available team allowance including its buffer',async t=>{
 const {api,login,a,state,job}=setup(t),key=await login(a);
 assert.ok(state.reserve(crypto.randomUUID(),'team',4900));
 let paid=0;
 globalThis.fetch=async url=>{
  if(!url.endsWith('?dry_run=true'))paid++;
  return Response.json({credits:71,certainty:'estimated'});
 };
 assert.equal((await api('generate',{...job(),aspect:'1:1',flow:'invent',price:71,priceEstimated:true},key)).status,409);
 assert.equal(state.balance().remaining,100);assert.equal(paid,0);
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
test('Editor compiles and its standalone prompt matches the server',()=>{
 new Script(script);
 assert.ok(script.includes(imageRequest.toString()));
 assert.doesNotMatch(script,/Стоимость генерации|Перед запуском покажем цену|askTeam|api\('quote'/);
});
function editor(){
 const nodes={},$=id=>nodes[id]??={lastChild:{},replaceChildren(){}};
 $('quality').value='low';$('count').value='2';$('topic').value='Ранние подъёмы';
 const calls=[],panels=[],messages=[],runs=[];
 const state={connected:true,enabled:true,month:period(),remaining:5000,limit:5000};
 const app={$,crypto,AbortController,DOMException,Blob,state,doc:{layers:[]},job:null,
  el:()=>({}),active:()=>null,document:{querySelectorAll:()=>[]},btn:()=>({}),
  notice:msg=>messages.push(msg),modal:title=>{panels.push(title);return {append(){}}},
  FileReader:class{readAsDataURL(){this.result='image';this.onload()}},
  sceneAspect:()=> '16:9',composeScene:(...args)=>runs.push(args),trim:async()=>'',layer:()=>({}),limitSize(){},insert(){},
  remember(){},swap(){},refresh(){},
  fetch:async(url,{body,signal})=>{
   const action=url.slice(5);calls.push({action,...JSON.parse(body)});
   if(action==='ideas')return app.planner(signal);
   if(action==='generate')return Response.json(state,{status:202});
   if(action==='result')return new Response('png',{headers:{'content-type':'image/png'}});
   throw Error(action);
  },planner:()=>Response.json({ideas:[idea,{...idea,scene:'Второй образ'}]})
 };
 const part=(from,to)=>script.slice(script.indexOf(from),script.indexOf(to,script.indexOf(from)+1));
 runInNewContext(part('let team=', 'async function checkTeam')+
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
 assert.ok(holiday.shapes.some(s=>s.motif==='snow'));assert.ok(!quiet.shapes.some(s=>s.motif==='snow'));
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
