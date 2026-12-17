export interface Tempo {
  bpm?:number;
  beatsPerBar?:number;
  offset?:number;
}
export interface BeatPosition {
  beat:number;
  bar:number;
  beatInBar:number;
  phase:number;
  barPhase:number;
}
export interface BeatEvent {
  step:number;
  beat:number;
  bar:number;
  beatInBar:number;
  part:number;
  at:number;
  offset:number;
}

export class BeatMap {
  constructor(tempo?:Tempo);
  readonly bpm:number;
  readonly period:number;
  readonly beatsPerBar:number;
  readonly offset:number;
  seconds(beat:number):number;
  beat(time:number):number;
  quantize(time:number,every?:number,mode?:'ceil'|'round'|'floor'):number;
  at(time:number):BeatPosition;
}

export class PulseGate {
  constructor(hz?:number);
  readonly gap:number;
  readonly last:number;
  trigger(now?:number):boolean;
  value(now?:number):number;
}

export interface RhythmOptions extends Tempo {
  map?:BeatMap;
  divisions?:number;
  maxEvents?:number;
  gate?:PulseGate;
  onStep?:(event:BeatEvent)=>void;
  onBeat?:(event:BeatEvent)=>void;
  onBar?:(event:BeatEvent)=>void;
  onPulse?:(event:BeatEvent)=>void;
}
export class Rhythm {
  constructor(options?:RhythmOptions);
  readonly map:BeatMap;
  readonly divisions:number;
  readonly maxEvents:number;
  readonly gate:PulseGate;
  readonly time:number;
  readonly count:number;
  readonly dropped:number;
  readonly pulse:number;
  onStep?:RhythmOptions['onStep'];
  onBeat?:RhythmOptions['onBeat'];
  onBar?:RhythmOptions['onBar'];
  onPulse?:RhythmOptions['onPulse'];
  seek(time:number,includeAt?:boolean):this;
  /** Absolute transport time and optional monotonic real time, both in seconds. */
  advance(time:number,now?:number):this;
}

export interface EnvelopeOptions {
  attack?:number;
  release?:number;
  floor?:number;
  ratio?:number;
  gate?:PulseGate;
  onPulse?:(envelope:Envelope)=>void;
}
export class Envelope {
  constructor(options?:EnvelopeOptions);
  readonly gate:PulseGate;
  readonly rms:number;
  readonly level:number;
  readonly pulse:number;
  readonly triggered:boolean;
  readonly time:number|null;
  reset():this;
  attach(node:AudioNode):this;
  sample(samples:ArrayLike<number>,now?:number):this;
  update(now?:number):this;
  detach():this;
  dispose():void;
}
