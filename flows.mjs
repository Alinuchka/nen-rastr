// Only these two private templates are callable. No client-supplied node IDs,
// image references, URLs, credentials or model settings pass through to Magnific.
const templates = {
  ready: {id:'DIiapclpxK', keys:['scena','format'], ids:[
    'input-cdafbe39-dc59-4b76-afe2-407422aa599e',
    'input-8432ea72-4b61-4717-8048-89a687ea8b49-aspectRatio'
  ]},
  invent: {id:'sOC6l8e2GT', keys:['tema','nastroenie','format'], ids:[
    'input-450bd910-a662-4801-a497-a3f4c2cded88',
    'input-207d3c70-8b62-484f-a7a9-b472f655af3e',
    'input-f4a35b87-b57d-485c-84cd-b38dc460a35b-aspectRatio'
  ]}
};
const formats = new Set(['16:9','4:3','1:1','4:5','9:16']);
export function coverRequest({flow,text,mood='',aspect}) {
  if(typeof flow!=='string'||!Object.hasOwn(templates,flow)||!formats.has(aspect)||
     typeof text!=='string'||!text.trim()||text.length>1600||
     typeof mood!=='string'||mood.length>140) throw new TypeError('Invalid cover');
  const {id,keys,ids}=templates[flow];
  const tone=mood.trim();
  const values=flow==='ready'
    ? [text.trim()+(tone?'\nНастроение — '+tone+'.':''),aspect]
    : [text.trim(),tone||'Авто. Подбери настроение и самую выразительную идею по смыслу статьи.',aspect];
  const body=names=>({inputs:Object.fromEntries(names.map((key,i)=>[key,values[i]]))});
  return {path:'/flows/'+id+'/run',payload:body(keys),byId:body(ids)};
}

export function coverPrice(raw,flow) {
  const p=raw?.data??raw;
  const credits=p?.credits;
  if(p?.available===false||!Number.isSafeInteger(credits)||credits<=0||credits>5000)return null;
  const steps=Array.isArray(p.steps)?p.steps:[];
  if(steps.some(s=>!s||s.certainty==='unsupported'))return null;
  let certainty=p.certainty;
  if(!certainty&&steps.length&&steps.every(s=>Number.isSafeInteger(s.credits)&&s.credits>=0)&&
     steps.reduce((sum,s)=>sum+s.credits,0)===credits){
    if(steps.every(s=>s.certainty==='exact'))certainty='exact';
    else if(flow==='invent')certainty='variable';
    else if(steps.every(s=>!s.certainty||s.certainty==='exact')&&steps.filter(s=>s.credits).length===1&&
       steps.some(s=>s.credits===credits&&(s.element_type??s.elementType)==='image-generator'))certainty='exact';
  }
  if(certainty==='exact')return {credits,estimated:false};
  if(flow==='invent'&&['estimated','variable'].includes(certainty))return {credits,estimated:true};
  return null;
}

const safe=value=>typeof value==='string'&&/^[\w-]{1,80}$/.test(value)?value:null;
export function runId(raw){
  const data=raw?.data??raw;
  return safe(data?.workflow_run_identifier??data?.run_id??data?.run_identifier??data?.workflow_run_id??data?.id??data?.identifier);
}
function outputImage(o,depth=0){
  if(!o||depth>5)return;
  if(Array.isArray(o)){
    for(const entry of o){const media=outputImage(entry,depth+1);if(media)return media}
    return;
  }
  if(typeof o==='string')return safe(o)?{id:o}:o.startsWith('https://')?{url:o}:undefined;
  if(typeof o!=='object')return;
  for(const key of ['creation','creations','images','outputs','results','output','files','data',...Object.keys(o).filter(k=>k.startsWith('output-'))]){
    const media=outputImage(o[key],depth+1);if(media)return media;
  }
  const id=safe(o.creation_id??o.creation_identifier??o.identifier??o.id);
  const url=o.download_url??o.original_url??o.url;
  if(id||typeof url==='string')return {id,url};
}
export function coverResult(raw){
  const d=raw?.data??raw;
  const status=String(d?.status||'').toLowerCase();
  if(!d||['failed','canceled','cancelled','error','rejected'].includes(status))return {failed:true};
  if(d.all_terminal===false||(!d.all_terminal&&['running','pending','queued','processing','in_progress','initialized','started','starting'].includes(status)))return {pending:true};
  if(d.all_terminal!==true&&!['completed','succeeded','success','finished','done'].includes(status))return {failed:true};
  // Only inspect finished outputs, never references, input nodes or partial steps.
  const image=outputImage([d.results,d.outputs,d.result,d.output,d.creations]);
  if(!image)return {failed:true};
  const charged=d.charged_credits??d.credits_used??d.credits_spent??d.actual_credits??(d.certainty==='exact'?d.credits:null);
  return {...image,charged:Number.isSafeInteger(charged)&&charged>0?charged:null};
}
