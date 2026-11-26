// Compact nozzle-attached flames, not long camera-space trails. No extra lights.
import * as THREE from 'three';
export function attachBoostFlames(ship){
 const flames=[];
 for(const emitter of ship.emitters||[]){
  const group=new THREE.Group();group.name='BoostFlame';group.visible=false;
  const make=(radius,length,color,opacity)=>{
   const geo=new THREE.ConeGeometry(radius,length,7,1,true);geo.translate(0,length/2,0);geo.rotateX(-Math.PI/2);
   const mat=new THREE.MeshBasicMaterial({color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
   const mesh=new THREE.Mesh(geo,mat);mesh.frustumCulled=false;group.add(mesh);
  };
  const sz=Math.min(1.3,emitter.userData.sz||1);
  make(.20*sz,1.65*sz,0x167dff,.52);make(.095*sz,.95*sz,0xaefaff,.88);
  emitter.add(group);flames.push(group);
 }
 ship.boostFlames=flames;
 return flames;
}
// R6 TEST: level = { tier 0..3, perfect, burst }. Higher tiers lengthen and widen the flame; Perfect Nitro and the
// landing burst add a violet / green core. Same meshes, no extra lights or draw calls.
const CORE=new THREE.Color(0xaefaff),PERF=new THREE.Color(0xe6b8ff),BURST=new THREE.Color(0xb8ffcf);
export function flameScale(level){const t=level?Math.max(1,level.tier|0):2;return{len:1+.22*(t-1)+(level&&level.perfect?.25:0),wide:1+.08*(t-1)};}
export function updateBoostFlames(ship,on,speed,time,level=null){
 const k=flameScale(level),core=level&&level.perfect?PERF:level&&level.burst?BURST:CORE;
 let n=0;for(const flame of ship.boostFlames||[]){flame.visible=!!on&&speed>4;flame.scale.z=(.88+.10*Math.sin(time*31+n++*1.7))*k.len;flame.scale.x=flame.scale.y=k.wide;const c=flame.children[1];if(c&&c.material.color&&!c.material.color.equals(core))c.material.color.copy(core);}
}
