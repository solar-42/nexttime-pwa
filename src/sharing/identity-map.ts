import {stableId} from '../memories/archive/model';
export const publicationId=(namespace:string,kind:string,id:string)=>stableId(`sharing-1:${namespace}:${kind}:${id}`);
