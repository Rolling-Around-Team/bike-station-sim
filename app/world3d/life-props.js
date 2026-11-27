import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
const geometryCache=new Map();const geometry=(key,create)=>{if(!geometryCache.has(key)){const g=create();g.userData.sharedProp=true;geometryCache.set(key,g);}return geometryCache.get(key);};
const materialCache=new Map();export const material=(color,roughness=.72)=>{const key=color+':'+roughness;if(!materialCache.has(key))materialCache.set(key,new T.MeshStandardMaterial({color,roughness}));return materialCache.get(key);};
const steel=material('#53616a',.28),rubber=material('#263638'),green=material('#438b73'),wood=material('#bc9671'),glass=material('#bbd9dc',.18),cream=material('#f0e8db'),dark=material('#505967');
export function box(w,h,d,m,x=0,y=0,z=0){const o=new T.Mesh(geometry(`box:${w},${h},${d}`,()=>new T.BoxGeometry(w,h,d)),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;return o;}
export function rod(a,b,r,m=steel){const v=new T.Vector3(...a),u=new T.Vector3(...b),d=u.clone().sub(v),o=new T.Mesh(geometry(`rod:${r}:${d.length().toFixed(7)}`,()=>new T.CylinderGeometry(r,r,d.length(),8)),m);o.position.copy(v).add(u).multiplyScalar(.5);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());o.castShadow=true;return o;}
let bicycleTemplate=null;function bicycleRefs(g){g.userData={wheels:[g.getObjectByName('wheel-0'),g.getObjectByName('wheel-1')],crank:g.getObjectByName('crank'),pedals:[g.getObjectByName('pedal-0'),g.getObjectByName('pedal-1')],seat:g.getObjectByName('seat'),seatpost:g.getObjectByName('seatpost'),grips:[new T.Vector3(.3,1.1,.26),new T.Vector3(-.3,1.1,.26)],saddle:new T.Vector3(0,.91,-.2),visualAssumption:true};return g;}
function mergeParts(group){const buckets=new Map();for(const o of [...group.children]){if(!o.isMesh||o.userData.dynamic)continue;o.updateMatrix();if(!buckets.has(o.material))buckets.set(o.material,[]);buckets.get(o.material).push(o.geometry.clone().applyMatrix4(o.matrix));group.remove(o);}for(const[m,gs]of buckets){const geo=mergeGeometries(gs,false);gs.forEach(g=>g.dispose());geo.userData.sharedProp=true;const mesh=new T.Mesh(geo,m);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);}}
export function commuterBicycle(){if(bicycleTemplate)return bicycleRefs(bicycleTemplate.clone(true));const g=new T.Group(),wheels=[];
 for(const z of [-.54,.54]){const wheel=new T.Group();wheel.position.set(0,.33,z);const tyre=new T.Mesh(geometry('tyre',()=>new T.TorusGeometry(.31,.024,8,32)),rubber);tyre.rotation.y=Math.PI/2;wheel.add(tyre);for(let i=0;i<16;i++){const a=i*Math.PI/8;wheel.add(rod([0,0,0],[0,.286*Math.cos(a),.286*Math.sin(a)],.002,steel));}wheel.name='wheel-'+wheels.length;mergeParts(wheel);g.add(wheel);wheels.push(wheel);}
 for(const[a,b]of [[[0,.33,-.54],[0,.74,-.18]],[[0,.74,-.18],[0,.34,0]],[[0,.34,0],[0,.33,-.54]],[[0,.34,0],[0,.87,.36]],[[0,.87,.36],[0,.33,.54]],[[0,.74,-.18],[0,.87,.36]],[[0,.74,-.18],[0,.87,-.18]],[[0,.87,.36],[0,1.08,.34]]]){const r=rod(a,b,.022,green);if(a[1]===.74&&b[1]===.87&&a[2]===-.18&&b[2]===-.18){r.name='seatpost';r.userData.dynamic=true;}g.add(r);}
 const seat=box(.19,.045,.27,rubber,0,.88,-.2);seat.name='seat';seat.userData.dynamic=true;g.add(seat,rod([-.3,1.1,.26],[.3,1.1,.26],.013,steel));
 for(const x of [-.3,.3])g.add(rod([x,1.1,.20],[x,1.1,.34],.021,rubber));
 const crank=new T.Group();crank.position.set(0,.34,0);const pedals=[];for(const side of [-1,1]){const arm=rod([side*.07,0,0],[side*.09,0,side*.16],.014,steel),p=box(.115,.022,.085,rubber,side*.13,0,side*.16);p.name='pedal-'+pedals.length;p.userData.dynamic=true;crank.add(arm,p);pedals.push(p);}crank.name='crank';mergeParts(crank);g.add(crank);
 const basket=new T.Group();basket.position.set(0,.95,.53);for(const x of [-.19,.19])for(const z of [-.12,.12])basket.add(rod([x,-.12,z],[x,.12,z],.004,steel));for(let i=0;i<4;i++){const y=-.12+i*.08;for(const z of [-.12,.12])basket.add(rod([-.19,y,z],[.19,y,z],.004,steel));for(const x of [-.19,.19])basket.add(rod([x,y,-.12],[x,y,.12],.004,steel));}mergeParts(basket);g.add(basket);mergeParts(g);bicycleTemplate=g.clone(true);
 return bicycleRefs(g);
}
function plant(x,z){const g=new T.Group();g.position.set(x,0,z);const pot=new T.Mesh(new T.CylinderGeometry(.18,.13,.3,12),material('#d69f78'));pot.position.y=.15;g.add(pot);for(let i=0;i<6;i++){const a=i*Math.PI/3,leaf=new T.Mesh(new T.SphereGeometry(.19,8,6),green);leaf.scale.set(.55,1.7,.28);leaf.position.set(Math.cos(a)*.13,.5+Math.sin(a)*.06,Math.sin(a)*.13);leaf.rotation.z=Math.cos(a)*.6;g.add(leaf);}return g;}
export function homeInterior(profile={}){const g=new T.Group(),wall=material(profile.wall_color??'#e7d7c1'),fabric=material(profile.colors?.fabric??profile.sofa_color??'#688c87');
 // Synthetic room anchored to the synthetic home, not a surveyed floorplan.
 g.add(box(5,.08,4,wood,0,-.03,-1.85),box(5,2.5,.12,wall,0,1.25,-3.8),box(.12,2.5,4,wall,-2.5,1.25,-1.85));
 for(let i=0;i<20;i++)g.add(box(.008,.002,4,material('#a88664'),-2.4+i*.25,.011,-1.85));
 g.add(box(1.8,.34,.75,fabric,-1.25,.35,-2.9),box(1.8,.6,.14,fabric,-1.25,.7,-3.2));for(const x of [-2.12,-.38])g.add(box(.17,.54,.75,fabric,x,.45,-2.9));
 g.add(box(1.1,.08,.6,wood,-1.25,.5,-1.9));for(const x of [-1.65,-.85])for(const z of [-2.1,-1.7])g.add(box(.055,.46,.055,dark,x,.23,z));
 g.add(box(.3,.015,.22,material('#466b81'),-1.4,.55,-1.9));const cup=new T.Mesh(new T.CylinderGeometry(.045,.038,.08,12),cream);cup.position.set(-1,.58,-1.9);g.add(cup);
 g.add(box(1.25,.06,.6,wood,1.2,.75,-3.2),box(.45,.28,.03,dark,1.2,1.01,-3.3),box(.4,.025,.22,dark,1.2,.8,-3.02));for(const x of [.65,1.75])g.add(box(.05,.72,.05,dark,x,.36,-3.2));g.add(box(.46,.07,.44,fabric,1.2,.47,-2.5),box(.46,.55,.06,fabric,1.2,.73,-2.3));
 g.add(box(1.25,1.2,.04,glass,-.2,1.65,-3.72),box(1.4,.055,.1,cream,-.2,1.05,-3.68),box(.05,1.2,.06,cream,-.2,1.65,-3.67));
 const door=new T.Group();door.position.set(-.5,0,0);door.add(box(.96,2.12,.07,material('#74a69a'),.48,1.06,0),box(.08,.03,.04,steel,.84,1.02,.06));door.rotation.y=-1.4;g.add(door);for(const x of [-.55,.55])g.add(box(.1,2.17,.16,cream,x,1.085,0));g.add(box(1.2,.12,.16,cream,0,2.23,0),plant(2,-.7));g.userData={door,visualAssumption:true};return g;
}
export function workplaceEntrance(){const g=new T.Group();g.add(box(4,.08,3,cream,0,-.03,-1.4),box(4,2.8,.15,material('#d6dfdf'),0,1.4,-2.85));for(const x of [-1.8,1.8])g.add(box(.25,2.8,2.8,material('#b8c6c4'),x,1.4,-1.4),box(.9,1.4,.04,glass,x*.65,1.7,-2.74));g.add(box(1.4,1,.5,wood,1,.5,-2.1),plant(-1.25,-2));g.userData.visualAssumption=true;return g;}
export function vehicleCabin(kind='car'){
 const g=new T.Group(),rail=['subway','train'].includes(kind),bus=kind==='bus',length=rail?7:bus?6:3.9,width=rail?2.7:bus?2.3:1.8,height=rail||bus?2.6:1.3,paint=material(rail?'#859ead':bus?'#598a78':'#b19e82');
 g.add(box(width,.28,length,paint,0,.45,0),box(width,height,.13,paint,0,.6+height/2,-length/2),box(.08,.55,length,paint,-width/2,.87,0),box(.08,.55,length,paint,width/2,.87,0));
 // The front roof/wall is cut away so a selected passenger can be inspected.
 if(!rail&&!bus)g.add(box(width,.34,.85,paint,0,.82,length/2-.425),box(width-.16,.62,.055,glass,0,1.26,.8));
 for(const x of [-width/2,width/2])for(const z of [-length*.32,length*.32]){const wheel=new T.Mesh(geometry('vehicle-wheel',()=>new T.CylinderGeometry(.31,.31,.19,16)),rubber);wheel.rotation.z=Math.PI/2;wheel.position.set(x,.32,z);g.add(wheel);}
 for(const x of [-.42,.42])g.add(box(.5,.14,.5,dark,x,.62,-.3),box(.5,.58,.12,dark,x,.91,-.56));
 for(const x of [-width*.35,width*.35])g.add(box(.18,.09,.03,material('#fff1bf'),x,.65,length/2+.02));g.userData.visualAssumption=true;return g;
}
