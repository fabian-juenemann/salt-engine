// Paths are relative to the lab root, including its three inline exhibits.
const paths=Object.freeze({
  studio:'./#lichtstudio',wall:'./#bruchtest',plate:'./#optik',foley:'foley/?scene=concert',
  fallback:'fallback/?check=1&auto=1',
  shoal:'shoal/',
  cosmos:'cosmos/',
  world:'world/',
  flight:'flight/',
  rally:'rally/',
  formula:'formula/',
  pool:'pool/',
  actor:'actor/',
  craft:'craft/',
  quay:'quay/',
  portal:'portal/',
  nature:'nature/',
  fx:'fx/',
  portrait:'portrait/',
  winter:'winter/',
  gale:'gale/',
  runoff:'runoff/',
  cine:'cine/',
  library:'library/',
  scan:'scan/',
  models:'models/',
  sound:'sound/',
  orbit:'orbit/'
});
export const experienceIds=Object.freeze(Object.keys(paths));
export function experienceURL(id,{base='./',params}={}){
  if(typeof id!=='string'||!Object.hasOwn(paths,id))throw new RangeError('Unknown Salt experience');
  const root=new URL(base,globalThis.document?.baseURI);
  if(!['https:','http:'].includes(root.protocol)||root.username||root.password)throw new TypeError('Expected an HTTP(S) lab root');
  if(!root.pathname.endsWith('/'))root.pathname+='/';
  const url=new URL(paths[id],root);
  for(const [key,value] of Object.entries(params??{})){
    if(!/^[a-zA-Z][\w-]{0,47}$/.test(key)||!['number','string','boolean'].includes(typeof value)||
      (typeof value==='number'&&!Number.isFinite(value))||String(value).length>256)throw new TypeError('Invalid experience parameter');
    url.searchParams.set(key,String(value))
  }
  return url.href
}
