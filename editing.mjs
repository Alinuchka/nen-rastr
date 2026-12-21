// A remote ID is never accepted from the browser. The server binds uploaded
// images, masks and returned design blocks to the active team member.
const validId=s=>typeof s==='string'&&/^[\w-]{1,80}$/.test(s);
export const editPaths={retouch:'/images/retouch',layers:'/designs/auto-layers'};
export function editRequest(flow,image,mask,text){
 if(!validId(image))throw Error('Фото недоступно.');
 if(flow==='layers')return {creation_id:image,num_layers:4,separate_texts:false,vectorize:false,name:'НЭН Фотосцена'};
 if(flow!=='retouch'||!validId(mask)||image===mask||typeof text!=='string'||!text.trim()||text.length>1100)throw Error('Опишите, что должно появиться в выделенной области.');
 return {creation_id:image,mask_creation_id:mask,mode:'replace',edit_type:'precise',model:'retouch-precise-ideogram-4-5',
  prompt:'Replace only the selected object with: '+text.trim()+'. Match its position, scale, the direction of light, perspective, and any contact with hands and surrounding subjects. Natural photographic details. Match the original monochrome and any explicitly requested colour. No lettering, graphic effects, outlines, grain or halftone.'}
}
export async function readPNG(req){
 const max=12*1024*1024;
 if(req.headers.get('content-type')!=='image/png'||Number(req.headers.get('content-length'))>max)return null;
 const stream=req.body?.getReader();if(!stream)return null;
 const chunks=[];let n=0;
 for(;;){
  const {done,value}=await stream.read();if(done)break;
  n+=value.length;if(n>max){await stream.cancel();return null}
  chunks.push(value)
 }
 const blob=new Blob(chunks,{type:'image/png'});
 if(n<45)return null;
 const header=new Uint8Array(await blob.slice(0,24).arrayBuffer());
 if(![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>header[i]===v))return null;
 const view=new DataView(header.buffer),w=view.getUint32(16),h=view.getUint32(20);
 if(w<8||h<8||w>4096||h>4096||w*h>8500000)return null;
 return {blob,w,h}
}
async function uploadProblem(res,stage){
 const payload=await res.json().catch(()=>({}));
 const code=String(payload?.code||'');
 const fields=Object.keys(payload?.details?.errors||{}).filter(k=>['mime_type','count','size','folder_reference','visible','uploads','file_name'].includes(k));
 const msg=String(payload?.message||'').toLowerCase();
 const reason={project_archived:'Проект в архиве.',personal_project_disabled:'Личный проект отключён.',invalid_folder_reference:'Неизвестная папка.',insufficient_scope:'Ключ не имеет права на загрузку.',subscription_required:'Тариф не поддерживает загрузку.',rate_limited:'Лимит запросов исчерпан.'}[code]||
  (/organi[sz]ation|business|enterprise/.test(msg)?'Нужен доступ организации.':/folder|project/.test(msg)?'Недоступна папка.':/scope|permission/.test(msg)?'Недостаточно прав для загрузки.':/plan|subscription/.test(msg)?'Ограничение тарифа.':'');
 const detail=/^[a-z][a-z_]{1,48}$/.test(code)?' · '+code:'';
 return Error(('Magnific '+stage+' ('+res.status+detail+'). '+reason+' '+fields.join(', ')).trim())
}
export async function uploadPNG(api,blob,reference){
 // "personal" is a display alias, not an upload destination. Resolve references
 // with the active key. Never guess a shared workspace or a random first item.
 const requestTarget=folder_reference=>api('/uploads',{folder_reference,mime_type:'image/png',count:1});
 let folder_reference=reference,request;
 if(validId(reference)&&reference!=='personal')request=await requestTarget(reference);
 if(!request){
  const listing=await api('/projects?visibility=private');
  if(!listing.ok)throw Error('Magnific не вернул личные проекты ('+listing.status+').');
  const list=(await listing.json()).data;
  const roots=(Array.isArray(list)?list:[]).filter(p=>validId(p?.reference)&&!p.parent_reference);
  const byType=roots.filter(p=>p.type==='project_default');
  const byName=roots.filter(p=>/^(personal|личный|личное)$/i.test(p.name));
  const byRastr=roots.filter(p=>/^(nen|нэн)[ -]?(rastr|растр)$/i.test(p.name));
  const matches=[byRastr,byType,byName].find(group=>group.length===1);
  if(!matches)throw Error('Magnific не указал личный проект. Укажите MAGNIFIC_FOLDER в настройках Растра.');
  folder_reference=matches[0].reference;
  request=await requestTarget(folder_reference)
 }
 if(request.status===403&&reference){
  // Individual plans can upload to their own default destination but do not
  // have the organization permission for specifying a project explicitly.
  const account=await api('/account');
  if(account.ok&&(await account.json()).data?.credits?.scope==='personal'){
   const personal=await requestTarget(undefined);
   if(personal.status===422){
    const required=await personal.clone().json().catch(()=>({}));
    if(required?.details?.errors?.folder_reference)throw await uploadProblem(request,'отклонил личную папку')
   }
   folder_reference=undefined;request=personal
  }
 }
 if(!request.ok)throw await uploadProblem(request,'не выдал адрес загрузки');
 const target=(await request.json()).data?.uploads?.[0];
 if(!target?.upload_url||!target.path||target.mime_type!=='image/png')throw Error('Magnific не принял формат PNG.');
 const u=new URL(target.upload_url);
 if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)(storage\.googleapis\.com|storage\.cloud\.google\.com|amazonaws\.com|r2\.cloudflarestorage\.com|freepik\.com|magnific\.com|pikaso\.me|cdnpk\.net)$/i.test(u.hostname))throw Error('Адрес загрузки Magnific не поддерживается.');
 const put=await fetch(u,{method:'PUT',body:blob,headers:{'Content-Type':'image/png'},redirect:'manual',signal:AbortSignal.timeout(45000)});
 if(!put.ok)throw Error('Не удалось передать PNG в Magnific ('+put.status+').');
 const complete=await api('/uploads/finalize',{folder_reference,visible:false,uploads:[{path:target.path,file_name:'Rastr.png'}]});
 if(!complete.ok)throw await uploadProblem(complete,'не завершил загрузку');
 const result=(await complete.json()).data?.results?.find(r=>r.path===target.path);
 if(!validId(result?.creation_id)||result.status==='failed')throw Error('Magnific не обработал PNG.');
 return result.creation_id
}
export function designParts(data){
 const page=data?.pages?.[0],parts=[];
 const url=data?.design?.web_url;
 const web=typeof url==='string'&&/^https:\/\/(?:www\.)?magnific\.com\//i.test(url)?url:null;
 const w=page?.width,h=page?.height;
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return {parts,web};
 function add(blocks,ox=0,oy=0,depth=0){
  if(!Array.isArray(blocks)||depth>6)return;
  for(const block of blocks){
   if(!block||block.hidden||block.visible===false||block.opacity===0||parts.length>=12)continue;
   const box=block.box||block,x=Number(box.x)+ox,y=Number(box.y)+oy;
   if(!Number.isFinite(x+y))continue;
   if(block.children?.length){add(block.children,x,y,depth+1);continue}
   const id=block.creation_identifier,W=box.width,H=box.height;
   if(!validId(id)||!Number.isFinite(W+H)||W<=0||H<=0||W>4*w||H>4*h)continue;
   parts.push({id,x:(x+W/2)/w,y:(y+H/2)/h,width:W/w,height:H/h,rotation:Number(block.rotation)||0,
    name:typeof block.name==='string'?block.name.slice(0,55):''})
  }
 }
 add(page.blocks);
 return {parts,web}
}
