import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('./market.js',import.meta.url),'utf8');
const {marketApi,privateDemoAccess}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const token='a'.repeat(64),cookie='__Host-bb_session='+token;
const req=(path='quotes',value=cookie)=>new Request('https://demo.invalid/api/market/'+path,{headers:{Cookie:value}});
const db=id=>({prepare(sql){assert.match(sql,/token_hash=\? AND expires_at>\?/);return {bind(digest,now){assert.match(digest,/^[a-f0-9]{64}$/);assert.ok(Number.isFinite(now));return {first:async()=>id?{user_id:id}:null};}};}});
const env=id=>({BB_DEMO_OWNER_USER_ID:'owner-fixture',BB_DB:db(id)});
test('private demo is closed by default and denies guests and other users',async()=>{
 assert.equal((await marketApi(req(),{BB_DB:db('owner-fixture')})).status,503);
 assert.equal((await marketApi(req('quotes',''),env('owner-fixture'))).status,401);
 assert.equal((await marketApi(req(),env('other-fixture'))).status,403);
 assert.equal((await marketApi(req(),env(null))).status,401);
 assert.equal((await marketApi(req('stream'),env('other-fixture'))).status,403);
 const s=await (await marketApi(req('status'),env('other-fixture'))).json();
 assert.equal(s.live,false);assert.equal(s.streaming,false);
});
test('owner is verified at the database session boundary, not by a request identity header',async()=>{
 assert.equal((await privateDemoAccess(req(),env('owner-fixture'))).allowed,true);
 assert.equal((await privateDemoAccess(req(),env('other-fixture'))).allowed,false);
});
