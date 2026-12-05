export function parseEnv(text){
 const out={};
 for(const line of text.split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);if(!m)continue;let value=m[2];if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);out[m[1]]=value;}
 return out;
}
export function publicConfiguration(env){
 if(Object.keys(env).some(k=>k.startsWith('VITE_')&&/DEEPSEEK|SECRET|PRIVATE_KEY|AMAP_SECURITY/i.test(k)))throw Error('Private credential must not have a VITE_ prefix');
 let origin;try{origin=new URL(env.VITE_APP_ORIGIN);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error();}catch{throw Error('Expected HTTPS origin without path or credentials');}
 if(env.VITE_ENABLE_LEGACY_CLOUDKIT!=='true')return {origin:origin.origin};
 const environment=env.VITE_CLOUDKIT_ENVIRONMENT;if(!['development','production'].includes(environment))throw Error('Invalid CloudKit environment');
 for(const key of ['VITE_CLOUDKIT_CONTAINER','VITE_CLOUDKIT_API_TOKEN','VITE_MAPKIT_TOKEN'])if(!env[key]?.trim())throw Error(`Missing ${key}`);
 return {origin:origin.origin,container:env.VITE_CLOUDKIT_CONTAINER,environment,cloudKitToken:env.VITE_CLOUDKIT_API_TOKEN,mapsToken:env.VITE_MAPKIT_TOKEN};
}
export function configurationStatus(env,privateEnv){return {origin:!!env.VITE_APP_ORIGIN,container:!!env.VITE_CLOUDKIT_CONTAINER,environment:!!env.VITE_CLOUDKIT_ENVIRONMENT,cloudKitToken:!!env.VITE_CLOUDKIT_API_TOKEN,mapsToken:!!env.VITE_MAPKIT_TOKEN,deepSeekKey:!!privateEnv.DEEPSEEK_API_KEY};}
