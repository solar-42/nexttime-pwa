export interface MailSender {sendCode(input:{to:string;code:string;idempotencyKey:string}):Promise<void>}
export class ResendMailSender implements MailSender {
 constructor(private options:{apiKey:string;from:string;fetcher?:typeof fetch;timeoutMs?:number}){}
 async sendCode(input:{to:string;code:string;idempotencyKey:string}){
  const body=JSON.stringify({from:this.options.from,to:[input.to],subject:'NextTime 登录验证码',text:`你的 NextTime 登录验证码是 ${input.code}，10 分钟内有效。若非本人操作，请忽略此邮件。`});
  for(let attempt=0;attempt<2;attempt++){
   const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),this.options.timeoutMs??5000);
   try{const result=await(this.options.fetcher??fetch)('https://api.resend.com/emails',{method:'POST',signal:controller.signal,headers:{Authorization:`Bearer ${this.options.apiKey}`,'Content-Type':'application/json','Idempotency-Key':input.idempotencyKey},body});
    if(result.ok){await result.body?.cancel();return;}
    await result.body?.cancel();if(result.status!==429&&result.status<500)break;
   }catch{/* Retry the same operation once; never log addresses, codes or provider bodies. */}
   finally{clearTimeout(timeout);}
  }
  throw Error('mail_unavailable');
 }
}
