// Standalone schema for agents. The renderer never imports this module.
// Cross-field geometry, ancestry and work budgets still require validateAsset.
const ref=name=>({$ref:'#/$defs/'+name});
const num=(minimum=0,maximum=100000)=>({type:'number',minimum,maximum});
const int=(minimum,maximum)=>({type:'integer',minimum,maximum});
const arr=(items,minItems,maxItems=minItems)=>({type:'array',items,minItems,maxItems});
const obj=(properties,...required)=>({type:'object',properties,required,additionalProperties:false});
const name=ref('name'),size=ref('size'),size3=ref('size3'),xyz=ref('xyz'),rgb=ref('color');
const unit=ref('unit'),parts=ref('parts'),coord=num(-100000),span=num();
const shape=(id,props,required=[],segments=ref('sides'))=>({
  properties:{shape:{const:id},...props,segments},required:['shape',...required]
});
const tube=int(3,128),bevel=int(1,32);

export const assetRecipeSchema={
  $schema:'https://json-schema.org/draft/2020-12/schema',
  $id:'urn:saltkit:asset-recipe:1',
  title:'Salt asset recipe',
  description:'Metres, Y up. Use validateAsset before rendering. Up to 512 nodes, 12 levels and 4096 expanded shapes.',
  ...obj({
    name,
    materials:{type:'object',maxProperties:128,propertyNames:{...name,not:{anyOf:[
      {enum:['__proto__','constructor','prototype']},{type:'string',pattern:'^#'}
    ]}},additionalProperties:ref('surface')},
    parts
  },'parts'),
  $defs:{
    name:{type:'string',minLength:1,maxLength:128,pattern:'^(?![\\s\\S]*[\\u0000-\\u001f])\\S(?:[\\s\\S]*\\S)?$'},
    color:{oneOf:[{type:'string',pattern:'^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$'},int(0,16777215)]},
    size:num(.00001),size3:arr(size,3),unit:num(0,1),sides:int(3,256),
    xyz:arr(coord,3),point:arr(coord,2),parts:arr(ref('part'),1,512),
    surface:{oneOf:[rgb,obj({
      color:rgb,roughness:unit,metalness:unit,emissive:rgb,emissiveIntensity:num(0,10000),
      opacity:unit,doubleSided:{type:'boolean'},clearcoat:unit,clearcoatRoughness:unit,
      transmission:unit,ior:num(1,2.333),thickness:span,texture:name
    })]},
    part:{
      type:'object',unevaluatedProperties:false,
      properties:{
        name,material:{...name,description:'Palette name, hex color or material/catalog_id. Groups pass it to children.'},
        at:xyz,rotate:{...xyz,description:'XYZ Euler degrees'},scale:{oneOf:[size,size3]},
        repeat:{...obj({count:int(1,4096),step:xyz,turn:xyz},'count'),
          description:'Copy i uses at + i * step and rotate + i * turn. Give a nonzero step or turn for multiple copies.'}
      },
      oneOf:[
        {properties:{parts},required:['parts']},
        shape('box',{size:size3,bevel:span},[],int(1,64)),
        shape('wedge',{size:size3,bevel:span},[],bevel),
        shape('plane',{size:arr(size,2)},[],int(1,64)),
        shape('sphere',{radius:size}),
        shape('disc',{radius:size}),
        shape('ring',{radius:size,inner:size}),
        shape('cylinder',{radius:span,height:size,top:span,bottom:span}),
        shape('cone',{radius:span,height:size,bottom:size}),
        {...shape('capsule',{radius:size,height:size,length:span}),not:{properties:{height:true,length:true},required:['height','length']}},
        shape('beam',{a:xyz,b:xyz,radius:size},['a','b']),
        shape('torus',{radius:size,tube:size,radialSegments:tube}),
        shape('lathe',{profile:arr(ref('point'),2,256)},['profile']),
        shape('tube',{path:arr(xyz,2,256),radius:size,closed:{type:'boolean'},radialSegments:tube},['path'],int(1,1024)),
        shape('extrude',{outline:arr(ref('point'),3,256),depth:size,bevel:span},['outline'],bevel)
      ]
    }
  }
};
