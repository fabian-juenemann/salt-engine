import {FlightPilot as Pilot} from '../engine/flight-pilot.js';

export const strip={x:0,y:8,z:0,yaw:0,length:1100};
export const tower={x:126,y:19,z:9,width:12,height:22,depth:12,id:'tower'};
export function paved(x,z,w){
  return Math.abs(x)<=w*.5&&Math.abs(z)<=550||
    x>=50&&x<=202&&Math.abs(z)<=205||
    x>=49&&x<=63&&Math.abs(z)<=453||
    x>=0&&x<=63&&Math.abs(Math.abs(z)-445)<=8
}

export class FlightPilot extends Pilot{
  constructor({vehicle,world,environment,controls},heightAt,onImpact){
    const {field,route,presets,start}=world;
    const obstacles=field.hangars.map((box,i)=>({...box,y:strip.y+box.height*.5,id:'hangar-'+(i+1)}));
    obstacles.push(tower);
    super({vehicle,route,presets,start,heightAt,onImpact,obstacles,seaLevel:0,wind:environment.wind,
      sensitivity:controls.sensitivity,invertPitch:controls.invertPitch,runway:{...strip,width:field.width},paved})
  }
}
