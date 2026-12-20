// Read-only compatibility with earlier Magnific Flow runs.
const safe=value=>typeof value==='string'&&/^[\w-]{1,80}$/.test(value)?value:null;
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
