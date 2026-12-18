import type {CampusScene,Point} from '../../../packages/contracts/scene';
import {shotBearing,type CameraGuess} from './campus-scenes';
import {campusPlan} from './minimap';
import {planView} from './plan-view';
import {actionButton} from './place-actions';

export function compassLabel(degrees:number) {
  const angle=Math.round(degrees)%360;
  return ['北','东北','东','东南','南','西南','西','西北'][Math.round(angle/45)%8]+' '+angle+'°';
}

function cameraPin(ctx:CanvasRenderingContext2D,[x,y]:Point,bearing:number|undefined,answer=false) {
  ctx.save();
  ctx.translate(x,y);
  ctx.fillStyle=answer?'#c75119':'#076d78';
  ctx.strokeStyle='white';
  ctx.lineJoin='round';
  ctx.lineWidth=3;
  if(bearing!==undefined) {
    ctx.rotate(bearing*Math.PI/180);
    const length=answer?48:65;
    ctx.beginPath();
    ctx.moveTo(0,-length);
    ctx.lineTo(16,20-length);
    ctx.lineTo(5,18-length);
    ctx.lineTo(5,0);
    ctx.lineTo(-5,0);
    ctx.lineTo(-5,18-length);
    ctx.lineTo(-16,20-length);
    ctx.closePath();
    ctx.fill();ctx.stroke();
  }
  ctx.beginPath();ctx.arc(0,0,answer?9:13,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.restore();
}

export function quizMap(scene:CampusScene,onChange:(guess?:CameraGuess)=>void) {
  const viewport=document.createElement('div'),plan=document.createElement('canvas');
  viewport.className='quiz-plan';
  viewport.append(plan);
  plan.width=720;plan.height=540;
  plan.tabIndex=0;
  plan.setAttribute('aria-label','点击选择拍摄位置，再点一次定朝向。也可用方向键移动机位，用下方滑块转向。');
  const ctx=plan.getContext('2d')!;
  // Leave room for the arrows at the campus gates and the aerial viewpoints.
  const {background,at}=campusPlan(scene,plan.width,plan.height,90,scene.boundary,3);
  const [ox,oy]=at([0,0]),scale=at([1,0])[0]-ox;
  const view=planView(plan,draw,tap);
  let from:Point|undefined,bearing:number|undefined,answer:CameraGuess|undefined;

  const reset=actionButton('重选机位',()=>{
    from=undefined;bearing=undefined;
    slider.value='0';
    update();
  });
  const controls=document.createElement('div');
  controls.className='campus-map-zoom';
  const zoomIn=actionButton('＋',()=>view.by(1.5)),zoomOut=actionButton('−',()=>view.by(1/1.5));
  zoomIn.setAttribute('aria-label','放大图寻地图');
  zoomOut.setAttribute('aria-label','缩小图寻地图');
  controls.append(reset,zoomIn,zoomOut,actionButton('全图',()=>view.set(1)));
  viewport.append(controls);

  const heading=document.createElement('label'),slider=document.createElement('input');
  const readout=document.createElement('strong'),prompt=document.createElement('span');
  heading.className='quiz-heading';
  prompt.setAttribute('role','status');
  slider.type='range';slider.min='0';slider.max='360';slider.value='0';
  slider.setAttribute('aria-label','镜头朝向');
  const turn=()=>{bearing=slider.valueAsNumber%360;update();};
  slider.oninput=turn;
  slider.onclick=()=>{if(bearing===undefined) turn();};
  heading.append(prompt,slider,readout);

  function update() {
    slider.disabled=reset.disabled=!from;
    prompt.textContent=!from?'① 点地图选机位':bearing===undefined?'② 点地图或拖动定朝向':'镜头朝向';
    readout.textContent=bearing===undefined?'待选择':compassLabel(bearing);
    slider.setAttribute('aria-valuetext',readout.textContent);
    onChange(from && bearing!==undefined?{from,bearing}:undefined);
    draw();
  }
  function coordinates([x,y]:Point):Point {
    return [(Math.max(0,Math.min(plan.width,x))-ox)/scale,
      (oy-Math.max(0,Math.min(plan.height,y)))/scale];
  }
  function tap(point:Point) {
    if(answer) return;
    if(!from) from=coordinates(point);
    else {
      const toward=coordinates(point);
      if(Math.hypot(toward[0]-from[0],toward[1]-from[1])<1) return;
      bearing=Math.round(shotBearing(from,toward))%360;
      slider.value=String(bearing);
    }
    update();
  }
  plan.onkeydown=e=>{
    if(answer || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const [x,y]=from?view.project(at(from)):[plan.width/2,plan.height/2];
    const step=e.shiftKey?32:6;
    from=coordinates(view.unproject([x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),
      y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0)]));
    if(x<40 || y<40 || x>plan.width-40 || y>plan.height-40) view.set(view.zoom,at(from));
    update();
  };
  function draw() {
    view.paint(ctx,background);
    if(!from) return;
    const mine=view.project(at(from));
    if(answer) {
      const actual=view.project(at(answer.from));
      ctx.save();
      ctx.beginPath();ctx.moveTo(...mine);ctx.lineTo(...actual);
      ctx.strokeStyle='#31443f';ctx.lineWidth=3;ctx.setLineDash([9,6]);ctx.stroke();
      ctx.restore();
    }
    cameraPin(ctx,mine,bearing);
    if(answer) cameraPin(ctx,view.project(at(answer.from)),answer.bearing,true);
  }
  function reveal(actual:CameraGuess) {
    if(!from) return;
    answer=actual;
    reset.remove();
    heading.remove();
    plan.setAttribute('aria-label','蓝绿箭头是你的猜测，橙色箭头是实际机位和朝向');
    plan.style.cursor='grab';
    const [x,y]=at(from),[u,v]=at(actual.from);
    const fit=Math.min((plan.width-160)/Math.max(1,Math.abs(x-u)),(plan.height-160)/Math.max(1,Math.abs(y-v)));
    view.set(Math.min(7,fit),[(x+u)/2,(y+v)/2]);
  }
  // Include the north hill and the view just outside the south gate.
  view.set(1.5,at([106,-144]));
  update();
  return {viewport,heading,reveal};
}
