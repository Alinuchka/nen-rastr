export function printRequest({text}){
 if(typeof text!=='string'||!text.trim()||text.length>2500||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw new TypeError('Invalid prompt');
 return {prompt:text,transparent_background:true,aspect_ratio:'1:1',resolution:'1.5k',count:1}
}
