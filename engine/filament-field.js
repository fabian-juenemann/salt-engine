// A procedural field for speculative scenery. Never a source of catalogue data.
// Coordinates use normalised signed shorts. RGB stores linear radiance with a
// separate range for haze. The top bit of the final byte distinguishes points
// from haze, the lower seven bits encode the width. Ten bytes per sample.
import { random } from './math.js';

function network(n, inner, rand) {
  // A fixed neighbourhood and four running minima avoid constructing and
  // sorting a full distance table for each junction.
  const bins = Math.max(2, Math.floor(Math.cbrt(n) * .81));
  const stride = bins + 2;
  const plane = stride * stride;
  const cell = new Int32Array(plane * stride).fill(-1);
  const links = new Int32Array(n);
  const nodes = [];
  const key = x => 1 + Math.min(bins - 1, Math.floor((x + 1) * .5 * bins));
  for (let i=0; i<n; i++) {
    const t = rand(), r = inner + (1-inner)*(.035+.93*Math.pow(t,.63));
    const a=rand()*Math.PI*2, b=rand()*2-1, h=r*Math.sqrt(1-b*b);
    const x=h*Math.cos(a), y=b*r, z=h*Math.sin(a);
    const j = key(x) + key(y)*stride + key(z)*plane;
    links[i] = cell[j];
    cell[j] = i;
    const w=rand();
    nodes.push({x,y,z,j,weight:.22+.96*w*w,temperature:rand()});
  }
  const adjacent = new Int32Array(n*4).fill(-1);
  const best = new Float64Array(4);
  const edges = [];
  for (let i=0; i<n; i++) {
    const p=nodes[i], at=4*i;
    best.fill(Infinity);
    for(let dz=-plane; dz<=plane; dz+=plane)
    for(let dy=-stride; dy<=stride; dy+=stride)
    for(let dx=-1; dx<=1; dx++) {
      for(let j=cell[p.j+dx+dy+dz]; j>=0; j=links[j]) {
        if(j===i)continue;
        const q=nodes[j];
        const x=p.x-q.x, y=p.y-q.y, z=p.z-q.z;
        const d=x*x+y*y+z*z;
        if(d>=best[3])continue;
        let k=3;
        for(; k>0 && d<best[k-1]; k--){
          adjacent[at+k]=adjacent[at+k-1];best[k]=best[k-1];
        }
        best[k]=d;adjacent[at+k]=j;
      }
    }
    for(let k=0;k<4;k++){
      const j=adjacent[at+k];
      if(j<0)break;
      if(j<i && (adjacent[j*4]===i || adjacent[j*4+1]===i ||
         adjacent[j*4+2]===i || adjacent[j*4+3]===i))continue;
      const q=nodes[j], d=Math.sqrt(best[k]);
      const w=rand();
      // The centre line and its fainter tributary meet at each end.
      // Shared bends along the whole strand retain structure in parallax.
      edges.push({p,q,dx:q.x-p.x,dy:q.y-p.y,dz:q.z-p.z,
        bx:(rand()-.5)*d*.43,by:(rand()-.5)*d*.43,bz:(rand()-.5)*d*.43,
        sx:(rand()-.5)*d*.34,sy:(rand()-.5)*d*.34,sz:(rand()-.5)*d*.34,
        width:(.034+.092*rand())*d,weight:(.35+.90*w*w)*(p.weight+q.weight)*.68});
    }
  }
  return {nodes,edges};
}

export function createFilamentField({count, junctions=2048, innerRadius=.10, seed=92}={}) {
  if(!Number.isInteger(count)||count<=0||count>4_000_000 ||
     !Number.isInteger(junctions)||junctions<16||junctions>65536 ||
     !(Number.isFinite(innerRadius)&&innerRadius>=0&&innerRadius<=.75)||
     !Number.isSafeInteger(seed))throw new RangeError('Invalid filament field dimensions or seed');
  const rand=random(seed);
  const {nodes,edges}=network(junctions,innerRadius,rand);
  const position=new Int16Array(3*count);
  const light=new Uint8Array(4*count);
  const size=1/Math.cbrt(junctions);
  const min2=(innerRadius+.00004)**2, max2=.9999;
  for(let i=0;i<count;i++){
    const p=rand();
    const edge=edges[(rand()*edges.length)|0];
    const a=edge.p;
    const soft=rand()<.115;
    let x,y,z,density,tint,spread;
    if(p<.74){
      const t=rand(), bow=4*t*(1-t), side=t*2-1;
      const branch=rand()<.24;
      const s=bow*(side+(branch?.94:0));
      x=a.x+edge.dx*t+edge.bx*bow+edge.sx*s;
      y=a.y+edge.dy*t+edge.by*bow+edge.sy*s;
      z=a.z+edge.dz*t+edge.bz*bow+edge.sz*s;
      const fuzz=rand();
      spread=edge.width*(.57+bow*.78)*(soft?1.75:.16+2.35*fuzz*fuzz);
      tint=a.temperature*(1-t)+edge.q.temperature*t;
      density=edge.weight*(branch?.68:1)*(.78+.46*side*side);
    }else if(p<.964){
      const knot=nodes[(rand()*junctions)|0];
      const width=rand();
      x=knot.x;y=knot.y;z=knot.z;
      spread=size*(soft?.36:.027+.45*width*width);
      tint=knot.temperature;
      density=1.38*knot.weight;
    }else{
      // Faint interstitial light keeps the voids distinct from hard cut-outs.
      x=a.x;y=a.y;z=a.z;spread=size*3.1;tint=rand();density=.17;
    }
    x+=(rand()+rand()-1)*spread;
    y+=(rand()+rand()-1)*spread;
    z+=(rand()+rand()-1)*spread;
    const r2=x*x+y*y+z*z;
    // Keep the entire footprint outside the inner region, even after packing.
    if(r2<min2||r2>max2){x=a.x;y=a.y;z=a.z}
    position[3*i]=Math.round(x*32767);
    position[3*i+1]=Math.round(y*32767);
    position[3*i+2]=Math.round(z*32767);
    const u=rand(), peak=u*u*u;
    const warm=rand()*.53+tint*.36+.11*density;
    const flux=Math.min(1,density*(.165+.77*peak+.36*peak*peak));
    const gain=flux*255;
    // Dense knots can lift the red channel above one before packing.
    light[4*i]=Math.min(255,Math.round((.39+.61*warm)*gain));
    light[4*i+1]=Math.round((.65+.24*warm)*gain);
    light[4*i+2]=Math.round((1-.36*warm*warm)*gain);
    light[4*i+3]=(soft?0:128)+Math.round(127*(.12*rand()+.88*peak));
  }
  return {position,light};
}
