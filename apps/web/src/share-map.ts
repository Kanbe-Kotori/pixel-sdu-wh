import {type CampusScene,type Point} from '../../../packages/contracts/scene';
import type {SharedView} from '../../../packages/contracts/shared-view';
import {campusPlan} from './minimap';
import {planView} from './plan-view';

export function bindShareMap(scene:CampusScene,onPick:(point:Point)=>void) {
  const canvas=document.querySelector<HTMLCanvasElement>('#share-map')!;
  const ctx=canvas.getContext('2d')!;
  let plan:ReturnType<typeof campusPlan>|undefined;
  let current:SharedView|undefined;
  const names:{point:Point;name:string}[]=[
    ...(scene.landmarks ?? []).flatMap(l=>l.point && l.name?[{point:l.point,name:l.name}]:[]),
    ...scene.buildings.filter(b=>b.campus && b.name && !b.duplicateOf && b.status!=='demolished')
      .sort((a,b)=>b.area-a.area).map(b=>({point:b.center,name:b.name})),
  ];
  function nearby([x,y]:Point) {
    let title='山东大学（威海）',best=65;
    for(const {name,point} of names) {
      const d=Math.hypot(x-point[0],y-point[1]);
      if(d<best) {
        best=d;
        title=name+'附近';
      }
    }
    return title;
  }
  function labels() {
    if(!plan) return;
    const placed:Point[]=[];
    const mark=current && view.project(plan.at(current.point));
    ctx.save();
    ctx.font='600 22px "Microsoft YaHei", sans-serif';
    ctx.strokeStyle='#f5f8f0';
    ctx.lineWidth=5;
    ctx.lineJoin='round';
    ctx.fillStyle='#254f46';
    ctx.textAlign='center';
    for(const {point,name} of names) {
      const [x,y]=view.project(plan.at(point));
      if(x<68 || x>canvas.width-68 || y<32 || y>canvas.height-12 ||
         (mark && Math.hypot(mark[0]-x,mark[1]-y)<90) ||
         placed.some(([a,b])=>Math.abs(a-x)<177 && Math.abs(b-y)<66)) continue;
      placed.push([x,y]);
      ctx.strokeText(name,x,y,154);
      ctx.fillText(name,x,y,154);
    }
    ctx.restore();
  }
  function draw() {
    if(!plan) return;
    view.paint(ctx,plan.background);
    labels();
    if(!current) return;
    ctx.save();
    ctx.translate(...view.project(plan.at(current.point)));
    ctx.rotate(-current.yaw);
    ctx.fillStyle='#137c7270';
    ctx.strokeStyle='#0d6862';
    ctx.lineWidth=3;
    ctx.beginPath();
    ctx.moveTo(0,0);
    const angle=Math.atan(Math.tan(31*Math.PI/180)*16/9);
    ctx.arc(0,0,82,-Math.PI/2-angle,-Math.PI/2+angle);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle='#f88432';
    ctx.strokeStyle='white';
    ctx.lineWidth=5;
    ctx.beginPath();
    ctx.moveTo(0,-51);
    ctx.lineTo(12,-24);
    ctx.lineTo(-12,-24);
    ctx.closePath();
    ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.arc(0,0,15,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.restore();
  }
  const view=planView(canvas,draw,([x,y])=>{
    if(!plan) return;
    const [ox,oy]=plan.at([0,0]),scale=plan.at([1,0])[0]-ox;
    onPick([(x-ox)/scale,(oy-y)/scale]);
  });
  document.querySelector<HTMLButtonElement>('#share-plus')!.onclick=()=>view.by(1.6);
  document.querySelector<HTMLButtonElement>('#share-minus')!.onclick=()=>view.by(1/1.6);
  document.querySelector<HTMLButtonElement>('#share-fit')!.onclick=()=>view.set(1);
  function refresh(pose:SharedView|undefined,center=false) {
    current=pose;
    plan??=campusPlan(scene,canvas.width,canvas.height,18,scene.boundary,3);
    if(center && pose) view.set(3,plan.at(pose.point));
    else if(center) view.set(1);
    else draw();
  }
  return {draw:refresh,nearby};
}
