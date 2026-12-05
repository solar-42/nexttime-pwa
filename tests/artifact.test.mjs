import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectArtifact } from '../scripts/artifact.mjs';

test('rejects a private file even if its name has a benign extension', () => {
  assert.throws(() => inspectArtifact([{ name: '.local/config.txt', bytes: Buffer.from('x') }], []), /Private/);
});
test('rejects a leaked secret without echoing it in the error', () => {
  const secret = 'synthetic-private-key-for-test';
  assert.throws(() => inspectArtifact([{ name: 'assets/app.js', bytes: Buffer.from(`x="${secret}"`) }], [secret]), error => error.message.includes('credential') && !error.message.includes(secret));
});
test('accepts static files without private data', () => {
  assert.equal(inspectArtifact([{ name: 'assets/app.js', bytes: Buffer.from('hello') }], ['synthetic-private-key-for-test']), 1);
});
test('rejects an Apple p8 file and embedded PEM without configured secrets',()=>{
 assert.throws(()=>inspectArtifact([{name:'apple.p8',bytes:Buffer.from('key')}],[]),/private/i);
 assert.throws(()=>inspectArtifact([{name:'app.js',bytes:Buffer.from('-----BEGIN PRIVATE KEY-----')}],[]),/private/i);
});

test('rejects packaged public catalogs and legacy concert records in a compiled bundle',()=>{
 for(const file of [{name:'catalog/performances.json',bytes:Buffer.from('{}')},{name:'assets/app.js',bytes:Buffer.from('id:"fddm-live-0001"')},{name:'snapshot.ndjson.gz',bytes:Buffer.from('x')}])
   assert.throws(()=>inspectArtifact([file],[]),/public catalog/i);
});
