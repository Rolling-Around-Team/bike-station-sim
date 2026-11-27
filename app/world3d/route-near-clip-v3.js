// Clip-space near half-space is z + w >= 0. Clip the original segment before
// dividing by w and expanding its CSS-pixel width. Source route vertices are
// never moved; the clipping affects only the visible draw representation.
export const routeNearClipGLSL = `float nearA=a.z+a.w;float nearB=b.z+b.w;
routeVisible=(nearA>=0.0||nearB>=0.0)?1.0:0.0;
if(routeVisible<0.5){gl_Position=vec4(0.0,0.0,2.0,1.0);routePixels=0.0;return;}
if(nearA<0.0)a=mix(a,b,nearA/(nearA-nearB));
else if(nearB<0.0)b=mix(b,a,nearB/(nearB-nearA));`;
// CPU geometric contract for the same half-space, used by independent boundary
// tests. Rendering uses the GLSL above, not this JavaScript computation.
export function clipSegmentNear(a,b){
 const da=a[2]+a[3],db=b[2]+b[3];if(da<0&&db<0)return null;
 const mix=(x,y,t)=>x.map((value,i)=>value+(y[i]-value)*t);
 if(da<0)return [mix(a,b,da/(da-db)),[...b]];
 if(db<0)return [[...a],mix(b,a,db/(db-da))];
 return [[...a],[...b]];
}
// Bound the surviving centerline to the viewport plus its half-width before
// expanding it. This avoids enormous, thin offscreen triangles while retaining
// the same visible route, width, source coordinates and normal depth testing.
export const routeViewportClipGLSL = `float marginX=1.0+lineWidth/viewport.x;float marginY=1.0+lineWidth/viewport.y;
vec4 sideA=vec4(a.x+marginX*a.w,marginX*a.w-a.x,a.y+marginY*a.w,marginY*a.w-a.y);
vec4 sideB=vec4(b.x+marginX*b.w,marginX*b.w-b.x,b.y+marginY*b.w,marginY*b.w-b.y);
float firstT=0.0;float lastT=1.0;
for(int plane=0;plane<4;plane++){float sa=sideA[plane];float sb=sideB[plane];
if(sa<0.0&&sb<0.0){routeVisible=0.0;gl_Position=vec4(0.0,0.0,2.0,1.0);routePixels=0.0;return;}
if(sa<0.0)firstT=max(firstT,sa/(sa-sb));else if(sb<0.0)lastT=min(lastT,sa/(sa-sb));}
if(firstT>lastT){routeVisible=0.0;gl_Position=vec4(0.0,0.0,2.0,1.0);routePixels=0.0;return;}
vec4 unclippedA=a;vec4 unclippedB=b;a=mix(unclippedA,unclippedB,firstT);b=mix(unclippedA,unclippedB,lastT);`;
export function clipSegmentViewport(a,b,width=4,viewport=[1000,600]){
 const near=clipSegmentNear(a,b);if(!near)return null;[a,b]=near;const mx=1+width/viewport[0],my=1+width/viewport[1],planes=p=>[p[0]+mx*p[3],mx*p[3]-p[0],p[1]+my*p[3],my*p[3]-p[1]],da=planes(a),db=planes(b);let first=0,last=1;
 for(let i=0;i<4;i++){if(da[i]<0&&db[i]<0)return null;if(da[i]<0)first=Math.max(first,da[i]/(da[i]-db[i]));else if(db[i]<0)last=Math.min(last,da[i]/(da[i]-db[i]));}
 if(first>last)return null;const mix=t=>a.map((value,i)=>value+(b[i]-value)*t);return[mix(first),mix(last)];
}
// Both painted widths use a common, direction-independent centerline phase.
// Multiplying by clip w here and gl_FragCoord.w in the fragment shader makes
// the dash distance linear in CSS pixels despite perspective interpolation.
export function stableRouteVertexShader(source){
 if(source.includes('STABLE_ROUTE_PHASE'))return source;
 const start=source.indexOf('routeVisible='),end=source.indexOf('vec2 d=',start);
 if(start<0||end<0||!source.includes('routePixels=routeT*length(d)*0.5;'))throw Error('Unsupported route shader');
 const phase=`vec2 routePhaseOrigin=a.xy/a.w*viewport*0.5;vec2 routePhaseDelta=(b.xy/b.w-a.xy/a.w)*viewport*0.5;vec2 routePhaseDirection=routePhaseDelta/max(length(routePhaseDelta),0.0005);`;
 const offset=`float routePhaseOffset=mod(dot(a.xy/a.w*viewport*0.5-routePhaseOrigin,routePhaseDirection),12.0);`;
 let shader=source.slice(0,start)+routeNearClipGLSL+phase+routeViewportClipGLSL+offset+source.slice(end);
 shader=shader.replace('void main(){',`void main(){/* STABLE_ROUTE_PHASE */ vec3 canonicalStart=routeStart;vec3 canonicalEnd=routeEnd;if(routeStart.x>routeEnd.x||(routeStart.x==routeEnd.x&&(routeStart.z>routeEnd.z||(routeStart.z==routeEnd.z&&routeStart.y>routeEnd.y)))){canonicalStart=routeEnd;canonicalEnd=routeStart;}`);
 return shader.replace('vec4(routeStart,1.0)','vec4(canonicalStart,1.0)').replace('vec4(routeEnd,1.0)','vec4(canonicalEnd,1.0)').replace('routePixels=routeT*length(d)*0.5;','routePixels=(routePhaseOffset+routeT*length(d)*0.5)*p.w;');
}
export function stableRouteFragmentShader(source){return source.replace('mod(routePixels,12.0)','mod(routePixels*gl_FragCoord.w,12.0)');}
export function canonicalRouteEndpoints(a,b){const reverse=a[0]>b[0]||(a[0]===b[0]&&(a[2]>b[2]||(a[2]===b[2]&&a[1]>b[1])));return reverse?[[...b],[...a]]:[[...a],[...b]];}
