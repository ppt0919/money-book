import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {watch} from 'node:fs';
import {extname} from 'node:path';

const preview=process.argv.includes('--preview');
if(preview)await import('./web.mjs');
const root=preview?'dist':'01-web';
const host=preview?'127.0.0.1':process.env.HOST||'127.0.0.1';
const port=preview?8890:Number(process.env.PORT||5173);
const clients=new Set();
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  res.setHeader('Cache-Control','no-store');
  if(!preview && path==='/__changes'){
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.write(': ready\n\n');clients.add(res);req.on('close',()=>clients.delete(res));return;
  }
  const file=path==='/'?'/index.html':path;
  if(!(preview && file==='/sw.js') && !/^\/(?:index\.html|manifest\.webmanifest|(?:assets|js|css)\/[\w./-]+)$/.test(file) || !mime[extname(file)] || file.includes('..')){
    res.writeHead(404).end();return;
  }
  try {
    let data=await readFile(root+file);
    if(!preview && file==='/index.html')data=data.toString().replace('<head>','<head><script>window.__MB_DEV=true;new EventSource("/__changes").onmessage=()=>location.reload()</script>').replace('<title>','<title>开发 · ');
    res.writeHead(200,{'Content-Type':mime[extname(file)]+';charset=utf-8'}).end(data);
  }catch { res.writeHead(404).end(); }
});
server.listen(port,host,()=>console.log((preview?'小鳄有余':'开发预览')+' http://'+host+':'+port+'/'));
server.on('error',error=>{console.error('启动失败',error.code);process.exit(1);});
let timer;
if(!preview)watch('01-web',{recursive:true},()=>{
  clearTimeout(timer);
  timer=setTimeout(()=>{for(const client of clients)client.write('data: reload\n\n');},200);
});
