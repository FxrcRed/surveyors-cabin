import {MathUtils} from 'three';

const {smoothstep:s,lerp}=MathUtils;
export const waterY=-1.06,deckY=-.48;
export const trail=z=>2*s(z,5,19)+.84*Math.sin((z-5)*.39)*s(z,4,9)*(1-s(z,16,23));
export const shore=x=>26+.014*(x-2)**2+.74*Math.sin((x-2)*.61)+.32*Math.sin((x-2)*1.42);
export const farBank=x=>74+4*Math.sin(x*.24)+6*Math.cos(x*.093);

export function terrainHeight(x,z){
  const old=s(Math.hypot(x,z),6,21)*(.24*Math.sin(x*.86)*Math.sin(z*.57)+.11*Math.cos(z*.7+x*.5));
  if(z<=8.8)return old;
  const bank=s(Math.abs(x-trail(z)),.67,2.75);
  const land=-.59*s(z,11,23)+bank*(.31+old+.11*Math.sin(x*2+z));
  const d=Math.min(z-shore(x),farBank(x)-z);
  const beach=waterY-.098-.185*d+.04*Math.sin(2*x+z)*Math.cos(z*1.71);
  const apron=1-s(Math.abs(x-2),1.14,1.75);
  const grade=lerp(land,beach,s(d,-5,-.7));
  return lerp(old,lerp(grade,deckY-.107-.19*Math.max(0,z-23),apron*s(z,21,22.9)*(1-s(z,23.1,24.8))),s(z,8.8,12));
}

export function onDeck(x,z){
  return z>=23&&z<=38.85&&Math.abs(x-2)<=(z>=35.15?2.63:.99);
}
export function walkHeight(x,z){
  const ground=terrainHeight(x,z);
  return onDeck(x,z)?lerp(ground,deckY-.098,s(z,23,23.6)):ground;
}
export function boundary(x,z){
  if(onDeck(x,z))return 1;
  if(z<15)return 27.8-Math.hypot(x,z);
  return Math.min(27.8-Math.hypot(x,z),shore(x)-.95-z,
    Math.max(Math.abs(x-2)-1.32,23.3-z));
}
