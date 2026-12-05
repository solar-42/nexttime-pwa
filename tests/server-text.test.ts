import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { TextStore, parseTextWrite } from '../server/text';
function database(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../migrations/0002_text.sql',import.meta.url),'utf8'));
 return {prepare(sql:string){let args:unknown[]=[];return {bind(...values:unknown[]){args=values;return this;},async first(){return sqlite.prepare(sql).get(...args as any[])??null;},async run(){const out=sqlite.prepare(sql).run(...args as any[]);return {meta:{changes:Number(out.changes)}};}};}};
}
describe('per-user versioned text probe',()=>{
 it('starts empty and preserves UTF-8 text on read',async()=>{const store=new TextStore(database() as any);expect(await store.read('a')).toEqual({text:'',revision:0});expect(await store.write('a',{text:'现场 🎵',baseRevision:0})).toMatchObject({text:'现场 🎵',revision:1});expect(await store.read('a')).toMatchObject({text:'现场 🎵',revision:1});});
 it('isolates two users and rejects stale writes without replacing data',async()=>{const store=new TextStore(database() as any);await store.write('a',{text:'A',baseRevision:0});await store.write('b',{text:'B',baseRevision:0});expect(await store.write('a',{text:'lost',baseRevision:0})).toBeNull();expect(await store.read('a')).toMatchObject({text:'A',revision:1});expect(await store.read('b')).toMatchObject({text:'B',revision:1});});
 it('only accepts one update of an observed revision',async()=>{const store=new TextStore(database() as any);await store.write('a',{text:'one',baseRevision:0});const results=await Promise.all([store.write('a',{text:'two',baseRevision:1}),store.write('a',{text:'three',baseRevision:1})]);expect(results.filter(Boolean)).toHaveLength(1);expect((await store.read('a')).revision).toBe(2);});
 it('rejects invalid bodies and never accepts caller supplied identity',()=>{for(const body of [null,[],{text:7,baseRevision:0},{text:'x',baseRevision:-1},{text:'x',baseRevision:0.5},{text:'x',baseRevision:0,userId:'other'},{text:'x'.repeat(10001),baseRevision:0}])expect(()=>parseTextWrite(body)).toThrow();expect(parseTextWrite({text:'',baseRevision:2})).toEqual({text:'',baseRevision:2});});
});
