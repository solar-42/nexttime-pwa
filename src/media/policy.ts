export function outputDimensions(width:number,height:number,shortSide:720|1080){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<2||height<2)throw Error('无法读取视频尺寸');
 const scale=Math.min(1,shortSide/Math.min(width,height),(shortSide*16/9)/Math.max(width,height));
 return {width:Math.max(2,Math.floor(width*scale/2)*2),height:Math.max(2,Math.floor(height*scale/2)*2)};
}
export function validateOutput(sourceDuration:number,duration:number,sourceAudio:number,audio:number,size:number){
 if(!Number.isFinite(sourceDuration)||sourceDuration<=0||!Number.isFinite(duration)||Math.abs(sourceDuration-duration)>Math.max(.25,sourceDuration*.002)||sourceAudio!==audio||size<=0)throw Error('输出时长、音轨或文件完整性校验未通过');
}
