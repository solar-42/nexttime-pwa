import type {SharingEnv} from './types';
import {fail} from './errors';
const encoder=new TextEncoder();
const hex=(value:ArrayBuffer)=>Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,'0')).join('');
const base64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const unbase64=(value:string)=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
export const randomToken=()=>base64(crypto.getRandomValues(new Uint8Array(32)));
export function randomCode(){let n:number;do{n=crypto.getRandomValues(new Uint32Array(1))[0];}while(n>=4294000000);return String(n%1000000).padStart(6,'0');}
async function hmacKey(secret:string){return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
const message=(purpose:string,value:string)=>encoder.encode(JSON.stringify([purpose,value]));
export async function hmac(secret:string,purpose:string,value:string){return hex(await crypto.subtle.sign('HMAC',await hmacKey(secret),message(purpose,value)));}
export async function verifyHmac(secret:string,purpose:string,value:string,digest:string){if(!/^[a-f0-9]{64}$/.test(digest))return false;const bytes=Uint8Array.from(digest.match(/../g)!,h=>parseInt(h,16));return crypto.subtle.verify('HMAC',await hmacKey(secret),bytes,message(purpose,value));}
export function normalizeEmail(value:unknown){if(typeof value!=='string')return fail('invalid_email',400);const email=value.trim().toLowerCase();if(email.length>254||!/^[-a-z0-9.!#$%&'*+/=?^_`{|}~]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email)||email.includes('..')||email.startsWith('.'))return fail('invalid_email',400);return email;}
export async function emailLookup(env:SharingEnv,email:string){if((env.SHARING_EMAIL_KEY?.length??0)<32)return fail('configuration_required',503);return hmac(env.SHARING_EMAIL_KEY!,'email-lookup-v1',normalizeEmail(email));}
async function encryptionKey(env:SharingEnv){if((env.SHARING_EMAIL_KEY?.length??0)<32)return fail('configuration_required',503);return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode('nexttime-email-encryption-v1:'+env.SHARING_EMAIL_KEY)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function encryptEmail(env:SharingEnv,email:string,lookup:string){const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(lookup)},await encryptionKey(env),encoder.encode(email));return `v1.${base64(iv)}.${base64(new Uint8Array(encrypted))}`;}
export async function decryptEmail(env:SharingEnv,value:string,lookup:string){const [version,iv,data,...rest]=value.split('.');if(version!=='v1'||!iv||!data||rest.length)throw Error('invalid_email_ciphertext');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(iv),additionalData:encoder.encode(lookup)},await encryptionKey(env),unbase64(data)));}
