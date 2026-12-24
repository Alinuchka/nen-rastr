import {imageRequest,printRequest} from './request.mjs';
import {planIdeas} from './ideas.mjs';
import {coverResult} from './flows.mjs';
import {improvePrompt,promptPrice} from './director.mjs';
import {editPaths,editRequest,designParts,readPNG,uploadPNG} from './editing.mjs';

export const LIMIT = 5000;
export const period = (now=Date.now())=>new Date(now+3*3600000).toISOString().slice(0,7);
const endpoint='https://api.magnific.com';
const model='/images/generate/seedream-5-5';
const cookie='__Host-rastr';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const send=(data,status=200,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
const error=(message,status=400)=>send({error:message},status);
// A secret may be copied as a complete .env line or an HTTP header.
function providerKey(env){
 return (env.MAGNIFIC_API_KEY||'').trim()
  .replace(/^(?:(?:MAGNIFIC|FREEPIK)_API_KEY\s*=|x-(?:magnific|freepik)-api-key\s*:)\s*/i,'')
  .replace(/^(['"])(.+)\1$/,'$2').trim();
}
function keyIssue(env){
 const k=providerKey(env);
 if(/[*•●…]|\.\.\./.test(k))return 'Вместо полного ключа сохранена скрытая часть. Скопируйте ключ целиком при создании.';
 if(k.startsWith('nen_'))return 'Для сервера нужен ключ Magnific. Личные коды подходят только для входа в Растр.';
 if(/^(?:Bearer\s|eyJ[\w-]+\.)/i.test(k))return 'Для этой настройки нужен ключ из раздела API Keys, а не токен входа.';
 if(!k||/[^\x21-\x7e]/.test(k)||/^https?:\/\//i.test(k))return 'Проверьте формат ключа Magnific. Вставьте только сам ключ одной строкой.';
 return '';
}
// Only show known reasons. Provider messages may echo account data or prompts.
async function priceFailure(res,accountStatus,flow=false){
 const {status}=res;
 let body;
 try{body=await res.json()}catch{}
 const detail=String(body?.message||body?.detail||'').toLowerCase();
 const fields=['prompt','resolution','aspect_ratio','count','transparent_background','model'];
 const invalid=fields.filter(name=>Object.hasOwn(body?.details?.errors||{},name)||(Array.isArray(body?.invalid_params)&&body.invalid_params.some(p=>p?.field===name||p?.field==='body.'+name)));
 let reason={
  400:'Проверьте параметры изображения.',
  401:'Ключ API не принят. Проверьте ключ НЭН в Cloudflare.',
  402:'На балансе Magnific недостаточно кредитов.',
  403:'Нет доступа к API v2 или модели Seedream 5.5. Проверьте тариф и разрешения ключа.',
  404:'Адрес запроса цены не найден.',
  421:'Этот ключ выдан для другого сервера Magnific.',
  422:'Модель или параметры недоступны для этого аккаунта.',
  428:'Модель отключена в настройках организации.',
  429:'Слишком много запросов. Повторите позже.',
  458:'Тариф аккаунта не включает эту модель.'
 }[status]||'Не удалось получить цену. Повторите позже.';
 if(status===401){
  if(accountStatus===200)reason='Ключ API принят для аккаунта. Magnific отклонил запрос цены Seedream 5.5.';
  if(accountStatus===401)reason='Ключ API не прошёл проверку даже для входа в аккаунт Magnific API v2. Проверьте, действует ли ключ и скопирован ли он целиком.';
  if(accountStatus===403)reason='Доступ к аккаунту через API v2 запрещён (403). Проверьте тариф и разрешения.';
  if(accountStatus===421)reason='Ключ выдан для другого сервера Magnific.';
 }else if(status===403){
  if(body?.code==='magnific_api_disabled')reason='В организации отключён доступ к Magnific API.';
  else if(detail.includes('ip address'))reason='Ключ не разрешает запросы с IP-адреса сервера.';
  else if(body?.code==='subscription_required'||/subscription|plan|enterprise|business|pay.as.you.go/.test(detail))reason='Тариф ключа не даёт доступа к этому запросу API v2.';
  else if(/model|seedream|tool/.test(detail))reason='Проверьте доступ ключа к Seedream 5.5.';
 }else if((status===400||status===422)&&invalid.length)reason='Проверьте параметры изображения ('+invalid.join(', ')+').';
 if(flow){
  reason=reason.replaceAll('Seedream 5.5','схеме коллажа');
  if([400,422].includes(status))reason='Magnific не принял параметры схемы. Проверьте описание и формат.';
  if([403,404].includes(status))reason='У ключа НЭН нет доступа к этой схеме Magnific. Проверьте права на Flows.';
 }
 return error('Magnific ('+status+'). '+reason+' Генерация не запущена.',502);
}
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
const codePattern=/^nen_[A-Za-z0-9_-]{24,64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const safeId=/^[\w-]{1,80}$/;
const sessionCookie=(v,ttl)=>({'Set-Cookie':cookie+'='+v+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+ttl});
const maxBytes=18000000;
const mediaTypes=new Set(['image/png','image/webp','image/jpeg']);
const mimeOf=file=>(file.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
const redirectStatus=new Set([301,302,303,307,308]);
function mediaUrl(value,base){
 if(typeof value!=='string'||!value.trim())return null;
 let u;
 try{u=new URL(value,base)}catch{return null}
 if(u.protocol!=='https:'||u.port||u.username||u.password)return null;
 // Only the specific Magnific image CDN, never arbitrary cdnpk.net tenants.
 return u.hostname==='pikaso.cdnpk.net'||/(^|\.)(magnific\.com|freepik\.com|freepik\.es|freepikcdn\.com|pikaso\.me|magnific\.ai)$/i.test(u.hostname)?u:null;
}
function fileLink(d){
 if(typeof d==='string')return d;
 if(Array.isArray(d))return fileLink(d[0]);
 if(!d||typeof d!=='object')return null;
 return d.download_url||d.original_url||d.url||fileLink(d.file)||fileLink(d.files)||fileLink(d.original);
}
async function mediaFetch(target){
 // Each request, including redirects, is made without API headers or cookies.
 for(let hops=0;target&&hops<=3;hops++){
  const file=await fetch(target.href,{redirect:'manual',signal:AbortSignal.timeout(25000)});
  if(!redirectStatus.has(file.status))return file;
  await file.body?.cancel();
  target=mediaUrl(file.headers.get('location'),target);
 }
 return null;
}
async function imageResponse(file){
 if(!file?.ok||!file.body)return error('Не удалось получить файл. Нажмите «Проверить результат» без новой оплаты.',502);
 let mime=mimeOf(file);
 if(!mediaTypes.has(mime)&&mime!=='application/octet-stream'&&mime!=='binary/octet-stream'&&mime!==''){
  await file.body.cancel();
  return error('Ожидался файл PNG, JPG или WebP. Проверьте формат результата в Magnific.',502);
 }
 if(Number(file.headers.get('content-length'))>maxBytes){await file.body.cancel();return error('Размер файла превышает 18 МБ.',502)}
 const reader=file.body.getReader(),chunks=[];
 let bytes=0;
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  bytes+=value.byteLength;
  if(bytes>maxBytes){await reader.cancel();return error('Размер файла превышает 18 МБ.',502)}
  chunks.push(value);
 }
 if(!bytes)return error('Файл пока пуст. Проверьте результат ещё раз.',502);
 const blob=new Blob(chunks);
 if(!mediaTypes.has(mime)){
  const h=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  if([137,80,78,71,13,10,26,10].every((v,i)=>h[i]===v))mime='image/png';
  else if(h[0]===255&&h[1]===216&&h[2]===255)mime='image/jpeg';
  else if(String.fromCharCode(...h.slice(0,4),...h.slice(8,12))==='RIFFWEBP')mime='image/webp';
  else return error('Сервис вернул файл в неизвестном формате.',502);
 }
 return new Response(blob,{headers:{...headers,'Content-Type':mime}});
}
function config(env){
 const codes=(env.TEAM_CODES||'').split(/[,\s]+/).filter(Boolean);
 return env.MAGNIFIC_API_KEY && codes.length>0 && codes.every(c=>codePattern.test(c)&&c!==env.MAGNIFIC_API_KEY) ? codes : [];
}
async function smallJson(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return null;
 const reader=req.body?.getReader();
 if(!reader)return null;
 let body='',n=0;const decoder=new TextDecoder();
 for(;;){
   const {done,value}=await reader.read();if(done)break;
   n+=value.length;
   if(n>(new URL(req.url).pathname==='/api/brief'||new URL(req.url).pathname==='/api/generate'?54000:16000)){await reader.cancel();return null}
   body+=decoder.decode(value,{stream:true});
 }
 try{return JSON.parse(body+decoder.decode())}catch{return null}
}

export default {
 async fetch(req,env){
  const u=new URL(req.url);
  if(!u.pathname.startsWith('/api/'))return env.ASSETS.fetch(req);
  if(req.method!=='POST'||req.headers.get('origin')!==u.origin)return error('Доступ только из редактора.',403);
  if(!config(env).length)return send({enabled:false});
  try{
    return await env.BUDGET.get(env.BUDGET.idFromName('nen-rastr-team')).fetch(req);
  }catch{return error('Сервис временно недоступен. Проверьте остаток перед повтором.',503)}
 }
};

export class TeamBudget {
 constructor(state,env){
  this.env=env;
  const sql=state.storage.sql;
  this.rows=(q,...args)=>Array.from(sql.exec(q,...args));
  this.one=(...args)=>this.rows(...args)[0];
  this.rows('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, member TEXT NOT NULL, expires INTEGER NOT NULL)');
  this.rows('CREATE TABLE IF NOT EXISTS attempts (ip TEXT PRIMARY KEY, count INTEGER, expires INTEGER)');
  this.rows('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, member TEXT, month TEXT, price INTEGER, remote TEXT, created INTEGER)');
  this.rows('CREATE INDEX IF NOT EXISTS jobs_period ON jobs(month)');
  this.rows('CREATE TABLE IF NOT EXISTS scenes (id TEXT PRIMARY KEY, elements INTEGER)');
  this.rows('CREATE TABLE IF NOT EXISTS prints (id TEXT PRIMARY KEY, mood TEXT)');
  this.rows('CREATE TABLE IF NOT EXISTS edit_files (token TEXT PRIMARY KEY, member TEXT, remote TEXT, w INTEGER, h INTEGER, created INTEGER)');
  this.rows('CREATE TABLE IF NOT EXISTS edits (id TEXT PRIMARY KEY, operation TEXT, mask TEXT, manifest TEXT)');
  this.rows('CREATE TABLE IF NOT EXISTS covers (id TEXT PRIMARY KEY, mode TEXT, estimate INTEGER, settled INTEGER DEFAULT 0)');
  this.rows('CREATE TABLE IF NOT EXISTS ideas_usage (member TEXT PRIMARY KEY, attempts INTEGER, started INTEGER, last INTEGER)');
  this.rows('CREATE TABLE IF NOT EXISTS prepared (digest TEXT PRIMARY KEY, expires INTEGER)');
 }
 balance(){
  const month=period();
  const used=this.one('SELECT COALESCE(SUM(price),0) AS used FROM jobs WHERE month=?',month).used;
  const estimated=!!this.one('SELECT 1 FROM covers JOIN jobs USING(id) WHERE month=? AND estimate>0 AND settled=0 LIMIT 1',month);
  return {enabled:true,connected:true,month,limit:LIMIT,remaining:Math.max(0,LIMIT-used),estimated,collageFlows:true};
 }
 memberState(member){
  // An opaque local job ID can only be used with the same active team code.
  const latest=this.one('SELECT id FROM jobs WHERE member=? AND remote IS NOT NULL ORDER BY created DESC, rowid DESC LIMIT 1',member);
  const scene=latest&&this.one('SELECT elements FROM scenes WHERE id=?',latest.id);
  const photo=latest&&this.one('SELECT mood FROM prints WHERE id=?',latest.id);
  const cover=latest&&this.one('SELECT mode FROM covers WHERE id=?',latest.id);
  const edit=latest&&this.one('SELECT operation FROM edits WHERE id=?',latest.id);
  return {...this.balance(),latestId:latest?.id||null,editMode:edit?.operation||null,sceneCount:scene?.elements||0,coverMode:photo?'print':cover?.mode||null,printMood:photo?.mood||null};
 }
 // A single SQLite statement in one team object decides both concurrency and retries.
 reserve(id,member,price){
  const month=period();
  return this.one('INSERT INTO jobs(id,member,month,price,created) SELECT ?,?,?,?,? WHERE (SELECT COALESCE(SUM(price),0) FROM jobs WHERE month=?) + ? <= ? ON CONFLICT(id) DO NOTHING RETURNING id',
   id,member,month,price,Date.now(),month,price,LIMIT);
 }
 async fetch(req){
  try{return await this.route(req)}
  catch{return error('Нет ответа от Magnific. Если запрос уже ушёл, резерв сохранён. Проверьте историю генераций.',502)}
 }
 async route(req){
  const path=new URL(req.url).pathname;
  const input=path==='/api/stage'?{}:await smallJson(req);
  if(!input||typeof input!=='object'||Array.isArray(input))return error('Некорректный запрос.');
  const codes=config(this.env);
  if(!codes.length)return send({enabled:false});
  const allowed=await Promise.all(codes.map(digest));
  const now=Date.now();
  const token=(req.headers.get('cookie')||'').split(/;\s*/).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
  const key=await digest(token||'');
  if(path==='/api/logout'){
   this.rows('DELETE FROM sessions WHERE token=?',key);
   return send({enabled:true,connected:false,collageFlows:true},200,sessionCookie('',0));
  }
  if(path==='/api/login'){
   const ip=await digest(req.headers.get('cf-connecting-ip')||'local');
   const member=await digest(typeof input.code==='string'?input.code:'');
   this.rows('DELETE FROM attempts WHERE expires<=?',now);
   this.rows('DELETE FROM sessions WHERE expires<=?',now);
   this.rows('DELETE FROM jobs WHERE created<?',now-93*86400000);
   this.rows('DELETE FROM scenes WHERE id NOT IN (SELECT id FROM jobs)');
   this.rows('DELETE FROM prints WHERE id NOT IN (SELECT id FROM jobs)');
   this.rows('DELETE FROM covers WHERE id NOT IN (SELECT id FROM jobs)');
   this.rows('DELETE FROM edits WHERE id NOT IN (SELECT id FROM jobs)');
   this.rows('DELETE FROM edit_files WHERE created<?',now-3600000);
   if(this.one('SELECT count FROM attempts WHERE ip=?',ip)?.count>=10)return error('Слишком много попыток. Повторите через 10 минут.',429);
   if(!allowed.includes(member)){
    this.rows('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(ip) DO UPDATE SET count=count+1',ip,now+600000);
    return error('Код не подошёл. Проверьте его у дизайнера НЭН.',401);
   }
   const raw=crypto.randomUUID()+crypto.randomUUID();
   const hash=await digest(raw);
   this.rows('DELETE FROM sessions WHERE token=?',key);
   this.rows('INSERT INTO sessions VALUES(?,?,?)',hash,member,now+43200000);
   return send(this.memberState(member),200,sessionCookie(raw,43200));
  }
  const member=this.one('SELECT member FROM sessions WHERE token=? AND expires>?',key,now)?.member;
  if(!member||!allowed.includes(member)){
   if(path==='/api/status')return send({enabled:true,connected:false,collageFlows:true});
   return error('Введите код НЭН заново.',401);
  }
  if(path==='/api/status')return send(this.memberState(member));
  const {id,text,count,quality}=input;
  if(path==='/api/stage'){
   const png=await readPNG(req);
   if(!png)return error('Нужен PNG до 12 МБ, не больше 4096 пикселей по стороне и 8,5 Мп.');
   if(this.one('SELECT COUNT(*) AS n FROM edit_files WHERE member=? AND created>?',member,now-3600000).n>=60)
    return error('Загрузки временно ограничены. Попробуйте позже.',429);
   const handle=crypto.randomUUID();
   this.rows('INSERT INTO edit_files VALUES(?,?,NULL,?,?,?)',handle,member,png.w,png.h,now);
   let remote;
   try{
    remote=await uploadPNG(this.api.bind(this),png.blob,this.env.MAGNIFIC_FOLDER)
   }
   catch(e){return error((/^(Magnific |Адрес загрузки|Не удалось передать)/.test(e.message)?e.message:'Сбой при загрузке в Magnific.')+' Списания не было.',502)}
   this.rows('UPDATE edit_files SET remote=? WHERE token=?',remote,handle);
   return send({handle},201)
  }
  if(path==='/api/ideas'){
   if(typeof text!=='string'||!text.trim()||text.length>1600||![2,3].includes(count))return error('Проверьте тему и число объектов.');
   // Keep only counters. No headlines, concepts, account keys or image requests.
   this.rows('DELETE FROM ideas_usage WHERE started<=?',now-3600000);
   const usage=this.one('SELECT attempts,last FROM ideas_usage WHERE member=?',member);
   if(usage?.attempts>=40||usage?.last>now-3000)return error('Дайте редактору немного времени и попробуйте ещё раз.',429);
   this.rows('INSERT INTO ideas_usage VALUES(?,1,?,?) ON CONFLICT(member) DO UPDATE SET attempts=attempts+1,last=excluded.last',member,now,now);
   try{return send({ideas:await planIdeas(this.env.AI,text,count)})}
   catch{return error('Сейчас не получилось подобрать образы. Попробуйте ещё раз чуть позже.',503)}
  }
  if(path==='/api/result'||path==='/api/part'){
   const job=typeof id==='string'&&uuid.test(id)&&this.one('SELECT remote FROM jobs WHERE id=? AND member=?',id,member);
   if(!job)return error('Запрос не найден.',404);
   if(!job.remote)return error('Генерация пока не подтверждена. Проверьте историю Magnific.',409);
   const cover=this.one('SELECT * FROM covers WHERE id=?',id);
   const edit=this.one('SELECT * FROM edits WHERE id=?',id);
   if(path==='/api/part'){
    const part=Number.isInteger(input.index)&&input.index>=0&&edit?.operation==='layers'&&JSON.parse(edit.manifest||'null')?.parts?.[input.index];
    if(!part)return error('Слой не найден.',404);
    return this.result(part.id)
   }
   if(edit?.operation==='layers')return this.layerResult(job.remote,edit);
   try{return cover ? await this.flowResult(job.remote,cover) : await this.result(job.remote)}
   catch{return error('Не удалось загрузить готовое изображение. Проверьте результат ещё раз без новой оплаты.',502)}
  }
  if(!['/api/quote','/api/generate','/api/brief'].includes(path))return error('Неизвестный адрес.',404);
  let payload,mask,artBrief;
  const print=input.flow==='print';
  const preview=path==='/api/brief';
  if(preview&&!print)return error('Укажите сюжет коллажа.');
  const edit=typeof input.flow==='string'&&Object.hasOwn(editPaths,input.flow);
  const route=edit?editPaths[input.flow]:model;
  if(Object.hasOwn(input,'flow')&&!print&&!edit)return error('Редактор обновился. Обновите страницу. Кредиты не списаны.',409);
  if(edit){
   const staged=v=>typeof v==='string'&&uuid.test(v)&&this.one('SELECT remote,w,h FROM edit_files WHERE token=? AND member=? AND created>?',v,member,now-3600000);
   const source=staged(input.image);
   mask=staged(input.mask);
   if(!source?.remote||input.flow==='retouch'&&(!mask?.remote||mask.w!==source.w||mask.h!==source.h))return error('Фото или маска недоступны. Выберите область заново.');
   try{payload=editRequest(input.flow,source.remote,mask?.remote,text)}catch(e){return error(e.message)}
  }else
  try{
   payload=print?printRequest(input):imageRequest({text,count,quality,idea:input.idea,direct:input.direct===true,aspect:input.aspect});
  }catch{return error('Проверьте описание и формат.') }
  if(!preview&&this.balance().remaining===0)return error('Месячный лимит команды исчерпан.',409);
  const issue=keyIssue(this.env);
  if(issue)return error(issue+' Генерация не запущена.',502);
  if(print&&path!=='/api/quote'){
   // Only digests are kept on the server. Canvas colours, artwork and theme
   // never affect the proof or either call to the provider.
   const keyFor=value=>digest(JSON.stringify(['improve-v1',member,text,input.aspect,value]));
   this.rows('DELETE FROM prepared WHERE expires<=?',now);
   if(!preview){
    if(typeof id!=='string'||!uuid.test(id)||this.one('SELECT id FROM jobs WHERE id=?',id))return error('Проверьте номер запроса.',409);
    if(typeof input.prepared!=='string'||!input.prepared||input.prepared.length>10000||
       !this.one('SELECT digest FROM prepared WHERE digest=? AND expires>?',await keyFor(input.prepared),now))
     return error('Промпт не зафиксирован или устарел. Обновите страницу и проверьте текст. Списания за изображение не было.',409);
    artBrief=input.prepared;
    payload=printRequest(input,artBrief)
   }else{
    this.rows('DELETE FROM ideas_usage WHERE started<=?',now-3600000);
    if(this.one('SELECT attempts FROM ideas_usage WHERE member=?',member)?.attempts>=60)return error('Достигнут часовой лимит подготовки промптов.',429);
    this.rows('INSERT INTO ideas_usage VALUES(?,1,?,?) ON CONFLICT(member) DO UPDATE SET attempts=attempts+1,last=excluded.last',member,now,now);
    let fee=0;
    if(Object.hasOwn(input,'edited')){
     try{artBrief=printRequest(input,input.edited).prompt}
     catch{return error('Проверьте промпт. Допустимо от 1 до 10 000 знаков.',422)}
    }else{
     try{fee=await this.improvePrice()}
     catch{return error('Magnific не подтвердил стоимость улучшения. Запрос не отправлен.',503)}
     if(fee!==(input.promptPrice??0)||fee&&input.month!==period())
      return send({promptPrice:fee,error:'Стоимость улучшения изменилась. Проверьте цену на кнопке.'},409);
     if(fee&&(!uuid.test(input.promptId||'')||!this.reserve(input.promptId,member,fee)))
      return error('Не хватает кредитов для улучшения или запрос уже отправлен.',409);
     try{
      const improved=await improvePrompt(this.provider.bind(this),text);
      artBrief=printRequest(input,improved).prompt
     }catch(e){
      if(fee&&[400,401,402,403,404,422,429].includes(e.status))
       this.rows('DELETE FROM jobs WHERE id=? AND member=? AND remote IS NULL',input.promptId,member);
      const reason=e.status===429?'Magnific просит немного подождать.':e.status===403||e.status===401?'Нет доступа к Improve Prompt в Magnific.':'Magnific не вернул улучшенный промпт.';
      return error(reason+' Изображение не запускалось. Можно поправить исходный текст вручную.',503)
     }
    }
    this.rows('INSERT OR REPLACE INTO prepared VALUES(?,?)',await keyFor(artBrief),Date.now()+3600000);
    return send({artBrief,seedPrompt:artBrief,promptPrice:fee,remaining:this.balance().remaining})
   }
  }
  const quote=await this.api(route+'?dry_run=true',payload);
  if(edit&&!quote.ok)return error('Magnific не подтвердил цену операции ('+quote.status+'). Генерация не запущена.',502);
  if(!quote.ok)return priceFailure(quote,quote.status===401 ? await this.checkAccount() : undefined);
  const price=(await quote.json()).data;
  if(!price||price.certainty!=='exact'||!Number.isSafeInteger(price.credits)||price.credits<=0)return error('Точная цена неизвестна. Генерация не запущена.',409);
  const amount=price.credits;
  const pricing={price:amount,priceEstimated:false};
  if(path==='/api/quote')return send({...this.memberState(member),...pricing});
  if(typeof id!=='string'||!uuid.test(id))return error('Проверьте номер запроса.',409);
  if(input.price!==amount||input.month!==period())return send({...this.memberState(member),...pricing,error:'Цена или месяц изменились. Списания не было. Проверьте сумму на кнопке и нажмите ещё раз.'},409);
  if(amount>this.balance().remaining)return send({...this.memberState(member),error:'В этом месяце у команды не хватает кредитов. Лимит обновится 1-го числа.'},409);
  if(!this.reserve(id,member,amount))return error('Остатка уже не хватает или запрос отправлен ранее.',409);
  if(print)this.rows('INSERT INTO prints (id,mood) VALUES(?,?)',id,null);
  if(edit)this.rows('INSERT INTO edits (id,operation,mask) VALUES(?,?,?)',id,input.flow,mask?.remote||null);
  // Never resend an uncertain paid request, even on an upstream timeout.
  const response=await this.api(route,payload);
  if(!response.ok){
   if([400,401,402,403,404,422,429].includes(response.status)){
    this.rows('DELETE FROM jobs WHERE id=? AND remote IS NULL',id);
    if(print)this.rows('DELETE FROM prints WHERE id=?',id);
    if(edit)this.rows('DELETE FROM edits WHERE id=?',id);
    return error('Magnific отклонил запрос. Резерв снят.',502);
   }
   return error('Нет подтверждения от Magnific. Резерв сохранён во избежание перерасхода.',502);
  }
  const body=await response.json(),data=body.data;
  const remote=(Array.isArray(data)?data[0]:data)?.creation_id;
  if(typeof remote!=='string'||!safeId.test(remote))return error('Проверьте историю в Magnific. Резерв сохранён.',502);
  this.rows('UPDATE jobs SET remote=? WHERE id=?',remote,id);
  if(!edit&&!print&&count>1)this.rows('INSERT INTO scenes VALUES(?,?)',id,count);
  return send({...this.balance(),id,latestId:id,editMode:edit?input.flow:null,artBrief,seedPrompt:print?payload.prompt:undefined,coverMode:print?'print':null,printMood:null,sceneCount:!edit&&!print&&count>1?count:0},202);
 }
 async layerResult(remote,edit){
  let manifest=JSON.parse(edit.manifest||'null');
  if(!manifest){
   const check=await this.api('/creations/'+remote);
   if(!check.ok)return error('Не удалось проверить слои в Magnific.',502);
   const status=(await check.json()).data?.status;
   if(['queued','pending','processing','in_progress'].includes(status))return send({pending:true},202);
   if(status!=='completed')return error('Magnific не смог разделить фото. Проверьте историю.',502);
   const result=await this.api('/designs/'+remote);
   if(!result.ok)return error('Дизайн готов, но его слои пока не загрузились. Повторите проверку результата.',502);
   manifest=designParts((await result.json()).data);
   if(manifest.parts.length>1)this.rows('UPDATE edits SET manifest=? WHERE id=?',JSON.stringify(manifest),edit.id)
  }
  return send({parts:manifest.parts.map(({id,...geometry})=>geometry),web:manifest.web})
 }
 async checkAccount(){
  // Distinguish invalid credentials from a model-specific failure. Discard account data.
  if(!this.accountCheck||this.accountCheck.until<=Date.now()){
   const result=this.api('/account').then(r=>{
    r.body?.cancel().catch(()=>{});
    return r.status;
   }).catch(()=>0);
   this.accountCheck={until:Date.now()+60000,result};
  }
  return this.accountCheck.result;
 }
 async improvePrice(){
  if(this.promptList?.until>Date.now())return this.promptList.fee;
  const res=await this.api('/credit-prices');
  if(!res.ok)throw Error('prices');
  const fee=promptPrice((await res.json()).data);
  this.promptList={until:Date.now()+300000,fee};
  return fee
 }
 api(path,body){return this.provider('/v2'+path,body)}
 async provider(path,body){
  const h={'x-magnific-api-key':providerKey(this.env),'Accept':'application/json'};
  if(body)h['Content-Type']='application/json';
  return fetch(endpoint+path,{method:body?'POST':'GET',headers:h,body:body?JSON.stringify(body):undefined,redirect:'manual',signal:AbortSignal.timeout(25000)});
 }
 async flowResult(remote,cover){
  const res=await this.api('/flows/runs/'+remote);
  if(!res.ok)return error('Не удалось проверить коллаж. Повторите проверку результата без новой оплаты.',502);
  const result=coverResult(await res.json());
  if(result.pending)return send({pending:true},202);
  if(result.failed)return error('Magnific не выдал готовый коллаж. Проверьте историю. Повторной оплаты нет.',502);
  if(cover.estimate&&!cover.settled){
   this.rows('UPDATE jobs SET price=? WHERE id=? AND EXISTS (SELECT 1 FROM covers WHERE id=? AND settled=0)',result.charged??cover.estimate,cover.id,cover.id);
   if(result.charged)this.rows('UPDATE covers SET settled=1 WHERE id=?',cover.id);
  }
  const url=mediaUrl(result.url);
  if(url){
   const file=await mediaFetch(url);
   if(file?.ok)return imageResponse(file);
   await file?.body?.cancel();
  }
  if(result.id)return this.result(result.id);
  return error('Не удалось получить файл обложки. Проверьте результат ещё раз.',502);
 }
 async result(remote){
  const path='/creations/'+remote;
  const r=await this.api(path);
  if(!r.ok)return error('Не удалось проверить результат в Magnific.',502);
  const data=(await r.json()).data;
  if(['queued','processing','pending','in_progress'].includes(data?.status))return send({pending:true},202);
  if(data?.status!=='completed')return error('Генерация не завершилась. Проверьте историю в Magnific.',502);
  const file=await this.api(path+'/download');
  if(file.ok&&(mediaTypes.has(mimeOf(file))||mimeOf(file).endsWith('octet-stream')))return imageResponse(file);
  let link;
  if(redirectStatus.has(file.status))link=file.headers.get('location');
  else if(file.ok){
   const payload=await file.json().catch(()=>null);
   link=fileLink(payload?.data??payload);
  }else if(![404,405,406].includes(file.status)){
   return error('Magnific не выдал файл ('+file.status+'). Проверьте результат позже без новой оплаты.',502);
  }
  const urls=[...new Set([link,fileLink(data)].filter(Boolean))].map(s=>mediaUrl(s)).filter(Boolean);
  if(!urls.length)return error('Magnific не выдал ссылку на изображение с поддерживаемого адреса. Повторите проверку результата.',502);
  for(const url of urls){
   const media=await mediaFetch(url);
   if(media?.ok)return imageResponse(media);
   await media?.body?.cancel();
  }
  return error('Не удалось получить изображение по ссылке Magnific. Повторите проверку результата.',502);
 }
}
