/** Deterministic visual gait only. Callers retain authoritative root, time and distance.
 * The support foot moves backward at exactly one stride per cycle. Its velocity
 * matches both ends of the swing, so contact does not introduce a speed snap.
 * No state, resources, geometry, or extra inhabitants are created here.
 */
export const unitSmooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
export function sampleGaitFoot(cycle,stride,lift=.12,out={}){
 const phase=((cycle%1)+1)%1;
 out.phase=phase;out.contact=phase<=.58;
 if(out.contact){out.z=(.29-phase)*stride;out.lift=0;}
 else{
  const u=(phase-.58)/.42;
  // Cubic Hermite: positions +/- .29 stride, both endpoint tangents -stride.
  out.z=(-.29+3*u*u-2*u*u*u-.42*u)*stride;
  // A zero vertical tangent at both contacts replaces the previous sine snap.
  const arc=Math.sin(Math.PI*u);out.lift=lift*arc*arc;
 }
 return out;
}
