import {test,expect} from 'vitest';
import {createServiceHarness} from './service-harness';
import {operatorPlan,applyOperatorPlan} from '../../server/sharing/invitations';
import {requirePublisher} from '../../server/sharing/auth';
test('operator invite and revoke preserve identity, role grants are audited and unavailable over HTTP',async()=>{const h=createServiceHarness();try{
 const invite=await operatorPlan(h.env,{action:'invite',email:'operator@example.test'},1796536800);await applyOperatorPlan(h.db,invite);expect(h.sqlite.prepare('SELECT state FROM publisher_invites').get()!.state).toBe('active');
 const c=await(await h.post('/api/publisher/auth/challenges',{email:'operator@example.test'})).json() as any;const r=await h.post('/api/publisher/auth/verify',{challengeId:c.challengeId,code:h.mail[0].code});const cookie=r.headers.get('set-cookie')!.split(';')[0];const body=await r.json() as any;
 await expect(requirePublisher(new Request('https://nexttime.test',{headers:{Cookie:cookie}}),h.env,{now:()=>1796536800,capability:'review'})).rejects.toThrow('review_not_allowed');
 await applyOperatorPlan(h.db,await operatorPlan(h.env,{action:'role',publisherId:body.publisher.id,role:'reviewer'},1796536800));expect((await requirePublisher(new Request('https://nexttime.test',{headers:{Cookie:cookie}}),h.env,{now:()=>1796536800,capability:'review'})).role).toBe('reviewer');
 await applyOperatorPlan(h.db,await operatorPlan(h.env,{action:'revoke',email:'operator@example.test'},1796536800));expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM publisher_identities').get()!.n).toBe(1);expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM publisher_operator_events WHERE action='role'").get()!.n).toBe(1);expect((await h.post('/api/publisher/role',{role:'admin'})).status).toBe(404);
 }finally{h.close();}});
test('unknown publisher cannot be assigned a role or produce a success audit',async()=>{const h=createServiceHarness();try{await expect(applyOperatorPlan(h.db,await operatorPlan(h.env,{action:'role',publisherId:crypto.randomUUID(),role:'admin'},1796536800))).rejects.toThrow('operator_target_missing');expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM publisher_operator_events').get()!.n).toBe(0);}finally{h.close();}});
