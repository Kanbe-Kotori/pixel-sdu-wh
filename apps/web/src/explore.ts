import type {CampusScene,TravelPoint} from '../../../packages/contracts/scene';
import {distance} from '../../../packages/contracts/foot-route';
import type {CampusMap} from './map';
import {compassLabel,quizMap} from './quiz-map';
import {actionButton} from './place-actions';
import type {Journeys} from './journeys';
import {clues,collection,dailyClues,scoreShot,shotBearing,type CameraGuess,type CollectionEntry} from './campus-scenes';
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
    const results:ReturnType<typeof scoreShot>[]=[];
    function round(index:number) {
      const clue=set[index];
      const place='point' in clue ? clue : lookup(clue.id)!;
      const target='point' in clue ? clue.point : location(clue.id)!;
      const answer={from:clue.from,bearing:shotBearing(clue.from,target)};
      const photo=document.createElement('canvas');
      photo.width=720;photo.height=410;
      photo.setAttribute('aria-label','校园模型取景');
      const layout=document.createElement('div');
      layout.className='quiz-images';
      const note=paragraph('');
      note.hidden=true;
      note.setAttribute('role','status');
      const hint=actionButton('看提示',()=>{note.hidden=false;note.textContent=clue.hint;});
      let guess:CameraGuess|undefined;
      const check=actionButton('提交答案',()=>{
        if(!guess || results.length!==index) return;
        const result=scoreShot(guess,answer);
        results.push(result);
        plan.reveal(answer);
        const {metres,degrees,position,direction,points}=result;
        const mine=document.createElement('span'),actual=document.createElement('span');
        mine.textContent='你的朝向 · '+compassLabel(guess.bearing);
        actual.textContent='实际朝向 · '+compassLabel(answer.bearing);
        const legend=document.createElement('div');
        legend.className='quiz-legend';
        legend.append(mine,actual);
        note.hidden=false;
        note.className='quiz-result';
        note.replaceChildren(legend,'机位相差 '+Math.round(metres)+' 米（'+position+' 分） · 方向相差 '+
          Math.round(degrees)+'°（'+direction+' 分）');
        el('explore-title').textContent=(place.name || '校园地点')+' · '+points+' 分';
        const next=actionButton(index===set.length-1?'查看总分':'下一题',()=>{
          if(index+1<set.length) round(index+1);
          else {
            const score=results.reduce((sum,r)=>sum+r.points,0);
            const key='quiz.camera.'+day;
            const best=Math.max(score,Number(storage(key)) || 0);
            save(key,String(best));
            show('山威图寻 · 今日成绩',paragraph(score+' / '+total+' 分 · 今日最佳 '+best+' 分'),
              ...set.map((q,i)=>{
                const name='point' in q ? q.name : lookup(q.id)!.name;
                const {metres,degrees,points}=results[i];
                const item=actionButton(name,()=>visit(q));
                const miss=document.createElement('small'),earned=document.createElement('strong');
                item.className='quiz-stop';
                miss.textContent='相差 '+Math.round(metres)+' 米 · '+Math.round(degrees)+'°';
                earned.textContent=points+' 分　›';
                item.append(miss,earned);
                return item;
              }),actions(actionButton('再来一次',quiz)));
          }
        });
        row.replaceChildren(next,actionButton('去看景物',()=>visit(clue)));
        next.focus({preventScroll:true});
      });
      const row=actions(check,hint);
      const plan=quizMap(scene,value=>{guess=value;check.disabled=!guess;});
      layout.append(photo,plan.viewport);
      show('山威图寻 · '+(index+1)+' / '+set.length,layout,plan.heading,note,row);
      map.drawClue(photo,clue.from,target,clue.lift,clue.aim,clue.fov);
    }
    round(0);
  }
  el('open-quiz').onclick=()=>intro('山威图寻','如果你是摄影师，会站在哪儿，镜头朝哪边？先点地图选机位，再点一下镜头看向的地方，或拖动滑块转向。航拍题选相机正下方的地面。地图可拖动、缩放。每天三题，每题机位 600 分，朝向 400 分。','开始图寻',quiz);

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
