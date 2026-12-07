declare module 'virtual:campus-scene' {
  import type { CampusScene } from '../../../packages/contracts/scene';
  const load: () => Promise<CampusScene>;
  export default load;
}
declare const __CAMPUS_CONTRIBUTION__: boolean;
declare const __CAMPUS_OFFLINE__: boolean;
declare module 'virtual:campus-about' {
  const text: string;
  export default text;
}
