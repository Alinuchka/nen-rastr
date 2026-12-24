export function printRequest({text}){
 if(typeof text!=='string'||!text.trim()||text.length>2500||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw new TypeError('Invalid prompt');
 const prompt=text.trim()+'\nТолько описанное. Сохрани количество, действия, контакт, направление взгляда, цвет, материал, стиль и кадрирование. Если стиль не задан — реалистичное фото. Без случайной обрезки. Прозрачный фон, без подложки, шахматной сетки, падающей тени, обводки и растра.';
 return {prompt,transparent_background:true,aspect_ratio:'1:1',resolution:'1.5k',count:1}
}
