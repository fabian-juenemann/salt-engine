import type {Stage} from './runtime.js';
export interface LightFrame {rgba:Uint8ClampedArray;width:number;height:number}
export interface LightFrameSize {width?:number;height?:number}
export interface LightCaptureOptions extends LightFrameSize {timeout?:number;signal?:AbortSignal}
/** For use in afterDraw, before the browser discards the WebGL framebuffer. */
export function readLightFrame(stage:Stage,options?:LightFrameSize):LightFrame;
export function captureNextLight(stage:Stage,options?:LightCaptureOptions):Promise<LightFrame>;
export function disposeLightFrame(stage:Stage):void;
export function releaseLightScratch(stage:Stage):void;
