// Nachtwelle 7. Original tabletop receiver, drawn in millimetres. All detail,
// including the dial, becomes plain editable recipes with metre coordinates.
const mm=x=>Math.round(x*1000)/1e6;
const point=(...v)=>v.map(mm);
const repeat=(count,x=0,y=0,z=0)=>({count,step:point(x,y,z)});
const box=(name,material,x,y,z,w,h,d,r=0,n=2)=>({
  name,material,shape:'box',size:point(w,h,d),at:point(x,y,z),...(r?{bevel:mm(r),segments:n}:{})
});
function panel(name,material,x,y,z,w,h,depth,r,bevel=.6){
  const outline=[];
  for(let i=0;i<4;i++)for(let j=0;j<=6;j++){
    const a=(i+j/6)*Math.PI*.5;
    outline.push(point((i===0||i===3?1:-1)*(w/2-r)+r*Math.cos(a),
      (i<2?1:-1)*(h/2-r)+r*Math.sin(a)))
  }
  return {name,material,shape:'extrude',outline,at:point(x,y,z),depth:mm(depth),bevel:mm(bevel)}
}
const disk=(name,material,r,z,depth,segments=56)=>({
  name,material,shape:'cylinder',radius:mm(r),height:mm(depth),at:point(0,0,z),rotate:[90,0,0],segments
});
const rim=(name,material,r,z,tube=.72)=>({
  name,material,shape:'torus',radius:mm(r),tube:mm(tube),segments:64,radialSegments:8,at:point(0,0,z)
});
const turn=(name,material,profile)=>({
  name,material,shape:'lathe',rotate:[90,0,0],profile:profile.map(p=>point(...p)),segments:64
});

// Five columns per glyph, top bit at the top. Three coverage stamps carry
// the engraved scale in the exported recipe. The browser never loads a font.
const letters={
  A:[14,17,17,31,17,17,17],B:[30,17,17,30,17,17,30],C:[15,16,16,16,16,16,15],
  D:[30,17,17,17,17,17,30],E:[31,16,16,30,16,16,31],F:[31,16,16,30,16,16,16],
  G:[15,16,16,19,17,17,15],H:[17,17,17,31,17,17,17],I:[14,4,4,4,4,4,14],
  J:[7,2,2,2,2,18,12],K:[17,18,20,24,20,18,17],L:[16,16,16,16,16,16,31],
  M:[17,27,21,21,17,17,17],N:[17,25,25,21,19,19,17],O:[14,17,17,17,17,17,14],
  P:[30,17,17,30,16,16,16],Q:[14,17,17,17,21,18,13],R:[30,17,17,30,20,18,17],
  S:[15,16,16,14,1,1,30],T:[31,4,4,4,4,4,4],U:[17,17,17,17,17,17,14],
  V:[17,17,17,17,17,10,4],W:[17,17,17,21,21,27,17],X:[17,17,10,4,10,17,17],
  Y:[17,17,10,4,4,4,4],Z:[31,1,2,4,8,16,31],
  0:[14,17,17,17,17,17,14],1:[4,12,4,4,4,4,14],2:[14,17,1,6,8,16,31],
  3:[30,1,1,14,1,1,30],4:[2,6,10,18,31,2,2],5:[31,16,16,30,1,1,30],
  6:[14,16,16,30,17,17,14],7:[31,1,2,2,4,4,4],8:[14,17,17,14,17,17,14],9:[14,17,17,15,1,1,14]
};
function write(grid,x,y,word){
  for(const letter of word){
    const glyph=letters[letter];
    if(glyph)for(let j=0;j<7;j++)for(let i=0;i<5;i++)if(glyph[j]&(16>>i))grid[y+j][x+i]='#';
    x+=6
  }
}
function dial(){
  const ink=Array.from({length:66},()=>Array(360).fill('.'));
  write(ink,3,3,'UKW');write(ink,337,3,'MHZ');
  for(let i=0;i<=10;i++)write(ink,30+29*i-(i>=6?8:5),3,''+(88+2*i));
  for(let x=3;x<357;x++){
    ink[20][x]='#';ink[34][x]='5';ink[54][x]='6'
  }
  for(let i=0;i<=100;i++){
    const x=30+Math.round(i*2.9),n=i%10===0?8:i%5===0?6:3;
    for(let j=1;j<=n;j++)ink[20-j][x]='#';
    for(let j=1;j<n;j++)ink[34+j][x]='7'
  }
  write(ink,5,24,'MW  1600    1300    1000    850     720    620    540 KHZ');
  write(ink,5,44,'LW   ROM    HAMBURG   WIEN   PARIS    LONDON   OSLO   PRAG');
  write(ink,5,57,'KW     KOPENHAGEN    BERLIN     ATHEN    STOCKHOLM   BASEL');
  return {
    kind:'solid',color:'#061011',size:[864,160],roughness:.27,
    layers:[0,1,2].map(n=>({pattern:'stamp',color:'#f9c378',size:[1/3,1],at:[(n+.5)/3,.5],
      rows:ink.map(row=>row.slice(n*120,n*120+120).join(''))}))
  }
}

function label(){
  const ink=Array.from({length:26},()=>Array(96).fill('.'));
  write(ink,10,3,'NACHTWELLE  7');write(ink,12,16,'NR  07041956');
  return {kind:'metal',color:'#d9a256',accent:'#694527',size:[192,52],roughness:.31,
    layers:[{pattern:'stamp',color:'#1b1209',height:-.026,rows:ink.map(row=>row.join(''))}]}
}
function speaker(){
  // Only fully visible in Aufbau. This small embossed driver sits a fraction
  // of a millimetre behind the cloth, so it remains in the downloaded model.
  return {name:'Treiber',at:point(0,227,107),parts:[
    disk('Korb','Fuge',77,.3,.56),
    rim('Sicke','Dunkel',73,.94,.87),
    rim('Rand','Gold',76,.68,.44),
    turn('Membran','Papier',[[72,.6],[65,.98],[57,.78],[45,.65],[36,.56],[27,.39],[20,.35]]),
    rim('Spule','Fuge',20,.9,.65),
    turn('Kalotte','Papier',[[20,.8],[18,1.3],[13,1.7],[8,2.1],[0,2.37]]),
    {name:'Halter',repeat:{count:4,turn:[0,0,90]},parts:[
      box('Halterung','Dunkel',0,69,1.3,9,21,.76,.34,1),
      {...disk('Niet','Gold',2.4,1.92,.47,18),at:point(0,74,1.92)}
    ]}
  ]}
}
function cabinet(){
  return {name:'Korpus',parts:[
    box('Gehäuse','Nuss',0,181,0,584,326,198,26,8),
    panel('Außenfassung','Gold',0,182,97,545,287,8,21,1.3),
    panel('Dichtung','Fuge',0,182,99.5,540,282,7,19,.9),
    panel('Innenrahmen','Nuss',0,182,102,534,276,6.5,16,1.4),
    panel('Einsatz','Fuge',0,182,105,519,263,4,11,.7),
    speaker(),
    box('Sockel','Dunkel',0,21,0,528,15,167,6,3),
    {name:'Vorderfüße',at:[-.208,0,.063],repeat:repeat(2,416),parts:[
      {repeat:repeat(2,0,0,-126),parts:[
        {name:'Standfuß',material:'Gold',shape:'cylinder',top:.021,bottom:.016,height:.014,at:point(0,10,0)},
        {name:'Filz',material:'Fuge',shape:'cylinder',radius:.016,height:.003,at:point(0,1.5,0)}
      ]}
    ]}
  ]}
}
function rear(){
  return {name:'Rückseite',parts:[
    panel('Rückwand','Dunkel',0,182,-99,531,276,5,18,.8),
    {name:'Lüftungsfeld',at:point(-192,262,-101.7),repeat:repeat(2,0,-152),parts:[
      {...box('Lüftungsschlitz','Fuge',0,0,0,6,48,1.1,.4,1),repeat:repeat(33,12)}
    ]},
    {name:'Verschraubung',at:point(-249,300,-101.8),repeat:repeat(2,498),parts:[
      {repeat:repeat(3,0,-118),parts:[
        disk('Schraube','Gold',4.2,-.4,1.15,20),box('Schlitz','Fuge',0,0,-1.05,5,.85,.26)
      ]}
    ]},
    panel('Typenschild','Gold',0,184,-102,108,38,1.8,5),
    {shape:'plane',name:'Seriennummer',material:'Schild',size:point(101,30),at:point(0,184,-103.08),rotate:[0,180,0]},
    {name:'Band',at:point(-292,181,-73),repeat:repeat(2,584),parts:[
      {...box('Blendenleiste','Gold',0,0,0,1.4,267,1.5,.42,1),repeat:repeat(2,0,0,3.8)}
    ]}
  ]}
}
function loudspeaker(){
  return {name:'Lautsprecher',parts:[
    panel('Schallwand','Leinen',0,227,107,512,164,5.4,9,.9),
    box('Einfassung','Gold',0,144,111,514,4.2,5.4,1.9),
    {...box('Faden','Gold',-239,228,109.8,1.3,159,1.55,.55,2),repeat:repeat(5,119.5)},
    {name:'Wappen',at:point(165,193,111),parts:[
      rim('Medaillon','Gold',16.9,0,1.42),
      {shape:'tube',name:'Welle',material:'Gold',radius:.0017,segments:52,radialSegments:10,
        path:[[-44,-.8,2],[-29,2.4,2],[-19,2.3,2],[-9,-5,2],[5,7.3,2],[17,-2.5,2],[27,1,2],[42,2,2]].map(p=>point(...p))}
    ]},
    {name:'Abstimmanzeige',at:point(-189,226,110),parts:[
      disk('Halterung','Dunkel',27,0,3),
      turn('Messingfassung','Gold',[[26,1],[26.5,1.8],[24.8,3.9],[22.4,4],[20.7,2.4],[20,1]]),
      disk('Glasrand','Fuge',20.5,2,2.5),
      disk('Magisches Auge','Auge',17.2,3,1.4),
      {shape:'extrude',name:'Fächer',material:'Dunkel',outline:[[-2.2,-17],[2.2,-17],[0,1]].map(p=>point(...p)),depth:.0005,at:point(0,0,4)},
      disk('Röhre','Fuge',8.55,4,1.6),rim('Anodenring','Gold',8.8,4,.53),
      {shape:'sphere',name:'Glaslinse',material:'Scheibe',radius:.0188,scale:[1,1,.28],at:point(0,0,3.7)}
    ]}
  ]}
}

const shaft=(name,x,angle)=>({
  name,at:point(x,94,113),rotate:[0,0,angle],parts:[
    disk('Fuge','Fuge',37.5,.4,4.2),rim('Zierring','Gold',36.5,2.5,1.25),
    {name:'Teilstriche',repeat:{count:24,turn:[0,0,15]},parts:[
      box('Strich','Gold',0,34.34,2.66,.74,2.1,.18)
    ]},
    turn('Drehkranz','Horn',[[0,1],[31,1],[33,2.8],[33,7.1],[31,8.8],[22,9],[0,9]]),
    rim('Ziernut','Gold',30.5,8.9,.65),
    turn('Knopf','Bein',[[0,7],[25.7,7],[26.2,10.5],[24.1,25.5],[22.6,27.1],[19.1,28],[0,28]]),
    {name:'Rändelung',repeat:{count:48,turn:[0,0,7.5]},parts:[
      {...box('Griffrippe','Bein',0,25.2,17.4,1.45,1.1,14.4,.42,1),rotate:[8,0,0]}
    ]},
    rim('Goldkante','Gold',20.1,27.65,.96),disk('Knopfeinlage','Gold',17.9,28.2,1.2),
    turn('Kappe','Satin',[[16.3,28.6],[16.4,29],[15.4,29.56],[13.2,29.38],[12.9,29.33],
      [12.25,29.56],[6.8,29.92],[2,30.2],[0,30.28]]),
    box('Index','Dunkel',0,12.7,29.76,1.2,5.6,.6,.22,1)
  ]
});
export const needleX=mhz=>mm(346*((30+14.5*(mhz-88))/360-.5));
function tuning(){
  return {name:'Skala',parts:[
    panel('Bedienfeld','Dunkel',0,96,109,512,89,6,9,1.1),
    panel('Fensterrahmen','Gold',0,105,112.3,357,64,5.5,5,.85),
    panel('Innenblende','Fuge',0,105,114.3,351,59.8,3.9,4,.7),
    {name:'Senderskala',material:'Skala',shape:'plane',at:point(0,105,116.5),size:point(346,55.8)},
    box('Zeiger','Zeiger',needleX(98.6)*1000,105,117.8,1.4,55,1,.32,1),
    box('Deckglas','Scheibe',0,105,119.5,348,57,1.6,.65,2)
  ]}
}
function controls(){
  return {name:'Regler',parts:[
    shaft('Lautstärke',-216,23),shaft('Sender',216,-44),
    panel('Tastenbett','Fuge',0,61,113,207,24,6,4,.75),
    {name:'Klaviatur',at:point(-85.5,61,122),repeat:repeat(7,28.5),parts:[
      {...box('Taste','Bein',0,0,0,26,16.3,28,2.4,3),rotate:[-7,0,0]},
      {...box('Kerbe','Gold',0,7.92,4.9,15,.55,1.07,.2,1),rotate:[-7,0,0]}
    ]}
  ]}
}

export function radio(){
  return {
    name:'Nachtwelle 7',
    surfaces:{
      Nuss:{kind:'wood',color:'#8a4528',accent:'#1e0e0a',size:[384,256],seed:11,roughness:.36,
        layers:[{pattern:'scratches',amount:.21,color:'#c4945a',height:-.012,opacity:.32,roughness:.57}]},
      Leinen:{kind:'fabric',color:'#caa572',accent:'#4a3322',size:[256,240],repeat:[5,2],seed:31,relief:1.41,
        layers:[{pattern:'stripes',scale:8,amount:.26,opacity:.42,color:'#48331c',height:-.016},
          {pattern:'dots',scale:21,amount:.365,opacity:.72,color:'#170f09',height:-.036},
          {pattern:'noise',scale:5,amount:.47,opacity:.22,color:'#b97d44'}]},
      Gold:{kind:'metal',color:'#eeb761',accent:'#7a4f18',size:96,roughness:.26},
      Schild:label(),
      Auge:{kind:'solid',color:'#0d6547',size:96,roughness:.44,layers:[
        {pattern:'dots',scale:1,amount:.979,color:'#17bc85'},
        {pattern:'dots',scale:1,amount:.93,color:'#6bffcb'},
        {pattern:'dots',scale:1,amount:.67,color:'#29c990'},
        {pattern:'dots',scale:1,amount:.54,color:'#117750'}
      ]},
      Skala:dial()
    },
    materials:{
      Nuss:{texture:'Nuss',clearcoat:.45,clearcoatRoughness:.24},
      Leinen:{texture:'Leinen'},
      Gold:{texture:'Gold'},
      Satin:{texture:'Gold',metalness:.96,roughness:.89},
      Schild:{texture:'Schild'},Papier:{color:'#4b3b32',roughness:.92},
      Dunkel:{color:'#341b14',roughness:.31,clearcoat:.22},
      Fuge:{color:'#140f0c',roughness:.69},
      Horn:{color:'#241610',roughness:.28,clearcoat:.42},
      Bein:{color:'#f7d8a1',roughness:.31,clearcoat:.25},
      Scheibe:{color:'#c7dde1',opacity:.057,roughness:.13,metalness:.27},
      Skala:{texture:'Skala',emissive:'#ff9038',emissiveIntensity:2.08},
      Auge:{texture:'Auge',emissive:'#17ffce',emissiveIntensity:1.16},
      Zeiger:{color:'#e84d16',emissive:'#ff2c0c',emissiveIntensity:1.75,roughness:.35}
    },
    parts:[rear(),cabinet(),loudspeaker(),tuning(),controls()]
  }
}
