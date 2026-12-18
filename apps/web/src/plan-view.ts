import type {Point} from '../../../packages/contracts/scene';

// Drawing, anchors, taps and keyboard movement all use the same logical pixels.
export function planView(canvas:HTMLCanvasElement,draw:()=>void,tap?:(point:Point)=>void) {
  const {width:w,height:h}=canvas;
  let zoom=1,dx=0,dy=0;
  const project=([x,y]:Point):Point=>[x*zoom+dx,y*zoom+dy];
  const unproject=([x,y]:Point):Point=>[(x-dx)/zoom,(y-dy)/zoom];
  const center:Point=[w/2,h/2];
  function set(scale:number,focus:Point=center,anchor:Point=center) {
    zoom=Math.max(1,Math.min(10,scale));
    dx=Math.min(0,Math.max(w*(1-zoom),anchor[0]-focus[0]*zoom));
    dy=Math.min(0,Math.max(h*(1-zoom),anchor[1]-focus[1]*zoom));
    draw();
  }
  function by(factor:number,anchor:Point=center) { set(zoom*factor,unproject(anchor),anchor); }
  function xy(e:MouseEvent):Point {
    const r=canvas.getBoundingClientRect();
    return [(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*h/r.height];
  }
  canvas.parentElement!.addEventListener('wheel',e=>{
    e.preventDefault();
    by(Math.exp(Math.max(-120,Math.min(120,-e.deltaY))*.004),xy(e));
  },{passive:false});
  const fingers=new Map<number,Point>();
  let start:Point|undefined;
  function gesture() {
    const [a,b]=fingers.values();
    return b ? {mid:[(a[0]+b[0])/2,(a[1]+b[1])/2] as Point,span:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]))}
      : {mid:a,span:1};
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,xy(e));
    start=fingers.size===1?[e.clientX,e.clientY]:undefined;
  };
  canvas.onpointermove=e=>{
    if(!fingers.has(e.pointerId)) return;
    if(start && Math.hypot(e.clientX-start[0],e.clientY-start[1])<5) return;
    start=undefined;
    const old=gesture();
    fingers.set(e.pointerId,xy(e));
    const next=gesture();
    set(zoom*next.span/old.span,unproject(old.mid),next.mid);
  };
  canvas.onpointerup=e=>{
    if(fingers.delete(e.pointerId) && start && Math.hypot(e.clientX-start[0],e.clientY-start[1])<5)
      tap?.(unproject(xy(e)));
    start=undefined;
  };
  canvas.onlostpointercapture=e=>{if(fingers.delete(e.pointerId)) start=undefined;};
  canvas.onpointercancel=canvas.onlostpointercapture;
  return {set,by,project,unproject,get zoom(){return zoom;},paint(ctx:CanvasRenderingContext2D,background:HTMLCanvasElement) {
    ctx.drawImage(background,dx,dy,w*zoom,h*zoom);
  }};
}
