/** Validate syntax only. Never fetch/expand a supplied link or claim this detects all secrets. */
export function validatePublicLink(value:string):{title:string;url:string} {
 let url:URL;try{url=new URL(value);}catch{throw Error('链接：需要完整的 HTTPS 地址。');}
 const host=url.hostname.toLowerCase().replace(/\.$/,'');
 if(value.length>3000||url.protocol!=='https:'||url.username||url.password||!host.includes('.')||host.includes(':')||/^\d+(\.\d+)*$/.test(host)||/(^|\.)(localhost|local|internal|test|invalid)$/.test(host))throw Error('链接：不支持非 HTTPS、凭据、本机或 IP 地址。');
 const secret=/(token|key|auth|signature|password|passwd|secret|credential|session|jwt|code)/i;
 const fragment=url.hash.slice(1);
 for(const params of [url.searchParams,new URLSearchParams(fragment),new URLSearchParams(fragment.split('?').slice(1).join('?'))])for(const key of params.keys())if(secret.test(key))throw Error('链接：疑似含有访问凭据，请移除后再公开。');
 return {title:url.href.slice(0,300),url:url.href};
}
