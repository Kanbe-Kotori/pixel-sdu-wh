import type { BuildingEntrance } from '../../../packages/contracts/entrances';
import type { Building,CampusScene,Landmark,TravelPoint } from '../../../packages/contracts/scene';
import type { CampusMap } from './map';
import { bindTravelMap,travelMapHelp } from './travel-map';
import { renderPlaceActions } from './place-actions';

const element=<T extends HTMLElement = HTMLElement>(id:string) => document.getElementById(id) as T;
const focusMap=()=>document.querySelector<HTMLCanvasElement>('#map-canvas canvas')?.focus({preventScroll:true});

export function bindVisitControls(view: CampusMap,scene: CampusScene,destinations: () => TravelPoint[],teleport: (point: TravelPoint) => boolean) {
  const board=element<HTMLDialogElement>('campus-map-dialog');
  const boardStatus=element('campus-map-status');
  const interaction=element('place-interaction');
  const choiceList=element('place-interaction-actions');
  const closeChoice=element<HTMLButtonElement>('place-interaction-close');
  const photoPanel=element('camera-photo-panel');
  const photoToggle=element('camera-photo-toggle');
  const photoStatus=element('camera-photo-status');
  const shutter=element<HTMLButtonElement>('take-photo');
  let choices: HTMLElement[]=[];
  let choice=0;
  let boardActive=false;

  function choose(index: number) {
    if (!choices.length) return;
    choice=(index+choices.length)%choices.length;
    choices.forEach((item,i)=>item.toggleAttribute('data-current',i===choice));
    choices[choice].focus({preventScroll:true});
  }

  function closeInteraction(refocus = true) {
    if (interaction.hidden) return;
    interaction.hidden=true;
    view.setMovementLock('interaction',false);
    if (refocus) focusMap();
  }

  function openInteraction(place: Building|Landmark, name: string, note: string, entrance?: BuildingEntrance, perform = false) {
    element('place-interaction-title').textContent=name;
    const result=element('place-interaction-result');
    renderPlaceActions(choiceList,place,result);
    choices=Array.from(choiceList.querySelectorAll('a, button'));
    const primary=choices[0];
    if (perform && primary instanceof HTMLAnchorElement) {
      primary.click();
      closeInteraction();
      return;
    }
    const details=element('place-interaction-note');
    details.hidden=!!choices.length;
    details.textContent=entrance ? [entrance.label,entrance.estimated ? '入口位置待核对' : '',note].filter(Boolean).join(' · ') : note;
    if (perform && primary) {
      primary.click();
      choices=[];
    }
    choiceList.hidden=!choices.length;
    element('place-interaction-help').textContent=choices.length ? '↑ ↓ 选择 · Enter / F 使用 · Esc 退出' : 'Esc 退出';
    interaction.hidden=false;
    view.setMovementLock('interaction',true);
    if (choices.length) choose(0);
    else closeChoice.focus({preventScroll:true});
  }

  const paintBoard=bindTravelMap(scene,(point)=>{
    if (teleport(point)) closeMap();
    else boardStatus.textContent='这个地点的传送落点暂不可用。';
  });

  function toggleMap() {
    if (board.open) { closeMap(); return; }
    if (view.photographing || document.querySelector('dialog[open]')) return;
    closeInteraction(false);
    const points=destinations();
    boardStatus.textContent=points.length ? travelMapHelp : '目前没有可传送的地点。';
    paintBoard(view.position,points);
    view.setMovementLock('map',true);
    board.showModal();
    boardActive=true;
  }

  function closeMap() {
    board.close();
    releaseMap();
  }

  function releaseMap() {
    if (board.open || !boardActive) return;
    boardActive=false;
    view.setMovementLock('map',false);
    focusMap();
  }

  board.addEventListener('close',releaseMap);
  element('campus-map-open').addEventListener('click',toggleMap);

  function applyPhotoOptions() {
    view.setPhotoOptions({people:element<HTMLInputElement>('photo-people').checked,drone:element<HTMLInputElement>('photo-drone').checked});
  }

  function photoMode(active: boolean) {
    if (active) {
      closeInteraction(false);
      for (const id of ['chat-toggle','action-toggle']) {
        const toggle=element(id);
        if (toggle.getAttribute('aria-expanded')==='true') toggle.click();
      }
      applyPhotoOptions();
    } else view.setPhotoOptions();
    photoPanel.hidden=!active;
    photoToggle.setAttribute('aria-expanded',String(active));
    element<HTMLButtonElement>('campus-map-open').disabled=active;
    photoStatus.hidden=true;
    focusMap();
  }

  photoToggle.addEventListener('click',()=>photoMode(!view.photographing));
  element('exit-photo-mode').addEventListener('click',()=>photoMode(false));
  for (const id of ['photo-people','photo-drone']) element(id).addEventListener('change',applyPhotoOptions);
  for (const id of ['chat-toggle','action-toggle']) element(id).addEventListener('click',()=>{
    if (view.photographing) photoMode(false);
  });

  shutter.addEventListener('click',async ()=>{
    if (!view.photographing) return;
    shutter.disabled=true;
    try {
      const blob=await view.takePhoto();
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;
      link.download='像素崴砖-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch {
      photoStatus.textContent='无法保存照片，请再试一次。';
      photoStatus.hidden=false;
    } finally { shutter.disabled=false; }
  });

  closeChoice.addEventListener('click',()=>closeInteraction());
  document.addEventListener('pointerdown',(event)=>{
    if (!interaction.hidden && event.target instanceof Node && !interaction.contains(event.target)) closeInteraction(false);
  });
  choiceList.addEventListener('focusin',(event)=>{
    const index=choices.indexOf(event.target as HTMLElement);
    if (index>=0 && index!==choice) choose(index);
  });
  document.addEventListener('keydown',(event)=>{
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key=event.key.toLowerCase();
    if (key==='m' && !event.repeat && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) {
      event.preventDefault();
      toggleMap();
      return;
    }
    if (!interaction.hidden) {
      const selectedKeys=['arrowup','arrowdown','arrowleft','arrowright','escape','enter','f','w','a','s','d'];
      if (!selectedKeys.includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key==='arrowup') choose(choice-1);
      if (key==='arrowdown') choose(choice+1);
      if (key==='escape') closeInteraction();
      if ((key==='enter' || key==='f') && !event.repeat) {
        if (document.activeElement===closeChoice || !choices.length) closeInteraction();
        else choices[choice].click();
      }
    } else if (view.photographing && key==='escape' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      event.stopPropagation();
      photoMode(false);
    }
  },true);

  return {openInteraction, closeInteraction, get interacting() { return !interaction.hidden; }};
}
