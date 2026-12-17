// The promenade authors lane centres, pairs, timing and style.
import {TAU} from '../engine/math.js';
import {walkLane,contactClock,gestureCues} from '../engine/crowd-motion.js';
export {advanceLane as advance,gesturePulse as pulse,laneFoot as footFrame,passingGlance as passing} from '../engine/crowd-motion.js';
export {packSigned4 as packMotion} from '../engine/crowd-stream.js';

export const period=126,stride=1.21404;
export const {bakePhase,posePhase,glsl:phaseGLSL}=contactClock();
export const dialogue=gestureCues({
  speaking:[[.36,.78,1.94,2.6]],
  reply:[[7.02,7.23,7.26,7.56],[7.56,7.76,7.8,8.07,.54]]
});

export function promenade(id,total,next){
  const n=total/2,i=id%n,south=id>=n,pair=south&&n>10,mid=n>>1;
  const partner=pair?(i===mid?-1:i===mid+1?1:0):0;
  const radiusJitter=next()-.5,centreJitter=next()-.5;
  const block=i-(pair&&i>mid?1:0);
  const end=south?30.96:33.42;
  const r=partner?.872-.489*partner:south?1.005+.12*radiusJitter:.56+.038*radiusJitter;
  const centre=partner?10.51:south?10.49+.12*centreJitter:-8.84+.055*centreJitter;
  // A pair shares a centre-line clock. Inside and outside shoes shorten
  // or lengthen their steps instead of the two walkers drifting apart.
  const guide=partner?.872:r;
  const delay=(block+.22*next()+(south?.04:.42))/(n-(pair?1:0));
  const lane=walkLane({end,centre,side:south?1:-1,r,guide,period,stride,delay,height:.91+.154*next(),
    span:partner?2.54:.25*TAU*r+2.58,slow:partner?.171:.615-.23*r,beats:6+(block*3+south)%5,
    amplitude:block%2?.34:-.34});
  lane.id=id;lane.partner=partner;
  return lane
}
