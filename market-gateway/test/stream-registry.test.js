"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {reserveUserStream,registerUserStreamStop,stopUserStream,releaseUserStream}=require("../lib/stream-registry");
test("reserves at most one active stream per account",()=>{
 const registry=new Map(),first=reserveUserStream(registry,"user-1");
 assert.ok(first);
 assert.equal(reserveUserStream(registry,"user-1"),null);
 assert.ok(reserveUserStream(registry,"user-2"));
});
test("releasing the current reservation permits reconnect",()=>{
 const registry=new Map(),first=reserveUserStream(registry,"user-1");
 assert.equal(releaseUserStream(registry,"user-1",first),true);
 assert.ok(reserveUserStream(registry,"user-1"));
});
test("stale reservation cannot release a newer connection",()=>{
 const registry=new Map(),first=reserveUserStream(registry,"user-1");
 releaseUserStream(registry,"user-1",first);
 const second=reserveUserStream(registry,"user-1");
 assert.equal(releaseUserStream(registry,"user-1",first),false);
 assert.equal(registry.get("user-1"),second);
});
test("invalid account identifiers cannot reserve streams",()=>{
 const registry=new Map();
 for(const uid of ["",null,undefined,12])assert.equal(reserveUserStream(registry,uid),null);
 assert.equal(reserveUserStream([], "user-1"),null);
});


test("disconnect callback stops only the currently reserved stream",()=>{
 const registry=new Map();
 const first=reserveUserStream(registry,"user-1");
 let firstStops=0;
 assert.equal(registerUserStreamStop(registry,"user-1",first,()=>{firstStops++;return true;}),true);
 assert.equal(stopUserStream(registry,"user-1"),true);
 assert.equal(firstStops,1);
 assert.equal(releaseUserStream(registry,"user-1",first),true);
 assert.equal(stopUserStream(registry,"user-1"),false);
});

test("stale disconnect callback cannot stop a replacement stream",()=>{
 const registry=new Map();
 const first=reserveUserStream(registry,"user-1");
 let firstStops=0,secondStops=0;
 registerUserStreamStop(registry,"user-1",first,()=>{firstStops++;return true;});
 releaseUserStream(registry,"user-1",first);
 const second=reserveUserStream(registry,"user-1");
 registerUserStreamStop(registry,"user-1",second,()=>{secondStops++;return true;});
 assert.equal(stopUserStream(registry,"user-1"),true);
 assert.equal(firstStops,0);
 assert.equal(secondStops,1);
 assert.equal(registry.get("user-1"),second);
});

test("invalid and unregistered stop callbacks fail closed",()=>{
 const registry=new Map();
 assert.equal(stopUserStream(registry,"missing"),false);
 const reservation=reserveUserStream(registry,"user-1");
 assert.equal(registerUserStreamStop(registry,"user-1",Symbol("stale"),()=>true),false);
 assert.equal(registerUserStreamStop(registry,"user-1",reservation,null),false);
 assert.equal(stopUserStream(registry,"user-1"),false);
});
