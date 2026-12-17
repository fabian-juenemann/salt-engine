/*!
 * The wall sweep and window framing adapt wallPieces and openingParts from
 * https://github.com/junglebabydev/floorplay/tree/aff3959c58e74e142069b4b7132ac6fc1888ea8d
 *
 * MIT License
 *
 * Copyright (c) 2026 Floorimate contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// Geometry is in metres. Only nominal boundaries are snapped. This makes
// independently authored decimal wall locations agree at T junctions.
const snap=x=>Math.round(x*1e7)/1e7,eps=1e-8;
const sides=['-x','+x','-z','+z'];
function fail(path,reason){throw RangeError(path+' '+reason)}
function record(path,value,fields){
  if(!value||typeof value!=='object'||Array.isArray(value))fail(path,'must be an object');
  for(const key of Object.keys(value))if(!fields.includes(key))fail(path+'.'+key,'is unknown')
}
function scalar(path,x,min=-1e5,max=1e5){
  if(!Number.isFinite(x)||x<min||x>max)fail(path,'must be a finite number in ['+min+', '+max+']');
  return x
}
function vector(path,v,min){
  if(!Array.isArray(v)||v.length!==3)fail(path,'must be [x,y,z]');
  for(let i=0;i<3;i++)scalar(path+'['+i+']',v[i],min);
  return v
}
function opening(path,o,room,edge,frame,slab){
  record(path,o,['side','kind','offset','width','height','sill','frame','panes']);
  const win=o.kind==='window';
  if(!win&&o.kind!=='door')fail(path+'.kind','must be window or door');
  if(!edge)fail(path+'.side','must be +z, -z, +x or -x');
  const w=scalar(path+'.width',o.width===undefined?(win?1.4:1):o.width,.001);
  const h=scalar(path+'.height',o.height===undefined?(win?1.4:2.1):o.height,.001);
  const f=scalar(path+'.frame',o.frame===undefined?frame:o.frame,0);
  const s=scalar(path+'.sill',o.sill===undefined?(win?.85:0):o.sill,0);
  const count=o.panes===undefined?1:o.panes;
  if(!Number.isInteger(count)||count<1||count>16||(!win&&count!==1))fail(path+'.panes','requires 1 to 16 window panes');
  if(count>1&&(!f||(count-1)*f>=w))fail(path+'.panes','must leave space for glass and mullions');
  if(!win&&s)fail(path+'.sill','must be zero for a flush doorway');
  if(s>0&&s<f-eps)fail(path+'.sill','must clear the bottom frame or be zero');
  const bottom=room.y+s,head=bottom+h;
  if(head+f>room.top-slab+eps)fail(path+'.height','plus sill and frame exceeds the ceiling');
  const center=(edge.a+edge.b)*.5+scalar(path+'.offset',o.offset===undefined?0:o.offset);
  const left=center-w*.5,right=center+w*.5;
  if(left-f<edge.a-eps||right+f>edge.b+eps)fail(path+'.offset','places an opening beyond its wall');
  edge.line.holes.push({path,room,side:o.side,win,w,h,f,count,bottom,head,center,left,right,a:left-f,b:right+f})
}

// Adjacent rooms can share a whole wall or a section of a wall. Split
// at all endpoints to establish ownership before cutting apertures.
function layout(input,wall,slab,frame){
  const list=input.rooms,rooms=[],ids=new Set(),lines=new Map();
  if(!Array.isArray(list)||!list.length||list.length>1024)fail('rooms','requires 1 to 1024 rooms');
  let openings=0;
  for(let i=0;i<list.length;i++){
    const path='rooms['+i+']',part=list[i];
    record(path,part,['id','at','size','openings']);
    const {id,at=[0,0,0],size,openings:holes=[]}=part;
    if(typeof id!=='string'||!id.trim()||id.length>96||ids.has(id))fail(path+'.id','requires a unique nonempty string of up to 96 characters');
    ids.add(id);
    const [x,y0,z]=vector(path+'.at',at),[w,h,d]=vector(path+'.size',size,.001);
    if(w<=wall+eps||d<=wall+eps||h<=slab+eps)fail(path+'.size','must leave positive clear space');
    const a=snap(x-w/2),b=snap(x+w/2),c=snap(z-d/2),e=snap(z+d/2);
    const y=snap(y0),top=snap(y0+h),room={id,a,b,c,e,y,top};
    if(b-a<=wall+eps||e-c<=wall+eps||top-y<=slab+eps)fail(path+'.size','is too close to the wall or slab thickness');
    for(const r of rooms){
      if(r.top<=y||r.y>=top)continue;
      const dx=Math.max(a-r.b,r.a-b),dz=Math.max(c-r.e,r.c-e);
      if(dx>=wall-eps||dz>=wall-eps)continue;
      if(dx<0&&dz<0)fail(path,'overlaps room '+r.id);
      if(dx>0||dz>0)fail(path,'leaves less than one wall of clearance from '+r.id);
      if(r.y!==y||r.top!==top)fail(path,'must match adjacent floor and ceiling levels of '+r.id)
    }
    rooms.push(room);
    const level=y+'/'+top+'/',edges=[];
    for(let k=0;k<4;k++){
      const n=k<2?0:2,p=k===0?a:k===1?b:k===2?c:e,key=level+n+'/'+p;
      let line=lines.get(key);
      if(!line)lines.set(key,line={n,p,spans:[],holes:[],cuts:new Map()});
      const edge={room,side:sides[k],a:n?a:c,b:n?b:e,line};
      line.cuts.set(edge.a,0);line.cuts.set(edge.b,0);line.spans.push(edge);edges.push(edge)
    }
    if(!Array.isArray(holes)||(openings+=holes.length)>4096)fail(path+'.openings','must be an array, up to 4096 per plan');
    for(let j=0;j<holes.length;j++)opening(path+'.openings['+j+']',holes[j],room,
      edges[sides.indexOf(holes[j]?.side)],frame,slab)
  }
  return {rooms,lines}
}

function shell({rooms,lines},wall,slab){
  const boxes=[],colliders=[],portals=[],r=wall/2,t=slab/2;
  function box(room,side,surface,x,y,z,X,Y,Z,visual=true,solid=true){
    if(X-x<=eps||Y-y<=eps||Z-z<=eps)return;
    const id=room.id;
    if(visual){
      const part={room:id,side,surface,at:[(X+x)/2,(Y+y)/2,(Z+z)/2],size:[X-x,Y-y,Z-z]};
      if(surface==='glass')part.portal=portals.length; // Appended after the last pane.
      boxes.push(part)
    }
    if(solid)colliders.push({room:id,surface,min:[x,y,z],max:[X,Y,Z]})
  }
  for(const room of rooms){
    const {a,b,c,e,y,top}=room;
    box(room,'-y','floor',a+r,y-t,c+r,b-r,y,e-r);
    box(room,'+y','ceiling',a+r,top-slab,c+r,b-r,top-t,e-r)
  }
  for(const {n,p,cuts,spans,holes} of lines.values()){
    const points=[...cuts.keys()].sort((a,b)=>a-b);
    // Each interval has at most two incident rooms. Fill its owners in
    // declaration order once, even along a street of collinear storefronts.
    const runs=points.map((x,i)=>{cuts.set(x,i);return []});
    for(const edge of spans)
      for(let j=cuts.get(edge.a),end=cuts.get(edge.b);j<end;j++)runs[j].push(edge);
    holes.sort((a,b)=>a.a-b.a);
    let next=0;
    for(let i=1;i<points.length;i++){
      const lo=points[i-1],hi=points[i];
      const edges=runs[i-1];
      if(!edges.length)continue;
      const owner=edges[0],{room}=owner,y=room.y,base=y-t,top=room.top-t;
      if(hi-lo<wall-eps)fail('Room '+room.id,'has junctions closer than the wall thickness');
      // Give each corner, T or four-way junction to one run along X.
      // Runs along Z terminate at the joint. No post meshes or colliders.
      const a=lo+(n?-r:r),b=hi+(n&&!runs[i].length?r:-r);
      // Generate solids in a wall-local (distance, height, normal) frame.
      function piece(surface,l,h,u,v,depth=wall,edge=owner,draw=true){
        const d=depth*.5;
        if(n)box(edge.room,edge.side,surface,l,u,p-d,h,v,p+d,draw,!draw);
        else box(edge.room,edge.side,surface,p-d,u,l,p+d,v,h,draw,!draw)
      }
      // Adapted from Floorimate wallPieces. Sweep disjoint spans, with
      // independent cursors for visible cuts and walkable openings.
      let cursor=a,solid=a;
      while(next<holes.length&&holes[next].a<hi){
        const o=holes[next++],{left,right,bottom,head,f,win,count}=o;
        if(o.a<lo+r-eps||o.b>hi-r+eps)fail(o.path,'opening and frame must clear the corner or junction by half the wall thickness');
        if(o.a<cursor-eps)fail(o.path,'overlaps another opening or frame, declare shared openings once');
        piece('wall',cursor,o.a,base,top);
        piece(bottom===y?'floor':'wall',o.a,o.b,base,bottom===y?y:bottom-f,wall,o);
        piece('wall',o.a,o.b,head+f,top);
        const depth=win?wall*.6:wall;
        if(f){
          piece('frame',o.a,left,bottom,head,depth,o);
          piece('frame',right,o.b,bottom,head,depth,o);
          piece('frame',o.a,o.b,head,head+f,depth,o);
          if(bottom!==y)piece('trim',o.a,o.b,bottom-f,bottom,wall,o)
        }
        if(win){
          // Adapted from Floorimate openingParts. Panes abut each mullion.
          const span=(o.w-(count-1)*f)/count;
          for(let j=0;j<count;j++){
            const start=left+j*(span+f);
            if(j)piece('frame',start-f,start,bottom,head,depth,o);
            piece('glass',start,start+span,bottom,head,Math.min(.01,depth),o)
          }
        }else{
          // A glazed section can share the adjoining full wall collider.
          // Only a door needs jambs, a header and flush floor support.
          piece('wall',solid,left,base,top,wall,owner,false);
          piece('floor',left,right,base,y,wall,o,false);
          piece('wall',left,right,head,top,wall,o,false);
          solid=right
        }
        const Y=(bottom+head)*.5;
        portals.push({room:o.room.id,side:o.side,to:edges.find(e=>e.room!==o.room)?.room.id??null,
          kind:win?'window':'door',at:n?[o.center,Y,p]:[p,Y,o.center],size:n?[o.w,o.h,wall]:[wall,o.h,o.w]});
        cursor=o.b
      }
      piece('wall',cursor,b,base,top);
      piece('wall',solid,b,base,top,wall,owner,false)
    }
    if(next!==holes.length)fail(holes[next].path,'has no enclosing wall')
  }
  return {boxes,portals,colliders}
}

// A portal inside the camera near plane may still expose a room beyond
// it. Expand any plane excluding the eye to pass through the eye first.
function onscreen(eye,planes,{at,size}){
  for(let i=0;i<planes.length;i++){
    const {normal:{x,y,z},constant:c}=planes[i];
    const d=x*at[0]+y*at[1]+z*at[2]+c;
    const h=(Math.abs(x)*size[0]+Math.abs(y)*size[1]+Math.abs(z)*size[2])*.5;
    if(d+h+eps<Math.min(0,x*eye[0]+y*eye[1]+z*eye[2]+c))return false
  }
  return true
}

// Conservative intersection of the next aperture with a cone from the
// eye through the preceding one. Multiplying by the first plane distance
// avoids dividing by grazing angles and handles perpendicular walls.
function through(eye,first,next){
  const n=first.axis,{at,size}=first.portal;
  const delta=at[n]-eye[n],height=Math.abs(delta);
  if(height<eps)return true;
  const a=next.at,b=next.size,d=(delta>0?1:-1)*(a[n]-eye[n]),far=d+b[n]/2;
  if(far<height-eps)return false;
  const near=Math.max(height,d-b[n]/2);
  for(let i=0;i<2;i++){
    const k=i===0?2-n:1,l=at[k]-eye[k]-size[k]/2,r=l+size[k],q=a[k]-eye[k];
    if((q+b[k]/2)*height+eps<l*(l<0?far:near)||
       (q-b[k]/2)*height-eps>r*(r>0?far:near))return false
  }
  return true
}

function queries(rooms,slab,portals){
  const graph=new Map([[null,[]]]),eye=[0,0,0];
  for(const r of rooms)graph.set(r.id,[]);
  for(let i=0;i<portals.length;i++){
    const p=portals[i],axis=p.side[1]==='z'?2:0,sign=p.side[0]==='+'?1:-1;
    graph.get(p.room).push({portal:p,to:p.to,id:i*2,axis,sign});
    graph.get(p.to).push({portal:p,to:p.room,id:i*2+1,axis,sign:-sign})
  }
  const seen=new Uint8Array(portals.length*2),queue=new Array(seen.length);
  function roomAt(point){
    const x=eye[0]=point?.x??point?.[0],y=eye[1]=point?.y??point?.[1],z=eye[2]=point?.z??point?.[2];
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))fail('eye','requires finite x, y and z');
    for(let i=0;i<rooms.length;i++){
      const r=rooms[i];
      if(x>=r.a&&x<r.b&&z>=r.c&&z<r.e&&y>=r.y-eps&&y<r.top-slab)return r.id
    }
    return null
  }
  function visibleFrom(point,{frustum,into=new Set()}={}){
    const start=roomAt(point),planes=frustum?.planes;
    if(frustum!==undefined){
      if(!Array.isArray(planes))fail('frustum','requires a planes array');
      for(const p of planes)if(!Number.isFinite(p?.normal?.x)||!Number.isFinite(p.normal.y)||
        !Number.isFinite(p.normal.z)||!Number.isFinite(p.constant))fail('frustum.planes','requires finite plane coefficients')
    }
    if(!(into instanceof Set))fail('into','must be a Set');
    into.clear();seen.fill(0);
    if(start!==null)into.add(start);
    let read=0,write=0,previous=null,budget=4096+64*portals.length;
    do{
      const links=graph.get(previous?previous.to:start);
      // A dense fan of sight lines may increase traversal quadratically.
      // Keep every room in this rare case. Never hide a geometrically valid ray.
      if((budget-=links.length)<0){
        for(const r of rooms)into.add(r.id);
        break
      }
      for(let i=0;i<links.length;i++){
        const edge=links[i],{portal,to,id,axis,sign}=edge;
        if(seen[id]||to===start)continue;
        if(sign*(eye[axis]-portal.at[axis])>eps||planes&&!onscreen(eye,planes,portal)){
          seen[id]=1;continue
        }
        if(previous&&(portal===previous.portal||!through(eye,previous,portal)))continue;
        seen[id]=1;queue[write++]=edge;
        if(to!==null)into.add(to)
      }
      previous=read<write?queue[read++]:null
    }while(previous&&into.size<rooms.length);
    return into
  }
  return {roomAt,visibleFrom}
}

let serial=0;
const installed=new WeakMap();
function installer(colliders){
  return function install(world,prefix='room-plan-'+(++serial)){
    if(typeof world?.block!=='function'||typeof world.remove!=='function')fail('install','requires a WalkWorld');
    if(typeof prefix!=='string'||!prefix.length)fail('prefix','requires a nonempty string');
    let active=installed.get(world);
    if(!active)installed.set(world,active=new Set());
    if(active.has(prefix))fail('prefix','is already installed in this world');
    active.add(prefix);
    let count=0;
    function detach(){
      if(!count)return;
      while(count)world.remove(prefix+':'+(--count));
      active.delete(prefix)
    }
    try{
      for(const c of colliders)world.block(prefix+':'+(count++),c,c.surface)
    }catch(error){detach();throw error}
    return detach
  }
}

/** Compile once. Keep the opaque shell visible and cull room-local dressing. */
export function compileRooms(input){
  record('plan',input,['rooms','wall','slab','frame']);
  const {wall=.18,slab=.16,frame=.055}=input;
  scalar('wall',wall,.001);scalar('slab',slab,.001);scalar('frame',frame,0);
  const layoutData=layout(input,wall,slab,frame);
  const data=shell(layoutData,wall,slab);
  return {...data,...queries(layoutData.rooms,slab,data.portals),install:installer(data.colliders)}
}

