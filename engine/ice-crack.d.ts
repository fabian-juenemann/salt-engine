export interface IceSound {():void;dispose():void}
export function iceCrack(context:BaseAudioContext,output?:AudioNode,options?:{seed?:number;volume?:number;thickness?:number;pan?:number}):IceSound;
