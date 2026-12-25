import * as THREE from 'three';
import bundled from 'virtual:campus-satellite';
import {makeImageryScene,readLocalImagery} from './imagery';
import type {CampusMap} from './map';
import type {CampusScene} from '../../../packages/contracts/scene';

const el=(id:string)=>document.getElementById(id)!;
type Source=Awaited<ReturnType<typeof readLocalImagery>>;
type Layer='satellite'|'model';

export function bindSatellite(model:CampusScene,map:CampusMap,exit:()=>void) {
  const status=el('satellite-status'),credit=el('comparison-credit');
  const prompt=el('satellite-prompt'),controls=el('compare-layers');
  const confirm=el('satellite-load') as HTMLButtonElement;
  const files=el('satellite-files') as HTMLInputElement;
  const tools=el('satellite-tools') as HTMLDetailsElement;
  const local=__CAMPUS_OFFLINE__;
  let active=false,busy=false;
  let cached:THREE.Scene|undefined,uploaded:THREE.Scene|undefined;
  let loading:Promise<THREE.Scene>|undefined;

  // The annotation tool uses the same georeferenced raster as the public comparison.
  // Share the decode, but never substitute an editor's custom image for the default.
  function bundledScene() {
    if (cached) return Promise.resolve(cached);
    if (!loading) {
      const image=new Image();
      image.src=bundled.src;
      loading=image.decode().then(()=>cached=makeImageryScene(model,image,bundled.bounds,false))
        .finally(()=>{ loading=undefined; });
    }
    return loading;
  }

  function select(layer:Layer) {
    if(!active) return;
    const scene=uploaded ?? cached;
    if(!scene) return;
    if(map.course.active || map.photographing) {
      status.textContent='请先结束飞行赛或退出拍照模式。';
      prompt.hidden=false;
      confirm.textContent='进入对照';
      return;
    }
    map.compare(layer,scene);
    controls.hidden=false;
    prompt.hidden=true;
    for(const name of ['satellite','model']) el(name+'-toggle').setAttribute('aria-pressed',String(layer===name));
    credit.hidden=layer!=='satellite';
    credit.textContent=uploaded?'本地影像':bundled.provider;
    status.textContent=layer==='model'?'正在查看校园模型':'正在查看高清卫星图';
  }

  function enter() {
    active=true;
    if(busy) return;
    if(uploaded || cached) return select('satellite');
    prompt.hidden=false;
    const size=(bundled.bytes/1e6).toFixed(2)+' MB';
    status.textContent=local ? '已内置 '+size+' 高清影像，确认后载入，无需联网。' :
      '将下载 '+size+' 高清影像，本次打开期间只需下载一次。';
    confirm.textContent=local?'确认载入并查看':'确认下载并查看';
  }
  function leave() {
    active=false;
    controls.hidden=credit.hidden=true;
    map.compare(undefined);
  }
  async function load(upload?:File[]) {
    if(busy) return;
    if(!upload && (cached || uploaded)) return select('satellite');
    busy=confirm.disabled=files.disabled=true;
    status.textContent='正在载入影像…';
    try {
      const source=upload ? await readLocalImagery(upload) : null;
      const scene=source ? makeImageryScene(model,source.image,source.bounds,false) : await bundledScene();
      if(upload) {
        releaseUpload();
        uploaded=scene;
        el('satellite-default').hidden=false;
      }
      tools.open=false;
      select('satellite');
    } catch(error) {
      status.textContent=upload ? (error as Error).message : '高清影像载入失败，请重新确认下载。';
    } finally {
      busy=confirm.disabled=files.disabled=false;
    }
  }
  function releaseUpload() {
    uploaded?.traverse(object=>{
      if(object instanceof THREE.Mesh) {
        object.geometry.dispose();
        object.material.map?.dispose();
        object.material.dispose();
      }
    });
    uploaded=undefined;
  }
  confirm.onclick=()=>void load();
  el('satellite-cancel').onclick=el('compare-exit').onclick=exit;
  el('satellite-toggle').onclick=()=>select('satellite');
  el('model-toggle').onclick=()=>select('model');
  files.onchange=()=>{
    if(files.files?.length) void load(Array.from(files.files));
    files.value='';
  };
  el('satellite-default').onclick=()=>{
    if(busy) return;
    leave();
    releaseUpload();
    tools.open=false;
    el('satellite-default').hidden=true;
    enter();
  };
  return {enter,leave,bundledScene,
    get photoLabel() {
      return cached ? '查看卫星图' : (local ? '载入卫星图' : '下载卫星图')+'（'+(bundled.bytes/1e6).toFixed(2)+' MB）';
    },
    credit:bundled.provider};
}
