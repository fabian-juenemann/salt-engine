import {shellFinish as finish} from '../engine/packed-shell.js';
export {
  PackedShell as Shell,shellProfile as profile,shellOval as oval,shellPower as power
} from '../engine/packed-shell.js';
export {finish};
export {TAU as tau,clamp,lerp as mix} from '../engine/math.js';
import {lerp as mix} from '../engine/math.js';
export const blend=(a,b,t)=>[mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)];

// Surface index and ambient visibility occupy one byte together. The display
// and shift lights use the same material program as the rest of the car.
export const SATIN=0,PAINT=1,CARBON=2,METAL=3,TYRE=4,VISOR=5,LED=6,TAIL=7,
  DISC=8,GRILLE=9,DIGIT=10,SHIFT=11,STENCIL=12,GLASS=13,FABRIC=14,BLACK=15;
export function palette(l){
  return {
    paint:finish(l.paint,PAINT),edge:finish(l.accent,PAINT),ink:finish(l.ink,PAINT),
    rim:finish(l.rim,METAL),cap:finish(l.helmet,PAINT),visor:finish(l.visor,VISOR),
    gloss:finish(0x161b23,PAINT),coal:finish(0x242931,CARBON),rib:finish(0x353942,CARBON),
    black:finish(0x171b21),seal:finish(0x0d1116,SATIN,.65),hole:finish(0x090c13,BLACK),
    dark:finish(0x444a51,METAL),nickel:finish(0xa6a7a4,METAL),bright:finish(0xd2d4d0,METAL),
    vent:finish(0x212933,GRILLE),rubber:finish(0x28272a,TYRE),
    mirror:finish(0xb5c6db,GLASS),cloth:finish(0x202431,FABRIC),
    suit:finish(l.accent,FABRIC),sleeve:finish(l.paint,FABRIC),
    lamp:finish(0xff240f,TAIL),rotor:finish(0x6a6865,DISC)
  }
}
