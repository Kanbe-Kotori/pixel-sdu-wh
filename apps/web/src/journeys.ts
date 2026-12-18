import {type CampusScene,type Point,type TravelPoint,travelKey} from '../../../packages/contracts/scene';
import {distance,footPlanner,routeLength} from '../../../packages/contracts/foot-route';
import type {CampusMap} from './map';
import type {Place} from './place-actions';
import type {SharedView} from '../../../packages/contracts/shared-view';
import {createWalkElevation} from '../../../packages/contracts/navigation';
import {bindSharing} from './share';
import type {CommunityPanel} from './community';
import {campusPlan,drawWalkRoute} from './minimap';

const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export function createJourneys(scene:CampusScene,map:CampusMap,points:()=>TravelPoint[],community:()=>CommunityPanel|undefined) {
  const dialog=el<HTMLDialogElement>('directions'),start=el<HTMLSelectElement>('route-start'),end=el<HTMLSelectElement>('route-end');
  const summary=el('route-summary'),canvas=el<HTMLCanvasElement>('route-map'),go=el<HTMLButtonElement>('route-go');
  const shareView=bindSharing(scene,map,community);
  const hud=el('wayfinder'),arrow=el('way-arrow'),info=el('way-distance');
  const places=new Map<string,Place>([...scene.buildings,...scene.landmarks ?? []].map(p=>[p.id,p]));
  let planner:ReturnType<typeof footPlanner>|undefined;
  const getPlanner=()=>planner ??=footPlanner(scene);
  let pending:AbortController|undefined;
  let active:{points:Point[]; name:string; index:number; done?:()=>void; cancel?:()=>void}|undefined;
  const shareBtn=el('route-share');
  let legRequest:AbortController|undefined;
  let legCancel:(()=>void)|undefined;

  function update() {
    if(!active) return;
    hud.hidden=map.photographing || map.viewMode==='drone';
    const p=map.position, path=active.points;
    let i=active.index;
    for(let k=Math.max(0,i-3);k<Math.min(path.length,i+12);k++) {
      if(distance(path[k],p)<distance(path[i],p)) i=k;
    }
    active.index=i;
    const away=distance(path[i],p), goal=path[path.length-1];
    if(distance(goal,p)<(active.done ? 6 : 3.5)) {
      const done=active.done;
      active=undefined;
      if(done) {
        hud.hidden=true;
        map.render();
        done();
      }
      else {
        info.textContent='已到达目的地附近';
        arrow.textContent='✓';
        arrow.style.transform='';
        map.render();
      }
      return;
    }
    const ahead=Math.min(i+(away<6 ? 2 : 0),path.length-1);
    const q=path[ahead];
    arrow.style.transform='rotate('+(Math.atan2(q[0]-p[0],q[1]-p[1])+map.angle)+'rad)';
    const remaining=distance(p,q)+routeLength(path.slice(ahead));
    const label=(away>15 ? '返回路线 · ' : '')+Math.round(remaining)+' 米';
    if(info.textContent!==label) info.textContent=label;
  }
  function stop() {
    legRequest?.abort();
    legRequest=undefined;
    legCancel?.();
    legCancel=undefined;
    const previous=active;
    active=undefined;
    hud.hidden=true;
    previous?.cancel?.();
    map.render();
  }
  el('way-stop').onclick=stop;
  function follow(name:string,path:Point[],done?:()=>void,cancel?:()=>void) {
    active={name,points:path,index:0,done,cancel};
    el('way-name').textContent=name;
    hud.hidden=false;
    arrow.textContent='↑';
    map.render();
  }
  async function leg(name:string,point:Point,done:()=>void,cancel:()=>void) {
    const request=legRequest=new AbortController();
    legCancel=cancel;
    const target=getPlanner().nearest(point);
    if(!target) return false;
    const path=await getPlanner().plan(map.position,target,map.motion.floor,request.signal);
    if(request.signal.aborted || !path) return false;
    legRequest=undefined;
    legCancel=undefined;
    follow(name,path,done,cancel);
    return true;
  }
  function draw(points:Point[]) {
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const box:Point[]=[[Math.min(...xs)-44,Math.min(...ys)-44],[Math.max(...xs)+44,Math.max(...ys)+44]];
    const {background,at}=campusPlan(scene,canvas.width,canvas.height,24,box);
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(background,0,0);
    drawWalkRoute(ctx,at,points,6);
  }
  function description(place:Place) {
    const landmark='kind' in place;
    const building=landmark ? places.get(place.buildingId ?? '') : place;
    const doors=building && !('kind' in building) ? map.entrancesOf(building).filter(e=>!landmark || e.landmarkId===place.id) : [];
    const label=place.name || '校园地点';
    const center=landmark ? place.point ?? (building && !('kind' in building) ? building.center : undefined) : place.center;
    const preset=points().find(t=>t.buildingId===place.id || t.landmarkId===place.id);
    return {landmark,doors,label,center,preset};
  }

  function destination(place:Place,doorId:string):SharedView|undefined {
    const {doors,preset,center}=description(place);
    const door=doors.find(d=>d.id===doorId);
    const target=door?.approach ?? preset?.arrival ?? center;
    const point=target && getPlanner().nearest(target);
    if(!point) return;
    const toward=door?.point ?? center ?? point;
    const yaw=Math.atan2(point[0]-toward[0],toward[1]-point[1]);
    return {point,floor:createWalkElevation(scene)(point),yaw,pitch:0};
  }

  function open(place:Place,entranceId?:string,sharing=false) {
    const {doors,label,center,preset}=description(place);
    const origins=points();
    el('route-title').textContent=label+' · 步行导航';
    start.replaceChildren(new Option('角色当前位置',''),...origins.map(t=>
      new Option(places.get(t.buildingId ?? t.landmarkId!)?.name || '传送点',travelKey(t))));
    end.replaceChildren(...doors.map(e=>new Option(e.label+(e.estimated?'（估计）':''),e.id)));
    if(!doors.length) end.add(new Option(label+'附近',''));
    if(entranceId && doors.some(d=>d.id===entranceId)) end.value=entranceId;
    else if(!entranceId && place.id==='b-local-badminton-hall' && doors.some(d=>d.id==='badminton')) end.value='badminton';
    const target=()=>doors.find(e=>e.id===end.value);
    const share=()=>shareView({
      id:place.id,kind:'kind' in place?'landmark':'building',
      doors:Array.from(end.options,option=>({id:option.value,label:option.text})),
      selected:end.value,resolve:id=>destination(place,id)
    });
    if(sharing) return share();
    shareBtn.onclick=()=>{dialog.close();share();};
    async function calculate() {
      pending?.abort();
      const request=pending=new AbortController();
      const current=!start.value;
      const source=origins.find(t=>travelKey(t)===start.value)?.arrival ?? map.position;
      const door=target();
      const point=door?.approach ?? preset?.arrival ?? center;
      go.disabled=true;
      go.textContent=current ? '开始引导' : '路线预览';
      summary.textContent='正在检查道路、台阶与通行空间…';
      if(point) draw([point]);
      if(!point) { summary.textContent='该地点还没有可用的位置。';return; }
      const arrival=getPlanner().nearest(point);
      const path=arrival && await getPlanner().plan(source,arrival,current ? map.motion.floor : undefined,request.signal);
      if(request.signal.aborted) return;
      if(!path) {
        summary.textContent='暂未找到可通行的校内步行路线，试试其他出发点或入口。';
        return;
      }
      draw(path);
      const meters=Math.round(routeLength(path));
      summary.textContent='步行约 '+meters+' 米 · '+(meters<10?'已在附近':Math.ceil(meters/75)+' 分钟')+
        '。蓝绿为起点，橙色为终点。'+(current?'按模型估算，请以现场为准。':'改选角色当前位置即可开始引导。');
      go.disabled=!current;
      go.onclick=()=>{
        dialog.close();
        stop();
        if(map.viewMode==='drone') map.setViewMode('default');
        if(map.travelMode!=='walk') map.setTravelMode('walk');
        if(map.viewMode!=='first-person') map.reset();
        follow(door?.label && door.label!=='主入口' ? door.label : label,path);
        document.querySelector<HTMLCanvasElement>('#map-canvas canvas')?.focus({preventScroll:true});
      };
    }
    start.onchange=calculate;
    end.onchange=calculate;
    dialog.onclose=()=>pending?.abort();
    dialog.showModal();
    dialog.scrollTop=0;
    void calculate();
  }
  return {open,stop,leg,update,shareView,destination,path:()=>active?.points};
}
export type Journeys=ReturnType<typeof createJourneys>;
