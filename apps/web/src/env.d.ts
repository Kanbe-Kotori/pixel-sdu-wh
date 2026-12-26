declare module 'virtual:campus-scene' {
  import type { CampusScene } from '../../../packages/contracts/scene';
  const load: () => Promise<CampusScene>;
  export default load;
}
declare const __CAMPUS_CONTRIBUTION__: boolean;
declare const __CAMPUS_OFFLINE__: boolean;
declare const __CAMPUS_SHARE__: {prefix:string;port?:number;staticWeb?:boolean};
declare const __CAMPUS_BETA__: boolean;
declare const __CAMPUS_VERSION__: string;
declare const __CAMPUS_EXPORT_LABEL__: string;
declare module 'virtual:campus-beta-notice' {
  const text: string;
  export default text;
}
declare module 'virtual:campus-about' {
  const text: string;
  export default text;
}

declare module 'virtual:campus-satellite' {
  const imagery: {src:string; bytes:number; provider:string; bounds: import('./imagery').Bounds};
  export default imagery;
}
