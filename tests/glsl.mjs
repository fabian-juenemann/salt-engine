// Runs the text of a shader on the processor, so that a test sees what the card is told and not a second copy of the arithmetic.
// It knows the part of GLSL that small shaders use: numbers, vectors, matrices times vectors, functions, if, for and discard.
// Integers are not divided. Numbers have double precision, or single as on the card, rounded after every step.
const letters='xyzwrgbastpq',place=c=>letters.indexOf(c)%4,many=Array.isArray;
const each=(f,...v)=>{let n=0;for(const x of v)if(many(x))n=x.length;return n?Array.from({length:n},(_,i)=>f(...v.map(x=>many(x)?x[i]:x))):f(...v)};
const two=f=>(a,b)=>typeof a==='number'&&typeof b==='number'?f(a,b):each(f,a,b);
const vec=n=>(...v)=>{const all=v.flat();return all.length===1?Array(n).fill(all[0]):all.slice(0,n)};
const of=f=>(...v)=>each(f,...v),gone=Symbol('discard');
// r rounds one number.
const kitOf=r=>{
  const plus=(a,b)=>r(a+b),less=(a,b)=>r(a-b),by=(a,b)=>r(a*b),sum=(n,f)=>{let all=f(0);for(let i=1;i<n;i++)all=plus(all,f(i));return all};
  const times=(a,b)=>b?.elements?{elements:[0,1,2,3].flatMap(k=>times(a,b.elements.slice(4*k,4*k+4)))}:a?.elements?[0,1,2,3].slice(0,a.rows).map(i=>sum(b.length,k=>by(a.elements[4*k+i],b[k]))):two(by)(a,b);
  const dot=(a,b)=>many(a)?sum(a.length,i=>by(a[i],b[i])):by(a,b),long=v=>r(Math.sqrt(dot(v,v))),mix=(a,b,t)=>plus(by(a,less(1,t)),by(b,t));
  const built={vec2:vec(2),vec3:vec(3),vec4:vec(4),mat3:m=>({elements:m.elements,rows:3}),cross:([a,b,c],[x,y,z])=>[less(by(b,z),by(c,y)),less(by(c,x),by(a,z)),less(by(a,y),by(b,x))],float:Number,int:Math.trunc,dot,length:long,distance:(a,b)=>long(two(less)(a,b)),
    min:two(Math.min),max:two(Math.max),clamp:of((v,a,b)=>Math.min(b,Math.max(a,v))),mix:of(mix),step:two((a,v)=>Number(v>=a)),
    smoothstep:of((a,b,v)=>{const t=Math.min(1,Math.max(0,r(less(v,a)/less(b,a))));return by(by(t,t),less(3,by(2,t)))}),fract:of(v=>less(v,Math.floor(v))),mod:two((a,b)=>less(a,by(b,Math.floor(r(a/b))))),exp2:of(v=>r(2**v)),
    pow:two((a,b)=>r(a**b)),atan:two((y,x=1)=>r(Math.atan2(y,x))),any:v=>v.some(Boolean),all:v=>v.every(Boolean),greaterThan:of((a,b)=>a>b),lessThan:of((a,b)=>a<b),equal:of((a,b)=>a===b),
    ...Object.fromEntries(['exp','log','sqrt','abs','sign','floor','ceil','sin','cos'].map(name=>[name,of(v=>r(Math[name](v)))]))};
  // A value from outside as the card gets it.
  const take=v=>typeof v==='number'?r(v):many(v)?v.map(take):v?.elements?{...v,elements:[...v.elements].map(r)}:v;
  return {each,built,gone,take,'*':times,'+':two(plus),'-':two(less),'/':two((a,b)=>r(a/b)),minus:v=>each(x=>-x,v),
    at:(v,i)=>v.elements?v.elements.slice(4*i,4*i+4):v[i],get:(v,of)=>of.length===1?v[place(of)]:[...of].map(c=>v[place(c)]),put:(v,of,x)=>{const out=[...v];[...of].forEach((c,i)=>out[place(c)]=many(x)?x[i]:x);return out}}
};
const double=kitOf(v=>v),single=kitOf(Math.fround),kit=double,{built}=double;
const ranks=[['||'],['&&'],['|'],['^'],['&'],['==','!='],['<','>','<=','>='],['+','-'],['*','/','%']],types=/^(?:void|bool|int|float|[iub]?vec[234]|mat[234])$/,words=/^(?:flat|smooth|uniform|attribute|varying|in|out|const|highp|mediump|lowp)$/;

/** The shader as a function: values of uniforms, attributes, varyings and gl_ names in, all of them out. Null for a discarded pixel. card: single precision. */
export function shader(text,more={},{card=false}={}){
  const tokens=text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|^\s*#.*$/gm,' ').match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z_]\w*|\+\+|--|&&|\|\||[-+*/<>=!]=|[-+*/%<>=!&|^?:;,.(){}[\]]/g)??[];
  let i=0,inMain=false;const functions=new Set(),globals=new Set(),peek=()=>tokens[i],next=()=>tokens[i++],is=t=>tokens[i]===t&&!!++i;
  const need=t=>{if(!is(t))throw SyntaxError(`Expected ${t} at ${tokens.slice(Math.max(0,i-8),i+4).join(' ')}`)};
  const list=end=>{const all=[];while(!is(end)){all.push(choice());is(',')}return all.join(',')};
  const atom=()=>{
    const t=next();let out;
    if(t==='('){out=`(${expression()})`;need(')')}
    else if(t==='-')return `$.minus(${after(atom())})`;else if(t==='+')return after(atom());else if(t==='!')return `!${after(atom())}`;
    else if(/^[\d.]/.test(t))out=String(card?Math.fround(Number(t)):Number(t));else if(t==='true'||t==='false')out=t;
    else if(is('('))out=functions.has(t)?`f_${t}(${list(')')})`:t in more?`$.more.${t}(${list(')')})`:t in built?`$.built.${t}(${list(')')})`:(()=>{throw SyntaxError(`No function ${t}`)})();
    else out=`v_${t}`;
    return after(out)
  };
  const after=out=>{for(;;){if(is('.'))out=`$.get(${out},'${next()}')`;else if(is('[')){out=`$.at(${out},${expression()})`;need(']')}else if(is('++'))out=`${out}++`;else return out}};
  const binary=(rank=0)=>{
    if(rank===ranks.length)return atom();
    let left=binary(rank+1);
    while(ranks[rank].includes(peek())){const o=next(),right=binary(rank+1);left=o in kit?`$['${o}'](${left},${right})`:`(${left}${o}${right})`}
    return left
  };
  const choice=()=>{
    const left=binary();
    if(is('?')){const a=expression();need(':');return `(${left}?${a}:${choice()})`}
    const o=peek();if(!/^[-+*/]?=$/.test(o))return left;
    next();const right=choice(),value=o==='='?right:`$['${o[0]}'](${left},${right})`,part=/^\$\.get\((v_\w+),('\w+')\)$/.exec(left);
    return part?`(${part[1]}=$.put(${part[1]},${part[2]},${value}))`:`(${left}=${value})`
  };
  const expression=()=>{let out=choice();while(is(','))out=`(${out},${choice()})`;return out};
  const declared=()=>{let k=i;while(words.test(tokens[k]))k++;return types.test(tokens[k])&&/^[A-Za-z_]/.test(tokens[k+1])&&(i=k+1,true)};
  const names=()=>{const all=[];do{const name=next();all.push([name,is('=')?choice():null])}while(is(','));need(';');return all};
  const statement=()=>{
    if(is(';'))return ';';
    if(is('{')){let out='{';while(!is('}'))out+=statement();return out+'}'}
    if(is('if')){need('(');const test=expression();need(')');const then=statement();return `if(${test})${then}${is('else')?`else ${statement()}`:''}`}
    if(is('for')){need('(');const start=statement(),test=expression();need(';');const step=expression();need(')');return `for(${start}${test};${step})${statement()}`}
    if(is('return')){if(is(';'))return 'return;';const out=expression();need(';');return `return ${out};`}
    for(const t of ['continue','break'])if(is(t)){need(';');return `${t};`}
    if(is('discard')){need(';');return inMain?'return $.gone;':'throw $.gone;'}
    if(declared())return `let ${names().map(([name,value])=>`v_${name}${value===null?'':`=${value}`}`).join(',')};`;
    const out=expression();need(';');return `${out};`
  };
  let code='',start='';
  while(i<tokens.length){
    if(is('precision')){while(!is(';'))i++;continue}
    if(is('layout'))while(!is(')'))i++;
    if(!declared())throw SyntaxError(`Not known: ${tokens.slice(i,i+6).join(' ')}`);
    if(tokens[i+1]!=='('){for(const [name,value] of names()){globals.add(name);if(value!==null)start+=`v_${name}=${value};`}continue}
    const name=next(),args=[];next();functions.add(name);
    while(!is(')')){while(words.test(peek()))i++;next();if(peek()!==')')args.push(`v_${next()}`);is(',')}
    if(is(';'))continue;
    inMain=name==='main';code+=`const f_${name}=(${args.join(',')})=>${statement()};\n`
  }
  if(!functions.has('main'))throw SyntaxError('No main()');
  for(const t of tokens)if(/^gl_/.test(t))globals.add(t);
  for(const t of tokens)if(/^(?:position|projectionMatrix|modelViewMatrix|viewMatrix)$/.test(t))globals.add(t);
  const all=[...globals],run=Function('$',`let ${all.map(n=>`v_${n}`).join(',')};\n${code}return values=>{${all.map(n=>`v_${n}=${card?`$.take(values.${n})`:`values.${n}`};`).join('')}${start}
    try{if(f_main()===$.gone)return null}catch(error){if(error===$.gone)return null;throw error}return {${all.map(n=>`${n}:v_${n}`).join(',')}}}`);
  return run({...(card?single:double),more})
}
/** Values of the uniforms of a material as this module takes them. */
export const uniforms=material=>Object.fromEntries(Object.entries(material.uniforms).map(([name,{value}])=>[name,value?.toArray&&!value.elements?value.toArray():value]));
