// Screen-space display policy only. Actors, their roots and pick identities
// are never repositioned to make a label fit.
export function residentLabelSpec(name,activity,{distance=Infinity,hovered=false,occluded=false,symbol='●'}={}){
 const compact=!hovered&&distance>12;
 const text=occluded?symbol+' 가림':compact?String(name):String(name)+' · '+String(activity);
 const width=occluded?80:compact?Math.max(56,Math.min(104,[...String(name)].length*12+24)):140;
 return {text,width,height:44,compact};
}
export function rectanglesOverlap(a,b){return a[0]<b[0]+b[2]&&a[0]+a[2]>b[0]&&a[1]<b[1]+b[3]&&a[1]+a[3]>b[1];}
export function labelFits(rect,{width,height,safeTop=48,reserved=[],bodies=[]}){
 return rect[0]>=8&&rect[0]+rect[2]<=width-8&&rect[1]>=safeTop&&rect[1]+rect[3]<=height-38&&!reserved.some(r=>rectanglesOverlap(rect,r))&&!bodies.some(r=>rectanglesOverlap(rect,r));
}
