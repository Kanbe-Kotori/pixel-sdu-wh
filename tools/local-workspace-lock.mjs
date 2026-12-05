import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function lockLocalWorkspace(directory) {
  const file = join(directory,'.database-access');
  const owner = String(process.pid);
  try {
    writeFileSync(file,owner,{flag:'wx'});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(readFileSync(file,'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('本机数据库正在准备，请稍后重试。');
    try {
      process.kill(pid,0);
    } catch (check) {
      if (check.code !== 'ESRCH') throw check;
      unlinkSync(file);
      return lockLocalWorkspace(directory);
    }
    throw new Error('本机数据库正在使用。请先结束服务或正在进行的导出。');
  }
  const release = () => {
    try {
      if (readFileSync(file,'utf8') === owner) unlinkSync(file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  };
  process.once('exit',release);
  return release;
}
