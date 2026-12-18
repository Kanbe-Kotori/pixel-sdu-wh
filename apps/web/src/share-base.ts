export const offline=__CAMPUS_OFFLINE__ || location.protocol==='file:';

const loopback=/^(?:.*\.)?localhost\.?$|^127\.|^0\.0\.0\.0$|^\[::1?\]$/i;

export function canScan(url:URL) {
  return !offline && !loopback.test(url.hostname);
}

export function bindShareBase() {
  const {prefix,port,staticWeb}=__CAMPUS_SHARE__;
  const current=new URL(location.href);
  current.search=current.hash='';
  // file:// has no listening port. Use the configured local server for its companion links.
  const effectivePort=location.protocol==='file:' ? String(port) : location.port;
  const usePrefix=prefix && (!staticWeb || loopback.test(current.hostname));
  const address=usePrefix ? prefix.replace('{port}',effectivePort) : current.href;
  return ()=>new URL(address);
}
