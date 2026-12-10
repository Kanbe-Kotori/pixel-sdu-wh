import type {CampusScene, Point} from '../../../packages/contracts/scene';
import {campusPlan} from './minimap';
import stops from './filming-stops.json';

const colors = {first:'#993f25', later:'#285b72'};

function atStop(stop:typeof stops[number]): Point {
  return [stop.point[0], stop.point[1]];
}

export function drawFilmingDots(ctx:CanvasRenderingContext2D, at:(point:Point)=>Point) {
  for (const stop of stops) {
    const [x,y] = at(atStop(stop));
    ctx.beginPath();
    ctx.arc(x,y,2.3,0,Math.PI*2);
    ctx.fillStyle = stop.priority ? colors.first : colors.later;
    ctx.fill();
    ctx.lineWidth = .8;
    ctx.strokeStyle = '#fffbed';
    ctx.stroke();
  }
}

export function installFilmingPlan(scene: CampusScene, onVisible:(visible:boolean)=>void) {
  const dialog = document.querySelector<HTMLDialogElement>('#filming-dialog')!;
  const open = document.querySelector<HTMLButtonElement>('#filming-open')!;
  const visible = dialog.querySelector<HTMLInputElement>('#filming-visible')!;
  const canvas = dialog.querySelector<HTMLCanvasElement>('#filming-canvas')!;
  const pins = dialog.querySelector<HTMLElement>('#filming-pins')!;
  const list = dialog.querySelector<HTMLElement>('#filming-list')!;
  // Frame the survey area from the south gate to the two summits.
  const {background,at} = campusPlan(scene,canvas.width,canvas.height,48,[[-445,-725],[668,536]]);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(background,0,0);
  ctx.font = 'bold 20px "Microsoft YaHei UI",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#f6f5e4';
  ctx.fillStyle = '#3e5547';
  const labels: [string,Point][] = [
    ['闻天楼',[-121,263]],['田径场',[0,87]],['主楼',[193,-70]],
    ['西运动场',[91,-380]],['东运动场',[430,-347]],['南校门',[203,-682]]
  ];
  for (const [label,point] of labels) {
    const [x,y] = at(point);
    ctx.strokeText(label,x,y);
    ctx.fillText(label,x,y);
  }

  const select = (index:number) => {
    const stop = stops[index];
    dialog.querySelector('#filming-name')!.textContent = (index+1)+'　'+stop.name;
    dialog.querySelector('#filming-start')!.textContent = '起点　'+stop.start;
    dialog.querySelector('#filming-shot')!.textContent = stop.shot;
    dialog.querySelector('#filming-gap')!.textContent = '现有证据　'+stop.gap;
    for (const group of [pins,list]) {
      Array.from(group.children).forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
    }
  };
  stops.forEach((stop,index) => {
    const number = String(index+1);
    const [x,y] = at(atStop(stop));
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'filming-pin';
    pin.setAttribute('aria-label',number+' '+stop.name);
    pin.style.left = (100*x/canvas.width)+'%';
    pin.style.top = (100*y/canvas.height)+'%';
    pin.style.setProperty('--bearing',stop.bearing+'deg');
    const entry = document.createElement('button');
    entry.type = 'button';
    entry.textContent = number+'　'+stop.name;
    for (const button of [pin,entry]) {
      button.style.setProperty('--pin-color',stop.priority ? colors.first : colors.later);
      button.addEventListener('click',()=>select(index));
    }
    pin.textContent = number;
    pins.append(pin);
    list.append(entry);
  });
  select(0);
  visible.addEventListener('change',()=>onVisible(visible.checked));
  open.disabled = false;
  open.addEventListener('click',()=>dialog.showModal());
}
