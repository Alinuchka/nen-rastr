// Magnific Improve Prompt is an asynchronous v1 operation. Never resubmit
// the POST if the task times out; only its status may be polled again.
export const improvePath='/v1/ai/improve-prompt';

export function promptPrice(catalog){
 const {endpoints,priced_at_runtime=[]}=catalog||{};
 if(!Array.isArray(endpoints)||!endpoints.length||!Array.isArray(priced_at_runtime))throw Error('catalog');
 const match=p=>p?.path===improvePath&&(!p.methods||p.methods.includes('POST'));
 if(priced_at_runtime.some(match))throw Error('variable');
 const rule=endpoints.find(match);
 // GET /v2/credit-prices lists charged calls for the current wallet.
 if(!rule)return 0;
 const rates=[rule,...(rule.variants||[])];
 if(rates.some(r=>r.quantity||r.credits!==rule.credits)||!Number.isSafeInteger(rule.credits)||rule.credits<0)throw Error('price');
 return rule.credits
}

export async function improvePrompt(api,text,wait=ms=>new Promise(done=>setTimeout(done,ms))){
 const response=await api(improvePath,{prompt:text,type:'image',language:'ru'});
 if(!response.ok)throw Object.assign(Error('rejected'),{status:response.status});
 let data=(await response.json()).data;
 const id=data?.task_id;
 if(typeof id!=='string'||!/^[\w-]{1,128}$/.test(id))throw Error('task');
 for(let i=0;;i++){
  if(data?.status==='COMPLETED'){
   const prompt=Array.isArray(data.generated)&&data.generated[0];
   if(typeof prompt!=='string'||/^https?:\/\//i.test(prompt.trim()))throw Error('result');
   return prompt
  }
  if(!['CREATED','PENDING','IN_PROGRESS','PROCESSING','QUEUED'].includes(data?.status)||i>=12)throw Error('task');
  await wait(Math.min(600+i*250,2000));
  const check=await api(improvePath+'/'+id);
  if([429,502,503,504].includes(check.status)){await check.body?.cancel();continue}
  if(!check.ok)throw Error('status');
  data=(await check.json()).data;
  if(data?.task_id!==id)throw Error('different task')
 }
}
