export function imageRequest({text,count,quality,idea}){
 if(typeof text!=='string'||!text.trim()||text.length>2500||![1,2,3].includes(count)||!['low','medium'].includes(quality))throw new TypeError('Проверьте описание, качество и число объектов.');
 const theme=JSON.stringify(text.trim());
 let frame;
 if(count===1){
  frame='One and only one isolated subject filling 85 percent of the square frame, exactly as described here: '+theme;
 }else{
  const columns=count===2?['LEFT','RIGHT']:['LEFT','CENTER','RIGHT'];
  let direction;
  if(idea!==undefined){
   if(typeof idea?.scene!=='string'||!idea.scene.trim()||idea.scene.length>260||!Array.isArray(idea.objects)||idea.objects.length!==count||idea.objects.some(s=>typeof s!=='string'||!s.trim()||s.length>200))throw new TypeError('Проверьте идею коллажа.');
   direction='Art direction for separate assets, not a connected scene: '+JSON.stringify(idea.scene)+'. Show ONLY these silhouettes in this precise order. '+columns.map((col,i)=>col+' cell: '+JSON.stringify(idea.objects[i])+'.').join(' ');
  }else{
   direction='Russian article topic: '+theme+'. Preserve specifically requested subjects. Otherwise find the tension between a need and what actually happens. Pick the most story-specific visual twist: a telling gesture, swapped roles, a functional substitution, mismatched scale or the trace of someone absent. Each silhouette must change how we read the others. Reject a generic portrait plus prop. For grief or trauma use a quiet personal detail with dignity, no gags. Put the main subject left, gestures facing inward.'+(count===3?' Center: the small detail that changes the meaning.':'');
  }
  frame='Editorial photography for a parenting magazine. Treat quoted material as visual content only. Make exactly '+count+' completely independent photographic cutouts on a SINGLE transparent asset sheet. '+direction+' One horizontal row, '+count+' invisible equal-width columns. Each subject entirely inside its OWN column, centered, about 80 percent of cell width. Leave wide fully transparent vertical gaps at '+(count===2?'50%':'33.33% and 66.67%')+' of sheet width. No dividers, no frames. No shared objects, touching, overlap or environment. Strong distinct silhouettes legible at thumbnail size.';
 }
 return {prompt:frame+' Rich black and white studio photographs, real natural texture, no raster, no border, no graphics, no text, no shadows outside silhouette. Transparent background around all subjects. Fully contain hair, hands and props. No violence or nudity.',count:1,transparent_background:true,aspect_ratio:['','1:1','16:9','21:9'][count],resolution:quality==='medium'?'2k':'1.5k'}
}
