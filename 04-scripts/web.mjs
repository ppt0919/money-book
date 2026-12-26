import {readFile,writeFile,rm,mkdir,copyFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {createPublicKey} from 'node:crypto';

const html=await readFile('01-web/index.html','utf8');
const sw=await readFile('01-web/sw.js','utf8');
const paths=[...sw.matchAll(/'\.\/([^']+)'/g)].map(m=>m[1]);
for(const [,item] of html.matchAll(/(?:src|href)="([^"]+)"/g))
  if(!paths.includes(item))throw Error('离线缓存清单缺少 '+item);
const revision=sw.match(/const CACHE = 'moneybook-v(\d+)'/)?.[1];
const app=await readFile('01-web/js/app.js','utf8');
if(!revision || !html.includes('app.js?v='+revision) || !app.includes('sw.js?v='+revision))
  throw Error('请核对资源版本');
await rm('dist',{recursive:true,force:true});
for(const path of new Set(paths.map(p=>p.split('?')[0]))) {
  if(!/^(index\.html|manifest\.webmanifest|(?:assets|js|css)\/[\w./-]+)$/.test(path)||path.includes('..'))throw Error(path);
  await mkdir(dirname('dist/'+path),{recursive:true});
  await copyFile('01-web/'+path,'dist/'+path);
}
await copyFile('01-web/sw.js','dist/sw.js');
const pinned=await readFile('04-scripts/android-resources.spki','utf8').then(s=>s.trim()).catch(e=>{
  if(e.code!=='ENOENT')throw e;
});
const key=process.env.MONEYBOOK_PUBLIC_KEY || pinned;
if(pinned && key!==pinned)throw Error('配置的公钥与已发行的安卓公钥不一致');
if(key){
  const parsed=createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'});
  if(parsed.asymmetricKeyDetails.namedCurve!=='prime256v1' || parsed.export({type:'spki',format:'der'}).toString('base64')!==key)throw Error('需要 P-256 签名公钥');
  const build=Number(process.env.RESOURCE_BUILD||0);
  if(!Number.isSafeInteger(build)||build<0)throw Error('资源序号无效');
  const file='dist/js/updates.js';
  await writeFile(file,(await readFile(file,'utf8')).replace('__MONEYBOOK_PUBLIC_KEY__',key).replace('__MONEYBOOK_RESOURCE__',String(build)));
}
