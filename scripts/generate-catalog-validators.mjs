// Schema-only build tool. Never imports public records into the PWA bundle.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
const require=createRequire(new URL('../../fddm/package.json',import.meta.url));
const Ajv=require('ajv/dist/2020.js');
const formats=require('ajv-formats');
const standalone=require('ajv/dist/standalone/index.js');
const output=new URL('../src/public-catalog/vendor/',import.meta.url);
mkdirSync(output,{recursive:true});
const ajv=new Ajv({strict:false,code:{source:true,esm:true},inlineRefs:true});
formats(ajv);
for(const [version,kind] of [[1,'record'],[2,'record'],[3,'protocol']]) {
  const schema=JSON.parse(readFileSync(new URL(`../../fddm/schemas/v${version}/${kind}.schema.json`,import.meta.url)));
  ajv.addSchema(schema);
}
let source=standalone(ajv,{recordV1:'urn:fddm:schema:v1:record',recordV2:'urn:fddm:schema:v2:record',protocolV3:'urn:fddm:schema:v3:protocol'});
const modules=[...new Set([...source.matchAll(/require\("([^"]+)"\)/g)].map(m=>m[1]))];
for(const path of modules) {
  const name=path.includes('ucs2length')?'ucs2length':path.includes('formats')?'formats':path.endsWith('/equal')?'equal':null;
  if(!name)throw Error('Unreviewed validator runtime '+path);
  let runtime=readFileSync(require.resolve(path),'utf8');
  runtime = name === 'equal' ? 'const module = {exports:{}};\n' + readFileSync(require.resolve('fast-deep-equal'),'utf8') + '\nexport default {default:module.exports};\n' : 'const exports = {};\n'+runtime+'\nexport default exports;\n';
  writeFileSync(new URL(`${name}.js`,output),runtime.replace(/\/\/# sourceMappingURL=.*$/gm,''));
  source=source.replaceAll(`require("${path}")`,name+'Runtime');
  source=`import ${name}Runtime from './${name}.js';\n`+source;
}
writeFileSync(new URL('schemas.js',output),'// Generated from solar-42/fddm v1/v2 records and v3 protocol. Apache-2.0.\n'+source);
writeFileSync(new URL('schemas.d.ts',output),'export function recordV1(value: unknown): boolean;\nexport function recordV2(value: unknown): boolean;\nexport function protocolV3(value: unknown): boolean;\n');
console.log('Generated static catalog validators; no runtime eval or remote schemas.');
