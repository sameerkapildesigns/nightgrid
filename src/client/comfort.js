// R5 presentation only. Shared simulation and road frames stay unchanged.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const COMFORT_REV=1;
export function migrateMotion(s={},reduced=false){
 const out={...s};
 if(out.motionRev!==COMFORT_REV){Object.assign(out,{motionRev:COMFORT_REV,comfort:true,blur:0,shake:false});}
 if(typeof out.comfort!=='boolean')out.comfort=true;
 if(reduced){out.blur=0;out.shake=false;out.comfort=true;}
 return out;
}
export function cameraMotion(comfort=true){return comfort?{yaw:.25,lean:.2,boostDistance:.2,boostHeight:0,airHeight:.25}:{yaw:1,lean:1,boostDistance:1,boostHeight:1,airHeight:.6};}
// ---- R6 TEST speed feel (presentation only; the simulated speed is unchanged) ----
// camera.fov in three.js is VERTICAL. The 70 -> 95-100 degree targets in the design brief are horizontal chase-cam
// numbers; NIGHTGRID already cruises at ~102 degrees horizontal (70 v at 16:9), so the brief is mapped as a curve
// SHAPE: cruise 70 v, widening only with speed above ~75 % of the map's top pace and with nitro tier, to DYNAMIC_MAX
// at Tier 3 / Perfect at full speed. Comfort (default) gets the same shape with a smaller range and no collision kick.
// s01 here is the game's speed / 92 m/s (1.0 ~ fastest car at R5 base pace, ~1.2 at Tier 3).
export const SPEEDFX=Object.freeze({CRUISE:70,COMFORT_MAX:78,DYNAMIC_MAX:84,FOV_SPEED_LO:.95,FOV_SPEED_HI:1.22,
 SHAKE_FROM:.9,SHAKE_FULL:1.2,SHAKE_COMFORT:.035,SHAKE_DYNAMIC:.1,
 LINES_FROM:.9,LINES_FULL:1.22,LINES_COMFORT:.55,LINE_CLEAR:.46,
 CAM_DIST:6.5,CAM_DIST_SPEED:1.0,CAM_DIST_NITRO:1.1,CAM_H:1.85,CAM_H_SPEED:.2,CAM_LAG:3.2});
const sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
// nitro level 0..1 from the packed tier (0..3), Perfect and the landing burst
export function nitroLevel(tier=0,perfect=false,burst=false){return perfect?1:Math.max(clamp(tier,0,3)/3,burst?.67:0);}
export function speedFov(s01,nitro,{comfort=true,kick=0,tow=0}={}){
 const F=SPEEDFX,fs=sm((s01-F.FOV_SPEED_LO)/(F.FOV_SPEED_HI-F.FOV_SPEED_LO)),n=clamp(nitro,0,1);
 const max=comfort?F.COMFORT_MAX:F.DYNAMIC_MAX,range=max-F.CRUISE;
 const extra=comfort?clamp(tow,0,1)*.8:clamp(kick,0,5)+clamp(tow,0,1)*2;
 return Math.min(max,F.CRUISE+range*(.45*fs+.55*n*Math.max(.35,fs))+extra);
}
// kept for older call sites/tests: R5 signature, boost 0..1 treated as Tier-2 level
export function raceFov(speed01,boost,kick,tow,comfort=true){return speedFov(speed01,clamp(boost,0,1)*.67,{comfort,kick,tow});}
// speed shake: nothing below SHAKE_FROM (~75 % of the Tier-3 top speed), tiny above, smaller again under Comfort.
export function speedShake(s01,comfort=true){const k=sm((s01-SPEEDFX.SHAKE_FROM)/(SPEEDFX.SHAKE_FULL-SPEEDFX.SHAKE_FROM));return k*(comfort?SPEEDFX.SHAKE_COMFORT:SPEEDFX.SHAKE_DYNAMIC);}
export function cameraShake(shake,on,comfort=true,boost=0,speed01=0){
 if(!on)return 0;
 return comfort?clamp(shake,0,1.2)*.2+speedShake(speed01,true):clamp(shake,0,2)+boost*.03+speedShake(speed01,false);
}
// Edge speed lines: amount 0..1 and the clear centre radius (fraction of the half diagonal). Off under reduced motion.
export function speedLines(s01,nitro,{comfort=true,reduced=false,blur=0}={}){
 if(reduced)return{amt:0,clear:1};
 const F=SPEEDFX,v=sm((s01-F.LINES_FROM)/(F.LINES_FULL-F.LINES_FROM)),amt=clamp(.62*v+.38*clamp(nitro,0,1)*Math.max(.3,v),0,1)*(comfort?F.LINES_COMFORT:1)*(blur===2?1.15:1);
 return{amt:clamp(amt,0,1),clear:F.LINE_CLEAR};
}
// Chase rig: lower and slightly closer than R5 (7.2 + 1.4 s01 m back, 2.15 + 0.3 s01 m up). The distance target
// is followed with a first-order lag (CAM_LAG /s) so acceleration and nitro pull the camera back a little.
export function chaseRig(s01,nitro,comfort=true){
 const F=SPEEDFX,nb=clamp(nitro,0,1)*(comfort?.45:1);
 return{dist:F.CAM_DIST+clamp(s01,0,1.4)*F.CAM_DIST_SPEED+nb*F.CAM_DIST_NITRO,height:F.CAM_H+clamp(s01,0,1.4)*F.CAM_H_SPEED,lag:F.CAM_LAG};
}
