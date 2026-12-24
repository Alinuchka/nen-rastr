// The editable prompt is the entire Seedream prompt. The canvas stays local.
export function printRequest({text,aspect},prompt=text){
 const valid=(value,n)=>typeof value==='string'&&value.trim()&&value.length<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
 if(!valid(text,2500)||!valid(prompt,10000)||!['16:9','4:3','1:1','4:5','9:16'].includes(aspect))throw new TypeError('Invalid prompt');
 return {prompt,transparent_background:true,aspect_ratio:aspect,resolution:'2k',count:1}
}
export function imageRequest({text,count,quality,idea,aspect,direct}){
 if(typeof text!=='string'||!text.trim()||text.length>2500||![1,2,3].includes(count)||!['low','medium'].includes(quality))throw new TypeError('Проверьте описание, качество и число объектов.');
 const theme=JSON.stringify(text.trim());
 let frame;
 if(count===1){
  frame='One and only one isolated photographic subject filling 85 percent of the square frame, exactly as described here: '+theme;
 }else{
  let direction;
  if(idea!==undefined){
   if(typeof idea?.scene!=='string'||!idea.scene.trim()||idea.scene.length>260||!Array.isArray(idea.objects)||idea.objects.length!==count||idea.objects.some(s=>typeof s!=='string'||!s.trim()||s.length>200))throw new TypeError('Проверьте идею коллажа.');
   direction='Stage this precise moment: '+JSON.stringify(idea.scene)+'. Subjects and their details: '+idea.objects.map(s=>JSON.stringify(s)).join(' / ')+'. The action and the eye line take priority.';
  }else if(direct)direction='Photograph exactly the described moment, matching pose, colour, eye line and relative positions. Art brief: '+theme+'.';
  else direction='Russian article topic: '+theme+'. Preserve specifically requested subjects. Otherwise find the tension between a need and what actually happens. Pick the most story-specific visual twist: a telling gesture, swapped roles, a functional substitution, mismatched scale or the trace of someone absent. For grief or trauma use a quiet personal detail with dignity, no gags.';
  const winter=/нов(?:ый|ого|ым|ом|ому)\s+год|новогод|рождеств|дед[ау]?\s+мороз|санта|christmas|new year/i.test(text+' '+(idea?.scene||''));
  frame='Create ONE cohesive photographic cut-paper editorial collage on real transparent alpha. A single decisive moment, one viewpoint and one shared perspective, exactly '+count+' main visual elements in one tightly composed cluster. '+direction+
   ' Direct the actors together. The eyes must look precisely at the other subject, the body leans into the action, fingers reach towards the actual target. Use expressive shifts of scale, shared implied ground, diagonal or nested arrangement, foreground and background. Respect real contact when the story requires it. Otherwise leave a hairline of clear alpha between adjacent silhouettes. Keep all faces, hands and crucial objects legible. Fill the frame with the action. Never a grid, asset sheet, line-up, matching portraits, side-by-side panels, or unrelated floating props.'+
   ' Bold newsprint collage before printing. Real photographic textures. Mostly monochrome people in crisp black and white, with a single intensely coloured focal item. Keep all specified colours accurate. '+(winter?'New Year mood. Vivid scarlet festive detail with real knitted or paper texture, deep forest green as a secondary accent only where needed. ':'')+
   ' No actual floor, furniture except named props, room, scenery or backing paper. Clear transparent space around and through the action. Do not draw any background shapes, paper outlines, grain, ink dots, or type. These will be added in post.';
 }
 return {prompt:frame+' No logos, lettering, cast shadows, violence or nudity. Transparent background.',count:1,transparent_background:true,aspect_ratio:count===1?'1:1':['16:9','4:3','3:4','1:1','9:16'].includes(aspect)?aspect:'16:9',resolution:quality==='medium'?'2k':'1.5k'}
}
