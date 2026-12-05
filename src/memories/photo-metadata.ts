import { validPoint, type Point } from './places';

export interface PhotoMetadata { time?: string; point?: Point }
export function exifLocalTime(value: unknown): string {
  if(typeof value !== 'string')return '';
  const match=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if(!match)return '';
  const [,year,month,day,hour,minute,second]=match;const numbers=match.slice(1).map(Number);
  const [y,m,d,h,min,s]=numbers;
  if(y<1000||m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||h>23||min>59||s>59)return '';
  // EXIF records the camera's local wall-clock time. Do not shift it to the browsing device's timezone.
  return `${year}-${month}-${day}T${hour}:${minute}`;
}
export function isPhoto(file:File){return file.type.startsWith('image/')||/\.(jpe?g|heic|heif|png|webp|avif|tiff?)$/i.test(file.name);}
export async function readPhotoMetadata(file:File):Promise<PhotoMetadata>{
  if(!isPhoto(file)||file.size>24*1024*1024)return {};
  try {
    const {parse}=await import('exifr');
    const data=await parse(new Uint8Array(await file.arrayBuffer()),{
      pick:['DateTimeOriginal','CreateDate','GPSLatitude','GPSLatitudeRef','GPSLongitude','GPSLongitudeRef'],
      reviveValues:false,icc:false,iptc:false,xmp:false,
    });
    const time=exifLocalTime(data?.DateTimeOriginal)||exifLocalTime(data?.CreateDate);
    const point={lat:data?.latitude,lng:data?.longitude,system:'WGS84' as const};
    return {...(time?{time}:{}),...(validPoint(point)?{point}:{})};
  } catch { return {}; }
}

export async function fillPhotoFields(files:File[],draft:{time:string;place:string},signal:AbortSignal,dependencies?:{
  read:(file:File)=>Promise<PhotoMetadata>;
  locate:(point:Point,signal:AbortSignal)=>Promise<string>;
}){
  const result={timeFilled:false,placeFilled:false,locationFailed:false};
  const read=dependencies?.read??readPhotoMetadata;
  let point:Point|undefined;
  for(const file of files){
    if(signal.aborted||draft.time.trim()&&(draft.place.trim()||point))break;
    if(!isPhoto(file))continue;
    const metadata=await read(file).catch(()=>({} as PhotoMetadata));
    if(signal.aborted)return result;
    if(!draft.time.trim()&&metadata.time){draft.time=metadata.time;result.timeFilled=true;}
    if(!draft.place.trim()&&!point&&metadata.point)point=metadata.point;
  }
  if(!signal.aborted&&!draft.place.trim()&&point){
    try {
      const locate=dependencies?.locate??(await import('../amap/geocoding')).photoAddress;
      signal.throwIfAborted();
      const address=await locate(point,signal);
      if(!signal.aborted&&!draft.place.trim()&&address.trim()){
        draft.place=address.trim().slice(0,160);result.placeFilled=true;
      }
    }catch {if(!signal.aborted)result.locationFailed=true;}
  }
  return result;
}
