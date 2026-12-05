export type PhotoTransform = {scale:number;x:number;y:number};
export type PhotoBounds = {width:number;height:number;imageWidth:number;imageHeight:number};
export function fitPhoto(width:number,height:number,availableWidth:number,availableHeight:number){
  if(width<=0||height<=0)return {width:0,height:0};
  const scale=Math.min(availableWidth/width,availableHeight/height);
  return {width:width*scale,height:height*scale};
}
export function constrainPhoto(value:PhotoTransform,bounds:PhotoBounds):PhotoTransform{
  const scale=Math.max(1,Math.min(5,value.scale));
  const maxX=Math.max(0,(bounds.imageWidth*scale-bounds.width)/2);
  const maxY=Math.max(0,(bounds.imageHeight*scale-bounds.height)/2);
  return {scale,x:maxX?Math.max(-maxX,Math.min(maxX,value.x)):0,y:maxY?Math.max(-maxY,Math.min(maxY,value.y)):0};
}
export function zoomPhoto(value:PhotoTransform,scale:number,point:{x:number;y:number},bounds:PhotoBounds){
  const next=Math.max(1,Math.min(5,scale));const ratio=next/value.scale;
  return constrainPhoto({scale:next,x:point.x-(point.x-value.x)*ratio,y:point.y-(point.y-value.y)*ratio},bounds);
}
