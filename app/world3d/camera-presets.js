// Camera grouping only: consumes positions at one engine time, never changes them.
const moving=new Set(['moving','access_walk','waiting']);
export function observedClusters(actors,project,radius=130){
 let remaining=actors.filter(a=>moving.has(a.phase)).map(a=>({id:a.id,point:project(a.coordinate)}));const result=[];
 while(remaining.length){let best=[];for(const seed of remaining){const group=remaining.filter(a=>Math.hypot(a.point[0]-seed.point[0],a.point[1]-seed.point[1])<=radius);if(group.length>best.length)best=group}const ids=new Set(best.map(a=>a.id)),center=[0,0];for(const a of best){center[0]+=a.point[0]/best.length;center[1]+=a.point[1]/best.length}const spread=Math.max(12,...best.map(a=>Math.hypot(a.point[0]-center[0],a.point[1]-center[1])));result.push({ids:[...ids],center,spread});remaining=remaining.filter(a=>!ids.has(a.id))}
 return result;
}
export function clusterCamera(cluster,aspect=1){const vertical=42*Math.PI/180,horizontal=2*Math.atan(Math.tan(vertical/2)*Math.max(.2,aspect)),distance=Math.max(38,(cluster.spread+5)/Math.sin(Math.min(vertical,horizontal)/2)*1.12),[x,z]=cluster.center,n=Math.hypot(.15,.95,.27);return {target:[x,1,z],position:[x+distance*.15/n,1+distance*.95/n,z+distance*.27/n]};}
