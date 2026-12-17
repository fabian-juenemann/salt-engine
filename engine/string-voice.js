/*!
 * Fractional delay line adapted from Yusuf Pisan's pluck-lab, src/core/ks.ts.
 * https://github.com/pisan-labs/pluck-lab/tree/e2a73e6e5c8653817f1966f3d72b13001d9db22e
 *
 * MIT License
 *
 * Copyright (c) 2026 Yusuf Pisan
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import {random,TAU} from './math.js';

function range(label,n,a,b){
  if(!Number.isFinite(n)||n<a||n>b)throw RangeError('String '+label+' must be in ['+a+', '+b+']');
  return n
}

// A triangular displacement at the finger, plus friction at release.
// The comb cancels partials with a node at that finger position.
function wire(out,rate,hz,decay,position,brightness,friction,rand,level){
  const w=TAU*hz/rate,period=rate/hz;
  // A symmetric three-tap loss filter costs exactly one sample of delay.
  // Correct the phase of the allpass at the fundamental, including d=1.
  const length=Math.floor(period-1.1),delay=period-length-1;
  const d=Math.tan(.5*w*delay)/Math.tan(.5*w),a=(1-d)/(1+d);
  // Phase delay fixes pitch. Group delay controls amplitude loss per
  // second and becomes measurably different for short, high-pitched wires.
  const cos=Math.cos(w),group=(1-a*a)/(1+2*a*cos+a*a);
  const target=Math.exp(-Math.log(1000)*(length+1+group)/(decay*rate)),loss=1-cos;
  const weight=Math.min(.025+.465*(1-brightness),.95*(1-target)/loss);
  const gain=target/(1-weight*loss),line=new Float32Array(length),dust=friction?new Float32Array(length):null;
  const cut=Math.max(1,Math.round(position*length));
  let mean=0;
  if(dust)for(let i=0;i<length;i++)dust[i]=rand()-.5;
  for(let i=0;i<length;i++){
    const t=i/length,ramp=t<position?t/position:(1-t)/(1-position);
    const noise=dust?dust[i]-dust[(i+length-cut)%length]:0;
    mean+=line[i]=ramp-.5+noise*friction
  }
  mean/=length;
  for(let i=0;i<length;i++)line[i]-=mean;
  let prev=line[length-1],prev2=line[length-2],apIn=prev,apOut=prev,j=0;
  for(let i=0;i<out.length;i++){
    const x=line[j],v=gain*(prev+weight*(.5*(prev2+x)-prev));
    const y=apIn+a*(v-apOut);
    out[i]+=level*x;
    line[j]=y;prev2=prev;prev=x;apIn=v;apOut=y;
    if(++j===length)j=0
  }
}

// Render before playback. No audio-thread callbacks or live feedback nodes.
function prepare({frequency=261.625565,sampleRate=24000,seconds=2.8,decay=2.6,
  brightness=.62,position=.19,friction=.084,detune=2.7,volume=.72,seed=42,bytes=8*1048576}={}){
  if(!Number.isInteger(sampleRate))throw RangeError('String sampleRate must be an integer');
  range('sampleRate',sampleRate,8000,96000);
  range('frequency',frequency,24,sampleRate*.15);
  range('seconds',seconds,.04,8);range('decay',decay,.06,18);range('volume',volume,0,1);
  range('position',position,.04,.5);range('brightness',brightness,0,1);
  range('friction',friction,0,.4);range('detune',detune,-18,18);
  if(!Number.isSafeInteger(seed)||!Number.isSafeInteger(bytes)||bytes<0)throw RangeError('Invalid string seed or byte budget');
  const length=Math.ceil(seconds*sampleRate);
  if(length*4>bytes)throw RangeError('String exceeds PCM budget');
  function fill(samples){
    if(volume===0){samples.fill(0);return}
    const rand=random(seed);
    wire(samples,sampleRate,frequency,decay,position,brightness,friction,rand,1);
    if(detune)wire(samples,sampleRate,frequency*2**(detune/1200),decay*.88,
      Math.max(.04,position*.91),brightness*.93,friction,rand,.36);
    let peak=1e-8,dc=0;
    const rise=1/Math.max(3,.002*sampleRate),fade=1/(.016*sampleRate);
    const highpass=1-Math.exp(-TAU*11/sampleRate);
    for(let i=0;i<length;i++){
      const v=samples[i];dc+=highpass*(v-dc);
      const x=(v-dc)*Math.min(1,i*rise,(length-1-i)*fade);
      samples[i]=x;peak=Math.max(peak,Math.abs(x))
    }
    const gain=volume/peak;
    for(let i=0;i<length;i++)samples[i]*=gain
  }
  return {length,sampleRate,fill}
}

/** Deterministic mono PCM in the same format as renderSound. */
export function renderString(options){
  const {length,sampleRate,fill}=prepare(options),data=new Float32Array(length);
  fill(data);
  return {length,sampleRate,numberOfChannels:1,bytes:data.byteLength,duration:length/sampleRate,loop:false,channels:[data]}
}

/** Fill a new AudioBuffer directly without a staging copy. */
export function stringBuffer(context,options){
  const {length,sampleRate,fill}=prepare(options),buffer=context.createBuffer(1,length,sampleRate);
  fill(buffer.getChannelData(0));return buffer
}
