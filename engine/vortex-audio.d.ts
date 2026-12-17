export class VortexAudio {
  constructor(context:BaseAudioContext,options?:{seed?:number;output?:AudioNode;volume?:number});
  start():void;
  update(seconds:number,frame?:{distance?:number;intensity?:number;pan?:number;wet?:number;speed?:number}):void;
  stop():void;
  dispose():void;
}
