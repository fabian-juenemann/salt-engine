// A CPU lane is an upper bound, not a thread reservation. Leave space for
// input, game logic and the graphics driver. Re-evaluate at every new start.
export function imagePolicy(budget,caps={}){
 const n=caps.threads||1,ram=caps.memoryGiB;
 const tiny=caps.dataSaver||budget.profile.name==='low'||n<4||(ram!=null&&ram<=2);
 const lanes=tiny?1:n>=8&&ram>=8?3:2;
 const workers=caps.worker&&n>=4&&!caps.dataSaver&&!(ram!=null&&ram<=1)?
   Math.min(lanes,n>=8&&ram>=8?2:1):0;
 return {workers,parallel(){
   const l=budget.limits;
   if(!budget.active||budget.pressure==='serious'||budget.pressure==='critical'||
       l.bottleneck==='memory'||l.bottleneck==='cpu'||l.bottleneck==='mixed'||l.workMS<=0)return 1;
   return Math.max(1,Math.min(lanes,l.streams))
 }}
}
