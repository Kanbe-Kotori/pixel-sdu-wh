import {Group, CanvasTexture, Color, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, SRGBColorSpace} from 'three';
import {boxRing, modelScale, type CampusFixture, type CampusSign} from '../../../packages/contracts/architecture';
import {groundHeight, insideRing, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {MeshBuilder, color, interpolate, vertex, type Vertex} from './mesh';
import {avatarParts} from './avatar';
import {makeMinimap} from './minimap';
import {inscribedCover} from './inspection-cover';
import {groundPainter, stroke} from './ground-painter';
import {createPavedElevation} from '../../../packages/contracts/site';
import sduSign from './media/sdu-sign.png?inline';

function fixture(mesh: MeshBuilder, scene: CampusScene, prop: CampusFixture, elevation:ReturnType<typeof createPavedElevation>) {
  const [x,y] = prop.at;
  const axisMonument = scene.streets && (prop.landmarkId === 'hang-sculpture' || prop.landmarkId === 'motto-stone');
  const floor = scene.site?.terraces.find(({outline}) => insideRing(prop.at,outline))?.height;
  const base=prop.floor ?? elevation(prop.at,axisMonument || prop.kind==='pergola' ? .99 : .12,prop.rise)
    - (floor!==undefined && prop.kind==='flagpole' ? .82 : 0);
  const angle = (prop.bearing ?? 0)*Math.PI/180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const w = prop.width/2, d = prop.depth/2, h = prop.height;
  const at = (u: number,v: number,z: number): Vertex => vertex([x+u*c-v*s,y+u*s+v*c],base+z);
  function block(left: number, right: number, bottom: number, top: number, front: number, back: number, tint: Color) {
    const ring = [[left,front],[right,front],[right,back],[left,back]];
    const [a,b,c,d] = ring.map(([u,v]) => at(u,v,top));
    mesh.quad(a,b,c,d,tint.clone().multiplyScalar(1.12));
    for (let i = 0; i < ring.length; i++) {
      const [u,v] = ring[i], [U,V] = ring[(i+1)%ring.length];
      mesh.quad(at(u,v,bottom),at(U,V,bottom),at(U,V,top),at(u,v,top),tint.clone().multiplyScalar(0.92 - i*0.055));
    }
  }
  const tint = prop.tint ? new Color(prop.tint) : color(0xb8a594);
  if (prop.kind === 'stone-book') {
    const stone=color(0xb1aaa0), lettering=color(0xa04f45);
    block(-w,w,0,h*.11,-d,d,stone);
    for(const side of [-1,1]) {
      const page=(u:number,z:number,offset=0) => at(side*u*w,-d*(.84-.57*z-.22*u)-offset,h*z);
      mesh.quad(page(0,.1),page(1,.1),page(1,.85),page(0,.98),stone.clone().multiplyScalar(side>0 ? 1.05 : .92));
      mesh.quad(page(1,.1),at(side*w,d,.12*h),at(side*w,d,.88*h),page(1,.85),color(0x817e75));
      mesh.quad(page(0,.98),page(1,.85),at(side*w,d,.88*h),at(0,d,h),color(0xc3beb2));
      for(let i=0;i<4;i++) {
        const z=.24+i*.15;
        mesh.quad(page(.40,z,.012),page(.61,z,.012),page(.61,z+.07,.012),page(.40,z+.09,.012),lettering);
      }
    }
    return;
  }
  if(prop.kind==='stone-disc' || prop.kind==='lifebuoy') {
    const buoy=prop.kind==='lifebuoy', z=buoy ? h*.61 : h*.69, radius=buoy ? w : h*.31;
    if(!buoy) {
      block(-w*.7,w*.7,0,h*.34,-d*.79,d*.79,tint);
      block(-w,w,h*.34,h*.39,-d,d,color(0xc8bfb0));
    }
    const rim=(i:number,r:number,v:number) => at(radius*r*Math.cos(i*Math.PI/8),v,z+radius*r*Math.sin(i*Math.PI/8));
    const depth=buoy ? d : d*.39;
    for(let i=0;i<16;i++) {
      const tone=buoy ? color(i%4===0 ? 0xe3dcc2 : 0xd66c41) : color(0xd0c9b9);
      const inner=buoy ? .59 : 0;
      for(const face of [-depth,depth]) mesh.quad(rim(i,1,face),rim(i+1,1,face),rim(i+1,inner,face),rim(i,inner,face),tone);
      mesh.quad(rim(i,1,-depth),rim(i+1,1,-depth),rim(i+1,1,depth),rim(i,1,depth),tone.clone().multiplyScalar(.81));
    }
    return;
  }
  if(prop.kind==='bamboo') {
    for(let i=0;i<9;i++) {
      const a=i*2.4, u=w*Math.cos(a)*.78, v=d*Math.sin(a)*.72, z=h*(.74+.03*i);
      block(u-.038,u+.038,-.12,z,v-.038,v+.038,color(i%2 ? 0x888747 : 0xa99c5f));
      for(let j=0;j<5;j++) {
        const angle=a+j*2.34, x=Math.cos(angle), y=Math.sin(angle), start=z*(.54+j*.11);
        const leaf=color([0x54764a,0x699347,0x7ba454][(i+j)%3]);
        const mid=at(u+x*.47,v+y*.47,start+.39);
        const tip=at(u+x*.92,v+y*.92,start+.26);
        for(const k of [-1,1]) {
          const flank=at(u+.52*x+k*.29*y,v+.52*y-k*.29*x,start+.21);
          mesh.triangle(at(u,v,start),flank,mid,leaf);
          mesh.triangle(mid,flank,tip,leaf);
        }
      }
    }
    return;
  }
  if(prop.kind==='condenser') {
    block(-w,w,0,h,-d,d,color(0xbec6c3));
    for(let z=.16;z<h-.13;z+=.14) block(-w+.08,w-.08,z,z+.072,-d-.024,-d,color(0x566067));
    // Twin fans on the narrow roof. Keep the grille raised above the casing.
    const radius=Math.min(w*.455,d*.81);
    for(const mid of [-w*.5,w*.5]) {
      const ring=(k:number,r:number,z:number)=>at(mid+radius*r*Math.cos(k*Math.PI/6),
        radius*r*Math.sin(k*Math.PI/6),h+z);
      for(let k=0;k<12;k++) {
        mesh.quad(ring(k,1,.01),ring(k+1,1,.01),ring(k+1,.96,.115),ring(k,.96,.115),color(0x363b3c));
        mesh.triangle(at(mid,0,h+.115),ring(k,.96,.115),ring(k+1,.96,.115),color(0x4c5150));
        mesh.quad(ring(k,.21,.124),ring(k,.94,.124),ring(k+.11,.94,.124),ring(k+.32,.21,.124),color(0x262a2a));
        mesh.triangle(at(mid,0,h+.142),ring(k,.22,.125),ring(k+1,.22,.125),color(0xadb1ab));
      }
    }
    return;
  }
  if(prop.kind==='speed-board') {
    block(-.075,.075,0,h,-.08,.08,color(0x878b84));
    block(-w,w,h-.82,h,-d,d,color(0x353939));
    return lettering('– –  km/h',d+.013,h-.41,[w*1.82,.44]);
  }
  if(prop.kind==='silver-bud' || prop.kind==='silver-ribbon') {
    const bud=prop.kind==='silver-bud', pedestal=bud ? .38 : .33;
    block(-w*.72,w*.72,0,h*pedestal,-d*.78,d*.78,prop.tint ? tint : color(bud ? 0xa19a8a : 0x88735e));
    if(bud) for(let i=0;i<8;i++) {
      const equator=(j:number)=>at(w*.32*Math.cos(j*Math.PI/4),d*.36*Math.sin(j*Math.PI/4),h*.72);
      mesh.triangle(equator(i),equator(i+1),at(0,0,h*.87),color(0xc5c5b7));
      mesh.triangle(equator(i+1),equator(i),at(0,0,h*.58),color(0x90958a));
    }
    for(let ribbon=0;ribbon<(bud ? 3 : 2);ribbon++) {
      const knot=(i:number,r:number,front:number) => {
        const t=i*Math.PI/10, sin=Math.sin(t),cos=Math.cos(t);
        if(bud) {
          const angle=ribbon*Math.PI/3+.22;
          return at(w*r*cos*Math.cos(angle)+w*.22*sin,d*r*cos*Math.sin(angle)+front,h*(.66+.27*r*sin));
        }
        const tall=ribbon===0;
        return at(w*r*(cos*(tall ? .48 : .63)+sin*(tall ? .54 : -.26)),front+d*ribbon*.21,
          h*((tall ? .66 : .46)+r*(tall ? .33 : .15)*sin));
      };
      for(let i=0;i<20;i++) {
        const silver=color((bud ? [0xb4b8ad,0xd2d3c5,0x9caaa5,0x899692] : [0xcab88a,0xd3c89d,0xaa996b,0x978455])[Math.floor(i/5)]);
        for(const f of [-.06,.06]) mesh.quad(knot(i,1,f),knot(i+1,1,f),knot(i+1,.71,f),knot(i,.71,f),silver);
        mesh.quad(knot(i,1,-.06),knot(i+1,1,-.06),knot(i+1,1,.06),knot(i,1,.06),silver);
      }
    }
    return;
  }
  if(prop.kind==='vending-pair') {
    for(const side of [-1,1]) {
      const mid=w*.50*side;
      block(mid-.49*w,mid+.49*w,0,h,-d,d,color(0xaaaead));
      block(mid-.42*w,mid+.20*w,h*.22,h*.92,-d-.024,-d,color(0xcddbd6));
      for(let row=0;row<5;row++) for(let col=0;col<5;col++) {
        const u=mid+(-.36+col*.113)*w,z=h*(.26+row*.132);
        block(u,u+w*.07,z,z+h*.078,-d-.034,-d-.025,color([0xbd6654,0x678782,0xc6a257,0x6a82a0][(row*2+col)%4]));
      }
      block(mid+.26*w,mid+.42*w,h*.49,h*.64,-d-.035,-d,color(0x485653));
      block(mid-.37*w,mid+.19*w,h*.07,h*.16,-d-.035,-d,color(0x53615f));
    }
    return;
  }
  if (prop.kind === 'louvered-screen') {
    const frame=color(0x404a50), slat=color(0x626968);
    block(-w,w,-.28,.57,-d,d,color(0x948b79));
    for (const side of [-1,1]) {
      for (const v of [-d,0,d]) block(side*w-.055,side*w+.055,.57,h,v-.055,v+.055,frame);
      for (let i=0;i<13;i++) {
        const z=.61+(h-.7)*i/13;
        block(side*w-.045,side*w+.045,z,z+.078,-d,d,slat);
        block(-w,w,z,z+.078,side*d-.045,side*d+.045,slat);
      }
    }
    block(-w-.08,w+.08,h-.12,h,-d-.08,d+.08,frame);
    return;
  }
  if (prop.kind === 'stair-shelter') {
    const steel=color(0x454e4d), concrete=color(0xbcb6a2), vent=color(0x777f79);
    for (let i=0;i<3;i++) {
      block(-.36*w,w,0,.16*(i+1),-d+i*.29,-d+(i+1)*.29,concrete);
    }
    block(-.36*w,w,0,.48,-d+.87,d,concrete);
    block(-w,-.36*w,0,h*.68,-d+.64,d,concrete);
    for (let i=0;i<7;i++) block(-.93*w,-.43*w,h*(.23+i*.053),h*(.26+i*.053),-d+.61,-d+.64,vent);
    for (const u of [-.34*w,.94*w]) for (const v of [-d+.88,d-.12])
      block(u-.055,u+.055,.48,h,v-.055,v+.055,steel);
    for (const u of [-.4*w,.96*w]) block(u-.08,u+.08,h-.18,h,-d+.63,d,steel);
    for (let i=0;i<=12;i++) {
      const v=-d+.68+(d*2-.74)*i/12;
      block(-.43*w,w,h-.07,h+.075,v-.062,v+.062,steel);
    }
    return;
  }
  if (prop.kind === 'cycle-charge-shelter' || prop.kind === 'loading-canopy') {
    const steel = color(0xa0a5a2), roof = color(0xc4c8c3), sockets = color(0x535d5b);
    const roofEdge = (u:number,v:number) => at(u,v,h-.18*v/d);
    mesh.quad(roofEdge(-w,-d),roofEdge(w,-d),roofEdge(w,d),roofEdge(-w,d),roof);
    block(-w,w,h-.22,h-.15,d-.08,d,steel);
    block(-w,w,h+.11,h+.18,-d,-d+.08,steel);
    for (const u of [-w+.28,0,w-.28]) {
      block(u-.055,u+.055,0,h-.11,d-.26,d-.15,steel);
      mesh.quad(at(u-.045,d-.21,h-.59),at(u+.045,d-.21,h-.59),
        roofEdge(u+.045,-d+.35),roofEdge(u-.045,-d+.35),steel);
    }
    if (prop.kind === 'loading-canopy') {
      for (const u of [-w+.28,w-.28]) block(u-.065,u+.065,0,h+.12,-d+.12,-d+.25,steel);
      block(-w*.74,-w*.32,0,.85,-d*.2,d*.65,color(0x527465));
      block(-w*.25,w*.34,0,1.08,-d*.22,d*.72,color(0xa4524b));
      return;
    }
    block(-w+.24,w-.24,.97,1.04,d-.36,d-.20,steel);
    for (let u=-w+.68;u<w-.39;u+=.97) {
      block(u-.11,u+.11,.88,1.09,d-.43,d-.31,sockets);
    }
    return;
  }
  if(prop.kind==='cycle-rails') {
    const steel=color(0xb4c2bd);
    for(let i=0;i<5;i++) {
      const u=w*(i/2-1);
      for(const v of [-d,d]) block(u-.034,u+.034,0,h-.06,v-.036,v+.036,steel);
      block(u-.038,u+.038,h-.08,h,-d,d,steel);
    }
    return;
  }
  if(prop.kind==='vine-arch') {
    const timber=color(0x605446);
    for(const u of [-w,w]) block(u-.11,u+.11,0,h-.11,-d,d,timber);
    block(-w-.18,w+.18,h-.24,h,-d,d,timber);
    for(let i=0;i<11;i++) {
      const u=w*(i/5-1);
      block(u-.17,u+.21,h-.30-(i%3)*.10,h+.04,-d-.055,d+.05,color(i%2 ? 0x695e46 : 0x706449));
    }
    return;
  }
  if(prop.kind==='inspection-cover') {
    if (prop.inscription) return inscribedCover(scene,prop,base);
    const polar=(i:number,r:number,z:number)=>at(w*r*Math.cos(i*Math.PI/6),d*r*Math.sin(i*Math.PI/6),z);
    for(let i=0;i<12;i++) {
      mesh.quad(polar(i,1,h),polar(i+1,1,h),polar(i+1,.81,h),polar(i,.81,h),tint);
      mesh.triangle(at(0,0,h+.004),polar(i,.81,h+.004),polar(i+1,.81,h+.004),color(0x535751));
    }
    return;
  }
  if (prop.kind === 'stone-bollard' || prop.kind === 'steel-bollard' || prop.kind === 'garden-lamp') {
    // Short rings form turned granite and the frosted bowl of a pedestrian lamp.
    function ring(z: number, radius: number, nextZ: number, nextRadius: number, tone: Color) {
      const point = (i: number, r: number, level: number) =>
        at(Math.cos(i*Math.PI/4)*w*r,Math.sin(i*Math.PI/4)*d*r,level*h);
      for (let i=0;i<8;i++) {
        mesh.quad(point(i,radius,z),point(i+1,radius,z),point(i+1,nextRadius,nextZ),point(i,nextRadius,nextZ),
          tone.clone().multiplyScalar(.84+.14*Math.cos(i*Math.PI/4)));
      }
    }
    if (prop.kind === 'steel-bollard') {
      ring(0,1,.09,1,color(0x364048));
      ring(.09,.81,.93,.81,color(0x646f71));
      ring(.93,.81,1,.75,color(0x89918b));
      ring(1,.75,1,0,color(0xa8aba2));
    } else if (prop.kind === 'stone-bollard') {
      ring(0,.82,.12,.82,tint);
      ring(.12,.56,.51,1,tint);
      ring(.51,1,.84,.81,tint);
      ring(.84,.81,1,.04,tint);
    } else {
      const iron = color(0x465454);
      ring(0,.33,.08,.25,iron);
      ring(.08,.21,.85,.15,iron);
      ring(.85,.16,.96,1,color(0xe7dfbe));
      ring(.96,1,1,.13,iron);
    }
    return;
  }
  if (prop.kind === 'sit-up-bench') {
    // Curved front legs, inclined steel board and two short foot rests.
    const tube = tint.clone().multiplyScalar(.68), edge=tint.clone().multiplyScalar(.83);
    const z=(u:number)=>h*(.84+.16*u/w);
    const board=(v:number,V:number,offset:number,thickness:number,tone:Color)=>{
      const corners=[[-w,v],[w,v],[w,V],[-w,V]];
      const face=(i:number,rise:number)=>at(corners[i][0],corners[i][1],z(corners[i][0])+offset+rise);
      mesh.quad(face(0,0),face(1,0),face(2,0),face(3,0),tone);
      for (let i=0;i<4;i++) {
        const j=(i+1)%4;
        mesh.quad(face(i,-thickness),face(j,-thickness),face(j,0),face(i,0),edge);
      }
    };
    board(-d,d,0,.065,tint);
    for (const side of [-1,1]) {
      const v=side*(d-.04);
      board(v-.028,v+.028,.021,.04,edge);
      for (const u of [-w+.12,w-.12]) {
        block(u-.036,u+.036,-.055,z(u)-.04,v-.035,v+.035,tube);
        block(u-.085,u+.085,-.02,.034,v-.06,v+.06,tube);
      }
      block(w-.14,w+.2,h*.52,h*.6,v-.03,v+.03,tube);
    }
    block(w+.13,w+.2,h*.51,h*.61,-d-.07,d+.07,tint);
    return;
  }
  if (prop.kind === 'drying-rack') {
    const steel=color(0x92999a);
    for (const u of [-w,w]) {
      block(u-.038,u+.038,-.11,h,-.04,.04,steel);
      block(u-.06,u+.06,h-.05,h+.04,-.055,.055,color(0xc3c6c2));
    }
    block(-w,w,h-.076,h-.036,-.019,.019,steel);
    return;
  }
  if (prop.kind === 'parallel-bars') {
    const post = prop.tint ? tint : color(0x516d77), bar = color(0xbac5c1);
    for (const v of [-d,d]) {
      for (const u of [-w+.16,w-.16]) {
        block(u-.05,u+.05,-.2,h,v-.05,v+.05,post);
      }
      block(-w,w,h-.034,h+.035,v-.034,v+.034,bar);
    }
    return;
  }
  if (prop.kind === 'fitness-bars') {
    const post = prop.tint ? new Color(prop.tint) : color(0x675276);
    const bar = prop.tint ? color(0xb5c0b4) : color(0xc3aa69);
    for (const u of [-w,0,w]) {
      block(u-.054,u+.054,-.075,h,-.054,.054,post);
      block(u-.073,u+.073,h-.064,h+.012,-.073,.073,bar);
      block(u-.084,u+.084,-.03,.081,-.084,.084,post);
    }
    block(-w,0,h*.78,h*.78+.055,-.035,.035,bar);
    block(0,w,h*.96,h*.96+.055,-.035,.035,bar);
    return;
  }
  if (prop.kind === 'sorting-bins') {
    const binColors = [0x607966,0x526572,0x627960];
    for (let i=0;i<3;i++) {
      const u = (i-1)*w*.68;
      block(u-w*.29,u+w*.29,0,h*.85,-d*.84,d*.84,color(binColors[i]));
      block(u-w*.31,u+w*.31,h*.85,h,-d,d,color(0x3e514c));
      block(u-w*.15,u+w*.15,h*.43,h*.57,-d*.86,-d*.85,color(0xc8c9b8));
    }
    return;
  }
  if (prop.kind === 'notice-case') {
    const frame = prop.tint ? tint : color(0x794c45);
    for (const u of [-.94,0,.94]) block(w*u-.055,w*u+.055,0,h,-.055,.055,frame);
    block(-w,w,h*.27,h*.94,-d*.6,d*.6,frame);
    for (const u of [-.5,.5]) {
      block((u-.46)*w,(u+.46)*w,h*.34,h*.86,-d*.74,-d*.6,color(0xb5aa93));
      for (const offset of [-.27,0,.27]) block((u+offset-.096)*w,(u+offset+.096)*w,
        h*.42,h*.75,-d*.82,-d*.74,color(offset===0 ? 0xb5695a : 0xe2d6ba));
    }
    block(-w-.08,w+.08,h*.94,h,-d,d,frame);
    return;
  }
  if (prop.kind === 'lantern-post') {
    const iron=color(0x454b48);
    block(-w*.65,w*.65,0,.13,-d*.65,d*.65,iron);
    block(-w*.36,w*.36,.13,h-.64,-d*.36,d*.36,iron);
    block(-w,w,h-.64,h-.54,-d,d,iron);
    block(-w*.76,w*.76,h-.54,h-.11,-d*.76,d*.76,color(0xd3d6c4));
    for(const u of [-.9,.9]) for(const v of [-.9,.9])
      block(w*(u-.09),w*(u+.09),h-.55,h-.10,d*(v-.09),d*(v+.09),iron);
    block(-w,w,h-.11,h,-d,d,iron);
    return;
  }
  if (prop.kind === 'streetlight' || prop.kind === 'plaza-light') {
    const silver = color(0xb6b9ae), light = color(0xe3dfc9);
    if (prop.kind === 'plaza-light') {
      block(-.065,.065,0,h-.1,-.065,.065,silver);
      if(prop.floodlights) {
        block(-w,w,h-.32,h-.23,-.07,.07,silver);
        for (const position of [-.7,0,.7]) {
          const u=w*position;
          block(u-.24*w,u+.24*w,h-.24,h+.10,-d,d,color(0x515957));
          block(u-.19*w,u+.19*w,h-.18,h+.04,-d-.02,-d,light);
        }
        return;
      }
      block(-w,w,h-.22,h,-d,d,color(0x565e5c));
      block(-w*.86,w*.86,h-.235,h-.219,-d*.81,d*.81,light);
    } else {
      block(-w,-w+.15,0,h,-.07,.07,silver);
      block(-w-.018,-w+.168,.52,h*.4,-.087,.087,color(0x496a87));
      block(-w,w*.72,h-.11,h,-.063,.063,silver);
      block(w*.38,w,h-.185,h-.05,-d,d,color(0x555f5e));
      block(w*.42,w*.97,h-.21,h-.183,-d*.82,d*.82,light);
      if(prop.lanterns) {
        for(const z of [h*.51,h*.71]) {
          block(-w,-w+.83,z+.48,z+.54,-.05,.05,silver);
          block(-w+.44,-w+.68,z+.25,z+.48,-.035,.035,color(0xad905e));
          block(-w+.35,-w+.77,z-.14,z+.23,-.17,.17,color(0xae4943));
          block(-w+.43,-w+.69,z-.22,z+.29,-.14,.14,color(0xc25344));
          block(-w+.53,-w+.59,z-.34,z-.18,-.05,.05,color(0xc5a353));
        }
      }
    }
    return;
  }
  if (prop.kind === 'plaza-compass') {
    const paint = groundPainter(mesh,scene.terrain);
    const slate = color(0x4d5051), rim = color(0x837e72), granite = color(0xb8b3a7);
    const polar = (radius: number, angle: number): Point => [x + w * radius * Math.cos(angle),y + d * radius * Math.sin(angle)];
    const sector = (a: number,b: number,lo: number,hi: number,rise: number,tone: Color) =>
      paint([polar(lo,a),polar(hi,a),polar(hi,b),polar(lo,b)],rise,tone);
    paint([[x-w*1.11,y-d*1.11],[x+w*1.11,y-d*1.11],[x+w*1.11,y+d*1.11],[x-w*1.11,y+d*1.11]],1.037,color(0xc6c1b4));
    for (const side of [-1,1]) {
      for (let i=-4;i<=4;i++) {
        const inset = i*.249;
        const square = (a: number,b: number) => paint([[a-.19,b-.21],[a+.19,b-.21],[a+.19,b+.21],[a-.19,b+.21]],1.046,rim);
        square(x+w*inset,y+side*d*1.084);
        if (Math.abs(i)<4) square(x+side*w*1.084,y+d*inset);
      }
    }
    const delta = Math.PI / 32;
    for (let i=0;i<64;i++) {
      const a=i*delta, b=a+delta;
      sector(a,b,.951,1,1.11,slate);
      sector(a+.008,b-.008,.966,.985,1.118,rim);
      sector(a,b,.709,.733,1.111,slate);
      sector(a,b,.276,.337,1.112,slate);
      sector(a,b,.075,.275,1.075,granite);
      sector(a,b,0,.071,1.11,slate);
    }
    for (let i=0;i<8;i++) {
      const a = i*Math.PI/4;
      sector(a-.036,a+.036,.315,.728,1.113,slate);
      for (let mark=0;mark<3;mark++) {
        const tick = a + .14 + mark * .195;
        sector(tick-.012,tick+.012,.766,mark===1?.928:.877,1.112,slate);
      }
      const center=polar(.538,a+Math.PI/8);
      const corners = i%2 ? 4 : 12;
      const grate=Array.from({length:corners},(_,j):Point=>{
        const angle = j*2*Math.PI/corners+(i%2 ? Math.PI/4 : 0);
        return [center[0]+.81*Math.cos(angle),center[1]+.81*Math.sin(angle)];
      });
      paint(grate,1.112,slate);
      paint(grate.map(point => interpolate(center,point,.61)),1.117,rim);
      paint(grate.map(point => interpolate(center,point,.43)),1.12,slate);
    }
    for (let i=0;i<12;i++) {
      const a=i*Math.PI/6;
      paint([[x,y],polar(.157,a-.23),polar(.252,a-.115),polar(.268,a),polar(.252,a+.115),polar(.157,a+.23)],1.093,tint);
    }
    return;
  }
  if (prop.kind === 'plaza-star') {
    const mark = (angle:number, radius:number, raise:number) => {
      const point: Point = [x+Math.cos(angle)*w*radius,y+Math.sin(angle)*d*radius];
      return vertex(point,floor === undefined ? groundHeight(scene.terrain,...point)+raise : floor+.021);
    };
    const center=mark(0,0,1.11), gold=color(0xc58b72), red=color(0xad4d48);
    for (let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      const left=mark(a-Math.PI/8,.5,1.11),right=mark(a+Math.PI/8,.5,1.11);
      const outer=mark(a,i%2 ? .92 : 1,1.11);
      const inner=mark(a,.44,1.11);
      mesh.triangle(left,outer,inner,red);
      mesh.triangle(inner,outer,right,tint);
      for (let k=-2;k<2;k++) {
        const from=a+k*Math.PI/16, to=from+Math.PI/16;
        const p=mark(from,.405,1.11),q=mark(to,.405,1.11);
        mesh.triangle(center,p,q,red);
        mesh.triangle(inner,p,q,gold);
        if (k===-2) mesh.triangle(inner,left,p,gold);
        if (k===1) mesh.triangle(inner,q,right,gold);
      }
    }
    return;
  }
  if (prop.kind === 'stone-seat') {
    for (const leg of [-w*.62,w*.62]) block(leg-w*.12,leg+w*.12,0,h*.66,-d*.82,d*.82,tint);
    block(-w,w,h*.65,h,-d,d,tint);
    return;
  }
  if (prop.kind === 'flower-box') {
    const metal=color(0x544438), wood=color(0x935036);
    for (const side of [-1,1]) {
      const mid=side*w*.69;
      block(mid-.09,mid+.09,0,.15,-.8*d,.8*d,metal);
    }
    block(-w,w,.12,.4,-d,d,wood);
    block(-w-.03,w+.03,.36,.45,-d-.04,d+.04,metal);
    block(-d,d,.45,h,-d,d,wood);
    block(-d-.03,d+.03,h-.06,h,-d-.03,d+.03,metal);
    return;
  }
  if (prop.kind === 'bench') {
    const iron = color(0x565851), wood = color(0x765e4e);
    for (const leg of [-w*.66,w*.66]) {
      block(leg-.07,leg+.07,0,h*.48,-d*.68,d*.74,iron);
      block(leg-.06,leg+.06,h*.43,h,-d,-d*.71,iron);
    }
    for (const position of [-.56,-.19,.19,.56]) block(-w,w,h*.47,h*.54,(position-.15)*d,(position+.15)*d,wood);
    for (const rise of [.69,.82,.95]) block(-w,w,(rise-.045)*h,(rise+.04)*h,-d,-d*.75,wood);
    return;
  }
  if (prop.kind === 'pergola') {
    const stem = prop.tint ? new Color(prop.tint) : color(0xb5a793), trellis = color(0x81745f);
    const foliage = [0x62764a,0x73824c,0x778348].map(color);
    for (const side of [-1,1]) {
      const u=side*(w-.18);
      for (const v of [-.92,-.31,.31,.92]) block(u-.13,u+.13,0,h-.15,v*d-.13,v*d+.13,stem);
      block(u-.09,u+.09,h-.26,h-.12,-d,d,trellis);
    }
    for (let i=0;i<13;i++) {
      const v=-d+2*d*i/12;
      block(-w,w,h-.13,h-.015,v-.066,v+.066,trellis);
      if (i%4===3) continue;
      const u=i%3===0 ? -w+.17 : 0;
      block(u-w*.66,u+w*.66,h-.025,h+.08+(i%3)*.07,v-.26,v+.32,foliage[i%3]);
    }
    return;
  }
  if (prop.kind === 'stand-bench') {
    block(-w,w,0,h*.46,-d,d,color(0x786559));
    block(-w,w,h*.46,h,-d*.16,d,color(0x68574c));
    return;
  }
  if (prop.kind === 'stand-canopy') {
    const post=color(0x74797b), cover=color(0xebe6d8);
    // The turquoise fascia spans the retaining wall in front of the stage.
    block(-w,w,-2.87,.14,-d-.58,-d-.48,prop.tint ? tint : color(0x82a8b6));
    for(const z of [-2.85,-1.4,.14]) block(-w,w,z,z+.067,-d-.62,-d-.48,color(0x516b75));
    for(const u of [-w+.05,-w/3,w/3,w-.05])
      block(u-.055,u+.055,-2.86,.17,-d-.64,-d-.48,post);
    for(const side of [-1,1]) {
      const mid=(w+1.1)*side;
      block(mid-.82,mid+.82,-2.99,-.49,-d-.56,-d-.46,color(0x324d59));
      block(mid-.92,mid+.92,-.49,-.3,-d-1.18,-d+.03,color(0xb9bec1));
      block(mid-.041,mid+.041,-2.99,-.49,-d-.58,-d-.55,post);
    }
    block(-w,w,0,h*.66,d*.91,d,color(0x8db7cb));
    block(-w,w,h*.35,h*.38,d*.87,d,color(0x567487));
    block(-w,w,h*.69,h*.76,-d-1.4,-d-1.22,cover);
    for (let i=0;i<=3;i++) {
      const u=w*(2*i/3-1);
      for (const v of [-d+.12,d-.12]) block(u-.075,u+.075,0,h*.79,v-.075,v+.075,post);
      if (i===3) break;
      const end=u+2*w/3, crest=at((u+end)/2,0,h);
      const rim=[at(u,-d-1.4,h*.76),at(end,-d-1.4,h*.76),at(end,d,h*.76),at(u,d,h*.76)];
      for (let edge=0;edge<4;edge++) {
        const a=rim[edge],b=rim[(edge+1)%4];
        mesh.triangle(a,b,crest,cover);
        mesh.triangle(b,a,crest,color(0xb7b5ae));
      }
    }
    return;
  }
  if (prop.kind === 'pavilion') {
    block(-w,w,0,.15,-d,d,color(0x988479));
    block(-w+.16,w-.16,.15,.32,-d+.16,d-.16,tint);
    for (const u of [-w+.44,w-.44]) block(u-.15,u+.15,.72,.84,-d+.4,d-.4,tint);
    for (const u of [-w+.3,w-.3]) for (const v of [-d+.3,d-.3]) {
      block(u-.11,u+.11,.32,h*.76,v-.11,v+.11,tint);
    }
    const roof = color(0x765442), eaves = h*.78;
    block(-w,w,eaves-.16,eaves,-d,d,tint);
    const corners = [at(-w,-d,eaves),at(w,-d,eaves),at(w,d,eaves),at(-w,d,eaves)];
    for (let i=0;i<4;i++) mesh.triangle(corners[i],corners[(i+1)%4],at(0,0,h),roof);
    block(-.1,.1,h-.05,h+.16,-.1,.1,tint);
    return;
  }
  if (prop.kind === 'parcel-lockers') {
    block(-w,w,0,h,-d,d,tint);
    const columns = Math.max(1,Math.round(prop.width/.36));
    const pitch = prop.width/columns;
    for (let column=0;column<columns;column++) {
      const u=-w+pitch*column;
      for (let row=0;row<4;row++) {
        const z=h*(.075+row*.216);
        block(u+.014,u+pitch-.014,z,z+h*.2,-d-.025,-d,prop.tint ? tint.clone().multiplyScalar(row%2 ? 1.37 : 1.14) : color(row%3 ? 0xc2c1b7 : 0x9ea79f));
      }
    }
    return;
  }
  if (prop.kind === 'gate-canopy') {
    const frame=color(0xdddcd2), shade=color(0xa5a69e), cloth=color(0xf6f3df);
    // Two arched lattice girders support the peaked fabric bays.
    const z=(u:number)=>h*.8-1.1*(u/w)**2;
    for (const u of [-w,w]) {
      block(u-.17,u+.17,-.65,h,-.17,.17,frame);
      block(u-.29,u+.29,-.45,.36,-.29,.29,shade);
    }
    for (const v of [-d,d]) {
      const bar=(x:number,y:number,X:number,Y:number,width:number,tint:Color)=>{
        mesh.quad(at(x,v,y),at(X,v,Y),at(X,v,Y+width),at(x,v,y+width),tint);
        mesh.quad(at(x,v,y),at(x,v+.09,y),at(X,v+.09,Y),at(X,v,Y),shade);
      };
      for (let i=0;i<16;i++) {
        const x=w*(i/8-1), next=x+w/8;
        bar(x,z(x),next,z(next),.17,frame);
        bar(x,z(x)-.82,next,z(next)-.82,.1,shade);
        bar(x,z(x)-(i%2?.82:0),next,z(next)-(i%2?0:.82),.09,frame);
        if (i%4===0) block(x-.06,x+.06,z(x)-.86,z(x)+.05,-d,d,shade);
      }
    }
    for (let bay=0;bay<4;bay++) {
      const mid=w*(bay/2-.75), peak=at(mid,0,z(mid)+1.23);
      const ring=[[-1,-1],[0,-1],[1,-1],[1,1],[0,1],[-1,1]].map(([u,v])=>{
        const q=mid+u*w/4;
        return at(q,d*v,z(q)+.14);
      });
      ring.forEach((p,i)=>mesh.triangle(p,ring[(i+1)%ring.length],peak,i%3===2 ? frame : cloth));
    }
    if (prop.inscription) {
      block(-w-.47,-w+.47,.3,4.35,-d-.12,.03,frame);
      const label=lettering(prop.inscription,d+.134,2.34,[.82,3.75],true);
      label.position.x-=w*c;
      label.position.z+=w*s;
      return label;
    }
    return;
  }
  if (prop.kind === 'gate-pier') {
    block(-w,w,0,h*.13,-d,d,color(0xb7b2a9));
    block(-w*.83,w*.83,h*.13,h*.91,-d*.85,d*.85,tint);
    block(-w,w,h*.91,h,-d,d,color(0xc5c0b4));
    return;
  }
  if (prop.kind === 'flagpole') {
    block(-w,w,.82,1.39,-d,d,color(0x9b6358));
    block(-w*.81,w*.81,1.39,1.58,-d*.82,d*.82,color(0xb38170));
    block(-.105,.105,1.58,h,-.105,.105,color(0x687277));
    const red = tint;
    mesh.quad(at(.064,0,h-.24),at(2.65,-.35,h-.34),at(2.65,-.35,h-1.93),at(.064,0,h-1.9),red);
    return;
  }
  if (prop.kind === 'figure' || prop.kind === 'seated-figure') {
    const seated = prop.kind === 'seated-figure';
    const plinth = prop.plinthHeight ?? h*(seated ? .34 : .26);
    block(-w,w,0,plinth,-d,d,color(0x4c504d));
    block(-w*.91,w*.91,plinth,plinth+.055,-d*.91,d*.91,color(0x666863));
    const unit=(h-plinth)/(seated ? 2.12 : 2.56);
    avatarParts.forEach(({size:[a,b,c],center:[x,y,z]},i) => {
      const leg=i===3 || i===4;
      const height=seated && !leg ? y-(i<2 ? .45 : .20) : y;
      const horizontal=seated && leg;
      const shift=horizontal?-.22:z;
      const base=plinth+(height-(horizontal?c:b)/2)*unit;
      const front=(shift-(horizontal?b:c)/2)*unit;
      block((x-a/2)*unit,(x+a/2)*unit,Math.max(plinth,base),base+(horizontal?c:b)*unit,
        front,front+(horizontal?b:c)*unit,tint.clone().multiplyScalar(i===1?.84:i>=3?.90:1));
    });
    return;
  }
  if (prop.kind === 'bleachers') {
    for (let i=0;i<5;i++) {
      const front=-d+2*d*i/5, rise=(i+1)*h/5;
      block(-w,w,0,rise,front,front+2*d/5,color(0xa8a299));
      block(-w*.95,w*.95,rise,rise+.12,front+d*.20,front+d*.33,tint);
    }
    return;
  }
  // Mount lettering on the actual face, including any change in finished grade.
  function lettering(text:string, offset:number, elevation:number, size:Point, vertical=false) {
    return signMesh({at:[x+offset*s,y-offset*c],elevation,size,text,vertical,
      bearing:(prop.bearing ?? 0)+(offset<0 ? 180 : 0),ink:prop.ink ?? '#9a3028'},base);
  }
  if(prop.kind==='direction-post') {
    const arms=new Group();
    // The two lower blades clamp to the round post. The street name caps it.
    for (let i=0;i<10;i++) {
      const pole=(j:number,z:number,r:number)=>at(r*Math.cos(j*Math.PI/5),r*Math.sin(j*Math.PI/5),z);
      for (const [bottom,top,r] of [[0,h-.44,.089],[0,.14,.122],[h-1.41,h-.48,.112]]) {
        const silver=color(0xb5b9ba).multiplyScalar(.94+.19*Math.sin(i*Math.PI/5));
        mesh.quad(pole(i,bottom,r),pole(i+1,bottom,r),pole(i+1,top,r),pole(i,top,r),silver);
      }
    }
    const roads=['Zhiyuan Road','Caihuai Road','Linglong Road'];
    for(const [index,label] of (prop.inscription ?? '').split('\n').entries()) {
      const angle=((prop.bearing ?? 0)-(index===1 ? 90 : 0))*Math.PI/180;
      const dx=Math.cos(angle), dy=Math.sin(angle), side=index===1 ? 1 : -1;
      const z=base+h-.24-index*.48;
      const point=(u:number,d:number,height:number)=>vertex([x+dx*u+dy*d,y+dy*u-dx*d],z+height);
      const mid=index===0 ? 0 : side*(w+.04),a=mid-w,b=mid+w;
      const panel=index ? tint : color(0x623253);
      // Only the free bottom corner of each projecting blade is rounded.
      const outline:Point[]=[[a,.2],[b,.2]];
      if(index===1) outline.push([b,-.06],[b-.04,-.16],[b-.14,-.2]);
      else outline.push([b,-.2]);
      if(index===2) outline.push([a+.14,-.2],[a+.04,-.16],[a,-.06]);
      else outline.push([a,-.2]);
      outline.forEach(([u,v],i)=>{
        const [to,top]=outline[(i+1)%outline.length];
        for(const face of [d,-d]) mesh.triangle(point(mid,face,0),point(u,face,v),point(to,face,top),panel);
        mesh.quad(point(u,d,v),point(to,d,top),point(to,-d,top),point(u,-d,v),panel);
      });
      arms.add(signMesh({text:label,at:[x+dx*mid+dy*(d+.01),y+dy*mid-dx*(d+.01)],
        bearing:angle*180/Math.PI,elevation:z-base,size:[prop.width*.94,.37],ink:'#fff8ea'},base,roads[index]));
    }
    return arms;
  }
  if (prop.kind === 'road-sign') {
    for (const u of [-w*.8,w*.8]) block(u-.035,u+.035,0,h,-.042,.042,color(0x60645c));
    block(-w,w,h*.54,h,-d,d,tint);
    if(prop.inscription) return lettering(prop.inscription,d+.012,h*.77,[w*1.47,h*.29]);
    return;
  }
  if (prop.kind === 'wisdom-star') {
    const granite=color(0x99877c);
    block(-w,w,0,.14,-d,d,granite);
    block(-w*.86,w*.86,.14,.61,-d*.86,d*.86,color(0x865342));
    block(-w*.9,w*.9,.61,.69,-d*.9,d*.9,granite);
    // Work in radial / tangential coordinates. Neighbouring hands and feet
    // share a vertex on the bisector between the two figures.
    const radius=Math.min(w,d)*.78, scale=h-.69;
    for(const [i,tone] of [0xe1a526,0xb73748,0x285ba3].entries()) {
      const a=i*2*Math.PI/3-Math.PI*.64;
      const point=(r:number,t:number,z:number)=>at(radius*(r*Math.cos(a)-t*Math.sin(a)),
        radius*(r*Math.sin(a)+t*Math.cos(a)),.69+scale*z);
      // Cross sections run along a curved cast limb. Width tapers at the joints.
      function casting(sections:number[][],paint:number) {
        const rings=sections.map(([r,t,z,dr,dt,dz])=>Array.from({length:8},(_,k)=>{
          const p=k*Math.PI/4;
          return point(r+dr*Math.cos(p),t+dt*Math.sin(p),z+dz*Math.sin(p));
        }));
        for(let j=1;j<rings.length;j++) for(let k=0;k<8;k++) {
          const u=rings[j-1],v=rings[j],next=(k+1)%8;
          mesh.quad(u[k],u[next],v[next],v[k],color(paint).multiplyScalar(.84+.18*Math.cos(k*Math.PI/4)));
        }
      }
      casting([[.88,0,.4,.13,.18,0],[1,0,.55,.14,.28,0],[1,0,.64,.14,.24,0],
        [.97,0,.71,.08,.09,0],[.93,0,.76,.045,.04,0]],tone);
      for(const sign of [-1,1]) {
        casting([[.5,.866*sign,0,.08,.13,0],[.79,.56*sign,.22,.1,.13,0],
          [.94,.12*sign,.47,.14,.16,0],[1,0,.56,.11,.1,0]],tone);
        casting([[1,0,.59,.14,0,.086],[.89,.4*sign,.56,.14,0,.08],
          [.5,.866*sign,.57,.12,0,.057]],tone);
      }
      // A folded silver star caps each figure, pointing in its own direction.
      const tip=(j:number)=>{
        const angle=j*Math.PI/5, length=j%2 ? .39 : 1;
        const z=length*Math.cos(angle);
        return point(.88-.21*z,.53*length*Math.sin(angle),.82+.18*z);
      };
      for(let j=0;j<10;j++) for(const side of [-1,1]) {
        mesh.triangle(point(.88+side*.17,0,.82),tip(j),tip(j+1),color(j%2 ? 0xb6c6cc : 0xeff4f5));
      }
    }
    return;
  }
  if (prop.kind === 'quotation') {
    const pale = color(0xd7c7af), red = color(0x915a50);
    block(-w,w,0,h*.17,-d,d,color(0xb6a895));
    block(-w,w,h*.17,h*.89,-d*.22,d,color(0x585752));
    block(-w,w,h*.85,h,-d,d,pale);
    block(-w,-w*.89,h*.17,h*.85,-d,d,pale);
    block(w*.89,w,h*.17,h*.85,-d,d,pale);
    block(-w*.89,w*.89,h*.78,h*.86,-d*.83,-d*.2,red);
    block(-w*.85,w*.85,h*.25,h*.78,-d*.79,-d*.28,color(0xad9f8e));
    return;
  }
  if (prop.kind === 'timber-hut') {
    const wall=color(0x79584c), roof=color(0x80564f);
    block(-w,w,-.65,h*.21,-d,d,color(0xdddad0));
    block(-w,w,h*.21,h*.85,-d,d,wall);
    for (const side of [-1,1]) {
      mesh.quad(at(-w-.2,side*(d+.22),h*.84),at(w+.2,side*(d+.22),h*.84),
        at(w+.2,0,h),at(-w-.2,0,h),roof.clone().multiplyScalar(side>0 ? .89 : 1));
      mesh.triangle(at(side*w,-d,h*.85),at(side*w,d,h*.85),at(side*w,0,h),wall);
    }
    return;
  }
  if (prop.kind === 'glass-kiosk' || prop.kind === 'utility-room') {
    const glass = prop.kind === 'glass-kiosk';
    block(-w,w,glass ? 0 : -h*.55,h*.92,-d,d,color(glass ? 0x657e7a : 0xb28d73));
    block(-w*1.05,w*1.05,h*.89,h,-d*1.09,d*1.09,color(0x5d6057));
    if (glass) {
      for (const u of [-w*.66,0,w*.66]) {
        block(u-w*.034,u+w*.034,h*.12,h*.9,-d-.041,-d,color(0x434d49));
      }
      block(-w,w,h*.1,h*.21,-d-.028,-d,color(0x777970));
    }
    return;
  }
  if (prop.kind === 'motto' || prop.kind === 'tablet') {
    block(-w*1.08,w*1.08,0,h*0.15,-d*1.15,d*1.15,color(0x908980));
    block(-w,w,h*0.14,h,-d,d,tint);
    if(!prop.inscription) return;
    const faces=new Group();
    faces.add(lettering(prop.inscription,d+.016,prop.kind==='motto' ? h*.63 : h*.57,[w*1.81,h*.62]));
    if(prop.reverseInscription) faces.add(lettering(prop.reverseInscription,-d-.016,h*.57,[w*1.81,h*.8]));
    return faces;
  }
  if (prop.kind === 'pierced-stone') {
    block(-w,w,0,h*.13,-d,d,color(0x797771));
    if(prop.inscription) {
      // Relief front with three separate ridges and sky between the peaks.
      const rim:Point[]=[[-.68,.13],[.76,.13],[.73,.28],[.9,.36],[.76,.49],[.58,.53],[.45,.49],[.26,.55],[.03,.5],[-.18,.53],[-.39,.49],[-.75,.53],[-.83,.39],[-.61,.29]];
      const point=([u,z]:Point,v:number)=>at(w*u,d*v,z*h);
      for(let i=0;i<rim.length;i++) {
        const a=rim[i],b=rim[(i+1)%rim.length];
        for(const face of [-.72,.72]) mesh.triangle(point(a,face),point(b,face),at(0,d*face,h*.36),tint.clone().multiplyScalar(.83+.04*(i%5)));
        mesh.quad(point(a,-.72),point(b,-.72),point(b,.72),point(a,.72),tint.clone().multiplyScalar(.78));
      }
      for(const [u,peak,lean] of [[-.67,.96,.25],[-.15,1,.21],[.43,.87,-.06]]) {
        const section=(i:number,j:number)=>{
          const t=i*Math.PI/4+j*.45;
          const r=[.27,.156,.258,.153,.078][j]*(1+.21*Math.sin(i*4.62+j*3.43+u*6));
          const center=u+lean*j/4+.11*Math.sin(u*3.1+j*1.74);
          return at(w*(center+r*Math.cos(t)),d*(r*2.45*Math.sin(t)+.06),h*(.43+(peak-.43)*j/4+.027*Math.sin(i*5.2+j)));
        };
        for(let i=0;i<8;i++) {
          for(let j=0;j<4;j++) mesh.quad(section(i,j),section(i+1,j),section(i+1,j+1),section(i,j+1),
            tint.clone().multiplyScalar(.64+.06*((i+3*j)%7)));
          mesh.triangle(section(i,4),section(i+1,4),at(w*(u+lean),0,h*(peak+.01)),tint);
        }
      }
      return lettering(prop.inscription,d*.72+.014,h*.35,[w*1.05,h*.26]);
    }
    // Matching rings form the irregular opening and its recessed stone reveal.
    const outline: Point[] = [[-.90,.13],[.84,.13],[.75,.40],[.96,.65],[.79,.93],[.14,1],[-.70,.96],[-.99,.67]];
    const hole: Point[] = [[-.53,.49],[.34,.48],[.52,.54],[.55,.65],[.37,.70],[.04,.68],[-.43,.73],[-.63,.62]];
    for (let i=0;i<outline.length;i++) {
      const j=(i+1)%outline.length;
      const corner=(p:Point,depth:number) => at(p[0]*w,depth*d,p[1]*h);
      const a=outline[i], b=outline[j], c=hole[j], e=hole[i];
      const face=tint.clone().multiplyScalar(.9+.035*(i%3));
      mesh.quad(corner(a,-.72),corner(b,-.72),corner(c,-.72),corner(e,-.72),face);
      mesh.quad(corner(b,.72),corner(a,.72),corner(e,.72),corner(c,.72),face);
      mesh.quad(corner(a,.72),corner(b,.72),corner(b,-.72),corner(a,-.72),tint);
      mesh.quad(corner(e,-.72),corner(c,-.72),corner(c,.72),corner(e,.72),tint.clone().multiplyScalar(.72));
    }
    return;
  }
  if (prop.kind === 'granite' || prop.kind === 'bust') {
    if (prop.kind === 'granite' && prop.inscription) {
      const silhouette: Point[] = [[-.83,0],[.87,0],[1,.19],[.87,.53],[.58,.84],
        [.14,1],[-.33,.95],[-.74,.68],[-.97,.31]];
      const face = -.78*d;
      const front = (u: number,z: number) => at(u*w*.87,face,z*h*.94+.018);
      const center = front(0,.48);
      for (let i=0;i<silhouette.length;i++) {
        const [u,z] = silhouette[i], [v,t] = silhouette[(i+1)%silhouette.length];
        const a = front(u,z), b = front(v,t);
        const rear = at(u*w,d*.64,z*h), next = at(v*w,d*.64,t*h);
        mesh.triangle(center,a,b,tint);
        mesh.quad(a,rear,next,b,tint.clone().multiplyScalar(.76+.054*(i%4)));
        mesh.triangle(at(0,d*.64,h*.46),next,rear,tint.clone().multiplyScalar(.84));
      }
      return prop.horizontal
        ? lettering(prop.inscription,-face+.012,h*.46,[w*1.23,h*.52])
        : lettering(prop.inscription,-face+.012,h*.49,[w*.57,h*.72],true);
    }
    const foot = boxRing([0,0,w*2,d*2]).slice(0,-1);
    const bottom = prop.kind === 'bust' ? h*0.45 : 0;
    if (bottom) block(-w,w,0,bottom,-d,d,color(0xa39c8b));
    const waist = foot.flatMap(([u,v],i): Point[] => {
      const next = foot[(i+1)%foot.length];
      return [[u*0.72,v*0.72],interpolate([u,v],next,0.55)];
    });
    const chin = waist.map(([u,v],i) => at(u,v,bottom+(h-bottom)*(0.32+(i%3)*0.085)));
    const crown = waist.map(([u,v],i) => at(u*0.60+w*0.11,v*0.56,h*(0.81+(i%4)*0.047)));
    for (let i = 0; i < waist.length; i++) {
      const j = (i+1)%waist.length;
      const shade = tint.clone().multiplyScalar(0.76+i%4*0.064);
      mesh.quad(at(waist[i][0]*0.84,waist[i][1]*0.84,bottom),at(waist[j][0]*0.84,waist[j][1]*0.84,bottom),chin[j],chin[i],shade);
      mesh.quad(chin[i],chin[j],crown[j],crown[i],tint.clone().multiplyScalar(0.94+i%4*0.063));
      mesh.triangle(crown[i],crown[j],at(w*0.13,0,h),tint);
    }
    return;
  }
  if (prop.kind === 'hang') {
    block(-w*1.04,w*1.04,0,.16,-d*1.04,d*1.04,color(0x626267));
    block(-w,w,.16,.96,-d,d,color(0x3e4040));
    const red = color(0xa82939);
    const curves = [
      [[-.22,.12,.27],[-.64,.28,.23],[-.72,.48,.19],[-.59,.64,.15],[-.31,.77,.12],[.01,.86,.078],[.33,.93,.046],[.56,1,.01]],
      [[-.2,.10,.29],[.37,.19,.25],[.58,.34,.21],[.42,.51,.15],[.12,.68,.092],[-.26,.83,.012]],
      [[.02,.11,.16],[.47,.25,.14],[.72,.44,.12],[.68,.56,.09],[.55,.69,.015]],
    ];
    curves.forEach((curve,side) => {
      const face = (i: number, edge: number, thickness: number) => {
        const [u,z,radius] = curve[i];
        const offset = [-.24,.24,.46][side];
        return at((u + edge*radius)*w,thickness*d*((side === 2 ? .49 : .68)-z*.36)+offset*d,z*h);
      };
      for (let i = 1; i < curve.length; i++) {
        for (const back of [-1,1]) mesh.quad(face(i-1,-1,back),face(i-1,1,back),face(i,1,back),face(i,-1,back),
          red.clone().multiplyScalar(back < 0 ? 1.07 : 0.82));
        for (const edge of [-1,1]) mesh.quad(face(i-1,edge,-1),face(i,edge,-1),face(i,edge,1),face(i-1,edge,1),
          red.clone().multiplyScalar(edge < 0 ? 0.68 : 1.24));
      }
    });
    return;
  }
  const frame = color(prop.kind === 'display' ? 0x393f47 : 0x404a47);
  for (const sign of [-1,1]) {
    const leg = sign*w*0.89;
    block(leg-0.13,leg+0.13,0,h,-d,d,frame);
  }
  const bottom = prop.kind === 'display' ? h*0.47 : h*0.25;
  block(-w,w,bottom,h,-d,d,frame);
  if (prop.kind === 'display') {
    block(-w*0.94,w*0.94,bottom+h*.05,h*.96,-d-.018,-d,color(0x29313b));
    return;
  }
  block(-w*0.92,w*0.92,bottom+h*.045,h*.77,-d-.02,-d,color(0x447497));
  block(-w*0.92,w*0.92,h*.83,h*.96,-d-.02,-d,color(0xd8d4bf));
}

function mapBoardFace(scene:CampusScene,board:CampusFixture,floor:number) {
  const canvas=document.createElement('canvas'), map=document.createElement('canvas');
  canvas.width=512; canvas.height=212; map.width=224; map.height=174;
  makeMinimap(map,scene)(board.at);
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#44769a'; ctx.fillRect(0,0,512,212);
  ctx.drawImage(map,9,30);
  ctx.fillStyle='#f0ead5'; ctx.font='bold 17px sans-serif';
  ctx.fillText('山东大学威海校区示意图',12,22);
  ctx.font='13px sans-serif';
  const names=['主楼','知行楼','学思楼','闻天楼','文学楼','电子楼','文心湖','泰园餐厅','南校门','体育馆','田径场','大学生活动中心'];
  names.forEach((name,i)=>ctx.fillText(String(i+1).padStart(2,'0')+'  '+name,242+Math.floor(i/6)*130,50+(i%6)*27));
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace; texture.magFilter=NearestFilter;
  const face=new Mesh(new PlaneGeometry(board.width*.915,board.height*.466),new MeshBasicMaterial({map:texture}));
  const [x,y]=board.at, angle=(board.bearing ?? 0)*Math.PI/180, depth=board.depth*.5+.033;
  face.position.set(x+Math.sin(angle)*depth,floor+board.height*.533,-y+Math.cos(angle)*depth);
  face.rotation.y=angle;
  return face;
}

function signMesh(sign: CampusSign, base: number, subtitle?:string) {
  const [width,height] = sign.size;
  const canvas = document.createElement('canvas');
  canvas.width = subtitle ? 512 : Math.max(64,Math.round(width*48));
  canvas.height = subtitle ? 108 : Math.max(48,Math.round(height*48));
  const ctx = canvas.getContext('2d')!;
  if (sign.backing) {
    ctx.fillStyle = sign.backing;
    ctx.fillRect(0,0,canvas.width,canvas.height);
  }
  const lines = sign.vertical ? [...sign.text] : sign.text.split('\n');
  const lineHeight = canvas.height/lines.length;
  ctx.font = `bold ${Math.floor(lineHeight*.76)}px KaiTi, SimSun, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = sign.ink;
  if(subtitle) {
    const direction=sign.text.startsWith('←') ? -1 : sign.text.endsWith('→') ? 1 : 0;
    ctx.font = 'bold 56px Microsoft YaHei, sans-serif';
    ctx.fillText(sign.text.replace(/[←→]|南 ◀|▶ 北/g,'').trim(),256,37,310);
    ctx.font = '26px Arial, sans-serif';
    ctx.fillText(subtitle,256,88,312);
    if(direction) {
      ctx.translate(256+direction*167,53);
      ctx.scale(direction,1);
      ctx.strokeStyle=sign.ink;
      ctx.lineWidth=4;
      ctx.beginPath();
      ctx.arc(0,0,36,0,Math.PI*2);
      ctx.moveTo(-19,0); ctx.lineTo(19,0);
      ctx.moveTo(4,-16); ctx.lineTo(20,0); ctx.lineTo(4,16);
      ctx.stroke();
    } else {
      ctx.font='bold 31px Microsoft YaHei, sans-serif';
      ctx.fillText('南 ◀',68,38);
      ctx.fillText('▶ 北',444,38);
      ctx.font='22px Arial, sans-serif';
      ctx.fillText('S',49,82);
      ctx.fillText('N',463,82);
    }
  } else lines.forEach((line,i) => ctx.fillText(line,canvas.width/2,(i+.5)*lineHeight,canvas.width*.96));
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = NearestFilter;
  if (sign.artwork === 'sdu-name') {
    const artwork = new Image();
    artwork.onload = () => {
      const scale = Math.min(canvas.width*.964/artwork.width,canvas.height*.92/artwork.height);
      const w = artwork.width*scale, h = artwork.height*scale;
      ctx.fillStyle = sign.backing ?? '#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(artwork,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
      texture.needsUpdate = true;
    };
    artwork.src = sduSign;
  }
  const [x,y] = sign.at;
  const signFace = new Mesh(new PlaneGeometry(width,height),new MeshBasicMaterial({map:texture,alphaTest:.36}));
  signFace.position.set(x,base+sign.elevation,-y);
  signFace.rotation.y = (sign.bearing ?? 0)*Math.PI/180;
  return signFace;
}

// Fold one UV strip over the risers and treads so the lettering follows the
// stair profile from the plaza, the side and above, even on a scaled building.
function stairLettering(scene: CampusScene, group:Group) {
  for(const building of scene.buildings) {
    if(!building.model || building.status==='demolished' || building.duplicateOf) continue;
    const {volumes}=building.model;
    for(const [index,first] of volumes.entries()) {
      if(!first.stairInscription || !first.box) continue;
      const {text,rows,width}=first.stairInscription, scale=modelScale(building);
      const sign=signMesh({text,at:[0,0],size:[width,rows*.82],ink:'#fff1ca',elevation:0},0);
      const sheet=new PlaneGeometry(width,1,1,rows*2);
      const {position,uv}=sheet.attributes;
      for(let line=0;line<=rows*2;line++) {
        const i=Math.min(rows-1,Math.floor(line/2));
        const tread=volumes[index+i], [x,y,,depth]=tread.box!;
        const z=building.base+scale*(line===rows*2 || line%2 ? tread.top : volumes[index+i-1].top);
        for(let side=0;side<2;side++) {
          const v=(rows*2-line)*2+side;
          position.setXYZ(v,x+(side-.5)*width,z+.015,-y+(line===rows*2 ? -.5 : .5)*depth+.014);
          uv.setXY(v,side,line/(rows*2));
        }
      }
      sign.geometry.dispose();
      sign.geometry=sheet;
      group.add(sign);
    }
  }
}

export function createFixtures(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const elevation=createPavedElevation(scene);
  const inscriptions = (scene.fixtures ?? []).flatMap(prop => {
    const lettering = fixture(mesh,scene,prop,elevation);
    return lettering ? [lettering] : [];
  });
  const group = mesh.chunked();
  stairLettering(scene,group);
  for (const inscription of inscriptions) group.add(inscription);
  for(const board of scene.fixtures ?? []) if(board.kind==='map-board') group.add(mapBoardFace(scene,board,elevation(board.at,.12,board.rise)));
  // Read left to right from inside the field. Use arc length so a vertex
  // added to smooth the fence cannot change the spacing or order.
  for(const {points,floor,lettering} of scene.site?.railings ?? []) {
    if(!lettering || floor===undefined) continue;
    const letters=[...lettering].reverse();
    const lengths=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
    const length=lengths.reduce((a,b)=>a+b,0);
    let j=0,start=0;
    for(const [i,text] of letters.entries()) {
      const distance=length*(i+1)/(letters.length+1);
      while(start+lengths[j]<distance) start+=lengths[j++];
      const a=points[j],b=points[j+1], [x,y]=interpolate(a,b,(distance-start)/lengths[j]);
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      group.add(signMesh({at:[x-.12*Math.sin(angle),y+.12*Math.cos(angle)],
        elevation:1.82, bearing:180+angle*180/Math.PI,text,size:[2.18,2.18],ink:'#286aaa',backing:'#f1f1df'},floor));
    }
  }
  for (const sign of scene.signs ?? []) {
    const building = sign.buildingId && scene.buildings.find(({id}) => id === sign.buildingId);
    group.add(signMesh(sign,building ? building.base : groundHeight(scene.terrain,...sign.at)));
  }
  return group;
}
