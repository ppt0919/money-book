// Production resource signing on macOS. Only the public key belongs in the project.
import {createPrivateKey,createPublicKey,generateKeyPairSync,createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const [action,build,notes]=process.argv.slice(2);
if(!['init','check','sign'].includes(action) || process.platform!=='darwin')
  throw Error('用法：node 04-scripts/resources-mac.mjs init | check | sign 序号 "更新说明"');
const pin='04-scripts/android-resources.spki';
const service='com.kern.moneybook.resources';
const account='production';
function readKey(){
  const r=spawnSync('/usr/bin/security',['find-generic-password','-s',service,'-a',account,'-w'],{encoding:'utf8'});
  if(r.status===44)return null;
  if(r.status!==0)throw Error('无法访问资源签名钥匙串');
  return createPrivateKey({key:Buffer.from(r.stdout.trim(),'base64'),type:'pkcs8',format:'der'});
}
const spki=key=>createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
let key=readKey();
if(!key && action==='init' && !existsSync(pin)){
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const secret=pair.privateKey.export({type:'pkcs8',format:'der'}).toString('base64');
  // Pass key material on stdin, never in the command line or diagnostic output.
  const result=spawnSync('/usr/bin/security',['-i'],{
    input:`add-generic-password -a ${account} -s ${service} -w ${secret}\n`,
    stdio:['pipe','ignore','ignore']
  });
  if(result.status!==0)throw Error('无法创建钥匙串项目');
  key=readKey();
  if(!key || spki(key)!==spki(pair.privateKey))throw Error('钥匙串回读失败');
}
if(!key)throw Error('未找到生产私钥。请恢复原钥匙串项目，勿覆盖已发行客户端的公钥。');
const pub=spki(key);
if(action==='init' && !existsSync(pin))writeFileSync(pin,pub+'\n',{flag:'wx'});
if(readFileSync(pin,'utf8').trim()!==pub)throw Error('生产私钥和安卓公钥不匹配');
console.log('资源公钥 SHA-256',createHash('sha256').update(Buffer.from(pub,'base64')).digest('hex'));
if(action==='sign'){
  if(!/^[1-9]\d*$/.test(build) || !notes?.trim())throw Error('请提供正整数序号和更新说明');
  const env={PATH:process.env.PATH,MONEYBOOK_PUBLIC_KEY:pub,RESOURCE_BUILD:build,RESOURCE_NOTES:notes};
  execFileSync(process.execPath,['04-scripts/web.mjs'],{env,stdio:'inherit'});
  env.MONEYBOOK_SIGNING_KEY=key.export({type:'pkcs8',format:'pem'});
  execFileSync(process.execPath,['04-scripts/release.mjs'],{env,stdio:'inherit'});
  console.log('已签名：release/web.zip 和 release/description.md');
}
