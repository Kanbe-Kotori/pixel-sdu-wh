import type {CampusMap} from './map';
import type {CollectionEntry} from './campus-scenes';
import {actionButton} from './place-actions';

// Hand-drawn silhouettes keep names and coordinates out of locked cards.
const silhouettes:Record<string,[string,string]>={
  swan:['静下来，等它游回来。','M9 62Q25 60 32 51Q46 43 63 56C76 67 78 54 68 41C58 28 67 13 79 16L94 26L79 25C67 24 72 33 76 39C98 74 65 83 37 77Q18 75 9 62ZM17 84H74V87H17Z'],
  iron:['有些字，要低下头才看得见。','M8 50A42 34 0 1 0 92 50A42 34 0 1 0 8 50M14 50A36 28 0 1 0 86 50A36 28 0 1 0 14 50M17 50A33 25 0 1 0 83 50A33 25 0 1 0 17 50M39 50A11 9 0 1 0 61 50A11 9 0 1 0 39 50M42 50A8 6 0 1 0 58 50A8 6 0 1 0 42 50'],
  frog:['隔着一层玻璃，它也在看你。','M24 27Q24 11 42 10Q55 9 61 19Q69 35 77 49Q90 76 76 87H25Q10 66 24 50Q36 37 24 27M34 21A4 4 0 1 0 42 21A4 4 0 1 0 34 21M14 87H84V91H14Z'],
  sail:['没有水的地方也能扬帆。','M15 87H85V94H15ZM38 86C-6 58 38 27 77 5C58 22 10 58 51 78L69 86ZM45 74C66 62 64 45 34 18C85 47 82 72 57 80ZM75 45Q94 60 68 77Q81 61 75 45Z'],
  confucius:['临考前，他总会多几位访客。','M38 20L40 13H46V7H54V13H60L63 21L60 31L70 37L82 63L70 69L66 61L69 82H31L35 61L27 69L18 63L30 37L40 31ZM23 83H77V93H23Z'],
  pan:['他来时，这里还没有第一间教室。','M39 16Q39 4 51 5Q64 5 62 16L59 25L73 32L76 59L67 64L65 42L62 62L65 87H54L50 65L45 87H33L36 59L34 43L31 66L24 61L28 33L42 25ZM23 87H77V92H23Z'],
  wisdom:['各有朝向，也有同伴。','M50 4L54 15L66 15L56 23L60 34L50 27L40 34L44 23L34 15H46ZM16 20L20 29H30L22 36L25 45L16 39L8 45L11 36L3 29H13ZM84 20L88 29H98L90 36L93 45L84 39L76 45L79 36L71 29H81ZM14 51L37 60L29 40L39 38L50 50L61 38L71 40L63 60L86 51L73 76H27ZM22 78H78V89H22Z'],
  snake:['沿着林子走，留心路边的提醒。','M9 21H91V65H81V89H75V65H25V89H19V65H9ZM47 30L49 46H53L55 30ZM48 50H54V56H48Z'],
};

export function albumGrid(map:CampusMap,entries:CollectionEntry[],found:Set<string>,page:number,
  flip:(page:number)=>void,open:(entry:CollectionEntry)=>void) {
  const size=4, pages=Math.ceil(entries.length/size);
  const root=document.createElement('div'),grid=document.createElement('div');
  grid.className='album-grid';
  const note=document.createElement('p');
  note.className='album-note';
  note.setAttribute('role','status');
  note.textContent='点剪影看线索，点照片读故事。';
  entries.slice(page*size,page*size+size).forEach((e,i)=>{
    const number=String(page*size+i+1).padStart(2,'0'),owned=found.has(e.id);
    const [hint,path]=silhouettes[e.id];
    const card=actionButton('',()=>{
      if(owned) {open(e); return;}
      grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      card.setAttribute('aria-pressed','true');
      note.textContent=number+'　'+hint;
    });
    card.className='album-card';
    card.dataset.found=String(owned);
    if(owned) {
      const photo=document.createElement('canvas');
      photo.width=480; photo.height=360;
      map.drawClue(photo,e.from,e.focus ?? e.at,e.lift,e.aim,e.fov);
      card.append(photo);
    } else {
      card.setAttribute('aria-pressed','false');
      const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
      icon.setAttribute('viewBox','0 0 100 100');
      icon.setAttribute('aria-hidden','true');
      const shape=document.createElementNS(icon.namespaceURI,'path');
      shape.setAttribute('fill-rule','evenodd');
      shape.setAttribute('d',path);
      icon.append(shape);
      card.append(icon);
    }
    const caption=document.createElement('span');
    caption.textContent=number+'　'+(owned?e.name:'未发现');
    card.append(caption);
    grid.append(card);
  });
  const pagination=document.createElement('div');
  pagination.className='album-pages';
  const previous=actionButton('上一页',()=>flip(page-1)),next=actionButton('下一页',()=>flip(page+1));
  previous.disabled=page===0;
  next.disabled=page===pages-1;
  pagination.append(previous,(page+1)+' / '+pages,next);
  root.append(grid,note,pagination);
  return root;
}
