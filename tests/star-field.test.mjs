import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DoubleSide,Euler,Group,Matrix4,PerspectiveCamera,Vector3} from 'three';
import {StarField,colourToKelvin,loadStarField,logToMagnitude,magnitudeToLog,rangeReader,starPalette,starWhite} from 'saltkit-webgl/star-field';
import {StarChoice,crc32,readStarCell,readStarHead} from 'saltkit-webgl/star-cells';
import {checkStars,packStars,readTable,writeStars} from '../tools/star-pack.mjs';

// TEST DATA: a generated disc, a centre and a halo around an observer at the
// origin. Unit light year. No catalogue and no real star.
const PARSEC=3.26156;
function random(seed){
  return ()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
}
function testStars(n,seed=7){
  const r=random(seed),c={x:new Float64Array(n),y:new Float64Array(n),z:new Float64Array(n),mag:new Float32Array(n),colour:new Float32Array(n)};
  for(let i=0;i<n;i++){
    const a=r()*2*Math.PI,near=r()<.35,d=near?6000*r()**.8:-8500*Math.log(1-.995*r());
    c.x[i]=(near?0:26000)+d*Math.cos(a);c.z[i]=d*Math.sin(a);c.y[i]=-450*Math.log(1-.999*r())*(r()<.5?-1:1);
    const giant=r()<.3;
    c.mag[i]=giant?.6+1.3*(r()+r()-1)-4*r()**8:-2+14*r()**.55;
    c.colour[i]=giant?1+.9*r():-.15+.2*(c.mag[i]+1);
  }
  return c
}
async function packed(n,options={}){
  const stars=testStars(n),data=[],file=packStars(stars,{parsecs:1/PARSEC,...options,onCell:d=>data.push(d)});
  const head=await readStarHead(file.head),all=new Uint8Array(file.bytes);
  data.forEach((d,i)=>all.set(d,head.offset[i]));
  return {stars,file,data,head,all}
}
const place=(head,cell,j)=>[0,1,2].map(a=>head.box[4*cell.id+a]-head.box[4*cell.id+3]+
  2*head.box[4*cell.id+3]/2**24*(cell.high[4*j+a]*256+cell.low[4*j+a]));
const base=await packed(60000),cells=[];
for(let i=0;i<base.head.cells;i++)cells.push(await readStarCell(base.head,i,base.data[i]));
// Every star of the file as the renderer sees it.
const flat=cells.flatMap(cell=>Array.from({length:cell.count},(_,j)=>{
  const p=place(base.head,cell,j),c=3*cell.low[4*j+3];
  return {id:cell.id,j,p,l:base.head.logMin+base.head.logStep*cell.log[j]+2*Math.log2(10*PARSEC),rgb:base.head.palette.slice(c,c+3)}
}));
const flux=(s,e)=>2**s.l/((s.p[0]-e[0])**2+(s.p[1]-e[1])**2+(s.p[2]-e[2])**2);
function wholeLight(eye){
  const sum=[0,0,0];
  for(const s of flat){const f=flux(s,eye);for(let a=0;a<3;a++)sum[a]+=f*s.rgb[a]}
  return sum
}
// The light a choice puts into the picture: single stars and glows.
function chosenLight(choice,eye){
  const {head}=base,sum=[0,0,0];
  for(let d=0;d<choice.drawn;d++){
    const cell=cells[choice.id[d]];
    for(let j=0;j<choice.count[d];j++){
      const l=head.logMin+head.logStep*cell.log[j],w=choice.weight[d]*Math.min(1,Math.max(0,(l-choice.cut[d])/choice.ramp));
      const p=place(head,cell,j),f=w*2**(l+choice.reach)/((p[0]-eye[0])**2+(p[1]-eye[1])**2+(p[2]-eye[2])**2);
      for(let a=0;a<3;a++)sum[a]+=f*head.palette[3*cell.low[4*j+3]+a]
    }
  }
  for(let g=0;g<choice.glows;g++)for(let a=0;a<3;a++)sum[a]+=choice.glow[12*g+9+a];
  return sum
}
const off=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v/b[i]-1)));
function full(options){
  const choice=new StarChoice(base.head,options);
  cells.forEach((c,i)=>{choice.loaded[i]=c;choice.grown[i]=1});
  return choice
}

test('packing keeps every star within the promised step and is repeatable',async()=>{
  const {stars,file,head}=base;
  assert.equal(head.stars,60000);assert.equal(flat.length,60000);
  assert.equal(Buffer.compare(Buffer.from(packStars(stars,{parsecs:1/PARSEC}).head),Buffer.from(file.head)),0);
  // Match by the sorted distance to the observer, then compare all columns.
  const key=(x,y,z)=>`${Math.round(x/400)},${Math.round(y/400)},${Math.round(z/400)}`,grid=new Map();
  flat.forEach(s=>{const k=key(...s.p);(grid.get(k)??grid.set(k,[]).get(k)).push(s)});
  let worst=0,magnitude=0;
  for(let i=0;i<stars.x.length;i+=37){
    const at=[stars.x[i],stars.y[i],stars.z[i]],d=Math.hypot(...at);let best=null,least=Infinity;
    for(let a=-1;a<2;a++)for(let b=-1;b<2;b++)for(let c=-1;c<2;c++)for(const s of grid.get(key(at[0]+400*a,at[1]+400*b,at[2]+400*c))??[]){
      const m=logToMagnitude(s.l-2*Math.log2(10*PARSEC)),e=Math.hypot(s.p[0]-at[0],s.p[1]-at[1],s.p[2]-at[2])+1000*Math.max(0,Math.abs(m-stars.mag[i])-.001);
      if(e<least){least=e;best=m}
    }
    worst=Math.max(worst,least/Math.max(d,1));magnitude=Math.max(magnitude,Math.abs(best-stars.mag[i]))
  }
  assert.ok(worst<=2e-5,`position ${worst}`);assert.ok(magnitude<.001,`magnitude ${magnitude}`);
  assert.ok(file.bytes/60000<12);
  // The store on the graphics card is as wide as the largest cell, not as the limit.
  assert.equal(head.capacity,Math.max(...head.count));
  const small=(await packed(500,{capacity:60000})).head;assert.equal(small.capacity,Math.max(...small.count))
});
test('stars on the far faces of a cell keep the tolerance too',async()=>{
  for(const edge of [47,94,189,370]){
    const at=[[1000,0,0],[1000+edge,edge,edge]],data=[];
    const head=await readStarHead(packStars({x:at.map(p=>p[0]),y:at.map(p=>p[1]),z:at.map(p=>p[2]),mag:[1,2],colour:[1,1]},{onCell:d=>data.push(d)}).head);
    const cell=await readStarCell(head,0,data[0]);assert.equal(cell.count,2);
    at.forEach((p,j)=>{const q=place(head,cell,j),e=Math.hypot(...p.map((v,a)=>v-q[a]))/Math.hypot(...p);assert.ok(e<=2e-5,`${edge}: ${e}`)})
  }
});

test('damaged, short and foreign files are refused',async()=>{
  const {file,data,head}=base,bad=Uint8Array.from(file.head);bad[200]^=4;
  await assert.rejects(readStarHead(bad),/damaged/);
  await assert.rejects(readStarHead(file.head.subarray(0,60)),/incomplete/);
  await assert.rejects(readStarHead(new Uint8Array(400)),/Not a star head/);
  const later=Uint8Array.from(file.head);later[4]=9;await assert.rejects(readStarHead(later),/Unknown star format/);
  const cell=Uint8Array.from(data[3]);cell[cell.length>>1]^=1;
  await assert.rejects(readStarCell(head,3,cell),/damaged/);
  await assert.rejects(readStarCell(head,3,data[3].subarray(1)),/damaged/);
  assert.equal(crc32(new TextEncoder().encode('123456789')),0xCBF43926);
  // A colour without light, and stars too faint for any number.
  for(const dark of [{palette:Array(768).fill(0).map((v,i)=>i<384?0:1)},{mag:900}]){
    const n=3000,r=random(9),at=()=>Array.from({length:n},()=>r()*(r()<.5?1:9)),x=at(),stars={x,y:at(),z:at(),mag:x.map(v=>v>2?dark.mag??1:1),colour:x.map(v=>v>2?0:3)};
    const got=await readStarHead(packStars(stars,{capacity:64,palette:dark.palette}).head);assert.ok(got.cells>9);
    for(const v of [got,got.own])for(const k of ['light','centre','spread'])assert.ok(v[k].every(Number.isFinite),k)
  }
  assert.throws(()=>packStars({x:[0],y:[0],z:[NaN],mag:[1],colour:[1]}));
  assert.throws(()=>packStars({x:[0,1],y:[0],z:[0],mag:[1],colour:[1]}))
});

test('the light of the picture stays within one percent on every way',()=>{
  const ways={out:t=>[.3+10**(5.3*t),.4*10**(4.7*t),2],along:t=>[26000*t,40,300*Math.sin(5*t)],
    up:t=>[26000,10**(1+4.5*t),0],near:t=>[2000+4000*t,-900+1800*t,700]};
  for(const [name,way] of Object.entries(ways))for(const [floor,stars] of [[-13,200000],[-7,200000],[-9,20000]]){
    const choice=full({stars});let last;
    for(let i=0;i<=36;i++){
      const eye=way(i/36),whole=wholeLight(eye);
      choice.select(eye,null,floor,floor+9,!i);
      const light=chosenLight(choice,eye),e=off(light,whole),ratio=light[1]/whole[1];
      assert.ok(e<.01,`${name} ${floor} ${stars}: ${e} at ${eye}`);
      if(last)assert.ok(Math.abs(ratio/last-1)<.01,`${name}: jump`);
      last=ratio;assert.ok(choice.stars<=stars)
    }
  }
});

test('light is complete while cells arrive in a view from outside, and at the end everywhere',()=>{
  for(const [eye,strict,floor] of [[[-60000,40000,0],true,-18],[[300,200,0],false,-11]]){
    const choice=new StarChoice(base.head),whole=wholeLight(eye);
    choice.select(eye,null,floor,floor+9,true);
    assert.equal(choice.stars,0);assert.equal(choice.wanted[0].id,0);
    assert.ok(choice.wanted.length>1,'cells below are asked for in the same frame');
    let last=chosenLight(choice,eye);if(strict)assert.ok(off(last,whole)<.01,`${off(last,whole)}`);
    for(let step=0;step<400&&(choice.wanted.length||step%8);step++){
      const next=choice.wanted[0];
      if(step%8===0&&next){choice.loaded[next.id]=cells[next.id];choice.grown[next.id]=0}
      for(let i=0;i<choice.loaded.length;i++)if(choice.loaded[i])choice.grown[i]=Math.min(1,choice.grown[i]+.125);
      choice.select(eye,null,floor,floor+9);
      const light=chosenLight(choice,eye);
      if(strict){assert.ok(off(light,whole)<.01);assert.ok(off(light,last)<.01)}
      last=light
    }
    assert.equal(choice.wanted.length,0);assert.ok(choice.stars>1000);assert.ok(off(last,whole)<.01)
  }
});

test('stars of a black colour below the limit leave the glow finite',async()=>{
  // Bright stars with light, faint ones without any. Between them lies the middle of the ramp.
  const n=400,r=random(3),stars={x:[],y:[],z:[],mag:[],colour:[]};
  for(let i=0;i<n;i++){for(const k of ['x','y','z'])stars[k].push(100*(r()-.5));stars.mag.push(i<200?i/100:4);stars.colour.push(i<200?3:0)}
  const data=[],head=await readStarHead(packStars(stars,{parsecs:1/PARSEC,palette:Array(768).fill(0).map((v,i)=>i<384?0:1),onCell:d=>data.push(d)}).head),choice=new StarChoice(head);
  assert.equal(head.cells,1);choice.loaded[0]=await readStarCell(head,0,data[0]);choice.grown[0]=1;let glows=0;
  for(let floor=-30;floor<0;floor+=.05){choice.select([0,0,9e3],null,floor,floor+3,true);glows+=choice.glows;assert.ok(choice.glow.subarray(0,12*choice.glows).every(Number.isFinite),`${floor}`)}
  assert.ok(glows>9);
});
test('the glow of a cell loses exactly what its drawn stars gain',async()=>{
  // Each cell as a catalogue of its own, seen from so far that only its light counts.
  const check=(head,cell,limits,least)=>{
    const {id}=cell,cut=(a,n)=>a.slice(n*id,n*id+n),own={light:cut(head.own.light,3),centre:cut(head.own.centre,3),spread:cut(head.own.spread,6)};
    const choice=new StarChoice({...head,cells:1,mask:[0],count:[cell.count],box:cut(head.box,4),top:[cell.log[0]],...own,own});
    choice.loaded[0]=cell;choice.grown[0]=1;
    const [x,y,z,half]=cut(head.box,4),eye=[x+4e4*half,y+9e3*half,z-2e4*half],far=Math.log2(choice._near(0,eye))-choice.reach;
    const l=[...cell.log].map(v=>head.logMin+head.logStep*v),f=l.map((v,j)=>2**(v+choice.reach)/place(head,cell,j).reduce((s,p,a)=>s+(p-eye[a])**2,0));
    const whole=[0,1,2].map(a=>f.reduce((s,v,j)=>s+v*head.palette[3*cell.low[4*j+3]+a],0));
    for(let i=0;i<=limits;i++){
      const from=l[0]+.5-(l[0]-l.at(-1)+2)*i/limits;choice.select(eye,null,from-far,99,true);
      const light=[0,1,2].map(a=>{
        let sum=0;for(let g=0;g<choice.glows;g++)sum+=choice.glow[12*g+9+a];
        if(choice.drawn)for(let j=0;j<choice.count[0];j++)sum+=choice.weight[0]*Math.min(1,Math.max(0,l[j]-choice.cut[0]))*f[j]*head.palette[3*cell.low[4*j+3]+a];
        return sum
      });
      assert.ok(off(light,whole)<least,`cell ${id} of ${cell.count} stars, limit ${from}: ${off(light,whole)}`)
    }
  };
  // One star with most of the light, among fifteen others of the same block.
  const r=random(3),at=()=>Array.from({length:16},()=>1000+40*r()),data=[];
  const head=await readStarHead(packStars({x:at(),y:at(),z:at(),mag:[-5,...Array(15).fill(0)],colour:Array(16).fill(.8)},{onCell:d=>data.push(d)}).head);
  assert.equal(head.cells,1);check(head,await readStarCell(head,0,data[0]),60,1e-4);
  for(const cell of cells)check(base.head,cell,24,1e-4)
});

// The scalar lines of a shader are valid JavaScript but for the word float. The
// tests run them as they stand, so a changed shader is a changed test.
const glsl=(text,out,...names)=>Function('max','min','clamp','sqrt','length','vec2',...names,text.replace(/\bfloat /g,'let ')+';return '+out)
  .bind(null,Math.max,Math.min,(x,a,b)=>Math.min(b,Math.max(a,x)),Math.sqrt,v=>Math.hypot(...v),(...v)=>v);
const field0=new StarField(base.head,()=>{},{slots:1}),{dots:{material:{vertexShader:dotShader}},discs:{material:{fragmentShader:discShader}},glow:{material:{vertexShader:glowShader}},copy:{material:{fragmentShader:copyShader}}}=field0;
// Runs lines of GLSL in single precision: the result of every operation is rounded
// to 32 bits. Vectors are lists, matrices are lists of columns.
function shader(source,round=Math.fround){
  const words=source.replace(/\/\/.*/g,'').match(/\d*\.?\d+(?:e[+-]?\d+)?\.?|[A-Za-z_]\w*|&&|\|\||[<>=!*\/]=|<<|>>|\S/g);let at=0;
  const take=w=>words[at]===w&&++at,need=w=>{if(!take(w))throw Error(`${w} expected at ${words.slice(at,at+9).join(' ')}`)};
  const each=f=>function go(a,b){return Array.isArray(a)?a.map((v,i)=>go(v,Array.isArray(b)?b[i]:b)):Array.isArray(b)?b.map(v=>go(a,v)):round(f(a,b))};
  const plus=each((a,b)=>a+b),times=each((a,b)=>a*b),sum=v=>v.reduce((a,b)=>round(a+b)),dot=(a,b)=>sum(times(a,b)),turned=m=>m[0].map((_,i)=>m.map(c=>c[i]));
  const by=(a,b)=>{const grid=m=>Array.isArray(m?.[0]);return grid(a)?grid(b)?b.map(c=>by(a,c)):turned(a).map(r=>dot(r,b)):times(a,b)};
  const vec=n=>(...v)=>{v=v.flat();return v.length===1?Array(n).fill(v[0]):v};
  const calls={dot,transpose:turned,vec2:vec(2),vec3:vec(3),vec4:vec(4),mat3:(...c)=>c.length===3?c:[0,3,6].map(i=>c.slice(i,i+3)),max:each(Math.max),min:each(Math.min),
    length:v=>round(Math.sqrt(dot(v,v))),normalize:v=>{const l=round(Math.sqrt(dot(v,v)));return v.map(x=>round(x/l))},sqrt:each(Math.sqrt),exp:each(Math.exp),abs:each(Math.abs),clamp:(x,a,b)=>Math.min(b,Math.max(a,x)),float:x=>x};
  const levels=[['||'],['&&'],['==','!='],['<','>','<=','>='],['&'],['<<','>>'],['+','-'],['*','/']];
  const two={'||':(a,b)=>a||b,'&&':(a,b)=>a&&b,'==':(a,b)=>a===b,'!=':(a,b)=>a!==b,'<':(a,b)=>a<b,'>':(a,b)=>a>b,'<=':(a,b)=>a<=b,'>=':(a,b)=>a>=b,'&':(a,b)=>a&b,'<<':(a,b)=>a<<b,'>>':(a,b)=>a>>b,'+':plus,'-':each((a,b)=>a-b),'*':by,'/':each((a,b)=>a/b)};
  const expression=()=>{const c=binary(0);if(!take('?'))return c;const a=expression();need(':');const b=expression();return e=>c(e)?a(e):b(e)};
  const binary=n=>{if(n===levels.length)return unary();let a=binary(n+1);while(levels[n].includes(words[at])){const f=two[words[at++]],l=a,r=binary(n+1);a=e=>f(l(e),r(e))}return a};
  const list=()=>{const out=[];if(!take(')')){do out.push(expression());while(take(','));need(')')}return out};
  const unary=()=>{
    if(take('-')){const v=unary();return e=>each(x=>-x)(v(e))}
    let v;const w=words[at++];
    if(w==='('){v=expression();need(')')}
    else if(/^[\d.]/.test(w)){const x=round(+w);v=()=>x}
    else if(take('(')){const f=calls[w],args=list();if(!f)throw Error('unknown '+w);v=e=>f(...args.map(a=>a(e)))}
    else v=e=>{if(!(w in e))throw Error('unknown '+w);return e[w]};
    for(;;){
      const u=v;
      if(take('[')){const i=expression();need(']');v=e=>u(e)[i(e)]}
      else if(take('.')){const part=[...words[at++]].map(c=>Math.max('xyzw'.indexOf(c),'rgba'.indexOf(c)));v=e=>part.length>1?part.map(i=>u(e)[i]):u(e)[part[0]]}
      else return v
    }
  };
  const line=()=>{
    if(take('{')){const all=[];while(!take('}'))all.push(line());return e=>all.some(l=>l(e))}
    if(take('if')){need('(');const c=expression();need(')');const then=line();return e=>c(e)&&then(e)}
    if(take('return')){need(';');return()=>true}
    if(/^(float|vec[234]|mat3)$/.test(words[at])&&words[at+1]!=='(')at++;
    const all=[];
    do{const name=words[at++],how=words[at++],v=expression();all.push(how==='='?e=>{e[name]=v(e)}:e=>{e[name]=two[how[0]](e[name],v(e))})}while(take(','));
    need(';');return e=>{for(const l of all)l(e)}
  };
  const main=line();return env=>{const e={...env};main(e);return e}
}
const body=text=>text.slice(text.indexOf('void main(){')+11);
const discShare=glsl('',/float share\(float light\)\{return (.*);\}/.exec(dotShader)[1],'uShare','light');
const glowMain=shader(body(glowShader)),glowWide=shader(body(glowShader),x=>x);
// One glow on the screen: the turn of the camera, the zoom, and the twelve numbers.
const lens=(zoom,wide=1920,high=1080)=>({uLens:[[zoom*high/wide,0,0,0],[0,zoom,0,0],[0,0,-1,-1],[0,0,0,0]],uPort:[wide,high,8,64]});
const glowAt=(run,turn,view,g,corner=0)=>{const f=[...g].map(Math.fround);return run({uTurn:turn,...view,gl_VertexID:corner,place:f.slice(0,3),wide:f.slice(3,6),cross_:f.slice(6,9),light:f.slice(9,12)})};
test('dots, discs and glows together hold the light of the catalogue, and every number is finite',async()=>{
  // A cell with a millionth of the light around it gets a shape made of rounding.
  // In 39 of 16,000 files built for this, two of its three directions were negative.
  const bent=await readStarHead(base.file.head);for(let i=0;i<bent.cells;i++)bent.own.spread.set([0,0,0,.02,.02,.02],6*i);
  const {head}=base,r=random(11),pick=n=>Math.floor(r()*n),log=(a,b)=>a*(b/a)**r(),uShare={x:2**-3,y:2**3};let worst=0,exact=0,above=0,zero=0;
  // The middle of the light of a cell, where rounding leaves a distance of exactly
  // zero. Only there a division by the distance fails.
  const middle=(c,a)=>head.box[4*c+a]+head.box[4*c+3]*head.own.centre[3*c+a];
  const still=cells.map((cell,c)=>c).filter(c=>head.own.light[3*c]>0&&[0,1,2].every(a=>head.box[4*c+a]-middle(c,a)+head.own.centre[3*c+a]*head.box[4*c+3]===0));
  for(let n=0;n<240;n++){
    // Next to a star, on a star, in the middle of the light of a cell, and on a corner of a box.
    const kind=n%4,star=flat[pick(flat.length)],c=kind===2?still[pick(still.length)]:pick(head.cells),half=head.box[4*c+3],away=log(1e-6,1e5),dir=[r()-.5,r()-.5,r()-.5],long=Math.hypot(...dir);
    const eye=[0,1,2].map(a=>kind===0?star.p[a]+away*dir[a]/long:kind===1?star.p[a]:kind===2?middle(c,a):head.box[4*c+a]+half);
    // Any part of the cells is there, each at any point of its fading. In every
    // second view those close to the eye are there, as when nothing refines.
    const odd=n%5===0,choice=new StarChoice(odd?bent:head,{stars:Math.round(log(300,200000)),cells:Math.round(log(5,1024))}),part=[0,.5,1][pick(3)],near=n%8<4;
    cells.forEach((cell,i)=>{if(r()<part||near&&choice._near(i,eye)<(1.5*head.box[4*i+3])**2){choice.loaded[i]=cell;choice.grown[i]=r()<.5?1:r()}});
    if(kind===2&&!near)choice.loaded[c]=null;
    const one=magnitudeToLog(-4+20*r());
    for(let turn=0;turn<2;turn++){
      choice.select(eye,null,one-11,one-3,!turn);
      const sum=[0,0,0];if(choice.used>one-3)above++;
      for(let d=0;d<choice.drawn;d++){
        const cell=cells[choice.id[d]];
        for(let j=0;j<choice.count[d];j++){
          const l=head.logMin+head.logStep*cell.log[j],p=place(head,cell,j),q=Math.max(1e-30,p.reduce((s,v,a)=>s+(v-eye[a])**2,0));
          const light=choice.weight[d]*Math.min(1,Math.max(0,(l-choice.cut[d])/choice.ramp))*2**(l+choice.reach-one)/q,share=discShare(uShare,light);
          const shown=(share<1?(1-share)*light:0)+(j<choice.sprites[d]?share*light:0);
          for(let a=0;a<3;a++)sum[a]+=shown*head.palette[3*cell.low[4*j+3]+a]
        }
      }
      const q=new Matrix4().makeRotationFromEuler(new Euler(6*r(),6*r(),6*r())).elements,facing=[0,4,8].map(i=>[...q.slice(i,i+3)].map(Math.fround)),view=lens(log(1,40));
      for(let g=0;g<choice.glows;g++){
        const [x,y,z,xx,yy,zz,xy,xz,yz,...light]=choice.glow.subarray(12*g,12*g+12);if(!x&&!y&&!z)zero++;
        assert.ok([x,y,z,xx,yy,zz,xy,xz,yz,...light].every(Number.isFinite)&&light.every(v=>v>=0),`glow ${g} of view ${n}: ${light}`);
        for(let a=0;a<3;a++)sum[a]+=light[a]*2**-one;
        // The same glow on the screen of a camera with any turn and zoom.
        if(g%8===0||!x){const out=glowAt(glowMain,facing,view,choice.glow.subarray(12*g,12*g+12),g>>3&3);assert.ok([...out.gl_Position,...out.vLight,...out.vAt].every(Number.isFinite),`glow ${g} in view ${n}: ${out.gl_Position}, ${out.vLight}`)}
      }
      if(kind===1)continue; // The light on a star itself has no limit.
      assert.ok(sum.every(Number.isFinite));
      if(!near||odd)continue;
      const e=off(sum,wholeLight(eye).map(v=>v*2**-one));worst=Math.max(worst,e);exact++;
      assert.ok(e<.01,`view ${n}: ${e} at ${eye}, limit ${choice.used-one}`)
    }
  }
  assert.ok(exact>100&&above>20&&zero>20,`${exact} ${above} ${zero}`);
  // The images of 16 bits get the largest number they can hold and no infinity.
  const disc=glsl('',/gl_FragColor=vec4\((.*),1\.\);/.exec(discShader)[1],'vLight','u','vDisc'),copy=glsl('',/gl_FragColor=(.*);\}/.exec(copyShader)[1],'texelFetch','uImage','ivec2','gl_FragCoord');
  assert.equal(disc(1e20,1,{w:0}),65504);assert.equal(disc(7,1,{w:0}),7);
  assert.equal(copy(()=>1e9,0,()=>0,{}),65504);assert.equal(copy(()=>3,0,()=>0,{}),3);
  // Without EXT_float_blend the glow goes into 16 bits directly.
  const glow=shader(body(field0.glow.material.fragmentShader)),shine=(light,at)=>glow({vLight:light,vAt:at}).gl_FragColor;
  assert.deepEqual(shine([1e20,7e4,2],[0,0]).slice(0,2),[65504,65504]);assert.ok(Math.abs(shine([1e20,7e4,2],[0,0])[2]-2*(1-Math.exp(-4.5)))<1e-5);assert.deepEqual(shine([1e30,1,1],[3,3]).slice(0,3),[0,0,0])
});
test('a glow has a finite place, width and light in 32 bits, however close its middle is',()=>{
  const r=random(23),log=(a,b)=>a*(b/a)**r(),still=[[1,0,0],[0,1,0],[0,0,1]];let near=0,seen=0;
  const finite=(g,turn,view,name)=>{for(let k=0;k<4;k++){const out=glowAt(glowMain,turn,view,g,k);assert.ok([...out.gl_Position,...out.vLight,...out.vAt].every(Number.isFinite)&&out.vLight.every(v=>v>=0),`${name}: ${out.gl_Position}, ${out.vLight}`)}};
  // A cell of 100,000 light years whose middle the eye passes, and the same with a long lens.
  for(const w of [3,.03,.003,1e-5,1e-8,1e-20,1e-38])for(const zoom of [2.14,21.4])for(const cross of [0,1.2e8]){
    const g=[.2*w,.1*w,-w,2.5e8,2.4e8,2.3e8,cross,-cross/3,cross/5,1,.9,.8],view=lens(zoom),name=`${w} ly, zoom ${zoom}, cross ${cross}`;finite(g,still,view,name);
    // Finite is not enough: a square that is too large would also put out the light.
    assert.ok(Math.abs(glowAt(glowMain,still,view,g).vLight[0]/glowAt(glowWide,still,view,g).vLight[0]-1)<.01,name)
  }
  for(let n=0;n<6000;n++){
    const q=new Matrix4().makeRotationFromEuler(new Euler(6*r(),6*r(),6*r())).elements,turn=[0,4,8].map(i=>[...q.slice(i,i+3)].map(Math.fround)),view=lens(log(.5,100));
    const size=log(1e-6,1e6),far=n%2?log(1e-30,1e7):size*log(.03,1e3),dir=[r()-.5,r()-.5,r()-.5],long=Math.hypot(...dir),a=[0,1,2].map(()=>[0,1,2].map(()=>size*(r()-.5)));
    const form=(i,j)=>a.reduce((s,v)=>s+v[i]*v[j],0),g=[...dir.map(v=>v/long*far),form(0,0),form(1,1),form(2,2),form(0,1),form(0,2),form(1,2),log(1e-9,1e25),1,0];
    finite(g,turn,view,`glow ${n}`);
    // Wherever 32 bits are enough, they give what 64 bits give.
    if(n%2)continue;
    const one=glowAt(glowMain,turn,view,g,n>>1&3),two=glowAt(glowWide,turn,view,g,n>>1&3);if(!two.vLight[0])continue;
    seen++;if(size>3*far)near++;
    assert.ok(Math.abs(one.vLight[0]/two.vLight[0]-1)<.02,`light of glow ${n}: ${one.vLight[0]} and ${two.vLight[0]}`);
  }
  assert.ok(seen>800&&near>100,`${seen} ${near}`)
});

test('a small budget is never exceeded and the threshold comes back after it',()=>{
  const choice=full({stars:5000,cells:20,glows:4000});
  for(let i=0;i<30;i++){
    const eye=[400*i,60,20*i];choice.select(eye,null,-14,-5);
    assert.ok(choice.stars<=5000&&choice.drawn<=20&&!choice.full);assert.ok(choice.stars>1000);
    assert.equal(choice.lost,0);assert.ok(off(chosenLight(choice,eye),wholeLight(eye))<.01)
  }
  assert.ok(choice.used>-14);
  for(let i=0;i<600&&(!i||!choice.settled);i++)choice.select([-900000,0,0],null,-14,-5);
  assert.ok(choice.settled);assert.equal(choice.used,-14);
  assert.throws(()=>new StarChoice(base.head,{stars:0}));assert.throws(()=>new StarChoice(base.head,{ramp:0}))
});

test('a star next to the eye is drawn alone, also with a small budget in a large box',async()=>{
  // A hundred thousand light years with nothing brighter than magnitude 0, and one such star at 10 light years.
  const r=random(5),n=6000,c={x:[],y:[],z:[],mag:[],colour:[]};
  for(let i=0;i<n;i++){for(const k of ['x','y','z'])c[k].push(1e5*(r()-.5));c.mag.push(8*r());c.colour.push(.8)}
  c.x[0]=6;c.y[0]=8;c.z[0]=0;c.mag[0]=0;c.x[1]=c.y[1]=c.z[1]=-5e4;c.x[2]=c.y[2]=c.z[2]=5e4;
  const {head,all}=await (async()=>{const data=[],file=packStars(c,{parsecs:1/PARSEC,capacity:64,onCell:d=>data.push(d)}),head=await readStarHead(file.head),all=[];for(let i=0;i<head.cells;i++)all.push(await readStarCell(head,i,data[i]));return {head,all}})();
  const choice=new StarChoice(head,{stars:150});all.forEach((v,i)=>{choice.loaded[i]=v;choice.grown[i]=1});
  const cell=all.find(v=>[...v.log.keys()].some(j=>Math.hypot(...place(head,v,j))<11)),j=[...cell.log.keys()].find(j=>Math.hypot(...place(head,cell,j))<11);assert.ok(cell.id>0);
  choice.select([0,0,0],null,-20,-12,true);assert.ok(choice.used>-14&&!choice.full,`${choice.used}`);
  const at=[...choice.id.subarray(0,choice.drawn)].indexOf(cell.id);assert.ok(at>=0&&choice.count[at]>j&&choice.weight[at]===1,'the brightest star of the sky');
  assert.ok(choice.stars<=150)
});
test('no more cells are asked for than the store can hold',()=>{
  const choice=new StarChoice(base.head,{hold:9});choice.select([26000,500,0],null,-14,-5,true);
  assert.equal(choice.wanted.length+choice.kept.length,9);
  assert.ok(choice.wanted.every((w,i,all)=>!i||all[i-1].rank>=w.rank));
  choice.wanted.forEach(({id})=>{choice.loaded[id]=cells[id];choice.grown[id]=1});
  choice.select([26000,500,0],null,-14,-5,true);assert.equal(choice.wanted.length+choice.kept.length,9);assert.ok(choice.kept.length>=7)
});

test('the brightest stars are those of a full search',()=>{
  const choice=full();
  for(const eye of [[0,0,0],[26000,500,0],[-40000,30000,9]]){
    const want=flat.map(s=>({s,f:flux(s,eye)})).sort((a,b)=>b.f-a.f).slice(0,7),got=choice.brightest(eye,7);
    assert.deepEqual(got.map(g=>[g.cell,g.index]),want.map(w=>[w.s.id,w.s.j]));
    assert.ok(got.every((g,i)=>Math.abs(g.magnitude+2.5*Math.log10(want[i].f))<1e-6))
  }
  assert.ok(choice.brightest([0,0,0],5,[1,0,0]).every(g=>g.position[0]>=0));
  assert.deepEqual(choice.brightest([0,0,0],0),[]);
  // On a star, and while the largest cell is still missing.
  assert.ok(choice.brightest(flat[9].p).every(g=>Number.isFinite(g.magnitude)));
  choice.loaded[0]=null;
  const want=flat.filter(s=>s.id).map(s=>({s,f:flux(s,[0,0,0])})).sort((a,b)=>b.f-a.f).slice(0,4);
  assert.deepEqual(choice.brightest([0,0,0]).map(g=>[g.cell,g.index]),want.map(w=>[w.s.id,w.s.j]))
});

// The arithmetic of the vertex shader with the numbers it gets, in 32 bits.
function onScreen(field,camera,eye,cell,j){
  const {choice}=field,at=Array.from(choice.id.subarray(0,choice.drawn)).indexOf(cell);
  if(at<0)return null;
  const o=8*at,rows=field.rows.image.data,f=Math.fround,star=choice.loaded[cell],e=field.uniforms.uTurn.value.elements,p=camera.projectionMatrix.elements;
  const v=[0,1,2].map(a=>f(f(f(star.high[4*j+a]*256+star.low[4*j+a]-rows[o+a])*rows[o+3])-rows[o+4+a]));
  const r=[0,1,2].map(k=>f(f(f(e[k])*v[0]+f(e[3+k])*v[1])+f(e[6+k])*v[2]));
  return [f(p[0])*r[0]/-r[2],f(p[5])*r[1]/-r[2]]
}
test('stars stand still to a small part of a pixel from one to 100,000 light years',()=>{
  const read=(start,length)=>Promise.resolve(base.all.slice(start,start+length)),camera=new PerspectiveCamera(50,16/9,.1,10);
  let checked=0;
  for(const target of [flat.find(s=>Math.hypot(...s.p)<60),flat.reduce((a,b)=>Math.hypot(...a.p)>Math.hypot(...b.p)?a:b),flat[17]]){
    const field=new StarField(base.head,read,{fade:0});
    for(const away of [1,40,3000,100000]){
      const eye=[target.p[0]-away,target.p[1]+.13*away,target.p[2]+.21*away];
      camera.position.set(0,0,0);camera.lookAt(1,-.1,-.1);camera.updateMatrixWorld();
      cells.forEach((c,i)=>{if(!field.choice.loaded[i]){field.choice.loaded[i]=c;field.choice.grown[i]=1;field.slotOf[i]=i}});
      field._order=()=>{};field.changed=true;
      field.update(camera,{eye,width:1920,height:1080,white:-60,time:0});
      // The whole tree is in the choice: each star has its own numbers.
      const got=onScreen(field,camera,eye,target.id,target.j);
      if(!got)continue;
      const v=new Vector3(...target.p.map((x,a)=>x-eye[a])).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      const error=Math.hypot((got[0]-v.x)*960,(got[1]-v.y)*540);
      assert.ok(error<.02,`${away} ly: ${error} pixels`);checked++
    }
    field.choice.loaded.fill(null);field.dispose()
  }
  assert.ok(checked>=8,`${checked}`)
});

const tick=()=>new Promise(r=>setImmediate(r));
function sky(read,options,head=base.head){
  const field=new StarField(head,read,{fade:0,...options}),camera=new PerspectiveCamera(70,16/9,.1,10);
  const errors=[];field.onError=(e,id)=>errors.push([e,id]);let time=0;
  const step=(eye=[0,0,0],more={})=>field.update(camera,{eye,width:1920,height:1080,white:4,time:time+=50,...more});
  return {field,camera,errors,step}
}
test('the lists of the shader name every chosen star once, and no side is ever hidden',()=>{
  const {field,step}=sky(()=>new Promise(()=>{}),{slots:base.head.cells});
  cells.forEach((c,i)=>{field.choice.loaded[i]=c;field.choice.grown[i]=1;field.slotOf[i]=i});field._order=()=>{};step([900,40,-20],{white:7});
  const {choice}=field;assert.ok(choice.stars>1000&&choice.sprites[0]>0);
  for(const [mesh,size,each,want] of [[field.dots,64,2,choice.count],[field.discs,8,3,choice.sprites]]){
    const list=mesh.material.uniforms.uList.value.image.data,entries=mesh.geometry.drawRange.count/size/each,seen=choice.id.slice(0,choice.drawn).map(()=>0);
    assert.ok(Number.isInteger(entries)&&entries>0);
    for(let i=0;i<entries;i++){
      const [cell,last,slot,share]=list.subarray(4*i,4*i+4);
      assert.equal(last-last%size,seen[cell]);seen[cell]=last+1;
      assert.equal(slot&4095,field.slotOf[choice.id[cell]]);assert.ok(Math.abs(share/65535-choice.weight[cell])<1e-5)
    }
    assert.deepEqual([...seen],[...want.subarray(0,choice.drawn)]);assert.equal(mesh.material.side,DoubleSide)
  }
  choice.loaded.fill(null);field.dispose()
});
test('the triangle of a disc covers all its light and hardly more',()=>{
  const {vertexShader,fragmentShader}=field0.discs.material,[,far]=/vec2 corner=(.*?)\*vec2\(/.exec(vertexShader),reach=glsl('',far,'r');
  assert.match(fragmentShader,/max\(0\.,u\*u\*sqrt\(u\)-vDisc\.w\)/);
  // Half the way to a corner is the way to a side. Places on the screen are rounded to 1/256 of a pixel.
  for(const r of [2.5,7,96])assert.ok(reach(r)/2>r+2/256&&reach(r)/2<r+.1,`${r}`)
});
// Direct3D may round down when it adds to a 16 bit number, and graphics cards do.
const down=x=>{const step=x<2**-14?2**-24:2**(Math.floor(Math.log2(x))-10);return Math.floor(x/step)*step};
test('a pixel of 16 bits keeps the light of thousands of faint stars',()=>{
  const {field,camera}=sky(()=>new Promise(()=>{}),{slots:base.head.cells}),W=1920,H=1080,phi=.61803399;
  cells.forEach((c,i)=>{field.choice.loaded[i]=c;field.choice.grown[i]=1;field.slotOf[i]=i});field._order=()=>{};
  let worst=0,without=0;
  for(const [far,white] of [[1e5,8],[1e6,12.6],[4e6,15.6]]){
    const eye=[26000,.3*far,far];camera.position.set(0,0,0);camera.lookAt(0,-.3,-1);
    field.update(camera,{eye,width:W,height:H,white,cut:true});
    const {choice}=field,rows=field.rows.image.data,list=field.dotList.image.data,{uTurn,uLens,uLight}=field.uniforms,e=uTurn.value.elements,p=uLens.value.elements,l=uLight.value;
    const plain=new Map(),grained=new Map();let sum=0;
    for(let i=0;i<field.dots.geometry.drawRange.count/128;i++){
      const [cell,last,place,share]=list.subarray(4*i,4*i+4),o=8*cell,star=choice.loaded[choice.id[cell]],grain=2**((place>>12)-15);
      for(let j=last-last%64;j<=last;j++){
        const v=[0,1,2].map(a=>(star.high[4*j+a]*256+star.low[4*j+a]-rows[o+a])*rows[o+3]-rows[o+4+a]),r=[0,1,2].map(k=>e[k]*v[0]+e[3+k]*v[1]+e[6+k]*v[2]);
        const log=l.y+l.z*star.high[4*j+3],light=Math.min(1,Math.max(0,(log-rows[o+7])*l.w))*share/65535*2**(log+l.x)/(v[0]**2+v[1]**2+v[2]**2);
        const x=Math.floor((p[0]*r[0]/-r[2]/2+.5)*W),y=Math.floor((p[5]*r[1]/-r[2]/2+.5)*H),at=y*W+x;
        if(!(light>0)||r[2]>=0||x<0||y<0||x>=W||y>=H)continue;
        const c=light*base.head.palette[3*star.low[4*j+3]+1],shift=j*phi%1;
        sum+=c;
        plain.set(at,down((plain.get(at)??0)+c));grained.set(at,down((grained.get(at)??0)+Math.floor(c/grain+shift)*grain))
      }
    }
    const lost=m=>1-[...m.values()].reduce((a,b)=>a+b,0)/sum;
    assert.ok(Math.abs(lost(grained))<.005,`${far}: ${lost(grained)}`);
    worst=Math.max(worst,Math.abs(lost(grained)));without=Math.max(without,lost(plain))
  }
  // The test means something only where plain sums fail.
  assert.ok(without>.02&&without>5*worst,`${without} ${worst}`);
  field.choice.loaded.fill(null);field.dispose()
});
test('cells load by importance, joined in ranges, within the limit of parallel requests',async()=>{
  const calls=[];let open=0,most=0;
  const read=async(start,length)=>{calls.push([start,length]);most=Math.max(most,++open);await tick();open--;return base.all.slice(start,start+length)};
  const {field,step,errors}=sky(read,{parallel:3});
  step();assert.ok(field.refining);assert.equal(field.report().stars,0);
  for(let i=0;i<2000&&field.refining;i++){await tick();await new Promise(r=>setTimeout(r,2));step()}
  const report=field.report();
  assert.equal(errors.length,0);assert.equal(field.refining,false);assert.ok(report.stars>1000);assert.equal(report.wanted,0);
  assert.equal(calls[0][0],0);assert.ok(most<=3);assert.ok(calls.length<report.loaded,'neighbours share a request');
  assert.ok(calls.every(c=>c[1]<=262144));assert.equal(report.received,calls.reduce((s,c)=>s+c[1],0));
  // The same view again asks for nothing.
  const before=calls.length;step();assert.equal(calls.length,before);
  assert.ok(report.bytes>0);field.dispose();field.dispose();assert.equal(field.update(),field)
});
test('a small store replaces old cells and keeps its slots',async()=>{
  const read=async(start,length)=>base.all.slice(start,start+length),{field,step,errors}=sky(read,{slots:12,stars:9000});
  for(const x of [0,26000,60000,0,-9000]){
    for(let i=0;i<60||(field.waiting.size&&i<600);i++){await new Promise(r=>setTimeout(r,1));step([x,300,0])}
    const used=[...field.slotOf].filter(s=>s>=0);
    assert.equal(new Set(used).size,used.length);assert.equal(used.length+field.free.length,12);
    assert.ok(field.pool.report().peakCommitted<=12*field.wide*12)
  }
  assert.equal(errors.length,0);assert.ok(field.pool.report().evictions>0);field.dispose();assert.equal(field.free.length,12)
});
test('a store that is too small never leaves out a cell that the view needs',async()=>{
  const read=async(start,length)=>base.all.slice(start,start+length);let full=0;
  for(let n=0;n<10;n++){
    const r=random(100+n),slots=6+n,{field,camera,errors,step}=sky(read,{slots}),{choice}=field,spot=()=>[20000*r(),900*(r()-.5),9000*(r()-.5)];
    let eye=spot();
    for(let leg=0;leg<3;leg++){
      const from=eye,to=spot();camera.lookAt(r()-.5,.2*(r()-.5),r()-.5);
      for(let k=1;k<=30;k++){eye=from.map((v,a)=>v+(to[a]-v)*k/30);step(eye);await tick()}
      for(let k=0,still=0;k<3000&&still<30;k++){step(eye);await tick();still=field.refining?0:still+1}
      assert.equal(field.refining,false,`${slots} slots, way ${leg}: comes to rest`);
      assert.deepEqual(choice.wanted.filter(w=>w.rank>0),[],`${slots} slots, way ${leg}`);
      if(choice.used>magnitudeToLog(4)-11)full++
    }
    assert.equal(errors.length,0);field.dispose()
  }
  assert.ok(full>5,`${full}`)
});
test('failures are reported and tried again, views left behind are cancelled',async()=>{
  let broken=true;const read=async(start,length)=>{if(broken)throw Error('offline');return base.all.slice(start,start+length)};
  const {field,step,errors}=sky(read,{retry:200});
  for(let i=0;i<4;i++){step();await tick();await tick()}
  assert.ok(errors.length>0);assert.equal(field.report().failed,errors.length);
  const first=errors.length;assert.equal(new Set(errors.map(e=>e[1])).size,first,'no cell is asked again at once');
  broken=false;for(let i=0;i<2000&&!(field.report().stars>1000);i++){await new Promise(r=>setTimeout(r,1));step()}
  assert.equal(errors.length,first);assert.ok(field.report().stars>1000);field.dispose();
  const signals=[],slow=sky((start,length,signal)=>new Promise((ok,no)=>{signals.push(signal);signal.addEventListener('abort',()=>no(signal.reason))}));
  slow.step();await tick();assert.ok(signals.length>0);
  for(let i=0;i<40;i++)slow.step([9e6,0,0]);
  await tick();await tick();
  assert.ok(signals.every(s=>s.aborted));assert.equal(slow.errors.length,0);assert.equal(slow.field.waiting.size,0);assert.equal(slow.field.active,0);
  slow.field.dispose();
  const late=sky((start,length)=>new Promise(r=>setTimeout(()=>r(base.all.slice(start,start+length)),20)));
  late.step();await tick();late.field.dispose();await new Promise(r=>setTimeout(r,40));assert.equal(late.errors.length,0)
});
test('arrived cells fade in and a cut shows them at once',async()=>{
  const read=async(start,length)=>base.all.slice(start,start+length),{field,step}=sky(read,{fade:.5});
  // Unpacking takes as long as the machine needs, so wait for the cells and not for a time.
  const come=async()=>{for(let i=0;i<2000&&(field.waiting.size||!field.arrived.length);i++)await new Promise(r=>setTimeout(r,2));assert.ok(field.arrived.length)};
  step();await come();step();step();
  assert.ok(field.choice.grown[0]>0&&field.choice.grown[0]<1);
  for(let i=0;i<12;i++)step();assert.equal(field.choice.grown[0],1);
  await come();step([0,0,0],{cut:true});
  assert.ok(field.placed.size>1&&[...field.placed.keys()].every(id=>field.choice.grown[id]===1));field.dispose()
});
test('a cut shows cells at once that came while the camera looked away',async()=>{
  const {field,step}=sky(async(start,length)=>base.all.slice(start,start+length),{fade:.5}),{choice}=field;
  step();for(let i=0;i<2000&&(field.waiting.size||!field.arrived.length);i++)await new Promise(r=>setTimeout(r,2));
  for(let i=0;i<40&&field.arrived.length;i++)step([0,0,-1e6]);
  assert.equal(choice.drawn,0);assert.ok(field.placed.size>1&&[...field.placed.keys()].every(id=>choice.grown[id]<1));
  step([0,0,0],{cut:true});
  const drawn=[...choice.id.subarray(0,choice.drawn)].filter(id=>choice.loaded[id]);
  assert.ok(drawn.length>1&&drawn.every(id=>choice.grown[id]===1));field.dispose()
});
test('a cut shows every cell that has arrived, however many there are',async()=>{
  const {field,step}=sky(async(start,length)=>base.all.slice(start,start+length),{fade:.5});
  step();for(let i=0;i<2000&&(field.waiting.size||field.arrived.length<8);i++)await new Promise(r=>setTimeout(r,2));
  const come=field.arrived.length;assert.ok(come>=8);
  step([0,0,0],{cut:true});
  assert.equal(field.arrived.length,0);assert.equal(field.placed.size,come);
  assert.ok([...field.placed.keys()].every(id=>field.choice.grown[id]===1));field.dispose()
});
test('a view at rest shows all its cells in full',async()=>{
  const {field,step}=sky(async(start,length)=>base.all.slice(start,start+length),{fade:.5}),{choice}=field;
  step();for(let i=0;i<2000&&(field.waiting.size||!field.arrived.length);i++)await new Promise(r=>setTimeout(r,2));
  // The cells come while the camera looks away. Then it turns back and stops, and
  // nothing more is asked for: only the fading itself can keep the frames going.
  while(field.arrived.length)step([0,0,-1e6]);
  assert.equal(choice.drawn,0);field._order=()=>{};step();
  for(let i=0;i<200&&field.refining;i++)step();
  const drawn=[...choice.id.subarray(0,choice.drawn)];
  assert.ok(drawn.length>1);assert.deepEqual(drawn.filter(id=>choice.grown[id]<1),[]);assert.equal(field.refining,false);
  // A cut leaves nothing to fade.
  for(const id of field.placed.keys())choice.grown[id]=.5;
  step([0,0,0],{cut:true});assert.equal(field.refining,false);field.dispose()
});
test('a catalogue that fits as a whole keeps every star drawn, and the limit settles',async()=>{
  for(const [n,capacity] of [[1500,2048],[60000,256]]){
    const {head,all}=await packed(n,{capacity,tolerance:.009}),{field,step}=sky(async(start,length)=>all.slice(start,start+length),{arrivals:9,stars:n},head),{choice}=field;
    // From outside, where all cells are in view, with a limit so faint that every star passes it, and room for exactly these stars.
    assert.ok(capacity>n?head.cells===1:head.cells>99&&head.cells<1024);field.faint=60;const floor=magnitudeToLog(4)-60,eye=[26000,0,4e5];
    step(eye);for(let i=0;i<4000&&field.placed.size<head.cells;i++){await new Promise(r=>setTimeout(r,1));step(eye)}
    for(let i=0;i<99;i++)step([26000+i,0,4e5]);
    assert.equal(choice.used,floor);assert.equal(choice.drawn,head.cells);assert.equal(choice.stars,n);
    step(eye);step(eye);assert.equal(choice.settled,true);assert.equal(field.refining,false);field.dispose()
  }
});
test('a view at rest chooses its stars once, also after a cut',()=>{
  const {field,step}=sky(()=>new Promise(()=>{})),{choice}=field,select=choice.select;let runs=0;
  choice.select=function(...a){runs++;return select.apply(this,a)};
  step();assert.ok(choice.settled);step();step();assert.equal(runs,1);
  choice.threshold+=3;step([0,0,0],{cut:true});assert.ok(choice.settled);step();assert.equal(runs,2);field.dispose()
});
test('a limit that rises by less than counts still leaves a view at rest alone',async()=>{
  const {field,step}=sky(async(start,length)=>base.all.slice(start,start+length),{arrivals:9}),{choice}=field;
  step();for(let i=0;i<4000&&field.refining;i++){await new Promise(r=>setTimeout(r,1));step()}
  // The load is a hair above the 92 per cent where the limit begins to rise.
  const {stars}=choice;assert.ok(stars>9000&&stars<50000,`${stars}`);choice.limits.stars=Math.ceil(stars/.92)-1;
  // The first choice only takes the last step back, and the second one rises.
  for(let i=0;i<2;i++){field.changed=true;step()}
  assert.ok(choice.settled&&choice.threshold>choice.used);
  const select=choice.select;let runs=0;choice.select=function(...a){runs++;return select.apply(this,a)};
  field.stale=false;step();step();assert.deepEqual([runs,field.stale],[0,false]);field.dispose()
});
test('without fading a cell that came out of view is whole in its first picture',async()=>{
  const {field,step}=sky(async(start,length)=>base.all.slice(start,start+length),{fade:.5}),{choice}=field;
  step();for(let i=0;i<2000&&(field.waiting.size||!field.arrived.length);i++)await new Promise(r=>setTimeout(r,2));
  while(field.arrived.length)step([0,0,-1e6]);
  assert.equal(choice.drawn,0);field.fade=0;step();
  assert.ok(choice.drawn>1);assert.ok(choice.id.subarray(0,choice.drawn).every(id=>choice.grown[id]===1||!field.placed.has(id)));field.dispose()
});
test('a new limit for faint stars counts at once in a view at rest',()=>{
  const {field,step}=sky(()=>new Promise(()=>{}));
  step();step();assert.ok(Math.abs(field.choice.used-(magnitudeToLog(4)-11))<1e-9);
  field.faint=8;step();assert.ok(Math.abs(field.choice.used-(magnitudeToLog(4)-8))<1e-9);field.dispose()
});
test('a cell with a wrong order is reported and asked for again',async()=>{
  const {head,all}=await packed(3000,{deflate:null}),m=head.count[0],{field,errors,step}=sky(async(start,length)=>all.slice(start,start+length),{retry:200},head);
  all.fill(255,6*m,6*m+1);all.fill(255,7*m,7*m+2);head.crc[0]=crc32(all.subarray(0,head.length[0]));
  for(let i=0;i<2000&&!errors.length;i++){await new Promise(r=>setTimeout(r,1));step()}
  assert.match(errors[0][0].message,/out of order/);assert.equal(errors[0][1],0);assert.ok(!field.leases.has(0)&&!field.pool.has(0));
  for(let i=0;i<2000&&errors.length<2;i++){await new Promise(r=>setTimeout(r,1));step()}
  assert.equal(errors[1][1],0);field.dispose()
});
test('a field that ends while its first request begins leaves no request open',async()=>{
  const signals=[],{field,step}=sky((start,length,signal)=>{signals.push(signal);field.dispose();return new Promise(()=>{})});
  step();assert.ok(field.waiting.size>1);await tick();
  assert.ok(signals.length>0&&signals.every(s=>s.aborted))
});
test('a graphics card that cannot hold the store is named before anything is drawn',()=>{
  const {field}=sky(()=>new Promise(()=>{})),card=size=>({properties:{},extensions:{has:()=>true},capabilities:{maxTextureSize:size}});
  assert.throws(()=>field.prepare(card(field.wide-1)),/graphics card/);field.dispose()
});
test('the images are cleared under any setting of the renderer, and never before the first view',()=>{
  const {field,step}=sky(()=>new Promise(()=>{})),drawn=[],none=()=>{};
  const renderer={properties:{},extensions:{has:()=>true},capabilities:{maxTextureSize:16384},xr:{enabled:false},shadowMap:{},autoClear:false,autoClearColor:false,
    getRenderTarget:()=>null,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearAlpha:()=>1,getClearColor:none,setClearColor:none,setRenderTarget:none,render(){drawn.push(this.autoClear&&this.autoClearColor)}};
  assert.equal(field.prepare(renderer),false);assert.equal(drawn.length,0);
  step();assert.equal(field.prepare(renderer),true);assert.deepEqual(drawn,[true,true,true]);
  assert.equal(renderer.autoClear,false);assert.equal(renderer.autoClearColor,false);field.dispose()
});
test('the shifted frames of a still image leave the stars in place, so they are smoothed once',()=>{
  const {field,step,camera}=sky(()=>new Promise(()=>{})),none=()=>{};let drawn=0;
  const renderer={properties:{},extensions:{has:()=>true},capabilities:{maxTextureSize:16384},xr:{enabled:false},shadowMap:{},getCurrentViewport:v=>v.set(0,0,1920,1080),
    getRenderTarget:()=>null,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearAlpha:()=>1,getClearColor:none,setClearColor:none,setRenderTarget:none,render(){drawn++}};
  step();field.prepare(renderer);const lens=field.uniforms.uLens.value.elements.slice(),once=drawn,p=camera.projectionMatrix.elements,at=[p[8],p[9]];
  for(const [x,y] of [[.3,-.2],[-.3,.2]]){
    // As LensPass does it: the step sees the camera at rest, the scene is drawn with the shift, and then it is taken back.
    step();assert.equal(field.prepare(renderer),false);p[8]+=2*x/1920;p[9]+=2*y/1080;
    for(const o of [field.resolve,field.discs])o.onBeforeRender(renderer,null,camera,o.geometry,o.material);
    assert.deepEqual(field.uniforms.uLens.value.elements,lens);[p[8],p[9]]=at
  }
  assert.equal(drawn,once);for(const o of [field.dots,field.discs,field.glow,field.resolve])assert.ok(!('saltSettling' in o.material.uniforms));field.dispose()
});
test('a field answers before its first view, and refuses numbers that would stop it',()=>{
  const {field}=sky(()=>new Promise(()=>{})),{choice}=field;
  assert.equal(choice.settled,false);assert.equal(typeof choice.used,'number');assert.ok(Object.values(field.report()).every(v=>typeof v==='number'));field.dispose();
  for(const bad of [{coarse:0},{coarse:NaN},{parallel:0},{arrivals:0}])assert.throws(()=>new StarField(base.head,()=>{},bad),RangeError);
  assert.throws(()=>starWhite(0,Infinity),RangeError)
});
test('two views in the same moment share the limit of parallel requests',async()=>{
  let open=0,most=0;const {field,step}=sky((start,length,signal)=>new Promise((ok,no)=>{most=Math.max(most,++open);signal.addEventListener('abort',()=>{open--;no(signal.reason)})}),{parallel:2,request:1});
  step();step([9000,0,0]);step([26000,0,0]);await tick();
  assert.equal(most,2);assert.equal(field.active,2);
  // A request that never began gives its place back too.
  const early=sky(()=>new Promise(()=>{}),{parallel:2,request:1});early.step();assert.equal(early.field.active,2);
  for(let i=0;i<40;i++)early.step([9e6,0,0]);assert.equal(early.field.waiting.size,0);assert.equal(early.field.active,0);
  field.dispose();early.field.dispose()
});
test('a bright star beside the view keeps its cell as far as its halo reaches',()=>{
  const {field,camera,step}=sky(()=>new Promise(()=>{}),{reach:96});step();
  // A box so far that it is a point, 70 pixels beyond the left edge of 1920.
  const side=x=>{const v=new Vector3((x/960)-1,0,.5).unproject(camera).normalize();return [0,3,6,9,12].every(p=>field._planes[p]*v.x+field._planes[p+1]*v.y+field._planes[p+2]*v.z>=0)};
  assert.ok(side(10)&&side(-70)&&!side(-110));field.dispose()
});
test('the place of the group and of the camera give the eye',()=>{
  const {field,camera,step}=sky(()=>new Promise(()=>{})),parent=new Group();
  parent.add(field.group);parent.position.set(5,6,7);parent.scale.setScalar(.01);parent.rotation.y=.4;
  camera.position.set(1,2,3);
  step(undefined,{eye:undefined});
  const want=parent.worldToLocal(new Vector3(1,2,3));
  assert.ok(Math.hypot(field._state[0]-want.x,field._state[1]-want.y,field._state[2]-want.z)<1e-9);
  assert.throws(()=>step([NaN,0,0]));assert.throws(()=>field.update({}));assert.throws(()=>new StarField(base.head));
  assert.throws(()=>new StarField(base.head,()=>{},{core:0}));field.dispose()
});

test('a server with and one without byte ranges give the same bytes',async()=>{
  const all=base.all;let sent=0;
  const ranges=async(url,{headers})=>{const [,a,b]=/bytes=(\d+)-(\d+)/.exec(headers.Range);return new Response(all.slice(+a,+b+1),{status:206})};
  assert.deepEqual(await rangeReader('x',ranges)(100,50),all.slice(100,150).buffer);
  const plain=rangeReader('x',async()=>{sent++;return new Response(all)});
  assert.deepEqual(await plain(100,50),all.slice(100,150).buffer);assert.deepEqual(await plain(0,9),all.slice(0,9).buffer);assert.equal(sent,1);
  await assert.rejects(rangeReader('x',async()=>new Response('',{status:404}))(0,9),/404/);
  await assert.rejects(rangeReader('x',async()=>new Response(all.slice(0,3),{status:206}))(0,9),/3 of 9/);
  const asked=[],field=await loadStarField('a/stars',{integrity:'sha384-x',fetcher:async(url,options)=>{asked.push([url,options.integrity]);return new Response(base.file.head)}});
  assert.deepEqual(asked,[['a/stars.head','sha384-x']]);assert.equal(field.head.stars,60000);field.dispose();
  // Whoever leaves while the head is unpacked gets no field.
  const stop=new AbortController(),left=loadStarField('a/stars',{signal:stop.signal,fetcher:async()=>({ok:true,arrayBuffer:async()=>{setTimeout(()=>stop.abort());await new Promise(r=>setTimeout(r,5));return base.file.head.slice().buffer}})});
  await assert.rejects(left,/abort/i)
});

test('a server without byte ranges sends one copy, and only the last reader can stop it',async()=>{
  const sent=[],fetcher=async(url,{signal})=>{
    const one={signal,read:0};sent.push(one);await tick();
    const body=new Promise((ok,no)=>{one.send=()=>ok(base.all.slice().buffer);signal.addEventListener('abort',()=>no(signal.reason))});body.catch(()=>{});
    return {ok:true,status:200,arrayBuffer:()=>{one.read++;return body}}
  };
  const read=rangeReader('x',fetcher),stops=Array.from({length:6},()=>new AbortController()),parts=stops.map((s,i)=>read(10*i,10,s.signal));
  parts.forEach(p=>p.catch(()=>{}));await tick();await tick();
  assert.equal(sent.length,6);assert.equal(sent.reduce((s,o)=>s+o.read,0),1,'one body is read');
  const copy=sent.find(o=>o.read);assert.ok(sent.every(o=>o===copy||o.signal.aborted));
  // The reader whose request became the copy leaves. The others still get their bytes.
  const first=sent.indexOf(copy);stops[first].abort();await assert.rejects(parts[first],/abort/i);assert.equal(copy.signal.aborted,false);
  copy.send();
  for(let i=0;i<6;i++)if(i!==first)assert.deepEqual(new Uint8Array(await parts[i]),base.all.slice(10*i,10*i+10));
  assert.equal((await read(5,9)).byteLength,9);assert.equal(sent.length,6);
  // All leave before the copy is there: the download ends, and the next reader starts a new one.
  const again=rangeReader('x',fetcher),stop=new AbortController(),lost=[again(0,9,stop.signal),again(9,9,stop.signal)];lost.forEach(p=>p.catch(()=>{}));
  await tick();await tick();stop.abort();for(const p of lost)await assert.rejects(p,/abort/i);
  assert.ok(sent.slice(6).every(o=>o.signal.aborted));
  const next=again(0,9);await tick();await tick();assert.equal(sent.length,9);sent[8].send();assert.equal((await next).byteLength,9);
  // An empty cell needs no request. Its range could not even be written down.
  assert.equal((await rangeReader('x',()=>{throw Error('asked')})(7,0)).byteLength,0);
  const thin=packStars({x:[.01,1e5],y:[0,0],z:[0,0],mag:[1,1],colour:[1,1]},{deflate:null});
  assert.ok((await readStarHead(thin.head)).length.includes(0))
});

test('colours and exposure follow their sources',()=>{
  // Mucciarelli, Bellazzini & Massari 2021, dwarfs of solar metallicity.
  assert.ok(Math.abs(colourToKelvin(.82)-5040/(.4929+.5092*.82-.0353*.82**2))<1e-9);
  const p=starPalette({name:'bp_rp',min:-.6,step:.02});assert.equal(p.length,768);
  for(let i=0;i<256;i++)assert.ok(Math.abs(.2126*p[3*i]+.7152*p[3*i+1]+.0722*p[3*i+2]-1)<.01);
  assert.ok(p[2]/p[0]>p[3*200+2]/p[3*200]);
  // A star of magnitude 0 gives 133334 lx * 10 ** (-0.4 * 26.90).
  const pixel=1e-3,white=starWhite(0,pixel),lux=133334*10**(-.4*(26.9+white));
  assert.ok(Math.abs(lux/(pixel*pixel)-1.2)<1e-9);assert.ok(Math.abs(starWhite(-3,pixel)-white-3*2.5*Math.log10(2))<1e-9);
  assert.throws(()=>starWhite(0,0));assert.ok(Math.abs(logToMagnitude(magnitudeToLog(4.83))-4.83)<1e-12)
});

test('the tool reads a table, writes both files and checks them',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'stars-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const table=join(folder,'t.csv'),out=join(folder,'s');
  writeFileSync(table,'name,x,y,z,mag,colour\na,1,2,3,4.5,0.8\nb,-10,0,5,-1,1.4\n');
  const result=writeStars(await readTable(table),out,{});
  assert.equal(result.stars,2);assert.deepEqual(await checkStars(out),{stars:2,cells:result.cells,bytes:result.bytes});
  const file=readFileSync(out+'.cells');file[2]^=1;writeFileSync(out+'.cells',file);await assert.rejects(checkStars(out),/damaged/);
  writeFileSync(table,'x,y,z,mag,colour\n1,2,,4,1\n');await assert.rejects(readTable(table),/Star 1 has no z/);
  writeFileSync(table,'x,y,z\n1,2,3\n');await assert.rejects(readTable(table),/first line/)
});
