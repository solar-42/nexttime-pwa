// SPDX-License-Identifier: Apache-2.0
export function parseJson(input,{maxBytes=16*1024*1024,maxDepth=64}={}) {
  if((typeof input === 'string' ? new TextEncoder().encode(input).length : input.byteLength)>maxBytes)throw new Error('JSON exceeds byte limit');
  const text=typeof input==='string'?input:new TextDecoder('utf-8',{fatal:true}).decode(input);
  let pos=0;
  const space=()=>{while(/[\t\r\n ]/.test(text[pos]??'x'))pos++;};
  const string=()=>{
    const start=pos++;let escaped=false;
    while(pos<text.length) {const c=text[pos++];if(!escaped && c==='"')return JSON.parse(text.slice(start,pos));if(!escaped&&c==='\\')escaped=true;else escaped=false;}
    throw new Error('Unterminated JSON string');
  };
  function value(depth) {
    if(depth>maxDepth)throw new Error('JSON depth limit exceeded');space();
    const c=text[pos];
    if(c==='"')return string();
    if(c==='{' || c==='[') {
      const object=c==='{',out=object?{}:[],keys=new Set(),end=object?'}':']';pos++;space();
      if(text[pos]===end){pos++;return out;}
      while(true) {
        space();let key;
        if(object) {if(text[pos]!=='"')throw new Error('Invalid JSON object key');key=string();if(keys.has(key))throw new Error('Duplicate JSON key');keys.add(key);space();if(text[pos++]!==':')throw new Error('Missing JSON colon');}
        const item=value(depth+1);
        if(object)Object.defineProperty(out,key,{value:item,enumerable:true,writable:true,configurable:true});else out.push(item);
        space();const sep=text[pos++];if(sep===end)return out;if(sep!==',')throw new Error('Invalid JSON delimiter');
      }
    }
    const match=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(pos));
    if(!match)throw new Error('Invalid JSON value');pos+=match[0].length;const out=JSON.parse(match[0]);
    if(typeof out==='number'&&!Number.isFinite(out))throw new Error('Non-finite JSON number');return out;
  }
  const result=value(0);space();if(pos!==text.length)throw new Error('Trailing JSON data');return result;
}
