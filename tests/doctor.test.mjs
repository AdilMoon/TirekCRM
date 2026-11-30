import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnose,runCommand,localUrl,options,composeServices} from '../scripts/doctor.mjs';

const rows=['postgres','api','web','caddy'].map(Service=>({Service,State:'running',Health:Service==='caddy'?'':'healthy'}));
const healthy={code:0,stdout:'{"status":"ok","service":"tirek-api"}\n200'};
function runner(overrides={}){
 const calls=[];
 const run=async(file,args,config)=>{
  calls.push({file,args,config});
  const key=file==='wsl.exe'?'wsl':args.includes('version')?'docker':args.includes('compose')?'compose':'https';
  return overrides[key]??(key==='docker'?{code:0,stdout:'29.9.3\n'}:key==='compose'?{code:0,stdout:rows.map(row=>JSON.stringify(row)).join('\n')}:key==='wsl'?{code:0,stdout:'private distro names'}:healthy);
 };
 return {calls,run};
}
test('healthy project needs four ready services and a verified TLS health identity, without a WSL probe',async()=>{
 const fake=runner();const report=await diagnose({run:fake.run,exists:()=>true,platform:'win32'});
 assert.equal(report.ok,true);assert.deepEqual(report.checks.map(row=>row.id),['config','docker','postgres','api','web','caddy','https']);
 assert.ok(fake.calls.every(call=>!call.args.some(arg=>['up','stop','restart','exec','config','--insecure','-k'].includes(arg))));
 assert.ok(!fake.calls.some(call=>call.file==='wsl.exe'));
 assert.ok(fake.calls[0].args.includes('desktop-linux'));
 assert.ok(fake.calls.at(-1).args.includes('--noproxy'));
 assert.equal(fake.calls.at(-1).args[0],'--disable','Ignore .curlrc, including options that could disable certificate verification');
});
test('hung Docker and WSL are reported without exposing command output or configuration',async()=>{
 const secret='DO_NOT_PRINT_FAKE_PASSWORD';const fake=runner({docker:{code:null,timedOut:true,stdout:secret},wsl:{code:null,timedOut:true,stdout:secret},https:{code:60,stdout:secret}});
 const report=await diagnose({run:fake.run,exists:()=>true,platform:'win32'});
 assert.equal(report.ok,false);assert.equal(report.checks.find(row=>row.id==='wsl').status,'FAIL');
 assert.equal(report.checks.find(row=>row.id==='compose').status,'SKIP');assert.ok(!JSON.stringify(report).includes(secret));
 assert.match(report.checks.find(row=>row.id==='https').message,/сертификат/i);
 assert.equal(fake.calls.find(row=>row.file==='wsl.exe').config.timeoutMs,5000);
});
test('missing original configuration never triggers setup or a new database password',async()=>{
 const fake=runner();const report=await diagnose({run:fake.run,exists:()=>false,platform:'linux'});
 assert.equal(report.ok,false);assert.equal(report.checks[0].id,'config');assert.equal(report.checks[0].status,'FAIL');
 assert.ok(!fake.calls.some(row=>row.args.includes('compose')));assert.ok(!fake.calls.some(row=>row.file==='wsl.exe'));
});
test('running is insufficient for database/API/web readiness and duplicate service rows fail closed',()=>{
 assert.ok(composeServices(JSON.stringify(rows)).every(row=>row.healthy));
 const changed=rows.map(row=>row.Service==='api'?{...row,Health:'unhealthy'}:row);
 assert.equal(composeServices(JSON.stringify(changed)).find(row=>row.service==='api').healthy,false);
 assert.equal(composeServices(JSON.stringify([...rows,rows[1]])).find(row=>row.service==='api').healthy,false);
 assert.ok(composeServices('').every(row=>!row.healthy));assert.throws(()=>composeServices('not JSON'));
});
test('a wrong app, non-200 health, invalid Compose output or missing CLI cannot produce a healthy report',async()=>{
 for(const overrides of [{https:{code:0,stdout:'{"status":"ok","service":"other-app"}\n200'}},
  {https:{...healthy,stdout:'{"status":"ok","service":"tirek-api"}\n503'}},
  {compose:{code:0,stdout:'SECRET malformed configuration'}},
  {docker:{code:null,missing:true,stdout:''}}]){
  const fake=runner(overrides);const report=await diagnose({run:fake.run,exists:()=>true,platform:'win32'});
  assert.equal(report.ok,false);assert.ok(!JSON.stringify(report).includes('SECRET'));
 }
});
test('only loopback HTTPS origins are accepted and invalid CLI arguments do not echo secrets',async()=>{
 assert.equal(localUrl(),'https://localhost:9443');assert.equal(localUrl('https://127.0.0.1:9444'),'https://127.0.0.1:9444');
 assert.deepEqual(options(['--json','--url','https://localhost:9444']),{json:true,url:'https://localhost:9444'});
 for(const url of ['http://localhost:9443','https://evil.invalid','https://localhost.evil.invalid','https://user:secret@localhost:9443','https://localhost:9443/admin','https://localhost:9443/?token=secret','https://localhost:9443/#token'])assert.throws(()=>localUrl(url));
 const result=await runCommand(process.execPath,['scripts/doctor.mjs','--secret=do-not-print']);
 assert.equal(result.code,2);assert.ok(!result.stdout.includes('do-not-print'));
});
test('an actual hung child and excessive output terminate within the probe budget',async()=>{
 const start=Date.now();const hung=await runCommand(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:150});
 assert.equal(hung.timedOut,true);assert.ok(Date.now()-start<5000);
 const noisy=await runCommand(process.execPath,['-e','process.stdout.write("x".repeat(10000));setInterval(()=>{},1000)'],{maxBytes:16,timeoutMs:2000});
 assert.equal(noisy.outputLimit,true);assert.equal(noisy.stdout,'');
});
