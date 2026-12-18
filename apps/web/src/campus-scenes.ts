import type {CampusScene,Point} from '../../../packages/contracts/scene';

export interface Shot {from:Point; lift:number; aim:number; fov?:number}
type Clue=({id:string}|{point:Point; name:string}) & Shot & {hint:string};

// Campus coordinates are metres east/north. Match drawClue's horizontal
// look vector, including aerial shots, without using the player's camera.
export function shotBearing(from:Point,toward:Point) {
  return (Math.atan2(toward[0]-from[0],toward[1]-from[1])*180/Math.PI+360)%360;
}

export interface CameraGuess {from:Point; bearing:number}

export function scoreShot(guess:CameraGuess,answer:CameraGuess) {
  const metres=Math.hypot(guess.from[0]-answer.from[0],guess.from[1]-answer.from[1]);
  const degrees=Math.abs((guess.bearing-answer.bearing+540)%360-180);
  // Allow for finger placement and compass rounding. Facing the wrong
  // half of the compass earns no direction points.
  const position=Math.round(600*Math.max(0,1-Math.max(0,metres-5)/300)**2);
  const direction=Math.round(400*Math.max(0,1-Math.max(0,degrees-4)/86));
  return {metres,degrees,position,direction,points:position+direction};
}

// The subject determines the aim. Only the camera position and bearing are scored.
export const clues:Clue[]=[
  {id:'b-w286743242',from:[321,-292],lift:67,aim:21,fov:40,hint:'看广场上的拼花和旗杆，弧形的两翼环抱着广场。'},
  {id:'hang-sculpture',from:[185,-317],lift:4,aim:5,hint:'沿着校园中轴，寻找一片扬起的帆。'},
  {id:'confucius-statue',from:[368.3,-38.5],lift:2.7,aim:3.1,fov:38,hint:'有人考前来这里抱佛脚。'},
  {id:'campus-gate',from:[204,-709],lift:16,aim:6,fov:43,hint:'从这里走进校园，会经过两片湖水。'},
  {id:'athletics-track',from:[115,147],lift:104,aim:0,fov:54,hint:'山坡下，彩色看台围着红色跑道。'},
  {point:[62.2,93.15],name:'田径场东门路牌',from:[65.75,89.58],lift:2.48,aim:3.21,hint:'路牌身后，松林与看台相接。'},
  {point:[371,65.3],name:'文学楼北侧林间步道',from:[371,80],lift:6.8,aim:1.3,hint:'教学楼背后，两排石板路在林下交会。'},
  {id:'zhixing-hall',from:[251,-559],lift:12,aim:23,fov:39,hint:'隔水看双塔，找岸上正对湖心的门厅。'},
  {id:'b-w970258575',from:[373,-584],lift:66,aim:59,fov:35,hint:'红色校名高悬在西墙上，楼下是去内院的通道。'},
  {id:'motto-stone',from:[199,-472],lift:2.4,aim:2.3,fov:32,hint:'双湖与草坪之间，校训刻在长石上。'},
  {point:[-1,-47],name:'田径场南侧球场',from:[43,-10],lift:94,aim:0,fov:43,hint:'围网一侧是弧形跑道，另一侧是成排的球网。'},
  {point:[192.7,-137],name:'主楼广场星形拼花',from:[219,-121],lift:30,aim:0,fov:56,hint:'留意旗杆和花坛在拼花的哪一边。'},
  {id:'b-w431877037',from:[-230,420],lift:69,aim:11,fov:34,hint:'两座观测站中，离校园西侧更近的一座。'},
  {id:'b-w970258574',from:[380,-441],lift:68,aim:48,fov:52,hint:'寻找西北角两面都能看风景的高楼。'},
  {point:[65.1,-65.35],name:'智慧之星',from:[71,-70],lift:2.8,aim:3.2,hint:'路口的三个伙伴，各向一方。'},
  {point:[-114,-184.96],name:'学 1 东侧天桥',from:[-97,-193],lift:4,aim:5.8,hint:'从宿舍区穿过桥下，人也能从头顶走过。'},
  {point:[78.85,-553.4],name:'文心湖西湖鹅屋',from:[92,-566],lift:3,aim:1,fov:36,hint:'木桥旁的小屋，住客有一身黑羽。'},
  {id:'east-sports-ground',from:[484,-452],lift:96,aim:0,fov:52,hint:'沿着东边的围网走，几种球场从南排到北。'},
];

// One permutation per cycle, dealt in threes. Preserve its tail so the
// boundary check only needs to regenerate one earlier permutation.
export function dailyClues<T>(pool:T[],day:number) {
  const size=pool.length, days=Math.max(1,Math.floor(size/3));
  const cycle=Math.floor(day/days), start=(day-cycle*days)*3;
  function shuffled(seed:number) {
    const deck=pool.slice();
    seed=Math.imul(seed,0x9e3779b1);
    for(let i=deck.length-1;i>0;i--) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=Math.floor(seed/4294967296*(i+1));
      [deck[i],deck[j]]=[deck[j],deck[i]];
    }
    return deck;
  }
  const deck=shuffled(cycle);
  if(days>=3 && start<6) {
    const previous=shuffled(cycle-1).slice(3*days-3,3*days);
    for(let i=0;i<3;i++) if(previous.includes(deck[i])) {
      const j=deck.findIndex((c,k)=>k>=3 && k<6 && !previous.includes(c));
      [deck[i],deck[j]]=[deck[j],deck[i]];
    }
  }
  return deck.slice(start,start+3);
}

export interface CollectionEntry extends Shot {
  id:string; name:string; story:string; at:Point; radius:number; focus?:Point; alternatives?:Point[];
}

export function collection(scene:CampusScene) {
  const fixtures=scene.fixtures ?? [];
  const covers=fixtures.filter(f=>f.kind==='inspection-cover' && f.inscription==='威海大学').map(f=>f.at);
  const entries:(Omit<CollectionEntry,'at'> & {at?:Point})[]=[
    {id:'swan',name:'黑天鹅与鹅屋',at:scene.site?.swanHouse?.at,radius:22,
      from:[89,-565],lift:3.1,aim:.4,fov:43,story:'西湖的水上小屋旁，几只黑天鹅各自绕着小圈游。多站一会儿，看看谁会先游到木桥边。'},
    {id:'iron',name:'威海大学井盖',at:covers[0],alternatives:covers,radius:5,
      from:[291.95,-66.69],lift:2.4,aim:1,story:'低头看，铸铁的纹路之间藏着「威海大学」四个字。来来往往的脚步从这里经过，很少有人会停下来读它。'},
    {id:'frog',name:'窗里的奶蛙',at:[-138,-306],radius:9,focus:[-138.19,-302.91],
      from:[-137.8,-305.9],lift:2.72,aim:3.08,fov:35,story:'学 7 一楼的窗台上，黄色的奶蛙探出头来。换个角度就能看清，玻璃后面其实是一块薄薄的立牌。'},
    {id:'sail',name:'雕塑《航》',at:fixtures.find(f=>f.kind==='hang')?.at,radius:13,
      from:[196,-325],lift:3.1,aim:6.2,fov:35,story:'沿中轴向北望，红色的曲面在主楼前交错，像一张迎风展开的帆。绕到侧面，几道弧线之间又露出一线天光。'},
    {id:'confucius',name:'孔子像',at:fixtures.find(f=>f.landmarkId==='confucius-statue')?.at,radius:8,
      from:[371.5,-36.6],lift:3.1,aim:3.3,fov:44,story:'文学楼前，孔子立在两排树之间。临考前来「抱佛脚」的同学，在雕像旁按下交互键，还能听到一句回应。'},
    // https://www.media.sdu.edu.cn/info/1002/36129.htm
    {id:'pan',name:'潘承洞先生像',at:fixtures.find(f=>f.kind==='figure' && Math.hypot(f.at[0]-450.65,f.at[1]+545.9)<3)?.at,radius:8,
      from:[445.2,-544.8],lift:2.66,aim:2.38,fov:35,story:'含光楼北面的院子里，站着数学家、山大老校长潘承洞先生。1984 年，他着手筹建山东大学威海分校，从选址到第一期建设都倾注了心血。'},
    {id:'wisdom',name:'智慧之星',at:fixtures.find(f=>f.kind==='wisdom-star')?.at,radius:9,
      from:[71,-70],lift:2.88,aim:3.19,fov:48,story:'三个不同颜色的小人背靠背站着，彼此相隔 120 度，每个人头顶都有一颗星。沿路口走一圈，看看三种颜色怎样轮流来到面前。'},
    {id:'snake',name:'有蛇出没',at:fixtures.find(f=>f.inscription?.includes('有蛇出没'))?.at,radius:8,
      from:[70.6,158],lift:2.42,aim:1.97,fov:47,story:'田径场外，路旁的小红牌提醒路人「有蛇出没，注意安全」。你找到了牌子，至于蛇，还是让它藏在草里吧。'},
  ];
  return entries.filter((e):e is CollectionEntry=>!!e.at);
}
