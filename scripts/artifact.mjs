import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parseEnv } from './config.mjs';

export function inspectArtifact(files, secrets) {
  for (const file of files) {
    if (file.name.startsWith('catalog/') || /\.(?:ndjson(?:\.gz)?|nexttime)$/.test(file.name) || (/\.(?:js|json)$/.test(file.name) && /fddm-live-[0-9]{4}/.test(file.bytes.toString()))) throw Error('Bundled public catalog in build artifact');
    if (file.name.split('/').some(part => part.startsWith('.')) || /(?:\.env|\.pem|\.key|\.p8|\.map)$/.test(file.name)) throw Error('Private file in build artifact');
    if(file.bytes.includes(Buffer.from('-----BEGIN PRIVATE KEY-----')))throw Error('Private key material in build artifact');
    for (const secret of secrets.filter(value => value?.length >= 8)) {
      if (file.bytes.includes(Buffer.from(secret))) throw Error('Private credential detected in build artifact');
    }
  }
  return files.length;
}

export async function checkDist(root = resolve(fileURLToPath(new URL('..', import.meta.url)))) {
  const files = [];
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = resolve(path, entry.name);
      if (entry.isSymbolicLink()) throw Error('Symbolic link in build artifact');
      if (entry.isDirectory()) await walk(name);
      else files.push({ name: relative(resolve(root, 'dist'), name), bytes: await readFile(name) });
    }
  }
  await walk(resolve(root, 'dist'));
  const secrets = [];
  for (const filename of ['.local/validation.env', '.local/cloudflare.env', '.dev.vars', '.local/apple.env']) {
    let raw;
    try { raw = await readFile(resolve(root, filename), 'utf8'); } catch (error) { if(error.code==='ENOENT')continue; throw error; }
    const env = parseEnv(raw);
    for (const [key, value] of Object.entries(env)) if (/TOKEN|KEY|SECRET/.test(key)) secrets.push(value);
  }
  try { const amap = JSON.parse(await readFile(resolve(root, '.local/amap-secrets.json'), 'utf8')); secrets.push(amap.AMAP_SECURITY_CODE); } catch(error) { if(error.code !== 'ENOENT') throw error; }
  inspectArtifact(files, secrets);
  for (const name of ['index.html', 'sw.js', 'manifest.webmanifest', 'memories.html', 'validation.html', 'product.webmanifest', '_headers', 'amap-test.html']) {
    if (!files.some(file => file.name === name)) throw Error(`Missing build file: ${name}`);
  }
  if (files.find(file => file.name === 'sw.js').bytes.includes(Buffer.from('mapkit-diagnostics'))) throw Error('Diagnostics must not be precached');
  if (files.find(file => file.name === 'sw.js').bytes.includes(Buffer.from('amap-test'))) throw Error('AMap test must not be precached');
  const manifest = JSON.parse(files.find(file => file.name === 'manifest.webmanifest').bytes.toString());
  if (manifest.id !== '/' || manifest.start_url !== '/validation' || manifest.display !== 'standalone') throw Error('Invalid PWA identity');
  for (const icon of manifest.icons) {
    if (!files.some(file => '/' + file.name === icon.src)) throw Error('Missing manifest icon');
  }
  const product = JSON.parse(files.find(file => file.name === 'product.webmanifest').bytes.toString());
  if (product.id !== '/memories.html' || product.start_url !== '/' || product.display !== 'standalone') {
    throw Error('Invalid product PWA identity');
  }
  for (const [name, expected] of [
    ['index.html', '/product.webmanifest'], ['memories.html', '/product.webmanifest'], ['validation.html', '/manifest.webmanifest'],
  ]) {
    const page = files.find(file => file.name === name).bytes.toString();
    const manifests = [...page.matchAll(/<link rel="manifest" href="([^"]+)"/g)].map(match => match[1]);
    if (manifests.length !== 1 || manifests[0] !== expected) throw Error(`Invalid manifest in ${name}`);
  }
  const report = { checkedAt: new Date().toISOString(), privateCredentialsAbsent: true, fileCount: files.length,
    files: files.map(file => ({ path: file.name, bytes: file.bytes.length, sha256: createHash('sha256').update(file.bytes).digest('hex') })) };
  await mkdir(resolve(root, 'artifacts'), { recursive: true });
  await writeFile(resolve(root, 'artifacts/build-manifest.json'), JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await checkDist();
    console.log(`Checked ${result.fileCount} static files: manifest/icons present; no configured private credentials found.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
