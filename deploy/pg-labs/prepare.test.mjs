import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareLabBundle, LABS } from './prepare.mjs';

const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0,0,0,0]), Buffer.from('WEBP'), Buffer.from([1,2,3])]);
const config = { headers: [{ source: '/(.*)', headers: [
  {key:'X-Content-Type-Options',value:'nosniff'},
  {key:'X-Frame-Options',value:'DENY'},
  {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
  {key:'Content-Security-Policy',value:"frame-ancestors 'none'"}
]}] };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pg-labs-'));
  t.after(async () => rm(root, {recursive:true, force:true}));
  const mascotPath = join(root,'apps/portfolio/public/brand/pg-bot/mascot.webp');
  await mkdir(join(root, 'apps/portfolio/public/brand/pg-bot'), {recursive:true});
  await writeFile(mascotPath, WEBP);
  await mkdir(join(root, 'deploy/pg-labs'), {recursive:true});
  await writeFile(join(root,'deploy/pg-labs/vercel.json'), JSON.stringify(config)+'\n');
  await writeFile(join(root,'deploy/pg-labs/_headers'), "/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: frame-ancestors 'none'\n");
  const htmls = {}, styles = {};
  for (const [lab, hasCss] of Object.entries(LABS)) {
    const folder = join(root, 'apps/portfolio/public/lab',lab);
    await mkdir(folder,{recursive:true});
    const html = Buffer.from(`<html><img src="../../brand/pg-bot/mascot.webp" />${hasCss?'<link rel="stylesheet" href="./visual.css" />':''}<script>window.lab='${lab}'</script></html>`);
    htmls[lab]=html;
    await writeFile(join(folder,'index.html'),html);
    if(hasCss) { styles[lab]=Buffer.from(`/* ${lab} */`);await writeFile(join(folder,'visual.css'),styles[lab]); }
  }
  return {root, htmls, styles, mascotPath};
}

test('four Vercel lab bundles preserve HTML, CSS and WebP byte-for-byte', async t => {
  const f=await fixture(t);
  assert.deepEqual(Object.keys(LABS), ['qa','creator','sprint','budget']);
  for(const lab of Object.keys(LABS)){
    const outputDir=join(f.root,'out',lab);
    const result=await prepareLabBundle({root:f.root,lab,outputDir});
    const expected=['index.html',...(LABS[lab]?['visual.css']:[]),'brand/pg-bot/mascot.webp','_headers','vercel.json'];
    assert.deepEqual(result.files,expected);
    assert.deepEqual(await readFile(join(outputDir,'index.html')),f.htmls[lab]);
    assert.deepEqual(await readFile(join(outputDir,'brand/pg-bot/mascot.webp')),WEBP);
    assert.deepEqual(await readFile(join(outputDir,'vercel.json')),Buffer.from(JSON.stringify(config)+'\n'));
    assert.equal(await readFile(join(outputDir,'_headers'),'utf8'), "/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: frame-ancestors 'none'\n");
    if(LABS[lab]) assert.deepEqual(await readFile(join(outputDir,'visual.css')),f.styles[lab]);
    assert.deepEqual((await readdir(outputDir)).sort(),(LABS[lab]?['index.html','visual.css','brand','_headers','vercel.json']:['index.html','brand','_headers','vercel.json']).sort());
  }
});

test('accepts CRLF headers byte-for-byte but rejects weakened CRLF protection', async t => {
  const { root } = await fixture(t);
  const source = join(root, 'deploy/pg-labs/_headers');
  const crlf = (await readFile(source, 'utf8')).replace(/\n/g, '\r\n');
  await writeFile(source, crlf);
  const outputDir = join(root, 'out', 'qa-crlf');
  await prepareLabBundle({ root, lab: 'qa', outputDir });
  assert.deepEqual(await readFile(join(outputDir, '_headers')), Buffer.from(crlf));
  await writeFile(source, crlf.replace('X-Frame-Options: DENY', 'X-Frame-Options: ALLOWALL'));
  const unsafeOutput = join(root, 'out', 'qa-unsafe');
  await assert.rejects(() => prepareLabBundle({ root, lab: 'qa', outputDir: unsafeOutput }), /Cloudflare Pages/);
  await assert.rejects(() => readFile(join(unsafeOutput, 'index.html')), { code: 'ENOENT' });
});

test('rejects security headers present only under a more specific rule', async t => {
  const { root } = await fixture(t);
  const source = join(root, 'deploy/pg-labs/_headers');
  const good = await readFile(source, 'utf8');
  const misleading = ("/*\n  X-Frame-Options: ALLOWALL\n/private/*\n" + good.slice(3)).replace(/\n/g, '\r\n');
  await writeFile(source, misleading);
  const outputDir = join(root, 'out', 'qa-misleading');
  await assert.rejects(() => prepareLabBundle({ root, lab: 'qa', outputDir }), /Cloudflare Pages/);
  await assert.rejects(() => readFile(join(outputDir, 'index.html')), { code: 'ENOENT' });
  await writeFile(source, good + '  X-Frame-Options: ALLOWALL\n');
  await assert.rejects(() => prepareLabBundle({ root, lab: 'qa', outputDir }), /Cloudflare Pages/);
});

test('rejects unknown labs without path traversal',async t=>{
  const {root}=await fixture(t);
  for(const lab of ['../secret','shotlist','', 'QA']) await assert.rejects(()=>prepareLabBundle({root,lab}),/laborat[oó]rio/i);
});

test('rejects missing mascot before making an output directory',async t=>{
  const f=await fixture(t);await rm(f.mascotPath);
  const outputDir=join(f.root,'out','qa');
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'qa',outputDir}),{code:'ENOENT'});
  await assert.rejects(()=>readFile(join(outputDir,'index.html')),{code:'ENOENT'});
});

test('rejects HTML without exact mascot reference before writing output',async t=>{
  const f=await fixture(t);const outputDir=join(f.root,'out','creator');
  await writeFile(join(f.root,'apps/portfolio/public/lab/creator/index.html'),'<html><img src="bad.webp"></html>');
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'creator',outputDir}),/mascote/);
  await assert.rejects(()=>readFile(join(outputDir,'index.html')),{code:'ENOENT'});
});

test('rejects destination overwrite and preserves existing user data',async t=>{
  const f=await fixture(t);const outputDir=join(f.root,'out','sprint');
  await mkdir(outputDir,{recursive:true});await writeFile(join(outputDir,'important.txt'),'preserve');
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'sprint',outputDir}),{code:'EEXIST'});
  assert.equal(await readFile(join(outputDir,'important.txt'),'utf8'),'preserve');
});

test('rejects weakened frame protection before writing',async t=>{
  const f=await fixture(t);const outputDir=join(f.root,'out','budget');
  await writeFile(join(f.root,'deploy/pg-labs/vercel.json'),JSON.stringify({headers:[{source:'/(.*)',headers:[{key:'Content-Security-Policy',value:"frame-ancestors 'self'"}]}]}));
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'budget',outputDir}),/cabeçalhos/i);
  await assert.rejects(()=>readFile(join(outputDir,'index.html')),{code:'ENOENT'});
});

test('rejects missing visual.css for labs that require it',async t=>{
  const f=await fixture(t);const outputDir=join(f.root,'out','qa');
  await rm(join(f.root,'apps/portfolio/public/lab/qa/visual.css'));
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'qa',outputDir}),{code:'ENOENT'});
});

test('real project source and artwork also build with exact original bytes',async t=>{
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const folder=await mkdtemp(join(tmpdir(),'pg-labs-real-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for(const lab of Object.keys(LABS)){
    const outputDir=join(folder,lab);
    const r=await prepareLabBundle({root,lab,outputDir});
    for(const name of r.files){
      const source=name==='_headers'?join(root,'deploy/pg-labs/_headers')
        : name==='vercel.json'?join(root,'deploy/pg-labs/vercel.json')
        : name==='brand/pg-bot/mascot.webp'?join(root,'apps/portfolio/public/brand/pg-bot/mascot.webp')
        : join(root,'apps/portfolio/public/lab',lab,name);
      assert.deepEqual(await readFile(source),await readFile(join(outputDir,name)));
    }
  }
});


test('fails closed when Cloudflare Pages _headers file is missing', async t => {
  const f = await fixture(t);
  const outputDir = join(f.root, 'out', 'sprint');
  await rm(join(f.root, 'deploy/pg-labs/_headers'));
  await assert.rejects(() => prepareLabBundle({root:f.root,lab:'sprint',outputDir}), {code:'ENOENT'});
  await assert.rejects(() => readFile(join(outputDir,'index.html')), {code:'ENOENT'});
});

test('rejects weakened Cloudflare Pages headers before writing output',async t=>{
  const f=await fixture(t);
  const outputDir=join(f.root,'out','qa');
  await writeFile(join(f.root,'deploy/pg-labs/_headers'), "/*\n  X-Frame-Options: ALLOWALL\n");
  await assert.rejects(()=>prepareLabBundle({root:f.root,lab:'qa',outputDir}),/Cloudflare Pages/);
  await assert.rejects(()=>readFile(join(outputDir,'index.html')),{code:'ENOENT'});
});
