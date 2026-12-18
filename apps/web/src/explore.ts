import type {CampusScene,Point,TravelPoint} from '../../../packages/contracts/scene';
import {distance} from '../../../packages/contracts/foot-route';
import type {CampusMap} from './map';
import {campusPlan,drawWalkRoute} from './minimap';
import {planView} from './plan-view';
import {actionButton} from './place-actions';
import type {Journeys} from './journeys';
import {clues,collection,dailyClues,type CollectionEntry} from './campus-scenes';
import {albumGrid} from './album';

const stops=['motto-stone','hang-sculpture','b-w286743242','confucius-statue'];
const el=(id:string)=>document.getElementById(id)!;
function paragraph(text:string) {
  const p=document.createElement('p');
  p.textContent=text;
  return p;
}
function actions(...buttons:HTMLButtonElement[]) {
  const row=document.createElement('div');
  row.className='journey-actions';
  row.append(...buttons);
  return row;
}
function storage(key:string) {
  try { return localStorage.getItem('sdwh.'+key); } catch { return null; }
}
function save(key:string,value:string) {
  try { localStorage.setItem('sdwh.'+key,value); } catch { /* In-memory progress remains valid. */ }
}
export function bindExploration(scene:CampusScene,map:CampusMap,journeys:Journeys,
    destinations:()=>TravelPoint[],teleport:(point:TravelPoint)=>boolean) {
  for(const id of ['open-quiz','open-album','open-run']) (el(id) as HTMLButtonElement).disabled=false;
  const dialog=el('explore') as HTMLDialogElement,body=el('explore-body');
  const lookup=(id:string)=>scene.landmarks?.find(l=>l.id===id) ?? scene.buildings.find(b=>b.id===id);
  function location(id:string) {
    const place=lookup(id);
    return place && ('kind' in place ? place.point : place.center);
  }
  function show(title:string,...content:HTMLElement[]) {
    el('explore-title').textContent=title;
    body.replaceChildren(...content);
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }

  const back=()=>actionButton('取消',()=>dialog.close());
  function intro(title:string,description:string,label:string,enter:()=>void) {
    show(title,paragraph(description),actions(actionButton(label,enter),back()));
  }

  const album=collection(scene);
  const found=new Set(album.filter(e=>storage('album.'+e.id)==='1').map(e=>e.id));
  function albumView(page=0) {
    const open=(entry:CollectionEntry)=>{
      const photo=document.createElement('canvas');
      photo.width=840; photo.height=480;
      photo.setAttribute('aria-label',entry.name+'的校园截图');
      const story=paragraph(entry.story);
      story.className='album-story';
      map.drawClue(photo,entry.from,entry.focus ?? entry.at,entry.lift,entry.aim,entry.fov);
      show(entry.name,photo,story,actions(
        actionButton('返回图鉴',()=>albumView(page)),
        actionButton('回看位置',()=>{dialog.close();map.lookAtGround(entry.at);})));
    };
    show('探索图鉴 · '+found.size+' / '+album.length,albumGrid(map,album,found,page,albumView,open));
  }
  el('open-album').onclick=()=>intro('探索图鉴','在校园里步行，靠近藏在剪影里的景物就会自动收录。解锁后可以翻看照片和故事，进度保存在本机。','打开图鉴',()=>albumView());
  let toast=0;
  function update() {
    if(!map.canAct || found.size===album.length) return;
    for(const e of album) if(!found.has(e.id) && (distance(e.at,map.position)<=e.radius || e.alternatives?.some(p=>distance(p,map.position)<=e.radius))) {
      found.add(e.id);
      save('album.'+e.id,'1');
      const notice=el('album-notice');
      notice.textContent='图鉴收录 · '+e.name+'　'+found.size+'/'+album.length;
      notice.hidden=false;
      clearTimeout(toast);
      toast=window.setTimeout(()=>notice.hidden=true,4000);
    }
  }

  function quiz() {
    function visit(clue:typeof clues[number]) {
      dialog.close();
      if ('point' in clue) map.lookAtGround(clue.point);
      else journeys.open(lookup(clue.id)!);
    }
    const pool=clues.filter(c=>'point' in c || location(c.id));
    if(!pool.length) return;
    const today=new Date();
    const day=Math.floor(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())/86400000);
    const set=dailyClues(pool,day);
    const total=set.length*1000;
    let score=0;
    function round(index:number) {
      const clue=set[index];
      const place='point' in clue ? clue : lookup(clue.id)!;
      const answer='point' in clue ? clue.point : location(clue.id)!;
      const photo=document.createElement('canvas'),plan=document.createElement('canvas');
      photo.width=720; photo.height=410;
      photo.setAttribute('aria-label','校园实景模型取景');
      plan.width=600; plan.height=480;
      plan.tabIndex=0;
      plan.setAttribute('aria-label','在地图点击或用方向键移动猜测点');
      const {background,at}=campusPlan(scene,plan.width,plan.height,18,scene.boundary,4);
      const ctx=plan.getContext('2d')!;
      const [ox,oy]=at([0,0]),scale=at([1,0])[0]-ox;
      let guess:Point|undefined,submitted=false;
      const note=paragraph('在主体处点一下落针。拖动平移，双指或滚轮缩放。');
      note.setAttribute('role','status');
      const layout=document.createElement('div');
      layout.className='quiz-images';
      const viewport=document.createElement('div');
      viewport.className='quiz-plan';
      viewport.append(plan);
      const view=planView(plan,draw,([x,y])=>pin(x,y));
      const controls=actions(actionButton('＋',()=>view.by(1.5)),actionButton('−',()=>view.by(1/1.5)),actionButton('全图',()=>view.set(1)));
      controls.className='campus-map-zoom';
      controls.children[0].setAttribute('aria-label','放大图寻地图');
      controls.children[1].setAttribute('aria-label','缩小图寻地图');
      viewport.append(controls);
      layout.append(photo,viewport);
      const hint=actionButton('看提示',()=>{note.textContent=clue.hint;});
      const check=actionButton('确定位置',()=>{
        if(!guess || submitted) return;
        submitted=true;
        const miss=distance(guess,answer),points=Math.round(1000*Math.max(0,1-miss/480));
        score+=points;
        draw();
        note.textContent=(place.name || '校园地点')+' · 相差 '+Math.round(miss)+' 米 · +'+points+' 分。橙点是答案。';
        const next=actionButton(index===set.length-1?'查看总分':'下一题',()=>{
          if(index+1<set.length) round(index+1);
          else {
            const best=Math.max(score,Number(storage('quiz.'+day)) || 0);
            save('quiz.'+day,String(best));
            show('山威图寻 · 今日成绩',paragraph(score+' / '+total+' 分 · 今日最佳 '+best+' 分'),
              ...set.map(q=>actionButton('去看看 · '+('point' in q ? q.name : lookup(q.id)!.name),()=>visit(q))),actions(actionButton('再来一次',quiz)));
          }
        });
        row.replaceChildren(next,actionButton('去这里',()=>visit(clue)));
        next.focus({preventScroll:true});
      });
      check.disabled=true;
      const row=actions(check,hint);
      function pin(x:number,y:number) {
        if(submitted) return;
        x=Math.max(0,Math.min(plan.width,x));
        y=Math.max(0,Math.min(plan.height,y));
        guess=[(x-ox)/scale,(oy-y)/scale];
        check.disabled=false;
        draw();
      }
      function draw() {
        view.paint(ctx,background);
        const locate=(p:Point)=>view.project(at(p));
        if(!guess) return;
        if(submitted) { drawWalkRoute(ctx,locate,[guess,answer],5); return; }
        const [x,y]=locate(guess);
        ctx.fillStyle='#126e76';ctx.strokeStyle='white';ctx.lineWidth=3;
        ctx.beginPath();ctx.arc(x,y,10,0,Math.PI*2);ctx.fill();ctx.stroke();
      }
      plan.onkeydown=e=>{
        if(!e.key.startsWith('Arrow')) return;
        e.preventDefault();
        const [x,y]=guess?view.project(at(guess)):[plan.width/2,plan.height/2];
        const point=view.unproject([x+(e.key==='ArrowRight'?8:e.key==='ArrowLeft'?-8:0),y+(e.key==='ArrowDown'?8:e.key==='ArrowUp'?-8:0)]);
        pin(...point);
        if(!submitted) view.set(view.zoom,point);
      };
      view.set(1.68,at([65,-224]));
      show('山威图寻 · '+(index+1)+' / '+set.length,layout,note,row);
      map.drawClue(photo,clue.from,answer,clue.lift,clue.aim,clue.fov);
    }
    round(0);
  }
  el('open-quiz').onclick=()=>intro('山威图寻','每天更新三题，当天重玩题目相同。放大地图，在画面主体所在位置落针，离得越近分数越高。每题满分 1000 分。','开始图寻',quiz);

  let running=false,record=Number(storage('orienteering.v1')) || 0;
  let timer=0,startTime=0,elapsed=0,lap=0;
  const clock=el('run-clock');
  function format(seconds:number) {
    const tenths=Math.round(seconds*10);
    return Math.floor(tenths/600)+'分'+(tenths%600/10).toFixed(1)+'秒';
  }
  function cancel() {
    running=false;
    clearInterval(timer);
    clock.hidden=true;
  }
  async function run() {
    const gate=destinations().find(t=>t.landmarkId==='campus-gate');
    if(!gate || !map.canAct || !teleport(gate)) {
      show('校园定向越野',paragraph('先回到步行模式，并确认南校门传送点可用。'));
      return;
    }
    journeys.stop();
    dialog.close();
    running=true;
    elapsed=0;
    lap=0;
    async function next() {
      if(!running) return;
      if(lap===stops.length) {
        cancel();
        if(!record || elapsed<record) {
          record=elapsed;
          save('orienteering.v1',String(record));
        }
        show('完成定向越野',paragraph('南门至孔子像 · '+format(elapsed)+' · 本机最佳 '+format(record)),
          actions(actionButton('再跑一次',run)));
        return;
      }
      const id=stops[lap],place=lookup(id);
      const target=id==='b-w286743242' ? map.entrancesOf(scene.buildings.find(b=>b.id===id)!)[0]?.approach : location(id);
      clock.hidden=false;
      clock.textContent='准备第 '+(lap+1)+' 站…';
      const arrived=()=>{
        elapsed+=(performance.now()-startTime)/1000;
        clearInterval(timer);
        lap++;
        void next();
      };
      const ready=target && await journeys.leg((lap+1)+'/'+stops.length+' · '+(id==='b-w286743242'?'图书馆南门':place?.name),target,arrived,cancel);
      if(!running) return;
      if(!ready) {
        cancel();
        show('定向越野已结束',paragraph('路线不可用或已经切换目的地。'));
        return;
      }
      startTime=performance.now();
      timer=window.setInterval(()=>{
        if(map.travelMode!=='walk' || map.viewMode==='drone') {
          journeys.stop();
          return;
        }
        clock.textContent='越野 · '+format(elapsed+(performance.now()-startTime)/1000);
      },150);
    }
    await next();
  }
  el('open-run').onclick=()=>{
    if(running) {
      show('定向越野进行中',actions(actionButton('继续',()=>dialog.close()),actionButton('退出越野',()=>{
        journeys.stop();cancel();dialog.close();
      })));
      return;
    }
    show('校园定向越野',paragraph('跟随箭头和地图路线，步行或跑步进入检查点 6 米内即可打卡。下一站会在打卡后揭晓。传送、驾驶或飞行会结束挑战。'),
      paragraph(record?'本机最佳 '+format(record):'首段路线准备好后开始计时，换段计算期间暂停计时。'),
      actions(actionButton('前往起点并出发',run),back()));
  };
  return {update};
}
