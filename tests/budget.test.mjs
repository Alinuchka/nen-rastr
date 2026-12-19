// Run with Node 24, no network or private credentials needed.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import worker,{TeamBudget,period} from '../worker.mjs';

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
