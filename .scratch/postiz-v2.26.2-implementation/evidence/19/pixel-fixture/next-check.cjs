const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const server = spawn(process.execPath, ['/app/node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4516'],{cwd:'/app/apps/frontend',stdio:'inherit'});
const base = 'http://127.0.0.1:4516';
(async() => {
  let ready;
  for(let i=0;i<70;i++){
    try { ready = await fetch(base+'/favicon.ico'); if(ready.ok) break; } catch {}
    await new Promise(done=>setTimeout(done,150));
  }
  assert.ok(ready?.ok);
  for (const [file,marker] of [['f.js','fbq'],['x.js','twq'],['l.js','lintrk']]){
    const response = await fetch(base+'/'+file,{redirect:'manual'});
    const script = await response.text();
    console.log(process.env.PIXEL_CASE,file,response.status,script.startsWith('/* offline ' + marker + ' */'));
    if(process.env.PIXEL_CASE==='configured'){
      assert.equal(response.status,200);assert.ok(script.startsWith('/* offline ' + marker + ' */'));
    }else{
      assert.notEqual(response.status,200);
      assert.ok(!script.includes('old-runtime-script'));
    }
  }
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.kill('SIGTERM'));
