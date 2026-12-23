// The preview and the request share one Russian description of the layout.
const themes=new Set('holiday quiet play comic warm calm loud dream night party school talk summer autumn minimal'.split(' '));
export function printStyle(mood,layout){
 const lines=[];
 if(layout){
  const hex=v=>{if(typeof v!=='string'||!/^#[\da-f]{6}$/i.test(v))throw Error('color');return v};
  const pct=v=>{if(!Number.isFinite(v)||v<-.5||v>2.5)throw Error('geometry');return Math.round(v*100)+'%'};
  const labels={ellipse:'круг',polygon:'фигура',line:'линия',arch:'арка',signal:'лучи',torn:'бумага',bauble:'шар',wave:'волна',zig:'зигзаг',bolt:'молния',split:'диагональ',ring:'кольцо',heart:'сердце',snow:'снег',grid:'клетка',sparkles:'искры',rain:'дождь',dots:'точки',confetti:'конфетти',drift:'склон',steps:'ступени',orbit:'орбита',flower:'цветок',cloud:'облако',pine:'ель',rays:'лучи',smile:'улыбка',stamp:'марка',burst:'взрыв',leaf:'лист',scribble:'клубок',lune:'луна',rect:'прямоугольник',star:'звезда',paper:'лист бумаги',chat:'реплика',stripe:'полосы',bell:'колокольчик',bow:'бант',beam:'полоса',cross:'крест',arrow:'стрелка',spiral:'спираль',sun:'солнце',ribbon:'лента'};
  const {bg,items,x,y}=layout;
  if(!Array.isArray(items)||items.length>6)throw Error('layout');
  const shapes=items.map(p=>{
   const name=typeof p.kind==='string'&&Object.hasOwn(labels,p.kind)?labels[p.kind]:'элемент';
   if(!Number.isFinite(p.angle)||Math.abs(p.angle)>180)throw Error('angle');
   return name+' '+hex(p.color)+' в точке '+pct(p.x)+' × '+pct(p.y)+', размер '+pct(p.w)+' × '+pct(p.h)+(p.angle?', наклон '+Math.round(p.angle)+'°':'')
  });
  const base=hex(bg),rgb=hex(layout.field||base).slice(1).match(/../g).map(s=>parseInt(s,16));
  const dark=.21*rgb[0]+.72*rgb[1]+.07*rgb[2]<135;
  lines.push('Подложка уже есть в редакторе. Учитывай только её контраст и композицию, не рисуй её. Фон '+bg+(shapes.length?', '+shapes.join(', '):', однотонный')+'. Центр действия в макете — '+pct(x)+' по ширине и '+pct(y)+' по высоте. Оставь небольшие боковые акценты открытыми. '+(dark?'Светлые края силуэта для контраста с тёмной подложкой.':'Выразительные тёмные края силуэта на светлой подложке.'))
 }
 if(mood==='holiday')lines.push('Новогоднее настроение. Если цвет не задан, один красный акцент на предмете из сюжета.');
 lines.push('Одна фотореалистичная вырезка. Прозрачный альфа-канал вокруг силуэта и в просветах. Никаких подложек, белых прямоугольников, рамок, шахматной сетки или интерьера. Только то, что прямо описано. Для отдельного предмета сохрани форму и количество, не добавляй людей. Если описано взаимодействие, покажи его целиком, включая точки контакта. Сохрани запрошенные границы фрагмента и небольшой прозрачный отступ со всех сторон. Чёрно-белая фотография с естественными полутонами, сохрани указанные цветовые акценты. Без растра, обводки, лишних надписей, декораций и падающих теней.');
 return lines.join('\n')
}
export function printRequest({text,aspect,mood,layout},direction=''){
 if(typeof text!=='string'||!text.trim()||text.length>1600||!themes.has(mood)||!['16:9','4:3','1:1','4:5','9:16'].includes(aspect))throw new TypeError('Invalid photo brief');
 const prompt=(direction||text.trim())+'\n\n'+printStyle(mood,layout);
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
