import type {Building} from '../../../packages/contracts/scene';
import type {CampusMap} from './map';

export const beihengId='b-w970258574';
const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v));

export function bindStudyView(map:CampusMap,tower:Building) {
  const dialog=document.querySelector<HTMLDialogElement>('#study-room')!;
  const canvas=dialog.querySelector('canvas')!;
  const bearing=dialog.querySelector('#study-bearing')!;
  const presets=dialog.querySelectorAll<HTMLButtonElement>('[data-yaw]');
  const zoomIn=dialog.querySelector<HTMLButtonElement>('#study-in')!;
  const zoomOut=dialog.querySelector<HTMLButtonElement>('#study-out')!;
  let yaw=50,pitch=19,fov=48,frame=0;
  let drag:{id:number;x:number;y:number}|undefined;

  function draw() {
    frame=0;
    if(!dialog.open) return;
    const scale=Math.min(window.devicePixelRatio,1440/canvas.clientWidth,1000/canvas.clientHeight);
    const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale);
    if(w<1 || h<1) return;
    if(canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
    const rad=Math.PI/180;
    // The exterior of the middle storey of the northwest recess. The player's
    // actual floor, position, camera and multiplayer presence never change.
    map.drawSharedView(canvas,{point:[423.55,-496.48],floor:tower.base+61.1,
      yaw:yaw*rad,pitch:pitch*rad},false,fov);
    bearing.textContent=(yaw>67.5?'西':yaw>22.5?'西北':'北')+' · '+Math.round(360-yaw)%360+'°';
    zoomIn.disabled=fov<=24;
    zoomOut.disabled=fov>=64;
  }
  function change(x:number,y:number,zoom=0) {
    yaw=clamp(yaw+x,-8,105);
    pitch=clamp(pitch+y,1,58);
    fov=clamp(fov+zoom,24,64);
    if(!frame) frame=requestAnimationFrame(draw);
  }
  function preset(angle:number) {
    yaw=angle; pitch=angle>70?17:16; fov=48;
    change(0,0);
  }
  presets.forEach(b=>b.onclick=()=>preset(Number(b.dataset.yaw)));
  zoomIn.onclick=()=>change(0,0,-8);
  zoomOut.onclick=()=>change(0,0,8);
  canvas.onwheel=e=>{e.preventDefault();change(0,0,Math.sign(e.deltaY)*4);};
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  };
  canvas.onpointermove=e=>{
    if(!drag || e.pointerId!==drag.id) return;
    const factor=fov/canvas.clientHeight*(e.pointerType==='touch'?-1:1);
    change((e.clientX-drag.x)*factor,(drag.y-e.clientY)*factor);
    drag.x=e.clientX;drag.y=e.clientY;
  };
  canvas.onlostpointercapture=()=>{drag=undefined;};
  dialog.onkeydown=e=>{
    const key=e.key;
    if(!key.startsWith('Arrow')) return;
    e.preventDefault();
    change(key==='ArrowLeft'?5:key==='ArrowRight'?-5:0,key==='ArrowDown'?4:key==='ArrowUp'?-4:0);
  };
  const resize=new ResizeObserver(()=>change(0,0));
  dialog.onclose=()=>{
    resize.disconnect();
    drag=undefined;
    map.setMovementLock('study',false);
  };
  return ()=>{
    dialog.showModal();
    map.setMovementLock('study',true);
    canvas.focus({preventScroll:true});
    resize.observe(canvas);
    preset(50);
  };
}
