// The caller owns the selected identity and the scarce light or voice.
// Skip a linear scan until the current emitter exits its release region.
function score(a,b,vertical){
  return (a.x-b.x)**2+(a.z-b.z)**2+vertical*(a.y-b.y)**2
}
export class SourceFocus{
  constructor({radius,release=radius,vertical=1,accept=()=>true,retain=accept}={}){
    if(!(Number.isFinite(radius)&&radius>0&&(Number.isFinite(release)||release===Infinity)&&
      release>=radius&&Number.isFinite(vertical)&&vertical>=0))throw RangeError('Bad source focus limits');
    if(typeof accept!=='function'||typeof retain!=='function')throw TypeError('Expected source predicates');
    this._near=radius*radius;this._far=release*release;
    this._vertical=vertical;this._accept=accept;this._retain=retain
  }
  keeps(item,origin){
    return !!item&&this._retain(item)&&(this._far===Infinity||score(item.position,origin,this._vertical)<this._far)
  }
  choose(items,origin,current=null){
    if(this.keeps(current,origin))return current;
    let best=this._near,pick=null;
    for(const a of items){
      if(!this._accept(a))continue;
      const d=score(a.position,origin,this._vertical);
      if(d<best){best=d;pick=a}
    }
    return pick
  }
}
