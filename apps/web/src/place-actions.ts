import type { Building,Landmark } from '../../../packages/contracts/scene';

export type Place = Building | Landmark;
export const confuciusId = 'confucius-statue';
const library=['b-w286743242','b-w286755081'];
const sports=['b-local-gymnasium','b-local-badminton-hall','b-w286742960','east-sports-ground','track-field','athletics-track','north-tennis-courts'];
const schools=['xuesi-northwest','xuesi-southwest','b-local-art-building','b-w228341736','b-w286742557','b-w286743100','b-w228342695','b-w228341941','b-w970258575','b-w970258576'];
// The QR in the body of the sports department’s 2024-09-27 notice (5019.htm).
const booking='https://whzhcgyy.wh.sdu.edu.cn';
interface Service {label:string; url:string; places:string[]; keywords?:string[]}
const services:Service[]=[
  {label:'威海图书馆',url:'https://lib.wh.sdu.edu.cn/',places:library},
  {label:'图书馆座位预约',url:'https://libseat.sdu.edu.cn/',places:library,keywords:['自习','占座','选座','约座']},
  {label:'场馆在线预约',url:booking,places:sports.slice(0,3),keywords:['场馆预约','预约二维码','约球','订场','订球场']},
  {label:'场馆通知',url:'https://tyb.wh.sdu.edu.cn/cgzx.htm',places:sports},
  {label:'各学院官网',url:'https://www.wh.sdu.edu.cn/jxyb.htm',places:schools},
  {label:'校区管理服务',url:'https://www.wh.sdu.edu.cn/glfw.htm',places:['b-w286742670','b-w288426855','b-w287735452','parcel-station']},
  {label:'山大服务大厅',url:'https://ehall.sdu.edu.cn/',places:['b-w286742670','b-w288426855','b-w286742527','b-w286743242']},
];
const keywords:Record<string,string[]>={
  'b-w970258574':['网红自习室','观海自习室','看海自习室','网红看海自习室'],
  'b-w286742670':['大活','学生活动中心'],
  'parcel-station':['取件','寄件','取快递'],
  'campus-gate':['南门'],
  'b-w287735452':['看病','医务室'],
  'wenxin-lake':['黑天鹅','鹅屋','西湖'],
};
const servicesFor=(place:Place)=>services.filter(s=>s.places.includes(place.id));
export function matchesService(place:Place,term:string) {
  const tags=keywords[place.id] ?? [];
  return tags.some(t=>t.includes(term)) || (!!place.name?.includes('餐厅') && ['食堂','吃饭','就餐',place.name.replace('餐厅','食堂')].some(t=>t.includes(term))) ||
    servicesFor(place).some(s=>[s.label,...s.keywords ?? []].some(t=>t.includes(term)));
}
function appendService(container:HTMLElement,service:Service) {
  if(service.url===booking) {
    const button=actionButton('场馆预约二维码',()=>{
      document.querySelector<HTMLDialogElement>('#venue-qr-dialog')!.showModal();
    });
    button.setAttribute('aria-haspopup','dialog');
    container.append(button);
  }
  container.append(externalLink(service.label,service.url));
}
export function renderDirectory(container:HTMLElement) {
  document.querySelector<HTMLAnchorElement>('#venue-qr-link')!.href=booking;
  for(const s of services) appendService(container,s);
}
export function actionButton(label:string,perform:()=>void) {
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  button.addEventListener('click',perform);
  return button;
}
const replies = [
  '考前抱佛脚是没有用的。',
  '你仿佛听见远处传来「朽木不可雕也，粪土之墙不可杇也」的声音。',
  '孔子似乎点了点头。温故而知新，可以为师矣。',
];

export function externalLink(label: string, url: string) {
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
  for (const s of servicesFor(place)) appendService(container,s);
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

export function bindExternalLinks() {
  const dialog=document.querySelector<HTMLDialogElement>('#external-dialog')!;
  const confirm=dialog.querySelector<HTMLButtonElement>('#external-confirm')!;
  function check(event:MouseEvent) {
    if (event.type==='auxclick' && event.button!==1) return;
    const link=event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || !/^https?:$/.test(link.protocol) || link.origin===location.origin) return;
    event.preventDefault();
    event.stopPropagation();
    const url=link.href;
    dialog.querySelector('#external-site')!.textContent=link.textContent?.trim()===url ? link.host : link.textContent?.trim() || link.host;
    dialog.querySelector('#external-url')!.textContent=url;
    confirm.onclick=()=>{
      dialog.close();
      window.open(url,'_blank','noopener,noreferrer');
    };
    dialog.showModal();
  }
  document.addEventListener('click',check,true);
  document.addEventListener('auxclick',check,true);
}
