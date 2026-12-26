// Local generation only. Signing keys are supplied by a protected environment.
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const build=Number(process.env.RESOURCE_BUILD);
const notes=process.env.RESOURCE_NOTES?.trim();
if(!process.env.MONEYBOOK_SIGNING_KEY)throw Error('请在受保护的环境中配置资源签名私钥');
const key=createPrivateKey(process.env.MONEYBOOK_SIGNING_KEY);
delete process.env.MONEYBOOK_SIGNING_KEY;
const pub=createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
const script=readFileSync('dist/js/updates.js','utf8');
if(!Number.isSafeInteger(build)||build<=0 || !notes || notes.length>1000 ||
   !script.includes("'"+pub+"'") || !script.includes("Number('"+build+"')"))throw Error('检查签名公钥、资源序号和说明');
const app=readFileSync('dist/js/app.js','utf8');
const native=app.match(/const APP_VERSION = '([\d.]+)'/)[1];
const schema=Number(app.match(/const SCHEMA_VERSION = (\d+)/)[1]);
mkdirSync('release',{recursive:true});
// Never append to the last ZIP. Removed assets must disappear from the next release.
const dir=mkdtempSync('release/.build-');
try {
  execFileSync('zip',['-q','-X','-r','../'+dir+'/web.zip','.'],{cwd:'dist'});
  renameSync(dir+'/web.zip','release/web.zip');
} finally {rmSync(dir,{recursive:true,force:true});}
const sha256=createHash('sha256').update(readFileSync('release/web.zip')).digest('hex');
const payload=Buffer.from(JSON.stringify({
  app:'com.kern.moneybook',target:'android',native,schema,type:'resources',build,sha256,notes,
  url:'https://github.com/ppt0919/money-book/releases/download/web-'+build+'/web.zip'
}));
const signature=sign('sha256',payload,{key,dsaEncoding:'ieee-p1363'}).toString('base64');
writeFileSync('release/description.md',notes+'\n\nmoneybook-'+native+':'+payload.toString('base64')+'.'+signature+'\n');
