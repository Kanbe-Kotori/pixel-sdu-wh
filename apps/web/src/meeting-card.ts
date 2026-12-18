import qrcode from 'qrcode-generator';

interface CardDetails {
  title:string;
  bearing:string;
  note:string;
  meetAt:string;
  url?:string;
}

const clock=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
});

export function beijingMinute() {
  return clock.format(new Date()).slice(0,16).replace(' ','T');
}

function qr(ctx:CanvasRenderingContext2D,url:string) {
  const code=qrcode(0,'M');
  code.addData(url,'Byte');
  code.make();
  const count=code.getModuleCount();
  const pixel=Math.floor(264/(count+8));
  ctx.fillStyle='#fff';
  ctx.fillRect(894,698,264,264);
  ctx.fillStyle='#112e29';
  const left=Math.floor(1026-count*pixel/2),top=Math.floor(830-count*pixel/2);
  for(let i=0;i<count;i++) for(let j=0;j<count;j++) if(code.isDark(i,j)) {
    ctx.fillRect(left+j*pixel,top+i*pixel,pixel,pixel);
  }
}

export function meetingCard(canvas:HTMLCanvasElement,shot:HTMLCanvasElement,details:CardDetails) {
  const ctx=canvas.getContext('2d')!;
  const font=(size:number,weight=500)=>{ctx.font=weight+' '+size+'px "Microsoft YaHei", sans-serif';};
  ctx.fillStyle='#faf6ea';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(shot,0,0,1200,675);
  ctx.fillStyle='#153e34eb';
  ctx.fillRect(36,34,166,60);
  ctx.fillStyle='#ffce71';
  ctx.fillRect(36,34,8,60);
  ctx.fillStyle='#fffbea';
  font(30,700);
  ctx.fillText('像素崴砖',62,75);
  ctx.fillStyle='#255f51';
  font(31,700);
  ctx.fillText(details.title+'  ·  '+details.bearing,46,737,800);
  ctx.fillStyle='#15372f';
  font(41,700);
  let y=800,line='';
  for(const c of details.note) {
    if(ctx.measureText(line+c).width>792) {
      ctx.fillText(line,44,y);
      line='';
      y+=48;
    }
    line+=c;
  }
  ctx.fillText(line,44,y);
  if(details.meetAt) {
    ctx.fillStyle='#9b4a26';
    font(31,700);
    ctx.fillText('相约时间   '+details.meetAt.replace('T',' ')+'  北京时间',46,955);
  }
  ctx.fillStyle='#526d61';
  font(25);
  ctx.fillText('生成于   '+clock.format(new Date())+'  北京时间',46,1000);
  if(details.url) qr(ctx,details.url);
  else {
    ctx.fillStyle='#ebe9dc';
    ctx.fillRect(894,698,264,264);
    ctx.fillStyle='#65776b';
    font(32,700);
    ctx.fillText('本地版',978,821);
    font(26);
    ctx.fillText('二维码无效',961,866);
  }
  ctx.fillStyle='#245546';
  font(25,700);
  ctx.textAlign='center';
  ctx.fillText(details.url?'扫码进入第一人称':'仅供本地预览',1026,1000);
  ctx.textAlign='start';
  ctx.lineWidth=10;
  ctx.strokeStyle='#245546';
  ctx.strokeRect(5,5,canvas.width-10,canvas.height-10);
}
