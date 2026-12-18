import {validMeetingTime} from '../../../packages/contracts/community';
import {createSurfaceQuery} from '../../../packages/contracts/navigation';
import type {CampusScene,Point} from '../../../packages/contracts/scene';
import {packView,unpackView,type SharedView} from '../../../packages/contracts/shared-view';
import type {CampusMap} from './map';
import type {CommunityPanel} from './community';
import {beijingMinute,meetingCard} from './meeting-card';
import {bindShareBase,canScan,offline} from './share-base';
import {bindShareMap} from './share-map';

interface Destination {
  id:string;
  kind:'building'|'landmark';
  doors:{id:string;label:string}[];
  selected:string;
  resolve:(id:string)=>SharedView|undefined;
}
const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const button=(id:string)=>el<HTMLButtonElement>(id);
const input=(id:string)=>el<HTMLInputElement>(id);
const degree=Math.PI/180;

export function bindSharing(scene:CampusScene,map:CampusMap,community:()=>CommunityPanel|undefined) {
  const dialog=el<HTMLDialogElement>('share-dialog');
  const card=el<HTMLCanvasElement>('meeting-image'),shot=document.createElement('canvas');
  shot.width=1200;
  shot.height=675;
  const base=bindShareBase();
  const door=el<HTMLSelectElement>('share-door'),floor=el<HTMLSelectElement>('share-floor');
  const friend=el<HTMLSelectElement>('share-friend'),send=button('send-place');
  const heading=input('share-bearing'),pitch=input('share-pitch');
  const url=input('share-url'),note=input('share-note'),time=input('share-time');
  const status=el('share-status'),help=el('share-help'),account=el('share-account');
  const save=button('save-meeting'),copy=button('copy-share'),localLink=button('copy-local-link');
  localLink.hidden=!offline;
  const useTime=input('share-use-time');
  let surfaces:ReturnType<typeof createSurfaceQuery>|undefined;
  let pose:SharedView|undefined,destination:Destination|undefined;
  let atDoor=false,sending=false,session=0;
  let timer:number|undefined;
  let link:URL|undefined;

  const {draw,nearby}=bindShareMap(scene,(point:Point)=>{
    select(map.resolveSharePoint(point,pose?.yaw ?? 0,pose?.pitch ?? 0));
  });

  function compose() {
    if(!pose || !link) return;
    const title=atDoor && destination ? door.selectedOptions[0].text : nearby(pose.point);
    meetingCard(card,shot,{title,bearing:el('bearing-text').textContent!,note:note.value.trim(),
      meetAt:useTime.checked && validMeetingTime(time.value)?time.value:'',url:canScan(link)?link.href:undefined});
  }
  function capture(fullSize=false) {
    clearTimeout(timer);
    timer=undefined;
    if(!pose) return;
    map.drawSharedView(shot,pose,fullSize);
    compose();
  }
  function update(defer=false,center=false) {
    status.textContent='';
    resetCopy();
    draw(pose,center);
    save.disabled=copy.disabled=localLink.disabled=heading.disabled=pitch.disabled=!pose;
    send.disabled=!pose || sending || !friend.value;
    card.hidden=!pose;
    url.value='';
    link=undefined;
    el('share-hint').textContent='';
    if(!pose) return;
    const bearing=Math.round((-pose.yaw/degree+360)%360)%360;
    const tilt=Math.round(-pose.pitch/degree);
    if(heading.valueAsNumber!==360 || bearing!==0) heading.value=String(bearing);
    pitch.value=String(tilt);
    el('bearing-text').textContent=['北','东北','东','东南','南','西南','西','西北'][Math.round(bearing/45)%8]+' '+bearing+'°';
    el('pitch-text').textContent=tilt===0?'平视':(tilt>0?'仰视':'俯视')+Math.abs(tilt)+'°';
    link=base();
    if(atDoor && destination) {
      link.searchParams.set(destination.kind,destination.id);
      link.searchParams.set('meet',door.value);
    }
    const code=packView(pose);
    link.searchParams.set('view',code);
    url.value=offline?code:link.href;
    el('share-hint').textContent=offline?'本地版二维码无效。离线分享请复制位置码。本机链接需先启动本地服务。':
      canScan(link)?'扫码或打开链接，以第一人称到达此处。':'本地地址的二维码无效。链接仅供本机访问。';
    if(!defer) capture();
    else if(timer===undefined) timer=window.setTimeout(capture,90);
  }
  let selectedDoor='custom';
  function select(next:SharedView|undefined,center=false,entrance=false) {
    const candidate=next && map.resolveSharePoint(next.point,next.yaw,next.pitch,next.floor);
    if(!candidate) {
      help.textContent='这里无法站立，已保留原地点。请点选道路或空地。';
      if(atDoor) door.value=selectedDoor;
      return;
    }
    help.textContent='';
    pose=candidate;
    atDoor=entrance;
    if(!entrance) door.value='custom';
    selectedDoor=door.value;
    const {point,yaw,pitch,floor:height}=candidate;
    surfaces??=createSurfaceQuery(scene);
    const layers=surfaces(point).filter(layer=>map.resolveSharePoint(point,yaw,pitch,layer.height));
    floor.parentElement!.hidden=layers.length<=1;
    floor.replaceChildren(...layers.map(layer=>new Option((layer.kind==='deck'?'架空层':'地面')+' · '+
      layer.height.toFixed(2)+' 米',String(layer.height),false,Math.abs(height-layer.height)<.001)));
    update(false,center);
  }
  floor.onchange=()=>{if(pose) select({...pose,floor:Number(floor.value)});};
  heading.oninput=()=>{if(pose){pose={...pose,yaw:-heading.valueAsNumber*degree};update(true);}};
  pitch.oninput=()=>{if(pose){pose={...pose,pitch:-pitch.valueAsNumber*degree};update(true);}};
  note.oninput=time.oninput=compose;
  useTime.onchange=()=>{
    time.disabled=!useTime.checked;
    if(useTime.checked && !time.value) time.value=beijingMinute();
    compose();
  };
  button('share-self').onclick=()=>select(map.sharePosition(),true);
  button('share-center').onclick=()=>{
    const point=map.shareCenter;
    const yaw=pose?.yaw ?? 0,pitch=pose?.pitch ?? 0;
    // Back up along the viewing axis until there is room to see the subject.
    // A deliberate map click never snaps. If no approach is clear, keep the last card.
    let next=map.resolveSharePoint(point,yaw,pitch);
    let clear=0;
    for(let r=2;!next && r<=42;r+=2) {
      const candidate=map.resolveSharePoint([point[0]+r*Math.sin(yaw),point[1]-r*Math.cos(yaw)],yaw,pitch);
      clear=candidate ? clear+2 : 0;
      if(clear>=12) next=candidate;
    }
    select(next,true);
    if(next && Math.hypot(next.point[0]-point[0],next.point[1]-point[1])>1)
      help.textContent='镜头中心无法站立，已选用附近可步行的位置。';
  };
  door.onchange=()=>{
    if(door.value==='custom') select(pose);
    else select(destination?.resolve(door.value),true,true);
  };

  function validTime() {
    if(!useTime.checked) return true;
    time.setCustomValidity(time.value && !validMeetingTime(time.value)?'请填写完整的相约时间。':'');
    return time.reportValidity();
  }
  save.onclick=()=>{
    if(!pose || !validTime()) return;
    capture(true);
    const download=document.createElement('a');
    download.download='像素崴砖-地点卡.png';
    download.href=card.toDataURL('image/png');
    download.click();
  };
  let copyTimer:number|undefined;
  function resetCopy() {
    clearTimeout(copyTimer);
    copy.textContent=offline?'复制位置码':'复制链接';
    localLink.textContent='复制本机链接';
    url.hidden=true;
  }
  async function copyValue(target:HTMLButtonElement) {
    if(!link) return;
    const current=session,previous=link;
    const positionOnly=offline && target===copy;
    const value=positionOnly ? link.searchParams.get('view')! : link.href;
    resetCopy();
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if(current!==session || previous!==link) return;
      url.value=value;
      url.hidden=false;
      url.select();
      if(!document.execCommand?.('copy')) {
        target.textContent='请手动复制';
        return;
      }
    }
    if(current!==session || previous!==link) return;
    url.hidden=true;
    target.textContent=positionOnly?'位置码已复制':'链接已复制';
    copyTimer=window.setTimeout(resetCopy,1800);
  }
  for (const target of [copy,localLink]) {
    target.setAttribute('aria-live','polite');
    target.onclick=()=>void copyValue(target);
  }
  el('view-import').hidden=!offline;
  const code=input('view-code');
  code.onkeydown=e=>{
    if(e.key!=='Enter') return;
    if(!unpackView(code.value.trim())) {help.textContent='位置码格式不正确。';return;}
    location.search=new URLSearchParams({view:code.value.trim()}).toString();
  };

  async function loadFriends(current:number) {
    el('share-recipients').hidden=true;
    friend.replaceChildren(new Option('选择好友',''));
    account.textContent='';
    if(offline) return;
    if(!community()) {
      account.textContent='在联网版登录后可以发给游戏内好友。';
      return;
    }
    try {
      const friends=await community()?.shareFriends();
      if(current!==session) return;
      if(!friends) {account.textContent='登录后可以发给游戏内好友。';return;}
      if(!friends.length) {account.textContent='可在「聊天室」的好友页添加好友，再发送地点。';return;}
      for(const f of friends) friend.add(new Option(f.name+' · '+f.id.slice(0,6),f.id));
      el('share-recipients').hidden=false;
      account.textContent='只发送本次地点、留言和相约时间。';
    } catch { if(current===session) account.textContent='好友列表加载失败，请稍后重试。'; }
  }
  friend.onchange=()=>{send.disabled=!pose || sending || !friend.value;};
  send.onclick=async()=>{
    const panel=community(),current=session;
    if(!pose || !friend.value || !panel || sending || !validTime()) return;
    const name=friend.selectedOptions[0].text;
    sending=send.disabled=true;
    status.textContent='正在发送…';
    try {
      await panel.sendPlace(friend.value,note.value.trim() || '分享了一个校园地点',
        {view:packView(pose),meetAt:useTime.checked ? time.value : undefined});
      if(current===session) {
        status.textContent='已发送给 '+name+'。';
        friend.value='';
      }
    } catch(error) {
      if(current===session) status.textContent=(error as Error).message;
    } finally {
      sending=false;
      send.disabled=!pose || !friend.value;
    }
  };
  dialog.onclose=()=>{
    if(dialog.open) return;
    map.setMovementLock('share',false);
    session++;
    clearTimeout(timer);
    timer=undefined;
  };
  return (source?:Destination)=>{
    destination=source;
    atDoor=false;
    pose=undefined;
    useTime.checked=false;
    time.disabled=true;
    time.value=beijingMinute();
    time.setCustomValidity('');
    code.value='';
    void loadFriends(++session);
    door.parentElement!.hidden=!source;
    button('share-self').textContent=map.viewMode==='first-person'?'套用第一人称视角':'套用角色位置';
    button('share-center').hidden=map.viewMode==='first-person';
    button('share-center').textContent=map.viewMode==='drone'?'无人机正下方':'镜头中心';
    if(source) {
      door.replaceChildren(new Option('自选站位','custom'),...source.doors.map(d=>new Option(d.label,d.id)));
      door.value=source.selected;
      select(source.resolve(door.value),true,true);
    }
    if(!pose) select(map.sharePosition(),true);
    if(!pose) {
      update(false,true);
      help.textContent='请选择可站立的道路或空地。';
    }
    map.setMovementLock('share',true);
    dialog.showModal();
    dialog.scrollTop=0;
  };
}
