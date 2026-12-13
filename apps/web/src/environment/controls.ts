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
  function choose(next:Season) {
    map.setSeason(next);
    for (const {season,button} of controls) button.setAttribute('aria-pressed',String(season === next));
    try { localStorage.setItem('sdwh.season',next); } catch { /* Session only. */ }
  }
  for (const {season,button} of controls) button.addEventListener('click',()=>choose(season));
  let saved:string|null = null;
  try { saved = localStorage.getItem('sdwh.season'); } catch { /* Default to summer. */ }
  const initial = seasons.find(season=>season===saved);
  if (initial && initial!=='summer') choose(initial);
}
