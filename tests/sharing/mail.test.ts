import {test,expect,vi} from 'vitest';
import {ResendMailSender} from '../../server/sharing/mail';
test('mail retries use identical body and idempotency key, without exposing provider errors',async()=>{
 const requests:RequestInit[]=[];const sender=new ResendMailSender({apiKey:'test-only',from:'login@example.test',fetcher:async(_url,init)=>{requests.push(init!);return new Response(requests.length===1?'temporary provider details':'ok',{status:requests.length===1?503:200});}});
 await sender.sendCode({to:'fan@example.test',code:'123456',idempotencyKey:'one-operation'});expect(requests).toHaveLength(2);expect(requests[0].body).toBe(requests[1].body);expect((requests[1].headers as Record<string,string>)['Idempotency-Key']).toBe('one-operation');
 const invalid=new ResendMailSender({apiKey:'test',from:'login@example.test',fetcher:async()=>new Response('sensitive provider response',{status:400})});await expect(invalid.sendCode({to:'fan@example.test',code:'123456',idempotencyKey:'bad'})).rejects.toThrow(/^mail_unavailable$/);
});
test('mail timeouts abort each bounded attempt',async()=>{
 vi.useFakeTimers();let aborted=0;
 const sender=new ResendMailSender({apiKey:'test',from:'login@example.test',timeoutMs:50,fetcher:async(_url,init)=>new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>{aborted++;reject(new DOMException('timeout','AbortError'));}))});
 try{const outcome=expect(sender.sendCode({to:'fan@example.test',code:'123456',idempotencyKey:'timeout'})).rejects.toThrow('mail_unavailable');await vi.advanceTimersByTimeAsync(101);await outcome;expect(aborted).toBe(2);}finally{vi.useRealTimers();}
});
