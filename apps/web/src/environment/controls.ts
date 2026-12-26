import type {CampusMap} from '../map';
import {seasons, type Season} from './seasons';

export function setMapLoading(loading:boolean) {
  document.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(
    '.map-tools button, #travel-mode, #camera-mode, #campus-map-open, #camera-photo-toggle',
  ).forEach(control=>{ control.disabled = loading; });
}

export function bindSeasons(map:CampusMap) {
  const controls = seasons.map(season=>({
    season, button:document.querySelector<HTMLButtonElement>('#season-'+season)!,
  }));
  const clear=document.querySelector<HTMLButtonElement>('#weather-clear')!;
  const wet=document.querySelector<HTMLButtonElement>('#weather-wet')!;
  function setWet(enabled:boolean) {
    map.setPrecipitation(enabled);
    clear.setAttribute('aria-pressed',String(!enabled));
    wet.setAttribute('aria-pressed',String(enabled));
    try { localStorage.setItem('sdwh.precipitation',String(enabled)); } catch { /* Session only. */ }
  }
  clear.onclick=()=>setWet(false);
  wet.onclick=()=>setWet(true);
  function choose(next:Season) {
    const snow=next==='winter';
    wet.querySelector('span')!.textContent=snow?'雪':'雨';
    document.getElementById('rain-icon')!.setAttribute('display',snow?'none':'inline');
    document.getElementById('snow-icon')!.setAttribute('display',snow?'inline':'none');
    map.setSeason(next);
    for (const {season,button} of controls) button.setAttribute('aria-pressed',String(season === next));
    try { localStorage.setItem('sdwh.season',next); } catch { /* Session only. */ }
  }
  for (const {season,button} of controls) button.addEventListener('click',()=>choose(season));
  let saved:string|null = null;
  try { saved = localStorage.getItem('sdwh.season'); } catch { /* Default to summer. */ }
  const initial = seasons.find(season=>season===saved);
  if (initial && initial!=='summer') choose(initial);
  try { if (localStorage.getItem('sdwh.precipitation')==='true') setWet(true); } catch { /* Clear sky. */ }
}
