// JSON shared by the kit planner and the renderer. No Three or browser imports.
export const sampleLivery = Object.freeze({
  paint:'#006467', accent:'#ff493d', ink:'#fff2d6', rim:'#9d7347',
  helmet:'#ffc15a', visor:'#d07137', number:27,
  clearcoat:.93, carbon:.72, stripe:.85, weave:'material/acg_fabric004'
});

export function checkLivery(value,path='vehicle.livery'){
  const fail=(field,msg)=>{throw new RangeError(path+(field?'.'+field:'')+' '+msg)};
  if(!value||typeof value!=='object'||Array.isArray(value))fail('','must be an object');
  for(const field of Object.keys(value)){
    if(!Object.hasOwn(sampleLivery,field))fail(field,'is not a livery field')
  }
  for(const field of ['paint','accent','ink','rim','helmet','visor']){
    if(typeof value[field]!=='string'||!/^#[0-9a-f]{6}$/i.test(value[field]))
      fail(field,'must be a six-digit sRGB color such as #006467')
  }
  for(const field of ['clearcoat','carbon','stripe']){
    const v=value[field];
    if(!Number.isFinite(v)||v<0||v>1)fail(field,'must be a number from 0 to 1')
  }
  if(!Number.isInteger(value.number)||value.number<1||value.number>99)
    fail('number','must be an integer from 1 to 99');
  if(typeof value.weave!=='string'||!/^material\/[a-z0-9][a-z0-9_-]{0,95}$/.test(value.weave))
    fail('weave','must name a material such as material/acg_fabric004');
  return value
}

export function liveryHelp(){
  return {
    colors:'Six-digit #rrggbb sRGB. paint covers the body, accent the aerodynamic edges, ink the graphics. rim, helmet and visor are independent.',
    number:'Integer 1 to 99. Use contrasting ink and paint colors.',
    clearcoat:'0 to 1, reflective topcoat strength.',
    carbon:'0 to 1, weave contrast on exposed composite.',
    stripe:'0 to 1, width of the accent stripe.',
    weave:'A material/id from salt_assets. Its color tile is borrowed from the kit.'
  }
}
