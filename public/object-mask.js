// This module runs on the editor's device. Network requests fetch only the
// pinned runtime and public model files. Pixels stay in this dedicated worker.
let ready;
async function loadModel(){
 const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');
 lib.env.allowLocalModels=false;
 lib.env.backends.onnx.wasm.numThreads=1;
 lib.env.backends.onnx.wasm.proxy=false;
 lib.env.backends.onnx.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
 const name='Xenova/slimsam-77-uniform';
 const [model,processor]=await Promise.all([
  lib.SamModel.from_pretrained(name,{dtype:'q8',device:'wasm'}),
  lib.AutoProcessor.from_pretrained(name)
 ]);
 return {lib,model,processor}
}
self.onmessage=async e=>{
 try{
  const {w,h,rgb,box,point,inside,click}=e.data;
  const {lib,model,processor}=await (ready??=loadModel());
  const image=new lib.RawImage(new Uint8ClampedArray(rgb),w,h,3);
  const inputs=await processor(image);
  const [ch,cw]=inputs.reshaped_input_sizes[0];
  // SAM encodes a positive point and two box corners as labels 1, 2, 3.
  const coords=(click?point:[...point,...box]).map((v,i)=>v*(i%2?ch/h:cw/w));
  const labels=click?BigInt64Array.of(1n):BigInt64Array.of(1n,2n,3n);
  const input_points=new lib.Tensor('float32',new Float32Array(coords),[1,1,labels.length,2]);
  const input_labels=new lib.Tensor('int64',labels,[1,1,labels.length]);
  const results=await model({...inputs,input_points,input_labels});
  const processed=await processor.post_process_masks(results.pred_masks,inputs.original_sizes,inputs.reshaped_input_sizes);
  const masks=processed[0].data,scores=results.iou_scores.data,n=w*h;
  let best=-Infinity,chosen=-1;
  const area=inside.reduce((sum,v)=>sum+v,0);
  for(let m=0;m<scores.length;m++){
   let hit=0,total=0;
   for(let j=0;j<n;j++)if(masks[m*n+j]){total++;hit+=inside[j]}
   if(click&&(!masks[m*n+point[1]*w+point[0]]||total>n*.94))continue;
   if(hit<(click?12:Math.max(12,area*.035))||hit<total*.56)continue;
   const score=click?scores[m]-.22*total/n:scores[m]+.55*hit/(total+area-hit)-.7*(1-hit/total);
   if(score>best){best=score;chosen=m}
  }
  if(chosen<0)throw Error('Empty mask');
  const data=new Uint8Array(n);
  for(let j=0;j<n;j++)data[j]=masks[n*chosen+j]?255:0;
  self.postMessage({data},[data.buffer])
 }catch{self.postMessage({unavailable:true})}
}
