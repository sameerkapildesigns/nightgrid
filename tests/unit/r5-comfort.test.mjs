import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateMotion,cameraMotion,raceFov,cameraShake } from '../../src/client/comfort.js';

test('R5 comfort migration reaches existing users once without deleting other choices',()=>{
 const old={blur:2,shake:true,mode:'expert',quality:'high',music:false};
 const now=migrateMotion(old);assert.equal(now.comfort,true);assert.equal(now.blur,0);assert.equal(now.shake,false);assert.equal(now.mode,'expert');assert.equal(now.music,false);
 assert.deepEqual(old,{blur:2,shake:true,mode:'expert',quality:'high',music:false});
 const chosen={...now,comfort:false,blur:1,shake:true};assert.deepEqual(migrateMotion(chosen),chosen);
 assert.deepEqual(migrateMotion(chosen,true),{...chosen,comfort:true,blur:0,shake:false});
});
// R6 TEST: Comfort now gets a gentle speed-linked FOV (see r6t-speedfx.test.mjs); it still ignores collision kick
// and stays far narrower than Dynamic.
test('Comfort FOV ignores collision kick and stays within its small range; Dynamic widens more',()=>{
 for(const speed of [0,.5,1,2])for(const tow of [0,1]){
  assert.equal(raceFov(speed,0,0,tow),raceFov(speed,0,50,tow));assert.ok(raceFov(speed,1,50,tow)<=78);assert.ok(raceFov(speed,0,0,tow)>=70);
 }
 assert.ok(raceFov(1.2,1,5,1,false)>raceFov(1.2,1,5,1,true));
});
test('Shake off is really zero, Comfort reduces remaining shake and chase swing',()=>{
 assert.equal(cameraShake(5,false,true,1,2),0);assert.equal(cameraShake(5,false,false,1,2),0);
 assert.ok(cameraShake(1,true,true)<cameraShake(1,true,false));
 assert.ok(cameraMotion(true).yaw<cameraMotion(false).yaw);assert.ok(cameraMotion(true).lean<.3);assert.equal(cameraMotion(true).boostHeight,0);
});
