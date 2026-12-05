import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEnv, publicConfiguration, configurationStatus} from '../scripts/config.mjs';
test('parses values without evaluating shell text',()=>{
 assert.deepEqual(parseEnv('A="hello"\nB=$(do-not-run)\n# comment\n'),{A:'hello',B:'$(do-not-run)'});
});
test('private key never becomes public configuration',()=>{
 const input={VITE_APP_ORIGIN:'https://example.com',VITE_CLOUDKIT_CONTAINER:'iCloud.example',VITE_CLOUDKIT_ENVIRONMENT:'development',VITE_CLOUDKIT_API_TOKEN:'cloud',VITE_MAPKIT_TOKEN:'maps',DEEPSEEK_API_KEY:'private',VITE_DEEPSEEK_API_KEY:'accidental'};
 assert.throws(()=>publicConfiguration(input),/private/i);
 delete input.VITE_DEEPSEEK_API_KEY;
 assert.equal(JSON.stringify(publicConfiguration(input)).includes('private'),false);
});
test('requires HTTPS origin without path or credentials',()=>{
 for(const origin of ['http://example.com','https://example.com/path','https://u:p@example.com']) assert.throws(()=>publicConfiguration({VITE_APP_ORIGIN:origin}),/origin/i);
});
test('missing values are explicit and values are not in status',()=>{
 const status=configurationStatus({VITE_CLOUDKIT_API_TOKEN:'sensitive'},{DEEPSEEK_API_KEY:'secret'});
 assert.equal(status.cloudKitToken,true);assert.equal(status.deepSeekKey,true);assert.equal(status.origin,false);
 assert.ok(!JSON.stringify(status).includes('sensitive'));
});
test('CF build needs only origin and never forwards server Apple configuration',()=>{
 const config=publicConfiguration({VITE_APP_ORIGIN:'https://example.com',APPLE_PRIVATE_KEY:'never-public'});
 assert.equal(config.origin,'https://example.com');assert.equal(JSON.stringify(config).includes('never-public'),false);
});
test('rejects any Apple server credential prefixed for browser exposure',()=>{
 for(const key of ['VITE_APPLE_PRIVATE_KEY','VITE_APPLE_CLIENT_SECRET','VITE_SESSION_SECRET'])assert.throws(()=>publicConfiguration({VITE_APP_ORIGIN:'https://example.com',[key]:'sensitive'}),/private/i);
});
