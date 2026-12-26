import {packView,unpackView} from '../../../packages/contracts/shared-view';
import {bindSeasons, setMapLoading} from './environment/controls';
import {createWorld} from './world';
import loadScene from 'virtual:campus-scene';
import aboutText from 'virtual:campus-about';
import betaNotice from 'virtual:campus-beta-notice';
import {bindSatellite} from './satellite';
import {gateForBuilding, isDormName, groundHeight, travelKey, type Building, type CampusScene, type Landmark, type Point, type TravelConfig, type TravelPoint} from '../../../packages/contracts/scene';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import {travelTargets} from '../../../packages/contracts/navigation';
import { CampusMap, type FlightEvent } from './map';
import { campusPlan, drawFlightRoute, makeMinimap } from './minimap';
import { flightRoutes } from './drone-course';
import { flightCourses, flightRankingLimit, type FlightCourseId, type FlightDifficulty, type FlightScore, type FlightRanking } from '../../../packages/contracts/flight';
import { drawIndoorCourts } from './sports';
import type { LocalReview } from './review';
import type { ContributionPanel } from './contribute';
import type { TravelAdmin } from './travel-admin';
import type { SceneReviewPanel } from './scene-review';
import type { CampusRoom } from './campus-room';
import type { PublishedScene, SceneVersion } from '../../../packages/contracts/publication';
import { isTravelMode,type ViewMode } from '../../../packages/contracts/movement';
import { createJourneys } from './journeys';
import { bindStudyView, beihengId } from './study-view';
import { bindExploration } from './explore';
import { confuciusId,bindExternalLinks,externalLink,actionButton,matchesService,renderDirectory,renderPlaceActions,type Place } from './place-actions';
import { bindVisitControls } from './visit-controls';
import { photoPlaceKey, type PendingPhotoPlace, type PhotoPlaceRef } from '../../../packages/contracts/photo-places';
import './style.css';
import './journey.css';

function element<T extends HTMLElement = HTMLElement>(id: string) {
  const item = document.getElementById(id);
  if (!item) throw new Error(`Missing element ${id}`);
  return item as T;
}

function renderLinkedText(id: string, value: string) {
  element(id).replaceChildren(...value.trim().split(/(https:\/\/[^\s<>]+)/g).map(part=>
    part.startsWith('https://') ? externalLink(part,part) : document.createTextNode(part)));
}

const search = element<HTMLInputElement>('search');
const results = element('place-results');
const details = element('place-details');
const labelLayer = element('map-labels');
const loading = element('loading');
const message = element('map-message');

async function loadStage(percent:number, label:string) {
  element<HTMLProgressElement>('load-progress').value=percent;
  element('load-value').textContent=percent+'%';
  element('load-stage').textContent=label;
  // Let the browser paint this milestone before the next geometry pass.
  await new Promise<void>(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
}
const host = element('map-canvas');
const title = element('map-title');
const compass = element('north-needle');
const labelsButton = element<HTMLButtonElement>('toggle-labels');
const landmarksButton = element<HTMLButtonElement>('toggle-landmarks');
const contextButton = element<HTMLButtonElement>('toggle-context');
const tabRow = element('sidebar-tab-row');
const tabStrip = element('sidebar-tabs');
const tabsLeft = element<HTMLButtonElement>('tabs-left');
const tabsRight = element<HTMLButtonElement>('tabs-right');
let view: CampusMap | undefined;
let communityPanel:import('./community').CommunityPanel|undefined;
let journeys:ReturnType<typeof createJourneys>|undefined;
let showStudy:(()=>void)|undefined;
let exploration:ReturnType<typeof bindExploration>|undefined;
const favorites=new Set<string>();
try {
  const saved:unknown=JSON.parse(localStorage.getItem('sdwh.favorites') ?? '[]');
  if(Array.isArray(saved)) for(const id of saved) if(typeof id==='string') favorites.add(id);
} catch { /* Use session memory if storage is unavailable. */ }
bindExternalLinks();
renderDirectory(element('service-links'));
for(const dialog of document.querySelectorAll<HTMLDialogElement>('dialog.journey')) {
  dialog.querySelector('header button')!.addEventListener('click',()=>dialog.close());
}
let comparison:ReturnType<typeof bindSatellite>|undefined;
let visitControls: ReturnType<typeof bindVisitControls> | undefined;
let campusRoom: CampusRoom | undefined;
let review: LocalReview | undefined;
let contribution: ContributionPanel | undefined;
let canContribute = false;
let isAdmin = false;
let previewingScene = false;
let showDemolished = false;
let travelAdmin: TravelAdmin | undefined;
let sceneReview: SceneReviewPanel | undefined;
let model: CampusScene;
let minimap: ReturnType<typeof makeMinimap> | undefined;
const flightCourseChoice=element<HTMLFieldSetElement>('flight-course-choice');
const easyCourse=flightCourseChoice.querySelector<HTMLInputElement>('input[value="easy"]')!;
if (matchMedia('(pointer: coarse)').matches) easyCourse.checked=true;
const selectedDifficulty=():FlightDifficulty=>easyCourse.checked ? 'easy' : 'challenge';
let flightPilot='访客';
const localFlightScores=new Map<FlightCourseId,FlightScore[]>();
let sharedFlightRanking=false;
let flightResultSequence=0;
let overviewPlaces: (Building|Landmark)[] = [];
let travelConfig: TravelConfig;
let travelPoints = new Map<string, TravelPoint>();
let selected: Building | null = null;
let selectedLandmark: Landmark | null = null;
let photoSelection = new Map<string,number>();
let photoPending: PendingPhotoPlace[] | null = null;
const labelModes = {
  building:['显示所有建筑','仅重要建筑','不显示'],
  landmark:['显示所有地标','仅重要地标','不显示'],
};
const labelMode = {building:1,landmark:0};
let contextVisible = true;
let labels: { project: (map: CampusMap) => ReturnType<CampusMap['screenPoint']> | null;
  button: HTMLButtonElement; width: number; height: number; priority: number; area?: number }[] = [];
const tabs = ['guide', 'services', 'play', 'satellite', 'building', 'review', 'travel-admin'] as const;
type Tab = typeof tabs[number];
let activeTab: Tab = 'guide';

function setCollapsed(collapsed: boolean) {
  element('sidebar-content').hidden = collapsed;
  tabRow.hidden = collapsed;
  element('workspace').classList.toggle('sidebar-closed', collapsed);
  const button = element('sidebar-toggle');
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', collapsed ? '展开校园面板' : '收起校园面板');
  button.textContent = collapsed ? '›' : '‹';
}

function switchTab(tab: Tab) {
  if (element(tab + '-tab').hidden) return;
  if(activeTab!==tab) element('sidebar-content').scrollTop=0;
  if(activeTab==='satellite' && tab!=='satellite') comparison?.leave();
  activeTab = tab;
  for (const id of tabs) {
    const button = element(id + '-tab');
    button.tabIndex = id === tab ? 0 : -1;
    button.setAttribute('aria-selected', String(id === tab));
    element(id).hidden = id !== tab;
  }
  review?.setOpen(tab === 'review' && !element('sidebar-content').hidden);
  if (tab !== 'travel-admin') travelAdmin?.close();
  if(tab==='satellite') {
    visitControls?.closeInteraction(false);
    comparison?.enter();
  }
  if (selected?.status === 'demolished') view?.highlight(demolishedSitesVisible() ? selected : null);
  makeLabels();
  element(tab + '-tab').scrollIntoView({block:'nearest',inline:'nearest'});
}

function setTravel(config: TravelConfig) {
  travelConfig = config;
  travelPoints = new Map(config.points.map((point) => [travelKey(point),point]));
  const byId = new Map(model.buildings.map((building) => [building.id,building]));
  const landmarks = new Map((model.landmarks ?? []).map((place) => [place.id,place]));
  overviewPlaces = config.points.flatMap<Building|Landmark>((point) =>
    (point.buildingId !== undefined ? byId.get(point.buildingId) : landmarks.get(point.landmarkId)) ?? []);
  refreshPlaces();
  makeLabels();
}

function displayName(building: Building) {
  return building.name || '未命名建筑';
}

function stat(label: string, value: string) {
  const row = document.createElement('div');
  const key = document.createElement('dt');
  const text = document.createElement('dd');
  key.textContent = label;
  text.textContent = value;
  row.append(key, text);
  return row;
}

function select(building: Building, center: boolean, showDetails = true) {
  selectedLandmark = null;
  selected = building;
  const name = displayName(building);
  title.textContent = name;
  const top = document.createElement('div');
  top.className = 'detail-header';
  const heading = document.createElement('h2');
  heading.textContent = name;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '×';
  close.setAttribute('aria-label', '关闭建筑详情');
  close.addEventListener('click', clearSelection);
  top.append(heading, close);

  const list = document.createElement('dl');
  list.append(stat('归属', building.campus ? '校内' : '校园周边'));
  const heightSources = {
    estimate: '按轮廓面积估算',
    photo_estimate: '按照片估算',
    imagery_estimate: '按卫星轮廓粗估',
    osm: 'OSM 记录',
    osm_levels: '按 OSM 层数估算',
    '3d_globfp': '3D-GloBFP · 2020 遥感估算',
    reviewed: '人工审阅',
    reviewed_levels: '按人工核对层数估算',
  };
  const height = `${building.height} 米 · ${heightSources[building.heightSource]}`;
  const measurements=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='建筑数据';
  const figures=document.createElement('dl');
  figures.append(stat('高度',height),stat('轮廓面积',building.area.toLocaleString('zh-CN')+' 平方米'));
  measurements.append(summary,figures);
  measurements.open=isAdmin || previewingScene;
  if (building.status) list.append(stat('状态',building.status === 'demolished' ? '已拆除' : '在建'));
  if (isAdmin && building.footprintNeedsReview) list.append(stat('轮廓','待校准'));
  if (isAdmin && building.model?.review) list.append(stat('模型待调整',building.model.review));
  if (building.levels) list.append(stat('层数', String(building.levels)));
  if (building.namesSource) figures.append(stat('楼名与备注', building.namesSource));
  const description = building.description || (isAdmin && building.landmark && !building.model ? '立面和屋顶为风格探索样板，细部待照片核对。' : '');
  if (description) {
    const note = document.createElement('p');
    note.textContent = description;
    note.className = 'detail-note';
    details.replaceChildren(top, list, note);
  } else {
    details.replaceChildren(top, list);
  }
  if(!isAdmin && building.aliases?.length) list.append(stat('别名',building.aliases.join(' · ')));
  const parts = (model.landmarks ?? []).filter(({buildingId}) => buildingId === building.id);
  if (parts.length) {
    const row = document.createElement('div');
    row.className = 'review-buttons';
    for (const place of parts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'teleport';
      button.textContent = place.name;
      button.addEventListener('click', () => selectLandmark(place));
      row.append(button);
    }
    details.append(row);
  }
  details.append(measurements);
  appendPlaceActions(building);
  if (canContribute && contribution) {
    const submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'teleport';
    submit.textContent = '反馈这栋楼的问题';
    submit.addEventListener('click',() => contribution?.open('request',building));
    details.append(submit);
  }
  details.hidden = false;
  element('building-tab').hidden = false;
  updateTabScroll();
  if (center) view?.focus(building);
  view?.highlight(building.status !== 'demolished' || demolishedSitesVisible() ? building : null);
  review?.setTarget(building);
  refreshPlaces();
  makeLabels();
  if (showDetails && activeTab !== 'review' && activeTab !== 'travel-admin') {
    setCollapsed(false);
    switchTab('building');
  }
}

function clearSelection() {
  selected = null;
  selectedLandmark = null;
  title.textContent = '校园游览';
  element('building-tab').hidden = true;
  if (activeTab==='building') switchTab('guide');
  updateTabScroll();
  details.hidden = true;
  view?.highlight(null);
  review?.setTarget(null);
  refreshPlaces();
  makeLabels();
}

const landmarkKinds: Record<Landmark['kind'],string> = {
  sports:'运动场地',water:'水域',monument:'纪念地标',sculpture:'雕塑', 'building-part':'建筑组成部分',
  gate:'校门',facility:'服务设施',
};

function landmarkBuilding(place: Landmark) {
  return model.buildings.find(({id}) => id === place.buildingId) ?? null;
}

function fillActions(container:HTMLElement,result:HTMLElement,place:Place,entrance?:BuildingEntrance) {
  renderPlaceActions(container,place,result);
  const building='kind' in place ? landmarkBuilding(place) : place;
  if(building?.id===beihengId && showStudy) {
    container.append(actionButton('去网红自习室',showStudy));
  }
  const sports=sportsButton(building);
  if (sports) container.append(sports);
  if (journeys && ('kind' in place ? place.point || building : place.campus && place.status!=='demolished')) {
    const directions=(share:boolean)=>{
      visitControls?.closeInteraction(false);
      journeys!.open(place,entrance?.id,share);
    };
    container.append(actionButton('步行导航',()=>directions(false)),actionButton('地点分享',()=>directions(true)));
  }
  const favorite=actionButton('',()=>{
    if(favorites.has(place.id)) favorites.delete(place.id);
    else favorites.add(place.id);
    try { localStorage.setItem('sdwh.favorites',JSON.stringify([...favorites])); } catch { /* session only */ }
    for(const item of document.querySelectorAll<HTMLButtonElement>('[data-save-place]')) {
      if(item.dataset.savePlace===place.id) update(item);
    }
    refreshPlaces();
  });
  function update(item:HTMLButtonElement) {
    item.textContent=favorites.has(place.id) ? '已收藏' : '收藏';
    item.setAttribute('aria-pressed',String(favorites.has(place.id)));
  }
  favorite.dataset.savePlace=place.id;
  update(favorite);
  container.append(favorite);
  const key=travelKey('kind' in place ? {landmarkId:place.id} : {buildingId:place.id});
  const travel=travelButton(travelPoints.get(key),place.name ?? '此处',()=>{});
  if (travel) container.append(travel);
}

function appendPlaceActions(place:Place) {
  const actions=document.createElement('div'),result=document.createElement('p');
  actions.className='place-actions';
  result.setAttribute('role','status');
  fillActions(actions,result,place);
  details.querySelector('.detail-header')!.after(actions,result);
  element('sidebar-content').scrollTop=0;
}

function selectLandmark(place: Landmark, center = true, showDetails = true) {
  const building = landmarkBuilding(place);
  if (contribution?.pickPhotoPlace({kind:'landmark',id:place.id,name:place.name})) return;
  if (isAdmin && travelAdmin?.pickLandmark(place)) return;
  const reviewing = activeTab === 'review';
  selected = building;
  selectedLandmark = place;
  title.textContent = place.name;
  const top = document.createElement('div');
  top.className = 'detail-header';
  const heading = document.createElement('h2');
  heading.textContent = place.name;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '×';
  close.setAttribute('aria-label','关闭地点资料');
  close.addEventListener('click',clearSelection);
  top.append(heading,close);
  const list = document.createElement('dl');
  list.append(stat('类型',landmarkKinds[place.kind]));
  if (building) list.append(stat('所属建筑',displayName(building)));
  if (!place.point) list.append(stat('点位','待确认'));
  details.replaceChildren(top,list);
  if (place.description) {
    const note = document.createElement('p');
    note.className = 'detail-note';
    note.textContent = place.description;
    details.append(note);
  }
  if (building) {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'teleport';
    link.textContent = '查看' + displayName(building);
    link.addEventListener('click',() => select(building,true));
    details.append(link);
  }
  const actions = document.createElement('div');
  actions.className = 'review-buttons';
  if (canContribute && contribution) {
    const feedback = document.createElement('button');
    feedback.type = 'button';
    feedback.className = 'teleport';
    feedback.textContent = '反馈这个地标的问题';
    feedback.addEventListener('click',() => contribution?.open('request',place));
    actions.append(feedback);
  }
  if (actions.children.length) details.append(actions);
  appendPlaceActions(place);
  details.hidden = false;
  element('building-tab').hidden = false;
  updateTabScroll();
  if (center && place.point && !reviewing && view) {
    const fixture = model.fixtures?.find(({landmarkId}) => landmarkId === place.id);
    if (fixture) view.focusFixture(fixture.at,fixture.width,fixture.height);
    else view.lookAtGround(place.point);
  }
  view?.highlight(building);
  review?.setLandmark(place);
  if (showDetails && !reviewing && activeTab !== 'travel-admin') {
    setCollapsed(false);
    switchTab('building');
  }
  refreshPlaces();
  makeLabels();
}

function placeArrow() {
  const arrow = document.createElement('span');
  arrow.className = 'place-arrow';
  arrow.textContent = '›';
  arrow.setAttribute('aria-hidden', 'true');
  return arrow;
}

function makeLandmarkCard(place: Landmark) {
  const row = document.createElement('div');
  row.className = 'place-row';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'place';
  button.setAttribute('aria-current',String(selectedLandmark === place));
  const symbol = document.createElement('span');
  symbol.className = isDorm(place) ? 'place-symbol' : 'place-symbol landmark-symbol';
  symbol.setAttribute('aria-hidden','true');
  symbol.textContent = isDorm(place) ? '▦' : '◆';
  const text = document.createElement('span');
  text.className = 'place-name';
  const heading = document.createElement('b');
  heading.textContent = place.name;
  const type = document.createElement('small');
  const destination = travelPoints.get(travelKey({landmarkId:place.id}));
  type.textContent = isDorm(place) ? '宿舍楼' : (destination ? '重要地标 · ' : '') + landmarkKinds[place.kind] + (place.point ? '' : ' · 点位待确认');
  text.append(heading,type);
  button.append(symbol,text);
  if (isDorm(place)) button.append(placeArrow());
  button.addEventListener('click',() => selectLandmark(place));
  row.append(button);
  const travel = travelButton(destination,place.name,() => selectLandmark(place,false,false));
  if (travel) row.append(travel);
  return row;
}

function travelButton(destination: TravelPoint | undefined, name: string, arrived: () => void) {
  if (!destination || !view) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'teleport';
  button.textContent = '传送';
  button.setAttribute('aria-label','传送至' + name);
  button.addEventListener('click',() => {
    visitControls?.closeInteraction(false);
    if (!view?.teleport(destination.arrival)) {
      element('guide-feedback').textContent = '该传送落点不可用。';
      return;
    }
    journeys?.stop();
    campusRoom?.teleport(travelKey(destination));
    arrived();
    element('guide-feedback').textContent = `已到达${name}附近。`;
  });
  return button;
}

function makePlaceCard(building: Building) {
  const row = document.createElement('div');
  row.className = 'place-row';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'place';
  button.setAttribute('aria-current', building.id === selected?.id ? 'true' : 'false');
  const symbol = document.createElement('span');
  const destination = travelPoints.get(travelKey({buildingId:building.id}));
  symbol.className = 'place-symbol';
  symbol.setAttribute('aria-hidden', 'true');
  symbol.textContent = '▦';
  const text = document.createElement('span');
  text.className = 'place-name';
  const name = document.createElement('b');
  name.textContent = displayName(building);
  const type = document.createElement('small');
  type.textContent = isDorm(building) ? '宿舍楼' : destination ? '重要建筑' : building.campus ? '校内建筑' : '周边建筑';
  text.append(name, type);
  button.append(symbol, text, placeArrow());
  button.addEventListener('click', () => {
    select(building, true);
    element('building-tab').focus();
  });
  row.append(button);
  const travel = travelButton(destination,displayName(building),() => select(building,false,false));
  if (travel) row.append(travel);
  return row;
}

const openGroups=new Map<string,boolean>();
function placeSection(title:string,places:(Building|Landmark)[],expanded=false) {
  const section=document.createElement('details');
  section.className='place-group';
  section.open=openGroups.get(title) ?? expanded;
  section.ontoggle=()=>{if(section.isConnected) openGroups.set(title,section.open);};
  const summary=document.createElement('summary');
  const count=document.createElement('span');
  count.textContent=String(places.length);
  summary.append(title,count);
  section.append(summary,...places.map(p=>'kind' in p ? makeLandmarkCard(p) : makePlaceCard(p)));
  return section;
}

const isDorm=(place:Building|Landmark)=>isDormName(place.name);
function travelGroup(place:Building|Landmark) {
  if(isDorm(place)) return '宿舍楼';
  if('kind' in place) return place.kind==='gate' ? '校门' : place.kind==='sports' ? '运动场馆' : '地标';
  if(/餐厅|医院|生活中心/.test(place.name ?? '')) return '生活服务';
  if(/体育馆|操场|球馆/.test(place.name ?? '')) return '运动场馆';
  return '教学与科研';
}

function refreshPlaces() {
  if (!model) return;
  const term = search.value.trim().toLowerCase();
  const matches = term
    ? model.buildings.filter((building) => !gateForBuilding(model,building.id) &&
      !building.duplicateOf && !building.partOf && building.status !== 'demolished' &&
      ((isDorm(building) && term==='宿舍') || matchesService(building,term) || [building.name, building.id, building.sourceId, ...(building.aliases ?? [])]
      .some((value) => value.toLowerCase().includes(term))))
      .sort((a, b) => Number(b.name === term) - Number(a.name === term) || Number(b.campus) - Number(a.campus))
    : [];
  const landmarks = (model.landmarks ?? []).filter((place) => term ? (term==='宿舍' && isDorm(place)) || (term==='校门' && place.kind==='gate') || matchesService(place,term) || [place.name,...(place.aliases ?? [])].some((name) => name.toLowerCase().includes(term))
    : !travelPoints.has(travelKey({landmarkId:place.id})));
  const heading = document.createElement('h2');
  heading.className = 'list-label';
  heading.textContent = term ? `搜索结果 ${matches.length + landmarks.length}` : '快速传送';
  if (!matches.length && !landmarks.length && (term || !overviewPlaces.length)) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = term ? '没有匹配的地点' : '尚未设置常用地点。';
    results.replaceChildren(heading, empty);
    return;
  }
  results.replaceChildren(heading, ...matches.slice(0, 24).map(makePlaceCard));
  if (!term && favorites.size) {
    const saved=[...model.buildings,...model.landmarks ?? []].filter(p=>favorites.has(p.id));
    if(saved.length) results.prepend(placeSection('我的收藏',saved,true));
  }
  if(term) {
    results.append(...landmarks.map(makeLandmarkCard));
    return;
  }
  for(const title of ['校门','教学与科研','生活服务','运动场馆','地标']) {
    const places=overviewPlaces.filter(p=>travelGroup(p)===title);
    if(places.length) results.append(placeSection(title,places,title==='校门'));
  }
  const dorms=[...model.buildings.filter(b=>b.campus && b.status!=='demolished' && !b.duplicateOf && !b.partOf && isDorm(b)),
    ...(model.landmarks ?? []).filter(isDorm)];
  dorms.sort((a,b)=>Number(a.name!.slice(1))-Number(b.name!.slice(1)));
  if(dorms.length) results.append(placeSection('宿舍楼',dorms));
  const others=landmarks.filter(p=>!isDorm(p));
  if(others.length) results.append(placeSection('校园地标',others));
}

function makeLabels() {
  if (!model) return;
  const showSites = demolishedSitesVisible();
  const markPhotoLabel = (button: HTMLButtonElement, place: PhotoPlaceRef) => {
    const picked = photoSelection.get(photoPlaceKey(place));
    button.textContent = picked ? `${picked}. ${place.name}` : place.name;
    button.dataset.photoPlace = place.kind;
    button.setAttribute('aria-pressed',String(!!picked));
    if (picked) button.dataset.photoMarked = 'true';
    return picked;
  };
  labels = model.buildings.flatMap((building) => {
    if (building.duplicateOf || building.partOf || gateForBuilding(model,building.id)) return [];
    const status = isAdmin ? review?.status(building) : '';
    const place: PhotoPlaceRef = {kind:'building',id:building.id,name:displayName(building)};
    const marked = photoSelection.get(photoPlaceKey(place));
    const important = travelPoints.has(travelKey({buildingId:building.id}));
    const demolished = building.status === 'demolished';
    if (demolished && !showSites && !marked) return [];
    if (!marked && !demolished) {
      if (labelMode.building === 2 || (labelMode.building === 1 && !important)) return [];
      if (!building.name && !status && building !== selected) return [];
    }
    const compact = !demolished && !marked && !building.name && building !== selected;
    const name = marked ? `${marked}. ${displayName(building)}` : demolished ? `原址 · ${displayName(building)}` : displayName(building);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = important ? 'map-label featured-label' : 'map-label';
    button.classList.toggle('compact-label', compact);
    button.classList.toggle('demolished-map-marker',demolished);
    button.textContent = compact ? '' : name;
    button.dataset.building = building.id;
    if (photoPending && !compact && !demolished) markPhotoLabel(button,place);
    if (!marked && (status || demolished)) {
      const tag = demolished ? 'demolished' : status;
      button.dataset.status = tag;
      const statusText = element('review').querySelector(`.review-legend [data-status="${tag}"]`)?.textContent;
      button.title = `${name} · ${statusText ?? ''}`;
      button.setAttribute('aria-label', button.title);
    }
    button.addEventListener('click', () => pickBuilding(building, !demolished));
    let priority = building.campus ? 3 : 4;
    if (compact) priority = 5;
    if (important) priority = 2;
    if (demolished || (!compact && status && status !== 'pending')) priority = 1;
    if (building === selected) priority = 0;
    if (marked) priority = -1;
    return [{project:(map: CampusMap) => building.campus || contextVisible || marked
      ? demolished ? map.screenPoint(building.center) : map.screenPosition(building) : null,
      button,priority,area:building.area,width:compact ? 14 : 18 + name.length * 11,height:compact ? 14 : 27}];
  });
  const choosingTravel = element('travel-admin').dataset.pick === 'target';
  if (photoPending || choosingTravel || labelMode.landmark !== 2) {
    for (const place of model.landmarks ?? []) {
      const building = landmarkBuilding(place);
      const point = place.point ?? (photoPending ? building?.center : undefined);
      if (!point) continue;
      const important = travelPoints.has(travelKey({landmarkId:place.id}));
      if (!photoPending && !choosingTravel && labelMode.landmark === 1 && !important) continue;
      if (building?.status === 'demolished') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'map-label landmark-label';
      button.dataset.landmark = place.id;
      if (building) button.dataset.buildingPart = building.id;
      button.textContent = place.name;
      const marked = photoPending ? markPhotoLabel(button,{kind:'landmark',id:place.id,name:place.name}) : undefined;
      button.addEventListener('click',() => selectLandmark(place,true));
      const fixture = model.fixtures?.find(({landmarkId}) => landmarkId === place.id);
      const labelHeight = building ? building.base + building.height + 10
        : fixture ? groundHeight(model.terrain,...fixture.at) + fixture.height + 4 : undefined;
      labels.push({project:(map) => map.screenPoint(point,labelHeight),
        button,priority:marked ? -1 : selectedLandmark === place ? 0 : choosingTravel || important ? 1 : photoPending ? 6 : 3,
        width:18 + (button.textContent?.length ?? 0) * 11,height:27});
    }
  }
  for (const place of photoPending ?? []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-label missing-map-marker';
    button.classList.toggle('new-landmark-marker',place.kind === 'new-landmark');
    button.dataset.pendingPlace = place.id;
    const kind = place.kind === 'new-landmark' ? '新增地标' : '遗漏建筑';
    const marked = markPhotoLabel(button,{...place,name:`${kind} · ${place.name}`});
    button.addEventListener('click',() => contribution?.pickPhotoPlace(place));
    labels.push({project:(map) => map.screenPoint(place.point),button,priority:marked ? -1 : 0,width:145,height:32});
  }
  // A pending proposal has no selectable mesh. Place it before ordinary map labels.
  // For equally important buildings reserve room for the larger landmarks first.
  labels.sort((a,b) => a.priority - b.priority || (b.area ?? 0) - (a.area ?? 0));
  labelLayer.replaceChildren(...labels.map(({ button }) => button));
  drawLabels();
}

function demolishedSitesVisible() {
  return isAdmin && showDemolished && activeTab === 'review' && !element('sidebar-content').hidden;
}

function drawLabels() {
  if (!view) return;
  compass.style.transform = `rotate(${-view.angle}rad)`;
  minimap?.(view.position,view.dronePoint,view.course.route.points,view.course.active ? view.course.index : undefined,journeys?.path());
  review?.drawMarkers();
  const sitting = element<HTMLButtonElement>('sit-action');
  sitting.textContent = view.seated ? '起身' : '坐下';
  sitting.setAttribute('aria-pressed', String(view.seated));
  sitting.disabled=!view.canAct;
  element<HTMLButtonElement>('wave-action').disabled=!view.canAct;
  element<HTMLSelectElement>('camera-mode').value=view.viewMode;
  const travel=element<HTMLSelectElement>('travel-mode');
  travel.value=view.travelMode;
  travel.disabled=view.photographing;
  const travelHint = {
    walk:'步行观景，按住 Shift 或双击同一个 WASD 键跑步。', bicycle:'骑行观景，速度比步行稍快。',
    scooter:'快速通过汽车进不去的较窄路段。', car:'适合在校园的宽路上快速移动。',
  }[view.travelMode];
  if (element('travel-mode-hint').textContent!==travelHint) element('travel-mode-hint').textContent=travelHint;
  const flying=view.viewMode==='drone';
  element('drone-actions').hidden=!view.droneDeployed;
  const trail=element('drone-trail');
  const trailText=view.droneTrail ? '航迹开' : '航迹关';
  if (trail.textContent!==trailText) trail.textContent=trailText;
  trail.setAttribute('aria-pressed',String(view.droneTrail));
  element('flight-controls').hidden=!flying || !view.canUseDirectionControls;
  element('walk-controls').hidden=!view.canUseDirectionControls;
  element('touch-joystick').hidden=!view.canUseDirectionControls;
  if (flying) {
    const altitude=String(Math.round(view.droneAltitude ?? 0))+' 米';
    if (element('flight-altitude').textContent!==altitude) element('flight-altitude').textContent=altitude;
  }
  element('ground-help').hidden=view.viewMode!=='default' || view.photographing;
  element('ground-camera-help').hidden=view.viewMode!=='default' || view.photographing;
  element('first-person-help').hidden=view.viewMode!=='first-person' || view.photographing;
  element('flight-help').hidden=!flying;
  element('camera-photo-help').hidden=!view.photographing || flying;
  element('touch-movement-help').hidden=view.photographing && !flying;
  const touchHelp=flying ? '摇杆飞行 · 上升／下降调高度 · 拖动镜头' : '摇杆移动 · 推到底跑步 · 拖动镜头';
  if (element('touch-movement-help').textContent!==touchHelp) element('touch-movement-help').textContent=touchHelp;
  const canInteract=entranceInteractionReady();
  const talk=canInteract && view.nearFlightHost;
  const place = canInteract && view.canAct && !talk ? nearbyAction(view.nearbyEntrance()) : null;
  const nearby = element('nearby-entrance');
  nearby.hidden = (!talk && !place) || flying || !!visitControls?.interacting;
  const action=talk ? '与飞行领航员对话' : place ? (place.name || '地点')+' · 交互' : '';
  if (nearby.querySelector('span')!.textContent!==action) nearby.querySelector('span')!.textContent=action;
  drawFlightCourse(view);
  exploration?.update();
  journeys?.update();
  const boxes: [number,number,number,number][] = [];
  const editingMap=activeTab==='review' || element('travel-admin').dataset.pick==='target';
  for (const {project,button,width,height} of labels) {
    const position = project(view);
    button.hidden = !position?.visible;
    if (!position?.visible) continue;
    const boxAt = (y: number): [number,number,number,number] =>
      [position.x-width/2,y-height/2,position.x+width/2,y+height/2];
    const offsets = button.dataset.photoPlace ? [0,-36,36,-72,72,-108,108,-144,144,-180,180] :
      editingMap ? [0,-34,34,-68,68,-102,102] : [0];
    const offset = offsets.find((candidate) => {
      const y = position.y + candidate;
      if (candidate && (y < 15 || y > labelLayer.clientHeight - 15)) return false;
      const [left,top,right,bottom] = boxAt(y);
      return !boxes.some(([a,b,c,d]) => left < c && right > a && top < d + 3 && bottom + 3 > b);
    });
    if (offset === undefined) {
      button.hidden = true;
      continue;
    }
    const y = position.y + offset;
    boxes.push(boxAt(y));
    button.style.left = `${position.x}px`;
    button.style.top = `${y}px`;
    button.toggleAttribute('data-photo-offset',!!offset);
    if (offset) {
      const length = Math.abs(offset) - height/2;
      button.style.setProperty('--photo-line-length',`${length}px`);
      button.style.setProperty('--photo-line-top',offset < 0 ? '100%' : `${-length}px`);
    }
  }
}

function drawFlightCourse(map: CampusMap) {
  const host=map.courseHost, label=element('flight-host-label');
  const anchor=host && (map.canAct || map.viewMode==='first-person') &&
    Math.hypot(host.point[0]-map.position[0],host.point[1]-map.position[1])<45 &&
    map.screenPoint(host.point,host.height+3.15);
  label.hidden=!anchor || !anchor.visible;
  if (anchor && anchor.visible) {
    label.style.left=`${anchor.x}px`;
    label.style.top=`${anchor.y}px`;
  }
  const {course}=map;
  const countdown=course.countdown;
  const counter=element('flight-countdown');
  const number=countdown ? String(countdown) : '';
  if (counter.textContent!==number) counter.textContent=number;
  counter.hidden=!countdown;
  const gate=course.next, drone=map.dronePoint;
  const hud=element('flight-course-hud'), arrow=element('flight-course-arrow');
  const target=element('flight-course-target'), metrics=element('flight-course-metrics');
  hud.hidden=!gate;
  if (!gate || !drone || map.droneHeight===undefined) return;
  const [x,north]=[gate.point[0]-drone[0],gate.point[1]-drone[1]];
  const height=gate.position.y-map.droneHeight;
  const angle=map.angle-Math.atan2(-x,north);
  arrow.style.transform=`rotate(${angle}rad)`;
  const title=`${course.index+1} / ${course.route.gates.length} · ${gate.name}`;
  const text=countdown ? '准备起飞' : `${Math.round(Math.hypot(x,north))} 米 · ${Math.abs(height)<1 ? '高度已对齐' : `${height>0 ? '上升' : '下降'} ${Math.round(Math.abs(height))} 米`} · ${course.seconds.toFixed(1)} 秒`;
  if (target.textContent!==title) target.textContent=title;
  if (metrics.textContent!==text) metrics.textContent=text;
}

function drawFlightPlan() {
  const {gates,points}=flightRoutes[selectedDifficulty()];
  const canvas=element<HTMLCanvasElement>('flight-course-plan');
  const context=canvas.getContext('2d')!;
  const plan=campusPlan(model,canvas.width,canvas.height,36,points);
  context.drawImage(plan.background,0,0);
  drawFlightRoute(context,plan.at,points);
  element('flight-course-stops').replaceChildren(...gates.map((gate)=>{
    const stop=document.createElement('li');
    const altitude='height' in gate ? gate.height-groundHeight(model.terrain,...gate.point) : gate.altitude;
    stop.textContent=`${gate.name} · 离地约 ${Math.round(altitude)} 米`;
    return stop;
  }));
}

let flightFromTab=false;
function openFlightCourse(fromTab=false) {
  flightFromTab=fromTab;
  element('flight-course-start').textContent=fromTab?'前往南门并起飞':'开始比赛';
  const dialog=element<HTMLDialogElement>('flight-course-dialog');
  drawFlightPlan();
  dialog.returnValue='';
  dialog.showModal();
  return true;
}

function recordLocalFlight(course:FlightCourseId, record:FlightScore):FlightRanking {
  const key=`sdwh.flight-ranking.${course}`;
  let scores=localFlightScores.get(course) ?? [];
  if (!localFlightScores.has(course)) try {
    const saved:unknown=JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(saved)) scores=saved.filter((score)=>
      typeof score?.pilot==='string' && Number.isFinite(score.seconds) && score.seconds>0 && Number.isFinite(score.speed) && score.speed>0);
  } catch { /* Rankings remain available in this session. */ }
  scores=[...scores,record].sort((a,b)=>a.seconds-b.seconds).slice(0,flightRankingLimit);
  localFlightScores.set(course,scores);
  try { localStorage.setItem(key,JSON.stringify(scores)); } catch { /* Session records still work. */ }
  const index=scores.indexOf(record);
  return {scores,place:index < 0 ? null : index+1};
}

function showFlightEvent(event:FlightEvent) {
  const sequence=++flightResultSequence;
  const dialog=element<HTMLDialogElement>('flight-result-dialog');
  const title=element('flight-result-title'), details=element('flight-result-details');
  const ranking=element<HTMLTableElement>('flight-ranking');
  const rows=ranking.tBodies[0];
  const time=(seconds:number)=>`${seconds.toFixed(2)} 秒`;
  const speed=(metres:number)=>`${(metres*3.6).toFixed(1)} 公里/小时`;
  rows.replaceChildren();
  ranking.hidden='crash' in event;
  if ('crash' in event) {
    title.textContent='你炸机了！';
    details.textContent=`无人机${event.crash==='water' ? '落入水中' : '撞上了建筑'}，已经收回。${event.racing ? '本场比赛失败。' : ''}`;
  } else {
    const {result,course}=event;
    title.textContent='飞行完成';
    const courseName=Object.values(flightCourses).find(entry=>entry.id===course)?.name;
    ranking.caption!.textContent=`${courseName} ${sharedFlightRanking ? '校园排行榜' : '本机排行榜'}`;
    const summary=`总用时 ${time(result.seconds)} · 平均速度 ${speed(result.speed)}`;
    const drawRanking=({scores,place}:FlightRanking)=>{
      ranking.hidden=false;
      details.textContent=summary+(place===null ? ' · 本次未进入前十' : '');
      for (const [index,entry] of scores.entries()) {
        const row=rows.insertRow();
        row.toggleAttribute('data-current',place===index+1);
        for (const value of [String(index+1),entry.pilot,time(entry.seconds),speed(entry.speed)]) row.insertCell().textContent=value;
      }
    };
    if (sharedFlightRanking) {
      ranking.hidden=true;
      details.textContent=summary+' · 正在提交成绩…';
      void fetch('/api/flight/score',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({course,...result}),
      }).then(async response=>{
        if (!response.ok) throw new Error((await response.json()).error ?? '保存失败');
        const data:FlightRanking=await response.json();
        if (sequence===flightResultSequence && dialog.open) drawRanking(data);
      }).catch(error=>{
        if (sequence===flightResultSequence && dialog.open) details.textContent=summary+` · 成绩未保存（${error.message}）`;
      });
    } else {
      drawRanking(recordLocalFlight(course,{...result,pilot:flightPilot}));
    }
  }
  dialog.showModal();
}

function entranceInteractionReady() {
  return activeTab !== 'review' && activeTab !== 'travel-admin' &&
    !view?.photographing && element('photo-map-step').hidden && element('scene-draw').hidden && !document.querySelector('dialog[open]');
}

function sportsButton(building: Building|null) {
  if (!building) return;
  const indoor=model.sportsGrounds?.filter(({buildingId})=>buildingId===building.id);
  if (!indoor?.length) return;
  const button=document.createElement('button');
  button.type='button';
  button.className='teleport';
  button.textContent='查看馆内球场示意';
  button.addEventListener('click',()=>{
    element('sports-dialog-title').textContent=displayName(building)+' · 球场示意';
    drawIndoorCourts(element<HTMLCanvasElement>('sports-plan'),indoor);
    element<HTMLDialogElement>('sports-dialog').showModal();
  });
  return button;
}

function nearbyAction(entrance: BuildingEntrance|null) {
  if (entrance) return model.landmarks?.find(p=>p.id===entrance.landmarkId) ?? entrance.building;
  const statue = view?.canAct && model?.landmarks?.find((place)=>place.id===confuciusId);
  if (statue && statue.point && view && Math.hypot(statue.point[0]-view.position[0],statue.point[1]-view.position[1])<9) return statue;
  const active=selectedLandmark ?? selected;
  return view?.canAct ? active : null;
}

function interact(entrance:BuildingEntrance|null) {
  if(!entranceInteractionReady() || !visitControls || !view?.canAct) return false;
  if(view.nearFlightHost) {
    visitControls.openInteraction('飞行领航员','选择赛道后可预览航线。',list=>{
      for(const level of ['easy','challenge'] as const) list.append(actionButton(flightCourses[level].name,()=>{
        visitControls?.closeInteraction(false);
        flightCourseChoice.querySelector<HTMLInputElement>('input[value="'+level+'"]')!.checked=true;
        openFlightCourse();
      }));
    });
    return true;
  }
  const place=nearbyAction(entrance);
  if(!place) return false;
  visitControls.openInteraction(place.name || '地点',entrance?.label ?? '',(list,result)=>{
    fillActions(list,result,place,entrance ?? undefined);
  });
  return true;
}

function pickInteractiveLandmark(point: Point) {
  if (!entranceInteractionReady()) return false;
  const statue=model.landmarks?.find(place=>place.id===confuciusId && place.point && Math.hypot(place.point[0]-point[0],place.point[1]-point[1])<=5);
  if (!statue?.point || Math.hypot(statue.point[0]-point[0],statue.point[1]-point[1])>5) return false;
  selectLandmark(statue,false);
  return true;
}

function pickBuilding(building: Building, center: boolean) {
  const parent = building.partOf ?? building.duplicateOf;
  if (parent) building = model.buildings.find(({id}) => id === parent) ?? building;
  const gate = gateForBuilding(model,building.id);
  if (gate) {
    selectLandmark(gate,center);
    return;
  }
  if (contribution?.pickBuilding(building) || (isAdmin && (travelAdmin?.pickBuilding(building) || review?.pickBuilding(building)))) return;
  select(building, center && activeTab !== 'review');
}

function setLabelsMode(kind: keyof typeof labelModes, mode: number) {
  labelMode[kind] = mode;
  element(kind === 'building' ? 'labels-state' : 'landmarks-state').textContent = labelModes[kind][mode];
  try { localStorage.setItem('sdwh.labels-' + kind,String(mode)); } catch { /* Keep the preference for this visit. */ }
  makeLabels();
}

function toggle(button: HTMLButtonElement, enabled: boolean) {
  button.setAttribute('aria-pressed', String(enabled));
}

function fallback(scene: CampusScene) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 620;
  canvas.setAttribute('aria-label', '校园二维总览');
  host.replaceChildren(canvas);
  const context = canvas.getContext('2d');
  if (!context) return;
  const x = scene.boundary.map((point) => point[0]);
  const y = scene.boundary.map((point) => point[1]);
  const scale = Math.min(600 / (Math.max(...x) - Math.min(...x)), 480 / (Math.max(...y) - Math.min(...y)));
  const point = ([east, north]: Point): Point => [(east - Math.min(...x)) * scale + 60, (Math.max(...y) - north) * scale + 55];
  for (const building of scene.buildings.filter((item) => item.campus && item.status !== 'demolished')) {
    for (const polygon of building.polygons) {
      context.beginPath();
      for (const ring of polygon) {
        const [a, ...rest] = ring.map(point);
        context.moveTo(...a);
        rest.forEach((b) => context.lineTo(...b));
        context.closePath();
      }
      context.fillStyle = building.landmark ? '#a35f40' : '#617b65';
      context.fill('evenodd');
    }
  }
  message.hidden = false;
  message.textContent = '此设备使用二维总览。仍可通过左侧搜索查看建筑。';
  message.classList.add('fallback-message');
  document.querySelectorAll<HTMLButtonElement|HTMLSelectElement>('.map-tools button, #sit-action, #wave-action, #travel-mode, #camera-mode, #campus-map-open, #camera-photo-toggle')
    .forEach((button) => button.disabled = true);
}

async function start() {
  await loadStage(5,'正在读取校园地图');
  const params = new URLSearchParams(location.search);
  const draftId = __CAMPUS_CONTRIBUTION__ && !__CAMPUS_BETA__ ? params.get('draft') : null;
  const versionId = __CAMPUS_CONTRIBUTION__ && !__CAMPUS_BETA__ ? params.get('version') : null;
  const preview = draftId || versionId;
  previewingScene=!!preview;
  let published: SceneVersion | undefined;
  if (__CAMPUS_CONTRIBUTION__) {
    const path = draftId ? '/api/review/scene/drafts/' + encodeURIComponent(draftId)
      : versionId ? '/api/review/scene/versions/' + encodeURIComponent(versionId) : '/api/scene';
    const response = await fetch(path);
    if (!response.ok) throw new Error(preview ? '无法读取预览或缺少审阅权限。' : '无法读取当前发布场景。');
    const data: PublishedScene = await response.json();
    model = data.scene;
    if (!preview) published = { version: data.version, revision: data.revision };
  } else model = await loadScene();
  sharedFlightRanking=!!published;
  if (model.schema !== 1 || !model.buildings.length || !model.terrain.heights.length) {
    throw new Error('需要可用的校园场景版本');
  }
  await loadStage(16,'正在绘制导览图');
  setTravel({ revision: 0, points: model.travelPoints ?? [] });
  element('data-caption').textContent = draftId ? '待发布草稿 · 只读预览' : versionId ? '历史版本 · 只读预览'
    : `校园数据 · ${model.sourceDate}${published ? ` · v${published.revision}` : ''}`;
  if (__CAMPUS_EXPORT_LABEL__ && (__CAMPUS_OFFLINE__ || __CAMPUS_BETA__)) {
    const caption=element('data-caption');
    caption.title=caption.textContent!;
    caption.textContent=__CAMPUS_EXPORT_LABEL__;
  }
  minimap = makeMinimap(element<HTMLCanvasElement>('minimap'), model);
  minimap();
  refreshPlaces();
  try {
    const world=await createWorld(model,loadStage);
    await loadStage(86,'正在准备步行和飞行');
    view = new CampusMap(host, model, world, (building) => pickBuilding(building, false), drawLabels,
      (point) => contribution?.pickGround(point) || sceneReview?.pickGround(point) || travelAdmin?.pickGround(point) ||
        (isAdmin && review?.clickGround(point)) || pickInteractiveLandmark(point),
      interact,showFlightEvent);
    const map=view;
    bindSeasons(map);
    const tower=model.buildings.find(b=>b.id===beihengId);
    if(tower) {
      const open=bindStudyView(map,tower);
      showStudy=()=>{
        visitControls?.closeInteraction(false);
        open();
      };
      const shortcut=element<HTMLButtonElement>('open-study');
      shortcut.disabled=false;
      shortcut.onclick=showStudy;
    }
    comparison=bindSatellite(model,map,()=>switchTab('guide'));
    if(activeTab==='satellite') comparison.enter();
    journeys=createJourneys(model,map,()=>travelConfig.points,()=>communityPanel);
    for(const id of ['share-view','play-share']) {
      const shareButton=element<HTMLButtonElement>(id);
      shareButton.disabled=false;
      shareButton.onclick=()=>{
        visitControls?.closeInteraction(false);
        journeys?.shareView();
      };
    }
    exploration=bindExploration(model,map,journeys,()=>travelConfig.points,point=>{
      if(!map.teleport(point.arrival)) return false;
      campusRoom?.teleport(travelKey(point));
      return true;
    });
    const flightButton=element<HTMLButtonElement>('open-flight');
    flightButton.disabled=false;
    flightButton.onclick=()=>{
      visitControls?.closeInteraction(false);
      element('play-status').textContent='';
      openFlightCourse(true);
    };
    visitControls=bindVisitControls(map,model,()=>travelConfig.points,()=>journeys?.path(),(point)=>{
      if (!map.canLand(point.arrival) || map.photographing) return false;
      if(activeTab==='satellite') switchTab('guide');
      if (map.viewMode==='drone') map.setViewMode('default');
      if (!map.teleport(point.arrival)) return false;
      journeys?.stop();
      campusRoom?.teleport(travelKey(point));
      return true;
    });
    view.setRunSpeed(Number(element<HTMLInputElement>('run-speed').value));
    makeLabels();
    refreshPlaces();
    setMapLoading(false);
  } catch (error) {
    console.warn('无法初始化三维场景', error);
    fallback(model);
  }
  const focused = model.buildings.find(({id}) => id === params.get('building'));
  const landmark=model.landmarks?.find(p=>p.id===params.get('landmark'));
  let arrival:string|undefined;
  const meet=landmark ?? focused;
  const pose=unpackView(params.get('view')) ?? (meet && params.has('meet')
    ? journeys?.destination(meet,params.get('meet') || '') : undefined);
  if(pose && view?.enterView(pose)) {
    arrival=packView(pose);
  } else {
    if (landmark) selectLandmark(landmark);
    else if (focused) select(focused,true);
    if(params.has('view') || params.has('meet')) {
      element('guide-feedback').textContent='分享位置无效或已不可通行，请重新选点。';
    }
  }
  // The map has queued its first render, including any arrival from a shared link.
  await loadStage(94,'正在绘制校园画面');
  if (__CAMPUS_CONTRIBUTION__ && published) {
    const pageVersion = published;
    const community = import('./community').then(({CommunityPanel}) => new CommunityPanel((point) => view?.lookAtGround(point)));
    const onlineMap = view;
    const room = onlineMap && import('./campus-room').then(({CampusRoom}) =>
      campusRoom = new CampusRoom(onlineMap,model,pageVersion.revision,arrival));
    const manager = __CAMPUS_BETA__ ? null : import('./travel-admin');
    const loadTravel = manager?.then(({fetchTravel}) => fetchTravel()).then(setTravel)
      .catch((error) => console.warn('地点配置读取失败',error));
    const refreshAccount = async () => {
      const response = await fetch('/api/auth/me');
      if (!response.ok) return;
      const { user, emailEnabled, chatModeration } = await response.json();
      void community.then((panel) => {
        communityPanel=panel;
        panel.account(user ?? null,chatModeration);
      });
      void room?.then((client) => client.account(user?.id ?? null));
      isAdmin = !__CAMPUS_BETA__ && user?.role === 'admin';
      flightPilot=user?.displayName || '访客';
      element('account-status').textContent = '当前用户：'+flightPilot;
      view?.setPlayerName(flightPilot);
      const accountNote = element('account-note');
      accountNote.hidden = false;
      accountNote.textContent = user
        ? [user.role === 'admin' ? '管理员' : user.role === 'reviewer' ? '审核员' : '注册用户',
            user.verified ? '已认证' : emailEnabled ? '未认证' : ''].filter(Boolean).join(' · ')
        : __CAMPUS_BETA__ ? '登录后可在公频发言和向好友分享地点' : '登录后可反馈问题和提交照片';
      const canReview = !__CAMPUS_BETA__ && (user?.role === 'admin' || user?.role === 'reviewer');
      element('manage-people').hidden = !canReview;
      if (canReview && !sceneReview) {
        const { SceneReviewPanel } = await import('./scene-review');
        sceneReview = new SceneReviewPanel(model,pageVersion,() => selected,(points,center) => {
          if (center) view?.lookAtGround(center);
          view?.setDraftOutline(points);
        });
      }
      element('scene-review').hidden = !canReview;
      if (isAdmin && !review) {
        const { LocalReview } = await import('./review');
        review = new LocalReview(model, view, makeLabels);
        if (selectedLandmark) review.setLandmark(selectedLandmark);
        else review.setTarget(selected);
      }
      element('review-tab').hidden = !isAdmin;
      if (isAdmin && !travelAdmin && manager) {
        const { TravelAdmin } = await manager;
        await loadTravel;
        const eligible = travelTargets(model);
        const campusBuildings = model.buildings.filter(({id}) => eligible.has(travelKey({buildingId:id})));
        const landmarks = new Map((model.landmarks ?? []).filter(({id}) => eligible.has(travelKey({landmarkId:id}))).map((place) => [place.id,place]));
        travelAdmin = new TravelAdmin(element('travel-admin'),travelConfig,new Map(campusBuildings.map((building) => [building.id,building])),landmarks,
          (point) => view?.canLand(point) ?? false,setTravel,(point,center) => {
            if (point && center) view?.lookAtGround(point);
            view?.setTravelMarker(point);
          }, (point) => view?.lookAtGround(point),makeLabels);
      }
      element('travel-admin-tab').hidden = !isAdmin;
      updateTabScroll();
      if (user?.role !== 'admin') {
        travelAdmin?.close();
        if (activeTab === 'review' || activeTab === 'travel-admin') switchTab('guide');
      }
      if (!contribution) {
        const { ContributionPanel } = await import('./contribute');
        contribution = new ContributionPanel(model, () => selectedLandmark ?? selected, !!emailEnabled, refreshAccount,
          (point) => { if (point) view?.lookAtGround(point); },
          view ? (point,bearing,targets,layer) => {
            if (point) review?.cancelPointPick();
            const next = new Map((targets?.selected ?? []).map((place,index) => [photoPlaceKey(place),index + 1]));
            const pending = targets?.pending ?? null;
            if (pending !== photoPending || next.size !== photoSelection.size ||
                Array.from(next).some(([id,number]) => photoSelection.get(id) !== number)) {
              photoPending = pending;
              photoSelection = next;
              makeLabels();
            }
            const buildings = (targets?.selected ?? []).flatMap((place) => place.kind === 'building'
              ? model.buildings.find(({id}) => id === place.id) ?? [] : []);
            view?.setPhotoGuide(point,bearing,buildings,layer);
          } : undefined,comparison);
        for (const [id,mode] of [['contribute','account'],['submit-contribution','request'],['photo-contribution','photo'],
          ['my-contributions','mine'],['moderate-contributions','review'],['manage-people','people']] as const) {
          element(id).addEventListener('click',() => {
            (element('account-status').parentElement as HTMLDetailsElement).open = false;
            travelAdmin?.cancelPick();
            contribution?.open(mode);
          });
        }
      }
      const contributes = !__CAMPUS_BETA__ && !!user;
      const changed = canContribute !== contributes;
      canContribute = contributes;
      element('contribute').textContent = user ? '我的账号' : '登录／注册';
      element('contribute').hidden = false;
      for (const id of ['submit-contribution','photo-contribution','my-contributions']) element(id).hidden = !contributes;
      element('moderate-contributions').hidden = !canReview;
      if (changed && selectedLandmark) selectLandmark(selectedLandmark,false,false);
      else if (changed && selected) select(selected,false,false);
      makeLabels();
    };
    void refreshAccount().catch((error) => console.warn('账号信息读取失败', error));
  }
}

function updateTabScroll() {
  if (!tabRow.clientWidth) return;
  const overflow = tabStrip.scrollWidth > tabRow.clientWidth + 1;
  tabsLeft.hidden = tabsRight.hidden = !overflow;
  tabsLeft.disabled = tabStrip.scrollLeft < 1;
  tabsRight.disabled = tabStrip.scrollLeft + tabStrip.clientWidth >= tabStrip.scrollWidth - 1;
}

for (const [button,direction] of [[tabsLeft,-1],[tabsRight,1]] as const) {
  button.addEventListener('click',() => tabStrip.scrollBy({left:tabStrip.clientWidth*0.8*direction,behavior:'smooth'}));
}
tabStrip.addEventListener('scroll',updateTabScroll,{passive:true});
tabStrip.addEventListener('wheel',(event) => {
  if (tabsLeft.hidden || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  event.preventDefault();
  tabStrip.scrollLeft += event.deltaY * (event.deltaMode ? 16 : 1);
},{passive:false});
new ResizeObserver(updateTabScroll).observe(tabRow);

for (const tab of tabs) {
  const button = element(tab + '-tab');
  button.addEventListener('click', () => switchTab(tab));
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const available = tabs.filter((id) => !element(id + '-tab').hidden);
    const next = available[(available.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1) + available.length) % available.length];
    switchTab(next);
    element(next + '-tab').focus();
  });
}
element('sidebar-toggle').addEventListener('click', () => {
  setCollapsed(!element('sidebar-content').hidden);
  if (element('sidebar-content').hidden) travelAdmin?.close();
  review?.setOpen(activeTab === 'review' && !element('sidebar-content').hidden);
  if (selected?.status === 'demolished') view?.highlight(demolishedSitesVisible() ? selected : null);
  makeLabels();
});

search.addEventListener('input', refreshPlaces);
search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') results.querySelector<HTMLButtonElement>('.place')?.click();
  if (event.key === 'Escape') {
    search.value = '';
    refreshPlaces();
  }
});
element('keys-open').onclick=()=>element<HTMLDialogElement>('keys-dialog').showModal();
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if (event.key === '/' && !document.activeElement?.matches('input, textarea, [contenteditable]')) {
    event.preventDefault();
    setCollapsed(false);
    switchTab('guide');
    search.focus();
  }
});
function resetMap() {
  visitControls?.closeInteraction(false);
  search.value = '';
  clearSelection();
  view?.reset();
}

element('nearby-entrance').addEventListener('click',() => interact(view?.nearbyEntrance() ?? null));
element('recall-drone').addEventListener('click',()=>{
  view?.recallDrone();
  host.querySelector('canvas')?.focus({preventScroll:true});
});
element('drone-trail').addEventListener('click',()=>{
  view?.toggleDroneTrail();
  host.querySelector('canvas')?.focus({preventScroll:true});
});
const courseDialog=element<HTMLDialogElement>('flight-course-dialog');
flightCourseChoice.addEventListener('change',drawFlightPlan);
courseDialog.addEventListener('close',()=>{
  if (courseDialog.returnValue==='start' && view) {
    if (flightFromTab) {
      const gate=travelConfig.points.find(p=>p.landmarkId==='campus-gate');
      if (!view.canAct || !gate || !view.teleport(gate.arrival)) {
        element('play-status').textContent='请先回到步行模式，并确认南门传送点可用。';
        return;
      }
      journeys?.stop();
      campusRoom?.teleport(travelKey(gate));
    }
    if (!view.startFlightCourse(selectedDifficulty()) && flightFromTab)
      element('play-status').textContent='请靠近南门领航员，按 F 起飞。';
  }
  host.querySelector('canvas')?.focus({preventScroll:true});
});
element('flight-course-exit').addEventListener('click',()=>{
  view?.dismissFlightCourse();
  host.querySelector('canvas')?.focus({preventScroll:true});
});
element<HTMLDialogElement>('flight-result-dialog').addEventListener('close',()=>{
  view?.recallDrone();
  host.querySelector('canvas')?.focus({preventScroll:true});
});
element('about-open').addEventListener('click',()=>element<HTMLDialogElement>('about-dialog').showModal());
const releaseVersion=['v'+__CAMPUS_VERSION__,__CAMPUS_EXPORT_LABEL__].filter(Boolean).join(' · ');
const edition=__CAMPUS_OFFLINE__ ? '离线版' : __CAMPUS_BETA__ ? 'Beta 删档内测版' : '网页版';
element('about-version').textContent=edition+' · '+releaseVersion;
renderLinkedText('about-content',aboutText);
element('header-reset').addEventListener('click', resetMap);
document.querySelector('.brand')?.addEventListener('click', (event) => {
  event.preventDefault();
  resetMap();
});
element('zoom-in').addEventListener('click', () => view?.zoom(0.78));
element('zoom-out').addEventListener('click', () => view?.zoom(1.28));
element('rotate').addEventListener('click', () => view?.rotate());
element('pitch-down').addEventListener('click', () => view?.tilt(-0.12));
element('pitch-up').addEventListener('click', () => view?.tilt(0.12));
element('north').addEventListener('click', () => view?.resetDirection());
element('overview').addEventListener('click', () => view?.showOverview());
const cameraMode=element<HTMLSelectElement>('camera-mode');
cameraMode.addEventListener('change',()=>{
  if (!view) return;
  if (!view.setViewMode(cameraMode.value as ViewMode)) cameraMode.value=view.viewMode;
  host.querySelector('canvas')?.focus({preventScroll:true});
});
const travelMode=element<HTMLSelectElement>('travel-mode');
travelMode.addEventListener('change',()=>{
  if (!view || !isTravelMode(travelMode.value)) return;
  const status=element('movement-status');
  if (view.setTravelMode(travelMode.value)) {
    status.hidden=true;
    travelMode.closest('details')!.open=false;
    host.querySelector('canvas')?.focus({preventScroll:true});
  } else {
    status.hidden=false;
    status.textContent=view.viewMode==='drone' ? '结束飞行后再切换出行方式。' : '请到开阔平地切换出行方式。';
    travelMode.value=view.travelMode;
  }
});
element('sit-action').addEventListener('click', () => {
  view?.toggleSit();
  host.querySelector('canvas')?.focus({ preventScroll: true });
});
element('wave-action').addEventListener('click', () => {
  view?.wave();
  host.querySelector('canvas')?.focus({preventScroll:true});
});
const socialTabs = ['chat', 'action'] as const;
for (const section of socialTabs) {
  element(section + '-toggle').addEventListener('click', () => {
    const selected = element(section + '-panel').hidden ? section : null;
    for (const id of socialTabs) {
      element(id + '-panel').hidden = id !== selected;
      element(id + '-toggle').setAttribute('aria-expanded',String(id === selected));
    }
    element('social-panel').hidden = !selected;
  });
}
const speed = element<HTMLInputElement>('run-speed');
try {
  const saved = Number(localStorage.getItem('sdwh.run-speed'));
  if (Number.isInteger(saved) && saved >= 9 && saved <= 20) speed.value = String(saved);
} catch {
  // Guest and offline contexts can have storage disabled.
}
function paintSpeed() {
  element('run-speed-value').textContent = speed.value + ' 米/秒';
  view?.setRunSpeed(Number(speed.value));
}
paintSpeed();
speed.addEventListener('input', () => {
  paintSpeed();
  try { localStorage.setItem('sdwh.run-speed',speed.value); } catch { /* Session preference still works. */ }
});
try {
  const previous = localStorage.getItem('sdwh.labels-mode');
  for (const kind of ['building','landmark'] as const) {
    const saved = localStorage.getItem('sdwh.labels-' + kind);
    const migrated = previous === '2' ? 2 : kind === 'building' && previous !== '1' ? 1 : 0;
    const mode = saved === null ? migrated : Number(saved);
    if (Number.isInteger(mode) && labelModes[kind][mode]) setLabelsMode(kind,mode);
  }
} catch { /* Keep the default for this visit. */ }
labelsButton.addEventListener('click', () => setLabelsMode('building',(labelMode.building + 1) % 3));
landmarksButton.addEventListener('click', () => setLabelsMode('landmark',(labelMode.landmark + 1) % 3));
const demolishedButton = element<HTMLButtonElement>('review-demolished');
demolishedButton.addEventListener('click', () => {
  showDemolished = !showDemolished;
  toggle(demolishedButton,showDemolished);
  demolishedButton.textContent = showDemolished ? '隐藏已拆除建筑原址' : '显示已拆除建筑原址';
  if (selected?.status === 'demolished') view?.highlight(demolishedSitesVisible() ? selected : null);
  makeLabels();
});
contextButton.addEventListener('click', () => {
  contextVisible = !contextVisible;
  if (!contextVisible && selected && !selected.campus) clearSelection();
  toggle(contextButton, contextVisible);
  element('context-state').textContent = contextVisible ? '已开启' : '已关闭';
  view?.setContext(contextVisible);
});

const shell=document.querySelectorAll<HTMLElement>('body > header, body > main, body > footer');
shell.forEach(node=>node.inert=true);
setMapLoading(true);
start().then(async()=>{
  await loadStage(100,'校园已就绪');
  loading.hidden=true;
  shell.forEach(node=>node.inert=false);
  if (__CAMPUS_BETA__) {
    element('beta-version').textContent=releaseVersion;
    renderLinkedText('beta-notice',betaNotice);
    element<HTMLDialogElement>('beta-dialog').showModal();
  }
}).catch((error) => {
  console.error(error);
  element('load-stage').textContent = error instanceof Error ? error.message : '无法读取校园场景，请重新加载。';
  element('load-value').hidden=true;
  element('load-progress').hidden=true;
  const retry=element('load-retry');
  retry.hidden=false;
  retry.onclick=()=>location.reload();
  element('data-caption').textContent = '场景加载失败';
});
