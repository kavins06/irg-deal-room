import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './staging-snapshot.mjs';
test('preserve revisions across updates and deletion, reject partial snapshots', async () => {
 const dest = new Map();
 let item = {key:'sample',etag:'a',version:'1',size:3};
 const env = {
  FILES:{list:async()=>({objects:item?[item]:[]}),get:async()=>({...item,body:'abc'})},
  RECOVERY:{head:async k=>dest.get(k),put:async(k,v)=>{const o={body:v,size:v.length};dest.set(k,o);return o}}
 };
 for(const time of [1,2]) await worker.scheduled({scheduledTime:time},env);
 assert.equal(dest.size,3);
 item.version='2';
 await worker.scheduled({scheduledTime:3},env);
 item=null;
 await worker.scheduled({scheduledTime:4},env);
 assert.equal(dest.size,6);
 assert.equal(dest.get('versions/1/sample').body,'abc');
 assert.equal(dest.get('versions/2/sample').body,'abc');
 item={key:'sample',etag:'c',version:'3',size:20};
 await assert.rejects(worker.scheduled({scheduledTime:5},env), /mismatch/);
 assert(!dest.has('manifests/'+new Date(5).toISOString()+'.json'));
});
