import {FlightCamera as Camera} from '../engine/flight-camera.js';

export class FlightCamera extends Camera{
  constructor(stage,model,config,heightAt,reducedMotion){
    super(stage.camera,{...config.camera,model,heightAt,reducedMotion,look:config.look,
      viewportHeight:()=>stage.height,paused:()=>!stage.continuous,request:()=>stage.request()})
  }
}
