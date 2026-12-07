import type { Building,Landmark } from '../../../packages/contracts/scene';

type Place = Building | Landmark;
const libraryBuildings = new Set(['b-w286743242','b-w286755081']);
export const confuciusId = 'confucius-statue';
const replies = [
  '考前抱佛脚是没有用的。',
  '你仿佛听见远处传来「朽木不可雕也，粪土之墙不可杇也」的声音。',
  '孔子似乎点了点头。温故而知新，可以为师矣。',
];

function isLibrary(place: Place) {
  return libraryBuildings.has('kind' in place ? place.buildingId ?? '' : place.id);
}

export function hasPlaceActions(place: Place) {
  return isLibrary(place) || place.id===confuciusId;
}

export function primaryActionLabel(place: Place) {
  if (isLibrary(place)) return '访问图书馆官网';
  return place.id===confuciusId ? '祭拜孔子' : '查看地点资料';
}

export function externalLink(label: string, url: string, result?: HTMLElement) {
  if (__CAMPUS_OFFLINE__) {
    if (!result) return document.createTextNode(url);
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.addEventListener('click',()=>{
      result.textContent=url;
      result.hidden=false;
    });
    return button;
  }
  const link=document.createElement('a');
  link.href=url;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.textContent=label;
  return link;
}

export function renderPlaceActions(container: HTMLElement, place: Place | null, result: HTMLElement) {
  container.replaceChildren();
  result.hidden=true;
  result.textContent='';
  if (!place) return;
  if (isLibrary(place)) {
    container.append(externalLink('访问图书馆官网','https://library.sdu.edu.cn/index.html',result),
      externalLink('座位预约','https://libseat.sdu.edu.cn/',result));
  }
  if (place.id===confuciusId) {
    const worship=document.createElement('button');
    worship.type='button';
    worship.textContent='祭拜孔子';
    worship.addEventListener('click',()=>{
      const options=replies.filter((line)=>line!==result.textContent);
      result.textContent=options[Math.floor(Math.random()*options.length)];
      result.hidden=false;
    });
    container.append(worship);
  }
}
