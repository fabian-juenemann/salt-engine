// JSON shared by the kit planner and the renderer. Y=0 is sea level.
export const sampleHarbour = Object.freeze({
  seed:4731,
  lighthouse:Object.freeze({x:65, z:180, height:27, glow:.72}),
  island:Object.freeze({x:188, z:286, radius:92, height:54}),
  houses:72,
  sailboats:13,
  palette:Object.freeze({coral:'#ed4d3e', cream:'#fff0cd', ochre:'#e6ab62', petrol:'#126963', roof:'#b45336'}),
  materials:Object.freeze({rock:'material/rock_face'})
});

const bounds = {
  seed:[0,4294967295,1],
  lighthouse:{x:[58,82],z:[150,200],height:[20,34],glow:[0,1]},
  island:{x:[170,230],z:[260,360],radius:[76,100],height:[40,72]},
  houses:[24,92,1],
  sailboats:[0,18,1],
  palette:Object.fromEntries(Object.keys(sampleHarbour.palette).map(k=>[k,'color'])),
  materials:{rock:'material',roof:'optional'}
};

function check(v,rule,path){
  if(Array.isArray(rule)){
    const [min,max,int] = rule;
    if(!Number.isFinite(v) || (int && !Number.isInteger(v)) || v<min || v>max)
      throw new RangeError(path+' must be '+(int?'an integer':'a number')+' from '+min+' to '+max);
  } else if(rule==='color'){
    if(typeof v!=='string' || !/^#[0-9a-f]{6}$/i.test(v))
      throw new TypeError(path+' must be an sRGB color such as #ed4d3e');
  } else if(typeof rule==='string'){
    if(typeof v!=='string' || !/^material\/[a-z0-9][a-z0-9_-]{0,95}$/.test(v))
      throw new TypeError(path+' must name a material such as material/rock_face');
  } else {
    if(!v || typeof v!=='object' || Array.isArray(v))
      throw new TypeError(path+' must be an object');
    for(const k of Object.keys(v))
      if(!Object.hasOwn(rule,k)) throw new TypeError(path+'.'+k+' is not a harbour field');
    for(const [k,child] of Object.entries(rule)){
      if(child==='optional' && !Object.hasOwn(v,k)) continue;
      check(v[k],child,path+'.'+k);
    }
  }
}

export function checkHarbour(settings,path='world.harbour'){
  check(settings,bounds,path);
  const {houses,sailboats,island,lighthouse} = settings;
  if(Math.hypot(island.x-lighthouse.x,island.z-lighthouse.z)<island.radius+20)
    throw new RangeError(path+'.island must leave 20 m of sea between its radius and lighthouse');
  const materials=[...new Set(Object.values(settings.materials))];
  return {houses,sailboats,materials,assets:[...materials],budget:{draws:10,triangles:50000}};
}

export function harbourHelp(){
  return {
    seed:'Integer 0 to 4294967295. Recompose the terraces, roofs, trees and anchored fleet.',
    lighthouse:'Metres at sea level. x 58..82, z 150..200, height 20..34. glow 0..1 controls the beacon.',
    island:'Metres. x 170..230, z 260..360, radius 76..100, height 40..72. Leave a 20 m channel beyond the radius to the lighthouse.',
    houses:'24..92 buildings along four stepped waterfront streets.',
    sailboats:'0..18 moored sailboats. Zero omits the entire fleet.',
    palette:'Replace coral, cream, ochre, petrol and roof with six-digit #rrggbb sRGB colors.',
    materials:'Use material/id from salt_assets for rock. Optional roof adds a tile texture for closer views.'
  };
}
