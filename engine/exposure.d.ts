export interface ExposureSettings {middleGray?:number;compensation?:number}
export function ev100(camera:{aperture:number;seconds:number;iso?:number}):number;
export function sceneExposure(ev:number,options?:ExposureSettings):number;
export function exposureForLux(lux:number,options?:ExposureSettings):number;
export function whiteBalance(kelvin:number):[number,number,number];
