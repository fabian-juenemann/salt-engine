// Original cut-line alphabet. Coordinates span six columns and eight rows,
// baseline first. The same outlines can follow a sidewall or a curved wing.
const glyphs={
  A:'00 28 48 60/15 55', B:'00 08 58 67 65 54 04/54 63 61 50 00',
  C:'66 67 58 18 07 01 10 50 61 62', D:'00 08 48 66 62 40 00',
  E:'68 08 00 60/04 54',F:'68 08 00/04 54',
  G:'67 58 18 07 01 10 50 61 64 34',H:'00 08/04 64/68 60',
  I:'18 58/38 30/10 50',K:'08 00/68 04 60',L:'08 00 60',
  M:'00 08 34 68 60',N:'00 08 60 68',O:'10 01 07 18 58 67 61 50 10',
  P:'00 08 58 67 65 54 04',R:'00 08 58 67 65 54 04/34 60',
  S:'67 58 18 07 05 14 54 63 61 50 00',T:'08 68/38 30',U:'08 01 10 50 61 68',
  V:'08 20 40 68',W:'08 10 34 50 68',X:'08 60/00 68',Y:'08 34 68/34 30',
  0:'10 01 07 18 58 67 61 50 10',1:'16 38 30/10 50',
  2:'06 07 18 58 67 65 04 00 60',3:'08 58 67 65 54 24/54 63 61 50 00',
  4:'40 48 08 03 63',5:'68 08 04 54 63 61 50 00',6:'68 18 07 01 10 50 61 63 54 04',
  7:'08 68 20',8:'10 01 03 14 54 67 58 18 07 05 14/54 63 61 50 10',
  9:'64 14 05 07 18 58 67 61 50 00','-':'14 54'
};
function axis(a,b){
  const x=b[0]-a[0],y=b[1]-a[1],s=1/Math.hypot(x,y);
  return [-y*s,x*s]
}
const strokes=new Map();
for(const [ch,glyph] of Object.entries(glyphs)){
  const lines=glyph.split('/').map(path=>{
    const row=path.split(' ').map(p=>[+p[0],+p[1]]);
    const n=row.length-1,loop=row[0][0]===row[n][0]&&row[0][1]===row[n][1];
    return row.map(([x,y],i)=>{
      const left=i?axis(row[i-1],row[i]):loop?axis(row[n-1],row[0]):axis(row[0],row[1]);
      const right=i<n?axis(row[i],row[i+1]):loop?axis(row[0],row[1]):axis(row[n-1],row[n]);
      const k=.5/Math.max(.5,1+left[0]*right[0]+left[1]*right[1]);
      return [x,y,(left[0]+right[0])*k,(left[1]+right[1])*k]
    })
  });
  strokes.set(ch,lines)
}
export function word(b,m,text,map,weight=1.15,slant=.14,gap=2.6,curve=1){
  const width=text.length*(6+gap)-gap+weight+8*slant;
  for(let i=0;i<text.length;i++)for(const line of strokes.get(text[i])??[]){
    for(let n=1;n<line.length;n++){
      const a=line[n-1],z=line[n];
      const steps=Math.max(1,Math.ceil(curve*Math.hypot(a[0]-z[0],a[1]-z[1])/9));
      b.grid(m,steps,curve>5?2:1,(u,v)=>{
        const d=(1-v*2)*weight;
        const x=(a[0]+a[2]*d)*(1-u)+(z[0]+z[2]*d)*u;
        const y=(a[1]+a[3]*d)*(1-u)+(z[1]+z[3]*d)*u;
        return map((i*(6+gap)+x+y*slant+weight*.5)/width,(y+weight*.5)/(8+weight))
      })
    }
  }
}
// An asymmetrical wave / wing, cut into three strokes.
export function crest(b,m,map){
  for(let k=0;k<3;k++){
    const t=k*.31;
    b.panel(m,map(.08*k,t),map(.66+.075*k,t),map(.88+.06*k,t+.2),map(.22+.08*k,t+.2))
  }
}
